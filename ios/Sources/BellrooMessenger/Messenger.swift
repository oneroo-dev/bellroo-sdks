// SPDX-License-Identifier: MIT
import Combine
import Foundation

public enum MessengerTab: String, Sendable {
    case home
    case messages
    case help
}

/// What `Messenger.present` asked for.
public struct PresentRequest: Identifiable, Equatable, Sendable {
    public let id = UUID()
    public var tab: MessengerTab
    /// Opens this conversation, in the Messages tab.
    public var conversationId: String?
    /// Opens this help article, in the Help tab.
    public var articleSlug: String?

    public init(tab: MessengerTab = .home, conversationId: String? = nil, articleSlug: String? = nil) {
        self.tab = tab
        self.conversationId = conversationId
        self.articleSlug = articleSlug
    }
}

/// Holds the request to show the Messenger. `.bellrooMessenger()` listens to it.
@MainActor
public final class MessengerPresenter: ObservableObject {
    public static let shared = MessengerPresenter()
    @Published public var request: PresentRequest?
    private init() {}
}

/// The same calls as the React Native and Android libraries: start once when the app opens, identify after sign in, present to open the Messenger.
/// Put `.bellrooMessenger()` on your root view so there is somewhere to draw it.
@MainActor
public enum Messenger {
    private static var current: MessengerClient?

    public static func start(workspaceKey: String, baseURL: URL, brandId: String? = nil, locale: String? = nil, appId: String? = Bundle.main.bundleIdentifier) {
        current = MessengerClient(configuration: MessengerConfiguration(workspaceKey: workspaceKey, baseURL: baseURL, brandId: brandId, locale: locale, appId: appId))
    }

    /// The client behind the calls below, for an app that draws its own screens.
    public static var client: MessengerClient {
        guard let current else { preconditionFailure("Call Messenger.start(...) first, when the app opens.") }
        return current
    }

    /// `identityToken` is signed by your server (see docs/api/mobile.md).
    @discardableResult
    public static func identify(identityToken: String) async throws -> Identity {
        try await client.identify(identityToken: identityToken)
    }

    public static func logout() async {
        await client.logout()
    }

    /// Registers the Firebase token of this phone for replies while the app is closed. Call it after identify, and each time Firebase gives a new token.
    @discardableResult
    public static func registerPushToken(_ token: String, name: String? = nil, appVersion: String? = nil) async throws -> String {
        try await client.registerPushToken(token, platform: .ios, name: name, appVersion: appVersion)
    }

    public static func unreadCount() async throws -> Int {
        try await client.unreadCount()
    }

    /// Opens the Messenger.
    public static func present(tab: MessengerTab = .home, conversationId: String? = nil) {
        MessengerPresenter.shared.request = PresentRequest(tab: conversationId == nil ? tab : .messages, conversationId: conversationId, articleSlug: nil)
    }

    /// Opens the help centre, on the Help tab.
    public static func openHelpCenter() {
        MessengerPresenter.shared.request = PresentRequest(tab: .help, conversationId: nil, articleSlug: nil)
    }

    /// Opens one article of the help centre.
    public static func showArticle(slug: String) {
        MessengerPresenter.shared.request = PresentRequest(tab: .help, conversationId: nil, articleSlug: slug)
    }

    public static func dismiss() {
        MessengerPresenter.shared.request = nil
    }
}
