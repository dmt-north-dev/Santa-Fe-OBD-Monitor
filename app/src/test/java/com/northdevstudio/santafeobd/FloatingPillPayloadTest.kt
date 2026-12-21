package com.northdevstudio.santafeobd

import org.junit.Assert.assertTrue
import org.junit.Test

class FloatingPillPayloadTest {

    @Test
    fun `hazards toggle defaults to enabled`() {
        assertTrue(FloatingPillPayload().hazardsEnabled)
    }
}
