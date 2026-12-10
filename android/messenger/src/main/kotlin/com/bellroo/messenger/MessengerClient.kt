// SPDX-License-Identifier: MIT
package com.bellroo.messenger

import java.net.URLEncoder
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

class MessengerConfiguration(
    /** The public key of the workspace (`X-Support-Key`). Safe to ship in the app. */
    val workspaceKey: String,
    /** The origin of your Bellroo workspace, such as `https://support.example.com`. */
    val baseUrl: String,
    /** Names a brand when the workspace has several. */
    val brandId: String? = null,
    /** The language the help centre answers in, a tag such as `en` or `pt-BR`. */
    val locale: String? = null,
    /** The app's id, sent when registering a push token. */
    val appId: String? = null,
    /** How many times a rate limited read is sent again. Only reads are: a send is never repeated on its own. */
    val maxRetries: Int = 2,
    val store: SessionStore,
    val transport: HttpTransport = UrlConnectionTransport(),
    /** Replaces the wait between retries, in milliseconds. For tests. */
    val sleep: suspend (Long) -> Unit = { delay(it) },
)

private const val SESSION_KEY = "bellroo.session"
private const val DEVICE_KEY = "bellroo.device"
private const val LONGEST_WAIT_SECONDS = 30.0
private val RETRYABLE_STATUSES = setOf(429, 502, 503, 504)

/** The Messenger core of the mobile SDKs: the customer facing widget API (`/v1/widget`) as suspend calls. It has the same methods as the React Native and iOS libraries. */
class MessengerClient(private val configuration: MessengerConfiguration) {
    @Volatile
    private var identityToken: String? = null

    /** The session token the API issued to this customer, or null before there is one. */
    fun sessionToken(): String? = configuration.store.value(SESSION_KEY)

    /**
     * Tells Bellroo who the signed in customer is. `identityToken` is signed by your server with the workspace's identity secret (HS256, claims `user_id`,
     * `email`, `name` and an `exp` at most 24 hours ahead): never made in the app. A token that is wrong or expired leaves the customer anonymous.
     */
    suspend fun identify(identityToken: String): Identity {
        this.identityToken = identityToken
        val answer = send("POST", "identify", headers = mapOf("X-Support-Identity" to identityToken), json = JSONObject())
        answer.stringOrNull("session_token")?.let { configuration.store.set(SESSION_KEY, it) }
        return Identity(answer.optBoolean("identified", false), answer.objectOrNull("contact")?.stringOrNull("id"), answer.stringOrNull("first_name"))
    }

    /** Forgets the session, the identity and the device. Removes the push device first so no reply is pushed to a signed out phone. */
    suspend fun logout() {
        try {
            removePushToken()
        } catch (ignored: MessengerException) {
            // A phone that cannot be reached is forgotten here; the server drops it when it goes idle.
        }
        identityToken = null
        configuration.store.remove(SESSION_KEY)
    }

    suspend fun conversations(): List<Conversation> = send("GET", "conversations").optJSONArray("conversations").mapObjects { it.toConversation() }

    /** The replies the customer has not read, over all conversations: the badge on the app icon. */
    suspend fun unreadCount(): Int = conversations().sumOf { it.unread }

    suspend fun messages(conversationId: String, after: String? = null, before: String? = null): MessagesPage {
        val answer = send("GET", "conversations/${escape(conversationId)}/messages", query = mapOf("after" to after, "before" to before))
        return MessagesPage(answer.optJSONArray("messages").mapObjects { it.toMessage() }, answer.optBoolean("has_more", false))
    }

