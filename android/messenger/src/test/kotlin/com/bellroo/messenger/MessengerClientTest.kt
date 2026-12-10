// SPDX-License-Identifier: MIT
package com.bellroo.messenger

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

private class Answer(val status: Int, val body: String, val headers: Map<String, String> = emptyMap())

/** Answers every request from a list, one answer for each, and remembers what it was asked. */
private class FakeTransport(answers: List<Answer>) : HttpTransport {
    private val remaining = answers.toMutableList()
    val requests = mutableListOf<HttpRequest>()

    override fun execute(request: HttpRequest): HttpResponse {
        requests.add(request)
        val answer = remaining.removeAt(0)
        return HttpResponse(answer.status, answer.headers, answer.body.toByteArray())
    }
}

class MessengerClientTest {
    private val store = MemorySessionStore()
    private val waits = mutableListOf<Long>()

    private fun clientFor(transport: FakeTransport, brandId: String? = null, locale: String? = null, appId: String? = null) = MessengerClient(
        MessengerConfiguration(
            workspaceKey = "pk_test",
            baseUrl = "https://support.example.test/",
            brandId = brandId,
            locale = locale,
            appId = appId,
            store = store,
            transport = transport,
            sleep = { waits.add(it) },
        ),
    )

    private fun sentJson(transport: FakeTransport, index: Int) = JSONObject(String(transport.requests[index].body!!))

    @Test
    fun identifyKeepsTheSessionTokenAndSendsTheSignedToken() = runBlocking {
        val transport = FakeTransport(listOf(Answer(200, """{"identified":true,"session_token":"session-1","contact":{"id":"contact-1"},"first_name":"Ada"}""")))
        val identity = clientFor(transport).identify("signed.identity.token")
        assertEquals(Identity(true, "contact-1", "Ada"), identity)
        assertEquals("https://support.example.test/v1/widget/identify", transport.requests[0].url)
        assertEquals("signed.identity.token", transport.requests[0].headers["X-Support-Identity"])
        assertEquals("pk_test", transport.requests[0].headers["X-Support-Key"])
        assertEquals("session-1", store.value("bellroo.session"))
    }

    @Test
    fun anUnrecognisedTokenLeavesTheCustomerAnonymous() = runBlocking {
        val transport = FakeTransport(listOf(Answer(200, """{"identified":false,"session_token":null}""")))
        val identity = clientFor(transport).identify("bad")
        assertFalse(identity.identified)
        assertNull(store.value("bellroo.session"))
    }

    @Test
    fun laterCallsCarryTheSessionAndTheBrandAndUnreadAddsUp() = runBlocking {
        val conversation = { id: String, unread: Int -> """{"id":"$id","token":"t","subject":null,"ai_active":false,"rating":null,"unread":$unread,"updated_at":1,"agent":null,"last_message":{"body":"Hi","sender_kind":"agent","created_at":3}}""" }
        val transport = FakeTransport(listOf(Answer(200, """{"conversations":[${conversation("c1", 2)},${conversation("c2", 1)}]}""")))
        store.set("bellroo.session", "session-1")
        assertEquals(3, clientFor(transport, brandId = "brand-1").unreadCount())
        assertEquals("session-1", transport.requests[0].headers["X-Support-Session"])
        assertEquals("brand-1", transport.requests[0].headers["X-Support-Brand"])
    }

    @Test
    fun startingAConversationKeepsTheSessionAndSendsAClientMessageId() = runBlocking {
        val transport = FakeTransport(listOf(Answer(201, """{"session_token":"anonymous","conversation":{"id":"c1","token":"t","subject":null,"ai_active":false,"rating":null,"unread":0,"updated_at":1,"agent":null,"last_message":null},"message":null}""")))
        val started = clientFor(transport).startConversation("Hello", name = "Priya", email = "priya@example.test")
        assertEquals("c1", started.conversation.id)
        assertEquals("anonymous", store.value("bellroo.session"))
        val sent = sentJson(transport, 0)
        assertEquals("Hello", sent.getString("body"))
        assertEquals(36, sent.getString("client_message_id").length)
    }

    @Test
    fun aMessagePageReadsAfterACursor() = runBlocking {
        val message = """{"id":"m1","seq":1,"client_message_id":null,"sender_kind":"agent","type":"text","event":null,"body":"Hi","body_html":"<p>Hi</p>","attachments":[],"created_at":5,"edited_at":null,"deleted":false,"status":null,"agent":{"name":"Noor","avatar":null,"title":null}}"""
        val transport = FakeTransport(listOf(Answer(200, """{"messages":[$message],"has_more":true}""")))
        val page = clientFor(transport).messages("c 1", after = "m0")
        assertEquals("<p>Hi</p>", page.messages[0].bodyHtml)
        assertTrue(page.hasMore)
        assertEquals("https://support.example.test/v1/widget/conversations/c%201/messages?after=m0", transport.requests[0].url)
    }

    @Test
    fun aReadIsSentAgainAfterARateLimitButASendIsNot() = runBlocking {
        val readTransport = FakeTransport(listOf(Answer(429, """{"message":"Too many."}""", mapOf("Retry-After" to "2")), Answer(200, """{"conversations":[]}""")))
        assertEquals(emptyList<Conversation>(), clientFor(readTransport).conversations())
        assertEquals(listOf(2000L), waits)

        val sendTransport = FakeTransport(listOf(Answer(429, """{"message":"Too many."}""", mapOf("Retry-After" to "1"))))
        try {
            clientFor(sendTransport).sendMessage("c1", "hi")
            fail("a rate limited send must fail")
        } catch (failure: MessengerException) {
            assertEquals(429, failure.status)
            assertEquals(1.0, failure.retryAfterSeconds!!, 0.0)
        }
        assertEquals(1, sendTransport.requests.size)
    }

