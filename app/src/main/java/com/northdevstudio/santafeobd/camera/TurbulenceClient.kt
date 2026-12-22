package com.northdevstudio.santafeobd.camera

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

data class TurbulenceBbox(
    val westLng: Double,
    val southLat: Double,
    val eastLng: Double,
    val northLat: Double,
)

data class TurbulenceCluster(
    val id: String,
    val lat: Double,
    val lng: Double,
    val dirDeg: Int,
    val severity: Int,
    val size: Int,
    val points: Int,
    val type: Int = 0,
)

fun interface TurbulenceTransport {
    fun postJson(url: String, body: String, connectTimeoutMs: Int, readTimeoutMs: Int): String
}

object HttpUrlConnectionTransport : TurbulenceTransport {
    override fun postJson(url: String, body: String, connectTimeoutMs: Int, readTimeoutMs: Int): String {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = connectTimeoutMs
            readTimeout = readTimeoutMs
            doOutput = true
            useCaches = false
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            setRequestProperty("Accept", "application/json")
        }
        try {
            connection.outputStream.use { out ->
                out.write(body.toByteArray(StandardCharsets.UTF_8))
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status !in 200..299) {
                throw IOException("Turbulence RPC HTTP $status")
            }
            return text
        } finally {
            connection.disconnect()
        }
    }
}

object TurbulenceClustersParser {
    fun parseResponse(raw: String): List<TurbulenceCluster> {
        val root = try {
            JsonParser.parseString(raw)
        } catch (e: Exception) {
            throw IOException("Turbulence RPC: malformed JSON", e)
        }
        if (!root.isJsonObject) throw IOException("Turbulence RPC: response is not a JSON object")
        val obj = root.asJsonObject
        val error = obj.get("error")
        if (error != null && !error.isJsonNull) {
            val message = error.takeIf { it.isJsonObject }
                ?.asJsonObject?.get("message")?.takeIf { it.isJsonPrimitive }?.asString
                ?: error.toString()
            throw IOException("Turbulence RPC error: ${message.take(160)}")
        }
        val result = obj.get("result")
        if (result == null || !result.isJsonArray) {
            throw IOException("Turbulence RPC: missing result array")
        }
        val clusters = ArrayList<TurbulenceCluster>(result.asJsonArray.size())
        for (element in result.asJsonArray) {
            parseCluster(element)?.let(clusters::add)
        }
        return clusters
    }

    private fun parseCluster(element: JsonElement): TurbulenceCluster? {
        if (!element.isJsonObject) return null
        val obj = element.asJsonObject
        val id = obj.stringOrNull("id")?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val lat = obj.doubleOrNull("lat") ?: return null
        val lng = obj.doubleOrNull("lng") ?: return null
        if (!lat.isFinite() || !lng.isFinite()) return null
        if (lat !in -90.0..90.0 || lng !in -180.0..180.0) return null
        val dir = obj.intOrNull("dir") ?: return null
        val severity = obj.intOrNull("severity")?.takeIf { it in MIN_SEVERITY..MAX_SEVERITY } ?: 1
        val size = obj.intOrNull("size")?.takeIf { it in MIN_SIZE..MAX_SIZE } ?: 1
        val points = (obj.intOrNull("points") ?: 1).coerceAtLeast(0)
        val type = obj.intOrNull("type")?.takeIf { it in MIN_TYPE..MAX_TYPE } ?: 0
        return TurbulenceCluster(
            id = id,
            lat = lat,
            lng = lng,
            dirDeg = CameraDatabase.normalizeDegrees(dir),
            severity = severity,
            size = size,
            points = points,
            type = type,
        )
    }

    private fun JsonObject.stringOrNull(name: String): String? {
        val value = get(name) ?: return null
        return if (value.isJsonPrimitive && value.asJsonPrimitive.isString) value.asString else null
    }

    private fun JsonObject.doubleOrNull(name: String): Double? {
        val value = get(name) ?: return null
        if (!value.isJsonPrimitive || !value.asJsonPrimitive.isNumber) return null
        return value.asDouble
    }

    private fun JsonObject.intOrNull(name: String): Int? {
        val value = get(name) ?: return null
        if (!value.isJsonPrimitive || !value.asJsonPrimitive.isNumber) return null
        val double = value.asDouble
        if (!double.isFinite()) return null
        return Math.round(double).toInt()
    }

    private const val MIN_SEVERITY = 1
    private const val MAX_SEVERITY = 5
    private const val MIN_SIZE = 1
    private const val MAX_SIZE = 5
    private const val MIN_TYPE = 0
    private const val MAX_TYPE = 6
}

class TurbulenceRpcClient(
    private val endpoint: String,
    private val transport: TurbulenceTransport = HttpUrlConnectionTransport,
    private val connectTimeoutMs: Int = DEFAULT_CONNECT_TIMEOUT_MS,
    private val readTimeoutMs: Int = DEFAULT_READ_TIMEOUT_MS,
) {
    fun fetchClusters(bbox: TurbulenceBbox): List<TurbulenceCluster> {
        val raw = transport.postJson(endpoint, buildRequestJson(bbox), connectTimeoutMs, readTimeoutMs)
        return TurbulenceClustersParser.parseResponse(raw)
    }

    internal fun buildRequestJson(bbox: TurbulenceBbox): String {
        val params = JsonObject().apply {
            addProperty("westLng", bbox.westLng)
            addProperty("southLat", bbox.southLat)
            addProperty("eastLng", bbox.eastLng)
            addProperty("northLat", bbox.northLat)
            addProperty("period", PERIOD)
            addProperty("z", ZOOM)
            addProperty("debug", true)
            addProperty("sort", SORT)
            addProperty("tid", "")
            add("filterType", JsonArray())
            add("filterSize", JsonArray())
            add("filterSeverity", JsonArray())
        }
        val root = JsonObject().apply {
            addProperty("jsonrpc", "2.0")
            addProperty("method", "clusters")
            add("params", params)
            addProperty("id", "1")
        }
        return root.toString()
    }

    companion object {
        private const val PERIOD = "year"
        private const val ZOOM = 16
        private const val SORT = "points"
        const val DEFAULT_CONNECT_TIMEOUT_MS = 10_000
        const val DEFAULT_READ_TIMEOUT_MS = 20_000
    }
}
