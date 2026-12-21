package com.northdevstudio.santafeobd.camera

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.CRC32
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class CameraBinaryCodecTest {

    @Test
    fun `round-trips metadata, angle (2-160), and all camera fields including negative coords and dir types`() {
        val meta = CameraDatabaseMeta(
            schemaVersion = 1,
            build = 20261219,
            generatedAtEpochSec = 1_766_150_400L,
        )
        val records = listOf(
            CameraRecord(
                id = 10042,
                lat = 55.751244,
                lng = 37.618423,
                dir = 90,
                dirType = CameraDirType.FRONT,
                angleDeg = 20,
                distanceM = 450,
                revDistanceM = 0,
                speedLimitKmh = 60,
                revSpeedLimitKmh = 0,
                type = 1,
            ),
            CameraRecord(
                id = 20099,
                lat = -33.868820,
                lng = -151.209290,
                dir = -10,
                dirType = CameraDirType.BIDIRECTIONAL,
                angleDeg = 135,
                distanceM = 600,
                revDistanceM = 520,
                speedLimitKmh = 90,
                revSpeedLimitKmh = 110,
                type = 3,
            ),
            CameraRecord(
                id = 30001,
                lat = 68.958524,
                lng = 33.082660,
                dir = 359,
                dirType = CameraDirType.FRONT_AND_REAR,
                angleDeg = 2,
                distanceM = 300,
                revDistanceM = 250,
                speedLimitKmh = 40,
                revSpeedLimitKmh = 0,
                type = 2,
            ),
            CameraRecord(
                id = 40002,
                lat = 59.934280,
                lng = 30.335099,
                dir = 0,
                dirType = CameraDirType.OMNI,
                angleDeg = 160,
                distanceM = 200,
                revDistanceM = 0,
                speedLimitKmh = 0,
                revSpeedLimitKmh = 255,
                type = 12,
            ),
            CameraRecord(
                id = 50003,
                lat = 55.008353,
                lng = 82.935733,
                dir = 180,
                dirType = CameraDirType.REAR,
                angleDeg = 45,
                distanceM = 150,
                revDistanceM = 350,
                speedLimitKmh = 60,
                revSpeedLimitKmh = 60,
                type = 7,
            ),
        )
        val sourceDb = CameraDatabase.fromRecords(records, meta)

        val out = ByteArrayOutputStream()
        CameraBinaryCodec.encode(sourceDb, out)
        val decoded = CameraBinaryCodec.decode(ByteArrayInputStream(out.toByteArray()))

        assertEquals(meta, decoded.meta)
        assertEquals(records.size, decoded.size)

        val rec0 = decoded.recordAt(0)
        assertEquals(10042, rec0.id)
        assertEquals(55.751244, rec0.lat, 1e-6)
        assertEquals(37.618423, rec0.lng, 1e-6)
        assertEquals(90, rec0.dir)
        assertEquals(CameraDirType.FRONT, rec0.dirType)
        assertEquals(20, rec0.angleDeg)
        assertEquals(450, rec0.distanceM)
        assertEquals(0, rec0.revDistanceM)
        assertEquals(60, rec0.speedLimitKmh)
        assertEquals(0, rec0.revSpeedLimitKmh)
        assertEquals(1, rec0.type)

        val rec1 = decoded.recordAt(1)
        assertEquals(20099, rec1.id)
        assertEquals(-33.868820, rec1.lat, 1e-6)
        assertEquals(-151.209290, rec1.lng, 1e-6)
        assertEquals(350, rec1.dir)
        assertEquals(CameraDirType.BIDIRECTIONAL, rec1.dirType)
        assertEquals(135, rec1.angleDeg)
        assertEquals(600, rec1.distanceM)
        assertEquals(520, rec1.revDistanceM)
        assertEquals(90, rec1.speedLimitKmh)
        assertEquals(110, rec1.revSpeedLimitKmh)
        assertEquals(3, rec1.type)

        assertEquals(2, decoded.recordAt(2).angleDeg)
        assertEquals(160, decoded.recordAt(3).angleDeg)
        assertEquals(45, decoded.recordAt(4).angleDeg)
        assertEquals(255, decoded.recordAt(3).revSpeedLimitKmh)
        assertEquals(350, decoded.recordAt(4).revDistanceM)
    }

    @Test
    fun `round-trips hazard type codes above 255`() {
        val records = listOf(17, 64, 107, 255, 256, 701, 714).mapIndexed { i, type ->
            CameraRecord(
                id = 700 + i,
                lat = 55.75,
                lng = 37.61,
                dir = 90,
                dirType = CameraDirType.FRONT,
                angleDeg = 30,
                distanceM = 300,
                speedLimitKmh = 0,
                type = type,
            )
        }
        val sourceDb = CameraDatabase.fromRecords(records)

        val out = ByteArrayOutputStream()
        CameraBinaryCodec.encode(sourceDb, out)
        val decoded = CameraBinaryCodec.decode(ByteArrayInputStream(out.toByteArray()))

        assertEquals(records.map { it.type }, (0 until decoded.size).map { decoded.typeAt(it) })
    }

    @Test
    fun `round-trips empty camera database`() {
        val empty = CameraDatabase.empty(CameraDatabaseMeta(schemaVersion = 1, build = 7, generatedAtEpochSec = 100L))
        val out = ByteArrayOutputStream()
        CameraBinaryCodec.encode(empty, out)

        val decoded = CameraBinaryCodec.decode(ByteArrayInputStream(out.toByteArray()))
        assertEquals(0, decoded.size)
        assertEquals(7, decoded.meta.build)
        assertEquals(100L, decoded.meta.generatedAtEpochSec)
    }

    @Test
    fun `rejects out-of-range angle, corrupted magic, version, CRC mismatch, and truncated payloads`() {
        assertThrows(IllegalArgumentException::class.java) {
            CameraDatabase.fromRecords(
                listOf(
                    CameraRecord(id = 1, lat = 55.75, lng = 37.61, dir = 0, dirType = CameraDirType.FRONT, angleDeg = 1, distanceM = 400, speedLimitKmh = 60),
                ),
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            CameraDatabase.fromRecords(
                listOf(
                    CameraRecord(id = 1, lat = 55.75, lng = 37.61, dir = 0, dirType = CameraDirType.FRONT, angleDeg = 161, distanceM = 400, speedLimitKmh = 60),
                ),
            )
        }

        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 1,
                    lat = 55.75,
                    lng = 37.61,
                    dir = 45,
                    dirType = CameraDirType.FRONT,
                    angleDeg = 35,
                    distanceM = 400,
                    speedLimitKmh = 60,
                ),
            ),
            CameraDatabaseMeta(schemaVersion = 1, build = 42, generatedAtEpochSec = 999L),
        )
        val out = ByteArrayOutputStream()
        CameraBinaryCodec.encode(db, out)
        val validBytes = out.toByteArray()

        val badMagic = validBytes.copyOf().apply { this[0] = 'X'.code.toByte() }
        assertThrows(CameraBinaryFormatException::class.java) {
            CameraBinaryCodec.decode(ByteArrayInputStream(badMagic))
        }

        val badVersion = validBytes.copyOf().apply { this[5] = 99 }
        assertThrows(CameraBinaryFormatException::class.java) {
            CameraBinaryCodec.decode(ByteArrayInputStream(badVersion))
        }

        val badCrc = validBytes.copyOf().apply { this[lastIndex] = (this[lastIndex].toInt() xor 0xFF).toByte() }
        assertThrows(CameraBinaryFormatException::class.java) {
            CameraBinaryCodec.decode(ByteArrayInputStream(badCrc))
        }

        val truncated = validBytes.copyOf(validBytes.size - 3)
        assertThrows(CameraBinaryFormatException::class.java) {
            CameraBinaryCodec.decode(ByteArrayInputStream(truncated))
        }

        val extraTrailing = validBytes + byteArrayOf(0x01)
        assertThrows(CameraBinaryFormatException::class.java) {
            CameraBinaryCodec.decode(ByteArrayInputStream(extraTrailing))
        }

        // Valid CRC but illegal angle=170 in payload byte offset (28 header + 15 record offset)
        val badAngleBytes = validBytes.copyOf()
        badAngleBytes[28 + 15] = 170.toByte()
        val newCrc = CRC32().apply { update(badAngleBytes, 28, badAngleBytes.size - 28) }.value.toInt()
        ByteBuffer.wrap(badAngleBytes, 24, 4).order(ByteOrder.BIG_ENDIAN).putInt(newCrc)
        assertThrows(CameraBinaryFormatException::class.java) {
            CameraBinaryCodec.decode(ByteArrayInputStream(badAngleBytes))
        }

        // Valid CRC but negative distance (-1) at record offset 16
        val negativeDistanceBytes = validBytes.copyOf()
        ByteBuffer.wrap(negativeDistanceBytes, 28 + 16, 2).order(ByteOrder.BIG_ENDIAN).putShort((-1).toShort())
        val negativeDistanceCrc = CRC32().apply {
            update(negativeDistanceBytes, 28, negativeDistanceBytes.size - 28)
        }.value.toInt()
        ByteBuffer.wrap(negativeDistanceBytes, 24, 4).order(ByteOrder.BIG_ENDIAN).putInt(negativeDistanceCrc)
        assertThrows(CameraBinaryFormatException::class.java) {
            CameraBinaryCodec.decode(ByteArrayInputStream(negativeDistanceBytes))
        }

        // Valid CRC but revDistance above MAX_DISTANCE_M (30001) at record offset 18
        val oversizedDistanceBytes = validBytes.copyOf()
        ByteBuffer.wrap(oversizedDistanceBytes, 28 + 18, 2).order(ByteOrder.BIG_ENDIAN).putShort(30_001.toShort())
        val oversizedDistanceCrc = CRC32().apply {
            update(oversizedDistanceBytes, 28, oversizedDistanceBytes.size - 28)
        }.value.toInt()
        ByteBuffer.wrap(oversizedDistanceBytes, 24, 4).order(ByteOrder.BIG_ENDIAN).putInt(oversizedDistanceCrc)
        assertThrows(CameraBinaryFormatException::class.java) {
            CameraBinaryCodec.decode(ByteArrayInputStream(oversizedDistanceBytes))
        }
    }

    @Test
    fun `encodes 35k cameras within 850 KB footprint and decodes accurately`() {
        val count = 35_000
        val ids = IntArray(count) { it + 1 }
        val latE6 = IntArray(count) { 55_000_000 + (it % 1000) * 100 }
        val lngE6 = IntArray(count) { 37_000_000 + (it / 1000) * 100 }
        val dirs = ShortArray(count) { (it % 360).toShort() }
        val dirTypes = ByteArray(count) { (it % 5).toByte() }
        val angles = ByteArray(count) { (15 + (it % 120)).toByte() }
        val distances = ShortArray(count) { 450.toShort() }
        val revDistances = ShortArray(count) { 200.toShort() }
        val speedLimits = ByteArray(count) { 60.toByte() }
        val revSpeedLimits = ByteArray(count) { 0.toByte() }
        val types = ShortArray(count) { 1.toShort() }

        val bigDb = CameraDatabase(
            meta = CameraDatabaseMeta(schemaVersion = 1, build = 4237, generatedAtEpochSec = 1_766_150_400L),
            ids = ids,
            latE6 = latE6,
            lngE6 = lngE6,
            dirs = dirs,
            dirTypes = dirTypes,
            anglesDeg = angles,
            distancesM = distances,
            revDistancesM = revDistances,
            speedLimitsKmh = speedLimits,
            revSpeedLimitsKmh = revSpeedLimits,
            types = types,
        )

        val out = ByteArrayOutputStream()
        CameraBinaryCodec.encode(bigDb, out)
        val bytes = out.toByteArray()

        assertTrue("Expected < 850 KB for 35k cameras, got ${bytes.size} bytes", bytes.size < 850_000)

        val decoded = CameraBinaryCodec.decode(ByteArrayInputStream(bytes))
        assertEquals(count, decoded.size)
        assertEquals(35_000, decoded.ids[34_999])
        assertEquals(55.099900, decoded.latAt(34_999), 1e-6)
        assertEquals(37.003400, decoded.lngAt(34_999), 1e-6)
        assertEquals(15 + (34_999 % 120), decoded.angleAt(34_999))
    }
}
