// SPDX-License-Identifier: MIT
import XCTest
@testable import BellrooMessenger

/// Answers every request from a list, one answer for each, and remembers what it was asked.
final class StubProtocol: URLProtocol {
    struct Answer {
        let status: Int
        let body: String
        var headers: [String: String] = [:]
    }

    static var answers: [Answer] = []
    static var requests: [URLRequest] = []
    static var bodies: [Data?] = []

    static func reset(_ answers: [Answer]) {
        self.answers = answers
        requests = []
        bodies = []
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        var body = request.httpBody
        if body == nil, let stream = request.httpBodyStream {
            stream.open()
            var collected = Data()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count <= 0 { break }
                collected.append(buffer, count: count)
            }
            stream.close()
            body = collected
        }
        Self.requests.append(request)
        Self.bodies.append(body)
        let answer = Self.answers.isEmpty ? Answer(status: 500, body: "{}") : Self.answers.removeFirst()
        let response = HTTPURLResponse(url: request.url!, statusCode: answer.status, httpVersion: "HTTP/1.1", headerFields: answer.headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(answer.body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

/// The waits the client asked for instead of sleeping.
final class WaitLog: @unchecked Sendable {
    private let lock = NSLock()
    private var recorded: [Double] = []

    func add(_ seconds: Double) {
        lock.lock()
        defer { lock.unlock() }
        recorded.append(seconds)
    }

    var values: [Double] {
        lock.lock()
        defer { lock.unlock() }
        return recorded
    }
}

final class MessengerClientTests: XCTestCase {
    private var store = MemorySessionStore()
    private var waitLog = WaitLog()

    private func makeClient(_ answers: [StubProtocol.Answer], brandId: String? = nil, locale: String? = nil, appId: String? = nil) -> MessengerClient {
        StubProtocol.reset(answers)
        store = MemorySessionStore()
        let log = WaitLog()
        waitLog = log
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return MessengerClient(configuration: MessengerConfiguration(
            workspaceKey: "pk_test",
            baseURL: URL(string: "https://support.example.test/")!,
            brandId: brandId,
            locale: locale,
            appId: appId,
            session: URLSession(configuration: configuration),
            store: store,
            sleep: { seconds in log.add(seconds) }
        ))
    }

    private func sentJson(_ index: Int) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(StubProtocol.bodies[index])) as? [String: Any])
    }