    /** Opens a conversation with the first message. The session token comes back with it and is kept. */
    suspend fun startConversation(body: String, name: String? = null, email: String? = null, pageUrl: String? = null, attachments: List<Attachment> = emptyList()): StartedConversation {
        val payload = JSONObject().put("body", body).put("client_message_id", newId())
        name?.let { payload.put("name", it) }
        email?.let { payload.put("email", it) }
        pageUrl?.let { payload.put("page_url", it) }
        if (attachments.isNotEmpty()) payload.put("attachments", attachmentArray(attachments))
        val headers = identityToken?.let { mapOf("X-Support-Identity" to it) } ?: emptyMap()
        val answer = send("POST", "conversations", headers = headers, json = payload)
        answer.stringOrNull("session_token")?.let { configuration.store.set(SESSION_KEY, it) }
        return StartedConversation(answer.getJSONObject("conversation").toConversation(), answer.objectOrNull("message")?.toMessage())
    }

    /** Sends a message. It carries its own `client_message_id`, so sending the same one twice makes one message. */
    suspend fun sendMessage(conversationId: String, body: String, clientMessageId: String? = null, replyTo: String? = null, attachments: List<Attachment> = emptyList()): Message {
        val payload = JSONObject().put("body", body).put("client_message_id", clientMessageId ?: newId())
        replyTo?.let { payload.put("reply_to", it) }
        if (attachments.isNotEmpty()) payload.put("attachments", attachmentArray(attachments))
        return send("POST", "conversations/${escape(conversationId)}/messages", json = payload).getJSONObject("message").toMessage()
    }

    /** Uploads a file and gives the attachment to pass to `sendMessage`. */
    suspend fun uploadFile(data: ByteArray, fileName: String, mimeType: String): Attachment {
        val boundary = "bellroo-${newId()}"
        val head = "--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"${fileName.replace("\"", "")}\"\r\nContent-Type: $mimeType\r\n\r\n"
        val tail = "\r\n--$boundary--\r\n"
        val form = head.toByteArray() + data + tail.toByteArray()
        return send("POST", "upload", headers = mapOf("Content-Type" to "multipart/form-data; boundary=$boundary"), rawBody = form).toAttachment()
    }

    suspend fun markRead(conversationId: String) {
        send("POST", "conversations/${escape(conversationId)}/read", json = JSONObject())
    }

    suspend fun rate(conversationId: String, rating: Int, comment: String? = null) {
        val payload = JSONObject().put("rating", rating)
        comment?.let { payload.put("comment", it) }
        send("POST", "conversations/${escape(conversationId)}/rate", json = payload)
    }

    /**
     * Registers this phone for push notifications: the Firebase token of the install, against the customer of the session. Asking again with the same token
     * changes nothing, so call it each time the app starts and whenever Firebase gives a new token.
     */
    suspend fun registerPushToken(token: String, platform: PushPlatform = PushPlatform.ANDROID, name: String? = null, appVersion: String? = null): String {
        val payload = JSONObject().put("token", token).put("platform", platform.wire).put("provider", "fcm")
        configuration.appId?.let { payload.put("app_id", it) }
        name?.let { payload.put("name", it) }
        appVersion?.let { payload.put("app_version", it) }
        val device = send("POST", "push-devices", json = payload).getJSONObject("data").getString("id")
        configuration.store.set(DEVICE_KEY, device)
        return device
    }

    /** Removes this phone from push notifications. Does nothing when none was registered. */
    suspend fun removePushToken() {
        val device = configuration.store.value(DEVICE_KEY) ?: return
        send("DELETE", "push-devices/${escape(device)}")
        configuration.store.remove(DEVICE_KEY)
    }

    /** Opens the help centre: the brand, the collections with their article counts, and the popular articles. */
    suspend fun openHelpCenter(): HelpCenter = send("GET", "help-collections", query = mapOf("locale" to configuration.locale)).toHelpCenter()

    suspend fun collectionArticles(slug: String): CollectionArticles {
        val answer = send("GET", "help-collections/${escape(slug)}", query = mapOf("locale" to configuration.locale))
        return CollectionArticles(answer.getJSONObject("collection").toCollectionRef(), answer.optJSONArray("articles").mapObjects { it.toArticleSummary() })
    }

