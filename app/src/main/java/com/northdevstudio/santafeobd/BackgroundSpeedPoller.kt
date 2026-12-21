package com.northdevstudio.santafeobd

import android.os.SystemClock
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Pure rules for the hidden-UI speed poller. Runs only while the WebView is hidden,
 * camera zones are enabled, the USB adapter is attached, the engine is running and
 * the web layer has stopped delivering fresh 010D samples (throttled WebView timers).
 */
object BackgroundSpeedPolling {
    const val ENGINE_HEADER = "7E0"
    const val SPEED_PID = "010D"
    const val POLL_INTERVAL_MS = 1_000L
    const val MIN_GAP_MS = 100L
    const val HEADER_TIMEOUT_MS = 1_000L
    const val SPEED_TIMEOUT_MS = 1_200L
    const val JS_SPEED_FRESH_MS = 2_000L

    fun shouldPoll(
        uiVisible: Boolean,
        cameraEnabled: Boolean,
        adapterAttached: Boolean,
        engineActive: Boolean,
        jsSpeedFresh: Boolean,
    ): Boolean = !uiVisible && cameraEnabled && adapterAttached && engineActive && !jsSpeedFresh

    fun isJsSpeedFresh(lastSampleMs: Long?, nowMs: Long): Boolean {
        if (lastSampleMs == null || lastSampleMs <= 0L) return false
        val ageMs = nowMs - lastSampleMs
        return ageMs >= 0L && ageMs < JS_SPEED_FRESH_MS
    }

    fun nextDelayMs(cycleStartMs: Long, nowMs: Long): Long {
        val elapsedMs = (nowMs - cycleStartMs).coerceAtLeast(0L)
        return (POLL_INTERVAL_MS - elapsedMs).coerceIn(MIN_GAP_MS, POLL_INTERVAL_MS)
    }
}

/**
 * Polls PID 010D natively while the UI is hidden so camera alerts on the floating
 * pill keep a fresh speed even when Android throttles WebView timers in the background.
 */
class BackgroundSpeedPoller(
    private val shouldPoll: () -> Boolean,
    private val pollSpeed: suspend () -> Unit,
    private val clockMs: () -> Long = { SystemClock.elapsedRealtime() },
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null

    fun start() {
        if (job?.isActive == true) return
        job = scope.launch {
            while (isActive) {
                val cycleStartMs = clockMs()
                if (shouldPoll()) {
                    try {
                        pollSpeed()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Throwable) {
                        // Adapter may be mid-reconnect; the next cycle retries.
                    }
                }
                delay(BackgroundSpeedPolling.nextDelayMs(cycleStartMs, clockMs()))
            }
        }
    }

    fun stop() {
        job?.cancel()
        job = null
        scope.cancel()
    }
}
