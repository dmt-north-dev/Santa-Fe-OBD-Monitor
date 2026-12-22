package com.northdevstudio.santafeobd.camera

import com.google.gson.Strictness
import com.google.gson.stream.JsonReader
import com.google.gson.stream.JsonToken
import com.google.gson.stream.JsonWriter
import com.northdevstudio.santafeobd.BuildConfig
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.zip.GZIPInputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

data class CameraDbLocalMeta(
    val etag: String? = null,
    val lastModified: String? = null,
    val lastSuccessWallMs: Long = 0L,
    val build: Int = 0,
    val generatedAtEpochSec: Long = 0L,
    val cameraCount: Int = 0,
    val sourceUrl: String = "",
    val filterVersion: Int = 0,
)

data class CameraDbLoadResult(
    val database: CameraDatabase,
    val meta: CameraDbLocalMeta?,
    val restoredFromBackup: Boolean,
)

sealed interface CameraUpdateResult {
    data object NoFeedUrl : CameraUpdateResult

    data class SkippedTtl(
        val meta: CameraDbLocalMeta,
    ) : CameraUpdateResult

    data class NotModified(
        val meta: CameraDbLocalMeta,
    ) : CameraUpdateResult

    data class Updated(
        val database: CameraDatabase,
        val meta: CameraDbLocalMeta,
        val validCount: Int,
        val rejectedCount: Int,
    ) : CameraUpdateResult

    data class Error(
        val message: String,
        val httpStatusCode: Int? = null,
        val cause: Throwable? = null,
    ) : CameraUpdateResult
}

/**
 * Manages streaming camera feed downloads (RadarBase `main_extended.json`/`main.json`, `santafe-cameras/v1`),
 * local `.json`/`.json.gz` imports, conditional HTTP caching (`ETag`/`If-Modified-Since`/304),
 * 24h TTL gating, single-flight deduplication, and atomic on-disk persistence
 * (`.tmp -> cameras_v1.bin + .bak + meta.json`) with automatic `.bak` rollback on primary corruption.
 */
