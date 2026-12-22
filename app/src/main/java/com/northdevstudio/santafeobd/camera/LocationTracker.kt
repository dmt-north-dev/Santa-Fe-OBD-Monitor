package com.northdevstudio.santafeobd.camera

import android.os.SystemClock

enum class GpsStatus {
    NO_PERMISSION,
    DISABLED,
    SEARCHING,
    FIXED,
}

data class RawLocationSample(
    val lat: Double,
    val lng: Double,
    val hasBearing: Boolean,
    val bearingDeg: Float,
    val hasAccuracy: Boolean,
    val accuracyM: Float,
    val elapsedRealtimeNanos: Long,
    val provider: String,
    val hasSpeed: Boolean = false,
    val speedMps: Float = 0f,
)

data class GnssSatelliteStats(
    val used: Int,
    val inView: Int,
)

data class GpsSnapshot(
    val status: GpsStatus,
    val permissionGranted: Boolean,
    val fineLocationGranted: Boolean,
    val providerEnabled: Boolean,
    val fix: GpsFix?,
    val provider: String?,
    val satellitesUsed: Int?,
    val satellitesInView: Int?,
    val isStale: Boolean,
    val isPoorAccuracy: Boolean,
    val fixAgeMs: Long?,
    val speedMps: Float? = null,
)

interface LocationSource {
    fun hasFineLocationPermission(): Boolean
    fun hasCoarseLocationPermission(): Boolean
    fun isAnyLocationProviderEnabled(): Boolean
    fun startUpdates(
        onSample: (RawLocationSample) -> Unit,
        onProviderStateChanged: () -> Unit,
        onSatelliteStats: (GnssSatelliteStats?) -> Unit,
    ): Boolean

    fun stopUpdates()
}

/**
 * Tracks live GNSS/location state with strict bearing and monotonic-clock guards:
 * - `!hasBearing` -> `courseDeg = null` (never bogus `0.0°` at standstill).
 * - Uses monotonic `elapsedRealtimeNanos / 1_000_000L` -> `fixElapsedMs`.
 * - Prioritizes fresh GPS fixes over coarse network/passive fallbacks.
 * - Dynamically degrades `FIXED -> SEARCHING` when a fix exceeds [staleFixMs] or [maxAccuracyM].
 */
