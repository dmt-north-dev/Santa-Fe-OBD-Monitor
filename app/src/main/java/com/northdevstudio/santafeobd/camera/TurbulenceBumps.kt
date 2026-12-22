package com.northdevstudio.santafeobd.camera

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt

data class TurbulenceBump(
    val key: Long,
    val latE6: Int,
    val lngE6: Int,
    val dirDeg: Int,
    val severity: Int,
    val size: Int,
    val points: Int,
    val type: Int,
) {
    val lat: Double get() = latE6 / CameraDatabase.COORD_SCALE
    val lng: Double get() = lngE6 / CameraDatabase.COORD_SCALE
}

data class TurbulenceTileKey(
    val latIdx: Int,
    val lngIdx: Int,
) {
    fun bbox(): TurbulenceBbox {
        val south = (latIdx * TILE_DEG).coerceIn(-90.0, 90.0)
        val north = ((latIdx + 1) * TILE_DEG).coerceIn(-90.0, 90.0)
        val west = (lngIdx * TILE_DEG).coerceIn(-180.0, 180.0)
        val east = ((lngIdx + 1) * TILE_DEG).coerceIn(-180.0, 180.0)
        return TurbulenceBbox(westLng = west, southLat = south, eastLng = east, northLat = north)
    }

    companion object {
        const val TILE_DEG = 0.025

        fun forPoint(lat: Double, lng: Double): TurbulenceTileKey = TurbulenceTileKey(
            latIdx = Math.floor(lat / TILE_DEG).toInt(),
            lngIdx = Math.floor(lng / TILE_DEG).toInt(),
        )
    }
}

object TurbulenceBumpMapper {
    const val BUMP_DISTANCE_M = 200
    const val BUMP_ANGLE_DEG = 30
    private const val MERGE_DISTANCE_M = 15.0
    private const val MERGE_DIR_DEG = 35.0
    private const val METERS_PER_DEG_LAT = 111_320.0
    private const val BUCKET_DEG = 0.0004
    private val TARGET_TYPES = setOf(1, 2, 3, 4)

    fun clusterKey(id: String): Long {
        var hash = -0x340d631b7bdddcdbL
        for (ch in id) {
            hash = hash xor ch.code.toLong()
            hash *= 1099511628211L
        }
        return hash
    }

    fun toBump(cluster: TurbulenceCluster): TurbulenceBump = TurbulenceBump(
        key = clusterKey(cluster.id),
        latE6 = (cluster.lat * CameraDatabase.COORD_SCALE).roundToInt(),
        lngE6 = (cluster.lng * CameraDatabase.COORD_SCALE).roundToInt(),
        dirDeg = CameraDatabase.normalizeDegrees(cluster.dirDeg),
        severity = cluster.severity,
        size = cluster.size,
        points = cluster.points,
        type = cluster.type,
    )

    /**
     * Keeps the strongest report per physical bump and travel direction: nearby clusters
     * (<= 15 m, direction difference <= 35 deg) collapse into the one with most points.
     * The live RPC omits the `type` field, so critical clusters arrive with type 0 and are
     * kept as a generic rough-road hazard; explicit types 1..4 map to dedicated signs.
     * The RPC has no `act` field either, so criticality is severity >= 4 or severity >= 3
     * with size >= 2.
     */
    fun dedupeAndMap(clusters: List<TurbulenceCluster>): List<TurbulenceBump> {
        val supported = clusters.filter { (it.type == 0 || it.type in TARGET_TYPES) && isCritical(it.severity, it.size) }
        if (supported.isEmpty()) return emptyList()
        val sorted = supported.sortedWith(
            compareByDescending<TurbulenceCluster> { it.points }
                .thenByDescending { it.severity }
                .thenByDescending { it.size }
                .thenBy { it.id },
        )
        val buckets = HashMap<Long, MutableList<TurbulenceBump>>()
        val kept = ArrayList<TurbulenceBump>(sorted.size)
        for (cluster in sorted) {
            val bump = toBump(cluster)
            val bLat = bucketIndex(bump.lat)
            val bLng = bucketIndex(bump.lng)
            var duplicate = false
            for (dLat in -1..1) {
                for (dLng in -1..1) {
                    val list = buckets[bucketKey(bLat + dLat, bLng + dLng)] ?: continue
                    for (existing in list) {
                        if (isSameBump(bump, existing)) {
                            duplicate = true
                            break
                        }
                    }
                    if (duplicate) break
                }
                if (duplicate) break
            }
            if (duplicate) continue
            kept.add(bump)
            buckets.getOrPut(bucketKey(bLat, bLng)) { ArrayList() }.add(bump)
        }
        return kept
    }

