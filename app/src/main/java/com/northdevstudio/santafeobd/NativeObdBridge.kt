package com.northdevstudio.santafeobd

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.util.Log
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import java.io.File
import java.util.Base64
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

interface UsbBridgeTransport {
    suspend fun connect(baudRate: Int): Result<Unit>
    suspend fun disconnect()
    suspend fun write(data: ByteArray)
    suspend fun readUntilPrompt(prompt: Char, timeoutMs: Long): String
    fun hasDeviceAttached(): Boolean
    fun release()
}

class NativeObdBridge(
    private val transport: UsbBridgeTransport,
    private val onResult: (requestId: String, ok: Boolean, payload: String) -> Unit,
    private val appContext: Context?,
) {
    constructor(
        transport: UsbBridgeTransport,
        onResult: (requestId: String, ok: Boolean, payload: String) -> Unit,
    ) : this(transport, onResult, null)
    /** Optional hook for web-reported engine state (set by ObdSession). */
    @Volatile
    var onEngineState: (active: Boolean) -> Unit = { _ -> Unit }

    /** Optional hook fired once the web dashboard completes its first painted frame. */
    @Volatile
    var onAppReady: () -> Unit = {}

    /** Optional hook syncing the user's selected accent theme for the native splash screen. */
    @Volatile
    var onAccentThemeChanged: (themeId: String) -> Unit = { _ -> Unit }

    /** Optional hook persisting an engine-hours JSON backup in SharedPreferences. */
    @Volatile
    var onSaveHoursBackup: (json: String) -> Boolean = { _ -> false }

    /** Optional hook reading the engine-hours JSON backup from SharedPreferences. */
    @Volatile
    var onLoadHoursBackup: () -> String = { "" }

    /** Optional hook opening the system document picker; owned by MainActivity. */
    @Volatile
    var onSaveTripFile: ((fileName: String, mimeType: String, bytes: ByteArray) -> Boolean)? = null

    /** Optional hook fired on every completed 010D speed transaction (passive sniffer & F0 probe). */
    @Volatile
    var onSpeedSample: (command: String, speedKmh: Int?, rawResponse: String) -> Unit = { _, _, _ -> Unit }

    /** Optional hook returning the latest serialized GPS + camera DB status JSON. */
    @Volatile
    var onGetGpsStatus: () -> String = { "" }

    /** Optional hook requesting Android location runtime permissions; owned by MainActivity. */
    @Volatile
    var onRequestLocationPermission: (() -> Boolean)? = null

    /** Optional hook opening Android system location settings. */
    @Volatile
    var onOpenLocationSettings: () -> Unit = {}

    /** Optional hook triggering a manual camera database refresh. */
    @Volatile
    var onRefreshCameraDb: () -> Boolean = { false }

    /** Optional hook returning the latest serialized camera settings + alert state JSON. */
    @Volatile
    var onGetCameraState: () -> String = { "" }

    /** Optional hook toggling camera zones; returns false when rejected. */
    @Volatile
    var onSetCameraEnabled: (Boolean) -> Boolean = { true }

    /** Optional hook changing the overspeed grace (0/10/15/20 km/h); returns false on invalid value. */
    @Volatile
    var onSetCameraToleranceKmh: (Int) -> Boolean = { false }

    /** Optional hook toggling overspeed indication on the floating pill. */
    @Volatile
    var onSetCameraPillOverspeed: (Boolean) -> Boolean = { true }

    /** Optional hook saving/clearing the camera feed URL override; returns false on disallowed URL. */
    @Volatile
    var onSaveCameraFeedUrl: (String) -> Boolean = { false }

    /** Optional hook opening the document picker to import a local camera JSON; owned by MainActivity. */
    @Volatile
    var onImportCameraDb: (() -> Boolean)? = null

    /** Optional hook toggling audible camera zone cues. */
    @Volatile
    var onSetCameraSoundEnabled: (Boolean) -> Boolean = { true }

    /** Optional hook toggling audible hazard cues. */
    @Volatile
    var onSetCameraHazardSoundEnabled: (Boolean) -> Boolean = { true }

    /** Optional hook changing alert volume (0..100); returns false for invalid values. */
    @Volatile
    var onSetCameraSoundVolume: (Int) -> Boolean = { false }

    /** Optional hook toggling transient audio focus ducking for alerts. */
    @Volatile
    var onSetCameraSoundDuckMusic: (Boolean) -> Boolean = { true }

    /** Optional hook changing alert output channel (main/bluetooth/speaker); returns false for unknown values. */
    @Volatile
    var onSetCameraSoundChannel: (String) -> Boolean = { false }

    /** Optional hook toggling soft camera warnings without overspeed. */
    @Volatile
    var onSetCameraWarnWithoutOverspeed: (Boolean) -> Boolean = { true }

    /** Optional hook playing a test cue for the given scenario; returns false when rejected. */
    @Volatile
    var onPlayCameraSoundTest: (String) -> Boolean = { false }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val ioMutex = Mutex()
    private val stateLock = Any()

    private var activeConnect: Job? = null
    private var activeRead: Job? = null

    /** Monotonic clock used to timestamp fresh JS 010D samples; injectable for JVM tests. */
    internal var elapsedClockMs: () -> Long = {
        runCatching { SystemClock.elapsedRealtime() }.getOrElse { System.nanoTime() / 1_000_000L }
    }

    @Volatile
    private var lastJsSpeedSampleAtMs: Long = 0L

    @Volatile
    private var lastJsHeader: String? = null

    private val headerCommandPattern = Regex("^ATSH\\s+([0-9A-F]{3,8})$")

    fun lastJsSpeedSampleElapsedMs(): Long = lastJsSpeedSampleAtMs

    private fun trackJsHeaderCommand(text: String) {
        val normalized = text.trim().uppercase()
        val headerMatch = headerCommandPattern.matchEntire(normalized)
        if (headerMatch != null) {
            lastJsHeader = headerMatch.groupValues[1]
            return
        }
        if (normalized == "ATZ" || normalized == "ATD" || normalized == "ATWS") {
            lastJsHeader = null
        }
    }

    private suspend fun restoreJsHeaderLocked() {
        val jsHeader = lastJsHeader ?: return
        if (jsHeader.equals(BackgroundSpeedPolling.ENGINE_HEADER, ignoreCase = true)) return
        val restoreCommand = "ATSH $jsHeader\r"
        // Restore must complete even if the background poller is being cancelled, otherwise
        // the ELM327 stays on 7E0 and the next JS PID would target the wrong ECU.
        withContext(NonCancellable) {
            runCatching {
                ObdReadOnlyPolicy.assertAllowed(restoreCommand)
                transport.write(restoreCommand.toByteArray(Charsets.US_ASCII))
                val restoreResponse = transport.readUntilPrompt(
                    prompt = '>',
                    timeoutMs = BackgroundSpeedPolling.HEADER_TIMEOUT_MS,
                )
                if (restoreResponse.contains('?')) {
                    throw IllegalStateException("ELM327 отклонил восстановление заголовка: $restoreResponse")
                }
            }.onFailure { error ->
                if (error is CancellationException) throw error
                Log.w(TAG, "Failed to restore ELM327 header to $jsHeader: ${error.message}", error)
            }
        }
    }

    @JavascriptInterface
    fun connect(requestId: String, baudRate: Int) {
        val job = scope.launch(start = CoroutineStart.LAZY) {
            runBridgeCall(requestId) {
                val result = ioMutex.withLock {
                    lastJsHeader = null
                    transport.connect(baudRate)
                }
                result.exceptionOrNull()?.let { throw it }
                ""
            }
        }
        job.invokeOnCompletion { cause ->
            synchronized(stateLock) {
                if (activeConnect === job) {
                    activeConnect = null
                }
            }
            if (cause is CancellationException && scope.isActive) {
                onResult(requestId, false, "Подключение к USB-адаптеру отменено")
            }
        }
        synchronized(stateLock) {
            activeConnect?.cancel()
            activeConnect = job
        }
        job.start()
    }

    @JavascriptInterface
    fun disconnect(requestId: String) {
        synchronized(stateLock) {
            activeConnect?.cancel()
            activeConnect = null
            activeRead?.cancel()
            activeRead = null
        }
        scope.launch {
            runBridgeCall(requestId) {
                ioMutex.withLock {
                    lastJsHeader = null
                    transport.disconnect()
                }
                ""
            }
        }
    }

    @JavascriptInterface
    fun write(requestId: String, text: String) {
        scope.launch {
            runBridgeCall(requestId) {
                ObdReadOnlyPolicy.assertAllowed(text)
                ioMutex.withLock {
                    transport.write(text.toByteArray(Charsets.US_ASCII))
                }
                ""
            }
        }
    }

    @JavascriptInterface
    fun readUntilPrompt(requestId: String, prompt: String, timeoutMs: Int) {
        val job = scope.launch(start = CoroutineStart.LAZY) {
            runBridgeCall(requestId) {
                ioMutex.withLock {
                    transport.readUntilPrompt(
                        prompt = prompt.firstOrNull() ?: '>',
                        timeoutMs = timeoutMs.toLong().coerceAtLeast(1L)
                    )
                }
            }
        }
        job.invokeOnCompletion { cause ->
            synchronized(stateLock) {
                if (activeRead === job) {
                    activeRead = null
                }
            }
            if (cause is CancellationException && scope.isActive) {
                onResult(requestId, false, "Чтение ответа ELM327 отменено")
            }
        }
        synchronized(stateLock) {
            activeRead?.cancel()
            activeRead = job
        }
        job.start()
    }

    @JavascriptInterface
    fun transact(requestId: String, text: String, prompt: String, timeoutMs: Int) {
        val job = scope.launch(start = CoroutineStart.LAZY) {
            runBridgeCall(requestId) {
                ObdReadOnlyPolicy.assertAllowed(text)
                val promptChar = prompt.firstOrNull() ?: '>'
                val readTimeoutMs = timeoutMs.toLong().coerceAtLeast(1L)
                val response = ioMutex.withLock {
                    transport.write(text.toByteArray(Charsets.US_ASCII))
                    val read = transport.readUntilPrompt(
                        prompt = promptChar,
                        timeoutMs = readTimeoutMs,
                    )
                    trackJsHeaderCommand(text)
                    read
                }
                if (ObdSpeedProbe.isSpeedPidCommand(text)) {
                    lastJsSpeedSampleAtMs = elapsedClockMs()
                    runCatching {
                        onSpeedSample(
                            ObdSpeedProbe.normalizeCommand(text),
                            ObdSpeedProbe.parseSpeedKmh(response),
                            response,
                        )
                    }
                }
                response
            }
        }
        job.invokeOnCompletion { cause ->
            synchronized(stateLock) {
                if (activeRead === job) {
                    activeRead = null
                }
            }
            if (cause is CancellationException && scope.isActive) {
                onResult(requestId, false, "Чтение ответа ELM327 отменено")
            }
        }
        synchronized(stateLock) {
            activeRead?.cancel()
            activeRead = job
        }
        job.start()
    }

    /**
     * Sends ATSH 7E0 + 010D under one IO lock for the hidden-UI background poller.
     * Keeps the read-only policy and feeds the same [onSpeedSample] hook as JS polling.
     */
    suspend fun pollSpeedWhileHidden() {
        val headerCommand = "ATSH ${BackgroundSpeedPolling.ENGINE_HEADER}\r"
        val speedCommand = "${BackgroundSpeedPolling.SPEED_PID}\r"
        ObdReadOnlyPolicy.assertAllowed(headerCommand + speedCommand)
        val response = ioMutex.withLock {
            transport.write(headerCommand.toByteArray(Charsets.US_ASCII))
            val headerResponse = transport.readUntilPrompt(
                prompt = '>',
                timeoutMs = BackgroundSpeedPolling.HEADER_TIMEOUT_MS,
            )
            if (headerResponse.contains('?')) {
                throw IllegalStateException("ELM327 отклонил смену заголовка: $headerResponse")
            }
            val speedResponse = try {
                transport.write(speedCommand.toByteArray(Charsets.US_ASCII))
                transport.readUntilPrompt(
                    prompt = '>',
                    timeoutMs = BackgroundSpeedPolling.SPEED_TIMEOUT_MS,
                )
            } finally {
                restoreJsHeaderLocked()
            }
            speedResponse
        }
        runCatching {
            onSpeedSample(
                BackgroundSpeedPolling.SPEED_PID,
                ObdSpeedProbe.parseSpeedKmh(response),
                response,
            )
        }
    }

    @JavascriptInterface
    fun hasAdapter(): Boolean = transport.hasDeviceAttached()

    /** Telemetry-derived engine state from the web layer; not an OBD command. */
    @JavascriptInterface
    fun setEngineActive(active: Boolean) {
        onEngineState(active)
    }

    /** Signals that React mounted and painted the initial dashboard frame; not an OBD command. */
    @JavascriptInterface
    fun notifyAppReady() {
        onAppReady()
    }

    /** Persists the active UI accent theme for native preload dot tinting; not an OBD command. */
    @JavascriptInterface
    fun setAccentTheme(themeId: String) {
        onAccentThemeChanged(themeId)
    }

    /** Persists a backup copy of engine hours in SharedPreferences; not an OBD command. */
    @JavascriptInterface
    fun saveHoursBackup(json: String): Boolean {
        if (json.isBlank() || json.length > MAX_HOURS_BACKUP_CHARS) {
            return false
        }
        return runCatching { onSaveHoursBackup(json) }.getOrDefault(false)
    }

    /** Loads the engine-hours backup JSON from SharedPreferences (empty string if absent); not an OBD command. */
    @JavascriptInterface
    fun loadHoursBackup(): String {
        return runCatching { onLoadHoursBackup() }.getOrDefault("")
    }

    /** Whether Android allows drawing overlays over other apps; not an OBD command. */
    @JavascriptInterface
    fun hasOverlayPermission(): Boolean {
        val context = appContext ?: return false
        return FloatingPillService.hasOverlayPermission(context)
    }

    /** Opens the Android overlay-permission screen for this app; not an OBD command. */
    @JavascriptInterface
    fun requestOverlayPermission() {
        val context = appContext ?: return
        FloatingPillService.openOverlayPermissionSettings(context)
    }

    /** Applies floating engine-hours pill settings pushed by the web layer; not an OBD command. */
    @JavascriptInterface
    fun updateFloatingPill(payloadJson: String) {
        val context = appContext ?: return
        FloatingPillService.updateFromWeb(context, payloadJson)
    }

    /** Plays the soft OEM-style alert chime ("warn", "crit" or "ready"); not an OBD command. */
    @JavascriptInterface
    fun playAlertChime(severity: String) {
        val context = appContext ?: return
        OemChimePlayer.play(context, severity)
    }

    /** Writes a trip log to the app cache and opens the Android share sheet; not an OBD command. */
    @JavascriptInterface
    fun shareTripFile(fileName: String, mimeType: String, base64: String): Boolean {
        val context = appContext ?: return false
        if (base64.isEmpty() || base64.length > MAX_SHARE_BASE64_CHARS) return false
        return runCatching {
            val safeName = sanitizeShareFileName(fileName)
            val safeMime = sanitizeMimeType(mimeType)
            val dir = File(context.cacheDir, SHARE_DIR_NAME).apply { mkdirs() }
            dir.listFiles()?.forEach { it.delete() }
            val file = File(dir, safeName)
            file.writeBytes(Base64.getDecoder().decode(base64))
            val uri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                file,
            )
            val send = Intent(Intent.ACTION_SEND).apply {
                type = safeMime
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, safeName)
                clipData = ClipData.newRawUri(safeName, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(send, "Поделиться логом поездки").apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(chooser)
            true
        }.getOrDefault(false)
    }

    /** Opens the system document picker to save a trip log to a user-chosen location; not an OBD command. */
    @JavascriptInterface
    fun saveTripFile(fileName: String, mimeType: String, base64: String): Boolean {
        if (base64.isEmpty() || base64.length > MAX_SHARE_BASE64_CHARS) return false
        val saver = onSaveTripFile ?: return false
        return runCatching {
            val bytes = Base64.getDecoder().decode(base64)
            if (bytes.isEmpty()) return@runCatching false
            saver(
                sanitizeShareFileName(fileName),
                sanitizeMimeType(mimeType),
                bytes,
            )
        }.getOrDefault(false)
    }

    /** Returns the latest GPS and camera database status JSON for the TopBar pill/popover; not an OBD command. */
    @JavascriptInterface
    fun getGpsStatusJson(): String {
        return runCatching { onGetGpsStatus() }.getOrDefault("")
    }

    /** Triggers the Android runtime location permission prompt (or app settings if permanently denied); not an OBD command. */
    @JavascriptInterface
    fun requestLocationPermission(): Boolean {
        val requester = onRequestLocationPermission ?: return false
        return runCatching { requester() }.getOrDefault(false)
    }

    /** Opens Android system location settings so the user can enable GPS; not an OBD command. */
    @JavascriptInterface
    fun openLocationSettings() {
        runCatching { onOpenLocationSettings() }
    }

    /** Triggers a manual camera database refresh when a feed URL is configured; not an OBD command. */
    @JavascriptInterface
    fun refreshCameraDb(): Boolean {
        return runCatching { onRefreshCameraDb() }.getOrDefault(false)
    }

    /** Returns the latest camera settings + zone alert state JSON; not an OBD command. */
    @JavascriptInterface
    fun getCameraStateJson(): String {
        return runCatching { onGetCameraState() }.getOrDefault("")
    }

    /** Enables or disables camera zones; not an OBD command. */
    @JavascriptInterface
    fun setCameraEnabled(enabled: Boolean): Boolean {
        return runCatching { onSetCameraEnabled(enabled) }.getOrDefault(false)
    }

    /** Sets overspeed grace to 0, 10, 15 or 20 km/h; returns false for any other value. */
    @JavascriptInterface
    fun setCameraToleranceKmh(toleranceKmh: Int): Boolean {
        return runCatching { onSetCameraToleranceKmh(toleranceKmh) }.getOrDefault(false)
    }

    /** Enables or disables overspeed indication on the floating pill; not an OBD command. */
    @JavascriptInterface
    fun setCameraPillOverspeed(enabled: Boolean): Boolean {
        return runCatching { onSetCameraPillOverspeed(enabled) }.getOrDefault(false)
    }

    /** Saves a custom camera feed URL (https or loopback http); empty clears the override. */
    @JavascriptInterface
    fun saveCameraFeedUrl(url: String): Boolean {
        return runCatching { onSaveCameraFeedUrl(url) }.getOrDefault(false)
    }

    /** Opens the system document picker to import a local camera JSON file; not an OBD command. */
    @JavascriptInterface
    fun importCameraDb(): Boolean {
        val importer = onImportCameraDb ?: return false
        return runCatching { importer() }.getOrDefault(false)
    }

    /** Toggles audible camera zone cues; not an OBD command. */
    @JavascriptInterface
    fun setCameraSoundEnabled(enabled: Boolean): Boolean {
        return runCatching { onSetCameraSoundEnabled(enabled) }.getOrDefault(false)
    }

    /** Toggles audible hazard cues; not an OBD command. */
    @JavascriptInterface
    fun setCameraHazardSoundEnabled(enabled: Boolean): Boolean {
        return runCatching { onSetCameraHazardSoundEnabled(enabled) }.getOrDefault(false)
    }

    /** Sets alert volume from 0 to 100; returns false for any other value. */
    @JavascriptInterface
    fun setCameraSoundVolume(volumePercent: Int): Boolean {
        return runCatching { onSetCameraSoundVolume(volumePercent) }.getOrDefault(false)
    }

    /** Toggles transient audio focus ducking while alerts play; not an OBD command. */
    @JavascriptInterface
    fun setCameraSoundDuckMusic(enabled: Boolean): Boolean {
        return runCatching { onSetCameraSoundDuckMusic(enabled) }.getOrDefault(false)
    }

    /** Sets alert output channel to main, bluetooth or speaker; returns false otherwise. */
    @JavascriptInterface
    fun setCameraSoundChannel(channel: String): Boolean {
        return runCatching { onSetCameraSoundChannel(channel) }.getOrDefault(false)
    }

    /** Toggles soft camera warnings when speed is within the limit; not an OBD command. */
    @JavascriptInterface
    fun setCameraWarnWithoutOverspeed(enabled: Boolean): Boolean {
        return runCatching { onSetCameraWarnWithoutOverspeed(enabled) }.getOrDefault(false)
    }

    /** Plays a test alert cue: test, camera_in_zone, overspeed or hazard; not an OBD command. */
    @JavascriptInterface
    fun playCameraSoundTest(scenario: String): Boolean {
        return runCatching { onPlayCameraSoundTest(scenario) }.getOrDefault(false)
    }

    fun dispose() {
        synchronized(stateLock) {
            activeConnect?.cancel()
            activeConnect = null
            activeRead?.cancel()
            activeRead = null
        }
        scope.cancel()
        runCatching { transport.release() }
    }

    private suspend fun runBridgeCall(
        requestId: String,
        block: suspend () -> String
    ) {
        try {
            val payload = block()
            onResult(requestId, true, payload)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            onResult(requestId, false, e.message ?: e.javaClass.simpleName)
        }
    }

    companion object {
        private const val TAG = "NativeObdBridge"
        private const val MAX_HOURS_BACKUP_CHARS = 65_536
        private const val MAX_SHARE_BASE64_CHARS = 40_000_000
        private const val SHARE_DIR_NAME = "trip-share"

        internal fun sanitizeMimeType(raw: String): String {
            val mime = raw.trim()
            return if (mime.contains('/') && mime.length <= 128) mime else "application/octet-stream"
        }

        internal fun sanitizeShareFileName(raw: String): String {
            val cleaned = raw.trim()
                .substringAfterLast('/')
                .substringAfterLast('\\')
                .map { ch ->
                    if (
                        ch in 'A'..'Z' || ch in 'a'..'z' || ch in '0'..'9' ||
                        ch == '.' || ch == '_' || ch == '-'
                    ) {
                        ch
                    } else {
                        '_'
                    }
                }
                .joinToString("")
                .trimStart('.')
                .take(80)
            return cleaned.ifEmpty { "santafe-trip.csv" }
        }
    }
}
