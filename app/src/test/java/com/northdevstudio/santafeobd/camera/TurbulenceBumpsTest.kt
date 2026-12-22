package com.northdevstudio.santafeobd.camera

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TurbulenceBumpsTest {

    @Test
    fun `tile key covers fixed 0_025 degree cells and its bbox contains the point`() {
        val key = TurbulenceTileKey.forPoint(lat = 59.92387, lng = 30.33654)
        assertEquals(2396, key.latIdx)
        assertEquals(1213, key.lngIdx)
        val bbox = key.bbox()
        assertEquals(59.90, bbox.southLat, 1e-9)
        assertEquals(59.925, bbox.northLat, 1e-9)
        assertEquals(30.325, bbox.westLng, 1e-9)
        assertEquals(30.35, bbox.eastLng, 1e-9)
        assertTrue(59.92387 in bbox.southLat..bbox.northLat)
        assertTrue(30.33654 in bbox.westLng..bbox.eastLng)

        val neighbor = TurbulenceTileKey.forPoint(lat = bbox.northLat, lng = bbox.eastLng)
        assertEquals(key.latIdx + 1, neighbor.latIdx)
        assertEquals(key.lngIdx + 1, neighbor.lngIdx)
    }

    @Test
    fun `cluster key is stable and differs for different ids`() {
        val a = TurbulenceBumpMapper.clusterKey("69adc0999dd0ef8962ad9268")
        val b = TurbulenceBumpMapper.clusterKey("69adc0999dd0ef8962ad9268")
        val c = TurbulenceBumpMapper.clusterKey("69adc0999dd0ef8962ad9269")
        assertEquals(a, b)
        assertNotEquals(a, c)
        assertNotEquals(a, TurbulenceBumpMapper.clusterKey("non-hex-id"))
        assertEquals(
            TurbulenceBumpMapper.clusterKey("non-hex-id"),
            TurbulenceBumpMapper.clusterKey("non-hex-id"),
        )
    }

    @Test
    fun `dedupe merges close same-direction clusters and keeps strongest one`() {
        val clusters = listOf(
            cluster("a", lat = 59.92387, lng = 30.33654, dir = 10, severity = 3, size = 2, points = 3, type = 1),
            cluster("b", lat = 59.92390, lng = 30.33658, dir = 15, severity = 5, size = 5, points = 12, type = 2),
            cluster("c", lat = 59.92388, lng = 30.33655, dir = 190, severity = 4, size = 2, points = 4, type = 2),
            cluster("d", lat = 59.92423, lng = 30.33654, dir = 10, severity = 4, size = 1, points = 6, type = 2),
            cluster("e", lat = 59.92387, lng = 30.33654, dir = 60, severity = 3, size = 2, points = 7, type = 2),
        )

        val bumps = TurbulenceBumpMapper.dedupeAndMap(clusters)

        assertEquals(4, bumps.size)
        val fromB = bumps.single { it.key == TurbulenceBumpMapper.clusterKey("b") }
        assertEquals(12, fromB.points)
        assertEquals(5, fromB.severity)
        assertEquals(2, fromB.type)
        assertTrue(bumps.none { it.key == TurbulenceBumpMapper.clusterKey("a") })
        // opposite direction at the same spot survives
        assertTrue(bumps.any { it.key == TurbulenceBumpMapper.clusterKey("c") })
        // 40 m away survives
        assertTrue(bumps.any { it.key == TurbulenceBumpMapper.clusterKey("d") })
        // 45 degrees away stays a separate hazard
        assertTrue(bumps.any { it.key == TurbulenceBumpMapper.clusterKey("e") })
    }

    @Test
    fun `critical clusters without a type field are kept as rough-road hazards and non-critical are dropped`() {
        val clusters = listOf(
            cluster("critSpeedBump", 59.92387, 30.33654, 10, severity = 4, size = 1, points = 10, type = 2),
            cluster("critPothole", 59.92450, 30.33654, 10, severity = 3, size = 2, points = 10, type = 1),
            cluster("weakSpeedBump", 59.92500, 30.33654, 10, severity = 2, size = 5, points = 50, type = 2),
            cluster("rareSpeedBump", 59.92550, 30.33654, 10, severity = 3, size = 1, points = 50, type = 2),
            cluster("weakPothole", 59.92600, 30.33654, 10, severity = 2, size = 5, points = 50, type = 1),
            cluster("bridgeJoint", 59.92650, 30.33654, 10, severity = 5, size = 5, points = 50, type = 5),
            cluster("manhole", 59.92700, 30.33654, 10, severity = 5, size = 5, points = 50, type = 6),
            cluster("unknownType", 59.92750, 30.33654, 10, severity = 5, size = 5, points = 50, type = 0),
        )

        val bumps = TurbulenceBumpMapper.dedupeAndMap(clusters)

        val keys = bumps.map { it.key }.toSet()
        assertEquals(
            setOf(
                TurbulenceBumpMapper.clusterKey("critSpeedBump"),
                TurbulenceBumpMapper.clusterKey("critPothole"),
                TurbulenceBumpMapper.clusterKey("unknownType"),
            ),
            keys,
        )
        val unknown = bumps.single { it.key == TurbulenceBumpMapper.clusterKey("unknownType") }
        assertEquals(HazardCatalog.ROUGH_ROAD_TYPE, TurbulenceBumpMapper.toRecord(unknown).type)
    }

    @Test
    fun `critical cluster from live RPC payload without type becomes a rough-road bump`() {
        val raw = """
            {"jsonrpc":"2.0","id":"1","result":[
              {"id":"69adc0999dd0ef8962ad9268","lng":30.33654,"lat":59.92387,"dir":232,"severity":4,"size":2,"points":15,"address":"","isCollection":false}
            ]}
        """.trimIndent()

        val clusters = TurbulenceClustersParser.parseResponse(raw)
        val bumps = TurbulenceBumpMapper.dedupeAndMap(clusters)

        assertEquals(1, bumps.size)
        val record = TurbulenceBumpMapper.toRecord(bumps.single())
        assertEquals(HazardCatalog.ROUGH_ROAD_TYPE, record.type)
        assertEquals("Неровность", HazardCatalog.labelFor(record.type))
        assertEquals(CameraDirType.FRONT, record.dirType)
    }

    @Test
    fun `clusters map to rough-road hazard records on a front ray with zero speed limit`() {
        val bump = TurbulenceBumpMapper.toBump(
            cluster("69adc0999dd0ef8962ad9268", lat = 59.92387, lng = 30.33654, dir = 232, severity = 3, size = 5, points = 97, type = 1),
        )
        val record = TurbulenceBumpMapper.toRecord(bump)

        assertEquals(HazardCatalog.ROUGH_ROAD_TYPE, record.type)
        assertTrue(HazardCatalog.isHazard(record.type))
        assertEquals("Неровность", HazardCatalog.labelFor(record.type))
        assertEquals(CameraDirType.FRONT, record.dirType)
        assertEquals(232, record.dir)
        assertEquals(TurbulenceBumpMapper.BUMP_DISTANCE_M, record.distanceM)
        assertEquals(0, record.revDistanceM)
        assertEquals(TurbulenceBumpMapper.BUMP_ANGLE_DEG, record.angleDeg)
        assertEquals(0, record.speedLimitKmh)
        assertEquals(0, record.revSpeedLimitKmh)
        assertEquals(59.92387, record.lat, 1e-6)
        assertEquals(30.33654, record.lng, 1e-6)
        assertTrue("synthetic id must be negative to avoid camera id collisions", record.id < 0)

        val same = TurbulenceBumpMapper.toRecord(TurbulenceBumpMapper.toBump(cluster("69adc0999dd0ef8962ad9268", 59.92387, 30.33654, 232, 3, 5, 97, type = 1)))
        val other = TurbulenceBumpMapper.toRecord(TurbulenceBumpMapper.toBump(cluster("69adc0999dd0ef8962ad9269", 59.92387, 30.33654, 232, 3, 5, 97, type = 1)))
        assertEquals(record.id, same.id)
        assertNotEquals(record.id, other.id)
    }

    @Test
    fun `each critical turbulence type maps to its own sign and label`() {
        val cases = listOf(
            Triple(1, HazardCatalog.ROUGH_ROAD_TYPE, "rough_road"),
            Triple(2, HazardCatalog.SPEED_BUMP_TYPE, "speed_bump"),
            Triple(3, HazardCatalog.RAILWAY_CROSSING_TYPE, "railway_crossing"),
            Triple(4, HazardCatalog.TRAM_CROSSING_TYPE, "tram_crossing"),
        )
        val expectedLabels = mapOf(
            HazardCatalog.ROUGH_ROAD_TYPE to "Неровность",
            HazardCatalog.SPEED_BUMP_TYPE to "Лежачий полицейский",
            HazardCatalog.RAILWAY_CROSSING_TYPE to "Ж/д переезд",
            HazardCatalog.TRAM_CROSSING_TYPE to "Трамвайный переезд",
        )

        cases.forEach { (turbulenceType, hazardType, signKey) ->
            val bump = TurbulenceBumpMapper.toBump(
                cluster("id-$turbulenceType", 59.92387, 30.33654, 90, severity = 4, size = 2, points = 10, type = turbulenceType),
            )
            val record = TurbulenceBumpMapper.toRecord(bump)
            assertEquals("turbulence type $turbulenceType", hazardType, record.type)
            assertEquals(expectedLabels[hazardType], HazardCatalog.labelFor(record.type))
            assertEquals(signKey, HazardCatalog.signKeyFor(record.type))
            assertTrue(HazardCatalog.isHazard(record.type))
        }
    }

    @Test
    fun `radar base speed bump wins over a coincident turbulence cluster without type`() {
        val base = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 1, lat = 59.92387, lng = 30.33654, dir = 90, dirType = CameraDirType.FRONT,
                    angleDeg = 15, distanceM = 250, speedLimitKmh = 0, type = HazardCatalog.SPEED_BUMP_TYPE,
                ),
            ),
        )
        val turbulence = TurbulenceBumpMapper.toBump(
            cluster("near-bump", lat = 59.92387, lng = 30.33645, dir = 90, severity = 4, size = 5, points = 50, type = 0),
        )
        val merged = CameraDatabaseMerger.merge(base, listOf(TurbulenceBumpMapper.toRecord(turbulence)))
        val engine = CameraZoneEngine(merged)
        val approaching = GpsFix(lat = 59.92387, lng = 30.33406, courseDeg = 90f, accuracyM = 5f, fixElapsedMs = 1_000L)

        val alert = engine.evaluate(approaching, speedKmh = 50, nowElapsedMs = 1_000L)

        assertTrue(alert.isInZone)
        assertEquals(HazardCatalog.SPEED_BUMP_TYPE, alert.cameraType)
        assertEquals("Лежачий полицейский", HazardCatalog.labelFor(alert.cameraType!!))
    }

    @Test
    fun `speed-bump hazard triggers the zone engine for an approaching car only`() {
        val bump = TurbulenceBumpMapper.toBump(
            cluster("69adc0999dd0ef8962ad9268", lat = 59.92387, lng = 30.33654, dir = 90, severity = 4, size = 5, points = 97, type = 2),
        )
        val db = CameraDatabase.fromRecords(listOf(TurbulenceBumpMapper.toRecord(bump)))
        val engine = CameraZoneEngine(db)
        // Car 150 m west of the bump heading east (towards it) -> same heading as cluster.dir.
        val approaching = GpsFix(lat = 59.92387, lng = 30.33406, courseDeg = 90f, accuracyM = 5f, fixElapsedMs = 1_000L)
        val alert = engine.evaluate(approaching, speedKmh = 50, nowElapsedMs = 1_000L)
        assertTrue(alert.isInZone)
        assertEquals(HazardCatalog.SPEED_BUMP_TYPE, alert.cameraType)
        assertEquals(0, alert.excessKmh)

        val otherEngine = CameraZoneEngine(db)
        // Same position but heading west (away from the bump) -> no warning.
        val opposite = approaching.copy(courseDeg = 270f)
        val noAlert = otherEngine.evaluate(opposite, speedKmh = 50, nowElapsedMs = 1_000L)
        assertEquals(false, noAlert.isInZone)
    }

    private fun cluster(
        id: String,
        lat: Double,
        lng: Double,
        dir: Int,
        severity: Int,
        size: Int,
        points: Int,
        type: Int = 2,
    ): TurbulenceCluster = TurbulenceCluster(
        id = id,
        lat = lat,
        lng = lng,
        dirDeg = dir,
        severity = severity,
        size = size,
        points = points,
        type = type,
    )
}
