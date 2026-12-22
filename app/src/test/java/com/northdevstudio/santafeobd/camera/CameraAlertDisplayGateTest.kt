package com.northdevstudio.santafeobd.camera

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CameraAlertDisplayGateTest {
    private val keyA = "101:false"
    private val keyB = "202:false"

    @Test
    fun `active alert stays visible until standstill delay elapses`() {
        val gate = CameraAlertDisplayGate()
        assertTrue(gate.onTick(keyA, speedKmh = 0, nowMs = 0L))
        assertTrue(gate.onTick(keyA, speedKmh = 0, nowMs = 3_999L))
        assertFalse(gate.onTick(keyA, speedKmh = 0, nowMs = 4_000L))
    }

    @Test
    fun `standstill hidden alert returns only after sustained movement`() {
        val gate = CameraAlertDisplayGate()
        assertTrue(gate.onTick(keyA, speedKmh = 0, nowMs = 0L))
        assertFalse(gate.onTick(keyA, speedKmh = 2, nowMs = 5_000L))

        // Short acceleration blip does not bring the banner back
        assertFalse(gate.onTick(keyA, speedKmh = 12, nowMs = 6_000L))
        assertFalse(gate.onTick(keyA, speedKmh = 12, nowMs = 7_500L))
        assertFalse(gate.onTick(keyA, speedKmh = 0, nowMs = 8_000L))
        assertFalse(gate.onTick(keyA, speedKmh = 12, nowMs = 9_000L))

        // Sustained movement for 2 s restores the alert
        assertFalse(gate.onTick(keyA, speedKmh = 12, nowMs = 10_500L))
        assertTrue(gate.onTick(keyA, speedKmh = 12, nowMs = 11_000L))
    }

    @Test
    fun `slow creep keeps hidden alert hidden and visible alert visible`() {
        val gate = CameraAlertDisplayGate()
        assertTrue(gate.onTick(keyA, speedKmh = 0, nowMs = 0L))
        assertTrue(gate.onTick(keyA, speedKmh = 5, nowMs = 1_000L))
        assertTrue(gate.onTick(keyA, speedKmh = 9, nowMs = 10_000L))

        assertTrue(gate.onTick(keyA, speedKmh = 0, nowMs = 11_000L))
        assertFalse(gate.onTick(keyA, speedKmh = 0, nowMs = 15_000L))
        assertFalse(gate.onTick(keyA, speedKmh = 5, nowMs = 20_000L))
        assertFalse(gate.onTick(keyA, speedKmh = 9, nowMs = 30_000L))
    }

    @Test
    fun `missing speed sample does not advance or undo standstill hiding`() {
        val gate = CameraAlertDisplayGate()
        assertTrue(gate.onTick(keyA, speedKmh = 0, nowMs = 0L))
        assertTrue(gate.onTick(keyA, speedKmh = null, nowMs = 10_000L))
        assertFalse(gate.onTick(keyA, speedKmh = 0, nowMs = 11_000L))
        assertFalse(gate.onTick(keyA, speedKmh = null, nowMs = 20_000L))
    }

    @Test
    fun `manual dismiss at a stop hides alert until movement is confirmed`() {
        val gate = CameraAlertDisplayGate()
        assertTrue(gate.onTick(keyA, speedKmh = 0, nowMs = 0L))
        gate.dismiss(keyA)
        assertFalse(gate.onTick(keyA, speedKmh = 0, nowMs = 500L))

        // GPS blip that drops the alert for one tick must not un-dismiss it while parked
        assertFalse(gate.onTick(null, speedKmh = 0, nowMs = 1_000L))
        assertFalse(gate.onTick(keyA, speedKmh = 0, nowMs = 1_500L))

        // Moving for less than 2 s keeps it dismissed
        assertFalse(gate.onTick(keyA, speedKmh = 12, nowMs = 2_000L))
        assertFalse(gate.onTick(keyA, speedKmh = 12, nowMs = 3_500L))

        // Confirmed movement returns the warning while the hazard is still ahead
        assertTrue(gate.onTick(keyA, speedKmh = 12, nowMs = 4_000L))
    }

    @Test
    fun `manual dismiss while driving stays until alert changes or leaves zone`() {
        val gate = CameraAlertDisplayGate()
        assertTrue(gate.onTick(keyA, speedKmh = 40, nowMs = 0L))
        gate.dismiss(keyA)
        assertFalse(gate.onTick(keyA, speedKmh = 40, nowMs = 3_000L))

        // Moving does not bring a driving-dismissed alert back
        assertFalse(gate.onTick(keyA, speedKmh = 50, nowMs = 10_000L))

        // Another hazard raises a fresh alert
        assertTrue(gate.onTick(keyB, speedKmh = 50, nowMs = 11_000L))

        // Leaving the zone clears dismissal for the next approach to keyB
        assertFalse(gate.onTick(null, speedKmh = 50, nowMs = 12_000L))
        assertTrue(gate.onTick(keyB, speedKmh = 50, nowMs = 13_000L))
    }

    @Test
    fun `alert change while stationary still respects standstill hiding`() {
        val gate = CameraAlertDisplayGate()
        assertTrue(gate.onTick(keyA, speedKmh = 0, nowMs = 0L))
        assertFalse(gate.onTick(keyA, speedKmh = 0, nowMs = 5_000L))
        assertFalse(gate.onTick(keyB, speedKmh = 0, nowMs = 6_000L))
    }

    @Test
    fun `manual dismiss while stopped does not suppress a different hazard`() {
        val gate = CameraAlertDisplayGate()
        assertTrue(gate.onTick(keyA, speedKmh = 0, nowMs = 0L))
        gate.dismiss(keyA)
        assertTrue(gate.onTick(keyB, speedKmh = 0, nowMs = 500L))
    }

    @Test
    fun `alertKey identifies active alerts only`() {
        val active = CameraAlertState(
            level = CameraAlertLevel.IN_ZONE,
            cameraId = 42,
            isReverseRay = true,
        )
        assertEquals("42:true", CameraAlertDisplayGate.alertKey(active))
        assertNull(CameraAlertDisplayGate.alertKey(CameraAlertState.INACTIVE))
        assertNull(
            CameraAlertDisplayGate.alertKey(
                active.copy(cameraId = null),
            ),
        )
    }
}
