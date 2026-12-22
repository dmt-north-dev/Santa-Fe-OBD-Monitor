package com.northdevstudio.santafeobd.camera

import java.io.IOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import kotlinx.coroutines.delay

internal object CameraFeedRetry {
    const val MAX_CONNECT_ATTEMPTS = 2
    const val CONNECT_RETRY_DELAY_MS = 1_000L

    fun isTransientConnectFailure(error: Throwable): Boolean =
        error is ConnectException ||
            error is UnknownHostException ||
            error is NoRouteToHostException ||
            error is SocketTimeoutException

    suspend fun <T> runConnect(
        maxAttempts: Int = MAX_CONNECT_ATTEMPTS,
        delayMs: Long = CONNECT_RETRY_DELAY_MS,
        block: suspend () -> T,
    ): T {
        var attempt = 1
        while (true) {
            try {
                return block()
            } catch (e: IOException) {
                if (attempt >= maxAttempts || !isTransientConnectFailure(e)) throw e
                attempt++
                if (delayMs > 0L) delay(delayMs)
            }
        }
    }
}
