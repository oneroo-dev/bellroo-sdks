// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AuthenticationError, BellrooClient, BellrooError, ConnectionError, NotFoundError, OPERATION_IDS, PermissionError, RateLimitError, ValidationError, retryAfterSeconds } from '../src/index';
import type { FetchLike } from '../src/index';

interface Recorded {
  url: string;
  init: RequestInit;
}

/** A fetch that answers from a list, one answer for each call, and remembers what it was asked. */
function mockFetch(answers: (Response | Error)[]): { fetcher: FetchLike; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const fetcher: FetchLike = async (url, init) => {
    calls.push({ url, init: init ?? {} });
    const answer = answers.shift();
    if (answer === undefined) throw new Error('no answer left');
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { fetcher, calls };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function clientFor(answers: (Response | Error)[], extra: Partial<ConstructorParameters<typeof BellrooClient>[0]> = {}) {
  const { fetcher, calls } = mockFetch(answers);
  const waits: number[] = [];
  const client = new BellrooClient({ token: 'sra_test', baseUrl: 'https://support.example.test/', fetch: fetcher, sleep: async (milliseconds) => void waits.push(milliseconds), ...extra });
  return { client, calls, waits };
}

describe('a call', () => {
  it('sends the bearer token to the path and gives back the JSON', async () => {
    const { client, calls } = clientFor([json({ data: { id: 'abc', name: 'Ravi' } })]);
    const result = await client.getMe();
    expect(result).toEqual({ data: { id: 'abc', name: 'Ravi' } });
    expect(calls[0]?.url).toBe('https://support.example.test/v1/agent/me');
    expect((calls[0]?.init.headers as Record<string, string>).Authorization).toBe('Bearer sra_test');
    expect(calls[0]?.init.method).toBe('GET');
  });

  it('fills the path, encodes the value and sends the body as JSON', async () => {
    const { client, calls } = clientFor([json({ data: {} }, 201)]);
    await client.sendMessage('a b/c', { body: 'On it.', client_message_id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' });
    expect(calls[0]?.url).toBe('https://support.example.test/v1/agent/conversations/a%20b%2Fc/messages');
    expect(calls[0]?.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ body: 'On it.', client_message_id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' });
    expect((calls[0]?.init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('adds query parameters and leaves out the empty ones', async () => {
    const { client, calls } = clientFor([json({ data: [], meta: { current_page: 1, per_page: 25, total: 0, last_page: 1 } })]);
    await client.listConversations({ query: { view: 'mine', page: 2, status: undefined, priority: null } });
    expect(calls[0]?.url).toBe('https://support.example.test/v1/agent/conversations?view=mine&page=2');
  });

  it('answers an empty object for a 204', async () => {
    const { client } = clientFor([new Response(null, { status: 204 })]);
    expect(await client.deleteAgentsByIdSessions('x')).toEqual({});
  });

  it('has one method for each operation id in openapi.json', () => {
    const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const openapiDocument = JSON.parse(readFileSync(path.join(repositoryRoot, 'docs/api/openapi.json'), 'utf8')) as {
      paths: Record<string, Record<string, { operationId: string; tags?: string[] }>>;
    };
    const expectedOperationIds: string[] = [];
    for (const pathItem of Object.values(openapiDocument.paths)) {
      for (const operation of Object.values(pathItem)) {
        const tags = operation.tags ?? [];
        if (tags.some((tag) => tag.startsWith('widget'))) continue;
        expectedOperationIds.push(operation.operationId);
      }
    }
    const generatedSet = new Set<string>(OPERATION_IDS);
    const missing = expectedOperationIds.filter((operationId) => !generatedSet.has(operationId));
    expect(missing).toEqual([]);
    const { client } = clientFor([]);
    for (const operationId of expectedOperationIds) {
      expect(typeof (client as unknown as Record<string, unknown>)[operationId], operationId).toBe('function');
    }
  });

  it('supports manual calls through request', async () => {
    const { client, calls } = clientFor([json({ data: { custom: true } })]);
    const result = await client.request('GET', '/v1/agent/custom', undefined, { query: { active: true } });
    expect(result).toEqual({ data: { custom: true } });
    expect(calls[0]?.url).toBe('https://support.example.test/v1/agent/custom?active=true');
  });
});

describe('errors', () => {
  it('names the kind of failure and keeps the body', async () => {
    const cases: [number, unknown, new (...parameters: never[]) => Error][] = [
      [401, { message: 'Unauthenticated.' }, AuthenticationError],
      [403, { message: 'This action is unauthorized.' }, PermissionError],
      [404, { message: 'Not Found' }, NotFoundError],
      [422, { message: 'Invalid', errors: { body: ['The body field is required.'] } }, ValidationError],
    ];
    for (const [status, body, kind] of cases) {
      const { client } = clientFor([json(body, status)]);
      const failure = await client.getMe().catch((caught: unknown) => caught);
      expect(failure).toBeInstanceOf(kind);
      expect((failure as { status: number }).status).toBe(status);
    }
    const { client } = clientFor([json({ message: 'Invalid', errors: { body: ['The body field is required.'] } }, 422)]);
    const failure = (await client.sendMessage('x', { body: '' }).catch((caught: unknown) => caught)) as ValidationError;
    expect(failure.fieldErrors).toEqual({ body: ['The body field is required.'] });
    expect(failure.message).toBe('Invalid');
  });

  it('maps 5xx responses to BellrooError with status and body', async () => {
    const { client } = clientFor([json({ message: 'Internal Server Error' }, 500)]);
    const failure = (await client.getMe().catch((caught: unknown) => caught)) as BellrooError;
    expect(failure).toBeInstanceOf(BellrooError);
    expect(failure.status).toBe(500);
    expect(failure.body).toEqual({ message: 'Internal Server Error' });

    const exhausted = clientFor([json({ message: 'Bad Gateway' }, 502), json({ message: 'Bad Gateway' }, 502)], { maxRetries: 1 });
    const retriedFailure = (await exhausted.client.getMe().catch((caught: unknown) => caught)) as BellrooError;
    expect(retriedFailure).toBeInstanceOf(BellrooError);
    expect(retriedFailure.status).toBe(502);
  });

  it('wraps a network failure', async () => {
    const { client } = clientFor([new TypeError('fetch failed')], { maxRetries: 0 });
    await expect(client.getMe()).rejects.toBeInstanceOf(ConnectionError);
  });

  it('cancels a slow call when timeoutMilliseconds elapses', async () => {
    const slowFetch: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    const client = new BellrooClient({
      token: 'sra_test',
      baseUrl: 'https://support.example.test',
      fetch: slowFetch,
      maxRetries: 0,
      timeoutMilliseconds: 10,
    });
    const failure = (await client.getMe().catch((caught: unknown) => caught)) as ConnectionError;
    expect(failure).toBeInstanceOf(ConnectionError);
    expect(failure.message).toBe('The call timed out.');
  });
});

describe('retries', () => {
  it('honours Retry-After on a 429 for a GET and then succeeds', async () => {
    const { client, calls, waits } = clientFor([json({ message: 'Too many.' }, 429, { 'Retry-After': '3' }), json({ data: { ok: true } })]);
    expect(await client.getMe()).toEqual({ data: { ok: true } });
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([3000]);
  });

  it('backs off with a growing wait when there is no Retry-After', async () => {
    const { client, calls, waits } = clientFor([json({}, 503), json({}, 503), json({ data: 1 })], { maxRetries: 2 });
    await client.getMe();
    expect(calls).toHaveLength(3);
    expect(waits[0]).toBeGreaterThanOrEqual(250);
    expect(waits[0]).toBeLessThanOrEqual(500);
    expect(waits[1]).toBeGreaterThanOrEqual(500);
    expect(waits[1]).toBeLessThanOrEqual(1000);
  });

  it('gives a RateLimitError with the wait once the retries run out', async () => {
    const { client, calls } = clientFor([json({ message: 'Too many.' }, 429, { 'Retry-After': '1' }), json({ message: 'Too many.' }, 429, { 'Retry-After': '7' })], { maxRetries: 1 });
    const failure = (await client.getMe().catch((caught: unknown) => caught)) as RateLimitError;
    expect(failure).toBeInstanceOf(RateLimitError);
    expect(failure.retryAfterSeconds).toBe(7);
    expect(calls).toHaveLength(2);
  });

  it('does not retry a POST unless the call says so', async () => {
    const first = clientFor([json({ message: 'Too many.' }, 429, { 'Retry-After': '1' })]);
    await expect(first.client.sendMessage('x', { body: 'hi' })).rejects.toBeInstanceOf(RateLimitError);
    expect(first.calls).toHaveLength(1);
    const second = clientFor([json({ message: 'Too many.' }, 429, { 'Retry-After': '1' }), json({ data: {} }, 201)]);
    await second.client.sendMessage('x', { body: 'hi', client_message_id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' }, { retry: true });
    expect(second.calls).toHaveLength(2);
  });

  it('retries a DELETE and a network failure of a GET, and never a 404', async () => {
    const deleted = clientFor([json({}, 503), new Response(null, { status: 204 })]);
    await deleted.client.deleteTokensById('x');
    expect(deleted.calls).toHaveLength(2);
    const dropped = clientFor([new TypeError('fetch failed'), json({ data: 1 })]);
    await dropped.client.getMe();
    expect(dropped.calls).toHaveLength(2);
    const missing = clientFor([json({ message: 'Not Found' }, 404), json({ data: 1 })]);
    await expect(missing.client.getMe()).rejects.toBeInstanceOf(NotFoundError);
    expect(missing.calls).toHaveLength(1);
  });

  it('reads Retry-After as seconds or as a date', () => {
    expect(retryAfterSeconds('5')).toBe(5);
    expect(retryAfterSeconds('Wed, 21 Oct 2026 07:28:10 GMT', Date.parse('Wed, 21 Oct 2026 07:28:00 GMT'))).toBe(10);
    expect(retryAfterSeconds('soon')).toBeNull();
    expect(retryAfterSeconds(null)).toBeNull();
  });
});

describe('paginate', () => {
  it('walks every page and stops at the last', async () => {
    const meta = (page: number) => ({ current_page: page, per_page: 2, total: 3, last_page: 2 });
    const { client, calls } = clientFor([json({ data: [1, 2], meta: meta(1) }), json({ data: [3], meta: meta(2) })]);
    const seen: unknown[] = [];
    for await (const item of client.paginate((query) => client.listContacts({ query }), { perPage: 2 })) seen.push(item);
    expect(seen).toEqual([1, 2, 3]);
    expect(calls.map((call) => call.url)).toEqual(['https://support.example.test/v1/agent/contacts?page=1&per_page=2', 'https://support.example.test/v1/agent/contacts?page=2&per_page=2']);
  });
});
