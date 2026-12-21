package com.northdevstudio.santafeobd.camera

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertSoundRoutingTest {

    @Test
    fun `bluetooth channel uses voice communication attributes while main and speaker stay sonification`() {
        assertEquals(
            AlertSoundRouting.AudioProfile.VOICE_COMMUNICATION,
            AlertSoundRouting.audioProfile(CameraSoundChannel.BLUETOOTH),
        )
        assertEquals(
            AlertSoundRouting.AudioProfile.SONIFICATION,
            AlertSoundRouting.audioProfile(CameraSoundChannel.MAIN),
        )
        assertEquals(
            AlertSoundRouting.AudioProfile.SONIFICATION,
            AlertSoundRouting.audioProfile(CameraSoundChannel.SPEAKER),
        )
    }

    @Test
    fun `sco is started only for bluetooth when it is not already on`() {
        assertTrue(AlertSoundRouting.shouldStartSco(CameraSoundChannel.BLUETOOTH, scoAlreadyOn = false))
        assertFalse(AlertSoundRouting.shouldStartSco(CameraSoundChannel.BLUETOOTH, scoAlreadyOn = true))
        assertFalse(AlertSoundRouting.shouldStartSco(CameraSoundChannel.SPEAKER, scoAlreadyOn = false))
        assertFalse(AlertSoundRouting.shouldStartSco(CameraSoundChannel.MAIN, scoAlreadyOn = false))
    }

    @Test
    fun `speaker routing never stops an active bluetooth scoop`() {
        val speakerRouting = AlertSoundRouting.RoutingState(
            previousSpeakerphoneOn = true,
            startedSco = false,
        )
        assertFalse(AlertSoundRouting.shouldStopSco(speakerRouting))
        assertTrue(AlertSoundRouting.shouldRestoreSpeakerphone(speakerRouting))
        assertFalse(AlertSoundRouting.shouldRestoreMode(speakerRouting))
        assertFalse(AlertSoundRouting.shouldRestoreCommunicationDevice(speakerRouting))
    }

    @Test
    fun `sco is not started again when bluetooth sco is already the communication device`() {
        assertFalse(
            AlertSoundRouting.shouldStartSco(
                channel = CameraSoundChannel.BLUETOOTH,
                scoAlreadyOn = false,
                alreadyOnScoDevice = true,
            ),
        )
        assertTrue(
            AlertSoundRouting.shouldStartSco(
                channel = CameraSoundChannel.BLUETOOTH,
                scoAlreadyOn = false,
                alreadyOnScoDevice = false,
            ),
        )
    }

    @Test
    fun `communication mode is left alone during an active phone call`() {
        assertFalse(AlertSoundRouting.shouldSwitchCommunicationMode(previousMode = 2, inCallMode = 2))
        assertTrue(AlertSoundRouting.shouldSwitchCommunicationMode(previousMode = 0, inCallMode = 2))
        assertTrue(AlertSoundRouting.shouldSwitchCommunicationMode(previousMode = null, inCallMode = 2))
    }

    @Test
    fun `sco routing stops sco and restores mode only when it started sco`() {
        val started = AlertSoundRouting.RoutingState(
            previousMode = 0,
            startedSco = true,
        )
        assertTrue(AlertSoundRouting.shouldStopSco(started))
        assertTrue(AlertSoundRouting.shouldRestoreMode(started))

        val alreadyOn = AlertSoundRouting.RoutingState(
            previousMode = 0,
            startedSco = false,
        )
        assertFalse(AlertSoundRouting.shouldStopSco(alreadyOn))
        assertTrue(AlertSoundRouting.shouldRestoreMode(alreadyOn))
    }

    @Test
    fun `missing routing state restores nothing`() {
        assertFalse(AlertSoundRouting.shouldStopSco(null))
        assertFalse(AlertSoundRouting.shouldRestoreMode(null))
        assertFalse(AlertSoundRouting.shouldRestoreSpeakerphone(null))
        assertFalse(AlertSoundRouting.shouldRestoreCommunicationDevice(null))
    }
}
