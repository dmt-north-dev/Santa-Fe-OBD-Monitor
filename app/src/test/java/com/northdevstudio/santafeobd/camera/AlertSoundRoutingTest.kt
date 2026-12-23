package com.northdevstudio.santafeobd.camera

import android.media.AudioAttributes
import android.media.AudioManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AlertSoundRoutingTest {

    @Test
    fun `main alerts use media attributes and stream music`() {
        val expectedMedia = AlertAudioPolicy.mediaSpec()
        assertEquals(expectedMedia, AlertAudioPolicy.specFor(CameraSoundChannel.MAIN))
        assertEquals(AudioAttributes.USAGE_MEDIA, expectedMedia.usage)
        assertEquals(AudioAttributes.CONTENT_TYPE_MUSIC, expectedMedia.contentType)
        assertEquals(AudioManager.STREAM_MUSIC, expectedMedia.legacyStreamType)
        assertEquals(AudioManager.STREAM_MUSIC, AlertAudioPolicy.fallbackStreamFor(CameraSoundChannel.MAIN))
    }

    @Test
    fun `navigation alarm and notification channels use distinct non-media attributes`() {
        val navigation = AlertAudioPolicy.specFor(CameraSoundChannel.NAVIGATION)
        assertEquals(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE, navigation.usage)
        assertEquals(AudioAttributes.CONTENT_TYPE_SONIFICATION, navigation.contentType)
        assertEquals(null, navigation.legacyStreamType)
        assertEquals(
            AudioManager.STREAM_NOTIFICATION,
            AlertAudioPolicy.fallbackStreamFor(CameraSoundChannel.NAVIGATION),
        )

        val alarm = AlertAudioPolicy.specFor(CameraSoundChannel.ALARM)
        assertEquals(AudioAttributes.USAGE_ALARM, alarm.usage)
        assertEquals(AudioAttributes.CONTENT_TYPE_SONIFICATION, alarm.contentType)
        assertEquals(AudioManager.STREAM_ALARM, alarm.legacyStreamType)
        assertEquals(AudioManager.STREAM_ALARM, AlertAudioPolicy.fallbackStreamFor(CameraSoundChannel.ALARM))

        val notification = AlertAudioPolicy.specFor(CameraSoundChannel.NOTIFICATION)
        assertEquals(AudioAttributes.USAGE_NOTIFICATION, notification.usage)
        assertEquals(AudioAttributes.CONTENT_TYPE_SONIFICATION, notification.contentType)
        assertEquals(AudioManager.STREAM_NOTIFICATION, notification.legacyStreamType)
        assertEquals(
            AudioManager.STREAM_NOTIFICATION,
            AlertAudioPolicy.fallbackStreamFor(CameraSoundChannel.NOTIFICATION),
        )
    }

    @Test
    fun `bluetooth channel uses voice communication attributes`() {
        val expectedVoice = AlertAudioPolicy.voiceSpec()
        assertEquals(expectedVoice, AlertAudioPolicy.specFor(CameraSoundChannel.BLUETOOTH))
        assertEquals(AudioAttributes.USAGE_VOICE_COMMUNICATION, expectedVoice.usage)
        assertEquals(AudioAttributes.CONTENT_TYPE_SPEECH, expectedVoice.contentType)
        assertEquals(AudioManager.STREAM_VOICE_CALL, expectedVoice.legacyStreamType)
        assertEquals(
            AudioManager.STREAM_VOICE_CALL,
            AlertAudioPolicy.fallbackStreamFor(CameraSoundChannel.BLUETOOTH),
        )
    }

    @Test
    fun `sco is started only for bluetooth when it is not already on`() {
        assertTrue(AlertSoundRouting.shouldStartSco(CameraSoundChannel.BLUETOOTH, scoAlreadyOn = false))
        assertFalse(AlertSoundRouting.shouldStartSco(CameraSoundChannel.BLUETOOTH, scoAlreadyOn = true))
        assertFalse(AlertSoundRouting.shouldStartSco(CameraSoundChannel.MAIN, scoAlreadyOn = false))
        assertFalse(AlertSoundRouting.shouldStartSco(CameraSoundChannel.NAVIGATION, scoAlreadyOn = false))
        assertFalse(AlertSoundRouting.shouldStartSco(CameraSoundChannel.ALARM, scoAlreadyOn = false))
        assertFalse(AlertSoundRouting.shouldStartSco(CameraSoundChannel.NOTIFICATION, scoAlreadyOn = false))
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
        assertFalse(AlertSoundRouting.shouldRestoreCommunicationDevice(null))
    }
}