    fun toRecord(bump: TurbulenceBump): CameraRecord {
        val folded = (bump.key xor (bump.key ushr 32)).toInt()
        return CameraRecord(
            id = -1 - (folded and 0x7FFFFFFF),
            lat = bump.lat,
            lng = bump.lng,
            dir = bump.dirDeg,
            dirType = CameraDirType.FRONT,
            angleDeg = BUMP_ANGLE_DEG,
            distanceM = BUMP_DISTANCE_M,
            revDistanceM = 0,
            speedLimitKmh = 0,
            revSpeedLimitKmh = 0,
            type = hazardTypeFor(bump.type),
        )
    }

    fun toRecords(bumps: List<TurbulenceBump>): List<CameraRecord> = bumps.map(::toRecord)

    private fun isCritical(severity: Int, size: Int): Boolean =
        severity >= 4 || (severity >= 3 && size >= 2)

    private fun hazardTypeFor(turbulenceType: Int): Int = when (turbulenceType) {
        2 -> HazardCatalog.SPEED_BUMP_TYPE
        3 -> HazardCatalog.RAILWAY_CROSSING_TYPE
        4 -> HazardCatalog.TRAM_CROSSING_TYPE
        else -> HazardCatalog.ROUGH_ROAD_TYPE
    }

    private fun isSameBump(a: TurbulenceBump, b: TurbulenceBump): Boolean {
        if (absAngleDiff(a.dirDeg, b.dirDeg) > MERGE_DIR_DEG) return false
        val dLatM = (a.lat - b.lat) * METERS_PER_DEG_LAT
        val meanLatRad = Math.toRadians((a.lat + b.lat) * 0.5)
        val dLngM = (a.lng - b.lng) * METERS_PER_DEG_LAT * cos(meanLatRad)
        return hypot(dLatM, dLngM) <= MERGE_DISTANCE_M
    }

    private fun absAngleDiff(a: Int, b: Int): Double {
        val deg = Math.abs(a - b) % 360
        return (if (deg > 180) 360 - deg else deg).toDouble()
    }

    private fun bucketIndex(value: Double): Int = Math.floor(value / BUCKET_DEG).toInt()

    private fun bucketKey(latIdx: Int, lngIdx: Int): Long =
        (latIdx.toLong() shl 32) xor (lngIdx.toLong() and 0xFFFFFFFFL)
}

/**
 * Persistent per-tile cache of Turbulence clusters. Each tile file is small and self-contained,
 * so crossing a tile boundary only writes a few kilobytes instead of rewriting the whole cache.
 */
