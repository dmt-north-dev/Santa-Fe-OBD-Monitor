package com.northdevstudio.santafeobd

import java.util.Locale

/**
 * Native-boundary mirror of the web read-only OBD policy (allowlist).
 * Only the read-only diagnostic services the app actually uses are permitted:
 * 01 (current data), 02 (freeze frame), 03 (stored DTCs), 09 (vehicle info),
 * 21/22 (read data by id). Everything else — including Mode 04 (Clear DTC) and
 * session/reset/write services — is blocked.
 */
object ObdReadOnlyPolicy {
    private val ALLOWED_OBD_PREFIXES = setOf(
        "01",
        "02",
        "03",
        "09",
        "21",
        "22",
    )

    fun assertAllowed(payload: String) {
        val commands = payload
            .split('\r', '\n')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        if (commands.isEmpty()) {
            throw SecurityException("Пустая команда заблокирована политикой read-only")
        }
        for (command in commands) {
            val compact = command
                .filter { it.isLetterOrDigit() }
                .uppercase(Locale.US)
            if (compact.isEmpty()) {
                throw SecurityException("Пустая команда заблокирована политикой read-only")
            }
            if (compact.startsWith("AT")) {
                continue
            }
            val servicePrefix = compact.take(2)
            if (servicePrefix !in ALLOWED_OBD_PREFIXES) {
                throw SecurityException(
                    "Заблокировано политикой read-only: команда $compact запрещена (только чтение)",
                )
            }
        }
    }
}
