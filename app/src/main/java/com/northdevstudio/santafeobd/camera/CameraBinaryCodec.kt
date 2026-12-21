package com.northdevstudio.santafeobd.camera

import java.io.InputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.CRC32

class CameraBinaryFormatException(message: String) : Exception(message)

/**
 * Compact flat binary codec (`cameras_v1.bin`) for [CameraDatabase].
 *
 * Layout (big-endian):
 * - Header (28 bytes):
 *   - magic: 4 bytes ("SFCB")
 *   - formatVersion: 2 bytes (Short = 2)
 *   - reserved: 2 bytes (Short = 0)
 *   - build: 4 bytes (Int)
 *   - generatedAtEpochSec: 8 bytes (Long)
 *   - count: 4 bytes (Int)
 *   - payloadCrc32: 4 bytes (Int)
 * - Payload (count * 24 bytes):
 *   - id: Int, latE6: Int, lngE6: Int, dir: Short, dirType: Byte, angleDeg: Byte,
 *     distanceM: Short, revDistanceM: Short, speedLimitKmh: Byte, revSpeedLimitKmh: Byte, type: Short
 */
object CameraBinaryCodec {
    private const val MAGIC = 0x53464342 // "SFCB"
    private const val FORMAT_VERSION: Short = 2
    private const val HEADER_BYTES = 28
    private const val RECORD_BYTES = 24
    private const val MAX_CAMERA_COUNT = 500_000
    private const val MIN_LAT_E6 = -90_000_000
    private const val MAX_LAT_E6 = 90_000_000
    private const val MIN_LNG_E6 = -180_000_000
    private const val MAX_LNG_E6 = 180_000_000

    fun encode(db: CameraDatabase, output: OutputStream) {
        val count = db.size
        if (count > MAX_CAMERA_COUNT) {
            throw CameraBinaryFormatException("Camera count $count exceeds max $MAX_CAMERA_COUNT")
        }

        val payloadBytes = ByteArray(count * RECORD_BYTES)
        val payloadBuf = ByteBuffer.wrap(payloadBytes).order(ByteOrder.BIG_ENDIAN)
        for (i in 0 until count) {
            val angle = db.angleAt(i)
            if (angle !in CameraDatabase.MIN_ANGLE_DEG..CameraDatabase.MAX_ANGLE_DEG) {
                throw CameraBinaryFormatException("Out-of-range angle $angle at record $i")
            }
            payloadBuf.putInt(db.ids[i])
            payloadBuf.putInt(db.latE6[i])
            payloadBuf.putInt(db.lngE6[i])
            payloadBuf.putShort(db.dirs[i])
            payloadBuf.put(db.dirTypes[i])
            payloadBuf.put(db.anglesDeg[i])
            payloadBuf.putShort(db.distancesM[i])
            payloadBuf.putShort(db.revDistancesM[i])
            payloadBuf.put(db.speedLimitsKmh[i])
            payloadBuf.put(db.revSpeedLimitsKmh[i])
            payloadBuf.putShort(db.types[i])
        }

        val crc = CRC32().apply { update(payloadBytes) }.value.toInt()
        val headerBuf = ByteBuffer.allocate(HEADER_BYTES).order(ByteOrder.BIG_ENDIAN).apply {
            putInt(MAGIC)
            putShort(FORMAT_VERSION)
            putShort(0)
            putInt(db.meta.build)
            putLong(db.meta.generatedAtEpochSec)
            putInt(count)
            putInt(crc)
        }

        output.write(headerBuf.array())
        output.write(payloadBytes)
    }

