package com.northdevstudio.santafeobd.camera

import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CameraFeedRetryTest {

    @Test
    fun `retries connect failure once and returns the successful result`() = runBlocking {
        var attempts = 0
        val result = CameraFeedRetry.runConnect(delayMs = 0L) {
            attempts += 1
            if (attempts == 1) throw ConnectException("Failed to connect to radarbase.info/176.114.90.122:443")
            "ok"
        }
        assertEquals("ok", result)
        assertEquals(2, attempts)
    }

    @Test
    fun `retries dns and timeout failures too`() = runBlocking {
        listOf(
            UnknownHostException("radarbase.info"),
            SocketTimeoutException("connect timed out"),
        ).forEach { failure ->
            var attempts = 0
            CameraFeedRetry.runConnect(delayMs = 0L) {
                attempts += 1
                if (attempts == 1) throw failure
                Unit
            }
            assertEquals("expected one retry for ${failure.javaClass.simpleName}", 2, attempts)
        }
    }

    @Test
    fun `does not retry non-connect io failures or runtime failures`() = runBlocking {
        var attempts = 0
        val io = runCatching {
            CameraFeedRetry.runConnect(delayMs = 0L) {
                attempts += 1
                throw IOException("malformed JSON")
            }
        }.exceptionOrNull()
        assertTrue(io is IOException)
        assertEquals(1, attempts)

        attempts = 0
        val runtime = runCatching {
            CameraFeedRetry.runConnect(delayMs = 0L) {
                attempts += 1
                throw IllegalStateException("boom")
            }
        }.exceptionOrNull()
        assertTrue(runtime is IllegalStateException)
        assertEquals(1, attempts)
    }

    @Test
    fun `gives up after the bounded number of attempts`() = runBlocking {
        var attempts = 0
        val thrown = runCatching {
            CameraFeedRetry.runConnect(delayMs = 0L) {
                attempts += 1
                throw ConnectException("still down")
            }
        }.exceptionOrNull()
        assertTrue(thrown is ConnectException)
        assertEquals(CameraFeedRetry.MAX_CONNECT_ATTEMPTS, attempts)
        assertEquals(2, attempts)
    }

    @Test
    fun `cancellation is not swallowed or retried`() = runBlocking {
        var attempts = 0
        val thrown = runCatching {
            CameraFeedRetry.runConnect(delayMs = 0L) {
                attempts += 1
                throw CancellationException("cancelled")
            }
        }.exceptionOrNull()
        assertTrue(thrown is CancellationException)
        assertEquals(1, attempts)
    }
}
