package com.northdevstudio.santafeobd.camera

import android.media.AudioAttributes
import android.media.AudioManager

/**
 * Output attributes for synthesized alerts.
 *
 * On FYT/Teyes head units (e.g. CC3), `com.syu.ms` can switch the MCU away from the hardware FM
 * tuner whenever an app plays on `STREAM_MUSIC`, even without requesting audio focus. Exposing
 * navigation, alarm, and notification specs lets users pick a stream that coexists with FM radio.
 */
object AlertAudioPolicy {
    data class AlertAudioSpec(
        val usage: Int,
        val contentType: Int,
        val legacyStreamType: Int?,
    )

    private val MEDIA = AlertAudioSpec(
        usage = AudioAttributes.USAGE_MEDIA,
        contentType = AudioAttributes.CONTENT_TYPE_MUSIC,
        legacyStreamType = AudioManager.STREAM_MUSIC,
    )

    private val NAVIGATION = AlertAudioSpec(
        usage = AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE,
        contentType = AudioAttributes.CONTENT_TYPE_SONIFICATION,
        legacyStreamType = null,
    )

    private val ALARM = AlertAudioSpec(
        usage = AudioAttributes.USAGE_ALARM,
        contentType = AudioAttributes.CONTENT_TYPE_SONIFICATION,
        legacyStreamType = AudioManager.STREAM_ALARM,
    )

    private val NOTIFICATION = AlertAudioSpec(
        usage = AudioAttributes.USAGE_NOTIFICATION,
        contentType = AudioAttributes.CONTENT_TYPE_SONIFICATION,
        legacyStreamType = AudioManager.STREAM_NOTIFICATION,
    )

    private val VOICE = AlertAudioSpec(
        usage = AudioAttributes.USAGE_VOICE_COMMUNICATION,
        contentType = AudioAttributes.CONTENT_TYPE_SPEECH,
        legacyStreamType = AudioManager.STREAM_VOICE_CALL,
    )

    fun mediaSpec(): AlertAudioSpec = MEDIA

    fun navigationSpec(): AlertAudioSpec = NAVIGATION

    fun alarmSpec(): AlertAudioSpec = ALARM

    fun notificationSpec(): AlertAudioSpec = NOTIFICATION

    fun voiceSpec(): AlertAudioSpec = VOICE

    fun specFor(channel: CameraSoundChannel): AlertAudioSpec = when (channel) {
        CameraSoundChannel.MAIN -> MEDIA
        CameraSoundChannel.NAVIGATION -> NAVIGATION
        CameraSoundChannel.ALARM -> ALARM
        CameraSoundChannel.NOTIFICATION -> NOTIFICATION
        CameraSoundChannel.BLUETOOTH -> VOICE
    }

    /** Stream passed to legacy `ToneGenerator` fallback when `AudioTrack` creation fails. */
    fun fallbackStreamFor(channel: CameraSoundChannel): Int = when (channel) {
        CameraSoundChannel.MAIN -> AudioManager.STREAM_MUSIC
        CameraSoundChannel.NAVIGATION -> AudioManager.STREAM_NOTIFICATION
        CameraSoundChannel.ALARM -> AudioManager.STREAM_ALARM
        CameraSoundChannel.NOTIFICATION -> AudioManager.STREAM_NOTIFICATION
        CameraSoundChannel.BLUETOOTH -> AudioManager.STREAM_VOICE_CALL
    }

    @Suppress("DEPRECATION")
    fun build(spec: AlertAudioSpec): AudioAttributes {
        val builder = AudioAttributes.Builder()
        // Set legacy stream first so it never overrides explicit usage/contentType.
        spec.legacyStreamType?.let { builder.setLegacyStreamType(it) }
        return builder
            .setUsage(spec.usage)
            .setContentType(spec.contentType)
            .build()
    }
}
