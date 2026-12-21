package com.northdevstudio.santafeobd.camera

import com.google.gson.Strictness
import com.google.gson.stream.JsonReader
import com.google.gson.stream.JsonToken
import com.google.gson.stream.MalformedJsonException
import java.io.BufferedReader
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.nio.charset.StandardCharsets
import java.time.Instant
import kotlin.math.roundToInt

open class CameraFeedParseException(
    message: String,
    cause: Throwable? = null,
) : Exception(message, cause)

class CameraFeedTooLargeException(message: String) : CameraFeedParseException(message)

class CameraFeedValidationException(message: String) : CameraFeedParseException(message)

data class CameraFeedParseConfig(
    val maxBytes: Long = DEFAULT_MAX_BYTES,
    val minValidCameras: Int = DEFAULT_MIN_VALID_CAMERAS,
    val maxRejectedRatio: Double = DEFAULT_MAX_REJECTED_RATIO,
    val maxCameras: Int = DEFAULT_MAX_CAMERAS,
) {
    companion object {
        const val DEFAULT_MAX_BYTES = 64L * 1024L * 1024L
        const val DEFAULT_MIN_VALID_CAMERAS = 500
        const val DEFAULT_MAX_REJECTED_RATIO = 0.10
        const val DEFAULT_MAX_CAMERAS = 500_000
    }
}

data class CameraFeedParseResult(
    val database: CameraDatabase,
    val validCount: Int,
    val rejectedCount: Int,
    val bytesRead: Long,
)

/**
 * Streaming `santafe-cameras/v1` JSON parser backed by Gson's `JsonReader`.
 *
 * Parses camera entries one by one directly into flat primitive arrays without materializing
 * intermediate JSON trees or per-camera objects.
 */
object CameraFeedParser {
    private const val EXPECTED_SCHEMA_STRING = "santafe-cameras/v1"

    fun parse(
        input: InputStream,
        config: CameraFeedParseConfig = CameraFeedParseConfig(),
    ): CameraFeedParseResult {
        require(config.maxBytes > 0L) { "maxBytes must be positive" }
        require(config.maxCameras > 0) { "maxCameras must be positive" }

        val bounded = BoundedInputStream(input, config.maxBytes)
        val builder = PrimitiveCameraBuilder(config.maxCameras)
        var hasSchemaVersion = false
        var hasCameras = false
        var build = 0
        var generatedAtEpochSec = 0L
        var rejectedCount = 0

        try {
            JsonReader(BufferedReader(InputStreamReader(bounded, StandardCharsets.UTF_8))).use { reader ->
                reader.strictness = Strictness.STRICT
                if (reader.peek() != JsonToken.BEGIN_OBJECT) {
                    throw CameraFeedValidationException("Expected root JSON object, got ${reader.peek()}")
                }
                reader.beginObject()
                while (reader.hasNext()) {
                    when (reader.nextName()) {
                        "schemaVersion" -> {
                            validateSchemaVersion(reader)
                            hasSchemaVersion = true
                        }

                        "build" -> {
                            val parsedBuild = readStrictIntOrNull(reader)
                            if (parsedBuild == null || parsedBuild < 0) {
                                throw CameraFeedValidationException("Invalid build value in camera feed")
                            }
                            build = parsedBuild
                        }

                        "generatedAt" -> {
                            generatedAtEpochSec = parseGeneratedAt(reader)
                        }

                        "cameras" -> {
                            if (reader.peek() != JsonToken.BEGIN_ARRAY) {
                                throw CameraFeedValidationException("Expected 'cameras' to be a JSON array")
                            }
                            hasCameras = true
                            reader.beginArray()
                            while (reader.hasNext()) {
                                if (!parseCameraEntry(reader, builder)) {
                                    rejectedCount++
                                }
                            }
                            reader.endArray()
                        }

                        else -> reader.skipValue()
                    }
                }
                reader.endObject()
                if (reader.peek() != JsonToken.END_DOCUMENT) {
                    throw CameraFeedParseException("Unexpected trailing tokens after root JSON object")
                }
            }
        } catch (e: CameraFeedParseException) {
            throw e
        } catch (e: MalformedJsonException) {
            throw CameraFeedParseException("Malformed camera feed JSON: ${e.message}", e)
        } catch (e: EOFException) {
            throw CameraFeedParseException("Unexpected end of camera feed JSON stream", e)
        } catch (e: IllegalStateException) {
            throw CameraFeedParseException("Invalid JSON structure in camera feed: ${e.message}", e)
        } catch (e: IOException) {
            throw CameraFeedParseException("I/O error while reading camera feed: ${e.message}", e)
        }

        if (!hasSchemaVersion) {
            throw CameraFeedValidationException("Missing required schemaVersion in camera feed")
        }
        if (!hasCameras) {
            throw CameraFeedValidationException("Missing required cameras array in camera feed")
        }

        val validCount = builder.size
        if (validCount == 0) {
            throw CameraFeedValidationException("Feed contains 0 valid cameras (rejected=$rejectedCount)")
        }

        val totalSeen = validCount + rejectedCount
        val rejectedRatio = rejectedCount.toDouble() / totalSeen.toDouble()
        if (validCount < config.minValidCameras && rejectedRatio >= config.maxRejectedRatio) {
            throw CameraFeedValidationException(
                "Feed failed quality gate: valid=$validCount (< ${config.minValidCameras}), " +
                    "rejected=$rejectedCount/$totalSeen",
            )
        }

        val db = builder.build(
            CameraDatabaseMeta(
                schemaVersion = CameraDatabaseMeta.CURRENT_SCHEMA_VERSION,
                build = build,
                generatedAtEpochSec = generatedAtEpochSec,
            ),
        )
        return CameraFeedParseResult(
            database = db,
            validCount = validCount,
            rejectedCount = rejectedCount,
            bytesRead = bounded.bytesRead,
        )
    }

