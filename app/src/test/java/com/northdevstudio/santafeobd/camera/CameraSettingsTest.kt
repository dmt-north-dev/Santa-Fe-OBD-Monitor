package com.northdevstudio.santafeobd.camera

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CameraSettingsTest {

    @Test
    fun `defaults match stage F4 contract`() {
        val settings = CameraSettings()
        assertTrue(settings.enabled)
        assertEquals(10, settings.toleranceKmh)
        assertEquals("", settings.feedUrlOverride)
        assertTrue(settings.floatingPillOverspeed)
        assertTrue(CameraSettings.isValidTolerance(settings.toleranceKmh))
        assertTrue(settings.cameraSoundEnabled)
        assertTrue(settings.hazardSoundEnabled)
        assertEquals(70, settings.soundVolumePercent)
        assertFalse(settings.soundDuckMusic)
        assertEquals(CameraSoundChannel.MAIN, settings.soundChannel)
        assertTrue(settings.warnWithoutOverspeed)
    }

    @Test
    fun `sound volume accepts 0 to 100 and sanitizes invalid values`() {
        listOf(0, 1, 70, 100).forEach { value ->
            assertTrue("$value must be valid", CameraSettings.isValidSoundVolume(value))
            assertEquals(value, CameraSettings.sanitizeSoundVolume(value))
        }
        listOf(-1, 101, 150).forEach { value ->
            assertFalse("$value must be rejected", CameraSettings.isValidSoundVolume(value))
            assertEquals(70, CameraSettings.sanitizeSoundVolume(value))
        }
    }

    @Test
    fun `sound channel sanitizer maps wire values to enum`() {
        assertEquals(CameraSoundChannel.MAIN, CameraSettings.sanitizeSoundChannel("main"))
        assertEquals(CameraSoundChannel.NAVIGATION, CameraSettings.sanitizeSoundChannel("navigation"))
        assertEquals(CameraSoundChannel.ALARM, CameraSettings.sanitizeSoundChannel("alarm"))
        assertEquals(CameraSoundChannel.NOTIFICATION, CameraSettings.sanitizeSoundChannel("notification"))
        assertEquals(CameraSoundChannel.BLUETOOTH, CameraSettings.sanitizeSoundChannel("bluetooth"))
        assertEquals(CameraSoundChannel.MAIN, CameraSettings.sanitizeSoundChannel("speaker"))
        assertEquals(CameraSoundChannel.MAIN, CameraSettings.sanitizeSoundChannel("unknown"))
    }

    @Test
    fun `tolerance accepts only 0 10 15 20 and sanitizes anything else to 10`() {
        listOf(0, 10, 15, 20).forEach { value ->
            assertTrue("$value must be valid", CameraSettings.isValidTolerance(value))
            assertEquals(value, CameraSettings.sanitizeTolerance(value))
        }
        listOf(-1, 1, 5, 9, 11, 14, 25, 100).forEach { value ->
            assertFalse("$value must be rejected", CameraSettings.isValidTolerance(value))
            assertEquals(10, CameraSettings.sanitizeTolerance(value))
        }
    }

    @Test
    fun `effectiveFeedUrl prefers trimmed override and falls back to default`() {
        val defaultUrl = "https://feed.example/cameras.json"
        assertEquals(defaultUrl, CameraSettings().effectiveFeedUrl(defaultUrl))
        assertEquals(defaultUrl, CameraSettings(feedUrlOverride = "   ").effectiveFeedUrl(defaultUrl))
        assertEquals(
            "https://override.example/feed.json",
            CameraSettings(feedUrlOverride = " https://override.example/feed.json ").effectiveFeedUrl(defaultUrl),
        )
        assertEquals(
            "https://override.example/feed.json",
            CameraSettings(feedUrlOverride = "https://override.example/feed.json").effectiveFeedUrl(""),
        )
    }

    @Test
    fun `sanitizeFeedUrlOverride allows https and loopback http only`() {
        assertEquals("", CameraSettings.sanitizeFeedUrlOverride(""))
        assertEquals("", CameraSettings.sanitizeFeedUrlOverride("   "))
        assertEquals(
            "https://feed.example/cameras.json",
            CameraSettings.sanitizeFeedUrlOverride("  https://feed.example/cameras.json  "),
        )
        assertEquals(
            "http://127.0.0.1:8080/cameras.json",
            CameraSettings.sanitizeFeedUrlOverride("http://127.0.0.1:8080/cameras.json"),
        )
        assertEquals(
            "http://localhost:8080/cameras.json",
            CameraSettings.sanitizeFeedUrlOverride("http://localhost:8080/cameras.json"),
        )
        assertNull(CameraSettings.sanitizeFeedUrlOverride("http://feed.example/cameras.json"))
        assertNull(CameraSettings.sanitizeFeedUrlOverride("ftp://feed.example/cameras.json"))
        assertNull(CameraSettings.sanitizeFeedUrlOverride("javascript:alert(1)"))
        assertNull(CameraSettings.sanitizeFeedUrlOverride("not a url"))
    }

    @Test
    fun `stored override with disallowed URL is dropped to empty`() {
        assertEquals("", CameraSettingsStore.sanitizeStoredOverride("http://evil.example/feed.json"))
        assertEquals(
            "https://feed.example/cameras.json",
            CameraSettingsStore.sanitizeStoredOverride("https://feed.example/cameras.json"),
        )
    }

    @Test
    fun `zoneConfig carries selected tolerance`() {
        assertEquals(0, CameraSettings(toleranceKmh = 0).zoneConfig().toleranceKmh)
        assertEquals(10, CameraSettings(toleranceKmh = 10).zoneConfig().toleranceKmh)
        assertEquals(15, CameraSettings(toleranceKmh = 15).zoneConfig().toleranceKmh)
        assertEquals(20, CameraSettings(toleranceKmh = 20).zoneConfig().toleranceKmh)
        assertEquals(CameraConfig().confirmMs, CameraSettings().zoneConfig().confirmMs)
        assertEquals(CameraConfig().exitDebounceMs, CameraSettings().zoneConfig().exitDebounceMs)
    }
}

