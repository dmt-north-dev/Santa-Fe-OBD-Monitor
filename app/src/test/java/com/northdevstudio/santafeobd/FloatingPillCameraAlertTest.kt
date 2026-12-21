package com.northdevstudio.santafeobd

import com.northdevstudio.santafeobd.camera.CameraAlertLevel
import com.northdevstudio.santafeobd.camera.CameraAlertState
import com.northdevstudio.santafeobd.camera.CameraDirType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FloatingPillCameraAlertTest {

    private val inZone = CameraAlertState(
        level = CameraAlertLevel.IN_ZONE,
        cameraId = 1,
        speedLimitKmh = 60,
        currentSpeedKmh = 54,
        excessKmh = 0,
        distanceM = 210,
    )

    private val overspeed = inZone.copy(
        level = CameraAlertLevel.OVERSPEED,
        currentSpeedKmh = 78,
        excessKmh = 18,
    )

    @Test
    fun `inactive alert hides camera pill even when toggles are on`() {
        assertEquals(
            FloatingPillCameraAlert.INACTIVE,
            FloatingPillCameraAlert.fromAlert(true, true, CameraAlertState.INACTIVE),
        )
    }

    @Test
    fun `camera toggle off or camera feature disabled hides camera pill`() {
        assertEquals(
            FloatingPillCameraAlert.INACTIVE,
            FloatingPillCameraAlert.fromAlert(false, true, overspeed),
        )
        assertEquals(
            FloatingPillCameraAlert.INACTIVE,
            FloatingPillCameraAlert.fromAlert(true, false, overspeed),
        )
    }

    @Test
    fun `in zone alert maps limit and current speed without overspeed`() {
        val mapped = FloatingPillCameraAlert.fromAlert(true, true, inZone)
        assertTrue(mapped.active)
        assertFalse(mapped.overspeed)
        assertEquals(60, mapped.speedLimitKmh)
        assertEquals(54, mapped.currentSpeedKmh)
        assertEquals(0, mapped.excessKmh)
        assertEquals(210, mapped.distanceM)
        assertFalse(mapped.isPassed)
    }

    @Test
    fun `passed camera maps isPassed flag for reverse distance caption`() {
        val passed = FloatingPillCameraAlert.fromAlert(
            true,
            true,
            inZone.copy(
                dirType = CameraDirType.REAR,
                isPassed = true,
                distanceM = 180,
            ),
        )
        assertTrue(passed.isPassed)
        assertEquals(180, passed.distanceM)
        assertEquals("от камеры 180 м", FloatingPillCameraAlert.formatDistanceLabel(passed.distanceM, passed.isPassed))
    }

    @Test
    fun `passed alerts stay only for rear-facing cameras`() {
        listOf(CameraDirType.REAR, CameraDirType.FRONT_AND_REAR).forEach { dirType ->
            val mapped = FloatingPillCameraAlert.fromAlert(
                true,
                true,
                inZone.copy(
                    dirType = dirType,
                    isPassed = true,
                    distanceM = 120,
                    zoneDistanceM = 150,
                ),
            )
            assertTrue("$dirType should stay active after passing", mapped.active)
            assertTrue("$dirType should keep isPassed", mapped.isPassed)
            assertEquals(150, mapped.zoneDistanceM)
            assertEquals("от камеры 120 м", FloatingPillCameraAlert.formatDistanceLabel(mapped.distanceM, mapped.isPassed))
        }
        listOf(CameraDirType.FRONT, CameraDirType.BIDIRECTIONAL, CameraDirType.OMNI, null).forEach { dirType ->
            val mapped = FloatingPillCameraAlert.fromAlert(
                true,
                true,
                inZone.copy(dirType = dirType, isPassed = true, distanceM = 120),
            )
            assertEquals("$dirType passed alert must hide", FloatingPillCameraAlert.INACTIVE, mapped)
        }
        val omniInZone = FloatingPillCameraAlert.fromAlert(
            true,
            true,
            inZone.copy(dirType = CameraDirType.OMNI, distanceM = 120, zoneDistanceM = 200),
        )
        assertTrue(omniInZone.active)
        assertFalse(omniInZone.isPassed)
        assertEquals(200, omniInZone.zoneDistanceM)
    }

    @Test
    fun `passed hazards stay only with rear zone and switch caption to behind`() {
        listOf(CameraDirType.REAR, CameraDirType.FRONT_AND_REAR).forEach { dirType ->
            val mapped = FloatingPillCameraAlert.fromAlert(
                true,
                true,
                inZone.copy(
                    cameraType = 107,
                    dirType = dirType,
                    speedLimitKmh = 0,
                    isPassed = true,
                    distanceM = 64,
                    zoneDistanceM = 100,
                ),
            )
            assertTrue("$dirType hazard should stay active after passing", mapped.active)
            assertTrue(mapped.isHazard)
            assertTrue(mapped.isPassed)
            assertEquals("позади 60 м", FloatingPillCameraAlert.formatHazardDistanceLabel(mapped.distanceM, mapped.isPassed))
        }
        listOf(CameraDirType.FRONT, CameraDirType.BIDIRECTIONAL, CameraDirType.OMNI, null).forEach { dirType ->
            val mapped = FloatingPillCameraAlert.fromAlert(
                true,
                true,
                inZone.copy(
                    cameraType = 107,
                    dirType = dirType,
                    speedLimitKmh = 0,
                    isPassed = true,
                    distanceM = 64,
                ),
            )
            assertEquals("$dirType passed hazard must hide", FloatingPillCameraAlert.INACTIVE, mapped)
        }
        val passedStopLineRear = FloatingPillCameraAlert.fromAlert(
            true,
            true,
            inZone.copy(cameraType = 3, dirType = CameraDirType.REAR, speedLimitKmh = 0, isPassed = true, distanceM = 20),
        )
        assertEquals(FloatingPillCameraAlert.INACTIVE, passedStopLineRear)
        val approachingStopLineRear = FloatingPillCameraAlert.fromAlert(
            true,
            true,
            inZone.copy(cameraType = 3, dirType = CameraDirType.REAR, speedLimitKmh = 0, isPassed = false, distanceM = 80),
        )
        assertTrue(approachingStopLineRear.active)
        assertFalse(approachingStopLineRear.isPassed)
    }

    @Test
    fun `distance label rounds to 10 m and switches prefix after passing`() {
        assertEquals("", FloatingPillCameraAlert.formatDistanceLabel(null, false))
        assertEquals("до камеры 210 м", FloatingPillCameraAlert.formatDistanceLabel(210, false))
        assertEquals("до камеры 210 м", FloatingPillCameraAlert.formatDistanceLabel(214, false))
        assertEquals("до камеры 220 м", FloatingPillCameraAlert.formatDistanceLabel(216, false))
        assertEquals("до камеры 10 м", FloatingPillCameraAlert.formatDistanceLabel(4, false))
        assertEquals("от камеры 10 м", FloatingPillCameraAlert.formatDistanceLabel(0, true))
        assertEquals("от камеры 50 м", FloatingPillCameraAlert.formatDistanceLabel(45, true))
        assertEquals("до камеры 10 м", FloatingPillCameraAlert.formatDistanceLabel(-30, false))
    }

    @Test
    fun `overspeed alert maps excess and clamps negative values`() {
        val mapped = FloatingPillCameraAlert.fromAlert(true, true, overspeed)
        assertTrue(mapped.active)
        assertTrue(mapped.overspeed)
        assertEquals(60, mapped.speedLimitKmh)
        assertEquals(78, mapped.currentSpeedKmh)
        assertEquals(18, mapped.excessKmh)

        val clamped = FloatingPillCameraAlert.fromAlert(
            true,
            true,
            overspeed.copy(excessKmh = -5),
        )
        assertEquals(0, clamped.excessKmh)
    }

    @Test
    fun `zone without valid limit is not shown on pill`() {
        val noLimit = inZone.copy(speedLimitKmh = null)
        val mapped = FloatingPillCameraAlert.fromAlert(true, true, noLimit)
        assertFalse(mapped.active)
        assertNull(mapped.speedLimitKmh)

        val zeroLimit = FloatingPillCameraAlert.fromAlert(true, true, inZone.copy(speedLimitKmh = 0))
        assertFalse(zeroLimit.active)
        assertNull(zeroLimit.speedLimitKmh)
    }

    @Test
    fun `limit-less hazard maps label and distance without overspeed even when camera pill toggle is off`() {
        val hazard = FloatingPillCameraAlert.fromAlert(
            cameraEnabled = true,
            pillOverspeedEnabled = false,
            alert = inZone.copy(
                cameraType = 107,
                speedLimitKmh = 0,
                excessKmh = 0,
                distanceM = 124,
            ),
        )
        assertTrue(hazard.active)
        assertTrue(hazard.isHazard)
        assertFalse(hazard.overspeed)
        assertEquals(107, hazard.hazardType)
        assertEquals("Пешеходный переход", hazard.hazardLabel)
        assertNull(hazard.speedLimitKmh)
        assertEquals(0, hazard.excessKmh)
        assertEquals(124, hazard.distanceM)
        assertFalse(hazard.isPassed)
        assertEquals("через 120 м", FloatingPillCameraAlert.formatHazardDistanceLabel(hazard.distanceM, hazard.isPassed))
        assertEquals("120 м", FloatingPillCameraAlert.formatShortDistanceLabel(hazard.distanceM))
        assertEquals("", FloatingPillCameraAlert.formatHazardDistanceLabel(null, false))
        assertEquals("", FloatingPillCameraAlert.formatShortDistanceLabel(null))
    }

    @Test
    fun `stop-line hazard passes without display and positive-limit hazard can overspeed`() {
        val stopLinePassed = FloatingPillCameraAlert.fromAlert(
            true,
            true,
            inZone.copy(cameraType = 3, speedLimitKmh = 0, isPassed = true, distanceM = 30),
        )
        assertFalse(stopLinePassed.active)

        val stopLineApproach = FloatingPillCameraAlert.fromAlert(
            true,
            true,
            inZone.copy(cameraType = 3, speedLimitKmh = 0, isPassed = false, distanceM = 130),
        )
        assertTrue(stopLineApproach.active)
        assertEquals("Стоп-линия", stopLineApproach.hazardLabel)
        assertFalse(stopLineApproach.isPassed)

        val dpsOverspeed = FloatingPillCameraAlert.fromAlert(
            true,
            true,
            overspeed.copy(cameraType = 2, speedLimitKmh = 60, excessKmh = 18, distanceM = 95),
        )
        assertTrue(dpsOverspeed.active)
        assertTrue(dpsOverspeed.isHazard)
        assertTrue(dpsOverspeed.overspeed)
        assertEquals("Пост ДПС", dpsOverspeed.hazardLabel)
        assertEquals(60, dpsOverspeed.speedLimitKmh)
        assertEquals(18, dpsOverspeed.excessKmh)
        assertEquals(95, dpsOverspeed.distanceM)
    }

    @Test
    fun `camera feature disabled hides hazards too`() {
        val hidden = FloatingPillCameraAlert.fromAlert(
            cameraEnabled = false,
            pillOverspeedEnabled = true,
            alert = inZone.copy(cameraType = 5, speedLimitKmh = 0, distanceM = 150),
        )
        assertEquals(FloatingPillCameraAlert.INACTIVE, hidden)
    }

    @Test
    fun `hazard mapping carries zone distance for the distance bar`() {
        val mapped = FloatingPillCameraAlert.fromAlert(
            cameraEnabled = true,
            pillOverspeedEnabled = true,
            alert = inZone.copy(
                cameraType = 2,
                speedLimitKmh = 0,
                distanceM = 120,
                zoneDistanceM = 300,
            ),
        )
        assertEquals(120, mapped.distanceM)
        assertEquals(300, mapped.zoneDistanceM)
        assertEquals(0.6f, FloatingPillSizing.distanceBarFraction(mapped.distanceM, mapped.zoneDistanceM), 0.0001f)

        val regular = FloatingPillCameraAlert.fromAlert(
            cameraEnabled = true,
            pillOverspeedEnabled = true,
            alert = inZone.copy(
                cameraType = 1,
                speedLimitKmh = 60,
                distanceM = 210,
                zoneDistanceM = 450,
            ),
        )
        assertEquals(450, regular.zoneDistanceM)
        assertEquals(
            0.5333f,
            FloatingPillSizing.distanceBarFraction(regular.distanceM, regular.zoneDistanceM),
            0.001f,
        )
    }
}
