package com.northdevstudio.santafeobd.camera

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class RadarBaseFeedParserTest {

    @Test
    fun `converts real RadarBase objects with float32 coordinate deobfuscation`() {
        val json = """
            {"meta":{"ver":"3.0","build":4237,"exportDate":"2019-10-25T16:45:00.002Z"},"objects":[
            {"id":2,"lat":54.98206,"lng":37.28391,"type":1,"dirType":1,"dir":230,"distance":600,"revDistance":250,"angle":12,"rank":0,"speedControls":[{"speed":90,"from":[],"to":[],"weekdays":[],"months":[],"vehicles":[],"type":"current"}],"units":"kph","isNewbie":false,"avgSpeedType":"unknown"},
            {"id":4,"lat":54.50817,"lng":55.78729,"type":1,"dirType":3,"dir":307,"distance":500,"revDistance":250,"angle":16,"rank":0,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}],"units":"kph"}
            ]}
        """.trimIndent()

        val result = RadarBaseFeedParser.parse(json.byteInputStream())

        assertEquals(2, result.validCount)
        assertEquals(0, result.rejectedCount)
        assertEquals(4237, result.database.meta.build)
        assertEquals(1_572_021_900L, result.database.meta.generatedAtEpochSec)

        val cam0 = result.database.recordAt(0)
        assertEquals(2, cam0.id)
        assertEquals(55.175537, cam0.lat, 1e-6)
        assertEquals(37.477386, cam0.lng, 1e-6)
        assertEquals(230, cam0.dir)
        assertEquals(CameraDirType.FRONT, cam0.dirType)
        assertEquals(12, cam0.angleDeg)
        assertEquals(600, cam0.distanceM)
        assertEquals(250, cam0.revDistanceM)
        assertEquals(90, cam0.speedLimitKmh)
        assertEquals(90, cam0.revSpeedLimitKmh)
        assertEquals(1, cam0.type)

        val cam1 = result.database.recordAt(1)
        assertEquals(4, cam1.id)
        assertEquals(54.726898, cam1.lat, 1e-6)
        assertEquals(56.006016, cam1.lng, 1e-6)
        assertEquals(307, cam1.dir)
        assertEquals(CameraDirType.REAR, cam1.dirType)
        assertEquals(60, cam1.speedLimitKmh)
    }

    @Test
    fun `filters types, rank, vehicles, average controls, mph, bounds and duplicates`() {
        val json = """
            {"objects":[
            {"id":10,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":600,"revDistance":100,"angle":30,"rank":-1.5,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}],"units":"kph"},
            {"id":11,"lat":55.75,"lng":37.61,"type":17,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}],"units":"kph"},
            {"id":12,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":600,"angle":30,"rank":-2,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}],"units":"kph"},
            {"id":13,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":50,"vehicles":["bike"],"type":"current"}],"units":"kph"},
            {"id":14,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":50,"vehicles":["bike"],"type":"current"},{"speed":80,"vehicles":["car"],"type":"current"}],"units":"kph"},
            {"id":15,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":70,"vehicles":[],"type":"current"},{"speed":100,"vehicles":[],"type":"average"}],"units":"kph"},
            {"id":16,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}],"units":"mph"},
            {"id":17,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":600,"angle":1,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}],"units":"kph"},
            {"id":10,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}],"units":"kph"},
            {"id":19,"lat":55.75,"lng":37.61,"type":1,"dirType":5,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}],"units":"kph"}
            ]}
        """.trimIndent()

        val result = RadarBaseFeedParser.parse(
            json.byteInputStream(),
            CameraFeedParseConfig(minValidCameras = 1),
        )

        assertEquals(4, result.validCount)
        assertEquals(6, result.rejectedCount)
        assertEquals(0, result.database.meta.build)
        assertEquals(0L, result.database.meta.generatedAtEpochSec)

        val byId = (0 until result.database.size)
            .map { result.database.recordAt(it) }
            .associateBy { it.id }
        assertEquals(setOf(10, 14, 15, 16), byId.keys)
        assertEquals(60, byId.getValue(10).speedLimitKmh)
        assertEquals(80, byId.getValue(14).speedLimitKmh)
        assertEquals(70, byId.getValue(15).speedLimitKmh)
        assertEquals(97, byId.getValue(16).speedLimitKmh)
        assertEquals(100, byId.getValue(10).revDistanceM)
    }

    @Test
    fun `matches RadarBase URLs and sniffs feed prefixes`() {
        assertTrue(RadarBaseFeedParser.matchesFeedUrl("https://radarbase.info/export/cache/RU/main.json"))
        assertTrue(RadarBaseFeedParser.matchesFeedUrl("https://radarbase.info/export/cache/RU/main.json.gz"))
        assertTrue(RadarBaseFeedParser.matchesFeedUrl("https://dev.radarbase.info/export/cache/UA/main.json"))
        assertTrue(RadarBaseFeedParser.matchesFeedUrl("https://dev.radarbase.info/export/cache/UA/main.json.gz"))
        assertTrue(RadarBaseFeedParser.matchesFeedUrl("https://radarbase.info/export/cache/RU/main_extended.json"))
        assertTrue(RadarBaseFeedParser.matchesFeedUrl("https://radarbase.info/export/cache/RU/main_extended.json.gz"))
        assertTrue(RadarBaseFeedParser.matchesFeedUrl("https://dev.radarbase.info/export/cache/UA/main_extended.json.gz"))
        assertFalse(RadarBaseFeedParser.matchesFeedUrl("https://example.com/export/cache/RU/main_extended.json"))
        assertFalse(RadarBaseFeedParser.matchesFeedUrl("https://radarbase.info/export/cache/RU/extended.json"))
        assertEquals(
            "https://radarbase.info/export/cache/RU/main_extended.json.gz",
            CameraDbUpdater.DEFAULT_RADARBASE_FEED_URL,
        )
        assertFalse(RadarBaseFeedParser.matchesFeedUrl("https://example.com/export/cache/RU/main.json"))
        assertFalse(RadarBaseFeedParser.matchesFeedUrl("https://radarbase.info/export/cache/RU/other.json"))

        assertTrue(RadarBaseFeedParser.looksLikeFeedPrefix("""{"meta":{"build":1},"objects":["""))
        assertTrue(RadarBaseFeedParser.looksLikeFeedPrefix("""{"objects":["""))
        assertFalse(RadarBaseFeedParser.looksLikeFeedPrefix("""{"schemaVersion":"santafe-cameras/v1","cameras":["""))
        assertFalse(RadarBaseFeedParser.looksLikeFeedPrefix("not json"))
    }

    @Test
    fun `null distance fields are treated as zero instead of rejecting the camera`() {
        val json = """
            {"meta":{"build":1},"objects":[
            {"id":21,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":null,"revDistance":null,"angle":30,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}],"units":"kph"},
            {"id":22,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":600,"revDistance":null,"angle":30,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}],"units":"kph"}
            ]}
        """.trimIndent()

        val result = RadarBaseFeedParser.parse(json.byteInputStream())

        assertEquals(2, result.validCount)
        assertEquals(0, result.rejectedCount)
        val byId = (0 until result.database.size)
            .map { result.database.recordAt(it) }
            .associateBy { it.id }
        assertEquals(0, byId.getValue(21).distanceM)
        assertEquals(0, byId.getValue(21).revDistanceM)
        assertEquals(600, byId.getValue(22).distanceM)
        assertEquals(0, byId.getValue(22).revDistanceM)
    }

    @Test
    fun `accepts known hazards without limits and rejects unknown or non-car-only controls`() {
        val json = """
            {"objects":[
            {"id":30,"lat":55.75,"lng":37.61,"type":3,"dirType":1,"dir":90,"distance":600,"angle":30,"units":"kph"},
            {"id":31,"lat":55.75,"lng":37.61,"type":5,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[],"units":"kph"},
            {"id":32,"lat":55.75,"lng":37.61,"type":105,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":60,"vehicles":["truck"],"type":"current"}],"units":"kph"},
            {"id":33,"lat":55.75,"lng":37.61,"type":2,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":60,"vehicles":["car"],"type":"current"}],"units":"kph"},
            {"id":34,"lat":55.75,"lng":37.61,"type":17,"dirType":1,"dir":90,"distance":600,"angle":30,"units":"kph"},
            {"id":35,"lat":55.75,"lng":37.61,"type":999,"dirType":1,"dir":90,"distance":600,"angle":30,"units":"kph"},
            {"id":36,"lat":55.75,"lng":37.61,"type":4,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":80,"vehicles":[],"type":"average"}],"units":"kph"},
            {"id":37,"lat":55.75,"lng":37.61,"type":107,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":40,"vehicles":[],"type":"current"}],"units":"kph"},
            {"id":38,"lat":55.75,"lng":37.61,"type":107,"dirType":1,"dir":90,"distance":600,"angle":30,"rank":-2,"units":"kph"},
            {"id":39,"lat":55.75,"lng":37.61,"type":18,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":60,"vehicles":["bike"],"type":"current"},{"speed":80,"vehicles":[],"type":"current"}],"units":"kph"},
            {"id":40,"lat":55.75,"lng":37.61,"type":16,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":20,"vehicles":[],"type":"current"}],"units":"mph"}
            ]}
        """.trimIndent()

        val result = RadarBaseFeedParser.parse(
            json.byteInputStream(),
            CameraFeedParseConfig(minValidCameras = 1),
        )

        assertEquals(7, result.validCount)
        assertEquals(4, result.rejectedCount)
        val byId = (0 until result.database.size)
            .map { result.database.recordAt(it) }
            .associateBy { it.id }
        assertEquals(setOf(30, 31, 33, 36, 37, 39, 40), byId.keys)
        assertEquals(0, byId.getValue(30).speedLimitKmh)
        assertEquals(3, byId.getValue(30).type)
        assertEquals(0, byId.getValue(31).speedLimitKmh)
        assertEquals(5, byId.getValue(31).type)
        assertEquals(60, byId.getValue(33).speedLimitKmh)
        assertEquals(2, byId.getValue(33).type)
        assertEquals(0, byId.getValue(36).speedLimitKmh)
        assertEquals(4, byId.getValue(36).type)
        assertEquals(40, byId.getValue(37).speedLimitKmh)
        assertEquals(107, byId.getValue(37).type)
        assertEquals(80, byId.getValue(39).speedLimitKmh)
        assertEquals(32, byId.getValue(40).speedLimitKmh)
        assertEquals(16, byId.getValue(40).type)
    }

    @Test
    fun `accepts single and multiple speed bump hazards`() {
        val json = """
            {"objects":[
            {"id":50,"lat":55.75,"lng":37.61,"type":64,"dirType":1,"dir":90,"distance":120,"angle":30,"units":"kph"},
            {"id":51,"lat":55.75,"lng":37.61,"type":65,"dirType":1,"dir":90,"distance":150,"angle":30,"speedControls":[],"units":"kph"},
            {"id":52,"lat":55.75,"lng":37.61,"type":64,"dirType":2,"dir":270,"distance":90,"angle":20,"speedControls":[{"speed":40,"vehicles":["car"],"type":"current"}],"units":"kph"}
            ]}
        """.trimIndent()

        val result = RadarBaseFeedParser.parse(
            json.byteInputStream(),
            CameraFeedParseConfig(minValidCameras = 1),
        )

        assertEquals(3, result.validCount)
        assertEquals(0, result.rejectedCount)
        val byId = (0 until result.database.size)
            .map { result.database.recordAt(it) }
            .associateBy { it.id }
        assertEquals(setOf(50, 51, 52), byId.keys)
        assertEquals(64, byId.getValue(50).type)
        assertEquals(0, byId.getValue(50).speedLimitKmh)
        assertEquals(65, byId.getValue(51).type)
        assertEquals(0, byId.getValue(51).speedLimitKmh)
        assertEquals(64, byId.getValue(52).type)
        assertEquals(40, byId.getValue(52).speedLimitKmh)
    }

    @Test
    fun `accepts all newly enabled hazard types including codes above 255`() {
        val newTypes = listOf(
            6, 7, 61, 62, 63, 104, 106, 108,
            701, 702, 703, 704, 705, 706, 707, 708, 709, 710, 711, 712, 713, 714,
        )
        val objects = newTypes.mapIndexed { i, type ->
            """{"id":${100 + i},"lat":55.75,"lng":37.61,"type":$type,"dirType":1,"dir":90,"distance":600,"angle":30,"units":"kph"}"""
        }.joinToString(",")
        val json = """{"meta":{"build":1},"objects":[$objects]}"""

        val result = RadarBaseFeedParser.parse(
            json.byteInputStream(),
            CameraFeedParseConfig(minValidCameras = 1),
        )

        assertEquals(22, result.validCount)
        assertEquals(0, result.rejectedCount)
        val byId = (0 until result.database.size)
            .map { result.database.recordAt(it) }
            .associateBy { it.id }
        assertEquals(newTypes.toSet(), byId.values.map { it.type }.toSet())
        newTypes.forEachIndexed { i, type ->
            assertEquals(type, byId.getValue(100 + i).type)
            assertEquals(0, byId.getValue(100 + i).speedLimitKmh)
        }
    }

    @Test
    fun `rejects platon and weight control truck types`() {
        val json = """
            {"meta":{"build":1},"objects":[
            {"id":1,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":60,"vehicles":["car"],"type":"current"}],"units":"kph"},
            {"id":2,"lat":55.75,"lng":37.61,"type":17,"dirType":1,"dir":90,"distance":600,"angle":30,"units":"kph"},
            {"id":3,"lat":55.75,"lng":37.61,"type":171,"dirType":1,"dir":90,"distance":600,"angle":30,"units":"kph"},
            {"id":4,"lat":55.75,"lng":37.61,"type":172,"dirType":1,"dir":90,"distance":600,"angle":30,"units":"kph"}
            ]}
        """.trimIndent()

        val result = RadarBaseFeedParser.parse(
            json.byteInputStream(),
            CameraFeedParseConfig(minValidCameras = 1),
        )

        assertEquals(1, result.validCount)
        assertEquals(3, result.rejectedCount)
        assertEquals(1, result.database.typeAt(0))
    }

    @Test
    fun `rejects feed with no valid cameras and applies quality gate`() {
        val emptyValid = """{"meta":{"build":1},"objects":[{"id":1,"type":17}]}"""
        assertThrows(CameraFeedValidationException::class.java) {
            RadarBaseFeedParser.parse(emptyValid.byteInputStream())
        }

        val noisy = """{"meta":{"build":1},"objects":[
            {"id":1,"lat":55.75,"lng":37.61,"type":1,"dirType":1,"dir":90,"distance":600,"angle":30,"speedControls":[{"speed":60,"vehicles":[],"type":"current"}]},
            {"id":2,"type":17},
            {"id":3,"type":17}
        ]}"""
        assertThrows(CameraFeedValidationException::class.java) {
            RadarBaseFeedParser.parse(noisy.byteInputStream())
        }
        val permissive = RadarBaseFeedParser.parse(
            noisy.byteInputStream(),
            CameraFeedParseConfig(minValidCameras = 1),
        )
        assertEquals(1, permissive.validCount)
        assertEquals(2, permissive.rejectedCount)
    }
}