    fun decode(input: InputStream): CameraDatabase {
        val maxBytes = HEADER_BYTES + MAX_CAMERA_COUNT * RECORD_BYTES
        val raw = readBounded(input, maxBytes + 1)
        if (raw.size > maxBytes) {
            throw CameraBinaryFormatException("Binary camera cache exceeds maximum allowed size")
        }
        if (raw.size < HEADER_BYTES) {
            throw CameraBinaryFormatException("Truncated header: expected $HEADER_BYTES bytes, got ${raw.size}")
        }

        val buf = ByteBuffer.wrap(raw).order(ByteOrder.BIG_ENDIAN)
        val magic = buf.int
        if (magic != MAGIC) {
            throw CameraBinaryFormatException("Invalid magic header: 0x${magic.toUInt().toString(16)}")
        }
        val version = buf.short
        if (version != FORMAT_VERSION) {
            throw CameraBinaryFormatException("Unsupported binary format version: $version")
        }
        buf.short // reserved
        val build = buf.int
        val generatedAtEpochSec = buf.long
        val count = buf.int
        val expectedCrc = buf.int

        if (count < 0 || count > MAX_CAMERA_COUNT) {
            throw CameraBinaryFormatException("Invalid camera count: $count")
        }

        val expectedSize = HEADER_BYTES + count * RECORD_BYTES
        if (raw.size != expectedSize) {
            throw CameraBinaryFormatException(
                "Payload size mismatch: expected $expectedSize bytes for $count cameras, got ${raw.size}",
            )
        }

        val actualCrc = CRC32().apply {
            update(raw, HEADER_BYTES, raw.size - HEADER_BYTES)
        }.value.toInt()
        if (actualCrc != expectedCrc) {
            throw CameraBinaryFormatException("CRC32 mismatch in camera cache")
        }

        val ids = IntArray(count)
        val latE6 = IntArray(count)
        val lngE6 = IntArray(count)
        val dirs = ShortArray(count)
        val dirTypes = ByteArray(count)
        val anglesDeg = ByteArray(count)
        val distancesM = ShortArray(count)
        val revDistancesM = ShortArray(count)
        val speedLimitsKmh = ByteArray(count)
        val revSpeedLimitsKmh = ByteArray(count)
        val types = ShortArray(count)

        for (i in 0 until count) {
            val id = buf.int
            val lat = buf.int
            val lng = buf.int
            val dir = buf.short
            val dirType = buf.get()
            val angle = buf.get()
            val distance = buf.short
            val revDistance = buf.short
            val speedLimit = buf.get()
            val revSpeedLimit = buf.get()
            val type = buf.short

            if (lat !in MIN_LAT_E6..MAX_LAT_E6 || lng !in MIN_LNG_E6..MAX_LNG_E6) {
                throw CameraBinaryFormatException("Out-of-range coordinates at record $i")
            }
            val dirTypeCode = dirType.toInt() and 0xFF
            if (CameraDirType.fromCode(dirTypeCode) == null) {
                throw CameraBinaryFormatException("Unknown dirType $dirTypeCode at record $i")
            }
            val angleValue = angle.toInt() and 0xFF
            if (angleValue !in CameraDatabase.MIN_ANGLE_DEG..CameraDatabase.MAX_ANGLE_DEG) {
                throw CameraBinaryFormatException("Out-of-range angle $angleValue at record $i")
            }
            if (distance !in 0..CameraDatabase.MAX_DISTANCE_M ||
                revDistance !in 0..CameraDatabase.MAX_DISTANCE_M
            ) {
                throw CameraBinaryFormatException("Out-of-range distance at record $i")
            }
            if (type !in 0..CameraDatabase.MAX_CAMERA_TYPE) {
                throw CameraBinaryFormatException("Out-of-range type $type at record $i")
            }

            ids[i] = id
            latE6[i] = lat
            lngE6[i] = lng
            dirs[i] = CameraDatabase.normalizeDegrees(dir.toInt()).toShort()
            dirTypes[i] = dirType
            anglesDeg[i] = angle
            distancesM[i] = distance
            revDistancesM[i] = revDistance
            speedLimitsKmh[i] = speedLimit
            revSpeedLimitsKmh[i] = revSpeedLimit
            types[i] = type
        }

        return CameraDatabase(
            meta = CameraDatabaseMeta(
                schemaVersion = CameraDatabaseMeta.CURRENT_SCHEMA_VERSION,
                build = build,
                generatedAtEpochSec = generatedAtEpochSec,
            ),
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

    private fun readBounded(input: InputStream, limit: Int): ByteArray {
        val chunks = ArrayList<ByteArray>()
        val buffer = ByteArray(8192)
        var total = 0
        while (total < limit) {
            val toRead = minOf(buffer.size, limit - total)
            val read = input.read(buffer, 0, toRead)
            if (read <= 0) break
            chunks.add(buffer.copyOf(read))
            total += read
        }
        val result = ByteArray(total)
        var offset = 0
        for (chunk in chunks) {
            System.arraycopy(chunk, 0, result, offset, chunk.size)
            offset += chunk.size
        }
        return result
    }
}
