// SPDX-License-Identifier: MIT
package com.bellroo.messenger

import org.json.JSONArray
import org.json.JSONObject

enum class PushPlatform(val wire: String) { IOS("ios"), ANDROID("android") }

data class Agent(val name: String, val avatar: String?, val title: String?)

data class LastMessage(val body: String?, val senderKind: String, val createdAt: Long)

data class Conversation(
    val id: String,
    val token: String,
    val subject: String?,
    val aiActive: Boolean,
    val rating: Int?,
    val unread: Int,
    val updatedAt: Long,
    val agent: Agent?,
    val lastMessage: LastMessage?,
)

data class Attachment(val path: String, val url: String? = null, val name: String? = null, val mime: String? = null, val size: Long? = null, val kind: String)

data class Message(
    val id: String,
    val seq: Long,
    val clientMessageId: String?,
    val senderKind: String,
    val type: String,
    val event: String?,
    val body: String?,
    /** Safe HTML for an agent or AI reply. Null for the customer's own text, which is plain. */
    val bodyHtml: String?,
    val attachments: List<Attachment>,
    val createdAt: Long,
    val deleted: Boolean,
    val status: String?,
    val agent: Agent?,
) {
    val isFromCustomer: Boolean get() = senderKind == "contact"
}

data class MessagesPage(val messages: List<Message>, val hasMore: Boolean)

data class StartedConversation(val conversation: Conversation, val message: Message?)

data class Brand(val id: String?, val name: String, val accent: String?, val logoUrl: String?)

data class ArticleSummary(val id: String, val slug: String, val title: String, val category: String?, val excerpt: String?, val url: String?, val locale: String)

data class CollectionRef(val slug: String, val title: String)

data class Article(
    val id: String,
    val slug: String,
    val title: String,
    val category: String?,
    val excerpt: String?,
    val url: String?,
    val locale: String,
    /** The source Markdown. */
    val body: String,
    /** Sanitised HTML for a web view. */
    val bodyHtml: String,
    /** The same article as plain text. */
    val bodyText: String,
    val collection: CollectionRef,
    val updatedAt: Long,
)

data class HelpCollection(val slug: String, val title: String, val articles: Int)

data class HelpCenter(val brand: Brand, val locale: String?, val locales: List<String>, val collections: List<HelpCollection>, val popular: List<ArticleSummary>)

data class CollectionArticles(val collection: CollectionRef, val articles: List<ArticleSummary>)

data class Identity(val identified: Boolean, val contactId: String?, val firstName: String?)

/** An answer that is not a success. `fieldErrors` holds the messages of a 422, by field. */
class MessengerException(val status: Int, override val message: String, val fieldErrors: Map<String, List<String>>, val retryAfterSeconds: Double?) : Exception(message)

internal fun JSONObject.stringOrNull(name: String): String? = if (isNull(name)) null else optString(name)

internal fun JSONObject.longOrNull(name: String): Long? = if (isNull(name)) null else optLong(name)

internal fun JSONObject.intOrNull(name: String): Int? = if (isNull(name)) null else optInt(name)

internal fun JSONObject.objectOrNull(name: String): JSONObject? = if (isNull(name)) null else optJSONObject(name)

internal fun <Value> JSONArray?.mapObjects(transform: (JSONObject) -> Value): List<Value> {
    if (this == null) return emptyList()
    return (0 until length()).map { transform(getJSONObject(it)) }
}

internal fun JSONObject.toAgent() = Agent(getString("name"), stringOrNull("avatar"), stringOrNull("title"))

internal fun JSONObject.toAttachment() = Attachment(getString("path"), stringOrNull("url"), stringOrNull("name"), stringOrNull("mime"), longOrNull("size"), optString("kind", "file"))

internal fun JSONObject.toConversation() = Conversation(
    id = getString("id"),
    token = optString("token", ""),
    subject = stringOrNull("subject"),
    aiActive = optBoolean("ai_active", false),
    rating = intOrNull("rating"),
    unread = optInt("unread", 0),
    updatedAt = optLong("updated_at", 0),
    agent = objectOrNull("agent")?.toAgent(),
    lastMessage = objectOrNull("last_message")?.let { LastMessage(it.stringOrNull("body"), it.optString("sender_kind", ""), it.optLong("created_at", 0)) },
)

internal fun JSONObject.toMessage() = Message(
    id = getString("id"),
    seq = optLong("seq", 0),
    clientMessageId = stringOrNull("client_message_id"),
    senderKind = optString("sender_kind", ""),
    type = optString("type", "text"),
    event = stringOrNull("event"),
    body = stringOrNull("body"),
    bodyHtml = stringOrNull("body_html"),
    attachments = optJSONArray("attachments").mapObjects { it.toAttachment() },
    createdAt = optLong("created_at", 0),
    deleted = optBoolean("deleted", false),
    status = stringOrNull("status"),
    agent = objectOrNull("agent")?.toAgent(),
)

internal fun JSONObject.toArticleSummary() = ArticleSummary(getString("id"), getString("slug"), getString("title"), stringOrNull("category"), stringOrNull("excerpt"), stringOrNull("url"), optString("locale", "en"))

internal fun JSONObject.toCollectionRef() = CollectionRef(getString("slug"), getString("title"))

internal fun JSONObject.toArticle() = Article(
    id = getString("id"),
    slug = getString("slug"),
    title = getString("title"),
    category = stringOrNull("category"),
    excerpt = stringOrNull("excerpt"),
    url = stringOrNull("url"),
    locale = optString("locale", "en"),
    body = optString("body", ""),
    bodyHtml = optString("body_html", ""),
    bodyText = optString("body_text", ""),
    collection = getJSONObject("collection").toCollectionRef(),
    updatedAt = optLong("updated_at", 0),
)

internal fun JSONObject.toBrand() = Brand(stringOrNull("id"), optString("name", ""), stringOrNull("accent"), stringOrNull("logo_url"))

internal fun JSONObject.toHelpCenter() = HelpCenter(
    brand = getJSONObject("brand").toBrand(),
    locale = stringOrNull("locale"),
    locales = optJSONArray("locales")?.let { array -> (0 until array.length()).map { array.getString(it) } } ?: emptyList(),
    collections = optJSONArray("collections").mapObjects { HelpCollection(it.getString("slug"), it.getString("title"), it.optInt("articles", 0)) },
    popular = optJSONArray("popular").mapObjects { it.toArticleSummary() },
)
