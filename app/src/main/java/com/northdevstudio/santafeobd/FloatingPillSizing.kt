package com.northdevstudio.santafeobd

/**
 * Pure sizing rules for the floating pill overlay. Kept separate from the View/Service
 * so minimum readable bounds and axis pinch math can be unit tested on the JVM.
 */
object FloatingPillSizing {
    const val MIN_COMPACT_SCALE = 0.75f
    const val MAX_COMPACT_SCALE = 1.6f
    const val MIN_ENLARGED_SCALE = 0.8f
    const val MAX_ENLARGED_SCALE = 3.0f
    const val MIN_PINCH_AXIS_SPAN_DP = 12

    fun clampCompactScale(scale: Float): Float =
        if (scale.isFinite()) scale.coerceIn(MIN_COMPACT_SCALE, MAX_COMPACT_SCALE) else 1f

    fun clampEnlargedScale(scale: Float): Float =
        if (scale.isFinite()) scale.coerceIn(MIN_ENLARGED_SCALE, MAX_ENLARGED_SCALE) else 1f

    /** Enlarged layout depends only on the saved size mode; alerts and banners keep its geometry. */
    fun usesEnlargedLayout(sizeMode: String?): Boolean = sizeMode == "enlarged"

    /**
     * Independent axis pinch: derives scale from one axis span. Axes with a tiny starting
     * span (e.g. purely vertical fingers for the horizontal axis) stay unchanged.
     */
    fun pinchAxisScale(
        startScale: Float,
        startSpanPx: Float,
        currentSpanPx: Float,
        minSpanPx: Float,
    ): Float {
        val fallback = clampEnlargedScale(startScale)
        if (!startSpanPx.isFinite() || startSpanPx < minSpanPx) return fallback
        if (!currentSpanPx.isFinite() || currentSpanPx <= 0f) return fallback
        val ratio = currentSpanPx / startSpanPx
        if (!ratio.isFinite()) return fallback
        return clampEnlargedScale(fallback * ratio)
    }

    /** Maps 20..120 °C to 0..1 with a visible 4% floor; null/non-finite means "no data". */
    fun tempBarFraction(celsius: Double?): Float {
        if (celsius == null || !celsius.isFinite()) return 0f
        val fraction = ((celsius - 20.0) / 100.0).coerceIn(0.0, 1.0)
        return maxOf(0.04, fraction).toFloat()
    }

    /**
     * Share of the active zone covered: 0 at the zone edge, 1 at the object.
     * Fills while approaching and drains as distance grows in a rear zone after passing.
     */
    fun distanceBarFraction(distanceM: Int?, zoneDistanceM: Int?): Float {
        if (distanceM == null || zoneDistanceM == null || zoneDistanceM <= 0) return 0f
        val remaining = distanceM.coerceAtLeast(0).toDouble() / zoneDistanceM.toDouble()
        return (1.0 - remaining).coerceIn(0.0, 1.0).toFloat()
    }

    /** Centers a row in the enlarged pill without letting its start go left of the safe inset. */
    fun centeredRowStartX(containerWidth: Float, rowWidth: Float, minInset: Float): Float {
        val inset = if (minInset.isFinite()) minInset.coerceAtLeast(0f) else 0f
        if (!containerWidth.isFinite() || containerWidth <= 0f || !rowWidth.isFinite()) return inset
        return maxOf(inset, (containerWidth - rowWidth) / 2f)
    }

    /** Shrinks a font size from baseSize down to minSize until measure(size) fits maxWidth. */
    fun fitTextSize(
        baseSize: Float,
        minSize: Float,
        maxWidth: Float,
        step: Float,
        measure: (Float) -> Float,
    ): Float {
        if (!baseSize.isFinite() || baseSize <= 0f) return minSize
        val floor = if (minSize.isFinite()) minSize.coerceIn(0f, baseSize) else baseSize
        if (!maxWidth.isFinite() || maxWidth <= 0f) return floor
        val safeStep = if (step.isFinite() && step > 0f) step else (baseSize - floor) / 10f
        var size = baseSize
        while (size > floor && measure(size) > maxWidth) {
            size = (size - safeStep).coerceAtLeast(floor)
        }
        return size
    }

    fun ellipsize(
        label: String,
        maxWidth: Float,
        measure: (String) -> Float,
        ellipsis: String = "\u2026",
    ): String {
        if (!maxWidth.isFinite() || maxWidth <= 0f) return ellipsis
        if (measure(label) <= maxWidth) return label
        if (measure(ellipsis) > maxWidth) return ellipsis
        var end = label.length
        while (end > 1) {
            val candidate = label.substring(0, end).trimEnd() + ellipsis
            if (measure(candidate) <= maxWidth) return candidate
            end--
        }
        return ellipsis
    }

    fun enlargedBottomBarTop(containerHeight: Float, bottomInset: Float, barHeight: Float): Float {
        if (!containerHeight.isFinite() || containerHeight <= 0f) return 0f
        val inset = if (bottomInset.isFinite()) bottomInset.coerceAtLeast(0f) else 0f
        val height = if (barHeight.isFinite()) barHeight.coerceAtLeast(0f) else 0f
        return (containerHeight - inset - height).coerceAtLeast(0f)
    }
}
