package com.northdevstudio.santafeobd

import android.graphics.Color
import android.os.Handler
import android.os.Looper
import org.json.JSONObject

data class FloatingPillPayload(
    val enabled: Boolean = false,
    val visibility: String = "background",
    val hazardsEnabled: Boolean = true,
    val contentMode: String = "hours",
    val sizeMode: String = "compact",
    val theme: String = "auto",
    val resolvedAppTheme: String = "dark",
    val accentHex: Int = 0xFF38BDF8.toInt(),
    val accentOnSolidHex: Int = 0xFF071520.toInt(),
    val hours: Double = 0.0,
    val limit: Double = 250.0,
    val recording: Boolean = false,
    val resourceStatus: String = "ok",
    val coolantTempC: Double? = null,
    val atfTempC: Double? = null,
    val isEcuLive: Boolean = false,
    val longPressCycleEnabled: Boolean = true,
    val alertEscalationEnabled: Boolean = true,
    val alertLevel: String = "none",
    val alertLabel: String = "",
    val alertTargetTab: String = "",
    val alertTabCaption: String = "",
    val infoBannerText: String = "",
) {
    /**
     * Strips ephemeral live ECU telemetry and transient alerts when restoring a cached payload
     * on service startup so stale readings from a prior trip never masquerade as live data.
     */
    fun sanitizeForRestore(): FloatingPillPayload = copy(
        recording = false,
        coolantTempC = null,
        atfTempC = null,
        isEcuLive = false,
        alertLevel = "none",
        alertLabel = "",
        alertTargetTab = "",
        alertTabCaption = "",
        infoBannerText = "",
    )

    companion object {
        private const val MAX_ALERT_LABEL_CHARS = 40
        private const val MAX_INFO_BANNER_CHARS = 48
        private const val MAX_TAB_CHARS = 32
        private val THEMES = setOf("auto", "dark", "light", "glass", "accent")
        private val VISIBILITIES = setOf("background", "always")
        private val CONTENT_MODES = setOf("hours", "temps", "mix")
        private val SIZE_MODES = setOf("compact", "enlarged")
        private val STATUSES = setOf("ok", "warn", "crit")
        private val ALERT_LEVELS = setOf("none", "warn", "crit")
        private const val MIN_VALID_TEMP_C = -90.0
        private const val MAX_VALID_TEMP_C = 200.0

        fun parse(raw: String): FloatingPillPayload? {
            return runCatching {
                val json = JSONObject(raw)
                val visibility = json.optString("visibility", "background")
                    .takeIf { it in VISIBILITIES } ?: "background"
                val contentMode = json.optString("contentMode", "hours")
                    .takeIf { it in CONTENT_MODES } ?: "hours"
                val sizeMode = json.optString("sizeMode", "compact")
                    .takeIf { it in SIZE_MODES } ?: "compact"
                val theme = json.optString("theme", "auto")
                    .takeIf { it in THEMES } ?: "auto"
                val resolvedTheme = if (json.optString("resolvedAppTheme", "dark") == "light") {
                    "light"
                } else {
                    "dark"
                }
                val rawHours = json.optDouble("hours", 0.0)
                val hours = if (rawHours.isFinite() && rawHours >= 0.0) rawHours else 0.0
                val rawLimit = json.optDouble("limit", 250.0)
                val limit = if (rawLimit.isFinite() && rawLimit > 0.0) rawLimit else 250.0
                val status = json.optString("resourceStatus", "ok")
                    .takeIf { it in STATUSES } ?: "ok"
                val alertLevel = json.optString("alertLevel", "none")
                    .takeIf { it in ALERT_LEVELS } ?: "none"
                FloatingPillPayload(
                    enabled = json.optBoolean("enabled", false),
                    visibility = visibility,
                    hazardsEnabled = json.optBoolean("hazardsEnabled", true),
                    contentMode = contentMode,
                    sizeMode = sizeMode,
                    theme = theme,
                    resolvedAppTheme = resolvedTheme,
                    accentHex = parseColor(json.optString("accentHex", ""), 0xFF38BDF8.toInt()),
                    accentOnSolidHex = parseColor(
                        json.optString("accentOnSolidHex", ""),
                        0xFF071520.toInt(),
                    ),
                    hours = hours,
                    limit = limit,
                    recording = json.optBoolean("recording", false),
                    resourceStatus = status,
                    coolantTempC = parseNullableTemp(json, "coolantTempC"),
                    atfTempC = parseNullableTemp(json, "atfTempC"),
                    isEcuLive = json.optBoolean("isEcuLive", false),
                    longPressCycleEnabled = json.optBoolean("longPressCycleEnabled", true),
                    alertEscalationEnabled = json.optBoolean("alertEscalationEnabled", true),
                    alertLevel = alertLevel,
                    alertLabel = sanitizeText(json.optString("alertLabel", ""), MAX_ALERT_LABEL_CHARS),
                    alertTargetTab = sanitizeText(json.optString("alertTargetTab", ""), MAX_TAB_CHARS),
                    alertTabCaption = sanitizeText(json.optString("alertTabCaption", ""), MAX_TAB_CHARS),
                    infoBannerText = sanitizeText(
                        json.optString("infoBannerText", ""),
                        MAX_INFO_BANNER_CHARS,
                    ),
                )
            }.getOrNull()
        }

        private fun sanitizeText(raw: String, maxChars: Int): String =
            raw.trim().take(maxChars)

        /** Missing/null/non-finite temps stay null so the pill shows an honest dash instead of 0°. */
        private fun parseNullableTemp(json: JSONObject, key: String): Double? {
            if (!json.has(key) || json.isNull(key)) return null
            val value = json.optDouble(key, Double.NaN)
            if (!value.isFinite()) return null
            if (value < MIN_VALID_TEMP_C || value > MAX_VALID_TEMP_C) return null
            return value
        }

        private fun parseColor(raw: String, fallback: Int): Int {
            if (raw.isBlank()) return fallback
            return runCatching { Color.parseColor(raw.trim()) }.getOrDefault(fallback)
        }
    }
}

