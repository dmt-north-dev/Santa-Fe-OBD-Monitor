package com.northdevstudio.santafeobd.camera

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.google.gson.stream.JsonWriter
import com.northdevstudio.santafeobd.BuildConfig
import com.northdevstudio.santafeobd.FloatingPillCameraAlert
import com.northdevstudio.santafeobd.FloatingPillService
import com.northdevstudio.santafeobd.FloatingPillState
import java.io.File
import java.io.InputStream
import java.io.StringWriter
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

enum class CameraDbSyncState(val wireValue: String) {
    EMPTY("empty"),
    LOADING("loading"),
    READY("ready"),
    UPDATING("updating"),
    ERROR("error"),
}

data class CameraDbStatusSnapshot(
    val state: CameraDbSyncState = CameraDbSyncState.EMPTY,
    val cameraCount: Int = 0,
    val build: Int = 0,
    val lastSuccessWallMs: Long = 0L,
    val hasFeedUrl: Boolean = false,
    val errorMessage: String? = null,
)

/**
 * Pure-JVM JSON serializer for the WebView TopBar GPS pill and popover bridge.
 * Uses Gson [JsonWriter] so it works identically in JVM unit tests and on Android.
 */
object CameraStatusJson {
    fun encode(
        gps: GpsSnapshot,
        db: CameraDbStatusSnapshot,
    ): String {
        val sw = StringWriter(320)
        JsonWriter(sw).use { w ->
            w.beginObject()
            w.name("status").value(gps.status.toWireValue())
            w.name("permissionGranted").value(gps.permissionGranted)
            w.name("fineLocationGranted").value(gps.fineLocationGranted)
            w.name("providerEnabled").value(gps.providerEnabled)
            val fix = gps.fix
            if (fix != null) {
                w.name("accuracyM").value(fix.accuracyM.toDouble())
                if (fix.courseDeg != null) {
                    w.name("courseDeg").value(fix.courseDeg.toDouble())
                } else {
                    w.name("courseDeg").nullValue()
                }
            } else {
                w.name("accuracyM").nullValue()
                w.name("courseDeg").nullValue()
            }
            if (gps.provider != null) {
                w.name("provider").value(gps.provider)
            } else {
                w.name("provider").nullValue()
            }
            if (gps.satellitesUsed != null) {
                w.name("satellitesUsed").value(gps.satellitesUsed.toLong())
            } else {
                w.name("satellitesUsed").nullValue()
            }
            if (gps.satellitesInView != null) {
                w.name("satellitesInView").value(gps.satellitesInView.toLong())
            } else {
                w.name("satellitesInView").nullValue()
            }
            if (gps.fixAgeMs != null) {
                w.name("fixAgeMs").value(gps.fixAgeMs)
            } else {
                w.name("fixAgeMs").nullValue()
            }
            w.name("isStale").value(gps.isStale)
            w.name("isPoorAccuracy").value(gps.isPoorAccuracy)
            w.name("cameraDb").beginObject()
            w.name("state").value(db.state.wireValue)
            w.name("cameraCount").value(db.cameraCount.toLong())
            w.name("build").value(db.build.toLong())
            w.name("lastSuccessWallMs").value(db.lastSuccessWallMs)
            w.name("hasFeedUrl").value(db.hasFeedUrl)
            if (db.errorMessage != null) {
                w.name("errorMessage").value(db.errorMessage)
            } else {
                w.name("errorMessage").nullValue()
            }
            w.endObject()
            w.endObject()
        }
        return sw.toString()
    }

    private fun GpsStatus.toWireValue(): String = when (this) {
        GpsStatus.NO_PERMISSION -> "no_permission"
        GpsStatus.DISABLED -> "disabled"
        GpsStatus.SEARCHING -> "searching"
        GpsStatus.FIXED -> "fixed"
    }
}

/**
 * Coordinates F3/F4 lifecycle of [LocationTracker], [CameraZoneEngine], [CameraDbUpdater],
 * [CameraNetworkRetryMonitor], dynamic `location` FGS updates in [FloatingPillService],
 * and status/camera-state pushes to WebView.
 */
