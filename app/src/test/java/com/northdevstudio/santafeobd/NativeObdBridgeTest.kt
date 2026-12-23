package com.northdevstudio.santafeobd

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.suspendCancellableCoroutine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class NativeObdBridgeTest {

    private data class ResultEvent(
        val id: String,
        val ok: Boolean,
        val payload: String,
    )

    private class RecordingCallbacks {
        private val lock = Object()
        private val pending = mutableListOf<ResultEvent>()

        fun onResult(id: String, ok: Boolean, payload: String) {
            synchronized(lock) {
                pending.add(ResultEvent(id, ok, payload))
                lock.notifyAll()
            }
        }

        fun await(id: String): ResultEvent {
            val deadlineNanos = System.nanoTime() + TimeUnit.SECONDS.toNanos(3)
            synchronized(lock) {
                while (true) {
                    val index = pending.indexOfFirst { it.id == id }
                    if (index >= 0) {
                        return pending.removeAt(index)
                    }
                    val remainingNanos = deadlineNanos - System.nanoTime()
                    if (remainingNanos <= 0) {
                        throw AssertionError("Не получен callback для $id")
                    }
                    val remainingMs = TimeUnit.NANOSECONDS.toMillis(remainingNanos)
                    lock.wait(remainingMs.coerceAtLeast(1))
                }
            }
        }
    }

    private class FakeTransport : UsbBridgeTransport {
        val written = CopyOnWriteArrayList<String>()
        val connectStarted = CountDownLatch(1)
        val connectResult = CompletableDeferred<Result<Unit>>()

        @Volatile
        var disconnectCalls = 0

        @Volatile
        var releaseCalls = 0

        @Volatile
        var blockRead = false

        @Volatile
        var nextReadResponse = ""

        /** Optional FIFO of read responses consumed before falling back to [nextReadResponse]. */
        val responseQueue = ArrayDeque<String>()

        @Volatile
        var readCallCount = 0

        @Volatile
        var throwOnReadCall = -1

        val readStarted = CountDownLatch(1)
        val readCancelled = CountDownLatch(1)

        override suspend fun connect(baudRate: Int): Result<Unit> {
            connectStarted.countDown()
            return connectResult.await()
        }

        override suspend fun disconnect() {
            disconnectCalls++
        }

        override suspend fun write(data: ByteArray) {
            written.add(String(data, Charsets.US_ASCII))
        }

        override suspend fun readUntilPrompt(prompt: Char, timeoutMs: Long): String {
            val callIndex = ++readCallCount
            if (callIndex == throwOnReadCall) {
                throw java.io.IOException("ELM327 timeout")
            }
            if (!blockRead) {
                synchronized(responseQueue) {
                    responseQueue.removeFirstOrNull()?.let { return it }
                }
                return nextReadResponse
            }
            readStarted.countDown()
            return suspendCancellableCoroutine<String> { continuation ->
                continuation.invokeOnCancellation {
                    readCancelled.countDown()
                }
            }
        }

        override fun hasDeviceAttached(): Boolean = true

        override fun release() {
            releaseCalls++
        }
    }

    @Test
    fun `write blocks mutating commands before reaching transport`() {
        val transport = FakeTransport()
        val callbacks = RecordingCallbacks()
        val bridge = NativeObdBridge(transport, callbacks::onResult)
        try {
            bridge.write("blocked", "04\r")
            val blocked = callbacks.await("blocked")
            assertFalse(blocked.ok)
            assertTrue(blocked.payload.contains("read-only"))
            assertTrue(transport.written.isEmpty())

            bridge.write("allowed", "010C\r")
            val allowed = callbacks.await("allowed")
            assertTrue(allowed.ok)
            assertEquals(listOf("010C\r"), transport.written)

            bridge.write("injected", "010C\r14FF\r")
            val injected = callbacks.await("injected")
            assertFalse(injected.ok)
            assertEquals(1, transport.written.size)
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `dispose releases transport resources`() {
        val transport = FakeTransport()
        val bridge = NativeObdBridge(transport) { _, _, _ -> }
        bridge.dispose()
        assertEquals(1, transport.releaseCalls)
    }

    @Test
    fun `disconnect cancels pending connect and completes promptly`() {
        val transport = FakeTransport()
        val callbacks = RecordingCallbacks()
        val bridge = NativeObdBridge(transport, callbacks::onResult)
        try {
            bridge.connect("connect-1", 38400)
            assertTrue(transport.connectStarted.await(2, TimeUnit.SECONDS))

            val startedAt = System.nanoTime()
            bridge.disconnect("disconnect-1")
            val disconnected = callbacks.await("disconnect-1")
            val elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt)

            assertTrue(disconnected.ok)
            val cancelled = callbacks.await("connect-1")
            assertFalse(cancelled.ok)
            assertTrue(cancelled.payload.contains("отменено"))
            assertEquals(1, transport.disconnectCalls)
            assertTrue("disconnect занял ${elapsedMs} мс", elapsedMs < 1500)
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `disconnect cancels pending read and completes promptly`() {
        val transport = FakeTransport().apply { blockRead = true }
        val callbacks = RecordingCallbacks()
        val bridge = NativeObdBridge(transport, callbacks::onResult)
        try {
            bridge.readUntilPrompt("read-1", ">", 2000)
            assertTrue(transport.readStarted.await(2, TimeUnit.SECONDS))

            val startedAt = System.nanoTime()
            bridge.disconnect("disconnect-read")
            val disconnected = callbacks.await("disconnect-read")
            val elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt)

            assertTrue(disconnected.ok)
            val cancelled = callbacks.await("read-1")
            assertFalse(cancelled.ok)
            assertTrue(cancelled.payload.contains("отменено"))
            assertTrue("read не отменён", transport.readCancelled.await(1, TimeUnit.SECONDS))
            assertEquals(1, transport.disconnectCalls)
            assertTrue("disconnect занял ${elapsedMs} мс", elapsedMs < 1500)
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `hours backup methods round-trip valid JSON and reject blank payloads`() {
        val transport = FakeTransport()
        val bridge = NativeObdBridge(transport) { _, _, _ -> }
        var stored = ""
        bridge.onSaveHoursBackup = { json ->
            stored = json
            true
        }
        bridge.onLoadHoursBackup = { stored }
        try {
            assertFalse(bridge.saveHoursBackup(""))
            assertFalse(bridge.saveHoursBackup("   "))
            assertEquals("", bridge.loadHoursBackup())

            val payload = """{"savedAt":1700000000,"engineHours":{"currentHours":123.4,"journal":[]}}"""
            assertTrue(bridge.saveHoursBackup(payload))
            assertEquals(payload, bridge.loadHoursBackup())
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `transact enforces read-only policy and executes write plus read atomically`() {
        val transport = FakeTransport().apply {
            nextReadResponse = "7E8 04 41 0C 0B B8\r>"
        }
        val callbacks = RecordingCallbacks()
        val bridge = NativeObdBridge(transport, callbacks::onResult)
        try {
            bridge.transact("tx-blocked", "04\r", ">", 1000)
            val blocked = callbacks.await("tx-blocked")
            assertFalse(blocked.ok)
            assertTrue(blocked.payload.contains("read-only"))
            assertTrue(transport.written.isEmpty())

            bridge.transact("tx-ok", "010C\r", ">", 1000)
            val ok = callbacks.await("tx-ok")
            assertTrue(ok.ok)
            assertEquals("7E8 04 41 0C 0B B8\r>", ok.payload)
            assertEquals(listOf("010C\r"), transport.written)
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `disconnect cancels pending transact with unified cancel message`() {
        val transport = FakeTransport().apply { blockRead = true }
        val callbacks = RecordingCallbacks()
        val bridge = NativeObdBridge(transport, callbacks::onResult)
        try {
            bridge.transact("tx-cancel", "010C\r", ">", 2000)
            assertTrue(transport.readStarted.await(2, TimeUnit.SECONDS))

            bridge.disconnect("disc-tx")
            val disc = callbacks.await("disc-tx")
            assertTrue(disc.ok)

            val cancelled = callbacks.await("tx-cancel")
            assertFalse(cancelled.ok)
            assertEquals("Чтение ответа ELM327 отменено", cancelled.payload)
            assertTrue(transport.readCancelled.await(1, TimeUnit.SECONDS))
            assertEquals(listOf("010C\r"), transport.written)
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `shareTripFile sanitizes file names and rejects missing context`() {
        assertEquals("santafe-log-2026-12-17-21-10.csv", NativeObdBridge.sanitizeShareFileName(" santafe-log-2026-12-17-21-10.csv "))
        assertEquals("passwd", NativeObdBridge.sanitizeShareFileName("../../etc/passwd"))
        assertEquals("a_b.csv", NativeObdBridge.sanitizeShareFileName("a b.csv"))
        assertEquals("___.csv", NativeObdBridge.sanitizeShareFileName("лог.csv"))
        assertEquals("santafe-trip.csv", NativeObdBridge.sanitizeShareFileName("..."))
        assertFalse(NativeObdBridge(FakeTransport(), { _, _, _ -> }).shareTripFile("a.csv", "text/csv", "QQ=="))
        assertFalse(NativeObdBridge(FakeTransport(), { _, _, _ -> }).shareTripFile("a.csv", "text/csv", ""))
    }

    @Test
    fun `saveTripFile decodes payload sanitizes metadata and rejects invalid requests`() {
        val bridge = NativeObdBridge(FakeTransport()) { _, _, _ -> }
        try {
            assertFalse(bridge.saveTripFile("a.csv", "text/csv", "QQ=="))
            assertFalse(bridge.saveTripFile("a.csv", "text/csv", ""))

            var receivedName = ""
            var receivedMime = ""
            var receivedBytes = ByteArray(0)
            var calls = 0
            bridge.onSaveTripFile = { name, mime, bytes ->
                calls++
                receivedName = name
                receivedMime = mime
                receivedBytes = bytes
                true
            }

            assertTrue(bridge.saveTripFile("trip log.csv", "text/csv", "QQ=="))
            assertEquals("trip_log.csv", receivedName)
            assertEquals("text/csv", receivedMime)
            assertEquals("A", String(receivedBytes, Charsets.UTF_8))

            assertTrue(bridge.saveTripFile("../a.csv", "badmime", "0JvQvtCz"))
            assertEquals("a.csv", receivedName)
            assertEquals("application/octet-stream", receivedMime)
            assertEquals("Лог", String(receivedBytes, Charsets.UTF_8))

            assertFalse(bridge.saveTripFile("a.csv", "text/csv", "%%%"))
            assertEquals(2, calls)

            bridge.onSaveTripFile = { _, _, _ -> false }
            assertFalse(bridge.saveTripFile("a.csv", "text/csv", "QQ=="))

            bridge.onSaveTripFile = null
            assertFalse(bridge.saveTripFile("a.csv", "text/csv", "QQ=="))
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `transact invokes onSpeedSample for 010D responses and ignores other PIDs`() {
        val transport = FakeTransport()
        val callbacks = RecordingCallbacks()
        val bridge = NativeObdBridge(transport, callbacks::onResult)
        val captured = CopyOnWriteArrayList<Triple<String, Int?, String>>()
        bridge.onSpeedSample = { cmd, speed, raw -> captured.add(Triple(cmd, speed, raw)) }
        try {
            transport.nextReadResponse = "7E8 04 41 0C 0B B8\r>"
            bridge.transact("rpm-1", "010C\r", ">", 1000)
            assertTrue(callbacks.await("rpm-1").ok)
            assertTrue(captured.isEmpty())

            transport.nextReadResponse = "7E8 03 41 0D 48 00 00 00 00\r>"
            bridge.transact("spd-1", "010D\r", ">", 1000)
            assertTrue(callbacks.await("spd-1").ok)

            transport.nextReadResponse = "7E803410D55000000>"
            bridge.transact("spd-2", "01 0d 1\r", ">", 1000)
            assertTrue(callbacks.await("spd-2").ok)

            transport.nextReadResponse = "NO DATA\r>"
            bridge.transact("spd-3", "010D\r", ">", 1000)
            assertTrue(callbacks.await("spd-3").ok)

            assertEquals(3, captured.size)
            assertEquals("010D", captured[0].first)
            assertEquals(72, captured[0].second)
            assertEquals("010D1", captured[1].first)
            assertEquals(85, captured[1].second)
            assertEquals("010D", captured[2].first)
            assertEquals(null, captured[2].second)
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `background speed poll sends engine header then 010D and reports parsed speed`() = runBlocking {
        val transport = FakeTransport()
        val bridge = NativeObdBridge(transport) { _, _, _ -> }
        val captured = CopyOnWriteArrayList<Triple<String, Int?, String>>()
        bridge.onSpeedSample = { cmd, speed, raw -> captured.add(Triple(cmd, speed, raw)) }
        try {
            synchronized(transport.responseQueue) {
                transport.responseQueue.add("OK\r>")
                transport.responseQueue.add("7E8 03 41 0D 48\r>")
            }
            bridge.pollSpeedWhileHidden()

            assertEquals(listOf("ATSH 7E0\r", "010D\r"), transport.written.toList())
            assertEquals(1, captured.size)
            assertEquals("010D", captured[0].first)
            assertEquals(72, captured[0].second)
            assertEquals("7E8 03 41 0D 48\r>", captured[0].third)
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `background speed poll restores the JS header after reading speed`() = runBlocking {
        val transport = FakeTransport()
        val callbacks = RecordingCallbacks()
        val bridge = NativeObdBridge(transport, callbacks::onResult)
        try {
            transport.nextReadResponse = "OK\r>"
            bridge.transact("hdr-js", "ATSH 7E1\r", ">", 1000)
            assertTrue(callbacks.await("hdr-js").ok)
            transport.written.clear()

            synchronized(transport.responseQueue) {
                transport.responseQueue.add("OK\r>")
                transport.responseQueue.add("7E8 03 41 0D 48\r>")
                transport.responseQueue.add("OK\r>")
            }
            bridge.pollSpeedWhileHidden()

            assertEquals(
                listOf("ATSH 7E0\r", "010D\r", "ATSH 7E1\r"),
                transport.written.toList(),
            )
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `background speed poll restores the JS header even when speed read times out`() = runBlocking {
        val transport = FakeTransport()
        val callbacks = RecordingCallbacks()
        val bridge = NativeObdBridge(transport, callbacks::onResult)
        try {
            transport.nextReadResponse = "OK\r>"
            bridge.transact("hdr-js", "ATSH 7E1\r", ">", 1000)
            assertTrue(callbacks.await("hdr-js").ok)
            transport.written.clear()

            synchronized(transport.responseQueue) {
                transport.responseQueue.add("OK\r>")
                transport.responseQueue.add("OK\r>")
            }
            transport.readCallCount = 0
            transport.throwOnReadCall = 2
            val failed = runCatching { bridge.pollSpeedWhileHidden() }.isFailure
            transport.throwOnReadCall = -1

            assertTrue("Expected timeout failure", failed)
            assertEquals(
                listOf("ATSH 7E0\r", "010D\r", "ATSH 7E1\r"),
                transport.written.toList(),
            )
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `ATZ clears remembered JS header so hidden poll does not restore it`() = runBlocking {
        val transport = FakeTransport()
        val callbacks = RecordingCallbacks()
        val bridge = NativeObdBridge(transport, callbacks::onResult)
        try {
            transport.nextReadResponse = "OK\r>"
            bridge.transact("hdr-js", "ATSH 7E1\r", ">", 1000)
            assertTrue(callbacks.await("hdr-js").ok)
            transport.nextReadResponse = "ELM327 v1.5\r>"
            bridge.transact("atz-js", "ATZ\r", ">", 1000)
            assertTrue(callbacks.await("atz-js").ok)
            transport.written.clear()

            synchronized(transport.responseQueue) {
                transport.responseQueue.add("OK\r>")
                transport.responseQueue.add("7E8 03 41 0D 48\r>")
            }
            bridge.pollSpeedWhileHidden()

            assertEquals(listOf("ATSH 7E0\r", "010D\r"), transport.written.toList())
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `disconnect clears remembered JS header so hidden poll does not restore it`() = runBlocking {
        val transport = FakeTransport()
        val callbacks = RecordingCallbacks()
        val bridge = NativeObdBridge(transport, callbacks::onResult)
        try {
            transport.nextReadResponse = "OK\r>"
            bridge.transact("hdr-js", "ATSH 7E1\r", ">", 1000)
            assertTrue(callbacks.await("hdr-js").ok)
            bridge.disconnect("disc-js")
            assertTrue(callbacks.await("disc-js").ok)
            transport.written.clear()

            synchronized(transport.responseQueue) {
                transport.responseQueue.add("OK\r>")
                transport.responseQueue.add("7E8 03 41 0D 48\r>")
            }
            bridge.pollSpeedWhileHidden()

            assertEquals(listOf("ATSH 7E0\r", "010D\r"), transport.written.toList())
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `only JS speed transactions mark fresh JS speed sample`() = runBlocking {
        val transport = FakeTransport()
        val callbacks = RecordingCallbacks()
        val bridge = NativeObdBridge(transport, callbacks::onResult)
        val captured = CopyOnWriteArrayList<Triple<String, Int?, String>>()
        bridge.onSpeedSample = { cmd, speed, raw -> captured.add(Triple(cmd, speed, raw)) }
        bridge.elapsedClockMs = { 7_654L }
        try {
            synchronized(transport.responseQueue) {
                transport.responseQueue.add("OK\r>")
                transport.responseQueue.add("7E8 03 41 0D 48\r>")
            }
            bridge.pollSpeedWhileHidden()
            assertEquals(0L, bridge.lastJsSpeedSampleElapsedMs())

            synchronized(transport.responseQueue) {
                transport.responseQueue.add("7E8 03 41 0D 48\r>")
            }
            bridge.transact("spd-js", "010D\r", ">", 1000)
            assertTrue(callbacks.await("spd-js").ok)
            assertEquals(7_654L, bridge.lastJsSpeedSampleElapsedMs())

            bridge.elapsedClockMs = { 8_000L }
            synchronized(transport.responseQueue) {
                transport.responseQueue.add("7E8 03 41 0D 48\r>")
            }
            bridge.transact("rpm-js", "010C\r", ">", 1000)
            assertTrue(callbacks.await("rpm-js").ok)
            assertEquals(7_654L, bridge.lastJsSpeedSampleElapsedMs())
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `background speed poll aborts when adapter rejects engine header`() = runBlocking {
        val transport = FakeTransport()
        val bridge = NativeObdBridge(transport) { _, _, _ -> }
        val captured = CopyOnWriteArrayList<Triple<String, Int?, String>>()
        bridge.onSpeedSample = { cmd, speed, raw -> captured.add(Triple(cmd, speed, raw)) }
        try {
            synchronized(transport.responseQueue) {
                transport.responseQueue.add("?\r>")
            }
            try {
                bridge.pollSpeedWhileHidden()
                fail("Ожидалась ошибка смены заголовка")
            } catch (expected: IllegalStateException) {
                assertTrue(expected.message.orEmpty().contains("заголовка"))
            }
            assertEquals(listOf("ATSH 7E0\r"), transport.written.toList())
            assertTrue(captured.isEmpty())
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `camera bridge methods delegate to hooks and reject missing importer`() {
        val bridge = NativeObdBridge(FakeTransport()) { _, _, _ -> }
        try {
            assertEquals("", bridge.getCameraStateJson())
            assertFalse(bridge.importCameraDb())

            var enabled = false
            var tolerance = -1
            var pillOverspeed = false
            var savedUrl = ""
            var importCalls = 0
            var cameraSoundEnabled = false
            var hazardSoundEnabled = false
            var soundVolume = -1
            var soundDuckMusic = false
            var soundChannel = ""
            var warnWithoutOverspeed = false
            var soundTestScenario = ""
            bridge.onGetCameraState = { """{"level":"none"}""" }
            bridge.onSetCameraEnabled = { value -> enabled = value; true }
            bridge.onSetCameraToleranceKmh = { value ->
                if (value !in listOf(0, 10, 15, 20)) {
                    false
                } else {
                    tolerance = value
                    true
                }
            }
            bridge.onSetCameraPillOverspeed = { value -> pillOverspeed = value; true }
            bridge.onSaveCameraFeedUrl = { url -> savedUrl = url; url.startsWith("https://") }
            bridge.onImportCameraDb = { importCalls++; true }
            bridge.onSetCameraSoundEnabled = { value -> cameraSoundEnabled = value; true }
            bridge.onSetCameraHazardSoundEnabled = { value -> hazardSoundEnabled = value; true }
            bridge.onSetCameraSoundVolume = { value ->
                if (value !in 0..100) {
                    false
                } else {
                    soundVolume = value
                    true
                }
            }
            bridge.onSetCameraSoundDuckMusic = { value -> soundDuckMusic = value; true }
            bridge.onSetCameraSoundChannel = { value ->
                if (value !in listOf("main", "navigation", "alarm", "notification", "bluetooth")) {
                    false
                } else {
                    soundChannel = value
                    true
                }
            }
            bridge.onSetCameraWarnWithoutOverspeed = { value -> warnWithoutOverspeed = value; true }
            bridge.onPlayCameraSoundTest = { scenario -> soundTestScenario = scenario; true }

            assertEquals("""{"level":"none"}""", bridge.getCameraStateJson())
            assertTrue(bridge.setCameraEnabled(true))
            assertTrue(enabled)
            assertFalse(bridge.setCameraToleranceKmh(12))
            assertEquals(-1, tolerance)
            assertTrue(bridge.setCameraToleranceKmh(20))
            assertEquals(20, tolerance)
            assertTrue(bridge.setCameraPillOverspeed(true))
            assertTrue(pillOverspeed)
            assertTrue(bridge.setCameraSoundEnabled(true))
            assertTrue(cameraSoundEnabled)
            assertTrue(bridge.setCameraHazardSoundEnabled(true))
            assertTrue(hazardSoundEnabled)
            assertFalse(bridge.setCameraSoundVolume(101))
            assertEquals(-1, soundVolume)
            assertTrue(bridge.setCameraSoundVolume(55))
            assertEquals(55, soundVolume)
            assertTrue(bridge.setCameraSoundDuckMusic(true))
            assertTrue(soundDuckMusic)
            assertFalse(bridge.setCameraSoundChannel("speaker"))
            assertEquals("", soundChannel)
            assertTrue(bridge.setCameraSoundChannel("alarm"))
            assertEquals("alarm", soundChannel)
            assertTrue(bridge.setCameraWarnWithoutOverspeed(true))
            assertTrue(warnWithoutOverspeed)
            assertTrue(bridge.playCameraSoundTest("overspeed"))
            assertEquals("overspeed", soundTestScenario)
            assertTrue(bridge.saveCameraFeedUrl("https://feed.example/cameras.json"))
            assertEquals("https://feed.example/cameras.json", savedUrl)
            assertFalse(bridge.saveCameraFeedUrl("http://evil.example/feed.json"))
            assertTrue(bridge.importCameraDb())
            assertEquals(1, importCalls)

            bridge.onImportCameraDb = null
            assertFalse(bridge.importCameraDb())
        } finally {
            bridge.dispose()
        }
    }

    @Test
    fun `ObdSpeedProbe formats command, monotonic deltas, uiVisible, and engineActive`() {
        val probe = ObdSpeedProbe()
        val first = probe.formatSample(
            command = "010d\r",
            elapsedMs = 10_000L,
            speedKmh = 60,
            uiVisible = true,
            engineActive = true,
        )
        val second = probe.formatSample(
            command = "010D1\r",
            elapsedMs = 10_450L,
            speedKmh = 64,
            uiVisible = false,
            engineActive = true,
        )
        val third = probe.formatSample(
            command = "010D",
            elapsedMs = 15_450L,
            speedKmh = null,
            uiVisible = false,
            engineActive = false,
        )

        assertEquals("cmd=010D elapsedMs=10000 deltaMs=-1 speedKmh=60 uiVisible=true engineActive=true", first)
        assertEquals("cmd=010D1 elapsedMs=10450 deltaMs=450 speedKmh=64 uiVisible=false engineActive=true", second)
        assertEquals("cmd=010D elapsedMs=15450 deltaMs=5000 speedKmh=null uiVisible=false engineActive=false", third)
    }
}
