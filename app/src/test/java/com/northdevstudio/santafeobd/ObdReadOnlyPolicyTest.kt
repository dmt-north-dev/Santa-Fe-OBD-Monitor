package com.northdevstudio.santafeobd

import org.junit.Assert.assertThrows
import org.junit.Test

class ObdReadOnlyPolicyTest {

    @Test
    fun `allows read-only OBD and AT commands`() {
        val allowed = listOf(
            "ATZ\r",
            "ATE0\r",
            "ATSH 7E0\r",
            "010C\r",
            "010B\r",
            "2101\r",
            "21A0\r",
            "03\r",
            "0902\r",
            "01 0C\r",
        )
        allowed.forEach { payload ->
            ObdReadOnlyPolicy.assertAllowed(payload)
        }
    }

    @Test
    fun `blocks every service outside the read-only allowlist`() {
        val forbidden = listOf(
            "04", "05", "07", "08", "0A", "10", "11", "14", "27", "2E", "2F", "31", "34", "35", "36", "37", "3D",
        )
        forbidden.forEach { prefix ->
            assertThrows(SecurityException::class.java) {
                ObdReadOnlyPolicy.assertAllowed("${prefix}01\r")
            }
        }
    }

    @Test
    fun `blocks whitespace control and multiline bypass attempts`() {
        val bypasses = listOf(
            "0 4\r",
            "0\u00004\r",
            "\r04\r",
            "010C\r04\r",
            "010C\n14 FF",
            "0-4\r",
        )
        bypasses.forEach { payload ->
            assertThrows(SecurityException::class.java) {
                ObdReadOnlyPolicy.assertAllowed(payload)
            }
        }
    }

    @Test
    fun `rejects empty payload`() {
        listOf("", "\r\n", "   ").forEach { payload ->
            assertThrows(SecurityException::class.java) {
                ObdReadOnlyPolicy.assertAllowed(payload)
            }
        }
    }
}
