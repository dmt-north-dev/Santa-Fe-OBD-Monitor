package com.northdevstudio.santafeobd.camera

import com.google.gson.JsonParser
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TurbulenceClientTest {

    @Test
    fun `builds clusters JSON-RPC request with bbox, year period, debug fields and points sorting`() {
        var capturedUrl: String? = null
        var capturedBody: String? = null
        val transport = TurbulenceTransport { url, body, _, _ ->
            capturedUrl = url
            capturedBody = body
            """{"jsonrpc":"2.0","id":"1","result":[]}"""
        }
        val client = TurbulenceRpcClient(
            endpoint = "https://example.invalid/rpc",
            transport = transport,
        )

        client.fetchClusters(TurbulenceBbox(westLng = 30.0, southLat = 59.8, eastLng = 30.5, northLat = 60.1))

        assertEquals("https://example.invalid/rpc", capturedUrl)
        val root = JsonParser.parseString(capturedBody!!).asJsonObject
        assertEquals("2.0", root.get("jsonrpc").asString)
        assertEquals("clusters", root.get("method").asString)
        val params = root.getAsJsonObject("params")
        assertEquals(30.0, params.get("westLng").asDouble, 0.0)
        assertEquals(59.8, params.get("southLat").asDouble, 0.0)
        assertEquals(30.5, params.get("eastLng").asDouble, 0.0)
        assertEquals(60.1, params.get("northLat").asDouble, 0.0)
        assertEquals("year", params.get("period").asString)
        assertEquals(true, params.get("debug").asBoolean)
        assertEquals("points", params.get("sort").asString)
        val z = params.get("z").asInt
        assertTrue("z must stay in the documented 0..18 range, was $z", z in 0..18)
        assertEquals(0, params.getAsJsonArray("filterType").size())
        assertEquals(0, params.getAsJsonArray("filterSize").size())
        assertEquals(0, params.getAsJsonArray("filterSeverity").size())
    }

    @Test
    fun `parses clusters response and normalizes dir, defaults missing optional fields`() {
        val raw = """
            {"jsonrpc":"2.0","id":"1","result":[
              {"id":"69adc0999dd0ef8962ad9268","lng":30.33654,"lat":59.92387,"dir":232,"severity":4,"size":5,"points":97,"type":2,"address":"","isCollection":false},
              {"id":"abc123","lng":30.1,"lat":59.1,"dir":-10,"severity":7,"size":0,"points":-3,"type":9},
              {"id":"noPoints","lng":30.2,"lat":59.2,"dir":360},
              {"id":"","lng":30.3,"lat":59.3,"dir":10,"points":2},
              {"id":"badLat","lng":30.3,"lat":91.0,"dir":10,"points":2},
              {"id":"badLng","lng":181.0,"lat":59.3,"dir":10,"points":2},
              {"id":"missingDir","lng":30.3,"lat":59.3,"points":2},
              {"id":"badDir","lng":30.3,"lat":59.3,"dir":"north","points":2},
              {"id":"nanLat","lng":30.3,"lat":"59.3","dir":10,"points":2}
            ]}
        """.trimIndent()

        val clusters = TurbulenceClustersParser.parseResponse(raw)

        assertEquals(3, clusters.size)
        val first = clusters[0]
        assertEquals("69adc0999dd0ef8962ad9268", first.id)
        assertEquals(59.92387, first.lat, 0.0)
        assertEquals(30.33654, first.lng, 0.0)
        assertEquals(232, first.dirDeg)
        assertEquals(4, first.severity)
        assertEquals(5, first.size)
        assertEquals(97, first.points)
        assertEquals(2, first.type)

        val second = clusters[1]
        assertEquals("abc123", second.id)
        assertEquals(350, second.dirDeg)
        assertEquals(1, second.severity)
        assertEquals(1, second.size)
        assertEquals(0, second.points)
        assertEquals("out-of-range type falls back to unknown", 0, second.type)

        val third = clusters[2]
        assertEquals("noPoints", third.id)
        assertEquals(0, third.dirDeg)
        assertEquals(1, third.severity)
        assertEquals(1, third.size)
        assertEquals(1, third.points)
        assertEquals(0, third.type)
    }

    @Test
    fun `rpc error, malformed json, missing result and non-array result throw IOException`() {
        val badPayloads = listOf(
            """{"jsonrpc":"2.0","id":"1","error":{"code":-32602,"message":"Invalid params"}}""",
            """not json at all""",
            """{"jsonrpc":"2.0","id":"1"}""",
            """{"jsonrpc":"2.0","id":"1","result":{"unexpected":true}}""",
            """[]""",
        )
        badPayloads.forEach { payload ->
            val thrown = runCatching { TurbulenceClustersParser.parseResponse(payload) }.exceptionOrNull()
            assertTrue("expected IOException for $payload, got $thrown", thrown is IOException)
        }
    }

    @Test
    fun `empty result array yields empty cluster list`() {
        val clusters = TurbulenceClustersParser.parseResponse("""{"jsonrpc":"2.0","id":"1","result":[]}""")
        assertNull(clusters.firstOrNull())
        assertTrue(clusters.isEmpty())
    }
}
