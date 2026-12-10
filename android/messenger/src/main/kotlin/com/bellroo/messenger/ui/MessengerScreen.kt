// SPDX-License-Identifier: MIT
package com.bellroo.messenger.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.bellroo.messenger.Article
import com.bellroo.messenger.ArticleSummary
import com.bellroo.messenger.Brand
import com.bellroo.messenger.Conversation
import com.bellroo.messenger.HelpCenter
import com.bellroo.messenger.Message
import com.bellroo.messenger.MessengerClient
import com.bellroo.messenger.MessengerTab
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val DEFAULT_ACCENT = Color(0xFFF05735)
private const val POLL_MILLISECONDS = 5000L

private fun accentOf(brand: Brand?): Color {
    val text = brand?.accent ?: return DEFAULT_ACCENT
    return if (Regex("^#[0-9a-fA-F]{6}$").matches(text)) Color(android.graphics.Color.parseColor(text)) else DEFAULT_ACCENT
}

/** The Messenger: Home, Messages and Help, in the customer's brand colour (taken from the workspace's widget appearance). */
@Composable
fun MessengerScreen(client: MessengerClient, initialTab: MessengerTab, initialConversationId: String?, initialArticleSlug: String?, onClose: () -> Unit) {
    var brand by remember { mutableStateOf<Brand?>(null) }
    var tab by remember { mutableStateOf(if (initialConversationId != null) MessengerTab.MESSAGES else initialTab) }
    // null: no thread open. An empty string: a new conversation. Otherwise the id of the conversation.
    var thread by remember { mutableStateOf(initialConversationId) }
    val accent = accentOf(brand)

    // The brand rides on every help answer, so one read gives the colour and the name. A failure leaves the default look.
    LaunchedEffect(Unit) { brand = runCatching { client.openHelpCenter().brand }.getOrNull() }

    MaterialTheme(colorScheme = lightColorScheme(primary = accent)) {
        Scaffold(
            topBar = {
                Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text(brand?.name ?: "", fontWeight = FontWeight.Bold)
                    TextButton(onClick = onClose) { Text("Close") }
                }
            },
            bottomBar = {
                NavigationBar {
                    for (entry in MessengerTab.values()) {
                        NavigationBarItem(
                            selected = tab == entry,
                            onClick = {
                                thread = null
                                tab = entry
                            },
                            icon = {},
                            label = { Text(entry.name.lowercase().replaceFirstChar { it.uppercase() }) },
                        )
                    }
                }
            },
        ) { padding ->
            Surface(Modifier.padding(padding).fillMaxSize()) {
                when {
                    thread != null -> ThreadScreen(client, thread.takeIf { it != "" }, accent, onBack = { thread = null })
                    tab == MessengerTab.HOME -> HomeScreen(onWrite = { thread = "" }, onHelp = { tab = MessengerTab.HELP })
                    tab == MessengerTab.MESSAGES -> ConversationsScreen(client, accent, onOpen = { thread = it }, onNew = { thread = "" })
                    else -> HelpScreen(client, initialArticleSlug)
                }
            }
        }
    }
}

@Composable
private fun HomeScreen(onWrite: () -> Unit, onHelp: () -> Unit) {
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("How can we help?", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Button(onClick = onWrite, modifier = Modifier.fillMaxWidth()) { Text("Send us a message") }
        OutlinedButton(onClick = onHelp, modifier = Modifier.fillMaxWidth()) { Text("Search the help centre") }
    }
}

