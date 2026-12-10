// SPDX-License-Identifier: MIT
#if canImport(SwiftUI)
import SwiftUI

extension Color {
    /// `#RRGGBB` as a colour, or the Bellroo orange when the text is not that shape.
    init(hex: String?) {
        let digits = (hex ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        guard digits.count == 6, let value = UInt32(digits, radix: 16) else {
            self.init(red: 240.0 / 255.0, green: 87.0 / 255.0, blue: 53.0 / 255.0)
            return
        }
        self.init(red: Double((value >> 16) & 0xFF) / 255.0, green: Double((value >> 8) & 0xFF) / 255.0, blue: Double(value & 0xFF) / 255.0)
    }
}

extension View {
    /// Shows the Messenger over this view when `Messenger.present()` is called. Put it on the root view.
    public func bellrooMessenger() -> some View {
        modifier(MessengerPresentation())
    }
}

private struct MessengerPresentation: ViewModifier {
    @ObservedObject private var presenter = MessengerPresenter.shared

    func body(content: Content) -> some View {
        content.sheet(item: $presenter.request) { request in
            MessengerView(request: request)
        }
    }
}

/// The Messenger: Home, Messages and Help, in the customer's brand colour.
public struct MessengerView: View {
    let request: PresentRequest
    @State private var tab: MessengerTab
    @State private var brand: Brand?

    public init(request: PresentRequest = PresentRequest(tab: .home, conversationId: nil, articleSlug: nil)) {
        self.request = request
        _tab = State(initialValue: request.tab)
    }

    public var body: some View {
        let accent = Color(hex: brand?.accent)
        TabView(selection: $tab) {
            HomeView(brandName: brand?.name ?? "", accent: accent, onHelp: { tab = .help })
                .tabItem { Label("Home", systemImage: "house") }
                .tag(MessengerTab.home)
            ConversationListView(initialConversationId: request.conversationId, accent: accent)
                .tabItem { Label("Messages", systemImage: "bubble.left") }
                .tag(MessengerTab.messages)
            HelpCenterView(initialArticleSlug: request.articleSlug, accent: accent)
                .tabItem { Label("Help", systemImage: "questionmark.circle") }
                .tag(MessengerTab.help)
        }
        .tint(accent)
        .task {
            // The brand rides on every help answer, so one read gives the colour and the name. A failure leaves the default look.
            brand = try? await Messenger.client.openHelpCenter().brand
        }
    }
}

struct HomeView: View {
    let brandName: String
    let accent: Color
    let onHelp: () -> Void
    @State private var writing = false

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Text("How can we help?").font(.title2.bold())
                Button("Send us a message") { writing = true }
                    .buttonStyle(.borderedProminent)
                Button("Search the help centre", action: onHelp)
                    .buttonStyle(.bordered)
                Spacer()
            }
            .padding()
            .navigationTitle(brandName)
            .navigationDestination(isPresented: $writing) { ThreadView(conversationId: nil, accent: accent) }
        }
    }
}

struct ConversationListView: View {
    let initialConversationId: String?
    let accent: Color
    @State private var conversations: [Conversation] = []
    @State private var failure: String?
    @State private var path: [String] = []
    @State private var writing = false

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if let failure { Text(failure).foregroundColor(accent) }
                ForEach(conversations) { conversation in
                    NavigationLink(value: conversation.id) {
                        HStack {
                            VStack(alignment: .leading) {
                                Text(conversation.subject ?? conversation.lastMessage?.body ?? "Conversation").fontWeight(conversation.unread > 0 ? .bold : .regular).lineLimit(1)
                                Text(conversation.agent?.name ?? "Assistant").font(.footnote).foregroundColor(.secondary)
                            }
                            Spacer()
                            if conversation.unread > 0 {
                                Text("\(conversation.unread)").font(.caption.bold()).foregroundColor(.white).padding(.horizontal, 8).padding(.vertical, 2).background(accent).clipShape(Capsule())
                            }
                        }
                    }
                }
                if conversations.isEmpty && failure == nil { Text("No conversations yet.").foregroundColor(.secondary) }
            }
            .navigationTitle("Messages")
            .toolbar { Button("New") { writing = true } }
            .navigationDestination(for: String.self) { ThreadView(conversationId: $0, accent: accent) }
            .navigationDestination(isPresented: $writing) { ThreadView(conversationId: nil, accent: accent) }
            .task {
                do {
                    conversations = try await Messenger.client.conversations()
                    failure = nil
                } catch {
                    failure = error.localizedDescription
                }
                if let initialConversationId, path.isEmpty { path = [initialConversationId] }
            }
        }
    }
}

