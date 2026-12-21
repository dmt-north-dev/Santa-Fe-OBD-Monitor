package com.northdevstudio.santafeobd

import com.northdevstudio.santafeobd.domain.parser.StandardPidParser
import java.util.Locale

/**
 * Passive PID 010D (vehicle speed) sniffer & monotonic cadence formatter.
 * Used in F0 for debug logcat cadence measurement over Navigator on Teyes CC3,
 * and reused as the passive speed source for camera zone evaluation.
 */
class ObdSpeedProbe {
    private val lock = Any()
    private var lastElapsedMs: Long? = null

    fun formatSample(
        command: String,
        elapsedMs: Long,
        speedKmh: Int?,
        uiVisible: Boolean,
        engineActive: Boolean,
    ): String {
        val deltaMs = synchronized(lock) {
            val prev = lastElapsedMs
            lastElapsedMs = elapsedMs
            if (prev == null) -1L else (elapsedMs - prev).coerceAtLeast(0L)
        }
        val normalizedCmd = normalizeCommand(command)
        return "cmd=$normalizedCmd elapsedMs=$elapsedMs deltaMs=$deltaMs " +
            "speedKmh=${speedKmh ?: "null"} uiVisible=$uiVisible engineActive=$engineActive"
    }

    companion object {
        const val LOG_TAG = "ObdSpeedProbe"

        fun normalizeCommand(commandText: String): String {
            return commandText
                .replace(" ", "")
                .replace("\r", "")
                .replace("\n", "")
                .uppercase(Locale.US)
        }

        fun isSpeedPidCommand(commandText: String): Boolean {
            val normalized = normalizeCommand(commandText)
            return normalized == "010D" || normalized == "010D1"
        }

        fun parseSpeedKmh(rawResponse: String): Int? {
            return StandardPidParser.parseSpeedKmh(rawResponse.replace(">", ""))
        }
    }
}