@Composable
private fun ConversationsScreen(client: MessengerClient, accent: Color, onOpen: (String) -> Unit, onNew: () -> Unit) {
    var conversations by remember { mutableStateOf<List<Conversation>>(emptyList()) }
    var failure by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        try {
            conversations = client.conversations()
        } catch (caught: Exception) {
            failure = caught.message
        }
    }
    Column {
        Button(onClick = onNew, modifier = Modifier.fillMaxWidth().padding(16.dp)) { Text("Send us a message") }
        failure?.let { Text(it, color = accent, modifier = Modifier.padding(horizontal = 16.dp)) }
        if (conversations.isEmpty() && failure == null) Text("No conversations yet.", modifier = Modifier.padding(16.dp))
        LazyColumn {
            items(conversations, key = { it.id }) { conversation ->
                Row(Modifier.fillMaxWidth().clickable { onOpen(conversation.id) }.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(conversation.subject ?: conversation.lastMessage?.body ?: "Conversation", fontWeight = if (conversation.unread > 0) FontWeight.Bold else FontWeight.Normal, maxLines = 1)
                        Text(conversation.agent?.name ?: "Assistant", style = MaterialTheme.typography.bodySmall)
                    }
                    if (conversation.unread > 0) Text("${conversation.unread}", color = Color.White, modifier = Modifier.background(accent, RoundedCornerShape(11.dp)).padding(horizontal = 8.dp, vertical = 2.dp))
                }
            }
        }
    }
}

@Composable
private fun ThreadScreen(client: MessengerClient, conversationId: String?, accent: Color, onBack: () -> Unit) {
    var openId by remember { mutableStateOf(conversationId) }
    var messages by remember { mutableStateOf<List<Message>>(emptyList()) }
    var draft by remember { mutableStateOf("") }
    var failure by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    suspend fun load() {
        val id = openId ?: return
        try {
            messages = client.messages(id).messages
            client.markRead(id)
        } catch (caught: Exception) {
            failure = caught.message
        }
    }

    // The thread is read again every few seconds while it is open.
    LaunchedEffect(openId) {
        while (openId != null) {
            load()
            delay(POLL_MILLISECONDS)
        }
    }

    Column(Modifier.fillMaxSize()) {
        TextButton(onClick = onBack) { Text("Back") }
        LazyColumn(Modifier.weight(1f).padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(messages, key = { it.id }) { message ->
                if (message.type == "event") {
                    Text(message.body ?: "", style = MaterialTheme.typography.bodySmall, modifier = Modifier.fillMaxWidth())
                } else {
                    Box(Modifier.fillMaxWidth(), contentAlignment = if (message.isFromCustomer) Alignment.CenterEnd else Alignment.CenterStart) {
                        Column(Modifier.widthIn(max = 280.dp).background(if (message.isFromCustomer) accent else Color(0x1F808080), RoundedCornerShape(10.dp)).padding(10.dp)) {
                            if (!message.isFromCustomer) Text(message.agent?.name ?: "Assistant", style = MaterialTheme.typography.bodySmall)
                            Text(if (message.deleted) "This message was deleted." else message.body ?: "", color = if (message.isFromCustomer) Color.White else Color.Unspecified)
                        }
                    }
                }
            }
        }
        failure?.let { Text(it, color = accent, modifier = Modifier.padding(horizontal = 12.dp)) }
        Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.Bottom) {
            OutlinedTextField(draft, { draft = it }, Modifier.weight(1f), placeholder = { Text("Write a message") })
            Spacer(Modifier.padding(4.dp))
            Button(onClick = {
                val body = draft.trim()
                if (body.isEmpty()) return@Button
                draft = ""
                scope.launch {
                    try {
                        val id = openId
                        if (id == null) openId = client.startConversation(body).conversation.id else {
                            client.sendMessage(id, body)
                            load()
                        }
                        failure = null
                    } catch (caught: Exception) {
                        draft = body
                        failure = caught.message
                    }
                }
            }) { Text("Send") }
        }
    }
}

