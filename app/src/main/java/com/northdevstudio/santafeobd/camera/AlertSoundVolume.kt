package com.northdevstudio.santafeobd.camera

/** Hazards play this many percentage points above the shared alert volume. */
internal const val HAZARD_VOLUME_BOOST_PERCENT = 20

/** Pure volume selection for alert cues: hazards are boosted, everything else uses the shared level. */
internal fun alertVolumePercent(cue: CameraSoundCue, settings: CameraSettings): Int {
    val base = settings.soundVolumePercent.coerceIn(0, 100)
    if (cue != CameraSoundCue.HAZARD || base <= 0) return base
    return (base + HAZARD_VOLUME_BOOST_PERCENT).coerceAtMost(100)
}