    private fun validateSchemaVersion(reader: JsonReader) {
        when (reader.peek()) {
            JsonToken.NUMBER -> {
                val version = readStrictIntOrNull(reader)
                if (version != CameraDatabaseMeta.CURRENT_SCHEMA_VERSION) {
                    throw CameraFeedValidationException("Unsupported schemaVersion: $version")
                }
            }

            JsonToken.STRING -> {
                val raw = reader.nextString().trim()
                if (raw != EXPECTED_SCHEMA_STRING && raw != CameraDatabaseMeta.CURRENT_SCHEMA_VERSION.toString()) {
                    throw CameraFeedValidationException("Unsupported schemaVersion: $raw")
                }
            }

            else -> {
                reader.skipValue()
                throw CameraFeedValidationException("Invalid schemaVersion type")
            }
        }
    }

    private fun parseGeneratedAt(reader: JsonReader): Long {
        return when (reader.peek()) {
            JsonToken.NUMBER -> {
                val epoch = readStrictLongOrNull(reader)
                    ?: throw CameraFeedValidationException("Invalid numeric generatedAt")
                if (epoch < 0L) throw CameraFeedValidationException("Negative generatedAt: $epoch")
                epoch
            }

            JsonToken.STRING -> {
                val raw = reader.nextString().trim()
                try {
                    Instant.parse(raw).epochSecond.coerceAtLeast(0L)
                } catch (e: Exception) {
                    throw CameraFeedValidationException("Invalid ISO-8601 generatedAt: $raw")
                }
            }

            JsonToken.NULL -> {
                reader.nextNull()
                0L
            }

            else -> {
                reader.skipValue()
                throw CameraFeedValidationException("Invalid generatedAt type")
            }
        }
    }