class CameraStateJsonTest {

    @Test
    fun `encodes overspeed alert with all fields`() {
        val settings = CameraSettings(
            enabled = true,
            toleranceKmh = 15,
            feedUrlOverride = "https://feed.example/cameras.json",
            floatingPillOverspeed = false,
            cameraSoundEnabled = false,
            hazardSoundEnabled = true,
            soundVolumePercent = 45,
            soundDuckMusic = true,
            soundChannel = CameraSoundChannel.BLUETOOTH,
            warnWithoutOverspeed = false,
        )
        val alert = CameraAlertState(
            level = CameraAlertLevel.OVERSPEED,
            cameraId = 1234,
            cameraType = 2,
            dirType = CameraDirType.BIDIRECTIONAL,
            speedLimitKmh = 60,
            currentSpeedKmh = 82,
            excessKmh = 22,
            distanceM = 180,
            isReverseRay = true,
            isPassed = true,
        )

        val json = JsonParser.parseString(
            CameraStateJson.encode(settings, settings.effectiveFeedUrl(""), alert),
        ).asJsonObject

        assertTrue(json.get("enabled").asBoolean)
        assertEquals(15, json.get("toleranceKmh").asInt)
        assertFalse(json.get("floatingPillOverspeed").asBoolean)
        assertFalse(json.get("cameraSoundEnabled").asBoolean)
        assertTrue(json.get("hazardSoundEnabled").asBoolean)
        assertEquals(45, json.get("soundVolumePercent").asInt)
        assertTrue(json.get("soundDuckMusic").asBoolean)
        assertEquals("bluetooth", json.get("soundChannel").asString)
        assertFalse(json.get("warnWithoutOverspeed").asBoolean)
        assertEquals("https://feed.example/cameras.json", json.get("feedUrl").asString)
        assertEquals("overspeed", json.get("level").asString)
        assertEquals(1234, json.get("cameraId").asInt)
        assertEquals(2, json.get("cameraType").asInt)
        assertEquals(2, json.get("dirType").asInt)
        assertEquals(60, json.get("speedLimitKmh").asInt)
        assertEquals(82, json.get("currentSpeedKmh").asInt)
        assertEquals(22, json.get("excessKmh").asInt)
        assertEquals(180, json.get("distanceM").asInt)
        assertTrue(json.get("isReverseRay").asBoolean)
        assertTrue(json.get("isPassed").asBoolean)
    }

    @Test
    fun `encodes inactive state with null alert fields`() {
        val settings = CameraSettings(enabled = false, toleranceKmh = 20)
        val json = JsonParser.parseString(
            CameraStateJson.encode(settings, "", CameraAlertState.INACTIVE),
        ).asJsonObject

        assertFalse(json.get("enabled").asBoolean)
        assertEquals(20, json.get("toleranceKmh").asInt)
        assertTrue(json.get("floatingPillOverspeed").asBoolean)
        assertTrue(json.get("cameraSoundEnabled").asBoolean)
        assertTrue(json.get("hazardSoundEnabled").asBoolean)
        assertEquals(70, json.get("soundVolumePercent").asInt)
        assertFalse(json.get("soundDuckMusic").asBoolean)
        assertEquals("main", json.get("soundChannel").asString)
        assertTrue(json.get("warnWithoutOverspeed").asBoolean)
        assertEquals("", json.get("feedUrl").asString)
        assertEquals("none", json.get("level").asString)
        assertTrue(json.get("cameraId").isJsonNull)
        assertTrue(json.get("cameraType").isJsonNull)
        assertTrue(json.get("dirType").isJsonNull)
        assertTrue(json.get("speedLimitKmh").isJsonNull)
        assertTrue(json.get("currentSpeedKmh").isJsonNull)
        assertEquals(0, json.get("excessKmh").asInt)
        assertTrue(json.get("distanceM").isJsonNull)
        assertFalse(json.get("isReverseRay").asBoolean)
        assertFalse(json.get("isPassed").asBoolean)
    }

    @Test
    fun `encodes in_zone level without overspeed fields`() {
        val alert = CameraAlertState(
            level = CameraAlertLevel.IN_ZONE,
            cameraId = 7,
            cameraType = 1,
            dirType = CameraDirType.FRONT,
            speedLimitKmh = 80,
            currentSpeedKmh = 78,
            excessKmh = 0,
            distanceM = 300,
            isReverseRay = false,
        )
        val json = JsonParser.parseString(
            CameraStateJson.encode(CameraSettings(), "https://feed.example/a.json", alert),
        ).asJsonObject

        assertEquals("in_zone", json.get("level").asString)
        assertEquals(1, json.get("dirType").asInt)
        assertEquals(80, json.get("speedLimitKmh").asInt)
        assertEquals(78, json.get("currentSpeedKmh").asInt)
        assertEquals(0, json.get("excessKmh").asInt)
        assertEquals(300, json.get("distanceM").asInt)
        assertEquals("https://feed.example/a.json", json.get("feedUrl").asString)
    }
}
