# Bellroo Messenger for iOS

The Bellroo Messenger and help centre inside your iOS app. A Swift package: `URLSession`, async/await and SwiftUI, no other dependency.

Licence: MIT. See [bellroo.com/docs](https://bellroo.com/docs) for the full API documentation.

Needs iOS 16 or later.

## Install

In Xcode: File, Add Package Dependencies, and give the address of the repository folder `sdks/ios`.

## Start it, identify your customers, open it

```swift
import BellrooMessenger

@main
struct ShopApp: App {
    init() {
        Messenger.start(workspaceKey: "YOUR_WORKSPACE_KEY", baseURL: URL(string: "https://support.example.com")!)
    }
    var body: some Scene {
        WindowGroup { RootView().bellrooMessenger() }
    }
}

// After the person signs in. identityToken comes from YOUR server (see below).
try await Messenger.identify(identityToken: tokenFromYourServer)

// Open the Messenger, or just the help centre
Messenger.present()
Messenger.openHelpCenter()
Messenger.showArticle(slug: "reset-your-password")
```

`workspaceKey` is the public key of the workspace (the same `X-Support-Key` the website widget uses). It is safe to ship in the app. UIKit apps can host `MessengerView()` in a `UIHostingController`.

## Identity verification

Your server signs a short lived token for the signed in customer and gives it to the app. The app never holds the identity secret. See `docs/api/mobile.md` for the token and for the server code.

## Push notifications

Replies reach a customer whose app is closed through Firebase Cloud Messaging, which passes them on to Apple. Add Firebase Messaging to your app, then:

```swift
let device = try await Messenger.registerPushToken(firebaseToken)
```

Call it after `identify`, and again whenever Firebase gives a new token. `Messenger.logout()` removes the phone first. The Apple and Firebase steps on the Bellroo side are listed in `docs/api/mobile.md`.

## Help centre without the screens

The same calls the screens use are on `Messenger.client`: `openHelpCenter()`, `collectionArticles(slug:)`, `searchArticles(query:)`, `showArticle(slug:)` (with `bodyHtml` and `bodyText`) and `articleFeedback(slug:helpful:)`. `MessengerConfiguration.locale` picks the language.

## Errors, rate limits

A failure is a `MessengerError` with `status`, `message`, `fieldErrors` (a 422) and `retryAfterSeconds` (a 429). A read that gets a 429, 502, 503 or 504 is sent again up to twice, waiting what `Retry-After` asks. A send is never repeated on its own; each message has a `client_message_id`, so your own retry of the same message makes one message.

## Tests

`swift test` runs `MessengerClientTests`, which answer every request from a stub.
