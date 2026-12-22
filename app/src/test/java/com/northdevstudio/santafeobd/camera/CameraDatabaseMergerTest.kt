package com.northdevstudio.santafeobd.camera

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

class CameraDatabaseMergerTest {

    @Test
    fun `merges camera database with extra hazard records and preserves base meta`() {
        val base = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(id = 1, lat = 59.9, lng = 30.3, dir = 90, dirType = CameraDirType.FRONT, distanceM = 450, speedLimitKmh = 60, type = 1),
                CameraRecord(id = 2, lat = 59.95, lng = 30.35, dir = 180, dirType = CameraDirType.OMNI, distanceM = 300, speedLimitKmh = 40, type = 1),
            ),
            meta = CameraDatabaseMeta(build = 4141, generatedAtEpochSec = 1_700_000_000L),
        )
        val extra = listOf(
            CameraRecord(
                id = -5,
                lat = 59.92387,
                lng = 30.33654,
                dir = 362,
                dirType = CameraDirType.FRONT,
                angleDeg = TurbulenceBumpMapper.BUMP_ANGLE_DEG,
                distanceM = TurbulenceBumpMapper.BUMP_DISTANCE_M,
                speedLimitKmh = 0,
                type = HazardCatalog.ROUGH_ROAD_TYPE,
            ),
            CameraRecord(
                id = -6,
                lat = 59.921,
                lng = 30.331,
                dir = -1,
                dirType = CameraDirType.FRONT,
                angleDeg = TurbulenceBumpMapper.BUMP_ANGLE_DEG,
                distanceM = TurbulenceBumpMapper.BUMP_DISTANCE_M,
                speedLimitKmh = 0,
                type = HazardCatalog.ROUGH_ROAD_TYPE,
            ),
        )

        val merged = CameraDatabaseMerger.merge(base, extra)

        assertEquals(4, merged.size)
        assertEquals(4141, merged.meta.build)
        assertEquals(1_700_000_000L, merged.meta.generatedAtEpochSec)
        assertEquals(1, merged.ids[0])
        assertEquals(2, merged.ids[1])
        assertEquals(-5, merged.ids[2])
        assertEquals(-6, merged.ids[3])
        assertEquals(2, merged.dirAt(2))
        assertEquals(359, merged.dirAt(3))
        assertEquals(CameraDirType.FRONT.code, merged.dirTypeCodeAt(2))
        assertEquals(HazardCatalog.ROUGH_ROAD_TYPE, merged.typeAt(2))
        assertEquals(TurbulenceBumpMapper.BUMP_DISTANCE_M, merged.distanceAt(2))
        assertEquals(TurbulenceBumpMapper.BUMP_ANGLE_DEG, merged.angleAt(2))
        assertEquals(0, merged.speedLimitAt(2))
        // base untouched
        assertEquals(2, base.size)
    }

    @Test
    fun `drops extra roughness hazards covered by a base road hazard at the same spot`() {
        val base = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 10, lat = 59.92387, lng = 30.33654, dir = 90, dirType = CameraDirType.FRONT,
                    angleDeg = 15, distanceM = 250, speedLimitKmh = 0, type = HazardCatalog.SPEED_BUMP_TYPE,
                ),
                CameraRecord(
                    id = 11, lat = 59.93, lng = 30.34, dir = 90, dirType = CameraDirType.FRONT,
                    angleDeg = 15, distanceM = 250, speedLimitKmh = 0, type = 65,
                ),
            ),
        )
        val extra = listOf(
            CameraRecord(
                id = -5, lat = 59.9239, lng = 30.3366, dir = 90, dirType = CameraDirType.FRONT,
                angleDeg = 30, distanceM = 200, speedLimitKmh = 0, type = HazardCatalog.ROUGH_ROAD_TYPE,
            ),
            CameraRecord(
                id = -6, lat = 59.93005, lng = 30.34005, dir = 90, dirType = CameraDirType.FRONT,
                angleDeg = 30, distanceM = 200, speedLimitKmh = 0, type = HazardCatalog.ROUGH_ROAD_TYPE,
            ),
        )

        val merged = CameraDatabaseMerger.merge(base, extra)

        assertEquals(2, merged.size)
        assertEquals(setOf(10, 11), (0 until merged.size).map { merged.ids[it] }.toSet())
    }

    @Test
    fun `keeps extra roughness hazards near non-road hazards or away from base road hazards`() {
        val base = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(
                    id = 20, lat = 59.92387, lng = 30.33654, dir = 90, dirType = CameraDirType.FRONT,
                    angleDeg = 15, distanceM = 200, speedLimitKmh = 0, type = 107,
                ),
                CameraRecord(
                    id = 21, lat = 59.925, lng = 30.33654, dir = 90, dirType = CameraDirType.FRONT,
                    angleDeg = 15, distanceM = 250, speedLimitKmh = 0, type = HazardCatalog.SPEED_BUMP_TYPE,
                ),
            ),
        )
        val extra = listOf(
            CameraRecord(
                id = -7, lat = 59.9239, lng = 30.3366, dir = 90, dirType = CameraDirType.FRONT,
                angleDeg = 30, distanceM = 200, speedLimitKmh = 0, type = HazardCatalog.ROUGH_ROAD_TYPE,
            ),
            CameraRecord(
                id = -8, lat = 59.928, lng = 30.33654, dir = 90, dirType = CameraDirType.FRONT,
                angleDeg = 30, distanceM = 200, speedLimitKmh = 0, type = HazardCatalog.ROUGH_ROAD_TYPE,
            ),
        )

        val merged = CameraDatabaseMerger.merge(base, extra)

        assertEquals(4, merged.size)
        assertEquals(setOf(20, 21, -7, -8), (0 until merged.size).map { merged.ids[it] }.toSet())
    }

    @Test
    fun `empty extra returns the same base database`() {
        val base = CameraDatabase.empty(CameraDatabaseMeta(build = 7))
        assertSame(base, CameraDatabaseMerger.merge(base, emptyList()))
    }
}
