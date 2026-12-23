package com.northdevstudio.santafeobd.camera

import org.junit.Assert.assertEquals
import org.junit.Test

class CameraSoundPolicyTest {

    private val regularInZone = CameraAlertState(
        level = CameraAlertLevel.IN_ZONE,
        cameraId = 10,
        cameraType = HazardCatalog.REGULAR_CAMERA_TYPE,
        dirType = CameraDirType.FRONT,
        speedLimitKmh = 60,
        currentSpeedKmh = 58,
        distanceM = 300,
        zoneDistanceM = 450,
    )

    private val regularOverspeed = regularInZone.copy(
        level = CameraAlertLevel.OVERSPEED,
        currentSpeedKmh = 82,
        excessKmh = 22,
    )

    private val hazardInZone = CameraAlertState(
        level = CameraAlertLevel.IN_ZONE,
        cameraId = 20,
        cameraType = 107,
        dirType = CameraDirType.REAR,
        speedLimitKmh = 0,
        currentSpeedKmh = 55,
        distanceM = 120,
        zoneDistanceM = 200,
    )

    @Test
    fun `entering camera zone warns softly when warn without overspeed is on`() {
        val policy = CameraSoundPolicy()
        val cue = policy.onAlert(CameraSettings(), regularInZone, nowMs = 1_000L)
        assertEquals(CameraSoundCue.CAMERA_IN_ZONE, cue)
    }

