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
import java.net.URI
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.time.OffsetDateTime

/**
 * Streaming parser/converter for the RadarBase/HUD Speed `main.json`/`main_extended.json` feeds.
 *
 * Mirrors the conversion rules of the external converter: float32 coordinate deobfuscation
 * keyed by `meta.build`, car/current speed control selection, filtering and validation,
 * producing a [CameraDatabase] identical to a `santafe-cameras/v1` feed.
 */
object RadarBaseFeedParser {
    private const val MIN_RANK = -1.5
    private const val MIN_ANGLE_DEG = 2
    private const val MAX_ANGLE_DEG = 160
    private const val MAX_DISTANCE_M = 30_000
    private const val MAX_SPEED_LIMIT_KMH = 255
    private const val MPH_TO_KMH = 1.609344

    fun matchesFeedUrl(rawUrl: String): Boolean {
        val uri = runCatching { URI(rawUrl.trim()) }.getOrNull() ?: return false
        val host = uri.host?.lowercase() ?: return false
        if (host != "radarbase.info" && host != "dev.radarbase.info") return false
        val path = uri.path?.lowercase() ?: return false
        return path.endsWith("/main.json") ||
            path.endsWith("/main.json.gz") ||
            path.endsWith("/main_extended.json") ||
            path.endsWith("/main_extended.json.gz")
    }

    fun looksLikeFeedPrefix(prefix: String): Boolean {
        val body = prefix.trimStart('\uFEFF', ' ', '\t', '\r', '\n')
        if (!body.startsWith("{")) return false
        return !body.contains("\"schemaVersion\"") &&
            (body.contains("\"meta\"") || body.contains("\"objects\""))
    }

