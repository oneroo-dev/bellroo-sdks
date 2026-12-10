// SPDX-License-Identifier: MIT
package com.bellroo.messenger

import java.net.HttpURLConnection
import java.net.URL

class HttpRequest(val method: String, val url: String, val headers: Map<String, String>, val body: ByteArray?)

class HttpResponse(val status: Int, val headers: Map<String, String>, val body: ByteArray)

/** One HTTP exchange. Replace it to test, or to use another HTTP library. */
fun interface HttpTransport {
    fun execute(request: HttpRequest): HttpResponse
}

/** The default: `HttpURLConnection`, which every Android version has. */
class UrlConnectionTransport(private val timeoutMilliseconds: Int = 30_000) : HttpTransport {
    override fun execute(request: HttpRequest): HttpResponse {
        val connection = URL(request.url).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = request.method
            connection.connectTimeout = timeoutMilliseconds
            connection.readTimeout = timeoutMilliseconds
            for ((name, value) in request.headers) connection.setRequestProperty(name, value)
            if (request.body != null) {
                connection.doOutput = true
                connection.outputStream.use { it.write(request.body) }
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.use { it.readBytes() } ?: ByteArray(0)
            val headers = connection.headerFields.filterKeys { it != null }.mapValues { entry -> entry.value.joinToString(", ") }
            return HttpResponse(status, headers, body)
        } finally {
            connection.disconnect()
        }
    }
}
