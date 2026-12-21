package com.northdevstudio.santafeobd

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BackgroundSpeedPollingTest {

    @Test
    fun `polls only while UI is hidden camera enabled adapter attached and engine running`() {
        assertTrue(
            BackgroundSpeedPolling.shouldPoll(
                uiVisible = false,
                cameraEnabled = true,
                adapterAttached = true,
                engineActive = true,
                jsSpeedFresh = false,
            ),
        )
        assertFalse(
            BackgroundSpeedPolling.shouldPoll(
                uiVisible = true,
                cameraEnabled = true,
                adapterAttached = true,
                engineActive = true,
                jsSpeedFresh = false,
            ),
        )
        assertFalse(
            BackgroundSpeedPolling.shouldPoll(
                uiVisible = false,
                cameraEnabled = false,
                adapterAttached = true,
                engineActive = true,
                jsSpeedFresh = false,
            ),
        )
        assertFalse(
            BackgroundSpeedPolling.shouldPoll(
                uiVisible = false,
                cameraEnabled = true,
                adapterAttached = false,
                engineActive = true,
                jsSpeedFresh = false,
            ),
        )
        assertFalse(
            BackgroundSpeedPolling.shouldPoll(
                uiVisible = false,
                cameraEnabled = true,
                adapterAttached = true,
                engineActive = false,
                jsSpeedFresh = false,
            ),
        )
        assertFalse(
            BackgroundSpeedPolling.shouldPoll(
                uiVisible = false,
                cameraEnabled = true,
                adapterAttached = true,
                engineActive = true,
                jsSpeedFresh = true,
            ),
        )
    }

    @Test
    fun `JS speed sample is fresh only inside the freshness window`() {
        assertTrue(BackgroundSpeedPolling.isJsSpeedFresh(lastSampleMs = 10_000L, nowMs = 10_000L))
        assertTrue(BackgroundSpeedPolling.isJsSpeedFresh(lastSampleMs = 10_000L, nowMs = 11_999L))
        assertFalse(BackgroundSpeedPolling.isJsSpeedFresh(lastSampleMs = 10_000L, nowMs = 12_000L))
        assertFalse(BackgroundSpeedPolling.isJsSpeedFresh(lastSampleMs = 0L, nowMs = 1_000L))
        assertFalse(BackgroundSpeedPolling.isJsSpeedFresh(lastSampleMs = null, nowMs = 1_000L))
        assertFalse(BackgroundSpeedPolling.isJsSpeedFresh(lastSampleMs = 10_000L, nowMs = 9_000L))
    }

    @Test
    fun `next delay aligns to poll cadence with a minimum gap`() {
        assertEquals(500L, BackgroundSpeedPolling.nextDelayMs(cycleStartMs = 1_000L, nowMs = 1_500L))
        assertEquals(100L, BackgroundSpeedPolling.nextDelayMs(cycleStartMs = 1_000L, nowMs = 2_400L))
        assertEquals(1_000L, BackgroundSpeedPolling.nextDelayMs(cycleStartMs = 1_000L, nowMs = 1_000L))
    }
}
