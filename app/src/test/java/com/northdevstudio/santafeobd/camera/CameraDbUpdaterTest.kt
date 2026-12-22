package com.northdevstudio.santafeobd.camera

import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import java.util.zip.GZIPOutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class CameraDbUpdaterTest {

    private data class MockHttpRequest(
        val method: String,
        val path: String,
        val headers: Map<String, String>,
    ) {
        fun header(name: String): String? = headers[name.lowercase()]
    }

    private data class MockHttpResponse(
        val statusCode: Int,
        val statusText: String = "OK",
        val headers: Map<String, String> = emptyMap(),
        val body: ByteArray = ByteArray(0),
        val advertisedContentLength: Long? = null,
    )

    private class LocalHttpServer(
        private val handler: (MockHttpRequest) -> MockHttpResponse,
    ) {
        private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        private val pool = Executors.newCachedThreadPool()
        private val closed = AtomicBoolean(false)

        val url: String = "http://127.0.0.1:${socket.localPort}/feed.json"

        init {
            pool.execute {
                while (!closed.get()) {
                    val client = try {
                        socket.accept()
                    } catch (_: Exception) {
                        break
                    }
                    pool.execute { handleClient(client) }
                }
            }
        }

        private fun handleClient(client: Socket) {
            client.use { sock ->
                val reader = BufferedReader(InputStreamReader(sock.getInputStream(), StandardCharsets.US_ASCII))
                val requestLine = reader.readLine() ?: return
                val parts = requestLine.split(" ")
                val method = parts.getOrElse(0) { "GET" }
                val path = parts.getOrElse(1) { "/" }
                val headers = LinkedHashMap<String, String>()
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.isEmpty()) break
                    val sep = line.indexOf(':')
                    if (sep > 0) {
                        headers[line.substring(0, sep).trim().lowercase()] = line.substring(sep + 1).trim()
                    }
                }

                val resp = handler(MockHttpRequest(method, path, headers))
                val out = sock.getOutputStream()
                val sb = StringBuilder()
                sb.append("HTTP/1.1 ").append(resp.statusCode).append(' ').append(resp.statusText).append("\r\n")
                sb.append("Connection: close\r\n")
                for ((k, v) in resp.headers) {
                    sb.append(k).append(": ").append(v).append("\r\n")
                }
                if (resp.statusCode != 304) {
                    val contentLen = resp.advertisedContentLength ?: resp.body.size.toLong()
                    sb.append("Content-Length: ").append(contentLen).append("\r\n")
                }
                sb.append("\r\n")
                out.write(sb.toString().toByteArray(StandardCharsets.US_ASCII))
                if (resp.statusCode != 304 && resp.body.isNotEmpty()) {
                    out.write(resp.body)
                }
                out.flush()
            }
        }

        fun close() {
            closed.set(true)
            runCatching { socket.close() }
            pool.shutdownNow()
        }
    }

    private lateinit var tempDir: File
    private val servers = mutableListOf<LocalHttpServer>()

    @Before
    fun setUp() {
        tempDir = Files.createTempDirectory("camera_db_updater_test").toFile()
    }

    @After
    fun tearDown() {
        servers.forEach { it.close() }
        servers.clear()
        tempDir.deleteRecursively()
    }

    private fun startServer(handler: (MockHttpRequest) -> MockHttpResponse): String {
        val server = LocalHttpServer(handler)
        servers.add(server)
        return server.url
    }

    private fun sampleFeedJson(build: Int, cameraCount: Int = 2, startId: Int = 1): String {
        val cams = (0 until cameraCount).joinToString(",") { idx ->
            val id = startId + idx
            val lat = 55.75 + idx * 0.001
            """{"id":$id,"lat":$lat,"lng":37.61,"dir":90,"dirType":1,"angle":30,"distance":450,"speedLimit":60,"type":1}"""
        }
        return """{"schemaVersion":"santafe-cameras/v1","build":$build,"generatedAt":1766150400,"cameras":[$cams]}"""
    }

    private fun gzipBytes(text: String): ByteArray {
        val baos = ByteArrayOutputStream()
        GZIPOutputStream(baos).use { it.write(text.toByteArray(StandardCharsets.UTF_8)) }
        return baos.toByteArray()
    }

    private fun sampleRadarBaseJson(): String = """
        {"meta":{"ver":"3.0","build":4237,"exportDate":"2019-10-25T16:45:00.002Z"},"objects":[
        {"id":2,"lat":54.98206,"lng":37.28391,"type":1,"dirType":1,"dir":230,"distance":600,"revDistance":250,"angle":12,"rank":0,"speedControls":[{"speed":90,"vehicles":[],"type":"current"}],"units":"kph"},
        {"id":4,"lat":54.50817,"lng":55.78729,"type":1,"dirType":3,"dir":307,"distance":500,"revDistance":250,"angle":16,"rank":0,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}],"units":"kph"}
        ]}
    """.trimIndent()

    @Test
    fun `url policy allows https and loopback http only, rejects remote cleartext and file schemes`() = runBlocking {
        assertTrue(CameraDbUpdater.isAllowedFeedUrl("https://example.com/cameras.json"))
        assertTrue(CameraDbUpdater.isAllowedFeedUrl("http://127.0.0.1:8080/feed.json"))
        assertTrue(CameraDbUpdater.isAllowedFeedUrl("http://localhost:9000/feed.json"))
        assertFalse(CameraDbUpdater.isAllowedFeedUrl("http://example.com/cameras.json"))
        assertFalse(CameraDbUpdater.isAllowedFeedUrl("http://192.168.1.10/cameras.json"))
        assertFalse(CameraDbUpdater.isAllowedFeedUrl("file:///etc/passwd"))
        assertFalse(CameraDbUpdater.isAllowedFeedUrl(""))

        val updater = CameraDbUpdater(storageDir = tempDir, defaultFeedUrl = "")
        assertEquals(CameraUpdateResult.NoFeedUrl, updater.updateIfNeeded())

        val rejected = updater.updateIfNeeded(feedUrl = "http://example.com/cameras.json")
        assertTrue("Expected Error for non-loopback http URL, got $rejected", rejected is CameraUpdateResult.Error)
    }

    @Test
    fun `rejects redirect to disallowed cleartext host`() = runBlocking {
        val url = startServer {
            MockHttpResponse(
                statusCode = 302,
                statusText = "Found",
                headers = mapOf("Location" to "http://evil.example.com/cameras.json"),
            )
        }
        val updater = CameraDbUpdater(storageDir = tempDir, defaultFeedUrl = url)
        val result = updater.updateIfNeeded()
        assertTrue("Expected Error on cleartext redirect, got $result", result is CameraUpdateResult.Error)
        assertEquals(302, (result as CameraUpdateResult.Error).httpStatusCode)
    }

    @Test
    fun `downloads feed, persists atomically, enforces 24h TTL, and handles ETag and If-Modified-Since 304`() = runBlocking {
        val requests = AtomicInteger(0)
        val seenIfNoneMatch = AtomicReference<String?>(null)
        val seenIfModifiedSince = AtomicReference<String?>(null)
        val etag = "\"v1-etag\""
        val lastModified = "Sat, 19 Dec 2026 12:00:00 GMT"

        val url = startServer { req ->
            requests.incrementAndGet()
            val inm = req.header("If-None-Match")
            val ims = req.header("If-Modified-Since")
            seenIfNoneMatch.set(inm)
            seenIfModifiedSince.set(ims)

            if (inm == etag) {
                MockHttpResponse(
                    statusCode = 304,
                    statusText = "Not Modified",
                    headers = mapOf("ETag" to etag),
                )
            } else {
                MockHttpResponse(
                    statusCode = 200,
                    headers = mapOf(
                        "Content-Type" to "application/json",
                        "ETag" to etag,
                        "Last-Modified" to lastModified,
                    ),
                    body = sampleFeedJson(build = 101, cameraCount = 3).toByteArray(StandardCharsets.UTF_8),
                )
            }
        }

        val clock = AtomicLong(1_000_000L)
        val updater = CameraDbUpdater(
            storageDir = tempDir,
            defaultFeedUrl = url,
            wallClockMs = { clock.get() },
        )

        // 1. Initial download -> 200 Updated
        val first = updater.updateIfNeeded()
        assertTrue("Expected Updated, got $first", first is CameraUpdateResult.Updated)
        val updated = first as CameraUpdateResult.Updated
        assertEquals(3, updated.validCount)
        assertEquals(101, updated.meta.build)
        assertEquals(etag, updated.meta.etag)
        assertEquals(lastModified, updated.meta.lastModified)
        assertEquals(1, requests.get())
        assertTrue(File(tempDir, CameraDbUpdater.PRIMARY_FILE_NAME).isFile)
        assertTrue(File(tempDir, CameraDbUpdater.META_FILE_NAME).isFile)
        assertFalse(File(tempDir, "cameras_v1.bin.tmp").exists())

        // 2. Within 24h TTL -> SkippedTtl (zero extra HTTP requests)
        clock.addAndGet(23L * 60L * 60L * 1000L)
        val skipped = updater.updateIfNeeded()
        assertTrue("Expected SkippedTtl, got $skipped", skipped is CameraUpdateResult.SkippedTtl)
        assertEquals(1, requests.get())

        // 3. Past 24h TTL -> sends If-None-Match & If-Modified-Since -> 304 NotModified
        clock.addAndGet(2L * 60L * 60L * 1000L)
        val notMod = updater.updateIfNeeded()
        assertTrue("Expected NotModified, got $notMod", notMod is CameraUpdateResult.NotModified)
        assertEquals(2, requests.get())
        assertEquals(etag, seenIfNoneMatch.get())
        assertEquals(lastModified, seenIfModifiedSince.get())
        assertEquals(clock.get(), (notMod as CameraUpdateResult.NotModified).meta.lastSuccessWallMs)

        // 4. Right after 304, TTL is refreshed again -> SkippedTtl
        val skippedAfter304 = updater.updateIfNeeded()
        assertTrue(skippedAfter304 is CameraUpdateResult.SkippedTtl)
        assertEquals(2, requests.get())

        // 5. Forced update bypasses TTL -> hits server and gets 304
        val forced = updater.updateIfNeeded(force = true)
        assertTrue(forced is CameraUpdateResult.NotModified)
        assertEquals(3, requests.get())
    }

    @Test
    fun `stale filterVersion cache triggers one full refresh without conditional headers`() = runBlocking {
        val requests = AtomicInteger(0)
        val seenIfNoneMatch = AtomicReference<String?>(null)
        val etag = "\"v2-etag\""

        val url = startServer { req ->
            requests.incrementAndGet()
            seenIfNoneMatch.set(req.header("If-None-Match"))
            MockHttpResponse(
                statusCode = 200,
                headers = mapOf(
                    "Content-Type" to "application/json",
                    "ETag" to etag,
                ),
                body = sampleFeedJson(build = 303, cameraCount = 3).toByteArray(StandardCharsets.UTF_8),
            )
        }

        val clock = AtomicLong(5_000_000L)
        val updater = CameraDbUpdater(
            storageDir = tempDir,
            defaultFeedUrl = url,
            wallClockMs = { clock.get() },
        )

        val first = updater.updateIfNeeded()
        assertTrue(first is CameraUpdateResult.Updated)
        assertEquals(CameraDbUpdater.CURRENT_FILTER_VERSION, (first as CameraUpdateResult.Updated).meta.filterVersion)

        // Simulate a cache written by an older hazard filter.
        val metaFile = File(tempDir, CameraDbUpdater.META_FILE_NAME)
        val rewritten = metaFile.readText(StandardCharsets.UTF_8)
            .replace(Regex("\"filterVersion\"\\s*:\\s*\\d+"), "\"filterVersion\":0")
        assertTrue(rewritten.contains("\"filterVersion\":0"))
        metaFile.writeText(rewritten, StandardCharsets.UTF_8)

        // Within TTL, but stale filter must bypass TTL and conditional headers.
        clock.addAndGet(60L * 60L * 1000L)
        seenIfNoneMatch.set(etag)
        val refreshed = updater.updateIfNeeded()
        assertTrue("Expected Updated, got $refreshed", refreshed is CameraUpdateResult.Updated)
        assertEquals(CameraDbUpdater.CURRENT_FILTER_VERSION, (refreshed as CameraUpdateResult.Updated).meta.filterVersion)
        assertEquals(null, seenIfNoneMatch.get())
        assertEquals(2, requests.get())

        // Current filterVersion persists -> next call stays on TTL cache.
        val skipped = updater.updateIfNeeded()
        assertTrue("Expected SkippedTtl, got $skipped", skipped is CameraUpdateResult.SkippedTtl)
        assertEquals(2, requests.get())
    }

    @Test
    fun `transparently decompresses gzip HTTP response`() = runBlocking {
        val url = startServer {
            val gz = gzipBytes(sampleFeedJson(build = 202, cameraCount = 4))
            MockHttpResponse(
                statusCode = 200,
                headers = mapOf(
                    "Content-Type" to "application/json",
                    "Content-Encoding" to "gzip",
                ),
                body = gz,
            )
        }

        val updater = CameraDbUpdater(storageDir = tempDir, defaultFeedUrl = url)
        val result = updater.updateIfNeeded()
        assertTrue("Expected Updated from gzip response, got $result", result is CameraUpdateResult.Updated)
        val updated = result as CameraUpdateResult.Updated
        assertEquals(4, updated.database.size)
        assertEquals(202, updated.database.meta.build)
    }

    @Test
    fun `HTTP 500, malformed JSON, zero cameras, invalid angle, and oversized feed preserve previous valid database`() = runBlocking {
        val mode = AtomicReference("ok")
        val url = startServer {
            when (mode.get()) {
                "ok" -> MockHttpResponse(
                    statusCode = 200,
                    body = sampleFeedJson(build = 10, cameraCount = 2).toByteArray(),
                )

                "500" -> MockHttpResponse(
                    statusCode = 500,
                    statusText = "Internal Server Error",
                    body = "Internal Server Error".toByteArray(),
                )

                "malformed" -> MockHttpResponse(
                    statusCode = 200,
                    body = """{"schemaVersion":1,"cameras":[{broken""".toByteArray(),
                )

                "empty" -> MockHttpResponse(
                    statusCode = 200,
                    body = """{"schemaVersion":1,"build":11,"cameras":[]}""".toByteArray(),
                )

                "bad_angle" -> MockHttpResponse(
                    statusCode = 200,
                    body = """{"schemaVersion":1,"build":12,"cameras":[{"id":1,"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":180,"speedLimit":60}]}""".toByteArray(),
                )

                else -> MockHttpResponse(
                    statusCode = 200,
                    body = sampleFeedJson(build = 13, cameraCount = 80).toByteArray(),
                )
            }
        }

        val updater = CameraDbUpdater(
            storageDir = tempDir,
            defaultFeedUrl = url,
            parseConfig = CameraFeedParseConfig(maxBytes = 2_048L),
        )
        assertTrue(updater.updateIfNeeded(force = true) is CameraUpdateResult.Updated)

        mode.set("500")
        val err500 = updater.updateIfNeeded(force = true)
        assertTrue(err500 is CameraUpdateResult.Error)
        assertEquals(500, (err500 as CameraUpdateResult.Error).httpStatusCode)

        mode.set("malformed")
        assertTrue(updater.updateIfNeeded(force = true) is CameraUpdateResult.Error)

        mode.set("empty")
        assertTrue(updater.updateIfNeeded(force = true) is CameraUpdateResult.Error)

        mode.set("bad_angle")
        assertTrue(updater.updateIfNeeded(force = true) is CameraUpdateResult.Error)

        mode.set("too_big")
        assertTrue(updater.updateIfNeeded(force = true) is CameraUpdateResult.Error)

        // Original build 10 must remain completely intact!
        val loaded = updater.loadDatabase()
        assertNotNull(loaded)
        assertEquals(10, loaded!!.database.meta.build)
        assertEquals(2, loaded.database.size)
        assertFalse(loaded.restoredFromBackup)
    }

    @Test
    fun `mid-stream connection cut fails cleanly without corrupting existing database`() = runBlocking {
        val updater = CameraDbUpdater(storageDir = tempDir)
        val seedResult = updater.importLocalJson({ sampleFeedJson(build = 55, cameraCount = 2).byteInputStream() })
        assertTrue(seedResult is CameraUpdateResult.Updated)

        // Advertise 5000 bytes, send partial JSON, then drop TCP connection
        val cutUrl = startServer {
            MockHttpResponse(
                statusCode = 200,
                headers = mapOf("Content-Type" to "application/json"),
                body = """{"schemaVersion":1,"build":56,"cameras":[{"id":1,"lat":55.75,"lng":37.61""".toByteArray(),
                advertisedContentLength = 5_000L,
            )
        }

        val result = updater.updateIfNeeded(feedUrl = cutUrl, force = true)
        assertTrue("Expected Error on truncated TCP stream, got $result", result is CameraUpdateResult.Error)

        val loaded = updater.loadDatabase()
        assertNotNull(loaded)
        assertEquals(55, loaded!!.database.meta.build)
        assertFalse(File(tempDir, "cameras_v1.bin.tmp").exists())
    }

    @Test
    fun `rotates primary to bak on update and rolls back automatically when primary CRC is corrupted`() = runBlocking {
        val buildNum = AtomicInteger(100)
        val url = startServer {
            val b = buildNum.get()
            MockHttpResponse(
                statusCode = 200,
                headers = mapOf("ETag" to "\"etag-$b\""),
                body = sampleFeedJson(build = b, cameraCount = if (b == 100) 2 else 3, startId = b).toByteArray(),
            )
        }

        val updater = CameraDbUpdater(storageDir = tempDir, defaultFeedUrl = url)

        // Write v100 -> primary=v100
        assertTrue(updater.updateIfNeeded(force = true) is CameraUpdateResult.Updated)
        assertFalse(File(tempDir, CameraDbUpdater.BACKUP_FILE_NAME).exists())

        // Write v200 -> backup=v100, primary=v200
        buildNum.set(200)
        assertTrue(updater.updateIfNeeded(force = true) is CameraUpdateResult.Updated)
        assertTrue(File(tempDir, CameraDbUpdater.BACKUP_FILE_NAME).isFile)

        // Corrupt primary CRC on disk (flip last byte)
        val primary = File(tempDir, CameraDbUpdater.PRIMARY_FILE_NAME)
        val corruptedBytes = primary.readBytes().also { bytes ->
            bytes[bytes.lastIndex] = (bytes[bytes.lastIndex].toInt() xor 0xFF).toByte()
        }
        primary.writeBytes(corruptedBytes)

        // loadDatabase() must detect CRC mismatch, roll back to v100 from .bak, and heal primary
        val rolledBack = updater.loadDatabase()
        assertNotNull(rolledBack)
        assertTrue(rolledBack!!.restoredFromBackup)
        assertEquals(100, rolledBack.database.meta.build)
        assertEquals(2, rolledBack.database.size)
        // Stale v200 ETag must be cleared on rollback so next update can recover v200
        assertNull(rolledBack.meta?.etag)

        // Second loadDatabase() now reads healed primary cleanly without backup restore
        val afterHeal = updater.loadDatabase()
        assertNotNull(afterHeal)
        assertFalse(afterHeal!!.restoredFromBackup)
        assertEquals(100, afterHeal.database.meta.build)
    }

    @Test
    fun `single-flight deduplicates concurrent updateIfNeeded calls into a single HTTP request`() = runBlocking {
        val requestCount = AtomicInteger(0)
        val serverEntered = CountDownLatch(1)
        val releaseServer = CountDownLatch(1)

        val url = startServer {
            requestCount.incrementAndGet()
            serverEntered.countDown()
            releaseServer.await(5, TimeUnit.SECONDS)
            MockHttpResponse(
                statusCode = 200,
                body = sampleFeedJson(build = 303, cameraCount = 5).toByteArray(),
            )
        }

        val updater = CameraDbUpdater(storageDir = tempDir, defaultFeedUrl = url)

        val jobs = (1..8).map {
            async(Dispatchers.Default) {
                updater.updateIfNeeded(force = true)
            }
        }
        assertTrue("Server did not receive initial request in time", serverEntered.await(5, TimeUnit.SECONDS))
        Thread.sleep(100L)
        releaseServer.countDown()

        val results = jobs.awaitAll()
        assertEquals(1, requestCount.get())
        for (res in results) {
            assertTrue("All concurrent callers should receive Updated, got $res", res is CameraUpdateResult.Updated)
            assertEquals(303, (res as CameraUpdateResult.Updated).meta.build)
        }
    }

    @Test
    fun `local import waits for an active HTTP update flight and applies after it`() = runBlocking {
        val serverEntered = CountDownLatch(1)
        val releaseServer = CountDownLatch(1)

        val url = startServer {
            serverEntered.countDown()
            releaseServer.await(5, TimeUnit.SECONDS)
            MockHttpResponse(
                statusCode = 200,
                body = sampleFeedJson(build = 303, cameraCount = 5).toByteArray(),
            )
        }
        val updater = CameraDbUpdater(storageDir = tempDir, defaultFeedUrl = url)
        val importFile = File(tempDir, "import_during_http.json").apply {
            writeText(sampleFeedJson(build = 77, cameraCount = 3))
        }

        val httpJob = async(Dispatchers.Default) { updater.updateIfNeeded(force = true) }
        assertTrue("Server did not receive request in time", serverEntered.await(5, TimeUnit.SECONDS))

        val importJob = async(Dispatchers.Default) { updater.importLocalJson(importFile) }
        assertNull(
            "Import must wait for the in-flight HTTP update",
            withTimeoutOrNull(300L) { importJob.await() },
        )

        releaseServer.countDown()
        val httpResult = httpJob.await()
        val importResult = importJob.await()
        assertTrue("Expected Updated from HTTP, got $httpResult", httpResult is CameraUpdateResult.Updated)
        assertEquals(303, (httpResult as CameraUpdateResult.Updated).meta.build)
        assertTrue("Expected Updated from import, got $importResult", importResult is CameraUpdateResult.Updated)
        assertEquals(77, (importResult as CameraUpdateResult.Updated).meta.build)

        val loaded = updater.loadDatabase()
        assertNotNull(loaded)
        assertEquals(77, loaded!!.database.meta.build)
        assertEquals(3, loaded.database.size)
    }

    @Test
    fun `HTTP update waits for an active local import flight`() = runBlocking {
        val importReading = CountDownLatch(1)
        val releaseImport = CountDownLatch(1)
        val requestCount = AtomicInteger(0)
        val url = startServer {
            requestCount.incrementAndGet()
            MockHttpResponse(
                statusCode = 200,
                body = sampleFeedJson(build = 404, cameraCount = 2).toByteArray(),
            )
        }
        val updater = CameraDbUpdater(storageDir = tempDir, defaultFeedUrl = url)
        val payload = sampleFeedJson(build = 88, cameraCount = 4).toByteArray()

        val importJob = async(Dispatchers.Default) {
            updater.importLocalJson(
                inputProvider = {
                    object : java.io.ByteArrayInputStream(payload) {
                        private var gated = false
                        override fun read(b: ByteArray, off: Int, len: Int): Int {
                            if (!gated) {
                                gated = true
                                importReading.countDown()
                                releaseImport.await(5, TimeUnit.SECONDS)
                            }
                            return super.read(b, off, len)
                        }
                    }
                },
            )
        }
        assertTrue("Import did not start reading in time", importReading.await(5, TimeUnit.SECONDS))

        val httpJob = async(Dispatchers.Default) { updater.updateIfNeeded(force = true) }
        assertNull(
            "HTTP update must wait for the active import flight",
            withTimeoutOrNull(300L) { httpJob.await() },
        )
        assertEquals(0, requestCount.get())

        releaseImport.countDown()
        val importResult = importJob.await()
        val httpResult = httpJob.await()
        assertTrue("Expected Updated from import, got $importResult", importResult is CameraUpdateResult.Updated)
        assertEquals(88, (importResult as CameraUpdateResult.Updated).meta.build)
        assertTrue("Expected Updated from HTTP, got $httpResult", httpResult is CameraUpdateResult.Updated)
        assertEquals(404, (httpResult as CameraUpdateResult.Updated).meta.build)
        assertEquals(1, requestCount.get())

        val loaded = updater.loadDatabase()
        assertNotNull(loaded)
        assertEquals(404, loaded!!.database.meta.build)
        assertEquals(2, loaded.database.size)
    }

    @Test
    fun `cancelled in-flight owner does not poison a waiting caller`() = runBlocking {
        val updater = CameraDbUpdater(storageDir = tempDir, defaultFeedUrl = "http://127.0.0.1:1/x.json")
        val ownerStarted = CountDownLatch(1)
        val cancelOwner = CountDownLatch(1)

        val owner = async(Dispatchers.Default) {
            updater.importLocalJson(
                inputProvider = {
                    object : java.io.InputStream() {
                        private var entered = false
                        override fun read(): Int {
                            if (!entered) {
                                entered = true
                                ownerStarted.countDown()
                            }
                            cancelOwner.await(5, TimeUnit.SECONDS)
                            throw CancellationException("owner cancelled mid-IO")
                        }
                    }
                },
            )
        }
        assertTrue("Owner did not start reading in time", ownerStarted.await(5, TimeUnit.SECONDS))

        val waiterUrl = startServer {
            MockHttpResponse(
                statusCode = 200,
                body = sampleFeedJson(build = 909, cameraCount = 2).toByteArray(),
            )
        }
        val waiter = async(Dispatchers.Default) { updater.updateIfNeeded(feedUrl = waiterUrl, force = true) }

        assertNull(
            "Waiter must wait for the in-flight import",
            withTimeoutOrNull(300L) { waiter.await() },
        )

        cancelOwner.countDown()

        val ownerOutcome = runCatching { owner.await() }
        assertTrue("Owner should surface its own cancellation", ownerOutcome.isFailure)
        assertTrue(
            "Owner failure must be its own CancellationException",
            ownerOutcome.exceptionOrNull() is CancellationException,
        )

        val waiterResult = waiter.await()
        assertTrue("Waiter should retry and succeed, got $waiterResult", waiterResult is CameraUpdateResult.Updated)
        assertEquals(909, (waiterResult as CameraUpdateResult.Updated).meta.build)
    }

    @Test
    fun `same-feed caller joins the in-flight HTTP update instead of re-fetching`() = runBlocking {
        val firstRequest = CountDownLatch(1)
        val releaseFirst = CountDownLatch(1)
        val requestCount = AtomicInteger(0)
        val url = startServer {
            if (requestCount.incrementAndGet() == 1) {
                firstRequest.countDown()
                releaseFirst.await(5, TimeUnit.SECONDS)
            }
            MockHttpResponse(
                statusCode = 200,
                body = sampleFeedJson(build = 707, cameraCount = 3).toByteArray(),
            )
        }
        val updater = CameraDbUpdater(storageDir = tempDir, defaultFeedUrl = url)

        val owner = async(Dispatchers.Default) { updater.updateIfNeeded(force = true) }
        assertTrue("Owner did not reach the server in time", firstRequest.await(5, TimeUnit.SECONDS))

        val joiner = async(Dispatchers.Default) { updater.updateIfNeeded(force = true) }
        assertNull(
            "Joiner must wait for the in-flight owner flight",
            withTimeoutOrNull(300L) { joiner.await() },
        )
        assertEquals(1, requestCount.get())

        releaseFirst.countDown()

        val ownerResult = owner.await()
        val joinerResult = joiner.await()
        assertTrue("Owner should report Updated, got $ownerResult", ownerResult is CameraUpdateResult.Updated)
        assertEquals(707, (ownerResult as CameraUpdateResult.Updated).meta.build)
        assertTrue("Joiner should return the same Updated result, got $joinerResult", joinerResult is CameraUpdateResult.Updated)
        assertEquals(707, (joinerResult as CameraUpdateResult.Updated).meta.build)
        assertEquals("Joiner must not re-fetch: exactly one HTTP request", 1, requestCount.get())
    }

    @Test
    fun `downloads and converts RadarBase main json directly without an external converter`() = runBlocking {
        val url = startServer {
            MockHttpResponse(
                statusCode = 200,
                headers = mapOf("Content-Type" to "application/json"),
                body = sampleRadarBaseJson().toByteArray(StandardCharsets.UTF_8),
            )
        }
        val updater = CameraDbUpdater(storageDir = tempDir, defaultFeedUrl = url)

        val result = updater.updateIfNeeded()
        assertTrue("Expected Updated, got $result", result is CameraUpdateResult.Updated)
        val updated = result as CameraUpdateResult.Updated
        assertEquals(2, updated.validCount)
        assertEquals(0, updated.rejectedCount)
        assertEquals(4237, updated.meta.build)
        assertEquals(1_572_021_900L, updated.meta.generatedAtEpochSec)
        assertEquals(url, updated.meta.sourceUrl)
        val cam0 = updated.database.recordAt(0)
        assertEquals(2, cam0.id)
        assertEquals(55.175537, cam0.lat, 1e-6)
        assertEquals(37.477386, cam0.lng, 1e-6)
        assertEquals(90, cam0.speedLimitKmh)

        val loaded = updater.loadDatabase()
        assertNotNull(loaded)
        assertEquals(2, loaded!!.database.size)
        assertEquals(4237, loaded.database.meta.build)
    }

    @Test
    fun `decompresses explicit gzip RadarBase feed without Content-Encoding`() = runBlocking {
        val url = startServer {
            MockHttpResponse(
                statusCode = 200,
                headers = mapOf("Content-Type" to "application/octet-stream"),
                body = gzipBytes(sampleRadarBaseJson()),
            )
        }
        val updater = CameraDbUpdater(storageDir = tempDir, defaultFeedUrl = url)

        val result = updater.updateIfNeeded()
        assertTrue("Expected Updated from .gz feed, got $result", result is CameraUpdateResult.Updated)
        val updated = result as CameraUpdateResult.Updated
        assertEquals(2, updated.validCount)
        assertEquals(4237, updated.meta.build)
        assertEquals(1_572_021_900L, updated.meta.generatedAtEpochSec)
        assertEquals(55.175537, updated.database.recordAt(0).lat, 1e-6)
        assertEquals(37.477386, updated.database.recordAt(0).lng, 1e-6)

        val importFile = File(tempDir, "radarbase.json.gz").apply {
            writeBytes(gzipBytes(sampleRadarBaseJson()))
        }
        val imported = updater.importLocalJson(importFile)
        assertTrue("Expected Updated from local .gz import, got $imported", imported is CameraUpdateResult.Updated)
        assertEquals(2, (imported as CameraUpdateResult.Updated).database.size)
    }

    @Test
    fun `imports local JSON file atomically and enforces size limit and validation`() = runBlocking {
        val updater = CameraDbUpdater(
            storageDir = tempDir,
            parseConfig = CameraFeedParseConfig(maxBytes = 4_096L),
        )

        val validFile = File(tempDir, "import_v1.json").apply {
            writeText(sampleFeedJson(build = 77, cameraCount = 3))
        }
        val firstImport = updater.importLocalJson(validFile)
        assertTrue(firstImport is CameraUpdateResult.Updated)
        val meta = updater.loadMeta()
        assertNotNull(meta)
        assertEquals(CameraDbUpdater.LOCAL_IMPORT_SOURCE, meta!!.sourceUrl)
        assertEquals(77, meta.build)
        assertEquals(3, meta.cameraCount)
        assertNull(meta.etag)

        // Second valid import rotates v77 -> .bak
        val validFile2 = File(tempDir, "import_v2.json").apply {
            writeText(sampleFeedJson(build = 78, cameraCount = 4))
        }
        assertTrue(updater.importLocalJson(validFile2) is CameraUpdateResult.Updated)
        assertTrue(File(tempDir, CameraDbUpdater.BACKUP_FILE_NAME).isFile)

        // Oversized import is rejected without touching v78
        val oversizedFile = File(tempDir, "too_big.json").apply {
            writeText(sampleFeedJson(build = 79, cameraCount = 100))
        }
        val tooBigResult = updater.importLocalJson(oversizedFile)
        assertTrue(tooBigResult is CameraUpdateResult.Error)
        assertTrue((tooBigResult as CameraUpdateResult.Error).cause is CameraFeedTooLargeException)

        val loaded = updater.loadDatabase()
        assertNotNull(loaded)
        assertEquals(78, loaded!!.database.meta.build)
        assertEquals(4, loaded.database.size)
    }
}