struct ThreadView: View {
    @State var conversationId: String?
    let accent: Color
    @State private var messages: [Message] = []
    @State private var draft = ""
    @State private var failure: String?

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                LazyVStack(spacing: 8) {
                    ForEach(messages) { message in
                        if message.type == "event" {
                            Text(message.body ?? "").font(.footnote).foregroundColor(.secondary)
                        } else {
                            HStack {
                                if message.isFromCustomer { Spacer(minLength: 40) }
                                VStack(alignment: .leading, spacing: 2) {
                                    if !message.isFromCustomer { Text(message.agent?.name ?? "Assistant").font(.caption).foregroundColor(.secondary) }
                                    Text(message.deleted ? "This message was deleted." : (message.body ?? ""))
                                        .foregroundColor(message.isFromCustomer ? .white : .primary)
                                }
                                .padding(10)
                                .background(message.isFromCustomer ? accent : Color.gray.opacity(0.15))
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                                if !message.isFromCustomer { Spacer(minLength: 40) }
                            }
                        }
                    }
                }
                .padding()
            }
            if let failure { Text(failure).font(.footnote).foregroundColor(accent).padding(.horizontal) }
            HStack(alignment: .bottom) {
                TextField("Write a message", text: $draft, axis: .vertical).textFieldStyle(.roundedBorder).lineLimit(1...5)
                Button("Send") { Task { await send() } }.buttonStyle(.borderedProminent)
            }
            .padding(8)
        }
        .navigationTitle("Conversation")
        .task(id: conversationId) {
            // The thread is read again every few seconds while it is open.
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(nanoseconds: 5_000_000_000)
            }
        }
    }

    private func load() async {
        guard let conversationId else { return }
        do {
            messages = try await Messenger.client.messages(conversationId: conversationId).messages
            try await Messenger.client.markRead(conversationId: conversationId)
        } catch {
            failure = error.localizedDescription
        }
    }

    private func send() async {
        let body = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { return }
        draft = ""
        do {
            if let conversationId {
                _ = try await Messenger.client.sendMessage(conversationId: conversationId, body: body)
                await load()
            } else {
                conversationId = try await Messenger.client.startConversation(body: body).conversation.id
            }
            failure = nil
        } catch {
            draft = body
            failure = error.localizedDescription
        }
    }
}

struct HelpCenterView: View {
    let initialArticleSlug: String?
    let accent: Color
    @State private var help: HelpCenter?
    @State private var query = ""
    @State private var results: [ArticleSummary]?
    @State private var failure: String?
    @State private var path: [String] = []

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if let failure { Text(failure).foregroundColor(accent) }
                if let results {
                    ForEach(results) { article in NavigationLink(article.title, value: "article:\(article.slug)") }
                    if results.isEmpty { Text("Nothing found.").foregroundColor(.secondary) }
                } else if let help {
                    Section {
                        ForEach(help.collections) { collection in
                            NavigationLink(value: "collection:\(collection.slug)") {
                                VStack(alignment: .leading) {
                                    Text(collection.title).fontWeight(.semibold)
                                    Text(collection.articles == 1 ? "1 article" : "\(collection.articles) articles").font(.footnote).foregroundColor(.secondary)
                                }
                            }
                        }
                    }
                    if !help.popular.isEmpty {
                        Section("Popular") { ForEach(help.popular) { article in NavigationLink(article.title, value: "article:\(article.slug)") } }
                    }
                }
            }
            .navigationTitle("Help")
            .searchable(text: $query, prompt: "Search for help")
            .onSubmit(of: .search) { Task { results = query.isEmpty ? nil : try? await Messenger.client.searchArticles(query: query) } }
            .onChange(of: query) { if $0.isEmpty { results = nil } }
            .navigationDestination(for: String.self) { target in
                if target.hasPrefix("collection:") { CollectionView(slug: String(target.dropFirst("collection:".count))) } else { ArticleView(slug: String(target.dropFirst("article:".count)), accent: accent) }
            }
            .task {
                do {
                    help = try await Messenger.client.openHelpCenter()
                } catch {
                    failure = error.localizedDescription
                }
                if let initialArticleSlug, path.isEmpty { path = ["article:\(initialArticleSlug)"] }
            }
        }
    }
}

struct CollectionView: View {
    let slug: String
    @State private var content: CollectionArticles?

    var body: some View {
        List(content?.articles ?? []) { article in
            NavigationLink(value: "article:\(article.slug)") {
                VStack(alignment: .leading) {
                    Text(article.title).fontWeight(.semibold)
                    if let excerpt = article.excerpt { Text(excerpt).font(.footnote).foregroundColor(.secondary).lineLimit(2) }
                }
            }
        }
        .navigationTitle(content?.collection.title ?? "")
        .task { content = try? await Messenger.client.collectionArticles(slug: slug) }
    }
}

struct ArticleView: View {
    let slug: String
    let accent: Color
    @State private var article: Article?
    @State private var answered = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if let article {
                    Text(article.title).font(.title2.bold())
                    Text(article.bodyText)
                    Text(answered ? "Thanks for telling us." : "Was this article helpful?").font(.footnote).foregroundColor(.secondary)
                    if !answered {
                        HStack {
                            Button("Yes") { answer(true) }.buttonStyle(.bordered)
                            Button("No") { answer(false) }.buttonStyle(.bordered)
                        }
                    }
                } else {
                    ProgressView()
                }
            }
            .padding()
        }
        .tint(accent)
        .task { article = try? await Messenger.client.showArticle(slug: slug) }
    }

    private func answer(_ helpful: Bool) {
        answered = true
        Task { try? await Messenger.client.articleFeedback(slug: slug, helpful: helpful) }
    }
}
#endif
