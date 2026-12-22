package com.northdevstudio.santafeobd.camera

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import com.northdevstudio.santafeobd.BuildConfig
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * Triggers TTL-gated camera database updates whenever default network connectivity becomes available.
 * Relies on [CameraDbUpdater] single-flight and 24h TTL so repeated network callbacks are cheap no-ops.
 */
class CameraNetworkRetryMonitor(
    context: Context,
    private val scope: CoroutineScope,
    private val updater: CameraDbUpdater,
    private val feedUrlProvider: () -> String = {
        BuildConfig.DEFAULT_CAMERA_FEED_URL.ifBlank { CameraDbUpdater.DEFAULT_RADARBASE_FEED_URL }
    },
    private val onResult: suspend (CameraUpdateResult) -> Unit = {},
) {
    private val connectivityManager =
        context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    private val registered = AtomicBoolean(false)

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            scope.launch {
                val result = updater.updateIfNeeded(feedUrl = feedUrlProvider(), force = false)
                onResult(result)
            }
        }
    }

    fun start(): Boolean {
        val cm = connectivityManager ?: return false
        if (!registered.compareAndSet(false, true)) return true
        return try {
            cm.registerDefaultNetworkCallback(networkCallback)
            true
        } catch (_: SecurityException) {
            registered.set(false)
            false
        } catch (_: RuntimeException) {
            registered.set(false)
            false
        }
    }

    fun stop() {
        if (!registered.compareAndSet(true, false)) return
        val cm = connectivityManager ?: return
        runCatching { cm.unregisterNetworkCallback(networkCallback) }
    }
}
