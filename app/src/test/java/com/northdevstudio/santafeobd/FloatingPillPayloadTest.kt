package com.northdevstudio.santafeobd

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FloatingPillPayloadTest {

    @Test
    fun `hazards toggle defaults to enabled`() {
        assertTrue(FloatingPillPayload().hazardsEnabled)
    }

    @Test
    fun `sanitizeForRestore strips stale live telemetry and alerts while preserving persisted settings and hours`() {
        val persisted = FloatingPillPayload(
            enabled = true,
            visibility = "always",
            hazardsEnabled = false,
            contentMode = "mix",
            sizeMode = "enlarged",
            theme = "glass",
            resolvedAppTheme = "light",
            accentHex = 0xFFF59E0B.toInt(),
            accentOnSolidHex = 0xFF111827.toInt(),
            hours = 142.6,
            limit = 250.0,
            recording = true,
            resourceStatus = "warn",
            coolantTempC = 93.0,
            atfTempC = 86.0,
            isEcuLive = true,
            longPressCycleEnabled = false,
            alertEscalationEnabled = true,
            alertLevel = "crit",
            alertLabel = "ОЖ 108 °C",
            alertTargetTab = "engine",
            alertTabCaption = "Двигатель",
            infoBannerText = "ДВС прогрет · 75 °C",
        )

        val restored = persisted.sanitizeForRestore()

        assertTrue(restored.enabled)
        assertEquals("always", restored.visibility)
        assertFalse(restored.hazardsEnabled)
        assertEquals("mix", restored.contentMode)
        assertEquals("enlarged", restored.sizeMode)
        assertEquals("glass", restored.theme)
        assertEquals("light", restored.resolvedAppTheme)
        assertEquals(0xFFF59E0B.toInt(), restored.accentHex)
        assertEquals(0xFF111827.toInt(), restored.accentOnSolidHex)
        assertEquals(142.6, restored.hours, 0.0001)
        assertEquals(250.0, restored.limit, 0.0001)
        assertEquals("warn", restored.resourceStatus)
        assertFalse(restored.longPressCycleEnabled)
        assertTrue(restored.alertEscalationEnabled)

        assertFalse(restored.isEcuLive)
        assertFalse(restored.recording)
        assertNull(restored.coolantTempC)
        assertNull(restored.atfTempC)
        assertEquals("none", restored.alertLevel)
        assertEquals("", restored.alertLabel)
        assertEquals("", restored.alertTargetTab)
        assertEquals("", restored.alertTabCaption)
        assertEquals("", restored.infoBannerText)
    }
}
