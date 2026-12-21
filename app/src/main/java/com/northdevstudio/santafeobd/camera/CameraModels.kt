package com.northdevstudio.santafeobd.camera

import kotlin.math.roundToInt

/**
 * Directionality modes compatible with `santafe-cameras/v1`:
 * - [OMNI] (0): 360-degree zone around camera.
 * - [FRONT] (1): single approach ray along [dir] (lower bound -20 m).
 * - [BIDIRECTIONAL] (2): two independent rays: forward ([dir]/[distanceM]) and reverse ([dir]+180/[revDistanceM]).
 * - [REAR] (3): "в спину потоку": controlled heading is warned on approach (+[distanceM]) and after
 *   passing (-[revDistanceM]), where the camera captures the rear plate.
 * - [FRONT_AND_REAR] (4): "в лоб и спину потоку": same geometric envelope as [REAR]; the feed's
 *   [distanceM] / [revDistanceM] values define the approach and rear control lengths.
 */
enum class CameraDirType(val code: Int) {
    OMNI(0),
    FRONT(1),
    BIDIRECTIONAL(2),
    REAR(3),
    FRONT_AND_REAR(4),
    ;

    companion object {
        fun fromCode(code: Int): CameraDirType? = entries.firstOrNull { it.code == code }
    }
}

/**
 * Single validated camera record used for encoding/building a [CameraDatabase] and in tests.
 * [angleDeg] defines the sector aperture in degrees (2..160) used for cone half-width `tan(angle / 2)`.
 */
data class CameraRecord(
    val id: Int,
    val lat: Double,
    val lng: Double,
    val dir: Int,
    val dirType: CameraDirType,
    val angleDeg: Int = CameraDatabase.DEFAULT_ANGLE_DEG,
    val distanceM: Int,
    val revDistanceM: Int = 0,
    val speedLimitKmh: Int,
    val revSpeedLimitKmh: Int = 0,
    val type: Int = 1,
)

data class CameraDatabaseMeta(
    val schemaVersion: Int = CURRENT_SCHEMA_VERSION,
    val build: Int = 0,
    val generatedAtEpochSec: Long = 0L,
) {
    companion object {
        const val CURRENT_SCHEMA_VERSION = 1
    }
}

/**
 * Flat primitive-array storage for speed cameras (~23 bytes/camera in heap, zero per-camera objects).
 * Coordinates are stored in micro-degrees (1e-6 deg ~= 0.11 m resolution).
 */