object FloatingPillState {
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var payload = FloatingPillPayload()

    @Volatile
    var isAppInForeground: Boolean = false
        private set

    @Volatile
    var cameraLocationActive: Boolean = false
        private set

    @Volatile
    var cameraAlert: FloatingPillCameraAlert = FloatingPillCameraAlert.INACTIVE
        private set

    val effectiveCameraAlert: FloatingPillCameraAlert
        get() = if (cameraAlert.isHazard && !payload.hazardsEnabled) {
            FloatingPillCameraAlert.INACTIVE
        } else {
            cameraAlert
        }

    /** Invoked on the main thread whenever payload, foreground, or camera location state changes. */
    @Volatile
    var listener: (() -> Unit)? = null

    @Volatile
    var onCameraAlertDismissed: (() -> Unit)? = null

    val current: FloatingPillPayload
        get() = payload

    fun updatePayload(next: FloatingPillPayload) {
        payload = next
        notifyListener()
    }

    fun setAppInForeground(foreground: Boolean) {
        if (isAppInForeground == foreground) return
        isAppInForeground = foreground
        notifyListener()
    }

    fun setCameraLocationActive(active: Boolean) {
        if (cameraLocationActive == active) return
        cameraLocationActive = active
        notifyListener()
    }

    fun setCameraAlert(next: FloatingPillCameraAlert) {
        if (cameraAlert == next) return
        cameraAlert = next
        notifyListener()
    }

    fun dismissCameraAlert(): Boolean {
        if (!effectiveCameraAlert.active) return false
        val handler = onCameraAlertDismissed ?: return false
        handler()
        return true
    }

    private fun notifyListener() {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            listener?.invoke()
        } else {
            mainHandler.post { listener?.invoke() }
        }
    }
}
