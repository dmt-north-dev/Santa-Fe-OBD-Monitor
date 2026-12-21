package com.northdevstudio.santafeobd.camera

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CameraSpatialIndexTest {

    @Test
    fun `empty database returns no candidates`() {
        val index = CameraSpatialIndex.build(CameraDatabase.empty())
        assertEquals(0, index.queryNearby(55.75, 37.61, 1000.0).size)
    }

    @Test
    fun `finds cameras across 0_01 degree cell boundaries and excludes distant cameras`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(id = 1, lat = 55.7501, lng = 37.6101, dir = 0, dirType = CameraDirType.OMNI, distanceM = 400, speedLimitKmh = 60),
                CameraRecord(id = 2, lat = 55.7499, lng = 37.6099, dir = 0, dirType = CameraDirType.OMNI, distanceM = 400, speedLimitKmh = 60),
                CameraRecord(id = 3, lat = 56.2000, lng = 38.2000, dir = 0, dirType = CameraDirType.OMNI, distanceM = 400, speedLimitKmh = 60),
            ),
        )
        val index = CameraSpatialIndex.build(db)

        val foundIds = index.queryNearby(55.7500, 37.6100, 300.0).map { db.ids[it] }.toSet()
        assertEquals(setOf(1, 2), foundIds)
    }

    @Test
    fun `adjusts longitude cell span by cos(lat) at high northern latitudes (Murmansk 69N)`() {
        // At 68.96N, cos(lat) ~= 0.359 -> 1 km east is ~0.025 deg (~2.5 cells of 0.01 deg).
        // A naive fixed +-1 cell grid would miss a camera 900 m due east.
        val originLat = 68.9600
        val originLng = 33.0800
        val east900mLng = originLng + 0.0225 // ~900 m east at 68.96N

        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(id = 101, lat = originLat, lng = east900mLng, dir = 90, dirType = CameraDirType.FRONT, distanceM = 1000, speedLimitKmh = 60),
                CameraRecord(id = 102, lat = originLat, lng = originLng - 0.0225, dir = 270, dirType = CameraDirType.FRONT, distanceM = 1000, speedLimitKmh = 60),
            ),
        )
        val index = CameraSpatialIndex.build(db)

        val foundIds = index.queryNearby(originLat, originLng, 1000.0).map { db.ids[it] }.toSet()
        assertTrue("Expected east camera 101 at 69N to be found, got $foundIds", 101 in foundIds)
        assertTrue("Expected west camera 102 at 69N to be found, got $foundIds", 102 in foundIds)
    }

    @Test
    fun `handles antimeridian wrap around +-180 longitude`() {
        val db = CameraDatabase.fromRecords(
            listOf(
                CameraRecord(id = 201, lat = 66.0000, lng = -179.9980, dir = 0, dirType = CameraDirType.OMNI, distanceM = 500, speedLimitKmh = 60),
            ),
        )
        val index = CameraSpatialIndex.build(db)

        val foundIds = index.queryNearby(66.0000, 179.9980, 600.0).map { db.ids[it] }.toSet()
        assertEquals(setOf(201), foundIds)
    }
}