    suspend fun searchArticles(query: String): List<ArticleSummary> =
        send("GET", "help-search", query = mapOf("q" to query, "locale" to configuration.locale)).optJSONArray("results").mapObjects { it.toArticleSummary() }

    /** One article, with its body as HTML and as plain text. */
    suspend fun showArticle(slug: String): Article = send("GET", "help/${escape(slug)}").getJSONObject("article").toArticle()

    /** "Was this article helpful?" */
    suspend fun articleFeedback(slug: String, helpful: Boolean) {
        send("POST", "help/${escape(slug)}/react", json = JSONObject().put("helpful", helpful))
    }

    private fun newId(): String = UUID.randomUUID().toString()

    private fun escape(segment: String): String = URLEncoder.encode(segment, "UTF-8").replace("+", "%20")

    private fun attachmentArray(attachments: List<Attachment>): JSONArray {
        val array = JSONArray()
        for (attachment in attachments) {
            val entry = JSONObject().put("path", attachment.path).put("kind", attachment.kind)
            attachment.name?.let { entry.put("name", it) }
            attachment.mime?.let { entry.put("mime", it) }
            attachment.size?.let { entry.put("size", it) }
            array.put(entry)
        }
        return array
    }

    private suspend fun send(
        method: String,
        path: String,
        headers: Map<String, String> = emptyMap(),
        query: Map<String, String?> = emptyMap(),
        json: JSONObject? = null,
        rawBody: ByteArray? = null,
    ): JSONObject = withContext(Dispatchers.IO) {
        var base = configuration.baseUrl
        while (base.endsWith("/")) base = base.dropLast(1)
        val queryText = query.filterValues { !it.isNullOrEmpty() }.toSortedMap().entries.joinToString("&") { "${it.key}=${URLEncoder.encode(it.value.orEmpty(), "UTF-8").replace("+", "%20")}" }
        val url = "$base/v1/widget/$path" + if (queryText.isEmpty()) "" else "?$queryText"
        val requestHeaders = linkedMapOf("Accept" to "application/json", "X-Support-Key" to configuration.workspaceKey)
        configuration.brandId?.let { requestHeaders["X-Support-Brand"] = it }
        configuration.store.value(SESSION_KEY)?.let { requestHeaders["X-Support-Session"] = it }
        val body = rawBody ?: json?.toString()?.toByteArray()
        if (json != null) requestHeaders["Content-Type"] = "application/json"
        requestHeaders.putAll(headers)
        // Only a read is sent again on its own: a send may have gone through before the answer was lost.
        val retries = if (method == "GET") configuration.maxRetries else 0
        for (attempt in 0..retries) {
            val response = configuration.transport.execute(HttpRequest(method, url, requestHeaders, body))
            val text = String(response.body, Charsets.UTF_8)
            if (response.status in 200..299) return@withContext if (text.isBlank()) JSONObject() else JSONObject(text)
            val wait = response.headers.entries.firstOrNull { it.key.equals("Retry-After", ignoreCase = true) }?.value?.toDoubleOrNull()
            if (attempt < retries && response.status in RETRYABLE_STATUSES) {
                configuration.sleep((minOf(wait ?: (0.5 * Math.pow(2.0, attempt.toDouble())), LONGEST_WAIT_SECONDS) * 1000).toLong())
                continue
            }
            val parsed = runCatching { JSONObject(text) }.getOrNull()
            val fieldErrors = mutableMapOf<String, List<String>>()
            parsed?.optJSONObject("errors")?.let { errors ->
                for (field in errors.keys()) fieldErrors[field] = errors.optJSONArray(field)?.let { list -> (0 until list.length()).map { list.getString(it) } } ?: emptyList()
            }
            throw MessengerException(response.status, parsed?.optString("message")?.takeIf { it.isNotEmpty() } ?: "The API answered HTTP ${response.status}.", fieldErrors, wait)
        }
        throw IllegalStateException("The retry loop always ends in a return or a throw.")
    }
}
