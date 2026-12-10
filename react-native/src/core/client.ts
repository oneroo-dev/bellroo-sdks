// SPDX-License-Identifier: MIT
import type { Article, ArticleSummary, Attachment, Collection, Conversation, FetchLike, HelpCenter, Identity, Message, MessagesPage, MessengerOptions, PushRegistration, SessionStorage } from './types';

const SESSION_KEY = 'bellroo.session';
const DEVICE_KEY = 'bellroo.device';
const DEFAULT_MAX_RETRIES = 2;
const LONGEST_WAIT_MILLISECONDS = 30_000;
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 502, 503, 504]);

export class MessengerError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfterSeconds: number | null;
  /** The field messages of a 422, keyed by field. */
  readonly fieldErrors: Record<string, string[]>;

  constructor(status: number, body: unknown, retryAfterSeconds: number | null) {
    const message = (body as { message?: unknown } | null)?.message;
    super(typeof message === 'string' ? message : `The API answered HTTP ${status}.`);
    this.name = 'MessengerError';
    this.status = status;
    this.body = body;
    this.retryAfterSeconds = retryAfterSeconds;
    const errors = (body as { errors?: unknown } | null)?.errors;
    this.fieldErrors = typeof errors === 'object' && errors !== null ? (errors as Record<string, string[]>) : {};
  }
}

class MemoryStorage implements SessionStorage {
  private readonly values = new Map<string, string>();
  async getItem(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }
  async setItem(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async removeItem(key: string): Promise<void> {
    this.values.delete(key);
  }
}

function seconds(header: string | null): number | null {
  if (header === null || header.trim() === '') return null;
  const value = Number(header);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function uuid(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoApi?.randomUUID !== undefined) return cryptoApi.randomUUID();
  // An older runtime: a random version 4 shape, good enough to tell this app's own messages apart.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const digit = Math.floor(Math.random() * 16);
    return (character === 'x' ? digit : (digit & 0x3) | 0x8).toString(16);
  });
}

/**
 * The Messenger core of the mobile SDKs: the customer facing widget API (`/v1/widget`) as plain calls. The Swift and Kotlin libraries have the same methods.
 * It holds the session, the identity and the push device; the screens in `../ui` only draw what these calls return.
 */
export class MessengerClient {
  private readonly options: MessengerOptions;
  private readonly storage: SessionStorage;
  private readonly fetcher: FetchLike;
  private readonly maxRetries: number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private identityToken: string | null = null;

