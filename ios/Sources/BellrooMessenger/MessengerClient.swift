// SPDX-License-Identifier: MIT
import Foundation

public struct MessengerConfiguration: Sendable {
    /// The public key of the workspace (`X-Support-Key`). Safe to ship in the app.
    public var workspaceKey: String
    /// The origin of your Bellroo workspace, such as `https://support.example.com`.
    public var baseURL: URL
    /// Names a brand when the workspace has several.
    public var brandId: String?
    /// The language the help centre answers in, a tag such as `en` or `pt-BR`.
    public var locale: String?
    /// The app's id, sent when registering a push token.
    public var appId: String?
    /// How many times a rate limited read is sent again. Only reads are: a send is never repeated on its own.
    public var maxRetries: Int
    public var session: URLSession
    public var store: SessionStore
    /// Replaces the wait between retries, in seconds. For tests.
    public var sleep: @Sendable (Double) async -> Void

    public init(
        workspaceKey: String,
        baseURL: URL,
        brandId: String? = nil,
        locale: String? = nil,
        appId: String? = nil,
        maxRetries: Int = 2,
        session: URLSession = .shared,
        store: SessionStore = KeychainSessionStore(),
        sleep: @escaping @Sendable (Double) async -> Void = { seconds in _ = try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000)) }
    ) {
        self.workspaceKey = workspaceKey
        self.baseURL = baseURL
        self.brandId = brandId
        self.locale = locale
        self.appId = appId
        self.maxRetries = maxRetries
        self.session = session
        self.store = store
        self.sleep = sleep
    }
}

private let sessionKey = "bellroo.session"
private let deviceKey = "bellroo.device"
private let longestWaitSeconds = 30.0

