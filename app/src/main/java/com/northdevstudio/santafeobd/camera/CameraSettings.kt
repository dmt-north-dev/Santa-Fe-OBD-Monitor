package com.northdevstudio.santafeobd.camera

import android.content.Context
import android.content.SharedPreferences
import com.google.gson.stream.JsonWriter
import java.io.StringWriter

data class CameraSettings(
    val enabled: Boolean = true,
    val toleranceKmh: Int = DEFAULT_TOLERANCE_KMH,
    val feedUrlOverride: String = "",
    val floatingPillOverspeed: Boolean = true,
    val cameraSoundEnabled: Boolean = true,
    val hazardSoundEnabled: Boolean = true,
    val soundVolumePercent: Int = DEFAULT_SOUND_VOLUME_PERCENT,
    val soundDuckMusic: Boolean = false,
    val soundChannel: CameraSoundChannel = CameraSoundChannel.MAIN,
    val warnWithoutOverspeed: Boolean = true,
) {
    fun effectiveFeedUrl(defaultFeedUrl: String): String =
        feedUrlOverride.trim().ifBlank { defaultFeedUrl.trim() }

    fun zoneConfig(): CameraConfig = CameraConfig(toleranceKmh = toleranceKmh)

    companion object {
        const val DEFAULT_TOLERANCE_KMH = 10
        const val DEFAULT_SOUND_VOLUME_PERCENT = 70
        val ALLOWED_TOLERANCES_KMH: List<Int> = listOf(0, 10, 15, 20)

        fun isValidTolerance(value: Int): Boolean = value in ALLOWED_TOLERANCES_KMH

        fun sanitizeTolerance(value: Int): Int =
            if (isValidTolerance(value)) value else DEFAULT_TOLERANCE_KMH

        fun isValidSoundVolume(value: Int): Boolean = value in 0..100

        fun sanitizeSoundVolume(value: Int): Int =
            if (isValidSoundVolume(value)) value else DEFAULT_SOUND_VOLUME_PERCENT

        fun sanitizeSoundChannel(raw: String): CameraSoundChannel =
            CameraSoundChannel.fromWire(raw)

        /** Returns trimmed override, empty string to clear, or null when the URL is not allowed. */
        fun sanitizeFeedUrlOverride(raw: String): String? {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return ""
            return if (CameraDbUpdater.isAllowedFeedUrl(trimmed)) trimmed else null
        }
    }
}

class CameraSettingsStore(context: Context) {
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun load(): CameraSettings = CameraSettings(
        enabled = prefs.getBoolean(KEY_ENABLED, true),
        toleranceKmh = CameraSettings.sanitizeTolerance(
            prefs.getInt(KEY_TOLERANCE_KMH, CameraSettings.DEFAULT_TOLERANCE_KMH),
        ),
        feedUrlOverride = sanitizeStoredOverride(prefs.getString(KEY_FEED_URL_OVERRIDE, "").orEmpty()),
        floatingPillOverspeed = prefs.getBoolean(KEY_FLOATING_PILL_OVERSPEED, true),
        cameraSoundEnabled = prefs.getBoolean(KEY_CAMERA_SOUND_ENABLED, true),
        hazardSoundEnabled = prefs.getBoolean(KEY_HAZARD_SOUND_ENABLED, true),
        soundVolumePercent = CameraSettings.sanitizeSoundVolume(
            prefs.getInt(KEY_SOUND_VOLUME_PERCENT, CameraSettings.DEFAULT_SOUND_VOLUME_PERCENT),
        ),
        soundDuckMusic = prefs.getBoolean(KEY_SOUND_DUCK_MUSIC, false),
        soundChannel = CameraSettings.sanitizeSoundChannel(
            prefs.getString(KEY_SOUND_CHANNEL, CameraSoundChannel.MAIN.wireValue).orEmpty(),
        ),
        warnWithoutOverspeed = prefs.getBoolean(KEY_WARN_WITHOUT_OVERSPEED, true),
    )

