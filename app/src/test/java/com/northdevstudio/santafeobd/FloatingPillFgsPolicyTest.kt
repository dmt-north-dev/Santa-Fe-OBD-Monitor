package com.northdevstudio.santafeobd

import android.content.pm.ServiceInfo
import android.os.Build
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FloatingPillFgsPolicyTest {

    @Test
    fun `api 34 includes location mask only when both permission and camera tracking are active`() {
        val specialOnly = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        val combined = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE or
            ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION

        assertEquals(
            specialOnly,
            FloatingPillFgsPolicy.resolveForegroundServiceType(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                hasLocationPermission = false,
                cameraLocationActive = true,
            ),
        )
        assertEquals(
            specialOnly,
            FloatingPillFgsPolicy.resolveForegroundServiceType(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                hasLocationPermission = true,
                cameraLocationActive = false,
            ),
        )
        assertEquals(
            combined,
            FloatingPillFgsPolicy.resolveForegroundServiceType(
                sdkInt = Build.VERSION_CODES.UPSIDE_DOWN_CAKE,
                hasLocationPermission = true,
                cameraLocationActive = true,
            ),
        )
    }

    @Test
    fun `api 29 to 33 uses location type only when permitted and active, otherwise zero`() {
        assertEquals(
            ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
            FloatingPillFgsPolicy.resolveForegroundServiceType(
                sdkInt = Build.VERSION_CODES.Q,
                hasLocationPermission = true,
                cameraLocationActive = true,
            ),
        )
        assertEquals(
            0,
            FloatingPillFgsPolicy.resolveForegroundServiceType(
                sdkInt = Build.VERSION_CODES.Q,
                hasLocationPermission = false,
                cameraLocationActive = true,
            ),
        )
        assertEquals(
            0,
            FloatingPillFgsPolicy.resolveForegroundServiceType(
                sdkInt = Build.VERSION_CODES.TIRAMISU,
                hasLocationPermission = true,
                cameraLocationActive = false,
            ),
        )
    }

    @Test
    fun `api below 29 always returns zero`() {
        assertEquals(
            0,
            FloatingPillFgsPolicy.resolveForegroundServiceType(
                sdkInt = Build.VERSION_CODES.P,
                hasLocationPermission = true,
                cameraLocationActive = true,
            ),
        )
    }

    @Test
    fun `keepAlive allows location-only FGS without overlay permission`() {
        assertTrue(
            FloatingPillFgsPolicy.shouldKeepServiceAlive(
                hasOverlayPermission = false,
                pillEnabled = false,
                alertEscalationEnabled = false,
                infoBannerNotBlank = false,
                hasLocationPermission = true,
                cameraLocationActive = true,
            ),
        )
        assertFalse(
            FloatingPillFgsPolicy.shouldKeepServiceAlive(
                hasOverlayPermission = false,
                pillEnabled = true,
                alertEscalationEnabled = true,
                infoBannerNotBlank = true,
                hasLocationPermission = false,
                cameraLocationActive = true,
            ),
        )
        assertTrue(
            FloatingPillFgsPolicy.shouldKeepServiceAlive(
                hasOverlayPermission = true,
                pillEnabled = true,
                alertEscalationEnabled = false,
                infoBannerNotBlank = false,
                hasLocationPermission = false,
                cameraLocationActive = false,
            ),
        )
    }

    @Test
    fun `keepAlive keeps overlay service for active camera alert with overlay permission`() {
        assertTrue(
            FloatingPillFgsPolicy.shouldKeepServiceAlive(
                hasOverlayPermission = true,
                pillEnabled = false,
                alertEscalationEnabled = false,
                infoBannerNotBlank = false,
                hasLocationPermission = true,
                cameraLocationActive = true,
                cameraAlertActive = true,
            ),
        )
        assertFalse(
            FloatingPillFgsPolicy.shouldKeepServiceAlive(
                hasOverlayPermission = false,
                pillEnabled = false,
                alertEscalationEnabled = false,
                infoBannerNotBlank = false,
                hasLocationPermission = false,
                cameraLocationActive = false,
                cameraAlertActive = true,
            ),
        )
    }

    @Test
    fun `web updates skip startForegroundService when service is already running`() {
        assertFalse(
            FloatingPillFgsPolicy.shouldStartServiceOnWebUpdate(
                serviceRunning = true,
                keepAlive = true,
                overlayNeeded = true,
                isAppInForeground = true,
            ),
        )
        assertTrue(
            FloatingPillFgsPolicy.shouldStartServiceOnWebUpdate(
                serviceRunning = false,
                keepAlive = true,
                overlayNeeded = true,
                isAppInForeground = false,
            ),
        )
        assertTrue(
            FloatingPillFgsPolicy.shouldStartServiceOnWebUpdate(
                serviceRunning = false,
                keepAlive = true,
                overlayNeeded = false,
                isAppInForeground = true,
            ),
        )
        assertFalse(
            FloatingPillFgsPolicy.shouldStartServiceOnWebUpdate(
                serviceRunning = false,
                keepAlive = true,
                overlayNeeded = false,
                isAppInForeground = false,
            ),
        )
        assertFalse(
            FloatingPillFgsPolicy.shouldStartServiceOnWebUpdate(
                serviceRunning = false,
                keepAlive = false,
                overlayNeeded = true,
                isAppInForeground = true,
            ),
        )
    }
}
