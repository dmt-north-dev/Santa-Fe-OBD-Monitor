package com.northdevstudio.santafeobd.camera

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CameraZoneEngineTest {

    // Base coordinate in Moscow: 1 deg lat ~= 111,320 m; 1 deg lng ~= 62,652 m at 55.75N.
    private val camLat = 55.750000
    private val camLng = 37.610000

    private fun latOffsetM(metersNorth: Double): Double = camLat + metersNorth / 111_320.0
    private fun lngOffsetM(metersEast: Double): Double = camLng + metersEast / 62_652.0

    @Test
    fun `FRONT camera triggers on approach and does NOT trigger 180 degrees inverted behind`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 1,
                    lat = camLat,
                    lng = camLng,
                    dir = 0, // monitors Northbound traffic
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 0L, exitDebounceMs = 0L)

        // Car 250 m South of camera, heading North (0 deg), driving 82 km/h (> 60 + 18)
        val approaching = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-250.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 82,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, approaching.level)
        assertEquals(1, approaching.cameraId)
        assertEquals(60, approaching.speedLimitKmh)
        assertEquals(82, approaching.currentSpeedKmh)
        assertEquals(22, approaching.excessKmh)
        assertTrue("Expected distance ~250 m, got ${approaching.distanceM}", approaching.distanceM in 240..260)

        // Car 10 m past camera (North of it), heading North -> passed FRONT camera clears immediately
        val justPassed = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(10.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_000L),
            speedKmh = 60,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, justPassed.level)
        assertNull(justPassed.cameraId)
        assertFalse(approaching.isPassed)

        // Car 250 m North of camera (well behind FRONT camera), heading North -> MUST NOT trigger
        val behind = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(250.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 3_000L),
            speedKmh = 95,
            nowElapsedMs = 3_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, behind.level)
        assertNull(behind.cameraId)

        // Car 250 m North of camera, heading South (opposite direction 180 deg) -> MUST NOT trigger FRONT dir=0
        val oppositeDir = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(250.0), lng = camLng, courseDeg = 180f, accuracyM = 5f, fixElapsedMs = 4_000L),
            speedKmh = 95,
            nowElapsedMs = 4_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, oppositeDir.level)
    }

    @Test
    fun `replaceDatabase preserves active zone across a Turbulence tile hot-swap`() {
        val camera = CameraRecord(
            id = 1,
            lat = camLat,
            lng = camLng,
            dir = 0,
            dirType = CameraDirType.FRONT,
            angleDeg = 30,
            distanceM = 400,
            speedLimitKmh = 60,
        )
        val engine = CameraZoneEngine(CameraDatabase.fromRecords(listOf(camera)))
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 0L, exitDebounceMs = 10_000L)

        val fix = GpsFix(lat = latOffsetM(-250.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L)
        val before = engine.evaluate(fix = fix, speedKmh = 50, nowElapsedMs = 1_000L, config = config)
        assertEquals(CameraAlertLevel.IN_ZONE, before.level)
        assertEquals(1, before.cameraId)

        // Hot-swap to a different (non-empty, non-matching) database.
        val farCamera = CameraRecord(
            id = 99,
            lat = camLat + 0.5,
            lng = camLng + 0.5,
            dir = 0,
            dirType = CameraDirType.FRONT,
            angleDeg = 30,
            distanceM = 400,
            speedLimitKmh = 60,
        )
        engine.replaceDatabase(CameraDatabase.fromRecords(listOf(farCamera)))

        val after = engine.evaluate(fix = fix, speedKmh = 50, nowElapsedMs = 2_000L, config = config)
        assertEquals("Active zone must survive database hot-swap", CameraAlertLevel.IN_ZONE, after.level)
        assertEquals(1, after.cameraId)

        // The OBD speed cache must also survive the hot-swap: a dropped OBD frame
        // (speedKmh = null, no GPS fallback) still resolves to the cached 50 km/h,
        // so the zone holds instead of flashing off or falling back to a null speed.
        val afterNullSpeed = engine.evaluate(
            fix = fix,
            speedKmh = null,
            fallbackSpeedKmh = null,
            nowElapsedMs = 2_500L,
            config = config,
        )
        assertEquals("Zone must hold on the cached OBD speed after hot-swap", CameraAlertLevel.IN_ZONE, afterNullSpeed.level)
        assertEquals(1, afterNullSpeed.cameraId)
        assertEquals("Cached OBD speed must survive the hot-swap", 50, afterNullSpeed.currentSpeedKmh)
    }

    @Test
    fun `passed FRONT camera clears immediately even with exit debounce enabled`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 1,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 0L, exitDebounceMs = 1_500L)

        val approaching = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-10.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 82,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, approaching.level)

        val justPassed = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(5.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_200L),
            speedKmh = 82,
            nowElapsedMs = 1_200L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, justPassed.level)
        assertNull(justPassed.cameraId)
    }

    @Test
    fun `passed FRONT camera does not shadow a camera ahead`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 1,
                    lat = latOffsetM(-15.0),
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 40,
                ),
                CameraRecord(
                    id = 2,
                    lat = latOffsetM(200.0),
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 0L, exitDebounceMs = 0L)

        val alert = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(0.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 70,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(2, alert.cameraId)
        assertFalse(alert.isPassed)
        assertEquals(60, alert.speedLimitKmh)
        assertTrue("Expected distance ~200 m, got ${alert.distanceM}", alert.distanceM in 190..210)
    }

    @Test
    fun `passed FRONT hazard does not shadow a camera ahead`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 1,
                    lat = latOffsetM(-15.0),
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 40,
                    type = 2,
                ),
                CameraRecord(
                    id = 2,
                    lat = latOffsetM(200.0),
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 60,
                    type = 1,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 0L, exitDebounceMs = 1_500L)

        val alert = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(0.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 65,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(2, alert.cameraId)
        assertFalse(alert.isPassed)
        assertEquals(60, alert.speedLimitKmh)
        assertTrue("Expected distance ~200 m, got ${alert.distanceM}", alert.distanceM in 190..210)
    }

    @Test
    fun `passed BIDIRECTIONAL forward ray clears immediately while reverse ray still triggers`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 5,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.BIDIRECTIONAL,
                    angleDeg = 30,
                    distanceM = 400,
                    revDistanceM = 350,
                    speedLimitKmh = 60,
                    revSpeedLimitKmh = 80,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 0L, exitDebounceMs = 1_500L)

        val approaching = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-10.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 82,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, approaching.level)
        assertFalse(approaching.isReverseRay)

        val justPassed = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(5.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_200L),
            speedKmh = 82,
            nowElapsedMs = 1_200L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, justPassed.level)
        assertNull(justPassed.cameraId)

        val reverseApproach = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(150.0), lng = camLng, courseDeg = 180f, accuracyM = 5f, fixElapsedMs = 2_000L),
            speedKmh = 60,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, reverseApproach.level)
        assertTrue(reverseApproach.isReverseRay)
    }

    @Test
    fun `cone half-width uses camera sector angle via tan(angle div 2)`() {
        // Narrow camera (angle = 12 deg): at 200 m ahead, halfWidth = max(200 * tan(6 deg) + 3, 10) ~= 24.0 m.
        val narrowDb = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 101,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 12,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val narrowEngine = CameraZoneEngine(narrowDb)
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 0L, exitDebounceMs = 0L)

        // 15 m east at 200 m ahead -> inside 24 m cone
        val insideNarrow = narrowEngine.evaluate(
            fix = GpsFix(lat = latOffsetM(-200.0), lng = lngOffsetM(15.0), courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 85,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, insideNarrow.level)

        // 35 m east (parallel street) at 200 m ahead -> outside 24 m cone
        val outsideNarrow = narrowEngine.evaluate(
            fix = GpsFix(lat = latOffsetM(-200.0), lng = lngOffsetM(35.0), courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_000L),
            speedKmh = 85,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, outsideNarrow.level)

        // Wide camera (angle = 120 deg): at 200 m ahead, halfWidth = 200 * tan(60 deg) + 3 ~= 349 m.
        // 100 m east at 200 m ahead (dist = 223.6 m <= 400 * 1.1) -> inside wide cone!
        val wideDb = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 102,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 120,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val wideEngine = CameraZoneEngine(wideDb)
        val insideWide = wideEngine.evaluate(
            fix = GpsFix(lat = latOffsetM(-200.0), lng = lngOffsetM(100.0), courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 85,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, insideWide.level)

        // Even with wide angle=120 deg, Euclidean distance cap (400 * 1.1 = 440 m) rejects 500 m lateral offset
        val beyondEuclideanCap = wideEngine.evaluate(
            fix = GpsFix(lat = latOffsetM(-200.0), lng = lngOffsetM(450.0), courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_000L),
            speedKmh = 85,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, beyondEuclideanCap.level)
    }

    @Test
    fun `BIDIRECTIONAL camera binds course strictly to matching ray and applies revSpeedLimit`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 2,
                    lat = camLat,
                    lng = camLng,
                    dir = 0, // Forward ray: Northbound approach from South (limit 60, dist 400)
                    dirType = CameraDirType.BIDIRECTIONAL,
                    angleDeg = 30,
                    distanceM = 400,
                    revDistanceM = 350, // Reverse ray: Southbound approach from North (limit 80, dist 350)
                    speedLimitKmh = 60,
                    revSpeedLimitKmh = 80,
                ),
            ),
        )
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 0L, exitDebounceMs = 0L)

        val forwardEngine = CameraZoneEngine(db)
        val fwd = forwardEngine.evaluate(
            fix = GpsFix(lat = latOffsetM(-200.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 85,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, fwd.level)
        assertEquals(60, fwd.speedLimitKmh)
        assertFalse(fwd.isReverseRay)
        assertFalse(fwd.isPassed)

        val reverseEngine = CameraZoneEngine(db)
        val rev = reverseEngine.evaluate(
            fix = GpsFix(lat = latOffsetM(200.0), lng = camLng, courseDeg = 180f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 85,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, rev.level) // 85 <= 80 + 18
        assertEquals(80, rev.speedLimitKmh)
        assertTrue(rev.isReverseRay)
        assertFalse(rev.isPassed)

        // Northbound car ALREADY 200 m North of camera (receding, heading 0 deg) -> NONE
        val recedingEngine = CameraZoneEngine(db)
        val receding = recedingEngine.evaluate(
            fix = GpsFix(lat = latOffsetM(200.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 110,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, receding.level)
    }

    @Test
    fun `REAR and FRONT_AND_REAR cameras keep monitoring after passing up to revDistanceM`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 3,
                    lat = camLat,
                    lng = camLng,
                    dir = 0, // Northbound traffic
                    dirType = CameraDirType.REAR,
                    angleDeg = 30,
                    distanceM = 300,
                    revDistanceM = 250,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 0L, exitDebounceMs = 0L)

        val before = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-150.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 85,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, before.level)
        assertFalse(before.isPassed)
        assertTrue("Expected ahead distance ~150 m, got ${before.distanceM}", before.distanceM in 140..160)

        val afterWithinRev = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(180.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_000L),
            speedKmh = 85,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, afterWithinRev.level)
        assertEquals(3, afterWithinRev.cameraId)
        assertTrue(afterWithinRev.isPassed)
        assertTrue("Expected behind distance ~180 m, got ${afterWithinRev.distanceM}", afterWithinRev.distanceM in 170..190)

        val afterBeyondRev = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(280.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 3_000L),
            speedKmh = 85,
            nowElapsedMs = 3_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, afterBeyondRev.level)
    }

    @Test
    fun `OMNI camera triggers from any direction and even without GPS course`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 4,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.OMNI,
                    angleDeg = 30,
                    distanceM = 250,
                    speedLimitKmh = 40,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 0L, exitDebounceMs = 0L)

        val westNoCourse = engine.evaluate(
            fix = GpsFix(lat = camLat, lng = lngOffsetM(-120.0), courseDeg = null, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 62,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, westNoCourse.level)
        assertEquals(4, westNoCourse.cameraId)
        assertFalse(westNoCourse.isPassed)
    }

    @Test
    fun `course hysteresis requires 25 deg on entry and holds up to 45 deg once locked`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 5,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(confirmMs = 0L, enterCourseAngleDeg = 25.0, holdCourseAngleDeg = 45.0, exitDebounceMs = 0L)

        // Heading 35 deg (> 25 deg) cannot ENTER fresh zone
        val rejectedEntry = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-200.0), lng = camLng, courseDeg = 35f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 85,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, rejectedEntry.level)

        // Heading 15 deg (<= 25 deg) ENTERS zone
        val entered = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-190.0), lng = camLng, courseDeg = 15f, accuracyM = 5f, fixElapsedMs = 2_000L),
            speedKmh = 85,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, entered.level)

        // Once locked, heading 40 deg (<= 45 deg) HOLDS zone
        val held = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-150.0), lng = camLng, courseDeg = 40f, accuracyM = 5f, fixElapsedMs = 3_000L),
            speedKmh = 85,
            nowElapsedMs = 3_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, held.level)

        // Heading 55 deg (> 45 deg) drops lock
        val dropped = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-120.0), lng = camLng, courseDeg = 55f, accuracyM = 5f, fixElapsedMs = 4_000L),
            speedKmh = 85,
            nowElapsedMs = 4_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, dropped.level)
    }

    @Test
    fun `confirmMs requires sustained overspeed before escalating and resets on slowdown`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 6,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 500L, exitDebounceMs = 0L)

        // t=1000: first overspeed tick -> stays IN_ZONE (pending confirmMs)
        val t0 = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-200.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 82,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, t0.level)
        assertEquals(22, t0.excessKmh)

        // t=1400 (400 ms < 500 ms): still IN_ZONE
        val t400 = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-190.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_400L),
            speedKmh = 82,
            nowElapsedMs = 1_400L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, t400.level)

        // t=1500 (500 ms >= 500 ms): confirmed OVERSPEED!
        val t500 = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-180.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_500L),
            speedKmh = 82,
            nowElapsedMs = 1_500L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, t500.level)

        // t=1700: driver slows down to 60 km/h (<= limit) -> drops to IN_ZONE immediately and resets confirm timer
        val slowed = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-170.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_700L),
            speedKmh = 60,
            nowElapsedMs = 1_700L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, slowed.level)

        // t=2000: speed spikes back up -> needs fresh 500 ms confirmation
        val reSpike = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-160.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_000L),
            speedKmh = 84,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, reSpike.level)
    }

    @Test
    fun `multi-camera selection picks minimal positive speed limit first, then closest distance`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 10,
                    lat = latOffsetM(100.0),
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 80, // closer (200 m), higher limit
                ),
                CameraRecord(
                    id = 11,
                    lat = latOffsetM(250.0),
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 500,
                    speedLimitKmh = 60, // farther (350 m), lower limit
                ),
                CameraRecord(
                    id = 12,
                    lat = latOffsetM(150.0),
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 500,
                    speedLimitKmh = 60, // closer (250 m), SAME lowest limit 60 -> MUST WIN over id=11 and id=10!
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 18, confirmMs = 0L, exitDebounceMs = 0L)

        // Even below overspeed (70 km/h), minimal limit (60) beats closer 80, and closer 60 (id=12) beats farther 60 (id=11)
        val match = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-100.0), lng = camLng, courseDeg = 0f, accuracyM = 8f, fixElapsedMs = 10_000L),
            speedKmh = 70,
            nowElapsedMs = 10_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, match.level)
        assertEquals(12, match.cameraId)
        assertEquals(60, match.speedLimitKmh)
    }

    @Test
    fun `handles stale fix, noisy accuracy debounce, null speed, north wraparound, and standstill hold`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 20,
                    lat = camLat,
                    lng = camLng,
                    dir = 355, // near North wraparound
                    dirType = CameraDirType.FRONT_AND_REAR,
                    angleDeg = 30,
                    distanceM = 300,
                    revDistanceM = 200,
                    speedLimitKmh = 60,
                ),
                CameraRecord(
                    id = 21,
                    lat = latOffsetM(1000.0),
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 300,
                    speedLimitKmh = 0, // non-speed camera
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(
            toleranceKmh = 18,
            confirmMs = 0L,
            staleFixMs = 5_000L,
            maxAccuracyM = 80f,
            exitDebounceMs = 1_500L,
        )

        // Stopped car with courseDeg = null cannot ENTER directional camera
        val noCourseEntry = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-100.0), lng = camLng, courseDeg = null, accuracyM = 5f, fixElapsedMs = 500L),
            speedKmh = 0,
            nowElapsedMs = 500L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, noCourseEntry.level)

        // Heading 5 deg vs dir 355 deg -> angle diff = 10 deg <= 25 deg -> enters and overspeeds
        val wrapMatch = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-150.0), lng = camLng, courseDeg = 5f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 82,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, wrapMatch.level)
        assertEquals(20, wrapMatch.cameraId)

        // Poor accuracy tick (120 m) within exitDebounceMs (1500 ms) holds state with updated speed
        val noisyHold = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-140.0), lng = camLng, courseDeg = 5f, accuracyM = 120f, fixElapsedMs = 2_000L),
            speedKmh = 80,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, noisyHold.level)
        assertEquals(80, noisyHold.currentSpeedKmh)

        // Missing fresh speed beyond staleSpeedMs (3500 ms > 3000 ms) + courseDeg = null at standstill inside locked zone -> holds IN_ZONE, never OVERSPEED
        val standstillNoSpeed = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-80.0), lng = camLng, courseDeg = null, accuracyM = 5f, fixElapsedMs = 5_500L),
            speedKmh = null,
            nowElapsedMs = 5_500L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, standstillNoSpeed.level)
        assertEquals(20, standstillNoSpeed.cameraId)
        assertNull(standstillNoSpeed.currentSpeedKmh)

        // Past FRONT_AND_REAR by 120 m (within revDistanceM = 200 m) -> still active
        val pastFrontAndRear = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(120.0), lng = camLng, courseDeg = 355f, accuracyM = 5f, fixElapsedMs = 6_000L),
            speedKmh = 85,
            nowElapsedMs = 6_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, pastFrontAndRear.level)

        // Stale fix in tunnel (nowElapsedMs - fixElapsedMs = 6000 > staleFixMs 5000) -> clears immediately
        val staleTunnel = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(120.0), lng = camLng, courseDeg = 355f, accuracyM = 5f, fixElapsedMs = 6_000L),
            speedKmh = 85,
            nowElapsedMs = 12_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, staleTunnel.level)

        // Zero speedLimit camera (id=21) -> IN_ZONE even at 120 km/h, never OVERSPEED
        val zeroLimit = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(850.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 13_000L),
            speedKmh = 120,
            nowElapsedMs = 13_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, zeroLimit.level)
        assertEquals(21, zeroLimit.cameraId)
        assertEquals(0, zeroLimit.excessKmh)
    }

    @Test
    fun `default CameraConfig uses toleranceKmh=10, confirmMs=1000, staleSpeedMs=3000`() {
        val defaults = CameraConfig()
        assertEquals(10, defaults.toleranceKmh)
        assertEquals(1_000L, defaults.confirmMs)
        assertEquals(3_000L, defaults.staleSpeedMs)
    }

    @Test
    fun `overspeed hysteresis starts above limit plus tolerance, releases at or below limit plus tolerance, and requires fresh confirm on re-trigger`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 30,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 10, confirmMs = 1_000L, exitDebounceMs = 0L)

        // 70 km/h (== 60 + 10) does NOT trigger overspeed
        val atThreshold = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-250.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 70,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, atThreshold.level)

        // 71 km/h (> 70) starts 1000 ms confirmation
        val startConfirm = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-240.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_000L),
            speedKmh = 70,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, startConfirm.level)
        val overspeedStart = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-230.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_100L),
            speedKmh = 71,
            nowElapsedMs = 2_100L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, overspeedStart.level)

        val confirmed = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-220.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 3_100L),
            speedKmh = 71,
            nowElapsedMs = 3_100L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, confirmed.level)

        // Slowing to 70 km/h (limit 60 + tolerance 10) releases OVERSPEED back to IN_ZONE
        val releasedAt70 = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-200.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 3_500L),
            speedKmh = 70,
            nowElapsedMs = 3_500L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, releasedAt70.level)

        // Staying within the tolerance band (66 km/h) keeps the green in-zone state
        val withinTolerance = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-190.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 4_000L),
            speedKmh = 66,
            nowElapsedMs = 4_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, withinTolerance.level)

        // Re-accelerating to 71 km/h (> 70) requires fresh 1000 ms confirmation
        val reTriggerStart = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-170.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 5_000L),
            speedKmh = 71,
            nowElapsedMs = 5_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, reTriggerStart.level)

        val reTriggerPending = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-160.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 5_900L),
            speedKmh = 71,
            nowElapsedMs = 5_900L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, reTriggerPending.level)

        val reTriggerConfirmed = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-150.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 6_000L),
            speedKmh = 71,
            nowElapsedMs = 6_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, reTriggerConfirmed.level)
    }

    @Test
    fun `switching cameras resets overspeed hysteresis and requires fresh confirmation`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 101,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 300,
                    speedLimitKmh = 60,
                ),
                CameraRecord(
                    id = 102,
                    lat = latOffsetM(400.0),
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 10, confirmMs = 1_000L, exitDebounceMs = 2_000L)

        // Camera 101: start confirmation, then confirmed OVERSPEED at t=2000
        val first = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-250.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 90,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, first.level)
        assertEquals(101, first.cameraId)
        val overspeedA = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-220.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_000L),
            speedKmh = 90,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, overspeedA.level)
        assertEquals(101, overspeedA.cameraId)

        // Move past camera 101 into camera 102 at 90 km/h: must NOT inherit OVERSPEED
        val switchPending = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(50.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_500L),
            speedKmh = 90,
            nowElapsedMs = 2_500L,
            config = config,
        )
        assertEquals(102, switchPending.cameraId)
        assertEquals(CameraAlertLevel.IN_ZONE, switchPending.level)

        // Still inside confirmMs window for camera 102
        val stillPending = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(60.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 3_000L),
            speedKmh = 90,
            nowElapsedMs = 3_000L,
            config = config,
        )
        assertEquals(102, stillPending.cameraId)
        assertEquals(CameraAlertLevel.IN_ZONE, stillPending.level)

        // After fresh 1000 ms confirmation on camera 102 -> OVERSPEED
        val confirmedB = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(70.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 3_500L),
            speedKmh = 90,
            nowElapsedMs = 3_500L,
            config = config,
        )
        assertEquals(102, confirmedB.cameraId)
        assertEquals(CameraAlertLevel.OVERSPEED, confirmedB.level)
    }

    @Test
    fun `non-finite accuracy and course plus out-of-range coordinates are rejected instead of matching cameras`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 201,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 10, confirmMs = 0L, exitDebounceMs = 0L)

        val nanAccuracy = engine.evaluate(
            fix = GpsFix(
                lat = latOffsetM(-250.0),
                lng = camLng,
                courseDeg = 0f,
                accuracyM = Float.NaN,
                fixElapsedMs = 1_000L,
            ),
            speedKmh = 90,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, nanAccuracy.level)

        val nanCourse = engine.evaluate(
            fix = GpsFix(
                lat = latOffsetM(-250.0),
                lng = camLng,
                courseDeg = Float.NaN,
                accuracyM = 5f,
                fixElapsedMs = 2_000L,
            ),
            speedKmh = 90,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, nanCourse.level)

        val outOfRangeLat = engine.evaluate(
            fix = GpsFix(
                lat = 95.0,
                lng = camLng,
                courseDeg = 0f,
                accuracyM = 5f,
                fixElapsedMs = 3_000L,
            ),
            speedKmh = 90,
            nowElapsedMs = 3_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, outOfRangeLat.level)

        val outOfRangeLng = engine.evaluate(
            fix = GpsFix(
                lat = camLat,
                lng = 185.0,
                courseDeg = 0f,
                accuracyM = 5f,
                fixElapsedMs = 4_000L,
            ),
            speedKmh = 90,
            nowElapsedMs = 4_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, outOfRangeLng.level)
    }

    @Test
    fun `stop-line hazard warns only on approach and clears immediately after passing`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 40,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 0,
                    type = 3,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 10, confirmMs = 0L, exitDebounceMs = 1_500L)

        val approaching = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-150.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 120,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, approaching.level)
        assertEquals(40, approaching.cameraId)
        assertEquals(3, approaching.cameraType)
        assertEquals(0, approaching.excessKmh)
        assertFalse(approaching.isPassed)

        val passed = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(10.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_500L),
            speedKmh = 120,
            nowElapsedMs = 1_500L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, passed.level)
        assertNull(passed.cameraId)

        // No debounce hold after leaving the cone either.
        val reApproach = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-150.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_000L),
            speedKmh = 120,
            nowElapsedMs = 2_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, reApproach.level)
        val noisyOutside = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-150.0), lng = camLng, courseDeg = 0f, accuracyM = 200f, fixElapsedMs = 2_500L),
            speedKmh = 120,
            nowElapsedMs = 2_500L,
            config = config,
        )
        assertEquals(CameraAlertLevel.NONE, noisyOutside.level)
    }

    @Test
    fun `positive-limit camera outranks closer limit-less hazard while section hazard stays IN_ZONE only`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 41,
                    lat = latOffsetM(-300.0),
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 500,
                    speedLimitKmh = 0,
                    type = 4,
                ),
                CameraRecord(
                    id = 42,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 600,
                    speedLimitKmh = 60,
                    type = 1,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 10, confirmMs = 0L, exitDebounceMs = 0L)

        val both = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-500.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 120,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(42, both.cameraId)
        assertEquals(60, both.speedLimitKmh)
        assertEquals(CameraAlertLevel.OVERSPEED, both.level)

        val sectionOnlyEngine = CameraZoneEngine(
            CameraDatabase.fromRecords(
                listOf(
                    CameraRecord(
                        id = 43,
                        lat = camLat,
                        lng = camLng,
                        dir = 0,
                        dirType = CameraDirType.FRONT,
                        angleDeg = 30,
                        distanceM = 400,
                        speedLimitKmh = 0,
                        type = 4,
                    ),
                ),
            ),
        )
        val section = sectionOnlyEngine.evaluate(
            fix = GpsFix(lat = latOffsetM(-200.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 140,
            nowElapsedMs = 1_000L,
            config = CameraConfig(toleranceKmh = 10, confirmMs = 0L, exitDebounceMs = 0L),
        )
        assertEquals(43, section.cameraId)
        assertEquals(CameraAlertLevel.IN_ZONE, section.level)
        assertEquals(0, section.speedLimitKmh)
        assertEquals(0, section.excessKmh)

        val positiveLimitHazard = CameraZoneEngine(
            CameraDatabase.fromRecords(
                listOf(
                    CameraRecord(
                        id = 44,
                        lat = camLat,
                        lng = camLng,
                        dir = 0,
                        dirType = CameraDirType.FRONT,
                        angleDeg = 30,
                        distanceM = 400,
                        speedLimitKmh = 60,
                        type = 2,
                    ),
                ),
            ),
        ).evaluate(
            fix = GpsFix(lat = latOffsetM(-200.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 90,
            nowElapsedMs = 1_000L,
            config = CameraConfig(toleranceKmh = 10, confirmMs = 0L, exitDebounceMs = 0L),
        )
        assertEquals(44, positiveLimitHazard.cameraId)
        assertEquals(2, positiveLimitHazard.cameraType)
        assertEquals(CameraAlertLevel.OVERSPEED, positiveLimitHazard.level)
        assertEquals(30, positiveLimitHazard.excessKmh)
    }

    @Test
    fun `staleSpeedMs holds last known speed on dropped frames up to 3s and expires after`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 31,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 10, confirmMs = 0L, staleSpeedMs = 3_000L, exitDebounceMs = 0L)

        // Fresh speed 75 km/h -> OVERSPEED
        val initial = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-250.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = 75,
            nowElapsedMs = 1_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, initial.level)
        assertEquals(75, initial.currentSpeedKmh)

        // Dropped OBD speed frame 1500 ms later (<= 3000 ms) -> holds 75 km/h & OVERSPEED
        val heldMid = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-220.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_500L),
            speedKmh = null,
            nowElapsedMs = 2_500L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, heldMid.level)
        assertEquals(75, heldMid.currentSpeedKmh)

        // Exact boundary 3000 ms -> still held
        val heldBoundary = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-190.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 4_000L),
            speedKmh = null,
            nowElapsedMs = 4_000L,
            config = config,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, heldBoundary.level)
        assertEquals(75, heldBoundary.currentSpeedKmh)

        // Past staleSpeedMs (3001 ms > 3000 ms) -> expires to null, drops to IN_ZONE
        val expired = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-180.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 4_001L),
            speedKmh = null,
            nowElapsedMs = 4_001L,
            config = config,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, expired.level)
        assertNull(expired.currentSpeedKmh)
        assertEquals(0, expired.excessKmh)
    }

    @Test
    fun `GPS fallback fills absent OBD speed but never pollutes the OBD cache`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 50,
                    lat = camLat,
                    lng = camLng,
                    dir = 0,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 30,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
        )
        val engine = CameraZoneEngine(db)
        val config = CameraConfig(toleranceKmh = 10, confirmMs = 0L, staleSpeedMs = 3_000L, exitDebounceMs = 0L)

        // No OBD sample yet: GPS 90 km/h drives OVERSPEED through the fallback.
        val gpsOnly = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-250.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 1_000L),
            speedKmh = null,
            nowElapsedMs = 1_000L,
            config = config,
            fallbackSpeedKmh = 90,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, gpsOnly.level)
        assertEquals(90, gpsOnly.currentSpeedKmh)

        // OBD arrives (60 km/h) -> overrides GPS entirely.
        val obdArrives = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-200.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 2_000L),
            speedKmh = 60,
            nowElapsedMs = 2_000L,
            config = config,
            fallbackSpeedKmh = 90,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, obdArrives.level)
        assertEquals(60, obdArrives.currentSpeedKmh)

        // OBD drops (null) within staleSpeedMs: cached OBD 60 is held, GPS 90 must NOT override.
        val obdDrops = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-150.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 3_000L),
            speedKmh = null,
            nowElapsedMs = 3_000L,
            config = config,
            fallbackSpeedKmh = 90,
        )
        assertEquals(CameraAlertLevel.IN_ZONE, obdDrops.level)
        assertEquals(60, obdDrops.currentSpeedKmh)

        // After staleSpeedMs with no OBD, GPS fallback takes over again.
        val obdExpired = engine.evaluate(
            fix = GpsFix(lat = latOffsetM(-120.0), lng = camLng, courseDeg = 0f, accuracyM = 5f, fixElapsedMs = 6_000L),
            speedKmh = null,
            nowElapsedMs = 6_000L,
            config = config,
            fallbackSpeedKmh = 90,
        )
        assertEquals(CameraAlertLevel.OVERSPEED, obdExpired.level)
        assertEquals(90, obdExpired.currentSpeedKmh)
    }
}