class CameraRuntime(
    context: Context,
    private val uiVisibleProvider: () -> Boolean,
    private val onStatusJsonChanged: (String) -> Unit,
    private val onCameraStateJsonChanged: (String) -> Unit = {},
    private val defaultFeedUrl: String = BuildConfig.DEFAULT_CAMERA_FEED_URL.ifBlank { CameraDbUpdater.DEFAULT_RADARBASE_FEED_URL },
) {
    private val appContext = context.applicationContext
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val stateLock = Any()
    private val settingsStore = CameraSettingsStore(appContext)

    @Volatile
    var settings: CameraSettings = settingsStore.load()
        private set

    private val zoneEngine = CameraZoneEngine(CameraDatabase.empty())
    private val soundPolicy = CameraSoundPolicy()
    @Volatile
    private var currentAlert: CameraAlertState = CameraAlertState.INACTIVE
    private var pendingSpeedSampleSet = false
    private var pendingSpeedSampleKmh: Int? = null
    private val evalScheduled = AtomicBoolean(false)

    val updater = CameraDbUpdater(
        storageDir = File(appContext.filesDir, CAMERA_DB_DIR_NAME),
        defaultFeedUrl = defaultFeedUrl,
    )

    @Volatile
    var loadedDatabase: CameraDatabase? = null
        private set

    private var dbStatus = CameraDbStatusSnapshot(
        state = CameraDbSyncState.LOADING,
        hasFeedUrl = currentFeedUrl().isNotEmpty(),
    )
    private var lastPushedPriorityKey: String? = null
    private var lastPushedElapsedMs: Long = 0L
    private var lastPushedCameraStateJson: String? = null
    private var lastPushedCameraPriorityKey: String? = null
    private var lastPushedCameraElapsedMs = 0L
    private var staleWatchJob: Job? = null
    @Volatile
    private var started = false

    val locationTracker = LocationTracker(
        source = AndroidLocationSource(appContext),
        onSnapshotChanged = { snap ->
            syncFgs(snap.permissionGranted)
            pushStatus(snap, force = false)
            scheduleEvaluation()
        },
        onFix = { scheduleEvaluation() },
    )

    private val retryMonitor = CameraNetworkRetryMonitor(
        context = appContext,
        scope = scope,
        updater = updater,
        feedUrlProvider = { currentFeedUrl() },
        onResult = { result -> handleUpdateResult(result) },
    )

    fun start() {
        synchronized(stateLock) {
            if (started) return
            started = true
        }

        if (settings.enabled) {
            locationTracker.start()
        }
        val initialSnap = locationTracker.currentSnapshot()
        syncFgs(initialSnap.permissionGranted)
        pushStatus(initialSnap, force = true)
        pushCameraState(force = true)

        retryMonitor.start()
        startStaleWatchdog()

        scope.launch {
            val loaded = updater.loadDatabase()
            if (loaded != null) {
                loadedDatabase = loaded.database
                zoneEngine.replaceDatabase(loaded.database)
                val meta = loaded.meta
                updateDbStatus(
                    CameraDbStatusSnapshot(
                        state = CameraDbSyncState.READY,
                        cameraCount = loaded.database.size,
                        build = meta?.build ?: loaded.database.meta.build,
                        lastSuccessWallMs = meta?.lastSuccessWallMs ?: 0L,
                        hasFeedUrl = currentFeedUrl().isNotEmpty(),
                        errorMessage = null,
                    ),
                )
                evaluateNow()
            } else {
                updateDbStatus(
                    CameraDbStatusSnapshot(
                        state = CameraDbSyncState.EMPTY,
                        cameraCount = 0,
                        build = 0,
                        lastSuccessWallMs = 0L,
                        hasFeedUrl = currentFeedUrl().isNotEmpty(),
                        errorMessage = null,
                    ),
                )
            }

            val feedUrl = currentFeedUrl()
            if (feedUrl.isNotEmpty()) {
                val result = updater.updateIfNeeded(feedUrl = feedUrl, force = false)
                handleUpdateResult(result)
            }
        }
    }

    fun stop() {
        synchronized(stateLock) {
            if (!started) return
            started = false
        }
        staleWatchJob?.cancel()
        staleWatchJob = null
        retryMonitor.stop()
        locationTracker.stop()
        soundPolicy.reset()
        AlertSoundPlayer.cancel()
        FloatingPillState.setCameraAlert(FloatingPillCameraAlert.INACTIVE)
        FloatingPillService.syncCameraLocationState(
            context = appContext,
            active = false,
            allowStartService = false,
        )
        scope.cancel()
    }

    fun onPermissionOrSettingsChanged() {
        val snap = locationTracker.refreshState()
        syncFgs(snap.permissionGranted)
        pushStatus(snap, force = true)
        scheduleEvaluation()
    }

    fun onUiVisibilityChanged(visible: Boolean) {
        if (visible) {
            val snap = locationTracker.refreshState()
            syncFgs(snap.permissionGranted, allowStartOverride = true)
            pushStatus(snap, force = true)
            scheduleEvaluation()
            maybeAutoUpdateDatabase()
        }
    }

    private fun maybeAutoUpdateDatabase() {
        val feedUrl = currentFeedUrl()
        if (feedUrl.isEmpty()) return
        scope.launch {
            val result = updater.updateIfNeeded(feedUrl = feedUrl, force = false)
            handleUpdateResult(result)
        }
    }

    fun refreshDatabase(force: Boolean = true): Boolean {
        val feedUrl = currentFeedUrl()
        if (feedUrl.isEmpty()) return false
        updateDbStatus(
            synchronized(stateLock) {
                dbStatus.copy(
                    state = CameraDbSyncState.UPDATING,
                    hasFeedUrl = true,
                    errorMessage = null,
                )
            },
        )
        scope.launch {
            val result = updater.updateIfNeeded(feedUrl = feedUrl, force = force)
            handleUpdateResult(result)
        }
        return true
    }

    fun currentStatusJson(): String {
        val gps = locationTracker.currentSnapshot()
        val db = synchronized(stateLock) { dbStatus }
        return CameraStatusJson.encode(gps, db)
    }

    fun currentStateJson(): String =
        CameraStateJson.encode(
            settings,
            currentFeedUrl(),
            HazardCatalog.webVisibleAlert(currentAlert),
        )

    /** Passive ECU 010D speed feed (km/h, null when the frame could not be parsed). */
    fun onSpeedSample(speedKmh: Int?) {
        synchronized(stateLock) {
            pendingSpeedSampleSet = true
            pendingSpeedSampleKmh = speedKmh
        }
        scheduleEvaluation()
    }

    fun setEnabled(enabled: Boolean): Boolean {
        updateSettings { it.copy(enabled = enabled) }
        runOnMain {
            if (enabled) {
                locationTracker.start()
            } else {
                locationTracker.stop()
                synchronized(stateLock) {
                    pendingSpeedSampleSet = false
                    pendingSpeedSampleKmh = null
                }
                zoneEngine.reset()
                soundPolicy.reset()
                AlertSoundPlayer.cancel()
                currentAlert = CameraAlertState.INACTIVE
            }
            val snap = locationTracker.refreshState()
            syncFgs(snap.permissionGranted)
            pushStatus(snap, force = true)
            evaluateNow()
            pushCameraState(force = true)
        }
        return true
    }

    fun setToleranceKmh(toleranceKmh: Int): Boolean {
        if (!CameraSettings.isValidTolerance(toleranceKmh)) return false
        updateSettings { it.copy(toleranceKmh = toleranceKmh) }
        runOnMain {
            evaluateNow()
            pushCameraState(force = true)
        }
        return true
    }

    fun setFloatingPillOverspeed(enabled: Boolean): Boolean {
        updateSettings { it.copy(floatingPillOverspeed = enabled) }
        runOnMain { pushCameraState(force = true) }
        return true
    }

    fun setCameraSoundEnabled(enabled: Boolean): Boolean {
        updateSettings { it.copy(cameraSoundEnabled = enabled) }
        if (!enabled) AlertSoundPlayer.cancel()
        runOnMain { pushCameraState(force = true) }
        return true
    }

    fun setHazardSoundEnabled(enabled: Boolean): Boolean {
        updateSettings { it.copy(hazardSoundEnabled = enabled) }
        if (!enabled) AlertSoundPlayer.cancel()
        runOnMain { pushCameraState(force = true) }
        return true
    }

    fun setSoundVolumePercent(volumePercent: Int): Boolean {
        if (!CameraSettings.isValidSoundVolume(volumePercent)) return false
        updateSettings { it.copy(soundVolumePercent = volumePercent) }
        runOnMain { pushCameraState(force = true) }
        return true
    }

    fun setSoundDuckMusic(enabled: Boolean): Boolean {
        updateSettings { it.copy(soundDuckMusic = enabled) }
        runOnMain { pushCameraState(force = true) }
        return true
    }

    fun setSoundChannel(rawChannel: String): Boolean {
        val normalized = rawChannel.trim().lowercase()
        val channel = CameraSoundChannel.entries.firstOrNull { it.wireValue == normalized } ?: return false
        updateSettings { it.copy(soundChannel = channel) }
        runOnMain { pushCameraState(force = true) }
        return true
    }

    fun setWarnWithoutOverspeed(enabled: Boolean): Boolean {
        updateSettings { it.copy(warnWithoutOverspeed = enabled) }
        runOnMain { pushCameraState(force = true) }
        return true
    }

    fun playSoundTest(rawScenario: String): Boolean {
        val scenario = CameraSoundTestScenario.fromWire(rawScenario)
        AlertSoundPlayer.playTest(appContext, scenario, settings)
        return true
    }

    fun saveFeedUrl(rawUrl: String): Boolean {
        val normalized = CameraSettings.sanitizeFeedUrlOverride(rawUrl) ?: return false
        val before = currentFeedUrl()
        updateSettings { it.copy(feedUrlOverride = normalized) }
        val after = currentFeedUrl()
        runOnMain {
            pushCameraState(force = true)
            updateDbStatus(
                synchronized(stateLock) {
                    dbStatus.copy(hasFeedUrl = after.isNotEmpty())
                },
            )
            when {
                after != before && after.isNotEmpty() -> {
                    updateDbStatus(
                        synchronized(stateLock) {
                            dbStatus.copy(
                                state = CameraDbSyncState.UPDATING,
                                hasFeedUrl = true,
                                errorMessage = null,
                            )
                        },
                    )
                }

                after != before && after.isEmpty() -> {
                    updateDbStatus(
                        synchronized(stateLock) {
                            dbStatus.copy(
                                state = if ((loadedDatabase?.size ?: 0) > 0) {
                                    CameraDbSyncState.READY
                                } else {
                                    CameraDbSyncState.EMPTY
                                },
                                hasFeedUrl = false,
                                errorMessage = null,
                            )
                        },
                    )
                }
            }
        }
        if (after != before && after.isNotEmpty()) {
            scope.launch {
                val result = updater.updateIfNeeded(feedUrl = after, force = false)
                handleUpdateResult(result)
            }
        }
        return true
    }

    fun importDatabase(inputProvider: () -> InputStream): Boolean {
        updateDbStatus(
            synchronized(stateLock) {
                dbStatus.copy(
                    state = CameraDbSyncState.UPDATING,
                    hasFeedUrl = currentFeedUrl().isNotEmpty(),
                    errorMessage = null,
                )
            },
        )
        scope.launch {
            val result = updater.importLocalJson(
                inputProvider = inputProvider,
                sourceLabel = CameraDbUpdater.LOCAL_IMPORT_SOURCE,
            )
            handleUpdateResult(result)
        }
        return true
    }

    private fun currentFeedUrl(): String = settings.effectiveFeedUrl(defaultFeedUrl)

    private fun updateSettings(transform: (CameraSettings) -> CameraSettings): CameraSettings {
        synchronized(stateLock) {
            val next = transform(settings)
            settingsStore.save(next)
            settings = next
            return next
        }
    }

    private fun runOnMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            block()
        } else {
            mainHandler.post(block)
        }
    }

    private fun scheduleEvaluation() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            evaluateNow()
            return
        }
        if (evalScheduled.compareAndSet(false, true)) {
            mainHandler.post {
                evalScheduled.set(false)
                evaluateNow()
            }
        }
    }

    private fun evaluateNow() {
        if (!started) return
        val currentSettings = settings
        if (!currentSettings.enabled) {
            soundPolicy.reset()
            currentAlert = CameraAlertState.INACTIVE
            pushCameraState(force = false)
            return
        }
        val fix = locationTracker.currentSnapshot().fix
        if (fix == null) {
            zoneEngine.reset()
            soundPolicy.reset()
            currentAlert = CameraAlertState.INACTIVE
            pushCameraState(force = false)
            return
        }
        val speedForEval: Int?
        synchronized(stateLock) {
            if (pendingSpeedSampleSet) {
                speedForEval = pendingSpeedSampleKmh
                pendingSpeedSampleSet = false
                pendingSpeedSampleKmh = null
            } else {
                speedForEval = null
            }
        }
        val nowMs = SystemClock.elapsedRealtime()
        val next = zoneEngine.evaluate(
            fix = fix,
            speedKmh = speedForEval,
            nowElapsedMs = nowMs,
            config = currentSettings.zoneConfig(),
        )
        currentAlert = next
        val cue = soundPolicy.onAlert(currentSettings, next, nowMs)
        if (cue != CameraSoundCue.NONE) {
            AlertSoundPlayer.playCue(appContext, cue, currentSettings)
        }
        pushCameraState(force = false)
    }

    private fun startStaleWatchdog() {
        staleWatchJob?.cancel()
        staleWatchJob = scope.launch {
            while (isActive) {
                delay(STALE_CHECK_INTERVAL_MS)
                locationTracker.refreshState()
                evaluateNow()
            }
        }
    }

    private fun syncFgs(
        permissionGranted: Boolean,
        allowStartOverride: Boolean? = null,
    ) {
        val allowStart = allowStartOverride ?: uiVisibleProvider()
        FloatingPillService.syncCameraLocationState(
            context = appContext,
            active = permissionGranted && settings.enabled,
            allowStartService = allowStart,
        )
    }

    private fun handleUpdateResult(result: CameraUpdateResult) {
        val hasFeedUrl = currentFeedUrl().isNotEmpty()
        when (result) {
            is CameraUpdateResult.NoFeedUrl -> {
                val currentCount = loadedDatabase?.size ?: 0
                updateDbStatus(
                    synchronized(stateLock) {
                        dbStatus.copy(
                            state = if (currentCount > 0) CameraDbSyncState.READY else CameraDbSyncState.EMPTY,
                            hasFeedUrl = false,
                            errorMessage = null,
                        )
                    },
                )
            }

            is CameraUpdateResult.SkippedTtl -> {
                val count = loadedDatabase?.size ?: result.meta.cameraCount
                updateDbStatus(
                    CameraDbStatusSnapshot(
                        state = if (count > 0) CameraDbSyncState.READY else CameraDbSyncState.EMPTY,
                        cameraCount = count,
                        build = result.meta.build,
                        lastSuccessWallMs = result.meta.lastSuccessWallMs,
                        hasFeedUrl = hasFeedUrl,
                        errorMessage = null,
                    ),
                )
            }

            is CameraUpdateResult.NotModified -> {
                val count = loadedDatabase?.size ?: result.meta.cameraCount
                updateDbStatus(
                    CameraDbStatusSnapshot(
                        state = if (count > 0) CameraDbSyncState.READY else CameraDbSyncState.EMPTY,
                        cameraCount = count,
                        build = result.meta.build,
                        lastSuccessWallMs = result.meta.lastSuccessWallMs,
                        hasFeedUrl = hasFeedUrl,
                        errorMessage = null,
                    ),
                )
            }

            is CameraUpdateResult.Updated -> {
                loadedDatabase = result.database
                zoneEngine.replaceDatabase(result.database)
                updateDbStatus(
                    CameraDbStatusSnapshot(
                        state = CameraDbSyncState.READY,
                        cameraCount = result.database.size,
                        build = result.meta.build,
                        lastSuccessWallMs = result.meta.lastSuccessWallMs,
                        hasFeedUrl = hasFeedUrl,
                        errorMessage = null,
                    ),
                )
                evaluateNow()
                pushCameraState(force = true)
            }

            is CameraUpdateResult.Error -> {
                Log.w(TAG, "Camera database update failed: ${result.message}", result.cause)
                val existing = loadedDatabase
                updateDbStatus(
                    synchronized(stateLock) {
                        dbStatus.copy(
                            state = if (existing != null && existing.size > 0) {
                                CameraDbSyncState.READY
                            } else {
                                CameraDbSyncState.ERROR
                            },
                            hasFeedUrl = hasFeedUrl,
                            errorMessage = result.message.take(MAX_ERROR_CHARS),
                        )
                    },
                )
            }
        }
    }

    private fun updateDbStatus(next: CameraDbStatusSnapshot) {
        synchronized(stateLock) {
            if (dbStatus == next) return
            dbStatus = next
        }
        pushStatus(locationTracker.currentSnapshot(), force = true)
    }

    private fun pushStatus(gps: GpsSnapshot, force: Boolean) {
        val nowMs = SystemClock.elapsedRealtime()
        val db = synchronized(stateLock) { dbStatus }
        val priorityKey = "${gps.status}|${gps.permissionGranted}|${gps.fineLocationGranted}|" +
            "${gps.providerEnabled}|${gps.isStale}|${gps.isPoorAccuracy}|${db.state}|" +
            "${db.cameraCount}|${db.lastSuccessWallMs}|${db.errorMessage}"

        val shouldEmit = synchronized(stateLock) {
            val priorityChanged = priorityKey != lastPushedPriorityKey
            val throttleElapsed = (nowMs - lastPushedElapsedMs) >= MIN_WEB_PUSH_INTERVAL_MS
            if (force || priorityChanged || throttleElapsed) {
                lastPushedPriorityKey = priorityKey
                lastPushedElapsedMs = nowMs
                true
            } else {
                false
            }
        }
        if (shouldEmit) {
            onStatusJsonChanged(CameraStatusJson.encode(gps, db))
        }
    }

    private fun pushCameraState(force: Boolean) {
        val currentSettings = settings
        val alert = currentAlert
        FloatingPillState.setCameraAlert(
            FloatingPillCameraAlert.fromAlert(
                cameraEnabled = currentSettings.enabled,
                pillOverspeedEnabled = currentSettings.floatingPillOverspeed,
                alert = alert,
            ),
        )
        val webAlert = HazardCatalog.webVisibleAlert(alert)
        val feedUrl = currentSettings.effectiveFeedUrl(defaultFeedUrl)
        val json = CameraStateJson.encode(currentSettings, feedUrl, webAlert)
        val nowMs = SystemClock.elapsedRealtime()
        val priorityKey = "${currentSettings.enabled}|${currentSettings.toleranceKmh}|" +
            "${currentSettings.floatingPillOverspeed}|" +
            "${currentSettings.cameraSoundEnabled}|${currentSettings.hazardSoundEnabled}|" +
            "${currentSettings.soundVolumePercent}|${currentSettings.soundDuckMusic}|" +
            "${currentSettings.soundChannel.wireValue}|${currentSettings.warnWithoutOverspeed}|" +
            "$feedUrl|${webAlert.level}|${webAlert.cameraId}|" +
            "${webAlert.cameraType}|${webAlert.dirType?.code}|${webAlert.speedLimitKmh}|" +
            "${webAlert.isReverseRay}|${webAlert.isPassed}"

        val shouldEmit = synchronized(stateLock) {
            if (!force && json == lastPushedCameraStateJson) return@synchronized false
            val priorityChanged = priorityKey != lastPushedCameraPriorityKey
            val throttleElapsed = (nowMs - lastPushedCameraElapsedMs) >= MIN_WEB_PUSH_INTERVAL_MS
            if (force || priorityChanged || throttleElapsed) {
                lastPushedCameraStateJson = json
                lastPushedCameraPriorityKey = priorityKey
                lastPushedCameraElapsedMs = nowMs
                true
            } else {
                false
            }
        }
        if (shouldEmit) {
            onCameraStateJsonChanged(json)
        }
    }

    companion object {
        private const val TAG = "CameraRuntime"
        private const val CAMERA_DB_DIR_NAME = "camera_db"
        private const val STALE_CHECK_INTERVAL_MS = 2_000L
        private const val MIN_WEB_PUSH_INTERVAL_MS = 1_000L
        private const val MAX_ERROR_CHARS = 120
    }
}
