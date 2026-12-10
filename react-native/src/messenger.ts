// SPDX-License-Identifier: MIT
import { MessengerClient } from './core';
import type { Identity, MessengerOptions, PushRegistration } from './core';

export type Tab = 'home' | 'messages' | 'help';

export interface PresentOptions {
  tab?: Tab;
  /** Opens this conversation, in the Messages tab. */
  conversationId?: string;
  /** Opens this help article, in the Help tab. */
  articleSlug?: string;
}

type Listener = (request: PresentOptions | null) => void;

let client: MessengerClient | null = null;
const listeners = new Set<Listener>();

function started(): MessengerClient {
  if (client === null) throw new Error('Call Messenger.start() first, when the app opens.');
  return client;
}

/**
 * The same calls as the iOS and Android libraries: start once when the app opens, identify after sign in, present to open the Messenger.
 * Mount `<MessengerHost />` once near the root of the app: it draws the Messenger when `present` is called.
 */
export const Messenger = {
  start(options: MessengerOptions): void {
    client = new MessengerClient(options);
  },

  /** `identityToken` is signed by your server (see docs/api/mobile.md). */
  identify(identityToken: string): Promise<Identity> {
    return started().identify(identityToken);
  },

  logout(): Promise<void> {
    return started().logout();
  },

  /** Opens the Messenger. Needs `<MessengerHost />` to be mounted. */
  present(options: PresentOptions = {}): void {
    for (const listener of listeners) listener(options);
  },

  /** Opens the help centre, on the Help tab. */
  openHelpCenter(): void {
    this.present({ tab: 'help' });
  },

  /** Opens one article of the help centre. */
  showArticle(articleSlug: string): void {
    this.present({ tab: 'help', articleSlug });
  },

  dismiss(): void {
    for (const listener of listeners) listener(null);
  },

  /** Registers the Firebase token of this phone for replies while the app is closed. Call it after identify, and each time Firebase gives a new token. */
  registerPushToken(registration: PushRegistration): Promise<string> {
    return started().registerPushToken(registration);
  },

  unreadCount(): Promise<number> {
    return started().unreadCount();
  },

  /** For the screens, and for an app that draws its own: the client behind the calls above. */
  client(): MessengerClient {
    return started();
  },

  /** Called by `<MessengerHost />`. Answers a function that stops listening. */
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
