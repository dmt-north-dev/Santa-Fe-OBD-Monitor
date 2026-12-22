package com.northdevstudio.santafeobd.camera

import android.media.AudioAttributes
import android.media.AudioManager

/**
 * Output attributes for synthesized alerts. Main/speaker use media usage and the music stream
 * (the same channel HUD Speed plays on) so the head unit's FM radio keeps playing instead of
 * being interrupted by sonification output or manual volume changes.
 */
object AlertAudioPolicy {
    data class AlertAudioSpec(
        val usage: Int,
        val contentType: Int,
        val legacyStreamType: Int,
    )

    private val MEDIA = AlertAudioSpec(
        usage = AudioAttributes.USAGE_MEDIA,
        contentType = AudioAttributes.CONTENT_TYPE_MUSIC,
        legacyStreamType = AudioManager.STREAM_MUSIC,
    )

    private val VOICE = AlertAudioSpec(
        usage = AudioAttributes.USAGE_VOICE_COMMUNICATION,
        contentType = AudioAttributes.CONTENT_TYPE_SPEECH,
        legacyStreamType = AudioManager.STREAM_VOICE_CALL,
    )

    fun mediaSpec(): AlertAudioSpec = MEDIA

    fun voiceSpec(): AlertAudioSpec = VOICE

    fun specFor(channel: CameraSoundChannel): AlertAudioSpec =
        if (channel == CameraSoundChannel.BLUETOOTH) VOICE else MEDIA

    @Suppress("DEPRECATION")
    fun build(spec: AlertAudioSpec): AudioAttributes =
        AudioAttributes.Builder()
            .setUsage(spec.usage)
            .setLegacyStreamType(spec.legacyStreamType)
            .setContentType(spec.contentType)
            .build()
}
