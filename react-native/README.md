# Bellroo Messenger for React Native

The Bellroo Messenger and help centre inside your React Native app. A TypeScript core over `fetch`, plus a few plain screens. The only dependencies are the peer dependencies `react` and `react-native`.

Licence: MIT. See [bellroo.com/docs](https://bellroo.com/docs) for the full API documentation.

Status: the core (`src/core`) is type checked and its 15 tests pass against a mocked `fetch`. The screens (`src/ui`, `src/messenger.ts`) are **not compiled or run**: the container they were written in has no React Native. Run `npm run typecheck` in this folder and try them in a sample app before you ship.

## Install

```
npm install @bellroo/react-native
```

## Start it, identify your customers, open it

```tsx
import { Messenger, MessengerHost } from '@bellroo/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Once, when the app opens
Messenger.start({ workspaceKey: 'YOUR_WORKSPACE_KEY', baseUrl: 'https://support.example.com', storage: AsyncStorage, appId: 'com.example.shop' });

// Once, near the root of the app
export default function App() {
  return (
    <>
      <Root />
      <MessengerHost />
    </>
  );
}

// After the person signs in. identityToken comes from YOUR server (see below).
await Messenger.identify(identityToken);

// Open the Messenger, or just the help centre
Messenger.present();
Messenger.openHelpCenter();
Messenger.showArticle('reset-your-password');
```

`workspaceKey` is the public key of the workspace (the same `X-Support-Key` the website widget uses). It is safe to ship in the app. `storage` is optional: without it the session is forgotten when the app restarts.

## Identity verification

Your server signs a short lived token for the signed in customer and gives it to the app. The app never holds the identity secret. See `docs/api/mobile.md` for the token and for the server code.

## Push notifications

Replies reach a customer whose app is closed through Firebase Cloud Messaging (on an iPhone too: Firebase passes them to Apple). Get the token with the Firebase library you use, then:

```ts
await Messenger.registerPushToken({ token: firebaseToken, platform: Platform.OS === 'ios' ? 'ios' : 'android' });
```

Call it after `identify`, and again whenever Firebase gives a new token. `logout()` removes the phone first. The Apple and Firebase steps on the Bellroo side are listed in `docs/api/mobile.md`.

## Your own screens

Everything the screens do is a plain call on `Messenger.client()` (also exported as `MessengerClient` from `@bellroo/react-native/core`, which imports no React): `conversations`, `messages`, `startConversation`, `sendMessage`, `uploadFile`, `markRead`, `unreadCount`, and for the help centre `openHelpCenter`, `collectionArticles`, `searchArticles`, `showArticle` (with `body_html` and `body_text`) and `articleFeedback`. `locale` in the options picks the language, `brandId` the brand.

## Errors, rate limits

A failure is a `MessengerError` with `status`, `message`, `fieldErrors` (a 422) and `retryAfterSeconds` (a 429). A read that gets a 429, 502, 503 or 504 is sent again up to twice, waiting what `Retry-After` asks. A send is never repeated on its own; each message has a `client_message_id`, so your own retry of the same message makes one message.

## Tests

From the Bellroo repository: `npx vitest run --project node sdks/react-native`.