class TurbulenceBumpTileStore(
    private val storageDir: File,
    private val maxTiles: Int = DEFAULT_MAX_TILES,
) {
    private data class CachedTile(
        val key: TurbulenceTileKey,
        val fetchedAtWallMs: Long,
        val bumps: List<TurbulenceBump>,
    )

    private val tiles = HashMap<TurbulenceTileKey, CachedTile>()

    init {
        require(maxTiles > 0) { "maxTiles must be positive" }
    }

    @Synchronized
    fun load(): Boolean {
        val files = storageDir.listFiles { file -> file.isFile && file.name.startsWith(FILE_PREFIX) && file.name.endsWith(FILE_SUFFIX) }
            ?: return false
        var loadedAny = false
        for (file in files) {
            val tile = readTileFile(file) ?: continue
            tiles[tile.key] = tile
            loadedAny = true
        }
        if (tiles.size > maxTiles) {
            val sorted = tiles.values.sortedByDescending { it.fetchedAtWallMs }
            val retained = sorted.take(maxTiles).associateByTo(HashMap()) { it.key }
            val dropped = tiles.values.filter { it.key !in retained }
            tiles.clear()
            tiles.putAll(retained)
            dropped.forEach { runCatching { fileFor(it.key).delete() } }
            loadedAny = tiles.isNotEmpty()
        }
        return loadedAny
    }

    @Synchronized
    fun bumpCount(): Int = tiles.values.sumOf { it.bumps.size }

    @Synchronized
    fun tileFetchedAt(key: TurbulenceTileKey): Long? = tiles[key]?.fetchedAtWallMs

    @Synchronized
    fun isFresh(key: TurbulenceTileKey, nowMs: Long, ttlMs: Long): Boolean {
        val tile = tiles[key] ?: return false
        val age = nowMs - tile.fetchedAtWallMs
        return age >= 0L && age < ttlMs
    }

    @Synchronized
    fun putTile(key: TurbulenceTileKey, bumps: List<TurbulenceBump>, fetchedAtWallMs: Long) {
        val tile = CachedTile(key = key, fetchedAtWallMs = fetchedAtWallMs, bumps = bumps.toList())
        writeTileFile(key, tile)
        tiles[key] = tile
        if (tiles.size > maxTiles) {
            val oldest = tiles.values.minByOrNull { it.fetchedAtWallMs } ?: return
            if (oldest.key != key) {
                tiles.remove(oldest.key)
                runCatching { fileFor(oldest.key).delete() }
            }
        }
    }

    @Synchronized
    fun records(): List<CameraRecord> {
        val result = ArrayList<CameraRecord>(bumpCount())
        for (tile in tiles.values) {
            for (bump in tile.bumps) {
                result.add(TurbulenceBumpMapper.toRecord(bump))
            }
        }
        return result
    }

    internal fun fileNameFor(key: TurbulenceTileKey): String =
        "$FILE_PREFIX${key.latIdx}_${key.lngIdx}$FILE_SUFFIX"

    private fun fileFor(key: TurbulenceTileKey): File = File(storageDir, fileNameFor(key))

    private fun writeTileFile(key: TurbulenceTileKey, tile: CachedTile) {
        if (!storageDir.exists() && !storageDir.mkdirs()) {
            throw IOException("Cannot create turbulence cache dir: ${storageDir.absolutePath}")
        }
        val target = fileFor(key)
        val tmp = File(storageDir, fileNameFor(key) + ".tmp")
        try {
            DataOutputStream(BufferedOutputStream(FileOutputStream(tmp))).use { out ->
                out.writeInt(MAGIC)
                out.writeInt(VERSION)
                out.writeLong(tile.fetchedAtWallMs)
                out.writeInt(tile.bumps.size)
                for (bump in tile.bumps) {
                    out.writeLong(bump.key)
                    out.writeInt(bump.latE6)
                    out.writeInt(bump.lngE6)
                    out.writeShort(bump.dirDeg)
                    out.writeByte(bump.severity)
                    out.writeByte(bump.size)
                    out.writeShort(bump.points)
                    out.writeByte(bump.type)
                }
            }
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        } catch (e: IOException) {
            runCatching { tmp.delete() }
            throw e
        }
    }

    private fun readTileFile(file: File): CachedTile? {
        val name = file.name.removePrefix(FILE_PREFIX).removeSuffix(FILE_SUFFIX)
        val parts = name.split('_')
        if (parts.size != 2) return null
        val latIdx = parts[0].toIntOrNull() ?: return null
        val lngIdx = parts[1].toIntOrNull() ?: return null
        if (file.length() < HEADER_BYTES) return null
        return try {
            DataInputStream(BufferedInputStream(FileInputStream(file))).use { input ->
                if (input.readInt() != MAGIC) return null
                if (input.readInt() != VERSION) return null
                val fetchedAtWallMs = input.readLong()
                val count = input.readInt()
                if (count !in 0..MAX_BUMPS_PER_TILE) return null
                if (file.length() != HEADER_BYTES + count.toLong() * RECORD_BYTES) return null
                val bumps = ArrayList<TurbulenceBump>(count)
                for (i in 0 until count) {
                    val key = input.readLong()
                    val latE6 = input.readInt()
                    val lngE6 = input.readInt()
                    val dir = input.readShort().toInt()
                    val severity = input.readByte().toInt()
                    val size = input.readByte().toInt()
                    val points = input.readShort().toInt()
                    val type = input.readByte().toInt()
                    if (latE6 !in -90_000_000..90_000_000) return null
                    if (lngE6 !in -180_000_000..180_000_000) return null
                    if (severity !in 1..5 || size !in 1..5 || points < 0) return null
                    if (type !in 0..6) return null
                    bumps.add(
                        TurbulenceBump(
                            key = key,
                            latE6 = latE6,
                            lngE6 = lngE6,
                            dirDeg = CameraDatabase.normalizeDegrees(dir),
                            severity = severity,
                            size = size,
                            points = points,
                            type = type,
                        ),
                    )
                }
                CachedTile(TurbulenceTileKey(latIdx, lngIdx), fetchedAtWallMs, bumps)
            }
        } catch (e: IOException) {
            null
        }
    }

    companion object {
        const val DEFAULT_MAX_TILES = 200
        private const val MAX_BUMPS_PER_TILE = 5_000
        private const val HEADER_BYTES = 4 + 4 + 8 + 4
        private const val RECORD_BYTES = 8 + 4 + 4 + 2 + 1 + 1 + 2 + 1
        private const val MAGIC = 0x5442554D
        private const val VERSION = 3
        private const val FILE_PREFIX = "tile_"
        private const val FILE_SUFFIX = ".bin"
    }
}
