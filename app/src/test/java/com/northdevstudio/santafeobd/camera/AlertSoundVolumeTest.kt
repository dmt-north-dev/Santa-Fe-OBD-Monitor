package com.northdevstudio.santafeobd.camera

import org.junit.Assert.assertEquals
import org.junit.Test

class AlertSoundVolumeTest {

    @Test
    fun `hazard cue plays louder than the shared alert volume`() {
        val settings = CameraSettings(soundVolumePercent = 70)
        assertEquals(90, alertVolumePercent(CameraSoundCue.HAZARD, settings))
        assertEquals(70, alertVolumePercent(CameraSoundCue.CAMERA_IN_ZONE, settings))
        assertEquals(70, alertVolumePercent(CameraSoundCue.OVERSPEED_ALERT, settings))
        assertEquals(70, alertVolumePercent(CameraSoundCue.OVERSPEED_REPEAT, settings))
        assertEquals(70, alertVolumePercent(CameraSoundCue.NONE, settings))
    }

    @Test
    fun `hazard boost is clamped to 100 and silent volume keeps everything silent`() {
        assertEquals(
            100,
            alertVolumePercent(CameraSoundCue.HAZARD, CameraSettings(soundVolumePercent = 90)),
        )
        assertEquals(
            100,
            alertVolumePercent(CameraSoundCue.HAZARD, CameraSettings(soundVolumePercent = 100)),
        )
        assertEquals(
            0,
            alertVolumePercent(CameraSoundCue.HAZARD, CameraSettings(soundVolumePercent = 0)),
        )
        assertEquals(
            0,
            alertVolumePercent(CameraSoundCue.CAMERA_IN_ZONE, CameraSettings(soundVolumePercent = 0)),
        )
    }
}
