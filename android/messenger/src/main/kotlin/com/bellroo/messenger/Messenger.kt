// SPDX-License-Identifier: MIT
package com.bellroo.messenger

import android.content.Context
import android.content.Intent

enum class MessengerTab { HOME, MESSAGES, HELP }

/**
 * The same calls as the React Native and iOS libraries: start once when the app opens, identify after sign in, present to open the Messenger.
 *
 *     Messenger.start(context = this, workspaceKey = "YOUR_WORKSPACE_KEY", baseUrl = "https://support.example.com")
 *     Messenger.identify(identityToken)   // after the person signs in; the token comes from your server
 *     Messenger.present(context)
 */
object Messenger {
    @Volatile
    private var current: MessengerClient? = null

    /** Call once, in your `Application` class. */
    fun start(context: Context, workspaceKey: String, baseUrl: String, brandId: String? = null, locale: String? = null) {
        current = MessengerClient(
            MessengerConfiguration(
                workspaceKey = workspaceKey,
                baseUrl = baseUrl,
                brandId = brandId,
                locale = locale,
                appId = context.packageName,
                store = SharedPreferencesSessionStore(context),
            ),
        )
    }

    /** The client behind the calls below, for an app that draws its own screens. */
    val client: MessengerClient
        get() = checkNotNull(current) { "Call Messenger.start(...) first, in your Application class." }

    /** `identityToken` is signed by your server (see docs/api/mobile.md). */
    suspend fun identify(identityToken: String): Identity = client.identify(identityToken)

    suspend fun logout() = client.logout()

    /** Registers the Firebase token of this phone for replies while the app is closed. Call it after identify, and each time Firebase gives a new token. */
    suspend fun registerPushToken(token: String, name: String? = null, appVersion: String? = null): String = client.registerPushToken(token, PushPlatform.ANDROID, name, appVersion)

    suspend fun unreadCount(): Int = client.unreadCount()

    /** Opens the Messenger. */
    fun present(context: Context, tab: MessengerTab = MessengerTab.HOME, conversationId: String? = null) {
        context.startActivity(intent(context, if (conversationId == null) tab else MessengerTab.MESSAGES, conversationId, null))
    }

    /** Opens the help centre, on the Help tab. */
    fun openHelpCenter(context: Context) {
        context.startActivity(intent(context, MessengerTab.HELP, null, null))
    }

    /** Opens one article of the help centre. */
    fun showArticle(context: Context, slug: String) {
        context.startActivity(intent(context, MessengerTab.HELP, null, slug))
    }

    private fun intent(context: Context, tab: MessengerTab, conversationId: String?, articleSlug: String?): Intent =
        Intent(context, MessengerActivity::class.java)
            .putExtra(MessengerActivity.EXTRA_TAB, tab.name)
            .putExtra(MessengerActivity.EXTRA_CONVERSATION, conversationId)
            .putExtra(MessengerActivity.EXTRA_ARTICLE, articleSlug)
            .addFlags(if (context is android.app.Activity) 0 else Intent.FLAG_ACTIVITY_NEW_TASK)
}
