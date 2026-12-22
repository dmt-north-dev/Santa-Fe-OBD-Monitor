package com.northdevstudio.santafeobd.camera

import kotlin.math.cos
import kotlin.math.sin

/**
 * Loads Turbulence roughness clusters for the tiles around the current position on demand.
 * Cached tiles are reused offline and refreshed after [tileTtlMs]; the tile ahead along the
 * current course is prefetched so warnings are ready before the car crosses the tile border.
 */
class TurbulenceBumpManager(
    private val store: TurbulenceBumpTileStore,
    private val fetchClusters: (TurbulenceBbox) -> List<TurbulenceCluster>,
    private val onError: (Throwable) -> Unit = {},
    private val tileTtlMs: Long = DEFAULT_TILE_TTL_MS,
    private val retryBackoffMs: Long = DEFAULT_RETRY_BACKOFF_MS,
    private val lookaheadMeters: Double = DEFAULT_LOOKAHEAD_M,
) {
    private val failedAttemptAtMs = HashMap<TurbulenceTileKey, Long>()

    fun loadFromDisk(): Boolean = store.load()

    fun records(): List<CameraRecord> = store.records()

    fun bumpCount(): Int = store.bumpCount()

    fun tilesToRefresh(lat: Double, lng: Double, courseDeg: Double?, nowMs: Long): List<TurbulenceTileKey> {
        if (!lat.isFinite() || !lng.isFinite() || lat !in -90.0..90.0 || lng !in -180.0..180.0) {
            return emptyList()
        }
        val current = TurbulenceTileKey.forPoint(lat, lng)
        val result = ArrayList<TurbulenceTileKey>(2)
        if (!store.isFresh(current, nowMs, tileTtlMs)) {
            result.add(current)
        }
        if (courseDeg != null && courseDeg.isFinite()) {
            val ahead = pointAhead(lat, lng, courseDeg)
            if (ahead != null) {
                val aheadTile = TurbulenceTileKey.forPoint(ahead.first, ahead.second)
                if (aheadTile != current &&
                    aheadTile !in result &&
                    !store.isFresh(aheadTile, nowMs, tileTtlMs)
                ) {
                    result.add(aheadTile)
                }
            }
        }
        return result
    }

    fun refresh(lat: Double, lng: Double, courseDeg: Double?, nowMs: Long): Boolean {
        var changed = false
        for (tile in tilesToRefresh(lat, lng, courseDeg, nowMs)) {
            val failedAt = failedAttemptAtMs[tile]
            if (failedAt != null && nowMs - failedAt in 0 until retryBackoffMs) continue
            try {
                val clusters = fetchClusters(tile.bbox())
                val bumps = TurbulenceBumpMapper.dedupeAndMap(clusters)
                store.putTile(tile, bumps, fetchedAtWallMs = nowMs)
                failedAttemptAtMs.remove(tile)
                changed = true
            } catch (e: Exception) {
                failedAttemptAtMs[tile] = nowMs
                onError(e)
            }
        }
        return changed
    }

    private fun pointAhead(lat: Double, lng: Double, courseDeg: Double): Pair<Double, Double>? {
        val rad = Math.toRadians(courseDeg)
        val cosLat = cos(Math.toRadians(lat)).coerceAtLeast(1e-6)
        val nextLat = lat + cos(rad) * lookaheadMeters / METERS_PER_DEG_LAT
        val nextLng = lng + sin(rad) * lookaheadMeters / (METERS_PER_DEG_LAT * cosLat)
        if (!nextLat.isFinite() || !nextLng.isFinite()) return null
        if (nextLat !in -90.0..90.0 || nextLng !in -180.0..180.0) return null
        return nextLat to nextLng
    }

    companion object {
        const val DEFAULT_TILE_TTL_MS = 24L * 60L * 60L * 1000L
        const val DEFAULT_RETRY_BACKOFF_MS = 60_000L
        const val DEFAULT_LOOKAHEAD_M = 600.0
        private const val METERS_PER_DEG_LAT = 111_320.0
    }
}