    @Test
    fun aValidationFailureListsTheFieldMessages() = runBlocking {
        val transport = FakeTransport(listOf(Answer(422, """{"message":"Invalid","errors":{"body":["The body field is required."]}}""")))
        try {
            clientFor(transport).sendMessage("c1", "")
            fail("a refused send must fail")
        } catch (failure: MessengerException) {
            assertEquals(422, failure.status)
            assertEquals(mapOf("body" to listOf("The body field is required.")), failure.fieldErrors)
            assertEquals("Invalid", failure.message)
        }
    }

    @Test
    fun thePushTokenIsRegisteredWithTheAppIdAndRemovedOnLogout() = runBlocking {
        val transport = FakeTransport(listOf(Answer(201, """{"data":{"id":"device-1"}}"""), Answer(204, "")))
        store.set("bellroo.session", "session-1")
        val client = clientFor(transport, appId = "com.example.shop")
        assertEquals("device-1", client.registerPushToken("fcm-token", PushPlatform.ANDROID, name = "Pixel", appVersion = "2.1.0"))
        val sent = sentJson(transport, 0)
        assertEquals("fcm-token", sent.getString("token"))
        assertEquals("android", sent.getString("platform"))
        assertEquals("fcm", sent.getString("provider"))
        assertEquals("com.example.shop", sent.getString("app_id"))
        assertEquals("device-1", store.value("bellroo.device"))

        client.logout()
        assertEquals("DELETE", transport.requests[1].method)
        assertEquals("https://support.example.test/v1/widget/push-devices/device-1", transport.requests[1].url)
        assertNull(store.value("bellroo.session"))
        assertNull(store.value("bellroo.device"))
    }

    @Test
    fun theHelpCentreAnswersInTheLocaleAndGivesTheArticleBodies() = runBlocking {
        val article = """{"id":"a1","slug":"gears","title":"Gears skip","category":"Repairs","excerpt":null,"url":null,"locale":"fr","body":"# Gears","body_html":"<h1>Gears</h1>","body_text":"Gears","collection":{"slug":"repairs","title":"Repairs"},"updated_at":9}"""
        val transport = FakeTransport(
            listOf(
                Answer(200, """{"brand":{"id":null,"name":"Marrowick","accent":"#2E7D5B"},"locale":"fr","locales":["en","fr"],"collections":[{"slug":"repairs","title":"Repairs","articles":3}],"popular":[]}"""),
                Answer(200, """{"results":[{"id":"a1","slug":"gears","title":"Gears skip","category":"Repairs","excerpt":null,"url":null,"locale":"fr"}]}"""),
                Answer(200, """{"article":$article}"""),
                Answer(204, ""),
            ),
        )
        val client = clientFor(transport, locale = "fr")
        val help = client.openHelpCenter()
        assertEquals("Marrowick", help.brand.name)
        assertEquals("#2E7D5B", help.brand.accent)
        assertEquals("repairs", help.collections[0].slug)
        assertEquals("https://support.example.test/v1/widget/help-collections?locale=fr", transport.requests[0].url)

        assertEquals(listOf("gears"), client.searchArticles("gears skip").map { it.slug })
        assertEquals("https://support.example.test/v1/widget/help-search?locale=fr&q=gears%20skip", transport.requests[1].url)

        val shown = client.showArticle("gears")
        assertEquals("<h1>Gears</h1>", shown.bodyHtml)
        assertEquals("Gears", shown.bodyText)

        client.articleFeedback("gears", true)
        assertTrue(sentJson(transport, 3).getBoolean("helpful"))
    }

    @Test
    fun collectionArticlesAndErrorsAndSessionStore() = runBlocking {
        val transport = FakeTransport(
            listOf(
                Answer(200, """{"collection":{"slug":"repairs","title":"Repairs"},"articles":[{"id":"a1","slug":"gears","title":"Gears skip","category":"Repairs","excerpt":null,"url":null,"locale":"en"}]}"""),
                Answer(401, """{"message":"Unauthenticated."}"""),
                Answer(500, """{"message":"Server error"}"""),
            ),
        )
        val client = clientFor(transport, locale = "en")

        val collection = client.collectionArticles("repairs")
        assertEquals("repairs", collection.collection.slug)
        assertEquals(listOf("gears"), collection.articles.map { it.slug })
        assertEquals("https://support.example.test/v1/widget/help-collections/repairs?locale=en", transport.requests[0].url)

        try {
            client.conversations()
            fail("expected 401 error")
        } catch (failure: MessengerException) {
            assertEquals(401, failure.status)
            assertEquals("Unauthenticated.", failure.message)
        }

        try {
            client.conversations()
            fail("expected 500 error")
        } catch (failure: MessengerException) {
            assertEquals(500, failure.status)
            assertEquals("Server error", failure.message)
        }

        val sessionStore = MemorySessionStore()
        assertNull(sessionStore.value("bellroo.session"))
        sessionStore.set("bellroo.session", "stored-token")
        assertEquals("stored-token", sessionStore.value("bellroo.session"))
        sessionStore.remove("bellroo.session")
        assertNull(sessionStore.value("bellroo.session"))
    }
}
