package com.northdevstudio.santafeobd.camera

import android.media.AudioAttributes
import android.media.AudioManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertSoundRoutingTest {

    @Test
    fun `main and speaker alerts use media attributes like the head unit player so radio keeps playing`() {
        val expectedMedia = AlertAudioPolicy.mediaSpec()
        assertEquals(expectedMedia, AlertAudioPolicy.specFor(CameraSoundChannel.MAIN))
        assertEquals(expectedMedia, AlertAudioPolicy.specFor(CameraSoundChannel.SPEAKER))
        assertEquals(AudioAttributes.USAGE_MEDIA, expectedMedia.usage)
        assertEquals(AudioAttributes.CONTENT_TYPE_MUSIC, expectedMedia.contentType)
        assertEquals(AudioManager.STREAM_MUSIC, expectedMedia.legacyStreamType)
        assertEquals(1, expectedMedia.usage)
        assertEquals(2, expectedMedia.contentType)
        assertEquals(3, expectedMedia.legacyStreamType)
    }

    @Test
    fun `bluetooth channel uses voice communication attributes`() {
        val expectedVoice = AlertAudioPolicy.voiceSpec()
        assertEquals(expectedVoice, AlertAudioPolicy.specFor(CameraSoundChannel.BLUETOOTH))
        assertEquals(AudioAttributes.USAGE_VOICE_COMMUNICATION, expectedVoice.usage)
        assertEquals(AudioAttributes.CONTENT_TYPE_SPEECH, expectedVoice.contentType)
        assertEquals(AudioManager.STREAM_VOICE_CALL, expectedVoice.legacyStreamType)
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
