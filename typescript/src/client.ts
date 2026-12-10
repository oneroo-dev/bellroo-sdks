// SPDX-License-Identifier: MIT
import { ConnectionError, errorFor } from './errors.js';
import { Operations } from './generated/operations.js';
import type { ApiObject, CallOptions, ClientOptions, FetchLike, HttpMethod } from './types.js';

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_TIMEOUT_MILLISECONDS = 30_000;
const FIRST_BACKOFF_MILLISECONDS = 500;
const LONGEST_WAIT_MILLISECONDS = 30_000;
/** Methods that are safe to send twice. */
const IDEMPOTENT_METHODS: ReadonlySet<HttpMethod> = new Set<HttpMethod>(['GET', 'PUT', 'DELETE']);
/** Besides 429, these mean the server could not take the call right now. */
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 502, 503, 504]);

function defaultSleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new ConnectionError('The call was cancelled.'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, milliseconds);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new ConnectionError('The call was cancelled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** The seconds a `Retry-After` header asks for: a number of seconds or an HTTP date. Null when absent or unreadable. */
export function retryAfterSeconds(header: string | null, now: number = Date.now()): number | null {
  if (header === null || header.trim() === '') return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - now) / 1000));
}

function fillTemplate(template: string, pathValues: Record<string, string>): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (_match, name: string) => {
    const value = pathValues[name];
    if (value === undefined) throw new TypeError(`The path needs a value for ${name}.`);
    return encodeURIComponent(value);
  });
}

function queryString(query: CallOptions['query']): string {
  if (query === undefined) return '';
  const parameters = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) if (value !== undefined && value !== null) parameters.append(name, String(value));
  const text = parameters.toString();
  return text === '' ? '' : `?${text}`;
}

/**
 * The Bellroo API client: one method for each operation (see `Operations`), the same on Workers, Node 18 and later, and in a browser. No dependency.
 *
 * A call that gets a 429, 502, 503 or 504, or fails on the network, is sent again up to `maxRetries` times, but only when it is a GET, PUT or DELETE, or
 * the call says `retry: true`. A 429 or 503 waits what `Retry-After` asks (at most 30 seconds); otherwise the wait doubles from half a second.
 */
export class BellrooClient extends Operations {
  private readonly token: string;
  private readonly origin: string;
  private readonly fetcher: FetchLike;
  private readonly maxRetries: number;
  private readonly timeoutMilliseconds: number;
  private readonly userAgent: string | undefined;
  private readonly sleep: (milliseconds: number, signal?: AbortSignal) => Promise<void>;

  constructor(options: ClientOptions) {
    super();
    if (options.token === '') throw new TypeError('A token is needed.');
    this.token = options.token;
    this.origin = options.baseUrl.replace(/\/+$/, '');
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_MAX_RETRIES);
    this.timeoutMilliseconds = options.timeoutMilliseconds ?? DEFAULT_TIMEOUT_MILLISECONDS;
    this.userAgent = options.userAgent;
    this.sleep = options.sleep ?? defaultSleep;
  }

  protected send(method: HttpMethod, template: string, pathValues: Record<string, string>, body: unknown, options: CallOptions | undefined): Promise<ApiObject> {
    return this.request(method, fillTemplate(template, pathValues), body, options);
  }

  /** Sends one call by hand, for a route this version of the library does not know yet. `path` starts with `/v1/`. */
  async request(method: HttpMethod, path: string, body?: unknown, options?: CallOptions): Promise<ApiObject> {
    const url = `${this.origin}${path}${queryString(options?.query)}`;
    const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${this.token}`, ...options?.headers };
    if (this.userAgent !== undefined) headers['User-Agent'] = this.userAgent;
    let payload: string | undefined;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const mayRetry = IDEMPOTENT_METHODS.has(method) || options?.retry === true;
    for (let attempt = 0; ; attempt += 1) {
      const canRetry = mayRetry && attempt < this.maxRetries;
      let response: Response;
      try {
        response = await this.attempt(url, { method, headers, body: payload }, options?.signal);
      } catch (failure) {
        if (!canRetry || (failure instanceof ConnectionError && options?.signal?.aborted === true)) throw failure;
        await this.sleep(this.backoff(attempt, null), options?.signal);
        continue;
      }
      if (response.ok) return response.status === 204 ? {} : await this.parse(response);
      const parsed = await this.parse(response).catch(() => null);
      const waitSeconds = retryAfterSeconds(response.headers.get('Retry-After'));
      if (canRetry && RETRYABLE_STATUSES.has(response.status)) {
        await this.sleep(this.backoff(attempt, waitSeconds), options?.signal);
        continue;
      }
      throw errorFor(response.status, parsed, waitSeconds);
    }
  }

  private backoff(attempt: number, waitSeconds: number | null): number {
    if (waitSeconds !== null) return Math.min(waitSeconds * 1000, LONGEST_WAIT_MILLISECONDS);
    const base = FIRST_BACKOFF_MILLISECONDS * 2 ** attempt;
    return Math.min(base / 2 + Math.random() * (base / 2), LONGEST_WAIT_MILLISECONDS);
  }

  private async attempt(url: string, init: RequestInit, signal: AbortSignal | undefined): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMilliseconds);
    const forward = (): void => controller.abort();
    signal?.addEventListener('abort', forward, { once: true });
    try {
      return await this.fetcher(url, { ...init, signal: controller.signal });
    } catch (failure) {
      throw new ConnectionError(controller.signal.aborted ? (signal?.aborted === true ? 'The call was cancelled.' : 'The call timed out.') : 'The request could not be sent.', { cause: failure });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', forward);
    }
  }

  private async parse(response: Response): Promise<ApiObject> {
    const text = await response.text();
    if (text === '') return {};
    return JSON.parse(text) as ApiObject;
  }

  /**
   * Walks a list page by page and yields each item of `data`, following `meta.last_page`:
   *
   *     for await (const conversation of client.paginate((query) => client.listConversations({ query }))) { ... }
   */
  async *paginate(fetchPage: (query: { page: number; per_page?: number }) => Promise<ApiObject>, options: { perPage?: number; maxPages?: number } = {}): AsyncGenerator<unknown, void, undefined> {
    const limit = options.maxPages ?? Number.POSITIVE_INFINITY;
    for (let page = 1; page <= limit; page += 1) {
      const result = await fetchPage({ page, ...(options.perPage === undefined ? {} : { per_page: options.perPage }) });
      const items = Array.isArray(result.data) ? result.data : [];
      for (const item of items) yield item;
      const lastPage = result.meta?.last_page;
      if (items.length === 0 || typeof lastPage !== 'number' || page >= lastPage) return;
    }
  }
}
