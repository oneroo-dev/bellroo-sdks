// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { MessengerClient, MessengerError } from '../src/core';
import type { FetchLike, SessionStorage } from '../src/core';
import { Messenger } from '../src/messenger';
import type { PresentOptions } from '../src/messenger';

interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function memoryStorage(initial: Record<string, string> = {}): SessionStorage & { values: Map<string, string> } {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => void values.set(key, value),
    removeItem: async (key) => void values.delete(key),
  };
}

function clientFor(answers: Response[], extra: Partial<ConstructorParameters<typeof MessengerClient>[0]> = {}) {
  const calls: Recorded[] = [];
  const waits: number[] = [];
  const fetcher: FetchLike = async (url, init) => {
    const text = typeof init?.body === 'string' ? init.body : null;
    calls.push({ url, method: String(init?.method), headers: init?.headers as Record<string, string>, body: text === null ? init?.body : JSON.parse(text) });
    const answer = answers.shift();
    if (answer === undefined) throw new Error('no answer left');
    return answer;
  };
  const storage = memoryStorage();
  const client = new MessengerClient({ workspaceKey: 'pk_test', baseUrl: 'https://support.example.test/', fetch: fetcher, storage, sleep: async (milliseconds) => void waits.push(milliseconds), ...extra });
  return { client, calls, waits, storage };
}

