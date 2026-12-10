// SPDX-License-Identifier: MIT
import Foundation

public enum PushPlatform: String, Codable, Sendable {
    case ios
    case android
}

public struct Agent: Codable, Equatable, Sendable {
    public let name: String
    public let avatar: String?
    public let title: String?
}

public struct LastMessage: Codable, Equatable, Sendable {
    public let body: String?
    public let senderKind: String
    public let createdAt: Int64
}

public struct Conversation: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let token: String
    public let subject: String?
    public let aiActive: Bool
    public let rating: Int?
    public let unread: Int
    public let updatedAt: Int64
    public let agent: Agent?
    public let lastMessage: LastMessage?
}

public struct Attachment: Codable, Equatable, Sendable {
    public let path: String
    public let url: String?
    public let name: String?
    public let mime: String?
    public let size: Int?
    public let kind: String

    public init(path: String, url: String? = nil, name: String? = nil, mime: String? = nil, size: Int? = nil, kind: String) {
        self.path = path
        self.url = url
        self.name = name
        self.mime = mime
        self.size = size
        self.kind = kind
    }
}

public struct Message: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let seq: Int64
    public let clientMessageId: String?
    public let senderKind: String
    public let type: String
    public let event: String?
    public let body: String?
    /// Safe HTML for an agent or AI reply. Nil for the customer's own text, which is plain.
    public let bodyHtml: String?
    public let attachments: [Attachment]
    public let createdAt: Int64
    public let deleted: Bool
    public let status: String?
    public let agent: Agent?

    public var isFromCustomer: Bool { senderKind == "contact" }
}

public struct MessagesPage: Codable, Equatable, Sendable {
    public let messages: [Message]
    public let hasMore: Bool
}

public struct StartedConversation: Codable, Equatable, Sendable {
    public let conversation: Conversation
    public let message: Message?
}

public struct Brand: Codable, Equatable, Sendable {
    public let id: String?
    public let name: String
    /// The brand colour as `#RRGGBB`, from the workspace's widget appearance.
    public let accent: String?
    public let logoUrl: String?
}

public struct ArticleSummary: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let slug: String
    public let title: String
    public let category: String?
    public let excerpt: String?
    public let url: String?
    public let locale: String
}

public struct CollectionRef: Codable, Equatable, Sendable {
    public let slug: String
    public let title: String
}

public struct Article: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let slug: String
    public let title: String
    public let category: String?
    public let excerpt: String?
    public let url: String?
    public let locale: String
    /// The source Markdown.
    public let body: String
    /// Sanitised HTML for a web view.
    public let bodyHtml: String
    /// The same article as plain text.
    public let bodyText: String
    public let collection: CollectionRef
    public let updatedAt: Int64
}

public struct HelpCollection: Codable, Equatable, Identifiable, Sendable {
    public let slug: String
    public let title: String
    public let articles: Int
    public var id: String { slug }
}

public struct HelpCenter: Codable, Equatable, Sendable {
    public let brand: Brand
    public let locale: String?
    public let locales: [String]
    public let collections: [HelpCollection]
    public let popular: [ArticleSummary]
}

public struct CollectionArticles: Codable, Equatable, Sendable {
    public let collection: CollectionRef
    public let articles: [ArticleSummary]
}

public struct Identity: Equatable, Sendable {
    public let identified: Bool
    public let contactId: String?
    public let firstName: String?
}

/// An answer that is not a success. `fieldErrors` holds the messages of a 422, by field.
public struct MessengerError: Error, Equatable, LocalizedError, Sendable {
    public let status: Int
    public let message: String
    public let fieldErrors: [String: [String]]
    public let retryAfterSeconds: Double?

    public var errorDescription: String? { message }
}
