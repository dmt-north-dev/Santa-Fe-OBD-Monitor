package com.northdevstudio.santafeobd.camera

enum class CameraSoundCue {
    NONE,
    CAMERA_IN_ZONE,
    OVERSPEED_ALERT,
    OVERSPEED_REPEAT,
    HAZARD,
}

enum class CameraSoundChannel(val wireValue: String) {
    MAIN("main"),
    NAVIGATION("navigation"),
    ALARM("alarm"),
    NOTIFICATION("notification"),
    BLUETOOTH("bluetooth"),
    ;

    companion object {
        fun fromWire(raw: String): CameraSoundChannel =
            entries.firstOrNull { it.wireValue == raw.trim().lowercase() } ?: MAIN
    }
}

enum class CameraSoundTestScenario(val wireValue: String) {
    TEST("test"),
    CAMERA_IN_ZONE("camera_in_zone"),
    OVERSPEED("overspeed"),
    HAZARD("hazard"),
    ;

    companion object {
        fun fromWire(raw: String): CameraSoundTestScenario =
            entries.firstOrNull { it.wireValue == raw.trim().lowercase() } ?: TEST
    }
}

/**
 * Pure transition-driven sound decisions for camera zones and hazards.
 * Hazards beep once on entry; regular cameras beep softly on entry and repeat the alarm only
 * while the overspeed level stays confirmed.
 */
class CameraSoundPolicy(
    private val repeatIntervalMs: Long = DEFAULT_OVERSPEED_REPEAT_INTERVAL_MS,
) {
    private var lastAlert: CameraAlertState = CameraAlertState.INACTIVE
    private var lastOverspeedCueAtMs: Long? = null

    fun reset() {
        lastAlert = CameraAlertState.INACTIVE
        lastOverspeedCueAtMs = null
    }

    fun onAlert(
        settings: CameraSettings,
        alert: CameraAlertState,
        nowMs: Long,
    ): CameraSoundCue {
        if (!settings.enabled) {
            reset()
            return CameraSoundCue.NONE
        }
        if (!alert.isInZone) {
            lastAlert = CameraAlertState.INACTIVE
            lastOverspeedCueAtMs = null
            return CameraSoundCue.NONE
        }
        if (HazardCatalog.isHazard(alert)) {
            val sameHazard = lastAlert.isInZone &&
                HazardCatalog.isHazard(lastAlert) &&
                lastAlert.cameraId == alert.cameraId &&
                lastAlert.isReverseRay == alert.isReverseRay
            lastAlert = alert
            lastOverspeedCueAtMs = null
            if (sameHazard) return CameraSoundCue.NONE
            return if (settings.hazardSoundEnabled) CameraSoundCue.HAZARD else CameraSoundCue.NONE
        }

        val limit = alert.speedLimitKmh?.takeIf { it > 0 }
        if (limit == null) {
            lastAlert = CameraAlertState.INACTIVE
            lastOverspeedCueAtMs = null
            return CameraSoundCue.NONE
        }
        if (!settings.cameraSoundEnabled) {
            lastAlert = CameraAlertState.INACTIVE
            lastOverspeedCueAtMs = null
            return CameraSoundCue.NONE
        }

        val previous = lastAlert
        val sameCamera = previous.isInZone &&
            !HazardCatalog.isHazard(previous) &&
            previous.cameraId == alert.cameraId &&
            previous.isReverseRay == alert.isReverseRay
        val cue = when (alert.level) {
            CameraAlertLevel.IN_ZONE -> {
                lastOverspeedCueAtMs = null
                if (sameCamera) {
                    CameraSoundCue.NONE
                } else if (settings.warnWithoutOverspeed) {
                    CameraSoundCue.CAMERA_IN_ZONE
                } else {
                    CameraSoundCue.NONE
                }
            }

            CameraAlertLevel.OVERSPEED -> {
                val previousWasOverspeed = sameCamera && previous.level == CameraAlertLevel.OVERSPEED
                if (previousWasOverspeed) {
                    val lastCue = lastOverspeedCueAtMs
                    if (lastCue != null && nowMs - lastCue >= repeatIntervalMs) {
                        lastOverspeedCueAtMs = nowMs
                        CameraSoundCue.OVERSPEED_REPEAT
                    } else {
                        CameraSoundCue.NONE
                    }
                } else {
                    lastOverspeedCueAtMs = nowMs
                    CameraSoundCue.OVERSPEED_ALERT
                }
            }

            CameraAlertLevel.NONE -> CameraSoundCue.NONE
        }
        lastAlert = alert
        return cue
    }

    companion object {
        const val DEFAULT_OVERSPEED_REPEAT_INTERVAL_MS = 3_000L
    }
}