class CameraDatabase(
    val meta: CameraDatabaseMeta,
    val ids: IntArray,
    val latE6: IntArray,
    val lngE6: IntArray,
    val dirs: ShortArray,
    val dirTypes: ByteArray,
    val anglesDeg: ByteArray,
    val distancesM: ShortArray,
    val revDistancesM: ShortArray,
    val speedLimitsKmh: ByteArray,
    val revSpeedLimitsKmh: ByteArray,
    val types: ShortArray,
) {
    val size: Int = ids.size

    init {
        require(
            latE6.size == size &&
                lngE6.size == size &&
                dirs.size == size &&
                dirTypes.size == size &&
                anglesDeg.size == size &&
                distancesM.size == size &&
                revDistancesM.size == size &&
                speedLimitsKmh.size == size &&
                revSpeedLimitsKmh.size == size &&
                types.size == size
        ) {
            "All parallel arrays in CameraDatabase must have equal length ($size)"
        }
    }

    fun latAt(index: Int): Double = latE6[index] / COORD_SCALE

    fun lngAt(index: Int): Double = lngE6[index] / COORD_SCALE

    fun dirAt(index: Int): Int = dirs[index].toInt()

    fun dirTypeCodeAt(index: Int): Int = dirTypes[index].toInt() and 0xFF

    fun angleAt(index: Int): Int = anglesDeg[index].toInt() and 0xFF

    fun distanceAt(index: Int): Int = distancesM[index].toInt() and 0xFFFF

    fun revDistanceAt(index: Int): Int = revDistancesM[index].toInt() and 0xFFFF

    fun speedLimitAt(index: Int): Int = speedLimitsKmh[index].toInt() and 0xFF

    fun revSpeedLimitAt(index: Int): Int = revSpeedLimitsKmh[index].toInt() and 0xFF

    fun typeAt(index: Int): Int = types[index].toInt()

    fun recordAt(index: Int): CameraRecord = CameraRecord(
        id = ids[index],
        lat = latAt(index),
        lng = lngAt(index),
        dir = dirAt(index),
        dirType = CameraDirType.fromCode(dirTypeCodeAt(index)) ?: CameraDirType.OMNI,
        angleDeg = angleAt(index),
        distanceM = distanceAt(index),
        revDistanceM = revDistanceAt(index),
        speedLimitKmh = speedLimitAt(index),
        revSpeedLimitKmh = revSpeedLimitAt(index),
        type = typeAt(index),
    )

    companion object {
        const val COORD_SCALE = 1_000_000.0
        const val MIN_ANGLE_DEG = 2
        const val MAX_ANGLE_DEG = 160
        const val DEFAULT_ANGLE_DEG = 30
        const val MAX_DISTANCE_M = 30_000
        const val MAX_SPEED_LIMIT_KMH = 255
        const val MAX_CAMERA_TYPE = 32_767

        fun empty(meta: CameraDatabaseMeta = CameraDatabaseMeta()): CameraDatabase = CameraDatabase(
            meta = meta,
            ids = IntArray(0),
            latE6 = IntArray(0),
            lngE6 = IntArray(0),
            dirs = ShortArray(0),
            dirTypes = ByteArray(0),
            anglesDeg = ByteArray(0),
            distancesM = ShortArray(0),
            revDistancesM = ShortArray(0),
            speedLimitsKmh = ByteArray(0),
            revSpeedLimitsKmh = ByteArray(0),
            types = ShortArray(0),
        )

        fun fromRecords(
            records: List<CameraRecord>,
            meta: CameraDatabaseMeta = CameraDatabaseMeta(),
        ): CameraDatabase {
            val n = records.size
            val ids = IntArray(n)
            val latE6 = IntArray(n)
            val lngE6 = IntArray(n)
            val dirs = ShortArray(n)
            val dirTypes = ByteArray(n)
            val anglesDeg = ByteArray(n)
            val distancesM = ShortArray(n)
            val revDistancesM = ShortArray(n)
            val speedLimitsKmh = ByteArray(n)
            val revSpeedLimitsKmh = ByteArray(n)
            val types = ShortArray(n)

            for (i in 0 until n) {
                val rec = records[i]
                require(rec.lat.isFinite() && rec.lat in -90.0..90.0) { "Invalid lat: ${rec.lat}" }
                require(rec.lng.isFinite() && rec.lng in -180.0..180.0) { "Invalid lng: ${rec.lng}" }
                require(rec.angleDeg in MIN_ANGLE_DEG..MAX_ANGLE_DEG) {
                    "Invalid camera angle: ${rec.angleDeg} (expected $MIN_ANGLE_DEG..$MAX_ANGLE_DEG)"
                }
                ids[i] = rec.id
                latE6[i] = (rec.lat * COORD_SCALE).roundToInt()
                lngE6[i] = (rec.lng * COORD_SCALE).roundToInt()
                dirs[i] = normalizeDegrees(rec.dir).toShort()
                dirTypes[i] = rec.dirType.code.toByte()
                anglesDeg[i] = rec.angleDeg.toByte()
                distancesM[i] = rec.distanceM.coerceIn(0, MAX_DISTANCE_M).toShort()
                revDistancesM[i] = rec.revDistanceM.coerceIn(0, MAX_DISTANCE_M).toShort()
                speedLimitsKmh[i] = rec.speedLimitKmh.coerceIn(0, MAX_SPEED_LIMIT_KMH).toByte()
                revSpeedLimitsKmh[i] = rec.revSpeedLimitKmh.coerceIn(0, MAX_SPEED_LIMIT_KMH).toByte()
                types[i] = rec.type.coerceIn(0, MAX_CAMERA_TYPE).toShort()
            }

            return CameraDatabase(
                meta = meta,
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

        internal fun normalizeDegrees(deg: Int): Int {
            val mod = deg % 360
            return if (mod < 0) mod + 360 else mod
        }
    }
}

/**
 * GPS fix snapshot decoupled from Android's Location class for pure JVM testing.
 * [courseDeg] MUST be null when Location.hasBearing() is false (avoiding bogus 0.0 deg at standstill).
 */
data class GpsFix(
    val lat: Double,
    val lng: Double,
    val courseDeg: Float?,
    val accuracyM: Float,
    val fixElapsedMs: Long,
)

data class CameraConfig(
    val toleranceKmh: Int = 10,
    val confirmMs: Long = 1_000L,
    val enterCourseAngleDeg: Double = 25.0,
    val holdCourseAngleDeg: Double = 45.0,
    val staleSpeedMs: Long = 3_000L,
    val staleFixMs: Long = 5_000L,
    val maxAccuracyM: Float = 80f,
    val exitDebounceMs: Long = 1_500L,
    val defaultZoneDistanceM: Int = 450,
    val frontBehindMarginM: Double = 20.0,
    val coneApexMarginM: Double = 3.0,
    val coneMinHalfWidthM: Double = 10.0,
)

enum class CameraAlertLevel {
    NONE,
    IN_ZONE,
    OVERSPEED,
}

data class CameraAlertState(
    val level: CameraAlertLevel = CameraAlertLevel.NONE,
    val cameraId: Int? = null,
    val cameraType: Int? = null,
    val dirType: CameraDirType? = null,
    val speedLimitKmh: Int? = null,
    val currentSpeedKmh: Int? = null,
    val excessKmh: Int = 0,
    val distanceM: Int? = null,
    /** Total length of the monitored zone/ray in metres, used for the distance bar. */
    val zoneDistanceM: Int? = null,
    val isReverseRay: Boolean = false,
    /** True when the camera lies behind the vehicle along the monitored ray (after passing it). */
    val isPassed: Boolean = false,
) {
    val isOverspeed: Boolean get() = level == CameraAlertLevel.OVERSPEED
    val isInZone: Boolean get() = level != CameraAlertLevel.NONE

    companion object {
        val INACTIVE = CameraAlertState()
    }
}