describe('the session and the identity', () => {
  it('identifies with the signed token and keeps the session token it is given', async () => {
    const { client, calls, storage } = clientFor([json({ identified: true, session_token: 'session-1', contact: { id: 'contact-1', external_id: 'u_1042' }, first_name: 'Ada' })]);
    const identity = await client.identify('signed.identity.token');
    expect(identity).toEqual({ identified: true, contactId: 'contact-1', firstName: 'Ada' });
    expect(calls[0]?.url).toBe('https://support.example.test/v1/widget/identify');
    expect(calls[0]?.headers['X-Support-Identity']).toBe('signed.identity.token');
    expect(calls[0]?.headers['X-Support-Key']).toBe('pk_test');
    expect(storage.values.get('bellroo.session')).toBe('session-1');
    expect(await client.session()).toBe('session-1');
  });

  it('stays anonymous when the token is refused and keeps nothing', async () => {
    const { client, storage } = clientFor([json({ identified: false, session_token: null })]);
    expect(await client.identify('bad')).toEqual({ identified: false, contactId: null, firstName: null });
    expect(storage.values.size).toBe(0);
  });

  it('sends the session on later calls and the identity again when it starts a conversation', async () => {
    const { client, calls } = clientFor([
      json({ identified: true, session_token: 'session-1', contact: { id: 'contact-1' } }),
      json({ session_token: null, conversation: { id: 'conversation-1' }, message: null }, 201),
    ]);
    await client.identify('signed');
    await client.startConversation({ body: 'Hello' });
    expect(calls[1]?.headers['X-Support-Session']).toBe('session-1');
    expect(calls[1]?.headers['X-Support-Identity']).toBe('signed');
    expect((calls[1]?.body as { body: string; client_message_id: string }).body).toBe('Hello');
    expect((calls[1]?.body as { client_message_id: string }).client_message_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps the session that a first conversation of an anonymous customer returns', async () => {
    const { client, storage } = clientFor([json({ session_token: 'anonymous-session', conversation: { id: 'c1' }, message: null }, 201)]);
    await client.startConversation({ body: 'Hi', name: 'Priya', email: 'priya@example.test' });
    expect(storage.values.get('bellroo.session')).toBe('anonymous-session');
  });

  it('sends the brand when one is named', async () => {
    const { client, calls } = clientFor([json({ conversations: [] })], { brandId: 'brand-1' });
    await client.conversations();
    expect(calls[0]?.headers['X-Support-Brand']).toBe('brand-1');
  });

  it('logs out by removing the push device first and then forgetting the session', async () => {
    const { client, calls, storage } = clientFor([json({ data: { id: 'device-1' } }, 201), json(null, 204)]);
    storage.values.set('bellroo.session', 'session-1');
    await client.registerPushToken({ token: 'fcm-token', platform: 'ios' });
    await client.logout();
    expect(calls[1]).toMatchObject({ method: 'DELETE', url: 'https://support.example.test/v1/widget/push-devices/device-1' });
    expect(storage.values.size).toBe(0);
  });
});

describe('conversations and messages', () => {
  it('lists conversations and sums the unread replies', async () => {
    const { client } = clientFor([json({ conversations: [{ id: 'a', unread: 2 }, { id: 'b', unread: 1 }, { id: 'c', unread: 0 }] }), json({ conversations: [] })]);
    expect(await client.unreadCount()).toBe(3);
    expect(await client.unreadCount()).toBe(0);
  });

  it('reads a page of messages after a cursor', async () => {
    const { client, calls } = clientFor([json({ messages: [{ id: 'm1' }], has_more: true })]);
    const page = await client.messages('c 1', { after: 'm0' });
    expect(page).toEqual({ messages: [{ id: 'm1' }], has_more: true });
    expect(calls[0]?.url).toBe('https://support.example.test/v1/widget/conversations/c%201/messages?after=m0');
  });

  it('sends a message with its own client message id and the attachment fields only', async () => {
    const { client, calls } = clientFor([json({ message: { id: 'm2' } }, 201)]);
    const message = await client.sendMessage('c1', { body: 'Here you go.', attachments: [{ path: 'p/1.jpg', url: 'https://files/p/1.jpg', name: 'back-wheel.jpg', mime: 'image/jpeg', size: 10, kind: 'image' }] });
    expect(message).toEqual({ id: 'm2' });
    expect(calls[0]?.body).toMatchObject({ body: 'Here you go.', attachments: [{ path: 'p/1.jpg', name: 'back-wheel.jpg', mime: 'image/jpeg', size: 10, kind: 'image' }] });
    expect(JSON.stringify(calls[0]?.body)).not.toContain('https://files');
  });

  it('does not send a send again after a 429, but reads again', async () => {
    const first = clientFor([json({ message: 'Too many.' }, 429, { 'Retry-After': '1' })]);
    await expect(first.client.sendMessage('c1', { body: 'hi' })).rejects.toBeInstanceOf(MessengerError);
    expect(first.calls).toHaveLength(1);
    const second = clientFor([json({ message: 'Too many.' }, 429, { 'Retry-After': '2' }), json({ conversations: [] })]);
    expect(await second.client.conversations()).toEqual([]);
    expect(second.waits).toEqual([2000]);
  });

  it('reports a validation failure with its field messages', async () => {
    const { client } = clientFor([json({ message: 'Invalid', errors: { body: ['The body field is required.'] } }, 422)]);
    const failure = (await client.sendMessage('c1', { body: '' }).catch((caught: unknown) => caught)) as MessengerError;
    expect(failure.status).toBe(422);
    expect(failure.fieldErrors).toEqual({ body: ['The body field is required.'] });
  });
});

describe('push token', () => {
  it('registers the token against the session with the app id and keeps the device id', async () => {
    const { client, calls, storage } = clientFor([json({ data: { id: 'device-1' } }, 201)], { appId: 'com.example.shop' });
    storage.values.set('bellroo.session', 'session-1');
    expect(await client.registerPushToken({ token: 'fcm-token', platform: 'android', name: 'Pixel', appVersion: '2.1.0' })).toBe('device-1');
    expect(calls[0]?.body).toEqual({ token: 'fcm-token', platform: 'android', provider: 'fcm', app_id: 'com.example.shop', name: 'Pixel', app_version: '2.1.0' });
    expect(calls[0]?.headers['X-Support-Session']).toBe('session-1');
    expect(storage.values.get('bellroo.device')).toBe('device-1');
  });

  it('removes nothing when no device was registered', async () => {
    const { client, calls } = clientFor([]);
    await client.removePushToken();
    expect(calls).toHaveLength(0);
  });
});

describe('the help centre', () => {
  it('opens the help centre in the locale asked for', async () => {
    const { client, calls } = clientFor([json({ brand: { id: null, name: 'Marrowick' }, locale: 'fr', locales: ['en', 'fr'], collections: [{ slug: 'repairs', title: 'Repairs', articles: 3 }], popular: [] })], { locale: 'fr' });
    const help = await client.openHelpCenter();
    expect(help.collections[0]?.slug).toBe('repairs');
    expect(help.brand.name).toBe('Marrowick');
    expect(calls[0]?.url).toBe('https://support.example.test/v1/widget/help-collections?locale=fr');
  });

  it('lists the articles of a collection, searches, shows an article and sends feedback', async () => {
    const { client, calls } = clientFor([
      json({ collection: { slug: 'repairs', title: 'Repairs' }, articles: [{ slug: 'gears' }] }),
      json({ results: [{ slug: 'gears' }] }),
      json({ article: { slug: 'gears', body_html: '<p>Hi</p>', body_text: 'Hi' } }),
      json(null, 204),
    ]);
    expect((await client.collectionArticles('repairs')).articles).toHaveLength(1);
    expect(await client.searchArticles('gears skip')).toEqual([{ slug: 'gears' }]);
    expect((await client.showArticle('gears')).body_html).toBe('<p>Hi</p>');
    await client.articleFeedback('gears', true);
    expect(calls.map((call) => call.url)).toEqual([
      'https://support.example.test/v1/widget/help-collections/repairs',
      'https://support.example.test/v1/widget/help-search?q=gears+skip',
      'https://support.example.test/v1/widget/help/gears',
      'https://support.example.test/v1/widget/help/gears/react',
    ]);
    expect(calls[3]?.body).toEqual({ helpful: true });
  });
});

describe('messenger facade, session store, and error mapping', () => {
  it('throws before Messenger.start is called and delegates after start', async () => {
    expect(() => Messenger.client()).toThrow('Call Messenger.start() first');

    const calls: Recorded[] = [];
    const fetcher: FetchLike = async (url, init) => {
      const text = typeof init?.body === 'string' ? init.body : null;
      calls.push({ url, method: String(init?.method), headers: init?.headers as Record<string, string>, body: text === null ? init?.body : JSON.parse(text) });
      if (url.endsWith('/identify')) {
        return json({ identified: true, session_token: 'facade-session', contact: { id: 'c-99' }, first_name: 'Sam' });
      }
      if (url.endsWith('/conversations')) {
        return json({ conversations: [{ id: 'conv-1', unread: 4 }] });
      }
      return json(null, 204);
    };

    Messenger.start({ workspaceKey: 'pk_facade', baseUrl: 'https://support.example.test', fetch: fetcher });
    const identity = await Messenger.identify('token-123');
    expect(identity).toEqual({ identified: true, contactId: 'c-99', firstName: 'Sam' });
    expect(await Messenger.unreadCount()).toBe(4);
    expect(await Messenger.client().session()).toBe('facade-session');

    const events: (PresentOptions | null)[] = [];
    const unsubscribe = Messenger.subscribe((request) => events.push(request));
    Messenger.present({ tab: 'messages', conversationId: 'conv-1' });
    Messenger.openHelpCenter();
    Messenger.showArticle('getting-started');
    Messenger.dismiss();
    unsubscribe();
    Messenger.present({ tab: 'home' });

    expect(events).toEqual([
      { tab: 'messages', conversationId: 'conv-1' },
      { tab: 'help' },
      { tab: 'help', articleSlug: 'getting-started' },
      null,
    ]);

    await Messenger.logout();
    expect(await Messenger.client().session()).toBeNull();
  });

  it('uses built-in memory storage when no storage option is given', async () => {
    const fetcher: FetchLike = async () => json({ identified: true, session_token: 'mem-session', contact: { id: 'c-1' } });
    const client = new MessengerClient({ workspaceKey: 'pk_mem', baseUrl: 'https://support.example.test', fetch: fetcher });
    expect(await client.session()).toBeNull();
    await client.identify('signed');
    expect(await client.session()).toBe('mem-session');
    await client.logout();
    expect(await client.session()).toBeNull();
  });

  it('maps 4xx and 5xx errors to MessengerError and retries 5xx reads up to maxRetries', async () => {
    const unauthorized = clientFor([json({ message: 'Unauthenticated.' }, 401)]);
    const authFailure = (await unauthorized.client.conversations().catch((caught: unknown) => caught)) as MessengerError;
    expect(authFailure).toBeInstanceOf(MessengerError);
    expect(authFailure.status).toBe(401);
    expect(authFailure.message).toBe('Unauthenticated.');

    const serverError = clientFor([json({ message: 'Bad Gateway' }, 502), json({ message: 'Bad Gateway' }, 502)], { maxRetries: 1 });
    const gatewayFailure = (await serverError.client.conversations().catch((caught: unknown) => caught)) as MessengerError;
    expect(gatewayFailure).toBeInstanceOf(MessengerError);
    expect(gatewayFailure.status).toBe(502);
    expect(serverError.calls).toHaveLength(2);
  });

  it('sends markRead, rate, and uploadFile requests to the widget endpoints', async () => {
    const { client, calls } = clientFor([
      json(null, 204),
      json(null, 204),
      json({ path: 'uploads/1.png', url: 'https://files.example.test/1.png', name: '1.png', mime: 'image/png', size: 12, kind: 'image' }, 201),
    ]);
    await client.markRead('conv 1');
    await client.rate('conv 1', 5, 'Great help');
    const uploaded = await client.uploadFile(new Blob(['hello'], { type: 'text/plain' }));

    expect(calls[0]?.url).toBe('https://support.example.test/v1/widget/conversations/conv%201/read');
    expect(calls[0]?.method).toBe('POST');
    expect(calls[1]?.url).toBe('https://support.example.test/v1/widget/conversations/conv%201/rate');
    expect(calls[1]?.body).toEqual({ rating: 5, comment: 'Great help' });
    expect(calls[2]?.url).toBe('https://support.example.test/v1/widget/upload');
    expect(calls[2]?.method).toBe('POST');
    expect(uploaded.path).toBe('uploads/1.png');
  });
});
