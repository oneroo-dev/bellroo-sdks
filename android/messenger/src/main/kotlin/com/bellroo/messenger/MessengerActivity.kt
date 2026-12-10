// SPDX-License-Identifier: MIT
package com.bellroo.messenger

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.bellroo.messenger.ui.MessengerScreen

/** Draws the Messenger over the app. Open it with `Messenger.present(context)`. */
class MessengerActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val tab = runCatching { MessengerTab.valueOf(intent.getStringExtra(EXTRA_TAB) ?: "HOME") }.getOrDefault(MessengerTab.HOME)
        setContent {
            MessengerScreen(
                client = Messenger.client,
                initialTab = tab,
                initialConversationId = intent.getStringExtra(EXTRA_CONVERSATION),
                initialArticleSlug = intent.getStringExtra(EXTRA_ARTICLE),
                onClose = { finish() },
            )
        }
    }

    companion object {
        const val EXTRA_TAB = "com.bellroo.messenger.TAB"
        const val EXTRA_CONVERSATION = "com.bellroo.messenger.CONVERSATION"
        const val EXTRA_ARTICLE = "com.bellroo.messenger.ARTICLE"
    }
}
