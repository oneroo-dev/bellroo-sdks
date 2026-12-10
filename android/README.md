# Bellroo Messenger for Android

The Bellroo Messenger and help centre inside your Android app. A Kotlin library: `HttpURLConnection`, coroutines and Jetpack Compose. Needs Android 8 (API 26) or later.

Licence: MIT. See [bellroo.com/docs](https://bellroo.com/docs) for the full API documentation.

Needs Android 8 (API 26) or later.

## Install

Include the module `:messenger` from this folder, or publish it to your Maven repository (`./gradlew :messenger:publishReleasePublicationToMavenLocal`).

## Start it, identify your customers, open it

```kotlin
class ShopApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Messenger.start(context = this, workspaceKey = "YOUR_WORKSPACE_KEY", baseUrl = "https://support.example.com")
    }
}

// After the person signs in. identityToken comes from YOUR server (see below).
lifecycleScope.launch { Messenger.identify(identityToken) }

// Open the Messenger, or just the help centre
Messenger.present(context)
Messenger.openHelpCenter(context)
Messenger.showArticle(context, "reset-your-password")
```

`workspaceKey` is the public key of the workspace (the same `X-Support-Key` the website widget uses). It is safe to ship in the app. The library adds the `INTERNET` permission and the `MessengerActivity` to your manifest.

## Identity verification

Your server signs a short lived token for the signed in customer and gives it to the app. The app never holds the identity secret. See `docs/api/mobile.md` for the token and for the server code.

## Push notifications

Replies reach a customer whose app is closed through Firebase Cloud Messaging. Add Firebase Messaging to your app (`google-services.json` from your Firebase project), then:

```kotlin
FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
    lifecycleScope.launch { Messenger.registerPushToken(token) }
}
```

Call it after `identify`, and again in `onNewToken`. `Messenger.logout()` removes the phone first. The Firebase steps on the Bellroo side are listed in `docs/api/mobile.md`.

## Help centre without the screens

The same calls the screens use are on `Messenger.client`: `openHelpCenter()`, `collectionArticles(slug)`, `searchArticles(query)`, `showArticle(slug)` (with `bodyHtml` and `bodyText`) and `articleFeedback(slug, helpful)`. `MessengerConfiguration.locale` picks the language.

## Errors, rate limits

A failure is a `MessengerException` with `status`, `message`, `fieldErrors` (a 422) and `retryAfterSeconds` (a 429). A read that gets a 429, 502, 503 or 504 is sent again up to twice, waiting what `Retry-After` asks. A send is never repeated on its own; each message has a `client_message_id`, so your own retry of the same message makes one message.

## Tests

`./gradlew :messenger:testDebugUnitTest` runs `MessengerClientTest`, which answers every request from a fake transport.