    fun save(settings: CameraSettings) {
        prefs.edit()
            .putBoolean(KEY_ENABLED, settings.enabled)
            .putInt(KEY_TOLERANCE_KMH, CameraSettings.sanitizeTolerance(settings.toleranceKmh))
            .putString(KEY_FEED_URL_OVERRIDE, settings.feedUrlOverride.trim())
            .putBoolean(KEY_FLOATING_PILL_OVERSPEED, settings.floatingPillOverspeed)
            .putBoolean(KEY_CAMERA_SOUND_ENABLED, settings.cameraSoundEnabled)
            .putBoolean(KEY_HAZARD_SOUND_ENABLED, settings.hazardSoundEnabled)
            .putInt(KEY_SOUND_VOLUME_PERCENT, CameraSettings.sanitizeSoundVolume(settings.soundVolumePercent))
            .putBoolean(KEY_SOUND_DUCK_MUSIC, settings.soundDuckMusic)
            .putString(KEY_SOUND_CHANNEL, settings.soundChannel.wireValue)
            .putBoolean(KEY_WARN_WITHOUT_OVERSPEED, settings.warnWithoutOverspeed)
            .apply()
    }

    companion object {
        const val PREFS_NAME = "camera_prefs"
        private const val KEY_ENABLED = "camera_enabled"
        private const val KEY_TOLERANCE_KMH = "camera_tolerance_kmh"
        private const val KEY_FEED_URL_OVERRIDE = "camera_feed_url_override"
        private const val KEY_FLOATING_PILL_OVERSPEED = "camera_floating_pill_overspeed"
        private const val KEY_CAMERA_SOUND_ENABLED = "camera_sound_enabled"
        private const val KEY_HAZARD_SOUND_ENABLED = "camera_hazard_sound_enabled"
        private const val KEY_SOUND_VOLUME_PERCENT = "camera_sound_volume_percent"
        private const val KEY_SOUND_DUCK_MUSIC = "camera_sound_duck_music"
        private const val KEY_SOUND_CHANNEL = "camera_sound_channel"
        private const val KEY_WARN_WITHOUT_OVERSPEED = "camera_warn_without_overspeed"

        internal fun sanitizeStoredOverride(raw: String): String =
            CameraSettings.sanitizeFeedUrlOverride(raw) ?: ""
    }
}

/** Pure-JVM JSON serializer for live camera settings + zone alert state pushed to the WebView. */
object CameraStateJson {
    fun encode(
        settings: CameraSettings,
        effectiveFeedUrl: String,
        alert: CameraAlertState,
    ): String {
        val sw = StringWriter(256)
        JsonWriter(sw).use { w ->
            w.beginObject()
            w.name("enabled").value(settings.enabled)
            w.name("toleranceKmh").value(settings.toleranceKmh.toLong())
            w.name("floatingPillOverspeed").value(settings.floatingPillOverspeed)
            w.name("cameraSoundEnabled").value(settings.cameraSoundEnabled)
            w.name("hazardSoundEnabled").value(settings.hazardSoundEnabled)
            w.name("soundVolumePercent").value(settings.soundVolumePercent.toLong())
            w.name("soundDuckMusic").value(settings.soundDuckMusic)
            w.name("soundChannel").value(settings.soundChannel.wireValue)
            w.name("warnWithoutOverspeed").value(settings.warnWithoutOverspeed)
            w.name("feedUrl").value(effectiveFeedUrl)
            w.name("level").value(alert.level.toWireValue())
            if (alert.cameraId != null) {
                w.name("cameraId").value(alert.cameraId.toLong())
            } else {
                w.name("cameraId").nullValue()
            }
            if (alert.cameraType != null) {
                w.name("cameraType").value(alert.cameraType.toLong())
            } else {
                w.name("cameraType").nullValue()
            }
            if (alert.dirType != null) {
                w.name("dirType").value(alert.dirType.code.toLong())
            } else {
                w.name("dirType").nullValue()
            }
            if (alert.speedLimitKmh != null) {
                w.name("speedLimitKmh").value(alert.speedLimitKmh.toLong())
            } else {
                w.name("speedLimitKmh").nullValue()
            }
            if (alert.currentSpeedKmh != null) {
                w.name("currentSpeedKmh").value(alert.currentSpeedKmh.toLong())
            } else {
                w.name("currentSpeedKmh").nullValue()
            }
            w.name("excessKmh").value(alert.excessKmh.toLong())
            if (alert.distanceM != null) {
                w.name("distanceM").value(alert.distanceM.toLong())
            } else {
                w.name("distanceM").nullValue()
            }
            w.name("isReverseRay").value(alert.isReverseRay)
            w.name("isPassed").value(alert.isPassed)
            w.endObject()
        }
        return sw.toString()
    }

    private fun CameraAlertLevel.toWireValue(): String = when (this) {
        CameraAlertLevel.NONE -> "none"
        CameraAlertLevel.IN_ZONE -> "in_zone"
        CameraAlertLevel.OVERSPEED -> "overspeed"
    }
}
