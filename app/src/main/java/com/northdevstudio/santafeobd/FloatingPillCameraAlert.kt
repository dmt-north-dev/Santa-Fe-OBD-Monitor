package com.northdevstudio.santafeobd

import com.northdevstudio.santafeobd.camera.CameraAlertLevel
import com.northdevstudio.santafeobd.camera.CameraAlertState
import com.northdevstudio.santafeobd.camera.CameraDirType
import com.northdevstudio.santafeobd.camera.HazardCatalog

/**
 * Compact camera-zone state mirrored into the floating pill overlay.
 * Driven natively by CameraRuntime so the pill keeps working while the WebView is backgrounded.
 */
data class FloatingPillCameraAlert(
    val active: Boolean = false,
    val overspeed: Boolean = false,
    val speedLimitKmh: Int? = null,
    val currentSpeedKmh: Int? = null,
    val excessKmh: Int = 0,
    val distanceM: Int? = null,
    val zoneDistanceM: Int? = null,
    val isPassed: Boolean = false,
    val hazardType: Int = 0,
    val hazardLabel: String = "",
) {
    val isHazard: Boolean
        get() = HazardCatalog.isHazard(hazardType)

    companion object {
        val INACTIVE = FloatingPillCameraAlert()

        fun fromAlert(
            cameraEnabled: Boolean,
            pillOverspeedEnabled: Boolean,
            alert: CameraAlertState,
        ): FloatingPillCameraAlert {
            if (!cameraEnabled) return INACTIVE
            if (!alert.isInZone) return INACTIVE
            val showAfterPass = alert.isPassed && isRearFacing(alert.dirType)
            val type = alert.cameraType ?: HazardCatalog.REGULAR_CAMERA_TYPE
            val hazardLabel = HazardCatalog.labelFor(type)
            if (hazardLabel != null) {
                if (HazardCatalog.isStopLine(type) && alert.isPassed) return INACTIVE
                if (alert.isPassed && !showAfterPass) return INACTIVE
                val limit = alert.speedLimitKmh?.takeIf { it > 0 }
                val overspeed = limit != null && alert.level == CameraAlertLevel.OVERSPEED
                return FloatingPillCameraAlert(
                    active = true,
                    overspeed = overspeed,
                    speedLimitKmh = limit,
                    currentSpeedKmh = alert.currentSpeedKmh,
                    excessKmh = if (limit != null) alert.excessKmh.coerceAtLeast(0) else 0,
                    distanceM = alert.distanceM,
                    zoneDistanceM = alert.zoneDistanceM,
                    isPassed = showAfterPass,
                    hazardType = type,
                    hazardLabel = hazardLabel,
                )
            }
            if (!pillOverspeedEnabled) return INACTIVE
            val limit = alert.speedLimitKmh?.takeIf { it > 0 } ?: return INACTIVE
            if (alert.isPassed && !showAfterPass) return INACTIVE
            return FloatingPillCameraAlert(
                active = true,
                overspeed = alert.level == CameraAlertLevel.OVERSPEED,
                speedLimitKmh = limit,
                currentSpeedKmh = alert.currentSpeedKmh,
                excessKmh = alert.excessKmh.coerceAtLeast(0),
                distanceM = alert.distanceM,
                zoneDistanceM = alert.zoneDistanceM,
                isPassed = showAfterPass,
            )
        }

        private fun isRearFacing(dirType: CameraDirType?): Boolean =
            dirType == CameraDirType.REAR || dirType == CameraDirType.FRONT_AND_REAR

        /** Enlarged pill caption, e.g. "до камеры 210 м" or "от камеры 40 м" after passing. */
        fun formatDistanceLabel(distanceM: Int?, isPassed: Boolean): String {
            if (distanceM == null) return ""
            val meters = roundedMeters(distanceM)
            val prefix = if (isPassed) "от камеры" else "до камеры"
            return "$prefix $meters м"
        }

        /** Enlarged hazard caption, e.g. "через 120 м" before and "позади 60 м" after passing. */
        fun formatHazardDistanceLabel(distanceM: Int?, isPassed: Boolean = false): String {
            if (distanceM == null) return ""
            val prefix = if (isPassed) "позади" else "через"
            return "$prefix ${roundedMeters(distanceM)} м"
        }

        /** Compact pill hazard distance, e.g. "120 м". */
        fun formatShortDistanceLabel(distanceM: Int?): String {
            if (distanceM == null) return ""
            return "${roundedMeters(distanceM)} м"
        }

        private fun roundedMeters(distanceM: Int): Int {
            val rounded = ((distanceM.coerceAtLeast(0) + 5) / 10) * 10
            return maxOf(rounded, 10)
        }
    }
}
