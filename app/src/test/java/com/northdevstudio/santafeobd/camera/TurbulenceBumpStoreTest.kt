package com.northdevstudio.santafeobd.camera

import java.io.BufferedOutputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TurbulenceBumpStoreTest {

    private val tempDirs = mutableListOf<File>()

    @After
    fun tearDown() {
        tempDirs.forEach { dir -> dir.deleteRecursively() }
        tempDirs.clear()
    }

    private fun newDir(): File = Files.createTempDirectory("turbulence-store-test").toFile().also(tempDirs::add)

    private fun bump(
        id: String,
        lat: Double,
        lng: Double,
        dir: Int = 90,
        points: Int = 3,
        type: Int = 2,
    ): TurbulenceBump =
        TurbulenceBumpMapper.toBump(TurbulenceCluster(id, lat, lng, dir, 4, 2, points, type))

    @Test
    fun `tile persists to disk and reloads with bump payload and timestamp`() {
        val dir = newDir()
        val key = TurbulenceTileKey(2396, 1213)
        val store = TurbulenceBumpTileStore(dir)
        store.putTile(
            key,
            listOf(
                bump("69adc0999dd0ef8962ad9268", 59.92387, 30.33654, 232, 97, type = 2),
                bump("69adc0999dd0ef8962ad9269", 59.92100, 30.33100, 40, 3, type = 4),
            ),
            fetchedAtWallMs = 1_000_000L,
        )

        val reloaded = TurbulenceBumpTileStore(dir)
        assertTrue(reloaded.load())
        assertEquals(2, reloaded.bumpCount())
        assertEquals(1_000_000L, reloaded.tileFetchedAt(key))
        val records = reloaded.records()
        assertEquals(2, records.size)
        val first = records.first { it.dir == 232 }
        assertEquals(HazardCatalog.SPEED_BUMP_TYPE, first.type)
        assertEquals(CameraDirType.FRONT, first.dirType)
        assertEquals(59.92387, first.lat, 1e-6)
        assertEquals(30.33654, first.lng, 1e-6)
        assertEquals(TurbulenceBumpMapper.BUMP_DISTANCE_M, first.distanceM)
        val second = records.first { it.dir == 40 }
        assertEquals(HazardCatalog.TRAM_CROSSING_TYPE, second.type)
    }

    @Test
    fun `legacy version 1 tile file is ignored after cache format bump`() {
        val dir = newDir()
        DataOutputStream(BufferedOutputStream(FileOutputStream(File(dir, "tile_2396_1213.bin")))).use { out ->
            out.writeInt(0x5442554D)
            out.writeInt(1)
            out.writeLong(100L)
            out.writeInt(1)
            out.writeLong(42L)
            out.writeInt(59_923_870)
            out.writeInt(30_336_540)
            out.writeShort(90)
            out.writeByte(4)
            out.writeByte(2)
            out.writeShort(10)
        }

        val store = TurbulenceBumpTileStore(dir)
        assertFalse(store.load())
        assertEquals(0, store.bumpCount())
        assertTrue(store.records().isEmpty())
    }

    @Test
    fun `legacy empty version 2 tile cache is ignored after cache format bump`() {
        val dir = newDir()
        DataOutputStream(BufferedOutputStream(FileOutputStream(File(dir, "tile_2396_1213.bin")))).use { out ->
            out.writeInt(0x5442554D)
            out.writeInt(2)
            out.writeLong(100L)
            out.writeInt(0)
        }

        val store = TurbulenceBumpTileStore(dir)
        assertFalse(store.load())
        assertEquals(0, store.bumpCount())
        assertTrue(store.records().isEmpty())
    }

    @Test
    fun `freshness uses ttl boundary`() {
        val dir = newDir()
        val key = TurbulenceTileKey(2396, 1213)
        val store = TurbulenceBumpTileStore(dir)
        assertFalse(store.isFresh(key, nowMs = 100L, ttlMs = 1_000L))
        store.putTile(key, listOf(bump("a", 59.92387, 30.33654)), fetchedAtWallMs = 100L)
        assertTrue(store.isFresh(key, nowMs = 1099L, ttlMs = 1_000L))
        assertFalse(store.isFresh(key, nowMs = 1100L, ttlMs = 1_000L))
        assertFalse(store.isFresh(key, nowMs = 50L, ttlMs = 1_000L))
    }

    @Test
    fun `replacing a tile keeps only the latest payload`() {
        val dir = newDir()
        val key = TurbulenceTileKey(2396, 1213)
        val store = TurbulenceBumpTileStore(dir)
        store.putTile(key, listOf(bump("a", 59.92387, 30.33654), bump("b", 59.92287, 30.33654)), fetchedAtWallMs = 100L)
        store.putTile(key, listOf(bump("a", 59.92387, 30.33654)), fetchedAtWallMs = 200L)

        assertEquals(1, store.bumpCount())
        assertEquals(200L, store.tileFetchedAt(key))
        val reloaded = TurbulenceBumpTileStore(dir)
        reloaded.load()
        assertEquals(1, reloaded.bumpCount())
        assertEquals(200L, reloaded.tileFetchedAt(key))
    }

    @Test
    fun `corrupted tile files are ignored without failing the cache load`() {
        val dir = newDir()
        val store = TurbulenceBumpTileStore(dir)
        val key = TurbulenceTileKey(2396, 1213)
        store.putTile(key, listOf(bump("a", 59.92387, 30.33654)), fetchedAtWallMs = 100L)
        File(dir, "tile_1_2.bin").writeText("garbage")
        File(dir, store.fileNameFor(key)).writeBytes(byteArrayOf(1, 2, 3))

        val reloaded = TurbulenceBumpTileStore(dir)
        assertFalse(reloaded.load())
        assertEquals(0, reloaded.bumpCount())
        assertTrue(reloaded.records().isEmpty())

        // A later fetch still persists normally into the same directory.
        reloaded.putTile(key, listOf(bump("a", 59.92387, 30.33654)), fetchedAtWallMs = 300L)
        val again = TurbulenceBumpTileStore(dir)
        assertTrue(again.load())
        assertEquals(1, again.bumpCount())
    }

    @Test
    fun `tile cap prunes the oldest tiles from memory and disk`() {
        val dir = newDir()
        val store = TurbulenceBumpTileStore(dir, maxTiles = 2)
        val a = TurbulenceTileKey(2390, 1210)
        val b = TurbulenceTileKey(2391, 1211)
        val c = TurbulenceTileKey(2392, 1212)
        store.putTile(a, listOf(bump("a", 59.80, 30.30)), fetchedAtWallMs = 100L)
        store.putTile(b, listOf(bump("b", 59.83, 30.33)), fetchedAtWallMs = 200L)
        store.putTile(c, listOf(bump("c", 59.86, 30.36)), fetchedAtWallMs = 300L)

        assertEquals(2, store.bumpCount())
        assertEquals(null, store.tileFetchedAt(a))
        assertFalse(File(dir, store.fileNameFor(a)).exists())
        assertTrue(File(dir, store.fileNameFor(b)).exists())
        assertTrue(File(dir, store.fileNameFor(c)).exists())

        val reloaded = TurbulenceBumpTileStore(dir)
        assertTrue(reloaded.load())
        assertEquals(2, reloaded.bumpCount())
        assertEquals(null, reloaded.tileFetchedAt(a))
    }
}