    private fun parseCameraEntry(
        reader: JsonReader,
        builder: PrimitiveCameraBuilder,
    ): Boolean {
        if (reader.peek() != JsonToken.BEGIN_OBJECT) {
            reader.skipValue()
            return false
        }

        var invalid = false
        var id: Int? = null
        var lat: Double? = null
        var lng: Double? = null
        var dir: Int? = null
        var dirTypeCode: Int? = null
        var angle: Int = CameraDatabase.DEFAULT_ANGLE_DEG
        var distance = 0
        var revDistance = 0
        var speedLimit: Int? = null
        var revSpeedLimit = 0
        var type = 1

        reader.beginObject()
        while (reader.hasNext()) {
            when (reader.nextName()) {
                "id" -> {
                    val v = readStrictIntOrNull(reader)
                    if (v == null) invalid = true else id = v
                }

                "lat" -> {
                    val v = readStrictDoubleOrNull(reader)
                    if (v == null || !v.isFinite() || v !in -90.0..90.0) invalid = true else lat = v
                }

                "lng" -> {
                    val v = readStrictDoubleOrNull(reader)
                    if (v == null || !v.isFinite() || v !in -180.0..180.0) invalid = true else lng = v
                }

                "dir" -> {
                    val v = readStrictIntOrNull(reader)
                    if (v == null || v !in 0..360) invalid = true else dir = v
                }

                "dirType" -> {
                    val v = readStrictIntOrNull(reader)
                    if (v == null || CameraDirType.fromCode(v) == null) invalid = true else dirTypeCode = v
                }

                "angle" -> {
                    val v = readStrictIntOrNull(reader)
                    if (v == null || v !in CameraDatabase.MIN_ANGLE_DEG..CameraDatabase.MAX_ANGLE_DEG) {
                        invalid = true
                    } else {
                        angle = v
                    }
                }

                "distance" -> {
                    val v = readStrictIntOrNull(reader)
                    if (v == null || v !in 0..CameraDatabase.MAX_DISTANCE_M) invalid = true else distance = v
                }

                "revDistance" -> {
                    val v = readStrictIntOrNull(reader)
                    if (v == null || v !in 0..CameraDatabase.MAX_DISTANCE_M) invalid = true else revDistance = v
                }

                "speedLimit" -> {
                    val v = readStrictIntOrNull(reader)
                    if (v == null || v !in 0..CameraDatabase.MAX_SPEED_LIMIT_KMH) invalid = true else speedLimit = v
                }

                "revSpeedLimit" -> {
                    val v = readStrictIntOrNull(reader)
                    if (v == null || v !in 0..CameraDatabase.MAX_SPEED_LIMIT_KMH) invalid = true else revSpeedLimit = v
                }

                "type" -> {
                    val v = readStrictIntOrNull(reader)
                    if (v == null || v !in 0..CameraDatabase.MAX_CAMERA_TYPE) invalid = true else type = v
                }

                else -> reader.skipValue()
            }
        }
        reader.endObject()

        if (invalid || id == null || lat == null || lng == null || dirTypeCode == null || speedLimit == null) {
            return false
        }

        val resolvedDir = when {
            dir != null -> CameraDatabase.normalizeDegrees(dir)
            dirTypeCode == CameraDirType.OMNI.code -> 0
            else -> return false
        }

        builder.add(
            id = id,
            latE6 = (lat * CameraDatabase.COORD_SCALE).roundToInt(),
            lngE6 = (lng * CameraDatabase.COORD_SCALE).roundToInt(),
            dir = resolvedDir,
            dirTypeCode = dirTypeCode,
            angleDeg = angle,
            distanceM = distance,
            revDistanceM = revDistance,
            speedLimitKmh = speedLimit,
            revSpeedLimitKmh = revSpeedLimit,
            type = type,
        )
        return true
    }

    private fun readStrictIntOrNull(reader: JsonReader): Int? {
        if (reader.peek() != JsonToken.NUMBER) {
            reader.skipValue()
            return null
        }
        val raw = reader.nextString()
        return raw.toIntOrNull()
    }

    private fun readStrictLongOrNull(reader: JsonReader): Long? {
        if (reader.peek() != JsonToken.NUMBER) {
            reader.skipValue()
            return null
        }
        val raw = reader.nextString()
        return raw.toLongOrNull()
    }

    private fun readStrictDoubleOrNull(reader: JsonReader): Double? {
        if (reader.peek() != JsonToken.NUMBER) {
            reader.skipValue()
            return null
        }
        val raw = reader.nextString()
        val parsed = raw.toDoubleOrNull() ?: return null
        return if (parsed.isFinite()) parsed else null
    }

