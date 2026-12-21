package com.northdevstudio.santafeobd.camera

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CameraStatusJsonTest {

    @Test
    fun `encodes fixed GPS snapshot with null courseDeg and ready camera db`() {
        val gps = GpsSnapshot(
            status = GpsStatus.FIXED,
            permissionGranted = true,
            fineLocationGranted = true,
            providerEnabled = true,
            fix = GpsFix(
                lat = 55.7558,
                lng = 37.6173,
                courseDeg = null,
                accuracyM = 6.5f,
                fixElapsedMs = 12_345L,
            ),
            provider = "gps",
            satellitesUsed = 11,
            satellitesInView = 16,
            isStale = false,
            isPoorAccuracy = false,
            fixAgeMs = 450L,
        )
        val db = CameraDbStatusSnapshot(
            state = CameraDbSyncState.READY,
            cameraCount = 12450,
            build = 42,
            lastSuccessWallMs = 1_735_000_000_000L,
            hasFeedUrl = true,
            errorMessage = null,
        )

        val json = JsonParser.parseString(CameraStatusJson.encode(gps, db)).asJsonObject
        assertEquals("fixed", json.get("status").asString)
        assertTrue(json.get("permissionGranted").asBoolean)
        assertTrue(json.get("fineLocationGranted").asBoolean)
        assertTrue(json.get("providerEnabled").asBoolean)
        assertEquals(6.5, json.get("accuracyM").asDouble, 0.01)
        assertTrue(json.get("courseDeg").isJsonNull)
        assertEquals("gps", json.get("provider").asString)
        assertEquals(11, json.get("satellitesUsed").asInt)
        assertEquals(16, json.get("satellitesInView").asInt)
        assertEquals(450L, json.get("fixAgeMs").asLong)
        assertFalse(json.get("isStale").asBoolean)
        assertFalse(json.get("isPoorAccuracy").asBoolean)

        val dbObj = json.getAsJsonObject("cameraDb")
        assertEquals("ready", dbObj.get("state").asString)
        assertEquals(12450, dbObj.get("cameraCount").asInt)
        assertEquals(42, dbObj.get("build").asInt)
        assertEquals(1_735_000_000_000L, dbObj.get("lastSuccessWallMs").asLong)
        assertTrue(dbObj.get("hasFeedUrl").asBoolean)
        assertTrue(dbObj.get("errorMessage").isJsonNull)
    }

    @Test
    fun `encodes no_permission snapshot with null fix fields`() {
        val gps = GpsSnapshot(
            status = GpsStatus.NO_PERMISSION,
            permissionGranted = false,
            fineLocationGranted = false,
            providerEnabled = false,
            fix = null,
            provider = null,
            satellitesUsed = null,
            satellitesInView = null,
            isStale = false,
            isPoorAccuracy = false,
            fixAgeMs = null,
        )
        val db = CameraDbStatusSnapshot(
            state = CameraDbSyncState.EMPTY,
            hasFeedUrl = false,
        )

        val json = JsonParser.parseString(CameraStatusJson.encode(gps, db)).asJsonObject
        assertEquals("no_permission", json.get("status").asString)
        assertFalse(json.get("permissionGranted").asBoolean)
        assertTrue(json.get("accuracyM").isJsonNull)
        assertTrue(json.get("courseDeg").isJsonNull)
        assertTrue(json.get("provider").isJsonNull)
        assertTrue(json.get("satellitesUsed").isJsonNull)
        assertTrue(json.get("fixAgeMs").isJsonNull)
        assertEquals("empty", json.getAsJsonObject("cameraDb").get("state").asString)
    }
}
