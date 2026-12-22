package com.northdevstudio.santafeobd

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FloatingPillBackgroundTest {

    @Test
    fun `solid fills are two-stop gradients so a stale shader is always replaced`() {
        listOf(
            0xFF065F46.toInt(),
            0xFFDC1E46.toInt(),
            0xFF111827.toInt(),
            0xFFFFFFFF.toInt(),
            0xBD0A0F1A.toInt(),
        ).forEach { color ->
            assertArrayEquals(intArrayOf(color, color), FloatingPillBackground.solidColors(color))
        }
    }

    @Test
    fun `camera fill is solid green without overspeed and solid red with overspeed`() {
        val ok = FloatingPillBackground.camera(overspeed = false)
        assertArrayEquals(
            intArrayOf(0xFF065F46.toInt(), 0xFF065F46.toInt()),
            ok.colors,
        )
        assertEquals(0xFF6EE7B7.toInt(), ok.borderColor)
        assertEquals(0xFFECFDF5.toInt(), ok.textColor)
        assertFalse(ok.pulsingBorder)

        val overspeed = FloatingPillBackground.camera(overspeed = true)
        assertArrayEquals(
            intArrayOf(0xFFDC1E46.toInt(), 0xFFDC1E46.toInt()),
            overspeed.colors,
        )
        assertEquals(0xFFFECDD3.toInt(), overspeed.borderColor)
        assertEquals(0xFFFFFFFF.toInt(), overspeed.textColor)
        assertTrue(overspeed.pulsingBorder)
    }

    @Test
    fun `hazard fill keeps gray gradient and never pulses`() {
        val hazard = FloatingPillBackground.hazard()
        assertArrayEquals(
            intArrayOf(0xFF4B5563.toInt(), 0xFF374151.toInt()),
            hazard.colors,
        )
        assertEquals(0xFF9CA3AF.toInt(), hazard.borderColor)
        assertEquals(0xFFFFFFFF.toInt(), hazard.textColor)
        assertFalse(hazard.pulsingBorder)
    }

    @Test
    fun `every pill state fill has at least two stops to reinstall the GradientDrawable shader`() {
        listOf(
            FloatingPillBackground.solidColors(0xFF111827.toInt()),
            FloatingPillBackground.camera(overspeed = false).colors,
            FloatingPillBackground.camera(overspeed = true).colors,
            FloatingPillBackground.hazard().colors,
        ).forEach { colors ->
            assertTrue("fill must use GradientDrawable.setColors(), not setColor()", colors.size >= 2)
        }
    }

    @Test
    fun `camera fill never reuses the hazard gray palette`() {
        val grayStops = setOf(
            FloatingPillBackground.hazard().colors[0],
            FloatingPillBackground.hazard().colors[1],
        )
        listOf(false, true).forEach { overspeed ->
            val fill = FloatingPillBackground.camera(overspeed).colors[0]
            assertFalse("camera fill $fill collides with hazard gray", fill in grayStops)
        }
    }
}
