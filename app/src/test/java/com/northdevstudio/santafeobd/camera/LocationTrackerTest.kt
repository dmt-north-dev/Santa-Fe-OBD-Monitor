package com.northdevstudio.santafeobd.camera

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LocationTrackerTest {

    private class FakeLocationSource(
        var finePermission: Boolean = true,
        var coarsePermission: Boolean = true,
        var providerEnabled: Boolean = true,
        var startSucceeds: Boolean = true,
        var keepCallbacksOnStop: Boolean = false,
    ) : LocationSource {
        var startCalls = 0
        var stopCalls = 0
        var isListening = false

        private var onSample: ((RawLocationSample) -> Unit)? = null
        private var onProviderStateChanged: (() -> Unit)? = null
        private var onSatelliteStats: ((GnssSatelliteStats?) -> Unit)? = null

        override fun hasFineLocationPermission(): Boolean = finePermission

        override fun hasCoarseLocationPermission(): Boolean = coarsePermission

        override fun isAnyLocationProviderEnabled(): Boolean = providerEnabled

        override fun startUpdates(
            onSample: (RawLocationSample) -> Unit,
            onProviderStateChanged: () -> Unit,
            onSatelliteStats: (GnssSatelliteStats?) -> Unit,
        ): Boolean {
            startCalls++
            if (!startSucceeds) return false
            this.onSample = onSample
            this.onProviderStateChanged = onProviderStateChanged
            this.onSatelliteStats = onSatelliteStats
            isListening = true
            return true
        }

        override fun stopUpdates() {
            stopCalls++
            isListening = false
            if (keepCallbacksOnStop) return
            onSample = null
            onProviderStateChanged = null
            onSatelliteStats = null
        }

        fun emitSample(sample: RawLocationSample) {
            onSample?.invoke(sample)
        }

        fun emitProviderChanged() {
            onProviderStateChanged?.invoke()
        }

        fun emitSatellites(stats: GnssSatelliteStats?) {
            onSatelliteStats?.invoke(stats)
        }
    }

    @Test
    fun `without location permission stays NO_PERMISSION and never starts updates`() {
        val source = FakeLocationSource(finePermission = false, coarsePermission = false)
        var nowMs = 10_000L
        val tracker = LocationTracker(source = source, elapsedClockMs = { nowMs })

        val started = tracker.start()

        assertFalse(started)
        assertEquals(0, source.startCalls)
        val snap = tracker.currentSnapshot()
        assertEquals(GpsStatus.NO_PERMISSION, snap.status)
        assertFalse(snap.permissionGranted)
        assertNull(snap.fix)
    }

    @Test
    fun `with permission and disabled provider reports DISABLED and recovers when enabled`() {
        val source = FakeLocationSource(providerEnabled = false)
        var nowMs = 10_000L
        val snapshots = mutableListOf<GpsSnapshot>()
        val tracker = LocationTracker(
            source = source,
            elapsedClockMs = { nowMs },
            onSnapshotChanged = { snapshots.add(it) },
        )

        assertTrue(tracker.start())
        assertEquals(GpsStatus.DISABLED, tracker.currentSnapshot().status)
        assertFalse(tracker.currentSnapshot().providerEnabled)

        source.providerEnabled = true
        source.emitProviderChanged()

        assertEquals(GpsStatus.SEARCHING, tracker.currentSnapshot().status)
        assertTrue(tracker.currentSnapshot().providerEnabled)
        assertTrue(snapshots.any { it.status == GpsStatus.SEARCHING })
    }

    @Test
    fun `missing bearing sets courseDeg to null and converts elapsedRealtimeNanos to fixElapsedMs`() {
        val source = FakeLocationSource()
        var nowMs = 50_000L
        val fixes = mutableListOf<GpsFix>()
        val tracker = LocationTracker(
            source = source,
            elapsedClockMs = { nowMs },
            onFix = { fixes.add(it) },
        )

        tracker.start()
        source.emitSample(
            RawLocationSample(
                lat = 55.7558,
                lng = 37.6173,
                hasBearing = false,
                bearingDeg = 145f,
                hasAccuracy = true,
                accuracyM = 7.5f,
                elapsedRealtimeNanos = 49_400_000_000L,
                provider = "gps",
            ),
        )

        val snap = tracker.currentSnapshot()
        assertEquals(GpsStatus.FIXED, snap.status)
        assertNotNull(snap.fix)
        assertNull(snap.fix?.courseDeg)
        assertEquals(49_400L, snap.fix?.fixElapsedMs)
        assertEquals(600L, snap.fixAgeMs)
        assertEquals(7.5f, snap.fix?.accuracyM ?: -1f, 0.001f)
        assertEquals("gps", snap.provider)
        assertFalse(snap.isStale)
        assertFalse(snap.isPoorAccuracy)
        assertEquals(1, fixes.size)
        assertNull(fixes[0].courseDeg)
        assertEquals(49_400L, fixes[0].fixElapsedMs)
    }

    @Test
    fun `valid bearing normalizes into 0 to 360 and NaN bearing falls back to null`() {
        val source = FakeLocationSource()
        var nowMs = 20_000L
        val tracker = LocationTracker(source = source, elapsedClockMs = { nowMs })
        tracker.start()

        source.emitSample(
            RawLocationSample(
                lat = 55.75,
                lng = 37.61,
                hasBearing = true,
                bearingDeg = -15f,
                hasAccuracy = true,
                accuracyM = 5f,
                elapsedRealtimeNanos = 19_900_000_000L,
                provider = "gps",
            ),
        )
        assertEquals(345f, tracker.currentSnapshot().fix?.courseDeg ?: -1f, 0.001f)

        source.emitSample(
            RawLocationSample(
                lat = 55.75,
                lng = 37.61,
                hasBearing = true,
                bearingDeg = 360f,
                hasAccuracy = true,
                accuracyM = 5f,
                elapsedRealtimeNanos = 20_000_000_000L,
                provider = "gps",
            ),
        )
        assertEquals(0f, tracker.currentSnapshot().fix?.courseDeg ?: -1f, 0.001f)

        source.emitSample(
            RawLocationSample(
                lat = 55.75,
                lng = 37.61,
                hasBearing = true,
                bearingDeg = Float.NaN,
                hasAccuracy = true,
                accuracyM = 5f,
                elapsedRealtimeNanos = 20_000_000_000L,
                provider = "gps",
            ),
        )
        assertNull(tracker.currentSnapshot().fix?.courseDeg)
    }

    @Test
    fun `late samples and satellite stats after stop are ignored`() {
        val source = FakeLocationSource()
        var nowMs = 20_000L
        var fixes = 0
        val tracker = LocationTracker(
            source = source,
            elapsedClockMs = { nowMs },
            onFix = { fixes++ },
        )
        tracker.start()
        source.emitSample(
            RawLocationSample(
                lat = 55.75,
                lng = 37.61,
                hasBearing = true,
                bearingDeg = 90f,
                hasAccuracy = true,
                accuracyM = 5f,
                elapsedRealtimeNanos = 20_000_000_000L,
                provider = "gps",
            ),
        )
        source.emitSatellites(GnssSatelliteStats(used = 6, inView = 12))
        assertEquals(1, fixes)
        assertEquals(6, tracker.currentSnapshot().satellitesUsed)

        source.keepCallbacksOnStop = true
        tracker.stop()
        assertEquals(1, fixes)

        nowMs = 21_000L
        source.emitSample(
            RawLocationSample(
                lat = 56.00,
                lng = 38.00,
                hasBearing = true,
                bearingDeg = 180f,
                hasAccuracy = true,
                accuracyM = 5f,
                elapsedRealtimeNanos = 21_000_000_000L,
                provider = "gps",
            ),
        )
        source.emitSatellites(GnssSatelliteStats(used = 9, inView = 15))

        val snap = tracker.currentSnapshot()
        assertEquals(1, fixes)
        assertEquals(55.75, snap.fix?.lat ?: -1.0, 1e-6)
        assertEquals(37.61, snap.fix?.lng ?: -1.0, 1e-6)
        assertNull(snap.satellitesUsed)
        assertNull(snap.satellitesInView)
    }

    @Test
    fun `fix becomes stale after staleFixMs on monotonic clock and transitions to SEARCHING`() {
        val source = FakeLocationSource()
        var nowMs = 100_000L
        val snapshots = mutableListOf<GpsSnapshot>()
        val tracker = LocationTracker(
            source = source,
            staleFixMs = 5_000L,
            elapsedClockMs = { nowMs },
            onSnapshotChanged = { snapshots.add(it) },
        )
        tracker.start()

        source.emitSample(
            RawLocationSample(
                lat = 55.75,
                lng = 37.61,
                hasBearing = true,
                bearingDeg = 90f,
                hasAccuracy = true,
                accuracyM = 10f,
                elapsedRealtimeNanos = 100_000_000_000L,
                provider = "gps",
            ),
        )
        assertEquals(GpsStatus.FIXED, tracker.currentSnapshot().status)

        nowMs = 105_000L
        assertEquals(GpsStatus.FIXED, tracker.currentSnapshot().status)
        assertFalse(tracker.currentSnapshot().isStale)

        nowMs = 105_001L
        tracker.refreshState()
        val staleSnap = tracker.currentSnapshot()
        assertEquals(GpsStatus.SEARCHING, staleSnap.status)
        assertTrue(staleSnap.isStale)
        assertEquals(5_001L, staleSnap.fixAgeMs)
        assertTrue(snapshots.last().isStale)
    }

    @Test
    fun `poor accuracy stays SEARCHING and coarse network fix does not overwrite fresh GPS fix`() {
        val source = FakeLocationSource()
        var nowMs = 30_000L
        val tracker = LocationTracker(
            source = source,
            staleFixMs = 5_000L,
            maxAccuracyM = 80f,
            elapsedClockMs = { nowMs },
        )
        tracker.start()

        // Poor accuracy sample on cold start -> SEARCHING with isPoorAccuracy = true
        source.emitSample(
            RawLocationSample(
                lat = 55.70,
                lng = 37.50,
                hasBearing = false,
                bearingDeg = 0f,
                hasAccuracy = true,
                accuracyM = 140f,
                elapsedRealtimeNanos = 30_000_000_000L,
                provider = "network",
            ),
        )
        val poorSnap = tracker.currentSnapshot()
        assertEquals(GpsStatus.SEARCHING, poorSnap.status)
        assertTrue(poorSnap.isPoorAccuracy)
        assertEquals(140f, poorSnap.fix?.accuracyM ?: -1f, 0.001f)

        // Fresh accurate GPS fix arrives
        nowMs = 31_000L
        source.emitSample(
            RawLocationSample(
                lat = 55.7558,
                lng = 37.6173,
                hasBearing = true,
                bearingDeg = 42f,
                hasAccuracy = true,
                accuracyM = 6f,
                elapsedRealtimeNanos = 31_000_000_000L,
                provider = "gps",
            ),
        )
        assertEquals(GpsStatus.FIXED, tracker.currentSnapshot().status)
        assertEquals("gps", tracker.currentSnapshot().provider)

        // Network sample arrives 1s later -> must be ignored while GPS fix is fresh
        nowMs = 32_000L
        source.emitSample(
            RawLocationSample(
                lat = 55.9000,
                lng = 37.9000,
                hasBearing = false,
                bearingDeg = 0f,
                hasAccuracy = true,
                accuracyM = 25f,
                elapsedRealtimeNanos = 32_000_000_000L,
                provider = "network",
            ),
        )
        assertEquals("gps", tracker.currentSnapshot().provider)
        assertEquals(55.7558, tracker.currentSnapshot().fix?.lat ?: 0.0, 1e-6)

        // After GPS goes stale (> 5s), valid network fallback is accepted
        nowMs = 37_000L
        source.emitSample(
            RawLocationSample(
                lat = 55.8000,
                lng = 37.7000,
                hasBearing = false,
                bearingDeg = 0f,
                hasAccuracy = true,
                accuracyM = 35f,
                elapsedRealtimeNanos = 37_000_000_000L,
                provider = "network",
            ),
        )
        assertEquals(GpsStatus.FIXED, tracker.currentSnapshot().status)
        assertEquals("network", tracker.currentSnapshot().provider)
        assertEquals(55.8000, tracker.currentSnapshot().fix?.lat ?: 0.0, 1e-6)
    }

    @Test
    fun `invalid coordinates or missing accuracy are rejected`() {
        val source = FakeLocationSource()
        var nowMs = 15_000L
        val fixes = mutableListOf<GpsFix>()
        val tracker = LocationTracker(
            source = source,
            elapsedClockMs = { nowMs },
            onFix = { fixes.add(it) },
        )
        tracker.start()

        val invalidSamples = listOf(
            RawLocationSample(Double.NaN, 37.6, false, 0f, true, 5f, 15_000_000_000L, "gps"),
            RawLocationSample(91.0, 37.6, false, 0f, true, 5f, 15_000_000_000L, "gps"),
            RawLocationSample(55.7, -181.0, false, 0f, true, 5f, 15_000_000_000L, "gps"),
            RawLocationSample(55.7, 37.6, false, 0f, false, 5f, 15_000_000_000L, "gps"),
            RawLocationSample(55.7, 37.6, false, 0f, true, -1f, 15_000_000_000L, "gps"),
            RawLocationSample(55.7, 37.6, false, 0f, true, Float.NaN, 15_000_000_000L, "gps"),
        )
        invalidSamples.forEach(source::emitSample)

        assertTrue(fixes.isEmpty())
        assertNull(tracker.currentSnapshot().fix)
        assertEquals(GpsStatus.SEARCHING, tracker.currentSnapshot().status)
    }

    @Test
    fun `refreshState starts when permission granted later and stops when permission revoked`() {
        val source = FakeLocationSource(finePermission = false, coarsePermission = false)
        var nowMs = 10_000L
        val tracker = LocationTracker(source = source, elapsedClockMs = { nowMs })

        assertFalse(tracker.start())
        assertEquals(GpsStatus.NO_PERMISSION, tracker.currentSnapshot().status)
        assertFalse(source.isListening)

        source.finePermission = true
        tracker.refreshState()

        assertTrue(source.isListening)
        assertEquals(1, source.startCalls)
        assertEquals(GpsStatus.SEARCHING, tracker.currentSnapshot().status)

        source.emitSatellites(GnssSatelliteStats(used = 9, inView = 14))
        assertEquals(9, tracker.currentSnapshot().satellitesUsed)
        assertEquals(14, tracker.currentSnapshot().satellitesInView)

        source.finePermission = false
        tracker.refreshState()

        assertFalse(source.isListening)
        assertEquals(1, source.stopCalls)
        assertEquals(GpsStatus.NO_PERMISSION, tracker.currentSnapshot().status)
        assertNull(tracker.currentSnapshot().satellitesUsed)
    }

    @Test
    fun `upgrading from coarse to fine permission restarts updates to attach GPS provider`() {
        val source = FakeLocationSource(finePermission = false, coarsePermission = true)
        val tracker = LocationTracker(source = source, elapsedClockMs = { 10_000L })

        assertTrue(tracker.start())
        assertEquals(1, source.startCalls)
        assertFalse(tracker.currentSnapshot().fineLocationGranted)

        source.finePermission = true
        tracker.refreshState()

        assertEquals(1, source.stopCalls)
        assertEquals(2, source.startCalls)
        assertTrue(tracker.currentSnapshot().fineLocationGranted)
    }
}