    @Test
    fun `entering camera zone is silent when warn without overspeed is off`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings(warnWithoutOverspeed = false)
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularInZone, 1_000L))
    }

    @Test
    fun `same in-zone camera does not repeat soft tone`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings()
        assertEquals(CameraSoundCue.CAMERA_IN_ZONE, policy.onAlert(settings, regularInZone, 1_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularInZone.copy(distanceM = 250), 2_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularInZone.copy(distanceM = 200), 2_500L))
    }

    @Test
    fun `camera sound toggle off suppresses all camera cues and resets on enable`() {
        val policy = CameraSoundPolicy()
        val muted = CameraSettings(cameraSoundEnabled = false)
        assertEquals(CameraSoundCue.NONE, policy.onAlert(muted, regularInZone, 1_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(muted, regularOverspeed, 2_000L))

        val enabled = CameraSettings()
        assertEquals(CameraSoundCue.OVERSPEED_ALERT, policy.onAlert(enabled, regularOverspeed, 3_000L))
    }

    @Test
    fun `camera disabled suppresses all cues`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings(enabled = false)
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularInZone, 1_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, hazardInZone, 2_000L))
    }

    @Test
    fun `overspeed triggers alarm once then repeats only while confirmed`() {
        val policy = CameraSoundPolicy(repeatIntervalMs = 3_000L)
        val settings = CameraSettings()
        assertEquals(CameraSoundCue.CAMERA_IN_ZONE, policy.onAlert(settings, regularInZone, 1_000L))
        assertEquals(CameraSoundCue.OVERSPEED_ALERT, policy.onAlert(settings, regularOverspeed, 2_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularOverspeed, 2_500L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularOverspeed, 4_999L))
        assertEquals(CameraSoundCue.OVERSPEED_REPEAT, policy.onAlert(settings, regularOverspeed, 5_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularOverspeed, 5_500L))
        assertEquals(CameraSoundCue.OVERSPEED_REPEAT, policy.onAlert(settings, regularOverspeed, 8_000L))
    }

    @Test
    fun `overspeed entry alarms even without in-zone warning`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings(warnWithoutOverspeed = false)
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularInZone, 1_000L))
        assertEquals(CameraSoundCue.OVERSPEED_ALERT, policy.onAlert(settings, regularOverspeed, 2_000L))
    }

    @Test
    fun `dropping back to in-zone resets repeat timer and re-overspeed alarms again`() {
        val policy = CameraSoundPolicy(repeatIntervalMs = 3_000L)
        val settings = CameraSettings()
        assertEquals(CameraSoundCue.OVERSPEED_ALERT, policy.onAlert(settings, regularOverspeed, 1_000L))
        assertEquals(CameraSoundCue.OVERSPEED_REPEAT, policy.onAlert(settings, regularOverspeed, 4_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularInZone, 5_000L))
        assertEquals(CameraSoundCue.OVERSPEED_ALERT, policy.onAlert(settings, regularOverspeed, 8_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularOverspeed, 10_000L))
        assertEquals(CameraSoundCue.OVERSPEED_REPEAT, policy.onAlert(settings, regularOverspeed, 11_000L))
    }

    @Test
    fun `leaving zone resets so the same camera sounds again on re-entry`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings()
        assertEquals(CameraSoundCue.CAMERA_IN_ZONE, policy.onAlert(settings, regularInZone, 1_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, CameraAlertState.INACTIVE, 2_000L))
        assertEquals(CameraSoundCue.CAMERA_IN_ZONE, policy.onAlert(settings, regularInZone, 3_000L))
    }

    @Test
    fun `switching to another camera in the same level produces a fresh cue`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings()
        assertEquals(CameraSoundCue.CAMERA_IN_ZONE, policy.onAlert(settings, regularInZone, 1_000L))
        assertEquals(
            CameraSoundCue.CAMERA_IN_ZONE,
            policy.onAlert(settings, regularInZone.copy(cameraId = 11, distanceM = 200), 2_000L),
        )
        assertEquals(CameraSoundCue.OVERSPEED_ALERT, policy.onAlert(settings, regularOverspeed, 3_000L))
        assertEquals(
            CameraSoundCue.OVERSPEED_ALERT,
            policy.onAlert(settings, regularOverspeed.copy(cameraId = 12), 4_000L),
        )
        assertEquals(
            CameraSoundCue.NONE,
            policy.onAlert(settings, regularOverspeed.copy(cameraId = 12), 5_000L),
        )
    }

    @Test
    fun `same camera id on reverse ray produces a fresh cue`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings()
        assertEquals(CameraSoundCue.CAMERA_IN_ZONE, policy.onAlert(settings, regularInZone, 1_000L))
        assertEquals(
            CameraSoundCue.CAMERA_IN_ZONE,
            policy.onAlert(settings, regularInZone.copy(isReverseRay = true, distanceM = 180), 2_000L),
        )
        assertEquals(
            CameraSoundCue.OVERSPEED_ALERT,
            policy.onAlert(settings, regularOverspeed.copy(isReverseRay = true), 3_000L),
        )
        assertEquals(
            CameraSoundCue.OVERSPEED_ALERT,
            policy.onAlert(settings, regularOverspeed.copy(isReverseRay = false), 4_000L),
        )
    }

    @Test
    fun `regular camera without a valid limit stays silent`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings()
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularInZone.copy(speedLimitKmh = 0), 1_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularInZone.copy(speedLimitKmh = null), 2_000L))
    }

    @Test
    fun `hazard sounds neutral cue once on entry and never repeats`() {
        val policy = CameraSoundPolicy(repeatIntervalMs = 3_000L)
        val settings = CameraSettings()
        assertEquals(CameraSoundCue.HAZARD, policy.onAlert(settings, hazardInZone, 1_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, hazardInZone.copy(distanceM = 80), 2_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, hazardInZone.copy(distanceM = 40), 5_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, hazardInZone.copy(distanceM = 20, isPassed = true), 8_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, CameraAlertState.INACTIVE, 9_000L))
        assertEquals(CameraSoundCue.HAZARD, policy.onAlert(settings, hazardInZone, 20_000L))
    }

    @Test
    fun `hazard with positive limit never produces overspeed repeat`() {
        val policy = CameraSoundPolicy(repeatIntervalMs = 1_000L)
        val settings = CameraSettings()
        val hazard = hazardInZone.copy(
            cameraType = 2,
            speedLimitKmh = 60,
            level = CameraAlertLevel.OVERSPEED,
            currentSpeedKmh = 90,
            excessKmh = 30,
        )
        assertEquals(CameraSoundCue.HAZARD, policy.onAlert(settings, hazard, 1_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, hazard, 5_000L))
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, hazard, 10_000L))
    }

    @Test
    fun `hazard sound toggle off suppresses hazards but keeps camera cues`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings(hazardSoundEnabled = false)
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, hazardInZone, 1_000L))
        assertEquals(CameraSoundCue.CAMERA_IN_ZONE, policy.onAlert(settings, regularInZone, 2_000L))
    }

    @Test
    fun `hazard still sounds when camera sound is off but hazard sound is on`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings(cameraSoundEnabled = false, hazardSoundEnabled = true)
        assertEquals(CameraSoundCue.NONE, policy.onAlert(settings, regularInZone, 1_000L))
        assertEquals(CameraSoundCue.HAZARD, policy.onAlert(settings, hazardInZone, 2_000L))
    }

    @Test
    fun `switching to another hazard fires one cue and leaving resets`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings()
        assertEquals(CameraSoundCue.HAZARD, policy.onAlert(settings, hazardInZone, 1_000L))
        assertEquals(
            CameraSoundCue.HAZARD,
            policy.onAlert(settings, hazardInZone.copy(cameraId = 21, cameraType = 5), 2_000L),
        )
        assertEquals(
            CameraSoundCue.NONE,
            policy.onAlert(settings, hazardInZone.copy(cameraId = 21, cameraType = 5), 3_000L),
        )
    }

    @Test
    fun `same hazard id on reverse ray produces a fresh cue`() {
        val policy = CameraSoundPolicy()
        val settings = CameraSettings()
        assertEquals(CameraSoundCue.HAZARD, policy.onAlert(settings, hazardInZone, 1_000L))
        assertEquals(
            CameraSoundCue.HAZARD,
            policy.onAlert(settings, hazardInZone.copy(isReverseRay = true, distanceM = 80), 2_000L),
        )
        assertEquals(
            CameraSoundCue.NONE,
            policy.onAlert(settings, hazardInZone.copy(isReverseRay = true, distanceM = 60), 3_000L),
        )
    }

    @Test
    fun `test scenarios parse wire values`() {
        assertEquals(CameraSoundTestScenario.TEST, CameraSoundTestScenario.fromWire("test"))
        assertEquals(CameraSoundTestScenario.CAMERA_IN_ZONE, CameraSoundTestScenario.fromWire("camera_in_zone"))
        assertEquals(CameraSoundTestScenario.OVERSPEED, CameraSoundTestScenario.fromWire("overspeed"))
        assertEquals(CameraSoundTestScenario.HAZARD, CameraSoundTestScenario.fromWire("hazard"))
        assertEquals(CameraSoundTestScenario.TEST, CameraSoundTestScenario.fromWire(" unknown "))
    }

    @Test
    fun `sound channel parses wire values and falls back to main`() {
        assertEquals("main", CameraSoundChannel.MAIN.wireValue)
        assertEquals("navigation", CameraSoundChannel.NAVIGATION.wireValue)
        assertEquals("alarm", CameraSoundChannel.ALARM.wireValue)
        assertEquals("notification", CameraSoundChannel.NOTIFICATION.wireValue)
        assertEquals("bluetooth", CameraSoundChannel.BLUETOOTH.wireValue)
        assertEquals(CameraSoundChannel.MAIN, CameraSoundChannel.fromWire("main"))
        assertEquals(CameraSoundChannel.NAVIGATION, CameraSoundChannel.fromWire(" NAVIGATION "))
        assertEquals(CameraSoundChannel.ALARM, CameraSoundChannel.fromWire("alarm"))
        assertEquals(CameraSoundChannel.NOTIFICATION, CameraSoundChannel.fromWire("notification"))
        assertEquals(CameraSoundChannel.BLUETOOTH, CameraSoundChannel.fromWire("bluetooth"))
        assertEquals(CameraSoundChannel.MAIN, CameraSoundChannel.fromWire("speaker"))
        assertEquals(CameraSoundChannel.MAIN, CameraSoundChannel.fromWire("bogus"))
    }
}
