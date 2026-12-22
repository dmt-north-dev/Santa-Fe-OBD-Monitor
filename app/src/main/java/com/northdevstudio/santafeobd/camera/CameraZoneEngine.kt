package com.northdevstudio.santafeobd.camera

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.tan

/**
 * Pure Kotlin speed-camera zone and overspeed state machine (zero Android API dependencies).
 *
 * Geometry invariants:
 * - Bearing is computed from vehicle fix to camera: `bearing(fix -> cam)`.
 * - Approaching a directional camera along its monitored azimuth `rayDir` yields
 *   `forward = dist * cos(bearing(fix -> cam) - rayDir) > 0`.
 * - Lateral cone half-width uses the camera's sector aperture `angle` (2..160 deg):
 *   `halfWidth = max(|forward| * tan(angle / 2) + coneApexMarginM, coneMinHalfWidthM)`.
 * - Multi-camera tie-breaking selects minimal positive speed limit first; on equal limit, closest distance.
 * - Overspeed hysteresis: enters `OVERSPEED` only after continuous `speed > limit + toleranceKmh` for
 *   `config.confirmMs`, releases back to `IN_ZONE` when `speed <= limit + toleranceKmh`, and requires
 *   fresh confirmation on re-trigger.
 * - Dropped speed frames (`speedKmh == null`) hold the last valid speed up to `config.staleSpeedMs`.
 */
