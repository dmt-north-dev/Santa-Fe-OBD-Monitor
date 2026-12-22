package com.northdevstudio.santafeobd

internal class PillBackgroundSpec(
    val colors: IntArray,
    val borderColor: Int,
    val pulsingBorder: Boolean,
    val textColor: Int,
)

/**
 * Pure fill specs for the floating pill background.
 *
 * AOSP GradientDrawable.setColor() clears mGradientColors but never clears the shader installed
 * on mFillPaint by a previous setColors() (and ensureValidRect() only installs a shader when
 * gradient colors exist). A solid setColor() after a gradient (gray hazard, green ready banner)
 * therefore keeps painting the old gradient. Every fill goes through setColors() with at least
 * two stops so the shader is always replaced.
 */
internal object FloatingPillBackground {
    fun solidColors(color: Int): IntArray = intArrayOf(color, color)

    fun camera(overspeed: Boolean): PillBackgroundSpec =
        if (overspeed) {
            PillBackgroundSpec(
                colors = solidColors(0xFFDC1E46.toInt()),
                borderColor = 0xFFFECDD3.toInt(),
                pulsingBorder = true,
                textColor = 0xFFFFFFFF.toInt(),
            )
        } else {
            PillBackgroundSpec(
                colors = solidColors(0xFF065F46.toInt()),
                borderColor = 0xFF6EE7B7.toInt(),
                pulsingBorder = false,
                textColor = 0xFFECFDF5.toInt(),
            )
        }

    fun hazard(): PillBackgroundSpec = PillBackgroundSpec(
        colors = intArrayOf(0xFF4B5563.toInt(), 0xFF374151.toInt()),
        borderColor = 0xFF9CA3AF.toInt(),
        pulsingBorder = false,
        textColor = 0xFFFFFFFF.toInt(),
    )
}