    fun parse(
        input: InputStream,
        config: CameraFeedParseConfig = CameraFeedParseConfig(),
    ): CameraFeedParseResult {
        require(config.maxBytes > 0L) { "maxBytes must be positive" }
        require(config.maxCameras > 0) { "maxCameras must be positive" }

        val bounded = BoundedInputStream(input, config.maxBytes)
        val candidates = CandidateBuffer(config.maxCameras)
        var hasObjects = false
        var objectsSeen = 0
        var build: Int? = null
        var generatedAtEpochSec = 0L

        try {
            JsonReader(BufferedReader(InputStreamReader(bounded, StandardCharsets.UTF_8))).use { reader ->
                reader.strictness = Strictness.STRICT
                if (reader.peek() != JsonToken.BEGIN_OBJECT) {
                    throw CameraFeedValidationException("Expected root JSON object, got ${reader.peek()}")
                }
                reader.beginObject()
                while (reader.hasNext()) {
                    when (reader.nextName()) {
                        "meta" -> {
                            val meta = parseMeta(reader)
                            if (meta.build != null) build = meta.build
                            if (meta.generatedAtEpochSec > 0L) generatedAtEpochSec = meta.generatedAtEpochSec
                        }

                        "objects" -> {
                            if (reader.peek() != JsonToken.BEGIN_ARRAY) {
                                throw CameraFeedValidationException("Expected 'objects' to be a JSON array")
                            }
                            hasObjects = true
                            reader.beginArray()
                            while (reader.hasNext()) {
                                objectsSeen++
                                parseObject(reader, candidates)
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
            throw CameraFeedParseException("Malformed RadarBase JSON: ${e.message}", e)
        } catch (e: EOFException) {
            throw CameraFeedParseException("Unexpected end of RadarBase JSON stream", e)
        } catch (e: IllegalStateException) {
            throw CameraFeedParseException("Invalid RadarBase JSON structure: ${e.message}", e)
        } catch (e: IOException) {
            throw CameraFeedParseException("I/O error while reading RadarBase JSON: ${e.message}", e)
        }

        if (!hasObjects) {
            throw CameraFeedValidationException("Missing required objects array in RadarBase feed")
        }
        val sourceBuild = build
        if (sourceBuild != null && sourceBuild < 0) {
            throw CameraFeedValidationException("Invalid meta.build: $sourceBuild")
        }
        val hasBuild = sourceBuild != null
        val shift = if (hasBuild) javaCoordinateShift(sourceBuild!!) else 0f

        val builder = CameraFeedParser.PrimitiveCameraBuilder(config.maxCameras)
        val seenIds = HashSet<Int>(candidates.size * 2)
        for (i in 0 until candidates.size) {
            val dirShort = candidates.dirShorts[i]
            var lat = candidates.latFloats[i]
            var lng = candidates.lngFloats[i]
            if (hasBuild) {
                val offset = ((dirShort.toInt() + 360).toFloat()) * shift
                lat -= offset
                lng -= offset
            }
            if (!lat.isFinite() || !lng.isFinite()) continue

            val latE6 = Math.round(lat.toDouble() * CameraDatabase.COORD_SCALE).toInt()
            val lngE6 = Math.round(lng.toDouble() * CameraDatabase.COORD_SCALE).toInt()
            if (latE6 < -90_000_000 || latE6 > 90_000_000 ||
                lngE6 < -180_000_000 || lngE6 > 180_000_000
            ) {
                continue
            }
            val id = candidates.ids[i]
            if (!seenIds.add(id)) continue

            builder.add(
                id = id,
                latE6 = latE6,
                lngE6 = lngE6,
                dir = candidates.dirNormalized[i].toInt(),
                dirTypeCode = candidates.dirTypes[i].toInt() and 0xFF,
                angleDeg = candidates.anglesDeg[i].toInt() and 0xFF,
                distanceM = candidates.distancesM[i].toInt() and 0xFFFF,
                revDistanceM = candidates.revDistancesM[i].toInt() and 0xFFFF,
                speedLimitKmh = candidates.speedLimitsKmh[i].toInt() and 0xFF,
                revSpeedLimitKmh = candidates.speedLimitsKmh[i].toInt() and 0xFF,
                type = candidates.types[i].toInt(),
            )
        }

        val validCount = builder.size
        if (validCount == 0) {
            throw CameraFeedValidationException("Feed contains 0 valid cameras (objects=$objectsSeen)")
        }
        val rejectedCount = (objectsSeen - validCount).coerceAtLeast(0)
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
                build = sourceBuild ?: 0,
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

    private data class Meta(
        val build: Int?,
        val generatedAtEpochSec: Long,
    )

    private fun parseMeta(reader: JsonReader): Meta {
        if (reader.peek() != JsonToken.BEGIN_OBJECT) {
            reader.skipValue()
            return Meta(null, 0L)
        }
        var build: Int? = null
        var generatedAt = 0L
        reader.beginObject()
        while (reader.hasNext()) {
            when (reader.nextName()) {
                "build" -> build = readStrictIntOrNull(reader)
                "exportDate" -> {
                    val raw = readStrictStringOrNull(reader)
                    if (raw != null) generatedAt = parseIsoEpochSec(raw)
                }

                else -> reader.skipValue()
            }
        }
        reader.endObject()
        return Meta(build, generatedAt)
    }

    private class PickedSpeed(
        val priority: Int,
        val speed: Double,
        val hasCurrent: Boolean = false,
        val hasCarApplicableCurrent: Boolean = false,
    )

    private fun parseObject(reader: JsonReader, out: CandidateBuffer) {
        if (reader.peek() != JsonToken.BEGIN_OBJECT) {
            reader.skipValue()
            return
        }

        var id: Int? = null
        var latRaw: Double? = null
        var lngRaw: Double? = null
        var dirRaw: Int? = null
        var dirType: Int? = null
        var angle: Int? = null
        var distance: Int? = null
        var revDistance: Int? = null
        var hasRevDistance = false
        var rank = 0.0
        var type: Int? = null
        var units = ""
        var bestPriority = 0
        var bestSpeed = 0.0
        var hasCurrentControls = false
        var hasCarApplicableControls = false

        reader.beginObject()
        while (reader.hasNext()) {
            when (reader.nextName()) {
                "id" -> id = readStrictIntOrNull(reader)
                "lat" -> latRaw = readStrictDoubleOrNull(reader)
                "lng" -> lngRaw = readStrictDoubleOrNull(reader)
                "dir" -> dirRaw = readStrictIntOrNull(reader)
                "dirType" -> dirType = readStrictIntOrNull(reader)
                "angle" -> angle = readStrictIntOrNull(reader)
                "distance" -> distance = readDistanceOrNull(reader)
                "revDistance" -> {
                    hasRevDistance = true
                    revDistance = readDistanceOrNull(reader)
                }

                "rank" -> rank = readStrictDoubleOrNull(reader) ?: 0.0
                "type" -> type = readStrictIntOrNull(reader)
                "units" -> units = readStrictStringOrNull(reader) ?: ""
                "speedControls" -> {
                    val picked = parseSpeedControls(reader)
                    if (picked.hasCurrent) hasCurrentControls = true
                    if (picked.hasCarApplicableCurrent) hasCarApplicableControls = true
                    if (picked.priority > bestPriority) {
                        bestPriority = picked.priority
                        bestSpeed = picked.speed
                    }
                }

                else -> reader.skipValue()
            }
        }
        reader.endObject()

        if (id == null || latRaw == null || lngRaw == null || dirRaw == null ||
            dirType == null || angle == null || distance == null || type == null
        ) {
            return
        }
        val resolvedRevDistance = if (hasRevDistance) (revDistance ?: return) else 0
        if (!latRaw.isFinite() || !lngRaw.isFinite()) return
        if (!HazardCatalog.isKnownType(type)) return
        if (rank < MIN_RANK) return
        val isHazard = HazardCatalog.isHazard(type)
        if (isHazard && hasCurrentControls && !hasCarApplicableControls) return

        val speedLong = if (isHazard) {
            if (bestPriority == 0 || !bestSpeed.isFinite() || bestSpeed <= 0.0) {
                0
            } else {
                val converted = if (units == "mph") {
                    Math.round(bestSpeed * MPH_TO_KMH)
                } else {
                    Math.round(bestSpeed)
                }
                if (converted in 1L..MAX_SPEED_LIMIT_KMH.toLong()) converted.toInt() else 0
            }
        } else {
            if (bestPriority == 0 || !bestSpeed.isFinite() || bestSpeed <= 0.0) return
            val converted = if (units == "mph") {
                Math.round(bestSpeed * MPH_TO_KMH)
            } else {
                Math.round(bestSpeed)
            }
            if (converted <= 0L || converted > MAX_SPEED_LIMIT_KMH) return
            converted.toInt()
        }
        if (dirType !in 0..4 || angle !in MIN_ANGLE_DEG..MAX_ANGLE_DEG ||
            distance !in 0..MAX_DISTANCE_M || resolvedRevDistance !in 0..MAX_DISTANCE_M ||
            type !in 0..CameraDatabase.MAX_CAMERA_TYPE
        ) {
            return
        }

        val dirNormalized = ((dirRaw % 360) + 360) % 360
        out.add(
            id = id,
            latFloat = latRaw.toFloat(),
            lngFloat = lngRaw.toFloat(),
            dirShort = dirRaw.toShort(),
            dirNormalized = dirNormalized,
            dirTypeCode = dirType,
            angleDeg = angle,
            distanceM = distance,
            revDistanceM = resolvedRevDistance,
            speedLimitKmh = speedLong,
            type = type,
        )
    }

    private fun parseSpeedControls(reader: JsonReader): PickedSpeed {
        if (reader.peek() != JsonToken.BEGIN_ARRAY) {
            reader.skipValue()
            return PickedSpeed(0, 0.0)
        }

        var bestPriority = 0
        var bestSpeed = 0.0
        var hasCurrent = false
        var hasCarApplicableCurrent = false
        reader.beginArray()
        while (reader.hasNext()) {
            if (reader.peek() != JsonToken.BEGIN_OBJECT) {
                reader.skipValue()
                continue
            }

            var controlType: String? = null
            var speed = 0.0
            var hasVehiclesArray = false
            var vehicleCount = 0
            var hasCar = false

            reader.beginObject()
            while (reader.hasNext()) {
                when (reader.nextName()) {
                    "type" -> controlType = readStrictStringOrNull(reader)
                    "speed" -> speed = readStrictDoubleOrNull(reader) ?: 0.0
                    "vehicles" -> {
                        if (reader.peek() != JsonToken.BEGIN_ARRAY) {
                            reader.skipValue()
                        } else {
                            hasVehiclesArray = true
                            reader.beginArray()
                            while (reader.hasNext()) {
                                if (reader.peek() == JsonToken.STRING) {
                                    val vehicle = reader.nextString()
                                    vehicleCount++
                                    if (vehicle == "car") hasCar = true
                                } else {
                                    reader.skipValue()
                                    vehicleCount++
                                }
                            }
                            reader.endArray()
                        }
                    }

                    else -> reader.skipValue()
                }
            }
            reader.endObject()

            if (controlType != "current") continue
            hasCurrent = true
            val priority = when {
                !hasVehiclesArray || vehicleCount == 0 -> 1
                hasCar -> 2
                else -> 0
            }
            if (priority > 0) hasCarApplicableCurrent = true
            if (priority > bestPriority) {
                bestPriority = priority
                bestSpeed = speed
            }
        }
        reader.endArray()
        return PickedSpeed(bestPriority, bestSpeed, hasCurrent, hasCarApplicableCurrent)
    }

    private fun javaCoordinateShift(build: Int): Float {
        val threeB2 = build * build * 3
        return (Math.sin(build.toDouble()) * Math.cos(threeB2.toDouble()) / 180.0 * 0.2).toFloat()
    }

    private fun parseIsoEpochSec(raw: String): Long {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return 0L
        val epoch = runCatching { Instant.parse(trimmed).epochSecond }.getOrElse {
            runCatching { OffsetDateTime.parse(trimmed).toInstant().epochSecond }.getOrDefault(0L)
        }
        return epoch.coerceAtLeast(0L)
    }

    private fun readDistanceOrNull(reader: JsonReader): Int? {
        if (reader.peek() == JsonToken.NULL) {
            reader.nextNull()
            return 0
        }
        return readStrictIntOrNull(reader)
    }

    private fun readStrictIntOrNull(reader: JsonReader): Int? {
        if (reader.peek() != JsonToken.NUMBER) {
            reader.skipValue()
            return null
        }
        val raw = reader.nextString()
        raw.toIntOrNull()?.let { return it }
        val asDouble = raw.toDoubleOrNull() ?: return null
        if (!asDouble.isFinite() || asDouble != Math.floor(asDouble)) return null
        if (asDouble < Int.MIN_VALUE.toDouble() || asDouble > Int.MAX_VALUE.toDouble()) return null
        return asDouble.toInt()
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

    private fun readStrictStringOrNull(reader: JsonReader): String? {
        if (reader.peek() != JsonToken.STRING) {
            reader.skipValue()
            return null
        }
        return reader.nextString()
    }

    private class CandidateBuffer(private val maxCameras: Int) {
        private var capacity = minOf(512, maxCameras)
        var size: Int = 0
            private set

        var ids = IntArray(capacity)
            private set
        var latFloats = FloatArray(capacity)
            private set
        var lngFloats = FloatArray(capacity)
            private set
        var dirShorts = ShortArray(capacity)
            private set
        var dirNormalized = ShortArray(capacity)
            private set
        var dirTypes = ByteArray(capacity)
            private set
        var anglesDeg = ByteArray(capacity)
            private set
        var distancesM = ShortArray(capacity)
            private set
        var revDistancesM = ShortArray(capacity)
            private set
        var speedLimitsKmh = ByteArray(capacity)
            private set
        var types = ShortArray(capacity)
            private set

        fun add(
            id: Int,
            latFloat: Float,
            lngFloat: Float,
            dirShort: Short,
            dirNormalized: Int,
            dirTypeCode: Int,
            angleDeg: Int,
            distanceM: Int,
            revDistanceM: Int,
            speedLimitKmh: Int,
            type: Int,
        ) {
            if (size >= maxCameras) {
                throw CameraFeedValidationException("Camera count exceeds maximum allowed ($maxCameras)")
            }
            if (size == capacity) grow()
            val i = size++
            ids[i] = id
            latFloats[i] = latFloat
            lngFloats[i] = lngFloat
            dirShorts[i] = dirShort
            this.dirNormalized[i] = dirNormalized.toShort()
            dirTypes[i] = dirTypeCode.toByte()
            anglesDeg[i] = angleDeg.toByte()
            distancesM[i] = distanceM.toShort()
            revDistancesM[i] = revDistanceM.toShort()
            speedLimitsKmh[i] = speedLimitKmh.toByte()
            types[i] = type.toShort()
        }

        private fun grow() {
            val nextCap = minOf(maxCameras, maxOf(capacity * 2, capacity + 1))
            ids = ids.copyOf(nextCap)
            latFloats = latFloats.copyOf(nextCap)
            lngFloats = lngFloats.copyOf(nextCap)
            dirShorts = dirShorts.copyOf(nextCap)
            dirNormalized = dirNormalized.copyOf(nextCap)
            dirTypes = dirTypes.copyOf(nextCap)
            anglesDeg = anglesDeg.copyOf(nextCap)
            distancesM = distancesM.copyOf(nextCap)
            revDistancesM = revDistancesM.copyOf(nextCap)
            speedLimitsKmh = speedLimitsKmh.copyOf(nextCap)
            types = types.copyOf(nextCap)
            capacity = nextCap
        }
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
}