class CameraZoneEngine(
    initialDb: CameraDatabase,
    initialIndex: CameraSpatialIndex = CameraSpatialIndex.build(initialDb),
) {
    private var db: CameraDatabase = initialDb
    private var spatialIndex: CameraSpatialIndex = initialIndex
    private var maxDbDistanceM: Double = computeMaxDbDistanceM(initialDb)

    private var activeState: CameraAlertState = CameraAlertState.INACTIVE
    private var lastMatchedElapsedMs: Long? = null
    private var overspeedSinceElapsedMs: Long? = null
    private var lastKnownSpeedKmh: Int? = null
    private var lastSpeedElapsedMs: Long? = null

    fun replaceDatabase(
        nextDb: CameraDatabase,
        nextIndex: CameraSpatialIndex = CameraSpatialIndex.build(nextDb),
    ) {
        db = nextDb
        spatialIndex = nextIndex
        maxDbDistanceM = computeMaxDbDistanceM(nextDb)
        // Hot-swap must not drop the active alert or the OBD speed cache: a Turbulence tile
        // refresh should continue the current zone seamlessly, not flash it off and back on.
    }

    fun reset() {
        clearZoneState()
        lastKnownSpeedKmh = null
        lastSpeedElapsedMs = null
    }

    private fun clearZoneState() {
        activeState = CameraAlertState.INACTIVE
        lastMatchedElapsedMs = null
        overspeedSinceElapsedMs = null
    }

    fun evaluate(
        fix: GpsFix,
        speedKmh: Int?,
        nowElapsedMs: Long,
        config: CameraConfig = CameraConfig(),
        fallbackSpeedKmh: Int? = null,
    ): CameraAlertState {
        val effectiveSpeedKmh = resolveEffectiveSpeed(
            speedKmh,
            fallbackSpeedKmh,
            nowElapsedMs,
            config.staleSpeedMs,
        )

        val fixAgeMs = nowElapsedMs - fix.fixElapsedMs
        if (fixAgeMs > config.staleFixMs || fixAgeMs < -config.staleFixMs) {
            clearZoneState()
            return CameraAlertState.INACTIVE
        }

        if (!fix.lat.isFinite() || !fix.lng.isFinite() ||
            fix.lat !in -90.0..90.0 || fix.lng !in -180.0..180.0 ||
            !fix.accuracyM.isFinite() || fix.accuracyM < 0f || fix.accuracyM > config.maxAccuracyM
        ) {
            return holdWithinDebounceOrClear(effectiveSpeedKmh, nowElapsedMs, config)
        }

        if (db.size == 0) {
            clearZoneState()
            return CameraAlertState.INACTIVE
        }

        val searchRadiusM = maxOf(maxDbDistanceM, config.defaultZoneDistanceM.toDouble()) *
            EUCLIDEAN_RADIUS_SLACK + config.coneMinHalfWidthM
        val candidates = spatialIndex.queryNearby(fix.lat, fix.lng, searchRadiusM)

        var best: CandidateMatch? = null
        var passedNonRearActive = false
        for (idx in candidates) {
            val match = evaluateCamera(idx, fix, config) ?: continue
            if (match.isPassed) {
                if (HazardCatalog.isStopLine(match.camType)) continue
                if (!isRearFacing(match.dirType)) {
                    if (activeState.cameraId == match.camId && activeState.isReverseRay == match.isReverseRay) {
                        passedNonRearActive = true
                    }
                    continue
                }
            }
            if (best == null || isBetterCandidate(match, best)) {
                best = match
            }
        }

        if (best != null) {
            val resolved = resolveAlertState(best, effectiveSpeedKmh, nowElapsedMs, config)
            activeState = resolved
            lastMatchedElapsedMs = nowElapsedMs
            return resolved
        }

        if (passedNonRearActive && activeState.isInZone && !isRearFacing(activeState.dirType)) {
            clearZoneState()
            return CameraAlertState.INACTIVE
        }

        return holdWithinDebounceOrClear(effectiveSpeedKmh, nowElapsedMs, config)
    }

    private fun evaluateCamera(
        index: Int,
        fix: GpsFix,
        config: CameraConfig,
    ): CandidateMatch? {
        val camId = db.ids[index]
        val camLat = db.latAt(index)
        val camLng = db.lngAt(index)
        val camDir = db.dirAt(index).toDouble()
        val dirType = CameraDirType.fromCode(db.dirTypeCodeAt(index)) ?: return null
        val angleDeg = db.angleAt(index)
            .coerceIn(CameraDatabase.MIN_ANGLE_DEG, CameraDatabase.MAX_ANGLE_DEG)
            .toDouble()
        val camDist = db.distanceAt(index).let { if (it > 0) it else config.defaultZoneDistanceM }.toDouble()
        val camRevDist = db.revDistanceAt(index).let { if (it > 0) it.toDouble() else camDist }
        val speedLimit = db.speedLimitAt(index)
        val revSpeedLimit = db.revSpeedLimitAt(index).let { if (it > 0) it else speedLimit }
        val camType = db.typeAt(index)

        val dLatM = (camLat - fix.lat) * METERS_PER_DEG_LAT
        val dLngDeg = wrapDeltaLngDeg(camLng - fix.lng)
        val meanLatRad = Math.toRadians((camLat + fix.lat) * 0.5)
        val dLngM = dLngDeg * METERS_PER_DEG_LAT * cos(meanLatRad)
        val distM = hypot(dLatM, dLngM)

        val maxRelevantRange = maxOf(camDist, camRevDist) * EUCLIDEAN_RADIUS_SLACK
        if (distM > maxRelevantRange) return null

        if (dirType == CameraDirType.OMNI) {
            if (distM > camDist) return null
            return CandidateMatch(
                camId = camId,
                camType = camType,
                dirType = dirType,
                speedLimitKmh = speedLimit,
                distM = distM,
                zoneDistanceM = camDist.roundToInt(),
                isReverseRay = false,
            )
        }

        // Bearing from fix to camera (0 = North, 90 = East, 180 = South, 270 = West).
        val bearingFixToCamDeg = normalizeAngleDeg(Math.toDegrees(atan2(dLngM, dLatM)))

        return when (dirType) {
            CameraDirType.FRONT -> evaluateRay(
                camId = camId,
                camType = camType,
                dirType = dirType,
                rayDirDeg = camDir,
                angleDeg = angleDeg,
                lowerM = -config.frontBehindMarginM,
                upperM = camDist,
                speedLimitKmh = speedLimit,
                isReverseRay = false,
                distM = distM,
                bearingFixToCamDeg = bearingFixToCamDeg,
                fix = fix,
                config = config,
            )

            CameraDirType.REAR,
            CameraDirType.FRONT_AND_REAR,
            -> evaluateRay(
                camId = camId,
                camType = camType,
                dirType = dirType,
                rayDirDeg = camDir,
                angleDeg = angleDeg,
                lowerM = -camRevDist,
                upperM = camDist,
                speedLimitKmh = speedLimit,
                isReverseRay = false,
                distM = distM,
                bearingFixToCamDeg = bearingFixToCamDeg,
                fix = fix,
                config = config,
            )

            CameraDirType.BIDIRECTIONAL -> {
                val forwardMatch = evaluateRay(
                    camId = camId,
                    camType = camType,
                    dirType = dirType,
                    rayDirDeg = camDir,
                    angleDeg = angleDeg,
                    lowerM = -config.frontBehindMarginM,
                    upperM = camDist,
                    speedLimitKmh = speedLimit,
                    isReverseRay = false,
                    distM = distM,
                    bearingFixToCamDeg = bearingFixToCamDeg,
                    fix = fix,
                    config = config,
                )
                val reverseMatch = evaluateRay(
                    camId = camId,
                    camType = camType,
                    dirType = dirType,
                    rayDirDeg = normalizeAngleDeg(camDir + 180.0),
                    angleDeg = angleDeg,
                    lowerM = -config.frontBehindMarginM,
                    upperM = camRevDist,
                    speedLimitKmh = revSpeedLimit,
                    isReverseRay = true,
                    distM = distM,
                    bearingFixToCamDeg = bearingFixToCamDeg,
                    fix = fix,
                    config = config,
                )
                when {
                    forwardMatch == null -> reverseMatch
                    reverseMatch == null -> forwardMatch
                    isBetterCandidate(forwardMatch, reverseMatch) -> forwardMatch
                    else -> reverseMatch
                }
            }

            CameraDirType.OMNI -> null // unreachable
        }
    }

    private fun evaluateRay(
        camId: Int,
        camType: Int,
        dirType: CameraDirType,
        rayDirDeg: Double,
        angleDeg: Double,
        lowerM: Double,
        upperM: Double,
        speedLimitKmh: Int,
        isReverseRay: Boolean,
        distM: Double,
        bearingFixToCamDeg: Double,
        fix: GpsFix,
        config: CameraConfig,
    ): CandidateMatch? {
        val isLockedOnSameRay = activeState.cameraId == camId && activeState.isReverseRay == isReverseRay
        val allowedCourseDeg = (
            if (isLockedOnSameRay) config.holdCourseAngleDeg else config.enterCourseAngleDeg
            ).coerceIn(1.0, MAX_COURSE_HALF_ANGLE_DEG)

        val course = fix.courseDeg?.takeIf { it.isFinite() }
        if (course == null) {
            if (!isLockedOnSameRay) return null
        } else {
            val courseDiff = absAngleDiffDeg(course.toDouble(), rayDirDeg)
            if (courseDiff > allowedCourseDeg) return null
        }

        val deltaRad = Math.toRadians(signedAngleDiffDeg(bearingFixToCamDeg, rayDirDeg))
        val forwardM = distM * cos(deltaRad)
        val lateralM = distM * abs(sin(deltaRad))

        if (forwardM < lowerM || forwardM > upperM) return null

        val halfWidthM = maxOf(
            abs(forwardM) * tan(Math.toRadians(angleDeg * 0.5)) + config.coneApexMarginM,
            config.coneMinHalfWidthM,
        )
        if (lateralM > halfWidthM) return null

        val isPassed = forwardM < 0.0
        return CandidateMatch(
            camId = camId,
            camType = camType,
            dirType = dirType,
            speedLimitKmh = speedLimitKmh,
            distM = distM,
            zoneDistanceM = (if (isPassed) abs(lowerM) else abs(upperM)).roundToInt(),
            isReverseRay = isReverseRay,
            isPassed = isPassed,
        )
    }

    private fun resolveEffectiveSpeed(
        speedKmh: Int?,
        fallbackSpeedKmh: Int?,
        nowElapsedMs: Long,
        staleSpeedMs: Long,
    ): Int? {
        if (speedKmh != null) {
            lastKnownSpeedKmh = speedKmh
            lastSpeedElapsedMs = nowElapsedMs
            return speedKmh
        }
        val lastSpeed = lastKnownSpeedKmh
        val lastAt = lastSpeedElapsedMs
        if (lastSpeed != null && lastAt != null && staleSpeedMs > 0L) {
            val ageMs = nowElapsedMs - lastAt
            if (ageMs in 0L..staleSpeedMs) {
                return lastSpeed
            }
        }
        lastKnownSpeedKmh = null
        lastSpeedElapsedMs = null
        // GPS fallback only fills a genuinely absent/stale OBD feed; never pollutes the OBD cache.
        return fallbackSpeedKmh
    }

    private fun resolveAlertState(
        match: CandidateMatch,
        speedKmh: Int?,
        nowElapsedMs: Long,
        config: CameraConfig,
    ): CameraAlertState {
        val limit = match.speedLimitKmh
        val excess = if (speedKmh != null && limit > 0) {
            (speedKmh - limit).coerceAtLeast(0)
        } else {
            0
        }
        val level = resolveOverspeedLevel(
            limit = limit,
            speedKmh = speedKmh,
            nowElapsedMs = nowElapsedMs,
            config = config,
            camId = match.camId,
            isReverseRay = match.isReverseRay,
        )
        return CameraAlertState(
            level = level,
            cameraId = match.camId,
            cameraType = match.camType,
            dirType = match.dirType,
            speedLimitKmh = limit,
            currentSpeedKmh = speedKmh,
            excessKmh = excess,
            distanceM = match.distM.roundToInt(),
            zoneDistanceM = match.zoneDistanceM,
            isReverseRay = match.isReverseRay,
            isPassed = match.isPassed,
        )
    }

    private fun holdWithinDebounceOrClear(
        speedKmh: Int?,
        nowElapsedMs: Long,
        config: CameraConfig,
    ): CameraAlertState {
        if (activeState.isInZone && HazardCatalog.isStopLine(activeState.cameraType ?: 0)) {
            clearZoneState()
            return CameraAlertState.INACTIVE
        }
        val lastMatch = lastMatchedElapsedMs
        if (activeState.isInZone && lastMatch != null && nowElapsedMs - lastMatch <= config.exitDebounceMs) {
            val limit = activeState.speedLimitKmh ?: 0
            val excess = if (speedKmh != null && limit > 0) {
                (speedKmh - limit).coerceAtLeast(0)
            } else {
                0
            }
            val level = resolveOverspeedLevel(
                limit = limit,
                speedKmh = speedKmh,
                nowElapsedMs = nowElapsedMs,
                config = config,
                camId = activeState.cameraId,
                isReverseRay = activeState.isReverseRay,
            )
            val refreshed = activeState.copy(
                level = level,
                currentSpeedKmh = speedKmh,
                excessKmh = excess,
            )
            activeState = refreshed
            return refreshed
        }
        clearZoneState()
        return CameraAlertState.INACTIVE
    }

    private fun resolveOverspeedLevel(
        limit: Int,
        speedKmh: Int?,
        nowElapsedMs: Long,
        config: CameraConfig,
        camId: Int?,
        isReverseRay: Boolean,
    ): CameraAlertLevel {
        val sameCamera = activeState.cameraId == camId && activeState.isReverseRay == isReverseRay
        if (!sameCamera) {
            overspeedSinceElapsedMs = null
        }
        if (limit <= 0 || speedKmh == null) {
            overspeedSinceElapsedMs = null
            return CameraAlertLevel.IN_ZONE
        }
        if (sameCamera && activeState.isOverspeed) {
            return if (speedKmh > limit + config.toleranceKmh) {
                CameraAlertLevel.OVERSPEED
            } else {
                overspeedSinceElapsedMs = null
                CameraAlertLevel.IN_ZONE
            }
        }
        val rawOverspeed = speedKmh > limit + config.toleranceKmh
        val confirmedOverspeed = updateOverspeedConfirmation(rawOverspeed, nowElapsedMs, config.confirmMs)
        return if (confirmedOverspeed) CameraAlertLevel.OVERSPEED else CameraAlertLevel.IN_ZONE
    }

    private fun updateOverspeedConfirmation(
        rawOverspeed: Boolean,
        nowElapsedMs: Long,
        confirmMs: Long,
    ): Boolean {
        if (!rawOverspeed) {
            overspeedSinceElapsedMs = null
            return false
        }
        val since = overspeedSinceElapsedMs ?: nowElapsedMs.also { overspeedSinceElapsedMs = it }
        return nowElapsedMs - since >= confirmMs.coerceAtLeast(0L)
    }

    private data class CandidateMatch(
        val camId: Int,
        val camType: Int,
        val dirType: CameraDirType,
        val speedLimitKmh: Int,
        val distM: Double,
        val zoneDistanceM: Int,
        val isReverseRay: Boolean,
        val isPassed: Boolean = false,
    )

    companion object {
        private const val METERS_PER_DEG_LAT = 111_320.0
        private const val MAX_SEARCH_DISTANCE_M = 3_000.0
        private const val EUCLIDEAN_RADIUS_SLACK = 1.1
        private const val MAX_COURSE_HALF_ANGLE_DEG = 80.0

        private fun isRearFacing(dirType: CameraDirType?): Boolean =
            dirType == CameraDirType.REAR || dirType == CameraDirType.FRONT_AND_REAR

        private fun computeMaxDbDistanceM(db: CameraDatabase): Double {
            var maxDist = 0
            for (i in 0 until db.size) {
                val d = db.distanceAt(i)
                val r = db.revDistanceAt(i)
                if (d > maxDist) maxDist = d
                if (r > maxDist) maxDist = r
            }
            return maxDist.toDouble().coerceAtMost(MAX_SEARCH_DISTANCE_M)
        }

        /**
         * Multi-camera priority: minimal positive speed limit first; on equal limit, closest camera.
         */
        private fun isBetterCandidate(
            challenger: CandidateMatch,
            incumbent: CandidateMatch,
        ): Boolean {
            val challengerLimit = if (challenger.speedLimitKmh > 0) challenger.speedLimitKmh else Int.MAX_VALUE
            val incumbentLimit = if (incumbent.speedLimitKmh > 0) incumbent.speedLimitKmh else Int.MAX_VALUE
            if (challengerLimit != incumbentLimit) {
                return challengerLimit < incumbentLimit
            }
            return challenger.distM < incumbent.distM
        }

        internal fun normalizeAngleDeg(deg: Double): Double {
            val mod = deg % 360.0
            return if (mod < 0.0) mod + 360.0 else mod
        }

        internal fun signedAngleDiffDeg(a: Double, b: Double): Double {
            var diff = (a - b) % 360.0
            if (diff > 180.0) diff -= 360.0
            if (diff < -180.0) diff += 360.0
            return diff
        }

        internal fun absAngleDiffDeg(a: Double, b: Double): Double = abs(signedAngleDiffDeg(a, b))

        private fun wrapDeltaLngDeg(deltaLng: Double): Double {
            var d = deltaLng
            if (d > 180.0) d -= 360.0
            if (d < -180.0) d += 360.0
            return d
        }
    }
}