/** The Help tab: the collections, the articles of one, one article and search. The article shows the plain text body, so no web view is needed; an app that wants the formatting can show `article.bodyHtml` itself. */
@Composable
private fun HelpScreen(client: MessengerClient, initialArticleSlug: String?) {
    // A back stack of "collection:<slug>", "article:<slug>" and "search:<text>".
    var stack by remember { mutableStateOf(if (initialArticleSlug != null) listOf("article:$initialArticleSlug") else emptyList()) }
    val top = stack.lastOrNull()
    val open = { target: String -> stack = stack + target }
    Column(Modifier.fillMaxSize()) {
        if (stack.isNotEmpty()) TextButton(onClick = { stack = stack.dropLast(1) }) { Text("Back") }
        when {
            top == null -> HelpHome(client, onCollection = { open("collection:$it") }, onArticle = { open("article:$it") }, onSearch = { open("search:$it") })
            top.startsWith("collection:") -> {
                val slug = top.removePrefix("collection:")
                ArticleList(top, "Articles", { client.collectionArticles(slug).articles }, onArticle = { open("article:$it") })
            }
            top.startsWith("search:") -> {
                val text = top.removePrefix("search:")
                ArticleList(top, "Results for \"$text\"", { client.searchArticles(text) }, onArticle = { open("article:$it") })
            }
            else -> ArticleScreen(client, top.removePrefix("article:"))
        }
    }
}

@Composable
private fun HelpHome(client: MessengerClient, onCollection: (String) -> Unit, onArticle: (String) -> Unit, onSearch: (String) -> Unit) {
    var help by remember { mutableStateOf<HelpCenter?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var query by remember { mutableStateOf("") }
    LaunchedEffect(Unit) {
        try {
            help = client.openHelpCenter()
        } catch (caught: Exception) {
            failure = caught.message
        }
    }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth(), placeholder = { Text("Search for help") }, singleLine = true)
        Button(onClick = { if (query.isNotBlank()) onSearch(query.trim()) }, modifier = Modifier.fillMaxWidth()) { Text("Search") }
        failure?.let { Text(it) }
        help?.collections?.forEach { collection ->
            Column(Modifier.fillMaxWidth().clickable { onCollection(collection.slug) }.padding(vertical = 8.dp)) {
                Text(collection.title, fontWeight = FontWeight.SemiBold)
                Text(if (collection.articles == 1) "1 article" else "${collection.articles} articles", style = MaterialTheme.typography.bodySmall)
            }
        }
        if (help?.popular?.isNotEmpty() == true) Text("Popular", style = MaterialTheme.typography.labelMedium)
        help?.popular?.forEach { article -> Text(article.title, Modifier.fillMaxWidth().clickable { onArticle(article.slug) }.padding(vertical = 8.dp)) }
    }
}

@Composable
private fun ArticleList(key: String, heading: String, load: suspend () -> List<ArticleSummary>, onArticle: (String) -> Unit) {
    var articles by remember { mutableStateOf<List<ArticleSummary>?>(null) }
    LaunchedEffect(key) { articles = runCatching { load() }.getOrDefault(emptyList()) }
    Column(Modifier.padding(16.dp)) {
        Text(heading, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        if (articles?.isEmpty() == true) Text("Nothing found.")
        articles?.forEach { article ->
            Column(Modifier.fillMaxWidth().clickable { onArticle(article.slug) }.padding(vertical = 8.dp)) {
                Text(article.title, fontWeight = FontWeight.SemiBold)
                article.excerpt?.let { Text(it, style = MaterialTheme.typography.bodySmall, maxLines = 2) }
            }
        }
    }
}

@Composable
private fun ArticleScreen(client: MessengerClient, slug: String) {
    var article by remember { mutableStateOf<Article?>(null) }
    var answered by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(slug) { article = runCatching { client.showArticle(slug) }.getOrNull() }
    Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        val shown = article
        if (shown == null) Text("Loading") else {
            Text(shown.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(shown.bodyText)
            Text(if (answered) "Thanks for telling us." else "Was this article helpful?", style = MaterialTheme.typography.bodySmall)
            if (!answered) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (helpful in listOf(true, false)) OutlinedButton(onClick = {
                    answered = true
                    scope.launch { runCatching { client.articleFeedback(slug, helpful) } }
                }) { Text(if (helpful) "Yes" else "No") }
            }
        }
    }
}
