// SPDX-License-Identifier: MIT
package com.bellroo.messenger

import android.content.Context

/** Keeps the session token and the push device in the app's private preferences, which other apps cannot read and which are not backed up to the cloud by this library. */
class SharedPreferencesSessionStore(context: Context) : SessionStore {
    private val preferences = context.applicationContext.getSharedPreferences("com.bellroo.messenger", Context.MODE_PRIVATE)

    override fun value(key: String): String? = preferences.getString(key, null)

    override fun set(key: String, value: String) {
        preferences.edit().putString(key, value).apply()
    }

    override fun remove(key: String) {
        preferences.edit().remove(key).apply()
    }
}
