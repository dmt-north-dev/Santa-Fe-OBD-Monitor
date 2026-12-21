package com.northdevstudio.santafeobd.camera

import kotlin.math.cos
import kotlin.math.floor

/**
 * Uniform 0.01-degree latitude/longitude spatial grid over [CameraDatabase].
 * Query longitude span is corrected by 1 / cos(lat) so high northern latitudes
 * (e.g., 60N-70N) never clip east-west search radius.
 */
class CameraSpatialIndex private constructor(
    private val buckets: Map<Long, IntArray>,
) {
    fun queryNearby(lat: Double, lng: Double, radiusM: Double): IntArray {
        if (buckets.isEmpty() || !lat.isFinite() || !lng.isFinite() || radiusM <= 0.0) {
            return EMPTY_INT_ARRAY
        }

        val clampedLat = lat.coerceIn(-90.0, 90.0)
        val dLatDeg = radiusM / METERS_PER_DEG_LAT
        val cosLat = cos(Math.toRadians(clampedLat)).coerceAtLeast(MIN_COS_LAT)
        val dLngDeg = radiusM / (METERS_PER_DEG_LAT * cosLat)

        val minLatCell = latToCell((clampedLat - dLatDeg).coerceAtLeast(-90.0))
        val maxLatCell = latToCell((clampedLat + dLatDeg).coerceAtMost(90.0))

        val rawMinLngCell = lngToRawCell(lng - dLngDeg)
        val rawMaxLngCell = lngToRawCell(lng + dLngDeg)
        val lngSteps = (rawMaxLngCell - rawMinLngCell + 1).coerceAtMost(LNG_CELL_COUNT)

        var totalMatches = 0
        for (latCell in minLatCell..maxLatCell) {
            for (step in 0 until lngSteps) {
                val lngCell = wrapLngCell(rawMinLngCell + step)
                val bucket = buckets[packCellKey(latCell, lngCell)] ?: continue
                totalMatches += bucket.size
            }
        }
        if (totalMatches == 0) return EMPTY_INT_ARRAY

        val result = IntArray(totalMatches)
        var offset = 0
        for (latCell in minLatCell..maxLatCell) {
            for (step in 0 until lngSteps) {
                val lngCell = wrapLngCell(rawMinLngCell + step)
                val bucket = buckets[packCellKey(latCell, lngCell)] ?: continue
                System.arraycopy(bucket, 0, result, offset, bucket.size)
                offset += bucket.size
            }
        }
        return result
    }

    companion object {
        private const val CELL_SIZE_DEG = 0.01
        private const val METERS_PER_DEG_LAT = 111_320.0
        private const val MIN_COS_LAT = 0.05
        private const val LNG_CELL_COUNT = 36_000
        private const val MIN_LNG_CELL = -18_000
        private val EMPTY_INT_ARRAY = IntArray(0)

        fun build(db: CameraDatabase): CameraSpatialIndex {
            val n = db.size
            if (n == 0) return CameraSpatialIndex(emptyMap())

            // Pass 1: count cameras per cell (no boxed Int lists).
            val counts = HashMap<Long, Int>(n / 2 + 16)
            val cellKeys = LongArray(n)
            for (i in 0 until n) {
                val latCell = latToCell(db.latAt(i))
                val lngCell = wrapLngCell(lngToRawCell(db.lngAt(i)))
                val key = packCellKey(latCell, lngCell)
                cellKeys[i] = key
                counts[key] = (counts[key] ?: 0) + 1
            }

            // Pass 2: allocate exact-size primitive IntArrays and populate.
            val buckets = HashMap<Long, IntArray>(counts.size * 2)
            val cursors = HashMap<Long, Int>(counts.size * 2)
            for ((key, count) in counts) {
                buckets[key] = IntArray(count)
                cursors[key] = 0
            }
            for (i in 0 until n) {
                val key = cellKeys[i]
                val arr = buckets[key]!!
                val pos = cursors[key]!!
                arr[pos] = i
                cursors[key] = pos + 1
            }

            return CameraSpatialIndex(buckets)
        }

        private fun latToCell(lat: Double): Int = floor(lat / CELL_SIZE_DEG).toInt()

        private fun lngToRawCell(lng: Double): Int = floor(lng / CELL_SIZE_DEG).toInt()

        private fun wrapLngCell(rawCell: Int): Int {
            val shifted = (rawCell - MIN_LNG_CELL) % LNG_CELL_COUNT
            val positive = if (shifted < 0) shifted + LNG_CELL_COUNT else shifted
            return positive + MIN_LNG_CELL
        }

        private fun packCellKey(latCell: Int, lngCell: Int): Long =
            (latCell.toLong() shl 32) or (lngCell.toLong() and 0xFFFF_FFFFL)
    }
}