class CameraDbUpdater(
    private val storageDir: File,
    private val defaultFeedUrl: String = BuildConfig.DEFAULT_CAMERA_FEED_URL.ifBlank { DEFAULT_RADARBASE_FEED_URL },
    private val ttlMs: Long = DEFAULT_TTL_MS,
    private val parseConfig: CameraFeedParseConfig = CameraFeedParseConfig(),
    private val connectTimeoutMs: Int = DEFAULT_CONNECT_TIMEOUT_MS,
    private val readTimeoutMs: Int = DEFAULT_READ_TIMEOUT_MS,
    private val wallClockMs: () -> Long = { System.currentTimeMillis() },
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    private val primaryFile = File(storageDir, PRIMARY_FILE_NAME)
    private val backupFile = File(storageDir, BACKUP_FILE_NAME)
    private val primaryTmpFile = File(storageDir, PRIMARY_TMP_FILE_NAME)
    private val metaFile = File(storageDir, META_FILE_NAME)
    private val metaTmpFile = File(storageDir, META_TMP_FILE_NAME)

    private val storageMutex = Mutex()
    private val flightLock = Any()
    private var inFlightUrl: String? = null
    private var inFlightDeferred: CompletableDeferred<CameraUpdateResult>? = null

    /**
     * Clears the in-flight marker for [deferred] before the owner completes it, so a waiting
     * caller woken by `complete(...)` (or `FLIGHT_CANCELLED`) can immediately retry as the new
     * owner instead of re-joining the just-completed flight.
     */
    private fun releaseFlight(deferred: CompletableDeferred<CameraUpdateResult>) {
        synchronized(flightLock) {
            if (inFlightDeferred === deferred) {
                inFlightDeferred = null
                inFlightUrl = null
            }
        }
    }

    suspend fun loadDatabase(): CameraDbLoadResult? = withContext(ioDispatcher) {
        storageMutex.withLock {
            decodeFileOrNull(primaryFile)?.let { db ->
                return@withLock CameraDbLoadResult(
                    database = db,
                    meta = readMetaOrNull(),
                    restoredFromBackup = false,
                )
            }

            val backupDb = decodeFileOrNull(backupFile) ?: return@withLock null
            restoreBackupToPrimaryUnsafe()
            val prevMeta = readMetaOrNull()
            val healedMeta = CameraDbLocalMeta(
                etag = null,
                lastModified = null,
                lastSuccessWallMs = 0L,
                build = backupDb.meta.build,
                generatedAtEpochSec = backupDb.meta.generatedAtEpochSec,
                cameraCount = backupDb.size,
                sourceUrl = prevMeta?.sourceUrl.orEmpty(),
                filterVersion = prevMeta?.filterVersion ?: 0,
            )
            runCatching { writeMetaAtomicallyUnsafe(healedMeta) }
            CameraDbLoadResult(
                database = backupDb,
                meta = healedMeta,
                restoredFromBackup = true,
            )
        }
    }

    suspend fun loadMeta(): CameraDbLocalMeta? = withContext(ioDispatcher) {
        storageMutex.withLock { readMetaOrNull() }
    }

    suspend fun updateIfNeeded(
        feedUrl: String = defaultFeedUrl,
        force: Boolean = false,
    ): CameraUpdateResult {
        val targetUrl = feedUrl.trim()
        if (targetUrl.isEmpty()) {
            return CameraUpdateResult.NoFeedUrl
        }
        if (!isAllowedFeedUrl(targetUrl)) {
            return CameraUpdateResult.Error(
                message = "Disallowed camera feed URL (only https or loopback http allowed)",
            )
        }

        while (true) {
            var joinExisting: CompletableDeferred<CameraUpdateResult>? = null
            var waitOther: CompletableDeferred<CameraUpdateResult>? = null
            var ownDeferred: CompletableDeferred<CameraUpdateResult>? = null

            synchronized(flightLock) {
                val active = inFlightDeferred
                when {
                    active == null -> {
                        val created = CompletableDeferred<CameraUpdateResult>()
                        inFlightUrl = targetUrl
                        inFlightDeferred = created
                        ownDeferred = created
                    }

                    inFlightUrl == targetUrl -> {
                        joinExisting = active
                    }

                    else -> {
                        waitOther = active
                    }
                }
            }

            val joined = joinExisting
            if (joined != null) {
                val result = joined.await()
                if (result === FLIGHT_CANCELLED) {
                    // Owner was cancelled before producing a result: retry as the new owner.
                    continue
                }
                return result
            }
            if (waitOther != null) {
                waitOther.await()
                continue
            }

            val deferred = requireNotNull(ownDeferred)
            return try {
                val result = withContext(ioDispatcher) {
                    executeHttpUpdate(targetUrl, force)
                }
                releaseFlight(deferred)
                deferred.complete(result)
                result
            } catch (e: CancellationException) {
                releaseFlight(deferred)
                deferred.complete(FLIGHT_CANCELLED)
                throw e
            } catch (t: Throwable) {
                val error = CameraUpdateResult.Error(
                    message = t.message ?: t.javaClass.simpleName,
                    cause = t,
                )
                releaseFlight(deferred)
                deferred.complete(error)
                error
            }
        }
    }

    suspend fun importLocalJson(
        file: File,
        sourceLabel: String = LOCAL_IMPORT_SOURCE,
    ): CameraUpdateResult = importLocalJson(
        inputProvider = { FileInputStream(file) },
        sourceLabel = sourceLabel,
    )

    suspend fun importLocalJson(
        inputProvider: () -> InputStream,
        sourceLabel: String = LOCAL_IMPORT_SOURCE,
    ): CameraUpdateResult {
        while (true) {
            var waitOther: CompletableDeferred<CameraUpdateResult>? = null
            var ownDeferred: CompletableDeferred<CameraUpdateResult>? = null

            synchronized(flightLock) {
                val active = inFlightDeferred
                if (active == null) {
                    val created = CompletableDeferred<CameraUpdateResult>()
                    inFlightUrl = null
                    inFlightDeferred = created
                    ownDeferred = created
                } else {
                    waitOther = active
                }
            }

            val other = waitOther
            if (other != null) {
                other.await()
                continue
            }

            val deferred = requireNotNull(ownDeferred)
            return try {
                val result = executeLocalImport(inputProvider, sourceLabel)
                releaseFlight(deferred)
                deferred.complete(result)
                result
            } catch (e: CancellationException) {
                releaseFlight(deferred)
                deferred.complete(FLIGHT_CANCELLED)
                throw e
            } catch (t: Throwable) {
                val error = CameraUpdateResult.Error(
                    message = t.message ?: t.javaClass.simpleName,
                    cause = t,
                )
                releaseFlight(deferred)
                deferred.complete(error)
                error
            }
        }
    }

    private suspend fun executeLocalImport(
        inputProvider: () -> InputStream,
        sourceLabel: String,
    ): CameraUpdateResult = withContext(ioDispatcher) {
        try {
            val parseResult = inputProvider().use { stream ->
                parseFeed(BufferedInputStream(stream), sourceLabel, parseConfig)
            }
            val newMeta = CameraDbLocalMeta(
                etag = null,
                lastModified = null,
                lastSuccessWallMs = wallClockMs(),
                build = parseResult.database.meta.build,
                generatedAtEpochSec = parseResult.database.meta.generatedAtEpochSec,
                cameraCount = parseResult.database.size,
                sourceUrl = sourceLabel,
                filterVersion = CURRENT_FILTER_VERSION,
            )
            storageMutex.withLock {
                persistAtomicallyUnsafe(parseResult.database, newMeta)
            }
            CameraUpdateResult.Updated(
                database = parseResult.database,
                meta = newMeta,
                validCount = parseResult.validCount,
                rejectedCount = parseResult.rejectedCount,
            )
        } catch (e: CancellationException) {
            throw e
        } catch (t: Throwable) {
            CameraUpdateResult.Error(
                message = t.message ?: t.javaClass.simpleName,
                cause = t,
            )
        }
    }

    private suspend fun executeHttpUpdate(
        targetUrl: String,
        force: Boolean,
    ): CameraUpdateResult {
        val (currentMeta, primaryHealthy) = storageMutex.withLock {
            readMetaOrNull() to (primaryFile.isFile && primaryFile.length() >= MIN_CACHED_DB_BYTES)
        }

        val canUseCachedMeta = primaryHealthy && currentMeta != null &&
            currentMeta.sourceUrl == targetUrl &&
            currentMeta.filterVersion == CURRENT_FILTER_VERSION
        if (!force && canUseCachedMeta) {
            val ageMs = wallClockMs() - currentMeta.lastSuccessWallMs
            if (ageMs in 0L until ttlMs) {
                return CameraUpdateResult.SkippedTtl(currentMeta)
            }
        }

        val ifNoneMatch = if (canUseCachedMeta) currentMeta?.etag?.takeIf { it.isNotBlank() } else null
        val ifModifiedSince = if (canUseCachedMeta) currentMeta?.lastModified?.takeIf { it.isNotBlank() } else null

        var currentUrl = targetUrl
        var redirects = 0
        while (true) {
            val opened = try {
                openConnectionWithStatus(
                    urlStr = currentUrl,
                    ifNoneMatch = ifNoneMatch,
                    ifModifiedSince = ifModifiedSince,
                )
            } catch (e: CancellationException) {
                throw e
            } catch (t: Throwable) {
                return CameraUpdateResult.Error(
                    message = t.message ?: t.javaClass.simpleName,
                    cause = t,
                )
            }
            val connection = opened.first
            try {
                val status = opened.second
                if (status in REDIRECT_STATUS_CODES) {
                    if (redirects >= MAX_REDIRECTS) {
                        return CameraUpdateResult.Error(
                            message = "Too many redirects (>$MAX_REDIRECTS)",
                            httpStatusCode = status,
                        )
                    }
                    val location = connection.getHeaderField("Location")?.trim()
                    if (location.isNullOrEmpty()) {
                        return CameraUpdateResult.Error(
                            message = "HTTP $status redirect missing Location header",
                            httpStatusCode = status,
                        )
                    }
                    val resolved = URI(currentUrl).resolve(location).toString()
                    if (!isAllowedFeedUrl(resolved)) {
                        return CameraUpdateResult.Error(
                            message = "Redirect to disallowed URL rejected",
                            httpStatusCode = status,
                        )
                    }
                    currentUrl = resolved
                    redirects++
                    continue
                }

                when (status) {
                    HttpURLConnection.HTTP_NOT_MODIFIED -> {
                        val responseEtag = connection.getHeaderField("ETag")?.trim()?.takeIf { it.isNotEmpty() }
                        val responseLastMod = connection.getHeaderField("Last-Modified")?.trim()?.takeIf { it.isNotEmpty() }
                        val refreshedMeta = (currentMeta ?: CameraDbLocalMeta(sourceUrl = targetUrl)).copy(
                            etag = responseEtag ?: currentMeta?.etag,
                            lastModified = responseLastMod ?: currentMeta?.lastModified,
                            lastSuccessWallMs = wallClockMs(),
                            sourceUrl = targetUrl,
                            filterVersion = currentMeta?.filterVersion ?: 0,
                        )
                        storageMutex.withLock {
                            writeMetaAtomicallyUnsafe(refreshedMeta)
                        }
                        return CameraUpdateResult.NotModified(refreshedMeta)
                    }

                    HttpURLConnection.HTTP_OK -> {
                        val contentLength = connection.contentLengthLong
                        if (contentLength > parseConfig.maxBytes) {
                            return CameraUpdateResult.Error(
                                message = "Feed Content-Length ($contentLength) exceeds limit (${parseConfig.maxBytes})",
                                httpStatusCode = status,
                            )
                        }
                        val responseEtag = connection.getHeaderField("ETag")?.trim()?.takeIf { it.isNotEmpty() }
                        val responseLastMod = connection.getHeaderField("Last-Modified")?.trim()?.takeIf { it.isNotEmpty() }
                        val isGzip = connection.contentEncoding.equals("gzip", ignoreCase = true)

                        val parseResult = connection.inputStream.use { rawStream ->
                            val wireBounded = WireSizeLimitInputStream(rawStream, parseConfig.maxBytes)
                            val decodedStream = if (isGzip) {
                                GZIPInputStream(wireBounded)
                            } else {
                                wireBounded
                            }
                            decodedStream.use { effectiveStream ->
                                parseFeed(effectiveStream, targetUrl, parseConfig)
                            }
                        }

                        val newMeta = CameraDbLocalMeta(
                            etag = responseEtag,
                            lastModified = responseLastMod,
                            lastSuccessWallMs = wallClockMs(),
                            build = parseResult.database.meta.build,
                            generatedAtEpochSec = parseResult.database.meta.generatedAtEpochSec,
                            cameraCount = parseResult.database.size,
                            sourceUrl = targetUrl,
                            filterVersion = CURRENT_FILTER_VERSION,
                        )
                        storageMutex.withLock {
                            persistAtomicallyUnsafe(parseResult.database, newMeta)
                        }
                        return CameraUpdateResult.Updated(
                            database = parseResult.database,
                            meta = newMeta,
                            validCount = parseResult.validCount,
                            rejectedCount = parseResult.rejectedCount,
                        )
                    }

                    else -> {
                        return CameraUpdateResult.Error(
                            message = "Unexpected HTTP status $status while fetching camera feed",
                            httpStatusCode = status,
                        )
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (t: Throwable) {
                return CameraUpdateResult.Error(
                    message = t.message ?: t.javaClass.simpleName,
                    cause = t,
                )
            } finally {
                connection.disconnect()
            }
        }
    }

    private fun parseFeed(
        stream: InputStream,
        sourceUrl: String,
        config: CameraFeedParseConfig,
    ): CameraFeedParseResult {
        val buffered = if (stream is BufferedInputStream) stream else BufferedInputStream(stream, 8192)
        buffered.mark(2)
        val magic0 = buffered.read()
        val magic1 = buffered.read()
        buffered.reset()
        val decoded = if (magic0 == 0x1f && magic1 == 0x8b) {
            BufferedInputStream(GZIPInputStream(buffered), 8192)
        } else {
            buffered
        }
        return decoded.use { effectiveStream ->
            val useRadarBase = RadarBaseFeedParser.matchesFeedUrl(sourceUrl) || run {
                effectiveStream.mark(FEED_SNIFF_MARK_LIMIT)
                val prefixBytes = ByteArray(FEED_SNIFF_BYTES)
                var len = 0
                while (len < prefixBytes.size) {
                    val read = effectiveStream.read(prefixBytes, len, prefixBytes.size - len)
                    if (read <= 0) break
                    len += read
                }
                effectiveStream.reset()
                RadarBaseFeedParser.looksLikeFeedPrefix(String(prefixBytes, 0, len, StandardCharsets.UTF_8))
            }
            if (useRadarBase) {
                RadarBaseFeedParser.parse(effectiveStream, config)
            } else {
                CameraFeedParser.parse(effectiveStream, config)
            }
        }
    }

    private suspend fun openConnectionWithStatus(
        urlStr: String,
        ifNoneMatch: String?,
        ifModifiedSince: String?,
    ): Pair<HttpURLConnection, Int> =
        CameraFeedRetry.runConnect {
            val connection = openValidatedConnection(
                urlStr = urlStr,
                ifNoneMatch = ifNoneMatch,
                ifModifiedSince = ifModifiedSince,
            )
            try {
                connection to connection.responseCode
            } catch (e: IOException) {
                connection.disconnect()
                throw e
            }
        }

    private fun openValidatedConnection(
        urlStr: String,
        ifNoneMatch: String?,
        ifModifiedSince: String?,
    ): HttpURLConnection {
        val conn = URL(urlStr).openConnection() as? HttpURLConnection
            ?: throw IOException("URL did not open an HttpURLConnection")
        conn.requestMethod = "GET"
        conn.connectTimeout = connectTimeoutMs
        conn.readTimeout = readTimeoutMs
        conn.useCaches = false
        conn.instanceFollowRedirects = false
        conn.setRequestProperty("Accept", "application/json")
        // Do NOT set Accept-Encoding manually: Android HttpURLConnection sends gzip automatically
        // and transparently decompresses responses only when Accept-Encoding is left unset.
        if (!ifNoneMatch.isNullOrBlank()) {
            conn.setRequestProperty("If-None-Match", ifNoneMatch)
        }
        if (!ifModifiedSince.isNullOrBlank()) {
            conn.setRequestProperty("If-Modified-Since", ifModifiedSince)
        }
        return conn
    }

    private fun persistAtomicallyUnsafe(
        database: CameraDatabase,
        meta: CameraDbLocalMeta,
    ) {
        ensureStorageDir()
        var rotatedPrimaryToBackup = false
        try {
            FileOutputStream(primaryTmpFile).use { fos ->
                val bos = BufferedOutputStream(fos)
                CameraBinaryCodec.encode(database, bos)
                bos.flush()
                fos.fd.sync()
            }

            if (primaryFile.isFile && decodeFileOrNull(primaryFile) != null) {
                moveReplacing(primaryFile, backupFile)
                rotatedPrimaryToBackup = true
            }

            moveReplacing(primaryTmpFile, primaryFile)
            writeMetaAtomicallyUnsafe(meta)
        } catch (t: Throwable) {
            if (rotatedPrimaryToBackup && !primaryFile.isFile && backupFile.isFile) {
                runCatching { copyFileViaTmpUnsafe(backupFile, primaryFile) }
            }
            throw t
        } finally {
            if (primaryTmpFile.exists()) {
                primaryTmpFile.delete()
            }
        }
    }

    private fun restoreBackupToPrimaryUnsafe() {
        ensureStorageDir()
        if (!backupFile.isFile) return
        copyFileViaTmpUnsafe(backupFile, primaryFile)
    }

    private fun copyFileViaTmpUnsafe(source: File, target: File) {
        try {
            FileInputStream(source).use { fis ->
                FileOutputStream(primaryTmpFile).use { fos ->
                    fis.copyTo(fos)
                    fos.flush()
                    fos.fd.sync()
                }
            }
            moveReplacing(primaryTmpFile, target)
        } finally {
            if (primaryTmpFile.exists()) {
                primaryTmpFile.delete()
            }
        }
    }

    private fun writeMetaAtomicallyUnsafe(meta: CameraDbLocalMeta) {
        ensureStorageDir()
        try {
            FileOutputStream(metaTmpFile).use { fos ->
                val writer = JsonWriter(BufferedWriter(OutputStreamWriter(fos, StandardCharsets.UTF_8)))
                writer.beginObject()
                if (!meta.etag.isNullOrBlank()) {
                    writer.name("etag").value(meta.etag)
                }
                if (!meta.lastModified.isNullOrBlank()) {
                    writer.name("lastModified").value(meta.lastModified)
                }
                writer.name("lastSuccessWallMs").value(meta.lastSuccessWallMs)
                writer.name("build").value(meta.build)
                writer.name("generatedAtEpochSec").value(meta.generatedAtEpochSec)
                writer.name("cameraCount").value(meta.cameraCount)
                writer.name("sourceUrl").value(meta.sourceUrl)
                writer.name("filterVersion").value(meta.filterVersion)
                writer.endObject()
                writer.flush()
                fos.fd.sync()
            }
            moveReplacing(metaTmpFile, metaFile)
        } finally {
            if (metaTmpFile.exists()) {
                metaTmpFile.delete()
            }
        }
    }

    private fun readMetaOrNull(): CameraDbLocalMeta? {
        if (!metaFile.isFile) return null
        return runCatching {
            FileInputStream(metaFile).use { fis ->
                JsonReader(BufferedReader(InputStreamReader(fis, StandardCharsets.UTF_8))).use { reader ->
                    reader.strictness = Strictness.STRICT
                    var etag: String? = null
                    var lastModified: String? = null
                    var lastSuccessWallMs = 0L
                    var build = 0
                    var generatedAtEpochSec = 0L
                    var cameraCount = 0
                    var sourceUrl = ""
                    var filterVersion = 0

                    reader.beginObject()
                    while (reader.hasNext()) {
                        when (reader.nextName()) {
                            "etag" -> etag = readNullableString(reader)
                            "lastModified" -> lastModified = readNullableString(reader)
                            "lastSuccessWallMs" -> lastSuccessWallMs = reader.nextLong()
                            "build" -> build = reader.nextInt()
                            "generatedAtEpochSec" -> generatedAtEpochSec = reader.nextLong()
                            "cameraCount" -> cameraCount = reader.nextInt()
                            "sourceUrl" -> sourceUrl = readNullableString(reader).orEmpty()
                            "filterVersion" -> filterVersion = reader.nextInt()
                            else -> reader.skipValue()
                        }
                    }
                    reader.endObject()
                    CameraDbLocalMeta(
                        etag = etag,
                        lastModified = lastModified,
                        lastSuccessWallMs = lastSuccessWallMs,
                        build = build,
                        generatedAtEpochSec = generatedAtEpochSec,
                        cameraCount = cameraCount,
                        sourceUrl = sourceUrl,
                        filterVersion = filterVersion,
                    )
                }
            }
        }.getOrNull()
    }

    private fun readNullableString(reader: JsonReader): String? {
        return if (reader.peek() == JsonToken.NULL) {
            reader.nextNull()
            null
        } else {
            reader.nextString()
        }
    }

    private fun decodeFileOrNull(file: File): CameraDatabase? {
        if (!file.isFile) return null
        return runCatching {
            FileInputStream(file).use { fis ->
                CameraBinaryCodec.decode(BufferedInputStream(fis))
            }
        }.getOrNull()
    }

    private fun ensureStorageDir() {
        if (!storageDir.exists() && !storageDir.mkdirs() && !storageDir.isDirectory) {
            throw IOException("Unable to create camera storage directory: ${storageDir.absolutePath}")
        }
    }

    private fun moveReplacing(source: File, target: File) {
        try {
            Files.move(
                source.toPath(),
                target.toPath(),
                StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE,
            )
        } catch (_: IOException) {
            Files.move(
                source.toPath(),
                target.toPath(),
                StandardCopyOption.REPLACE_EXISTING,
            )
        }
    }

    private class WireSizeLimitInputStream(
        private val delegate: InputStream,
        private val maxBytes: Long,
    ) : InputStream() {
        private var total = 0L

        override fun read(): Int {
            val b = delegate.read()
            if (b != -1) {
                total++
                if (total > maxBytes) {
                    throw CameraFeedTooLargeException("HTTP response exceeds max size of $maxBytes bytes")
                }
            }
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            val count = delegate.read(b, off, len)
            if (count > 0) {
                total += count
                if (total > maxBytes) {
                    throw CameraFeedTooLargeException("HTTP response exceeds max size of $maxBytes bytes")
                }
            }
            return count
        }

        override fun close() {
            delegate.close()
        }
    }

    companion object {
        const val PRIMARY_FILE_NAME = "cameras_v1.bin"
        const val BACKUP_FILE_NAME = "cameras_v1.bin.bak"
        private const val PRIMARY_TMP_FILE_NAME = "cameras_v1.bin.tmp"
        const val META_FILE_NAME = "meta.json"
        private const val META_TMP_FILE_NAME = "meta.json.tmp"
        const val LOCAL_IMPORT_SOURCE = "local://import"
        const val DEFAULT_RADARBASE_FEED_URL = "https://radarbase.info/export/cache/RU/main_extended.json.gz"
        private const val FEED_SNIFF_BYTES = 1024
        private const val FEED_SNIFF_MARK_LIMIT = 2048
        private const val MIN_CACHED_DB_BYTES = 28L
        const val CURRENT_FILTER_VERSION = 3

        const val DEFAULT_TTL_MS = 24L * 60L * 60L * 1000L
        const val DEFAULT_CONNECT_TIMEOUT_MS = 10_000
        const val DEFAULT_READ_TIMEOUT_MS = 30_000

        private const val MAX_REDIRECTS = 3
        private val REDIRECT_STATUS_CODES = setOf(301, 302, 303, 307, 308)
        private val LOOPBACK_HOSTS = setOf("127.0.0.1", "localhost", "::1", "[::1]")

        // Completing (not cancelling) the in-flight deferred with this sentinel lets a
        // still-active waiter detect the owner's cancellation and retry as the new owner,
        // instead of receiving a spurious CancellationException it never caused.
        private val FLIGHT_CANCELLED = CameraUpdateResult.Error(message = "Camera update flight was cancelled")

        fun isAllowedFeedUrl(rawUrl: String): Boolean {
            val trimmed = rawUrl.trim()
            if (trimmed.isEmpty()) return false
            val uri = runCatching { URI(trimmed) }.getOrNull() ?: return false
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase()?.takeIf { it.isNotBlank() } ?: return false
            return when (scheme) {
                "https" -> true
                "http" -> host in LOOPBACK_HOSTS
                else -> false
            }
        }
    }
}
