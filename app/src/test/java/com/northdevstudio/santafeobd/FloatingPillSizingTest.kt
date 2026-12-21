package com.northdevstudio.santafeobd

import org.junit.Assert.assertEquals
import org.junit.Test

class FloatingPillSizingTest {

    @Test
    fun `enlarged scale never drops below readable minimum`() {
        assertEquals(0.8f, FloatingPillSizing.clampEnlargedScale(0.1f), 0.0001f)
        assertEquals(1f, FloatingPillSizing.clampEnlargedScale(Float.NaN), 0.0001f)
        assertEquals(3.0f, FloatingPillSizing.clampEnlargedScale(9f), 0.0001f)
        assertEquals(1.4f, FloatingPillSizing.clampEnlargedScale(1.4f), 0.0001f)
    }

    @Test
    fun `enlarged layout is driven only by saved size mode`() {
        assertEquals(true, FloatingPillSizing.usesEnlargedLayout("enlarged"))
        assertEquals(false, FloatingPillSizing.usesEnlargedLayout("compact"))
        assertEquals(false, FloatingPillSizing.usesEnlargedLayout(null))
        assertEquals(false, FloatingPillSizing.usesEnlargedLayout("unknown"))
    }

    @Test
    fun `compact scale keeps its own limits`() {
        assertEquals(0.75f, FloatingPillSizing.clampCompactScale(0.2f), 0.0001f)
        assertEquals(1.6f, FloatingPillSizing.clampCompactScale(2.5f), 0.0001f)
    }

    @Test
    fun `pinch axis scales proportionally and clamps to bounds`() {
        val scaled = FloatingPillSizing.pinchAxisScale(
            startScale = 1.2f,
            startSpanPx = 100f,
            currentSpanPx = 150f,
            minSpanPx = 20f,
        )
        assertEquals(1.8f, scaled, 0.0001f)

        val tooSmall = FloatingPillSizing.pinchAxisScale(
            startScale = 1.2f,
            startSpanPx = 100f,
            currentSpanPx = 10f,
            minSpanPx = 20f,
        )
        assertEquals(0.8f, tooSmall, 0.0001f)

        val tooLarge = FloatingPillSizing.pinchAxisScale(
            startScale = 2.5f,
            startSpanPx = 100f,
            currentSpanPx = 400f,
            minSpanPx = 20f,
        )
        assertEquals(3.0f, tooLarge, 0.0001f)
    }

    @Test
    fun `pinch axis ignores axis whose initial span is too small`() {
        val unchanged = FloatingPillSizing.pinchAxisScale(
            startScale = 1.35f,
            startSpanPx = 10f,
            currentSpanPx = 50f,
            minSpanPx = 20f,
        )
        assertEquals(1.35f, unchanged, 0.0001f)
    }

    @Test
    fun `temp bar fraction handles missing and extreme temperatures`() {
        assertEquals(0f, FloatingPillSizing.tempBarFraction(null), 0.0001f)
        assertEquals(0f, FloatingPillSizing.tempBarFraction(Double.NaN), 0.0001f)
        assertEquals(0.04f, FloatingPillSizing.tempBarFraction(-40.0), 0.0001f)
        assertEquals(0.71f, FloatingPillSizing.tempBarFraction(91.0), 0.0001f)
        assertEquals(1f, FloatingPillSizing.tempBarFraction(150.0), 0.0001f)
    }

    @Test
    fun `distance bar fills on approach and drains in the rear zone`() {
        assertEquals(0f, FloatingPillSizing.distanceBarFraction(null, 300), 0.0001f)
        assertEquals(0f, FloatingPillSizing.distanceBarFraction(120, null), 0.0001f)
        assertEquals(0f, FloatingPillSizing.distanceBarFraction(120, 0), 0.0001f)
        assertEquals(0f, FloatingPillSizing.distanceBarFraction(300, 300), 0.0001f)
        assertEquals(0.6f, FloatingPillSizing.distanceBarFraction(120, 300), 0.0001f)
        assertEquals(0.7f, FloatingPillSizing.distanceBarFraction(90, 300), 0.0001f)
        assertEquals(1f, FloatingPillSizing.distanceBarFraction(0, 300), 0.0001f)
        assertEquals(1f, FloatingPillSizing.distanceBarFraction(-20, 300), 0.0001f)
        assertEquals(0f, FloatingPillSizing.distanceBarFraction(500, 300), 0.0001f)
        assertEquals(0.4f, FloatingPillSizing.distanceBarFraction(60, 100), 0.0001f)
        assertEquals(0.8f, FloatingPillSizing.distanceBarFraction(20, 100), 0.0001f)
        assertEquals(1f, FloatingPillSizing.distanceBarFraction(0, 100), 0.0001f)
        assertEquals(0f, FloatingPillSizing.distanceBarFraction(100, 100), 0.0001f)
    }

    @Test
    fun `centered enlarged row start never goes left of the inset`() {
        assertEquals(10f, FloatingPillSizing.centeredRowStartX(232f, 300f, 10f), 0.0001f)
        assertEquals(10f, FloatingPillSizing.centeredRowStartX(232f, 212f, 10f), 0.0001f)
        assertEquals(36f, FloatingPillSizing.centeredRowStartX(232f, 160f, 10f), 0.0001f)
        assertEquals(5f, FloatingPillSizing.centeredRowStartX(0f, 100f, 5f), 0.0001f)
    }

    @Test
    fun `fit text size shrinks until width fits and clamps to minimum`() {
        val fitted = FloatingPillSizing.fitTextSize(
            baseSize = 18.5f,
            minSize = 11f,
            maxWidth = 150f,
            step = 0.5f,
            measure = { size -> size * 10f },
        )
        assertEquals(15f, fitted, 0.001f)

        val clamped = FloatingPillSizing.fitTextSize(
            baseSize = 18.5f,
            minSize = 11f,
            maxWidth = 20f,
            step = 0.5f,
            measure = { size -> size * 10f },
        )
        assertEquals(11f, clamped, 0.001f)

        val unchanged = FloatingPillSizing.fitTextSize(
            baseSize = 18.5f,
            minSize = 11f,
            maxWidth = 400f,
            step = 0.5f,
            measure = { size -> size * 10f },
        )
        assertEquals(18.5f, unchanged, 0.001f)
    }

    @Test
    fun `ellipsize keeps as much text as fits and falls back to ellipsis`() {
        val measure: (String) -> Float = { it.length * 10f }
        assertEquals("Пешеходный переход", FloatingPillSizing.ellipsize("Пешеходный переход", 300f, measure))
        assertEquals("Пешеходны…", FloatingPillSizing.ellipsize("Пешеходный переход", 100f, measure))
        assertEquals("…", FloatingPillSizing.ellipsize("Пешеходный переход", 5f, measure))
    }

    @Test
    fun `enlarged bottom bar top is anchored to the bottom inset`() {
        assertEquals(70f, FloatingPillSizing.enlargedBottomBarTop(88f, 12f, 6f), 0.0001f)
        assertEquals(140f, FloatingPillSizing.enlargedBottomBarTop(176f, 24f, 12f), 0.0001f)
        assertEquals(0f, FloatingPillSizing.enlargedBottomBarTop(10f, 12f, 6f), 0.0001f)
    }
}
