package com.northdevstudio.santafeobd.camera

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.GnssStatus
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat

/**
 * Android [LocationManager]-backed [LocationSource] for Teyes CC3 and Android phones (API 26–34).
 * Listens to `gps` as primary GNSS provider (1 Hz) with `network` as low-rate fallback,
 * plus [GnssStatus.Callback] for informational satellite counts in the TopBar GPS popover.
 */
class AndroidLocationSource(
    context: Context,
) : LocationSource {

    private val appContext = context.applicationContext
    private val locationManager =
        appContext.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
    private val mainHandler = Handler(Looper.getMainLooper())

    private var activeListener: LocationListener? = null
    private var activeGnssCallback: GnssStatus.Callback? = null

    override fun hasFineLocationPermission(): Boolean =
        ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.ACCESS_FINE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED

    override fun hasCoarseLocationPermission(): Boolean =
        ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.ACCESS_COARSE_LOCATION,
        ) == PackageManager.PERMISSION_GRANTED

    override fun isAnyLocationProviderEnabled(): Boolean {
        val lm = locationManager ?: return false
        val gpsEnabled = runCatching { lm.isProviderEnabled(LocationManager.GPS_PROVIDER) }
            .getOrDefault(false)
        if (gpsEnabled) return true
        return runCatching { lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) }
            .getOrDefault(false)
    }

    @SuppressLint("MissingPermission")
    override fun startUpdates(
        onSample: (RawLocationSample) -> Unit,
        onProviderStateChanged: () -> Unit,
        onSatelliteStats: (GnssSatelliteStats?) -> Unit,
    ): Boolean {
        val lm = locationManager ?: return false
        if (!hasFineLocationPermission() && !hasCoarseLocationPermission()) return false

        stopUpdates()

        val listener = object : LocationListener {
            override fun onLocationChanged(location: Location) {
                onSample(location.toRawSample())
            }

            override fun onProviderEnabled(provider: String) {
                onProviderStateChanged()
            }

            override fun onProviderDisabled(provider: String) {
                onProviderStateChanged()
            }

            @Deprecated("Deprecated in Java")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {
                // Kept for Android 8-9 (API 26-28) compatibility to prevent AbstractMethodError.
            }
        }

        val allProviders = runCatching { lm.allProviders }.getOrDefault(emptyList())
        var registeredAny = false

        if (hasFineLocationPermission() && LocationManager.GPS_PROVIDER in allProviders) {
            val ok = runCatching {
                lm.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    GPS_MIN_TIME_MS,
                    GPS_MIN_DISTANCE_M,
                    listener,
                    Looper.getMainLooper(),
                )
                true
            }.getOrDefault(false)
            if (ok) registeredAny = true
        }

        if (LocationManager.NETWORK_PROVIDER in allProviders) {
            val ok = runCatching {
                lm.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    NETWORK_MIN_TIME_MS,
                    NETWORK_MIN_DISTANCE_M,
                    listener,
                    Looper.getMainLooper(),
                )
                true
            }.getOrDefault(false)
            if (ok) registeredAny = true
        }

        if (!registeredAny) {
            return false
        }
        activeListener = listener

        if (hasFineLocationPermission()) {
            val gnssCallback = object : GnssStatus.Callback() {
                override fun onSatelliteStatusChanged(status: GnssStatus) {
                    val count = status.satelliteCount
                    var used = 0
                    for (i in 0 until count) {
                        if (status.usedInFix(i)) used++
                    }
                    onSatelliteStats(GnssSatelliteStats(used = used, inView = count))
                }

                override fun onStopped() {
                    onSatelliteStats(null)
                }
            }
            val gnssRegistered = runCatching {
                lm.registerGnssStatusCallback(gnssCallback, mainHandler)
            }.getOrDefault(false)
            if (gnssRegistered) {
                activeGnssCallback = gnssCallback
            }
        }

        return true
    }

    override fun stopUpdates() {
        val lm = locationManager
        val listener = activeListener
        activeListener = null
        if (lm != null && listener != null) {
            runCatching { lm.removeUpdates(listener) }
        }
        val gnss = activeGnssCallback
        activeGnssCallback = null
        if (lm != null && gnss != null) {
            runCatching { lm.unregisterGnssStatusCallback(gnss) }
        }
    }

    companion object {
        private const val GPS_MIN_TIME_MS = 1_000L
        private const val GPS_MIN_DISTANCE_M = 0f
        private const val NETWORK_MIN_TIME_MS = 5_000L
        private const val NETWORK_MIN_DISTANCE_M = 10f

        internal fun Location.toRawSample(): RawLocationSample = RawLocationSample(
            lat = latitude,
            lng = longitude,
            hasBearing = hasBearing(),
            bearingDeg = bearing,
            hasAccuracy = hasAccuracy(),
            accuracyM = accuracy,
            elapsedRealtimeNanos = elapsedRealtimeNanos,
            provider = provider.orEmpty(),
            hasSpeed = hasSpeed(),
            speedMps = speed,
        )
    }
}
