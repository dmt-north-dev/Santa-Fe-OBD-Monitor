package com.northdevstudio.santafeobd.camera

import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt

object CameraDatabaseMerger {
    private const val DEDUPE_RADIUS_M = 60.0
    private const val METERS_PER_DEG_LAT = 111_320.0

    private val ROAD_DEFECT_TYPES = setOf(
        HazardCatalog.ROUGH_ROAD_TYPE,
        HazardCatalog.SPEED_BUMP_TYPE,
        HazardCatalog.SPEED_BUMPS_TYPE,
        HazardCatalog.TRAM_CROSSING_TYPE,
        HazardCatalog.RAILWAY_CROSSING_TYPE,
    )

    fun merge(base: CameraDatabase, extra: List<CameraRecord>): CameraDatabase {
        if (extra.isEmpty()) return base
        val extras = dropRoadDefectsCoveredByBase(base, extra)
        if (extras.isEmpty()) return base
        val baseSize = base.size
        val extraSize = extras.size
        val total = baseSize + extraSize
        val ids = IntArray(total)
        val latE6 = IntArray(total)
        val lngE6 = IntArray(total)
        val dirs = ShortArray(total)
        val dirTypes = ByteArray(total)
        val anglesDeg = ByteArray(total)
        val distancesM = ShortArray(total)
        val revDistancesM = ShortArray(total)
        val speedLimitsKmh = ByteArray(total)
        val revSpeedLimitsKmh = ByteArray(total)
        val types = ShortArray(total)

        if (baseSize > 0) {
            System.arraycopy(base.ids, 0, ids, 0, baseSize)
            System.arraycopy(base.latE6, 0, latE6, 0, baseSize)
            System.arraycopy(base.lngE6, 0, lngE6, 0, baseSize)
            System.arraycopy(base.dirs, 0, dirs, 0, baseSize)
            System.arraycopy(base.dirTypes, 0, dirTypes, 0, baseSize)
            System.arraycopy(base.anglesDeg, 0, anglesDeg, 0, baseSize)
            System.arraycopy(base.distancesM, 0, distancesM, 0, baseSize)
            System.arraycopy(base.revDistancesM, 0, revDistancesM, 0, baseSize)
            System.arraycopy(base.speedLimitsKmh, 0, speedLimitsKmh, 0, baseSize)
            System.arraycopy(base.revSpeedLimitsKmh, 0, revSpeedLimitsKmh, 0, baseSize)
            System.arraycopy(base.types, 0, types, 0, baseSize)
        }

        for (i in 0 until extraSize) {
            val rec = extras[i]
            require(rec.lat.isFinite() && rec.lat in -90.0..90.0) { "Invalid lat: ${rec.lat}" }
            require(rec.lng.isFinite() && rec.lng in -180.0..180.0) { "Invalid lng: ${rec.lng}" }
            require(rec.angleDeg in CameraDatabase.MIN_ANGLE_DEG..CameraDatabase.MAX_ANGLE_DEG) {
                "Invalid camera angle: ${rec.angleDeg}"
            }
            val index = baseSize + i
            ids[index] = rec.id
            latE6[index] = (rec.lat * CameraDatabase.COORD_SCALE).roundToInt()
            lngE6[index] = (rec.lng * CameraDatabase.COORD_SCALE).roundToInt()
            dirs[index] = CameraDatabase.normalizeDegrees(rec.dir).toShort()
            dirTypes[index] = rec.dirType.code.toByte()
            anglesDeg[index] = rec.angleDeg.toByte()
            distancesM[index] = rec.distanceM.coerceIn(0, CameraDatabase.MAX_DISTANCE_M).toShort()
            revDistancesM[index] = rec.revDistanceM.coerceIn(0, CameraDatabase.MAX_DISTANCE_M).toShort()
            speedLimitsKmh[index] = rec.speedLimitKmh.coerceIn(0, CameraDatabase.MAX_SPEED_LIMIT_KMH).toByte()
            revSpeedLimitsKmh[index] = rec.revSpeedLimitKmh.coerceIn(0, CameraDatabase.MAX_SPEED_LIMIT_KMH).toByte()
            types[index] = rec.type.coerceIn(0, CameraDatabase.MAX_CAMERA_TYPE).toShort()
        }

        return CameraDatabase(
            meta = base.meta,
            ids = ids,
            latE6 = latE6,
            lngE6 = lngE6,
            dirs = dirs,
            dirTypes = dirTypes,
            anglesDeg = anglesDeg,
            distancesM = distancesM,
            revDistancesM = revDistancesM,
            speedLimitsKmh = speedLimitsKmh,
            revSpeedLimitsKmh = revSpeedLimitsKmh,
            types = types,
        )
    }

    private fun dropRoadDefectsCoveredByBase(
        base: CameraDatabase,
        extra: List<CameraRecord>,
    ): List<CameraRecord> {
        if (base.size == 0) return extra
        val roadDefects = ArrayList<Int>()
        for (i in 0 until base.size) {
            if (base.typeAt(i) in ROAD_DEFECT_TYPES) roadDefects.add(i)
        }
        if (roadDefects.isEmpty()) return extra
        return extra.filter { rec ->
            if (rec.type !in ROAD_DEFECT_TYPES) return@filter true
            roadDefects.none { idx ->
                isWithin(rec.lat, rec.lng, base.latAt(idx), base.lngAt(idx), DEDUPE_RADIUS_M)
            }
        }
    }

    private fun isWithin(
        latA: Double,
        lngA: Double,
        latB: Double,
        lngB: Double,
        radiusM: Double,
    ): Boolean {
        if (!latA.isFinite() || !lngA.isFinite() || !latB.isFinite() || !lngB.isFinite()) return false
        val dLatM = (latA - latB) * METERS_PER_DEG_LAT
        if (abs(dLatM) > radiusM) return false
        val meanLatRad = Math.toRadians((latA + latB) * 0.5)
        val dLngM = (lngA - lngB) * METERS_PER_DEG_LAT * cos(meanLatRad)
        return hypot(dLatM, dLngM) <= radiusM
    }
}
