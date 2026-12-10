// SPDX-License-Identifier: MIT

export type PushPlatform = 'ios' | 'android';

/** Where the SDK keeps the session token and the registered device. React Native's AsyncStorage fits as it is. Without one, nothing survives a restart. */
export interface SessionStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface MessengerOptions {
  /** The public key of the workspace (`X-Support-Key`). Safe to ship in the app. */
  workspaceKey: string;
  /** The origin of your Bellroo workspace, such as `https://support.example.com`. */
  baseUrl: string;
  /** Names a brand when the workspace has several. The Messenger and the help centre then take that brand's look. */
  brandId?: string;
  /** The language the help centre answers in, a tag such as `en` or `pt-BR`. */
  locale?: string;
  /** The app's id, sent when registering a push token. */
  appId?: string;
  storage?: SessionStorage;
  fetch?: FetchLike;
  /** How many times a rate limited read is sent again. Default 2. Only reads are: a send is never repeated on its own. */
  maxRetries?: number;
  /** Replaces the wait between retries. For tests. */
  sleep?: (milliseconds: number) => Promise<void>;
}

export interface Agent {
  name: string;
  avatar: string | null;
  title: string | null;
}

export interface Conversation {
  id: string;
  token: string;
  subject: string | null;
  ai_active: boolean;
  rating: number | null;
  unread: number;
  updated_at: number;
  agent: Agent | null;
  last_message: { body: string | null; sender_kind: string; created_at: number } | null;
}

export interface Attachment {
  path: string;
  url: string;
  name: string | null;
  mime: string | null;
  size: number | null;
  kind: 'image' | 'file' | 'audio';
}

export interface Message {
  id: string;
  seq: number;
  client_message_id: string | null;
  sender_kind: 'contact' | 'agent' | 'ai' | 'system' | string;
  type: string;
  event: string | null;
  body: string | null;
  /** Safe HTML for an agent or AI reply. Null for the customer's own text, which is plain. */
  body_html: string | null;
  attachments: Attachment[];
  created_at: number;
  edited_at: number | null;
  deleted: boolean;
  status: 'sent' | 'read' | null;
  agent: Agent | null;
  quick_replies: unknown[];
  [key: string]: unknown;
}

export interface MessagesPage {
  messages: Message[];
  has_more: boolean;
}

export interface Brand {
  id: string | null;
  name: string;
  accent?: string;
  logo_url?: string | null;
  [key: string]: unknown;
}

export interface ArticleSummary {
  id: string;
  slug: string;
  title: string;
  category: string | null;
  excerpt: string | null;
  url: string | null;
  locale: string;
}

export interface Article extends ArticleSummary {
  /** The source Markdown. */
  body: string;
  /** Sanitised HTML for a web view. */
  body_html: string;
  /** The same article as plain text. */
  body_text: string;
  collection: { slug: string; title: string };
  updated_at: number;
}

export interface Collection {
  slug: string;
  title: string;
  articles: number;
}

export interface HelpCenter {
  brand: Brand;
  locale: string | null;
  locales: string[];
  collections: Collection[];
  popular: ArticleSummary[];
}

export interface PushRegistration {
  /** The Firebase registration token. On an iPhone too: Firebase passes it on to Apple's service. */
  token: string;
  platform: PushPlatform;
  name?: string;
  appVersion?: string;
}

export interface Identity {
  identified: boolean;
  contactId: string | null;
  firstName: string | null;
}