class LocationTracker(
    private val source: LocationSource,
    private val staleFixMs: Long = DEFAULT_STALE_FIX_MS,
    private val maxAccuracyM: Float = DEFAULT_MAX_ACCURACY_M,
    private val elapsedClockMs: () -> Long = { SystemClock.elapsedRealtime() },
    private val onSnapshotChanged: (GpsSnapshot) -> Unit = {},
    private val onFix: (GpsFix) -> Unit = {},
) {
    private val lock = Any()

    private var trackingDesired = false
    private var listening = false
    private var listeningWithFine = false
    private var lastFix: GpsFix? = null
    private var lastProvider: String? = null
    private var lastSpeedMps: Float? = null
    private var satelliteStats: GnssSatelliteStats? = null
    private var lastNotifiedStatusKey: StatusChangeKey? = null

    private data class StatusChangeKey(
        val status: GpsStatus,
        val permissionGranted: Boolean,
        val fineLocationGranted: Boolean,
        val providerEnabled: Boolean,
        val fix: GpsFix?,
        val provider: String?,
        val satellitesUsed: Int?,
        val satellitesInView: Int?,
        val isStale: Boolean,
        val isPoorAccuracy: Boolean,
    )

    fun start(): Boolean {
        var startedNow: Boolean
        var snapshotToEmit: GpsSnapshot? = null
        synchronized(lock) {
            trackingDesired = true
            startedNow = syncListeningLocked()
            snapshotToEmit = computeSnapshotIfChangedLocked()
        }
        snapshotToEmit?.let(onSnapshotChanged)
        return startedNow
    }

    fun stop() {
        var snapshotToEmit: GpsSnapshot? = null
        synchronized(lock) {
            trackingDesired = false
            stopListeningLocked(clearFix = false)
            satelliteStats = null
            snapshotToEmit = computeSnapshotIfChangedLocked()
        }
        snapshotToEmit?.let(onSnapshotChanged)
    }

    /**
     * Re-evaluates permission, provider availability, and fix staleness against the monotonic clock.
     * Starts updates automatically if [start] was previously called and permission is now granted;
     * stops updates if permission was revoked.
     */
    fun refreshState(): GpsSnapshot {
        var snapshot: GpsSnapshot
        var emit = false
        synchronized(lock) {
            syncListeningLocked()
            val current = buildSnapshotLocked(elapsedClockMs())
            val key = current.toChangeKey()
            if (key != lastNotifiedStatusKey) {
                lastNotifiedStatusKey = key
                emit = true
            }
            snapshot = current
        }
        if (emit) {
            onSnapshotChanged(snapshot)
        }
        return snapshot
    }

    fun currentSnapshot(): GpsSnapshot {
        synchronized(lock) {
            return buildSnapshotLocked(elapsedClockMs())
        }
    }

    private fun syncListeningLocked(): Boolean {
        val fine = source.hasFineLocationPermission()
        val hasPerm = fine || source.hasCoarseLocationPermission()
        if (!hasPerm) {
            stopListeningLocked(clearFix = true)
            satelliteStats = null
            return false
        }
        if (!trackingDesired) {
            stopListeningLocked(clearFix = false)
            return false
        }
        if (listening && listeningWithFine == fine) return true
        if (listening) {
            stopListeningLocked(clearFix = false)
        }

        val ok = source.startUpdates(
            onSample = { sample -> handleSample(sample) },
            onProviderStateChanged = { refreshState() },
            onSatelliteStats = { stats -> handleSatelliteStats(stats) },
        )
        listening = ok
        listeningWithFine = ok && fine
        return ok
    }

    private fun stopListeningLocked(clearFix: Boolean) {
        if (listening) {
            listening = false
            listeningWithFine = false
            source.stopUpdates()
        }
        if (clearFix) {
            lastFix = null
            lastProvider = null
            lastSpeedMps = null
        }
    }

    private fun handleSample(sample: RawLocationSample) {
        if (!isValidSample(sample)) return

        val nowElapsedMs = elapsedClockMs()
        val fixElapsedMs = if (sample.elapsedRealtimeNanos > 0L) {
            sample.elapsedRealtimeNanos / NANOS_PER_MS
        } else {
            nowElapsedMs
        }
        val courseDeg: Float? = if (sample.hasBearing && sample.bearingDeg.isFinite()) {
            normalizeCourseDeg(sample.bearingDeg)
        } else {
            null
        }
        val normalizedProvider = sample.provider.trim().lowercase().ifEmpty { "unknown" }
        val newFix = GpsFix(
            lat = sample.lat,
            lng = sample.lng,
            courseDeg = courseDeg,
            accuracyM = sample.accuracyM,
            fixElapsedMs = fixElapsedMs,
        )

        var accepted = false
        var snapshotToEmit: GpsSnapshot? = null
        synchronized(lock) {
            if (!trackingDesired || !hasPermissionLocked()) return
            val prevFix = lastFix
            val prevProvider = lastProvider
            val prevIsPrimary = prevProvider != null && isPrimaryProvider(prevProvider)
            val incomingIsPrimary = isPrimaryProvider(normalizedProvider)
            val prevIsFresh = prevFix != null && (nowElapsedMs - prevFix.fixElapsedMs) <= staleFixMs

            // Never let a coarse network/passive sample overwrite a fresh GPS/fused fix.
            if (prevIsPrimary && prevIsFresh && !incomingIsPrimary) {
                return
            }

            // Ignore strictly older samples from the same priority tier.
            if (prevFix != null && fixElapsedMs < prevFix.fixElapsedMs && prevIsPrimary == incomingIsPrimary) {
                return
            }

            lastFix = newFix
            lastProvider = normalizedProvider
            lastSpeedMps = if (sample.hasSpeed && sample.speedMps.isFinite() && sample.speedMps >= 0f) {
                sample.speedMps
            } else {
                null
            }
            accepted = true
            snapshotToEmit = computeSnapshotIfChangedLocked(nowElapsedMs)
        }

        if (accepted) {
            onFix(newFix)
            snapshotToEmit?.let(onSnapshotChanged)
        }
    }

    private fun handleSatelliteStats(stats: GnssSatelliteStats?) {
        var snapshotToEmit: GpsSnapshot? = null
        synchronized(lock) {
            if (!trackingDesired) return
            if (satelliteStats == stats) return
            satelliteStats = stats
            snapshotToEmit = computeSnapshotIfChangedLocked()
        }
        snapshotToEmit?.let(onSnapshotChanged)
    }

    private fun hasPermissionLocked(): Boolean =
        source.hasFineLocationPermission() || source.hasCoarseLocationPermission()

    private fun computeSnapshotIfChangedLocked(nowElapsedMs: Long = elapsedClockMs()): GpsSnapshot? {
        val current = buildSnapshotLocked(nowElapsedMs)
        val key = current.toChangeKey()
        if (key == lastNotifiedStatusKey) return null
        lastNotifiedStatusKey = key
        return current
    }

    private fun buildSnapshotLocked(nowElapsedMs: Long): GpsSnapshot {
        val fine = source.hasFineLocationPermission()
        val coarse = source.hasCoarseLocationPermission()
        val hasPerm = fine || coarse
        val providerEnabled = if (hasPerm) source.isAnyLocationProviderEnabled() else false
        val fix = if (hasPerm) lastFix else null
        val provider = if (hasPerm) lastProvider else null
        val fixAgeMs = fix?.let { (nowElapsedMs - it.fixElapsedMs).coerceAtLeast(0L) }
        val isStale = fixAgeMs != null && fixAgeMs > staleFixMs
        val isPoorAccuracy = fix != null && fix.accuracyM > maxAccuracyM

        val status = when {
            !hasPerm -> GpsStatus.NO_PERMISSION
            !providerEnabled -> GpsStatus.DISABLED
            fix == null || isStale || isPoorAccuracy -> GpsStatus.SEARCHING
            else -> GpsStatus.FIXED
        }

        return GpsSnapshot(
            status = status,
            permissionGranted = hasPerm,
            fineLocationGranted = fine,
            providerEnabled = providerEnabled,
            fix = fix,
            provider = provider,
            satellitesUsed = satelliteStats?.used,
            satellitesInView = satelliteStats?.inView,
            isStale = isStale,
            isPoorAccuracy = isPoorAccuracy,
            fixAgeMs = fixAgeMs,
            speedMps = if (hasPerm && fix != null && !isStale) lastSpeedMps else null,
        )
    }

    private fun GpsSnapshot.toChangeKey(): StatusChangeKey = StatusChangeKey(
        status = status,
        permissionGranted = permissionGranted,
        fineLocationGranted = fineLocationGranted,
        providerEnabled = providerEnabled,
        fix = fix,
        provider = provider,
        satellitesUsed = satellitesUsed,
        satellitesInView = satellitesInView,
        isStale = isStale,
        isPoorAccuracy = isPoorAccuracy,
    )

    companion object {
        const val DEFAULT_STALE_FIX_MS = 5_000L
        const val DEFAULT_MAX_ACCURACY_M = 80f
        private const val NANOS_PER_MS = 1_000_000L

        internal fun isValidSample(sample: RawLocationSample): Boolean {
            if (!sample.lat.isFinite() || !sample.lng.isFinite()) return false
            if (sample.lat !in -90.0..90.0 || sample.lng !in -180.0..180.0) return false
            if (!sample.hasAccuracy || !sample.accuracyM.isFinite() || sample.accuracyM < 0f) return false
            return true
        }

        internal fun normalizeCourseDeg(raw: Float): Float {
            val mod = raw % 360f
            val positive = if (mod < 0f) mod + 360f else mod
            return if (positive >= 360f || positive == -0f) 0f else positive
        }

        internal fun isPrimaryProvider(provider: String): Boolean {
            val lower = provider.lowercase()
            return lower == "gps" || lower == "fused"
        }
    }
}
