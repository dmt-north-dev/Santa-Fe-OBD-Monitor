package com.northdevstudio.santafeobd

import android.content.pm.ServiceInfo
import android.os.Build

/**
 * Pure-JVM decision policy for [FloatingPillService] foreground service type masks and lifecycle.
 * Keeps `location` FGS strictly gated on runtime permission + active camera tracking, while
 * `EngineHoursService` remains pure `specialUse` so `BootReceiver` never triggers location-FGS.
 */
object FloatingPillFgsPolicy {

    fun resolveForegroundServiceType(
        sdkInt: Int,
        hasLocationPermission: Boolean,
        cameraLocationActive: Boolean,
    ): Int {
        val includeLocation = hasLocationPermission && cameraLocationActive
        return when {
            sdkInt >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> {
                if (includeLocation) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE or
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
                } else {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                }
            }

            sdkInt >= Build.VERSION_CODES.Q -> {
                if (includeLocation) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
            }

            else -> 0
        }
    }

    fun shouldKeepServiceAlive(
        hasOverlayPermission: Boolean,
        pillEnabled: Boolean,
        alertEscalationEnabled: Boolean,
        infoBannerNotBlank: Boolean,
        hasLocationPermission: Boolean,
        cameraLocationActive: Boolean,
        cameraAlertActive: Boolean = false,
    ): Boolean {
        val overlayNeedsService = hasOverlayPermission &&
            (pillEnabled || alertEscalationEnabled || infoBannerNotBlank || cameraAlertActive)
        val locationNeedsService = hasLocationPermission && cameraLocationActive
        return overlayNeedsService || locationNeedsService
    }

    /**
     * Avoids calling `startForegroundService` on every live telemetry tick when the service is
     * already running and listening to [FloatingPillState] updates on the main thread.
     */
    fun shouldStartServiceOnWebUpdate(
        serviceRunning: Boolean,
        keepAlive: Boolean,
        overlayNeeded: Boolean,
        isAppInForeground: Boolean,
    ): Boolean = !serviceRunning && keepAlive && (overlayNeeded || isAppInForeground)
}