/// The Messenger core of the mobile SDKs: the customer facing widget API (`/v1/widget`) as async calls. It has the same methods as the React Native and Android libraries.
public actor MessengerClient {
    private let configuration: MessengerConfiguration
    private var identityToken: String?
    private let decoder: JSONDecoder

    public init(configuration: MessengerConfiguration) {
        self.configuration = configuration
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        self.decoder = decoder
    }

    /// The session token the API issued to this customer, or nil before there is one.
    public func sessionToken() -> String? {
        configuration.store.value(for: sessionKey)
    }

    /// Tells Bellroo who the signed in customer is. `identityToken` is signed by your server with the workspace's identity secret (HS256, claims `user_id`,
    /// `email`, `name` and an `exp` at most 24 hours ahead): never made in the app. A token that is wrong or expired leaves the customer anonymous.
    public func identify(identityToken: String) async throws -> Identity {
        self.identityToken = identityToken
        let data = try await send("POST", "identify", headers: ["X-Support-Identity": identityToken], body: [String: String]())
        let answer = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
        if let token = answer["session_token"] as? String { configuration.store.set(token, for: sessionKey) }
        let contact = answer["contact"] as? [String: Any]
        return Identity(identified: answer["identified"] as? Bool ?? false, contactId: contact?["id"] as? String, firstName: answer["first_name"] as? String)
    }

    /// Forgets the session, the identity and the device. Removes the push device first so no reply is pushed to a signed out phone.
    public func logout() async {
        try? await removePushToken()
        identityToken = nil
        configuration.store.remove(sessionKey)
    }

    public func conversations() async throws -> [Conversation] {
        struct Answer: Decodable { let conversations: [Conversation]? }
        return try await decode(Answer.self, try await send("GET", "conversations")).conversations ?? []
    }

    /// The replies the customer has not read, over all conversations: the badge on the app icon.
    public func unreadCount() async throws -> Int {
        try await conversations().reduce(0) { $0 + $1.unread }
    }

    public func messages(conversationId: String, after: String? = nil, before: String? = nil) async throws -> MessagesPage {
        try await decode(MessagesPage.self, try await send("GET", "conversations/\(escape(conversationId))/messages", query: ["after": after, "before": before]))
    }

    /// Opens a conversation with the first message. The session token comes back with it and is kept.
    public func startConversation(body: String, name: String? = nil, email: String? = nil, pageUrl: String? = nil, attachments: [Attachment] = []) async throws -> StartedConversation {
        var headers: [String: String] = [:]
        if let identityToken { headers["X-Support-Identity"] = identityToken }
        var payload: [String: Any] = ["body": body, "client_message_id": UUID().uuidString.lowercased()]
        if let name { payload["name"] = name }
        if let email { payload["email"] = email }
        if let pageUrl { payload["page_url"] = pageUrl }
        if !attachments.isEmpty { payload["attachments"] = attachments.map(attachmentPayload) }
        let data = try await send("POST", "conversations", headers: headers, json: payload)
        if let answer = try JSONSerialization.jsonObject(with: data) as? [String: Any], let token = answer["session_token"] as? String {
            configuration.store.set(token, for: sessionKey)
        }
        return try decode(StartedConversation.self, data)
    }

    /// Sends a message. It carries its own `client_message_id`, so sending the same one twice makes one message.
    public func sendMessage(conversationId: String, body: String, clientMessageId: String? = nil, replyTo: String? = nil, attachments: [Attachment] = []) async throws -> Message {
        struct Answer: Decodable { let message: Message }
        var payload: [String: Any] = ["body": body, "client_message_id": clientMessageId ?? UUID().uuidString.lowercased()]
        if let replyTo { payload["reply_to"] = replyTo }
        if !attachments.isEmpty { payload["attachments"] = attachments.map(attachmentPayload) }
        return try decode(Answer.self, try await send("POST", "conversations/\(escape(conversationId))/messages", json: payload)).message
    }

    /// Uploads a file and gives the attachment to pass to `sendMessage`.
    public func uploadFile(data: Data, fileName: String, mimeType: String) async throws -> Attachment {
        let boundary = "bellroo-\(UUID().uuidString)"
        var form = Data()
        form.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(fileName.replacingOccurrences(of: "\"", with: ""))\"\r\nContent-Type: \(mimeType)\r\n\r\n".utf8))
        form.append(data)
        form.append(Data("\r\n--\(boundary)--\r\n".utf8))
        return try decode(Attachment.self, try await send("POST", "upload", headers: ["Content-Type": "multipart/form-data; boundary=\(boundary)"], rawBody: form))
    }

    public func markRead(conversationId: String) async throws {
        _ = try await send("POST", "conversations/\(escape(conversationId))/read", body: [String: String]())
    }

    public func rate(conversationId: String, rating: Int, comment: String? = nil) async throws {
        var payload: [String: Any] = ["rating": rating]
        if let comment { payload["comment"] = comment }
        _ = try await send("POST", "conversations/\(escape(conversationId))/rate", json: payload)
    }

    /// Registers this phone for push notifications: the Firebase token of the install (an iPhone too: Firebase passes it on to Apple's service), against the customer
    /// of the session. Asking again with the same token changes nothing, so call it each time the app starts and whenever Firebase gives a new token.
    public func registerPushToken(_ token: String, platform: PushPlatform = .ios, name: String? = nil, appVersion: String? = nil) async throws -> String {
        var payload: [String: Any] = ["token": token, "platform": platform.rawValue, "provider": "fcm"]
        if let appId = configuration.appId { payload["app_id"] = appId }
        if let name { payload["name"] = name }
        if let appVersion { payload["app_version"] = appVersion }
        let data = try await send("POST", "push-devices", json: payload)
        let answer = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        guard let device = (answer?["data"] as? [String: Any])?["id"] as? String else { throw MessengerError(status: 0, message: "The answer had no device id.", fieldErrors: [:], retryAfterSeconds: nil) }
        configuration.store.set(device, for: deviceKey)
        return device
    }

    /// Removes this phone from push notifications. Does nothing when none was registered.
    public func removePushToken() async throws {
        guard let device = configuration.store.value(for: deviceKey) else { return }
        _ = try await send("DELETE", "push-devices/\(escape(device))")
        configuration.store.remove(deviceKey)
    }

    /// Opens the help centre: the brand, the collections with their article counts, and the popular articles.
    public func openHelpCenter() async throws -> HelpCenter {
        try await decode(HelpCenter.self, try await send("GET", "help-collections", query: ["locale": configuration.locale]))
    }

    public func collectionArticles(slug: String) async throws -> CollectionArticles {
        try await decode(CollectionArticles.self, try await send("GET", "help-collections/\(escape(slug))", query: ["locale": configuration.locale]))
    }

    public func searchArticles(query: String) async throws -> [ArticleSummary] {
        struct Answer: Decodable { let results: [ArticleSummary]? }
        return try await decode(Answer.self, try await send("GET", "help-search", query: ["q": query, "locale": configuration.locale])).results ?? []
    }

    /// One article, with its body as HTML and as plain text.
    public func showArticle(slug: String) async throws -> Article {
        struct Answer: Decodable { let article: Article }
        return try await decode(Answer.self, try await send("GET", "help/\(escape(slug))")).article
    }

    /// "Was this article helpful?"
    public func articleFeedback(slug: String, helpful: Bool) async throws {
        _ = try await send("POST", "help/\(escape(slug))/react", json: ["helpful": helpful])
    }

    private func attachmentPayload(_ attachment: Attachment) -> [String: Any] {
        var payload: [String: Any] = ["path": attachment.path, "kind": attachment.kind]
        if let name = attachment.name { payload["name"] = name }
        if let mime = attachment.mime { payload["mime"] = mime }
        if let size = attachment.size { payload["size"] = size }
        return payload
    }

    private func escape(_ segment: String) -> String {
        segment.addingPercentEncoding(withAllowedCharacters: CharacterSet.urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? segment
    }

    private func decode<Value: Decodable>(_ type: Value.Type, _ data: Data) throws -> Value {
        try decoder.decode(type, from: data)
    }

    private func send<Body: Encodable>(_ method: String, _ path: String, headers: [String: String] = [:], query: [String: String?] = [:], body: Body) async throws -> Data {
        try await send(method, path, headers: headers, query: query, rawBody: try JSONEncoder().encode(body), contentType: "application/json")
    }

    private func send(_ method: String, _ path: String, headers: [String: String] = [:], query: [String: String?] = [:], json: [String: Any]) async throws -> Data {
        try await send(method, path, headers: headers, query: query, rawBody: try JSONSerialization.data(withJSONObject: json), contentType: "application/json")
    }

    private func send(_ method: String, _ path: String, headers: [String: String] = [:], query: [String: String?] = [:], rawBody: Data? = nil, contentType: String? = nil) async throws -> Data {
        var base = configuration.baseURL.absoluteString
        while base.hasSuffix("/") { base.removeLast() }
        var components = URLComponents(string: "\(base)/v1/widget/\(path)") ?? URLComponents()
        let items = query.compactMap { name, value -> URLQueryItem? in
            guard let value, !value.isEmpty else { return nil }
            return URLQueryItem(name: name, value: value)
        }
        if !items.isEmpty { components.queryItems = items.sorted { $0.name < $1.name } }
        guard let url = components.url else { throw MessengerError(status: 0, message: "The address is not valid.", fieldErrors: [:], retryAfterSeconds: nil) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(configuration.workspaceKey, forHTTPHeaderField: "X-Support-Key")
        if let brandId = configuration.brandId { request.setValue(brandId, forHTTPHeaderField: "X-Support-Brand") }
        if let session = configuration.store.value(for: sessionKey) { request.setValue(session, forHTTPHeaderField: "X-Support-Session") }
        if let contentType { request.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        request.httpBody = rawBody

        // Only a read is sent again on its own: a send may have gone through before the answer was lost.
        let mayRetry = method == "GET"
        var attempt = 0
        while true {
            let (data, response) = try await configuration.session.data(for: request)
            guard let http = response as? HTTPURLResponse else { throw MessengerError(status: 0, message: "The answer was not HTTP.", fieldErrors: [:], retryAfterSeconds: nil) }
            if (200..<300).contains(http.statusCode) { return data.isEmpty ? Data("{}".utf8) : data }
            let wait = http.value(forHTTPHeaderField: "Retry-After").flatMap { Double($0) }
            if mayRetry, attempt < configuration.maxRetries, [429, 502, 503, 504].contains(http.statusCode) {
                await configuration.sleep(min(wait ?? 0.5 * pow(2.0, Double(attempt)), longestWaitSeconds))
                attempt += 1
                continue
            }
            let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            throw MessengerError(
                status: http.statusCode,
                message: parsed?["message"] as? String ?? "The API answered HTTP \(http.statusCode).",
                fieldErrors: parsed?["errors"] as? [String: [String]] ?? [:],
                retryAfterSeconds: wait
            )
        }
    }
}
