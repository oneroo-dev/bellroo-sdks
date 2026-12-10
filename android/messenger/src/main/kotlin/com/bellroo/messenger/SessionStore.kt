// SPDX-License-Identifier: MIT
package com.bellroo.messenger

/** Where the SDK keeps the session token and the registered push device. */
interface SessionStore {
    fun value(key: String): String?
    fun set(key: String, value: String)
    fun remove(key: String)
}

/** Keeps nothing past the life of the process. For tests, and for an app that signs the customer in again at every launch. */
class MemorySessionStore : SessionStore {
    private val values = HashMap<String, String>()

    @Synchronized
    override fun value(key: String): String? = values[key]

    @Synchronized
    override fun set(key: String, value: String) {
        values[key] = value
    }

    @Synchronized
    override fun remove(key: String) {
        values.remove(key)
    }
}
