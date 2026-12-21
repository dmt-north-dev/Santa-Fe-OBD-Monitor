package com.northdevstudio.santafeobd.camera

import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class CameraFeedParserTest {

    @Test
    fun `parses valid santafe-cameras v1 feed with all fields, angle bounds, and unknown extra fields`() {
        val json = """
            {
              "schemaVersion": "santafe-cameras/v1",
              "build": 4237,
              "generatedAt": "2026-12-19T12:00:00Z",
              "extraHeader": { "nested": [1, 2, 3] },
              "cameras": [
                {
                  "id": 1001,
                  "lat": 55.751244,
                  "lng": 37.618423,
                  "dir": 90,
                  "dirType": 1,
                  "angle": 2,
                  "distance": 450,
                  "revDistance": 0,
                  "speedLimit": 60,
                  "revSpeedLimit": 0,
                  "type": 1,
                  "futureTag": "ignored"
                },
                {
                  "id": 1002,
                  "lat": -33.86882,
                  "lng": 151.20929,
                  "dir": 360,
                  "dirType": 2,
                  "angle": 160,
                  "distance": 500,
                  "revDistance": 400,
                  "speedLimit": 80,
                  "revSpeedLimit": 90,
                  "type": 3
                },
                {
                  "id": 1003,
                  "lat": 59.93428,
                  "lng": 30.3351,
                  "dirType": 0,
                  "speedLimit": 40
                }
              ]
            }
        """.trimIndent()

        val result = CameraFeedParser.parse(json.byteInputStream())

        assertEquals(3, result.validCount)
        assertEquals(0, result.rejectedCount)
        assertEquals(1, result.database.meta.schemaVersion)
        assertEquals(4237, result.database.meta.build)
        assertEquals(1_797_681_600L, result.database.meta.generatedAtEpochSec)

        val cam0 = result.database.recordAt(0)
        assertEquals(1001, cam0.id)
        assertEquals(55.751244, cam0.lat, 1e-6)
        assertEquals(37.618423, cam0.lng, 1e-6)
        assertEquals(90, cam0.dir)
        assertEquals(CameraDirType.FRONT, cam0.dirType)
        assertEquals(2, cam0.angleDeg)
        assertEquals(450, cam0.distanceM)
        assertEquals(60, cam0.speedLimitKmh)
        assertEquals(1, cam0.type)

        val cam1 = result.database.recordAt(1)
        assertEquals(1002, cam1.id)
        assertEquals(0, cam1.dir) // 360 normalized to 0
        assertEquals(CameraDirType.BIDIRECTIONAL, cam1.dirType)
        assertEquals(160, cam1.angleDeg)
        assertEquals(400, cam1.revDistanceM)
        assertEquals(90, cam1.revSpeedLimitKmh)

        val cam2 = result.database.recordAt(2)
        assertEquals(1003, cam2.id)
        assertEquals(CameraDirType.OMNI, cam2.dirType)
        assertEquals(0, cam2.dir)
        assertEquals(CameraDatabase.DEFAULT_ANGLE_DEG, cam2.angleDeg)
        assertEquals(40, cam2.speedLimitKmh)
        assertEquals(1, cam2.type)
    }

    @Test
    fun `accepts numeric schemaVersion 1 and epoch seconds generatedAt`() {
        val json = """
            {
              "schemaVersion": 1,
              "build": 10,
              "generatedAt": 1766150400,
              "cameras": [
                {"id": 1, "lat": 55.75, "lng": 37.61, "dir": 0, "dirType": 1, "angle": 30, "distance": 400, "speedLimit": 60}
              ]
            }
        """.trimIndent()

        val result = CameraFeedParser.parse(json.byteInputStream())
        assertEquals(1, result.validCount)
        assertEquals(10, result.database.meta.build)
        assertEquals(1_766_150_400L, result.database.meta.generatedAtEpochSec)
    }

    @Test
    fun `accepts high hazard type codes up to MAX_CAMERA_TYPE from santafe-cameras v1`() {
        val json = """
            {
              "schemaVersion": "santafe-cameras/v1",
              "build": 1,
              "cameras": [
                {"id": 1, "lat": 55.75, "lng": 37.61, "dir": 0, "dirType": 1, "angle": 30, "distance": 400, "speedLimit": 60, "type": 701},
                {"id": 2, "lat": 55.75, "lng": 37.62, "dir": 0, "dirType": 1, "angle": 30, "distance": 400, "speedLimit": 60, "type": 714},
                {"id": 3, "lat": 55.75, "lng": 37.63, "dir": 0, "dirType": 1, "angle": 30, "distance": 400, "speedLimit": 60, "type": 32767}
              ]
            }
        """.trimIndent()

        val result = CameraFeedParser.parse(json.byteInputStream())
        assertEquals(3, result.validCount)
        assertEquals(0, result.rejectedCount)
        assertEquals(701, result.database.recordAt(0).type)
        assertEquals(714, result.database.recordAt(1).type)
        assertEquals(CameraDatabase.MAX_CAMERA_TYPE, result.database.recordAt(2).type)
    }

    @Test
    fun `rejects zero-camera feed and unsupported schemaVersion`() {
        val emptyFeed = """{"schemaVersion":"santafe-cameras/v1","build":1,"cameras":[]}"""
        assertThrows(CameraFeedValidationException::class.java) {
            CameraFeedParser.parse(emptyFeed.byteInputStream())
        }

        val badVersion = """{"schemaVersion":"santafe-cameras/v2","build":1,"cameras":[{"id":1,"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":30,"speedLimit":60}]}"""
        assertThrows(CameraFeedValidationException::class.java) {
            CameraFeedParser.parse(badVersion.byteInputStream())
        }

        val missingVersion = """{"build":1,"cameras":[{"id":1,"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":30,"speedLimit":60}]}"""
        assertThrows(CameraFeedValidationException::class.java) {
            CameraFeedParser.parse(missingVersion.byteInputStream())
        }
    }

    @Test
    fun `rejects records with invalid angle, lat, lng, dir, dirType, speedLimit, distance, or type`() {
        val validRecords = (1..100).joinToString(",") { id ->
            """{"id":$id,"lat":55.75,"lng":37.61,"dir":45,"dirType":1,"angle":30,"distance":400,"speedLimit":60,"type":1}"""
        }
        val badRecords = listOf(
            """{"id":201,"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":1,"speedLimit":60}""",
            """{"id":202,"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":161,"speedLimit":60}""",
            """{"id":203,"lat":90.5,"lng":37.61,"dir":0,"dirType":1,"angle":30,"speedLimit":60}""",
            """{"id":204,"lat":55.75,"lng":-181.0,"dir":0,"dirType":1,"angle":30,"speedLimit":60}""",
            """{"id":205,"lat":55.75,"lng":37.61,"dir":-1,"dirType":1,"angle":30,"speedLimit":60}""",
            """{"id":206,"lat":55.75,"lng":37.61,"dir":361,"dirType":1,"angle":30,"speedLimit":60}""",
            """{"id":207,"lat":55.75,"lng":37.61,"dir":0,"dirType":5,"angle":30,"speedLimit":60}""",
            """{"id":208,"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":30,"speedLimit":256}""",
            """{"id":209,"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":30,"distance":30001,"speedLimit":60}""",
            """{"id":210,"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":30,"speedLimit":60,"type":32768}""",
        ).joinToString(",")

        val json = """{"schemaVersion":1,"build":5,"cameras":[$validRecords,$badRecords]}"""
        // 100 valid + 10 invalid = 9.09% rejected (< 10%) -> accepted with all 10 bad filtered out
        val result = CameraFeedParser.parse(json.byteInputStream())
        assertEquals(100, result.validCount)
        assertEquals(10, result.rejectedCount)
        assertEquals(100, result.database.size)
    }

    @Test
    fun `enforces acceptance threshold of at least 500 valid cameras or rejection ratio strictly below 10 percent`() {
        fun buildFeed(valid: Int, invalid: Int): String {
            val parts = ArrayList<String>(valid + invalid)
            repeat(valid) { idx ->
                parts.add("""{"id":${idx + 1},"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":30,"speedLimit":60}""")
            }
            repeat(invalid) { idx ->
                parts.add("""{"id":${10_000 + idx},"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":200,"speedLimit":60}""")
            }
            return """{"schemaVersion":1,"build":1,"cameras":[${parts.joinToString(",")}]}"""
        }

        // 9 valid + 1 invalid = 10% rejected (NOT < 10%) and < 500 valid -> REJECTED
        assertThrows(CameraFeedValidationException::class.java) {
            CameraFeedParser.parse(buildFeed(valid = 9, invalid = 1).byteInputStream())
        }

        // 10 valid + 1 invalid = 9.09% rejected (< 10%) -> ACCEPTED
        val smallAccepted = CameraFeedParser.parse(buildFeed(valid = 10, invalid = 1).byteInputStream())
        assertEquals(10, smallAccepted.validCount)
        assertEquals(1, smallAccepted.rejectedCount)

        // 500 valid + 100 invalid = 16.7% rejected (>= 10%), but valid >= 500 -> ACCEPTED
        val largeAccepted = CameraFeedParser.parse(buildFeed(valid = 500, invalid = 100).byteInputStream())
        assertEquals(500, largeAccepted.validCount)
        assertEquals(100, largeAccepted.rejectedCount)
    }

    @Test
    fun `rejects malformed JSON, trailing garbage, truncated stream, and mid-stream IO cut`() {
        val malformed = """{"schemaVersion":1,"cameras":[{"id":1,"lat":55.75,,}]}"""
        assertThrows(CameraFeedParseException::class.java) {
            CameraFeedParser.parse(malformed.byteInputStream())
        }

        val trailingGarbage = """{"schemaVersion":1,"cameras":[{"id":1,"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":30,"speedLimit":60}]} JUNK"""
        assertThrows(CameraFeedParseException::class.java) {
            CameraFeedParser.parse(trailingGarbage.byteInputStream())
        }

        val truncated = """{"schemaVersion":1,"cameras":[{"id":1,"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":30"""
        assertThrows(CameraFeedParseException::class.java) {
            CameraFeedParser.parse(truncated.byteInputStream())
        }

        val cutStream = object : InputStream() {
            private val prefix = """{"schemaVersion":1,"cameras":[{"id":1,"lat":55.75,""".toByteArray()
            private var pos = 0
            override fun read(): Int {
                if (pos < prefix.size) return prefix[pos++].toInt() and 0xFF
                throw IOException("Connection reset by peer")
            }
        }
        assertThrows(CameraFeedParseException::class.java) {
            CameraFeedParser.parse(cutStream)
        }
    }

    @Test
    fun `rejects feed exceeding maxBytes size limit`() {
        val records = (1..30).joinToString(",") { id ->
            """{"id":$id,"lat":55.75,"lng":37.61,"dir":0,"dirType":1,"angle":30,"speedLimit":60}"""
        }
        val json = """{"schemaVersion":1,"build":1,"cameras":[$records]}""".toByteArray()

        assertThrows(CameraFeedTooLargeException::class.java) {
            CameraFeedParser.parse(
                ByteArrayInputStream(json),
                CameraFeedParseConfig(maxBytes = 512L),
            )
        }
    }
}
