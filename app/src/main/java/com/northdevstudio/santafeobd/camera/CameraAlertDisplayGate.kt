package com.northdevstudio.santafeobd.camera

/**
 * Pure display gate for camera/hazard alerts.
 *
 * Automatic mode hides an active alert after the vehicle has been standing still
 * ([DEFAULT_STATIONARY_SPEED_KMH] or slower for [DEFAULT_STATIONARY_HIDE_DELAY_MS]) and restores
 * it once movement is confirmed ([DEFAULT_MOVING_SPEED_KMH] or faster for [DEFAULT_MOVING_CONFIRM_MS]).
 * Manual [dismiss] hides the current alert until movement is confirmed (when dismissed at a stop)
 * or until the alert changes / leaves the zone.
 *
 * Only presentation is gated: zone matching and sound policy are untouched.
 */
class CameraAlertDisplayGate(
    private val stationarySpeedKmh: Int = DEFAULT_STATIONARY_SPEED_KMH,
    private val movingSpeedKmh: Int = DEFAULT_MOVING_SPEED_KMH,
    private val stationaryHideDelayMs: Long = DEFAULT_STATIONARY_HIDE_DELAY_MS,
    private val movingConfirmMs: Long = DEFAULT_MOVING_CONFIRM_MS,
) {
    private var stationarySinceMs: Long? = null
    private var movingSinceMs: Long? = null
    private var hiddenByStandstill = false
    private var lastObservedStationary = false
    private var dismissedAlertKey: String? = null
    private var dismissedWhileStationary = false

    fun reset() {
        stationarySinceMs = null
        movingSinceMs = null
        hiddenByStandstill = false
        lastObservedStationary = false
        dismissedAlertKey = null
        dismissedWhileStationary = false
    }

    fun dismiss(alertKey: String?) {
        if (alertKey == null) return
        dismissedAlertKey = alertKey
        dismissedWhileStationary = lastObservedStationary || hiddenByStandstill
    }

    fun onTick(alertKey: String?, speedKmh: Int?, nowMs: Long): Boolean {
        updateMotionState(speedKmh, nowMs)
        val key = alertKey ?: run {
            if (!dismissedWhileStationary) {
                dismissedAlertKey = null
            }
            return false
        }
        if (dismissedAlertKey != null && dismissedAlertKey != key) {
            dismissedAlertKey = null
            dismissedWhileStationary = false
        }
        return !hiddenByStandstill && dismissedAlertKey != key
    }

    private fun updateMotionState(speedKmh: Int?, nowMs: Long) {
        if (speedKmh == null) return
        when {
            speedKmh <= stationarySpeedKmh -> {
                lastObservedStationary = true
                movingSinceMs = null
                val since = stationarySinceMs ?: nowMs.also { stationarySinceMs = it }
                if (!hiddenByStandstill && nowMs - since >= stationaryHideDelayMs) {
                    hiddenByStandstill = true
                }
            }

            speedKmh >= movingSpeedKmh -> {
                stationarySinceMs = null
                lastObservedStationary = false
                val needsMotionConfirm = hiddenByStandstill ||
                    (dismissedAlertKey != null && dismissedWhileStationary)
                if (!needsMotionConfirm) {
                    movingSinceMs = null
                    return
                }
                val since = movingSinceMs ?: nowMs.also { movingSinceMs = it }
                if (nowMs - since >= movingConfirmMs) {
                    hiddenByStandstill = false
                    if (dismissedWhileStationary) {
                        dismissedAlertKey = null
                        dismissedWhileStationary = false
                    }
                    movingSinceMs = null
                }
            }

            else -> {
                lastObservedStationary = false
                stationarySinceMs = null
                movingSinceMs = null
            }
        }
    }

    companion object {
        const val DEFAULT_STATIONARY_SPEED_KMH = 3
        const val DEFAULT_MOVING_SPEED_KMH = 10
        const val DEFAULT_STATIONARY_HIDE_DELAY_MS = 4_000L
        const val DEFAULT_MOVING_CONFIRM_MS = 2_000L

        fun alertKey(alert: CameraAlertState): String? {
            if (!alert.isInZone) return null
            val id = alert.cameraId ?: return null
            return "$id:${alert.isReverseRay}"
        }
    }
}