  constructor(options: MessengerOptions) {
    if (options.workspaceKey === '') throw new TypeError('A workspace key is needed.');
    this.options = { ...options, baseUrl: options.baseUrl.replace(/\/+$/, '') };
    this.storage = options.storage ?? new MemoryStorage();
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_MAX_RETRIES);
    this.sleep = options.sleep ?? ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
  }

  /** The session token the API issued to this customer, or null before there is one (a customer who never wrote and was never identified has none). */
  async session(): Promise<string | null> {
    return this.storage.getItem(SESSION_KEY);
  }

  /**
   * Tells Bellroo who the signed in customer is. `identityToken` is signed by YOUR server with the workspace's identity secret (HS256, claims `user_id`,
   * `email`, `name` and an `exp` at most 24 hours ahead): never made in the app. A token that is wrong or expired leaves the customer anonymous, and the
   * answer says `identified: false`.
   */
  async identify(identityToken: string): Promise<Identity> {
    this.identityToken = identityToken;
    const body = await this.call('POST', 'identify', { headers: { 'X-Support-Identity': identityToken }, body: {} });
    const result = body as { identified?: boolean; session_token?: string | null; contact?: { id?: string } | null; first_name?: string };
    if (typeof result.session_token === 'string') await this.storage.setItem(SESSION_KEY, result.session_token);
    return { identified: result.identified === true, contactId: result.contact?.id ?? null, firstName: result.first_name ?? null };
  }

  /** Forgets the session, the identity and the device: for when the customer signs out of the app. Removes the push device first so no reply is pushed to a signed out phone. */
  async logout(): Promise<void> {
    await this.removePushToken().catch(() => undefined);
    this.identityToken = null;
    await this.storage.removeItem(SESSION_KEY);
  }

  async conversations(): Promise<Conversation[]> {
    const body = (await this.call('GET', 'conversations', {})) as { conversations?: Conversation[] };
    return body.conversations ?? [];
  }

  /** The replies the customer has not read, over all conversations: the badge on the app icon. */
  async unreadCount(): Promise<number> {
    return (await this.conversations()).reduce((total, conversation) => total + conversation.unread, 0);
  }

  async messages(conversationId: string, page: { after?: string; before?: string } = {}): Promise<MessagesPage> {
    const body = (await this.call('GET', `conversations/${encodeURIComponent(conversationId)}/messages`, { query: page })) as Partial<MessagesPage>;
    return { messages: body.messages ?? [], has_more: body.has_more === true };
  }

  /** Opens a conversation with the first message. The session token comes back with it and is kept. */
  async startConversation(input: { body: string; name?: string; email?: string; pageUrl?: string; attachments?: Attachment[] }): Promise<{ conversation: Conversation; message: Message | null }> {
    const headers: Record<string, string> = this.identityToken === null ? {} : { 'X-Support-Identity': this.identityToken };
    const body = (await this.call('POST', 'conversations', {
      headers,
      body: { body: input.body, client_message_id: uuid(), name: input.name, email: input.email, page_url: input.pageUrl, attachments: input.attachments?.map(({ path, name, mime, size, kind }) => ({ path, name, mime, size, kind })) },
    })) as { session_token?: string | null; conversation: Conversation; message: Message | null };
    if (typeof body.session_token === 'string') await this.storage.setItem(SESSION_KEY, body.session_token);
    return { conversation: body.conversation, message: body.message };
  }

  /** Sends a message. It carries its own `client_message_id`, so sending the same one twice makes one message. */
  async sendMessage(conversationId: string, input: { body: string; clientMessageId?: string; replyTo?: string; attachments?: Attachment[] }): Promise<Message> {
    const body = (await this.call('POST', `conversations/${encodeURIComponent(conversationId)}/messages`, {
      body: {
        body: input.body,
        client_message_id: input.clientMessageId ?? uuid(),
        reply_to: input.replyTo,
        attachments: input.attachments?.map(({ path, name, mime, size, kind }) => ({ path, name, mime, size, kind })),
      },
    })) as { message: Message };
    return body.message;
  }

  /** Uploads a file and gives the attachment to pass to `sendMessage`. In React Native, `file` is `{ uri, name, type }`; anywhere else a Blob. */
  async uploadFile(file: Blob | { uri: string; name: string; type: string }): Promise<Attachment> {
    const form = new FormData();
    form.append('file', file as Blob);
    return (await this.call('POST', 'upload', { form })) as Attachment;
  }

  async markRead(conversationId: string): Promise<void> {
    await this.call('POST', `conversations/${encodeURIComponent(conversationId)}/read`, { body: {} });
  }

  async rate(conversationId: string, rating: number, comment?: string): Promise<void> {
    await this.call('POST', `conversations/${encodeURIComponent(conversationId)}/rate`, { body: { rating, comment } });
  }

  /**
   * Registers this phone for push notifications: the Firebase token of the install (also on an iPhone), against the customer of the session. Asks again with the
   * same token and nothing changes, so call it each time the app starts and whenever Firebase gives a new token. Needs a session: identify first, or after the first message.
   */
  async registerPushToken(registration: PushRegistration): Promise<string> {
    const body = (await this.call('POST', 'push-devices', {
      body: { token: registration.token, platform: registration.platform, provider: 'fcm', app_id: this.options.appId, name: registration.name, app_version: registration.appVersion },
    })) as { data: { id: string } };
    await this.storage.setItem(DEVICE_KEY, body.data.id);
    return body.data.id;
  }

  /** Removes this phone from push notifications. Does nothing when none was registered. */
  async removePushToken(): Promise<void> {
    const id = await this.storage.getItem(DEVICE_KEY);
    if (id === null) return;
    await this.call('DELETE', `push-devices/${encodeURIComponent(id)}`, {});
    await this.storage.removeItem(DEVICE_KEY);
  }

  /** Opens the help centre: the brand, the collections with their article counts, and the popular articles. */
  async openHelpCenter(): Promise<HelpCenter> {
    return (await this.call('GET', 'help-collections', { query: { locale: this.options.locale } })) as HelpCenter;
  }

  /** The articles of one collection. */
  async collectionArticles(slug: string): Promise<{ collection: Pick<Collection, 'slug' | 'title'>; articles: ArticleSummary[] }> {
    return (await this.call('GET', `help-collections/${encodeURIComponent(slug)}`, { query: { locale: this.options.locale } })) as { collection: Pick<Collection, 'slug' | 'title'>; articles: ArticleSummary[] };
  }

  async searchArticles(query: string): Promise<ArticleSummary[]> {
    const body = (await this.call('GET', 'help-search', { query: { q: query, locale: this.options.locale } })) as { results?: ArticleSummary[] };
    return body.results ?? [];
  }

  /** One article, with its body as HTML and as plain text. */
  async showArticle(slug: string): Promise<Article> {
    return ((await this.call('GET', `help/${encodeURIComponent(slug)}`, {})) as { article: Article }).article;
  }

  /** "Was this article helpful?" */
  async articleFeedback(slug: string, helpful: boolean): Promise<void> {
    await this.call('POST', `help/${encodeURIComponent(slug)}/react`, { body: { helpful } });
  }

  private async call(method: 'GET' | 'POST' | 'DELETE', path: string, options: { query?: Record<string, string | undefined>; headers?: Record<string, string>; body?: unknown; form?: FormData }): Promise<unknown> {
    const headers: Record<string, string> = { Accept: 'application/json', 'X-Support-Key': this.options.workspaceKey, ...options.headers };
    if (this.options.brandId !== undefined) headers['X-Support-Brand'] = this.options.brandId;
    const session = await this.storage.getItem(SESSION_KEY);
    if (session !== null) headers['X-Support-Session'] = session;
    const parameters = new URLSearchParams();
    for (const [name, value] of Object.entries(options.query ?? {})) if (value !== undefined && value !== '') parameters.append(name, value);
    const url = `${this.options.baseUrl}/v1/widget/${path}${parameters.toString() === '' ? '' : `?${parameters.toString()}`}`;
    let payload: BodyInit | undefined;
    if (options.form !== undefined) payload = options.form;
    else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(options.body);
    }
    // Only a read is sent again on its own: a send may have gone through before the answer was lost.
    const mayRetry = method === 'GET';
    for (let attempt = 0; ; attempt += 1) {
      const response = await this.fetcher(url, { method, headers, body: payload });
      if (response.ok) {
        const text = await response.text();
        return text === '' ? {} : (JSON.parse(text) as unknown);
      }
      const text = await response.text().catch(() => '');
      let parsed: unknown = null;
      try {
        parsed = text === '' ? null : (JSON.parse(text) as unknown);
      } catch {
        parsed = null;
      }
      const wait = seconds(response.headers.get('Retry-After'));
      if (mayRetry && attempt < this.maxRetries && RETRYABLE_STATUSES.has(response.status)) {
        await this.sleep(wait !== null ? Math.min(wait * 1000, LONGEST_WAIT_MILLISECONDS) : Math.min(500 * 2 ** attempt, LONGEST_WAIT_MILLISECONDS));
        continue;
      }
      throw new MessengerError(response.status, parsed, wait);
    }
  }
}