    private class BoundedInputStream(
        private val delegate: InputStream,
        private val maxBytes: Long,
    ) : InputStream() {
        var bytesRead: Long = 0L
            private set

        override fun read(): Int {
            val b = delegate.read()
            if (b != -1) {
                bytesRead++
                if (bytesRead > maxBytes) {
                    throw CameraFeedTooLargeException("Camera feed exceeds max size of $maxBytes bytes")
                }
            }
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            val count = delegate.read(b, off, len)
            if (count > 0) {
                bytesRead += count
                if (bytesRead > maxBytes) {
                    throw CameraFeedTooLargeException("Camera feed exceeds max size of $maxBytes bytes")
                }
            }
            return count
        }

        override fun close() {
            delegate.close()
        }
    }

    internal class PrimitiveCameraBuilder(private val maxCameras: Int) {
        private var capacity = minOf(256, maxCameras)
        var size: Int = 0
            private set

        private var ids = IntArray(capacity)
        private var latE6 = IntArray(capacity)
        private var lngE6 = IntArray(capacity)
        private var dirs = ShortArray(capacity)
        private var dirTypes = ByteArray(capacity)
        private var anglesDeg = ByteArray(capacity)
        private var distancesM = ShortArray(capacity)
        private var revDistancesM = ShortArray(capacity)
        private var speedLimitsKmh = ByteArray(capacity)
        private var revSpeedLimitsKmh = ByteArray(capacity)
        private var types = ShortArray(capacity)

        fun add(
            id: Int,
            latE6: Int,
            lngE6: Int,
            dir: Int,
            dirTypeCode: Int,
            angleDeg: Int,
            distanceM: Int,
            revDistanceM: Int,
            speedLimitKmh: Int,
            revSpeedLimitKmh: Int,
            type: Int,
        ) {
            if (size >= maxCameras) {
                throw CameraFeedValidationException("Camera count exceeds maximum allowed ($maxCameras)")
            }
            if (size == capacity) {
                grow()
            }
            val i = size++
            this.ids[i] = id
            this.latE6[i] = latE6
            this.lngE6[i] = lngE6
            this.dirs[i] = dir.toShort()
            this.dirTypes[i] = dirTypeCode.toByte()
            this.anglesDeg[i] = angleDeg.toByte()
            this.distancesM[i] = distanceM.toShort()
            this.revDistancesM[i] = revDistanceM.toShort()
            this.speedLimitsKmh[i] = speedLimitKmh.toByte()
            this.revSpeedLimitsKmh[i] = revSpeedLimitKmh.toByte()
            this.types[i] = type.toShort()
        }

        fun build(meta: CameraDatabaseMeta): CameraDatabase = CameraDatabase(
            meta = meta,
            ids = ids.copyOf(size),
            latE6 = latE6.copyOf(size),
            lngE6 = lngE6.copyOf(size),
            dirs = dirs.copyOf(size),
            dirTypes = dirTypes.copyOf(size),
            anglesDeg = anglesDeg.copyOf(size),
            distancesM = distancesM.copyOf(size),
            revDistancesM = revDistancesM.copyOf(size),
            speedLimitsKmh = speedLimitsKmh.copyOf(size),
            revSpeedLimitsKmh = revSpeedLimitsKmh.copyOf(size),
            types = types.copyOf(size),
        )

        private fun grow() {
            val nextCap = minOf(maxCameras, maxOf(capacity * 2, capacity + 1))
            ids = ids.copyOf(nextCap)
            latE6 = latE6.copyOf(nextCap)
            lngE6 = lngE6.copyOf(nextCap)
            dirs = dirs.copyOf(nextCap)
            dirTypes = dirTypes.copyOf(nextCap)
            anglesDeg = anglesDeg.copyOf(nextCap)
            distancesM = distancesM.copyOf(nextCap)
            revDistancesM = revDistancesM.copyOf(nextCap)
            speedLimitsKmh = speedLimitsKmh.copyOf(nextCap)
            revSpeedLimitsKmh = revSpeedLimitsKmh.copyOf(nextCap)
            types = types.copyOf(nextCap)
            capacity = nextCap
        }
    }
}
