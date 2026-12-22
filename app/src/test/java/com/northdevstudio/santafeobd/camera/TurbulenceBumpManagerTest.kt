package com.northdevstudio.santafeobd.camera

import java.io.File
import java.io.IOException
import java.nio.file.Files
import kotlin.math.cos
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TurbulenceBumpManagerTest {

    private val tempDirs = mutableListOf<File>()
    private var lastDir: File? = null

    @After
    fun tearDown() {
        tempDirs.forEach { dir -> dir.deleteRecursively() }
        tempDirs.clear()
        lastDir = null
    }

    private fun newStore(): TurbulenceBumpTileStore {
        val dir = Files.createTempDirectory("turbulence-manager-test").toFile()
        tempDirs.add(dir)
        lastDir = dir
        return TurbulenceBumpTileStore(dir)
    }

    private fun clusterAt(bbox: TurbulenceBbox, index: Int = 0): TurbulenceCluster {
        val lat = (bbox.southLat + bbox.northLat) * 0.5 + index * 0.0001
        val lng = (bbox.westLng + bbox.eastLng) * 0.5 + index * 0.0001
        return TurbulenceCluster(
            id = "69adc0999dd0ef8962ad92${index.toString().padStart(2, '0')}",
            lat = lat,
            lng = lng,
            dirDeg = 90,
            severity = 4,
            size = 2,
            points = 10,
            type = 2,
        )
    }

    @Test
    fun `first refresh fetches the current tile and stores deduped bumps`() {
        val store = newStore()
        val requested = mutableListOf<TurbulenceBbox>()
        val manager = TurbulenceBumpManager(
            store = store,
            fetchClusters = { bbox ->
                requested.add(bbox)
                listOf(
                    TurbulenceCluster("aaaaaaaaaaaaaaaaaaaaaaaa", (bbox.southLat + bbox.northLat) * 0.5, (bbox.westLng + bbox.eastLng) * 0.5, 90, 4, 2, 5, 2),
                    TurbulenceCluster("bbbbbbbbbbbbbbbbbbbbbbbb", (bbox.southLat + bbox.northLat) * 0.5 + 0.00002, (bbox.westLng + bbox.eastLng) * 0.5, 95, 4, 2, 9, 2),
                )
            },
        )

        val changed = manager.refresh(59.92387, 30.33654, courseDeg = null, nowMs = 1_000L)

        assertTrue(changed)
        assertEquals(1, requested.size)
        val expected = TurbulenceTileKey.forPoint(59.92387, 30.33654).bbox()
        assertEquals(expected, requested.single())
        assertEquals(1, manager.bumpCount())
        assertEquals(1, manager.records().size)

        // Persisted for another process start.
        val reloaded = TurbulenceBumpTileStore(lastDir!!)
        assertTrue(reloaded.load())
        assertEquals(1, reloaded.bumpCount())

        // Same place inside TTL does not hit the network again.
        assertFalse(manager.refresh(59.92387, 30.33654, courseDeg = null, nowMs = 2_000L))
        assertEquals(1, requested.size)
    }

    @Test
    fun `tile expires after ttl and is refetched once the age reaches ttl`() {
        val store = newStore()
        val requested = mutableListOf<TurbulenceBbox>()
        val manager = TurbulenceBumpManager(
            store = store,
            fetchClusters = { bbox ->
                requested.add(bbox)
                listOf(clusterAt(bbox))
            },
            tileTtlMs = 1_000L,
        )

        assertTrue(manager.refresh(59.92387, 30.33654, null, nowMs = 1_000L))
        assertFalse(manager.refresh(59.92387, 30.33654, null, nowMs = 1_999L))
        assertEquals(1, requested.size)
        assertTrue(manager.refresh(59.92387, 30.33654, null, nowMs = 2_000L))
        assertEquals(2, requested.size)
    }

    @Test
    fun `driving into the next tile fetches only the new tile and keeps the previous bumps`() {
        val store = newStore()
        val requested = mutableListOf<TurbulenceBbox>()
        val manager = TurbulenceBumpManager(
            store = store,
            fetchClusters = { bbox ->
                requested.add(bbox)
                listOf(clusterAt(bbox))
            },
        )

        assertTrue(manager.refresh(59.905, 30.33654, null, nowMs = 1_000L))
        assertTrue(manager.refresh(59.93, 30.33654, null, nowMs = 2_000L))

        assertEquals(2, requested.size)
        assertEquals(2, manager.bumpCount())
        assertEquals(2, manager.records().size)
        assertFalse(TurbulenceTileKey.forPoint(59.905, 30.33654) == TurbulenceTileKey.forPoint(59.93, 30.33654))
    }

    @Test
    fun `lookahead tile in the direction of travel is prefetched before reaching the border`() {
        val lat = 59.923
        val lng = 30.348
        val current = TurbulenceTileKey.forPoint(lat, lng)
        val aheadLng = lng + 600.0 / (111_320.0 * cos(Math.toRadians(lat)))
        val expectedAhead = TurbulenceTileKey.forPoint(lat, aheadLng)
        assertTrue("test setup must cross the tile border", expectedAhead != current)

        val store = newStore()
        val requested = mutableListOf<TurbulenceBbox>()
        val manager = TurbulenceBumpManager(
            store = store,
            fetchClusters = { bbox ->
                requested.add(bbox)
                listOf(clusterAt(bbox))
            },
        )

        assertTrue(manager.refresh(lat, lng, courseDeg = 90.0, nowMs = 1_000L))

        assertEquals(2, requested.size)
        assertTrue(requested.contains(current.bbox()))
        assertTrue(requested.contains(expectedAhead.bbox()))
        assertEquals(2, manager.bumpCount())
    }

    @Test
    fun `failed fetch keeps cached tile, reports error and backs off before retrying`() {
        val store = newStore()
        var calls = 0
        var failures = 0
        var fail = false
        val manager = TurbulenceBumpManager(
            store = store,
            fetchClusters = { bbox ->
                calls++
                if (fail) throw IOException("network down")
                listOf(clusterAt(bbox))
            },
            onError = { failures++ },
            tileTtlMs = 1_000L,
            retryBackoffMs = 60_000L,
        )

        assertTrue(manager.refresh(59.92387, 30.33654, null, nowMs = 1_000L))
        assertEquals(1, calls)
        fail = true
        // TTL expired -> attempt fails, cached bump survives.
        assertFalse(manager.refresh(59.92387, 30.33654, null, nowMs = 3_000L))
        assertEquals(2, calls)
        assertEquals(1, failures)
        assertEquals(1, manager.records().size)
        // Within backoff no new network attempt.
        assertFalse(manager.refresh(59.92387, 30.33654, null, nowMs = 3_000L + 30_000L))
        assertEquals(2, calls)
        // After backoff the tile is retried.
        fail = false
        assertTrue(manager.refresh(59.92387, 30.33654, null, nowMs = 3_000L + 60_001L))
        assertEquals(3, calls)
        assertEquals(1, failures)
    }
}
