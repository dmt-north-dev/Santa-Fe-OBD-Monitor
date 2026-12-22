package com.northdevstudio.santafeobd

/**
 * Pure rules for the native background tick pump. When the WebView is hidden,
 * Android throttles its JS timers; the host instead periodically invokes a
 * lightweight global function that wakes the pending polling-cycle wait.
 */
object BackgroundJsTick {
    const val TICK_INTERVAL_MS = 300L
    const val TICK_SCRIPT = "window.__SANTA_FE_BG_TICK__ && window.__SANTA_FE_BG_TICK__()"

    fun shouldTick(uiVisible: Boolean, pageLoaded: Boolean, viewAvailable: Boolean): Boolean =
        !uiVisible && pageLoaded && viewAvailable
}
