package com.northdevstudio.santafeobd

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BackgroundJsTickTest {

    @Test
    fun `ticks only while UI is hidden and page is loaded in an available view`() {
        assertTrue(
            BackgroundJsTick.shouldTick(uiVisible = false, pageLoaded = true, viewAvailable = true),
        )
        assertFalse(
            BackgroundJsTick.shouldTick(uiVisible = true, pageLoaded = true, viewAvailable = true),
        )
        assertFalse(
            BackgroundJsTick.shouldTick(uiVisible = false, pageLoaded = false, viewAvailable = true),
        )
        assertFalse(
            BackgroundJsTick.shouldTick(uiVisible = false, pageLoaded = true, viewAvailable = false),
        )
    }

    @Test
    fun `tick script targets the JS background tick bridge guarded for absence`() {
        assertTrue(BackgroundJsTick.TICK_SCRIPT.contains("window.__SANTA_FE_BG_TICK__"))
        assertTrue(BackgroundJsTick.TICK_SCRIPT.contains("&&"))
    }

    @Test
    fun `tick interval stays sub-second so the hidden cycle keeps a live cadence`() {
        assertTrue(BackgroundJsTick.TICK_INTERVAL_MS in 100L..1_000L)
    }
}