    func testIdentifyKeepsTheSessionTokenAndSendsTheSignedToken() async throws {
        let client = makeClient([.init(status: 200, body: #"{"identified":true,"session_token":"session-1","contact":{"id":"contact-1"},"first_name":"Ada"}"#)])
        let identity = try await client.identify(identityToken: "signed.identity.token")
        XCTAssertEqual(identity, Identity(identified: true, contactId: "contact-1", firstName: "Ada"))
        XCTAssertEqual(StubProtocol.requests[0].url?.absoluteString, "https://support.example.test/v1/widget/identify")
        XCTAssertEqual(StubProtocol.requests[0].value(forHTTPHeaderField: "X-Support-Identity"), "signed.identity.token")
        XCTAssertEqual(StubProtocol.requests[0].value(forHTTPHeaderField: "X-Support-Key"), "pk_test")
        XCTAssertEqual(store.value(for: "bellroo.session"), "session-1")
    }

    func testAnUnrecognisedTokenLeavesTheCustomerAnonymous() async throws {
        let client = makeClient([.init(status: 200, body: #"{"identified":false,"session_token":null}"#)])
        let identity = try await client.identify(identityToken: "bad")
        XCTAssertFalse(identity.identified)
        XCTAssertNil(store.value(for: "bellroo.session"))
    }

    func testLaterCallsCarryTheSessionAndTheBrand() async throws {
        let client = makeClient([.init(status: 200, body: #"{"conversations":[{"id":"c1","token":"t","subject":null,"ai_active":false,"rating":null,"unread":2,"updated_at":1,"agent":null,"last_message":null},{"id":"c2","token":"t","subject":"Gears","ai_active":false,"rating":null,"unread":1,"updated_at":2,"agent":{"name":"Noor","avatar":null,"title":"Support"},"last_message":{"body":"Hi","sender_kind":"agent","created_at":3}}]}"#)], brandId: "brand-1")
        store.set("session-1", for: "bellroo.session")
        let unread = try await client.unreadCount()
        XCTAssertEqual(unread, 3)
        XCTAssertEqual(StubProtocol.requests[0].value(forHTTPHeaderField: "X-Support-Session"), "session-1")
        XCTAssertEqual(StubProtocol.requests[0].value(forHTTPHeaderField: "X-Support-Brand"), "brand-1")
    }

    func testStartingAConversationKeepsTheSessionAndSendsAClientMessageId() async throws {
        let client = makeClient([.init(status: 201, body: #"{"session_token":"anonymous","conversation":{"id":"c1","token":"t","subject":null,"ai_active":false,"rating":null,"unread":0,"updated_at":1,"agent":null,"last_message":null},"message":null}"#)])
        let started = try await client.startConversation(body: "Hello", name: "Priya", email: "priya@example.test")
        XCTAssertEqual(started.conversation.id, "c1")
        XCTAssertEqual(store.value(for: "bellroo.session"), "anonymous")
        let sent = try sentJson(0)
        XCTAssertEqual(sent["body"] as? String, "Hello")
        XCTAssertEqual((sent["client_message_id"] as? String)?.count, 36)
    }

    func testAMessagePageReadsAfterACursor() async throws {
        let message = #"{"id":"m1","seq":1,"client_message_id":null,"sender_kind":"agent","type":"text","event":null,"body":"Hi","body_html":"<p>Hi</p>","attachments":[],"created_at":5,"edited_at":null,"deleted":false,"status":null,"agent":{"name":"Noor","avatar":null,"title":null}}"#
        let client = makeClient([.init(status: 200, body: #"{"messages":[\#(message)],"has_more":true}"#)])
        let page = try await client.messages(conversationId: "c 1", after: "m0")
        XCTAssertEqual(page.messages.first?.bodyHtml, "<p>Hi</p>")
        XCTAssertTrue(page.hasMore)
        XCTAssertEqual(StubProtocol.requests[0].url?.absoluteString, "https://support.example.test/v1/widget/conversations/c%201/messages?after=m0")
    }

    func testAReadIsSentAgainAfterARateLimitButASendIsNot() async throws {
        let client = makeClient([
            .init(status: 429, body: #"{"message":"Too many."}"#, headers: ["Retry-After": "2"]),
            .init(status: 200, body: #"{"conversations":[]}"#),
        ])
        let conversations = try await client.conversations()
        XCTAssertEqual(conversations, [])
        XCTAssertEqual(waitLog.values, [2.0])

        let second = makeClient([.init(status: 429, body: #"{"message":"Too many."}"#, headers: ["Retry-After": "1"])])
        do {
            _ = try await second.sendMessage(conversationId: "c1", body: "hi")
            XCTFail("a rate limited send must fail")
        } catch let failure as MessengerError {
            XCTAssertEqual(failure.status, 429)
            XCTAssertEqual(failure.retryAfterSeconds, 1)
        }
        XCTAssertEqual(StubProtocol.requests.count, 1)
    }

    func testAValidationFailureListsTheFieldMessages() async throws {
        let client = makeClient([.init(status: 422, body: #"{"message":"Invalid","errors":{"body":["The body field is required."]}}"#)])
        do {
            _ = try await client.sendMessage(conversationId: "c1", body: "")
            XCTFail("a refused send must fail")
        } catch let failure as MessengerError {
            XCTAssertEqual(failure.status, 422)
            XCTAssertEqual(failure.fieldErrors, ["body": ["The body field is required."]])
            XCTAssertEqual(failure.message, "Invalid")
        }
    }

    func testThePushTokenIsRegisteredWithTheAppIdAndRemovedOnLogout() async throws {
        let client = makeClient([
            .init(status: 201, body: #"{"data":{"id":"device-1"}}"#),
            .init(status: 204, body: ""),
        ], appId: "com.example.shop")
        store.set("session-1", for: "bellroo.session")
        let device = try await client.registerPushToken("fcm-token", platform: .ios, name: "iPhone", appVersion: "2.1.0")
        XCTAssertEqual(device, "device-1")
        let sent = try sentJson(0)
        XCTAssertEqual(sent["token"] as? String, "fcm-token")
        XCTAssertEqual(sent["platform"] as? String, "ios")
        XCTAssertEqual(sent["provider"] as? String, "fcm")
        XCTAssertEqual(sent["app_id"] as? String, "com.example.shop")
        XCTAssertEqual(store.value(for: "bellroo.device"), "device-1")

        await client.logout()
        XCTAssertEqual(StubProtocol.requests[1].httpMethod, "DELETE")
        XCTAssertEqual(StubProtocol.requests[1].url?.absoluteString, "https://support.example.test/v1/widget/push-devices/device-1")
        XCTAssertNil(store.value(for: "bellroo.session"))
        XCTAssertNil(store.value(for: "bellroo.device"))
    }

    func testTheHelpCentreAnswersInTheLocaleAndGivesTheArticleBodies() async throws {
        let article = ##"{"id":"a1","slug":"gears","title":"Gears skip","category":"Repairs","excerpt":null,"url":null,"locale":"fr","body":"# Gears","body_html":"<h1>Gears</h1>","body_text":"Gears","collection":{"slug":"repairs","title":"Repairs"},"updated_at":9}"##
        let client = makeClient([
            .init(status: 200, body: ##"{"brand":{"id":null,"name":"Marrowick","accent":"#2E7D5B"},"locale":"fr","locales":["en","fr"],"collections":[{"slug":"repairs","title":"Repairs","articles":3}],"popular":[]}"##),
            .init(status: 200, body: #"{"results":[{"id":"a1","slug":"gears","title":"Gears skip","category":"Repairs","excerpt":null,"url":null,"locale":"fr"}]}"#),
            .init(status: 200, body: #"{"article":\#(article)}"#),
            .init(status: 204, body: ""),
        ], locale: "fr")
        let help = try await client.openHelpCenter()
        XCTAssertEqual(help.brand.name, "Marrowick")
        XCTAssertEqual(help.brand.accent, "#2E7D5B")
        XCTAssertEqual(help.collections.first?.slug, "repairs")
        XCTAssertEqual(StubProtocol.requests[0].url?.absoluteString, "https://support.example.test/v1/widget/help-collections?locale=fr")

        let results = try await client.searchArticles(query: "gears skip")
        XCTAssertEqual(results.map(\.slug), ["gears"])
        XCTAssertEqual(StubProtocol.requests[1].url?.query, "locale=fr&q=gears%20skip")

        let shown = try await client.showArticle(slug: "gears")
        XCTAssertEqual(shown.bodyHtml, "<h1>Gears</h1>")
        XCTAssertEqual(shown.bodyText, "Gears")

        try await client.articleFeedback(slug: "gears", helpful: true)
        XCTAssertEqual(try sentJson(3)["helpful"] as? Bool, true)
    }

    func testCollectionArticlesAndErrorsAndSessionStore() async throws {
        let client = makeClient([
            .init(status: 200, body: #"{"collection":{"slug":"repairs","title":"Repairs"},"articles":[{"id":"a1","slug":"gears","title":"Gears skip","category":"Repairs","excerpt":null,"url":null,"locale":"en"}]}"#),
            .init(status: 401, body: #"{"message":"Unauthenticated."}"#),
            .init(status: 500, body: #"{"message":"Server error"}"#),
        ], locale: "en")

        let collection = try await client.collectionArticles(slug: "repairs")
        XCTAssertEqual(collection.collection.slug, "repairs")
        XCTAssertEqual(collection.articles.map(\.slug), ["gears"])
        XCTAssertEqual(StubProtocol.requests[0].url?.absoluteString, "https://support.example.test/v1/widget/help-collections/repairs?locale=en")

        do {
            _ = try await client.conversations()
            XCTFail("expected 401 error")
        } catch let failure as MessengerError {
            XCTAssertEqual(failure.status, 401)
            XCTAssertEqual(failure.message, "Unauthenticated.")
        }

        do {
            _ = try await client.conversations()
            XCTFail("expected 500 error")
        } catch let failure as MessengerError {
            XCTAssertEqual(failure.status, 500)
            XCTAssertEqual(failure.message, "Server error")
        }

        let sessionStore = MemorySessionStore()
        XCTAssertNil(sessionStore.value(for: "bellroo.session"))
        sessionStore.set("stored-token", for: "bellroo.session")
        XCTAssertEqual(sessionStore.value(for: "bellroo.session"), "stored-token")
        sessionStore.remove("bellroo.session")
        XCTAssertNil(sessionStore.value(for: "bellroo.session"))
    }

    @MainActor
    func testMessengerStartAndPresenter() {
        Messenger.start(workspaceKey: "pk_ios", baseURL: URL(string: "https://support.example.test")!, brandId: "brand-1", locale: "en", appId: "com.example.shop")
        _ = Messenger.client

        Messenger.present(tab: .messages, conversationId: "conv-1")
        XCTAssertEqual(MessengerPresenter.shared.request?.tab, .messages)
        XCTAssertEqual(MessengerPresenter.shared.request?.conversationId, "conv-1")

        Messenger.openHelpCenter()
        XCTAssertEqual(MessengerPresenter.shared.request?.tab, .help)
        XCTAssertNil(MessengerPresenter.shared.request?.articleSlug)

        Messenger.showArticle(slug: "reset-password")
        XCTAssertEqual(MessengerPresenter.shared.request?.tab, .help)
        XCTAssertEqual(MessengerPresenter.shared.request?.articleSlug, "reset-password")

        Messenger.dismiss()
        XCTAssertNil(MessengerPresenter.shared.request)
    }
}
