// SPDX-License-Identifier: MIT

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** The paginator block of a list answer: `page` and `per_page` go in, these come out. */
export interface PageMeta {
  current_page: number;
  per_page: number;
  total: number;
  last_page: number;
  [key: string]: unknown;
}

/** What the API answers: a JSON object, usually `{ data }`, and `meta` on a page of a list. An empty answer (204) is an empty object. */
export interface ApiObject {
  data?: unknown;
  meta?: PageMeta;
  [key: string]: unknown;
}

export type QueryValue = string | number | boolean | undefined | null;

export interface CallOptions {
  /** Query string parameters. `undefined` and `null` are left out. */
  query?: Record<string, QueryValue>;
  /** Cancels the call, including the waits between retries. */
  signal?: AbortSignal;
  /** Extra request headers. */
  headers?: Record<string, string>;
  /**
   * Retry a POST or PATCH too. Off by default, because only GET, PUT and DELETE are safe to send twice. Turn it on for a call that carries its own
   * idempotency, such as a message sent with a `client_message_id`.
   */
  retry?: boolean;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  /** A personal token (`sra_`), an app token (`bra_`) or an API key (`srk_`). Sent as `Authorization: Bearer`. */
  token: string;
  /** The origin of your Bellroo workspace, such as `https://support.example.com`. No trailing slash needed. */
  baseUrl: string;
  /** Defaults to the global `fetch`: Workers, Node 18 and later, and browsers have one. */
  fetch?: FetchLike;
  /** How many times a rate limited or failed call is sent again. Default 2. Zero turns retries off. */
  maxRetries?: number;
  /** A call that takes longer than this is cancelled. Default 30000. */
  timeoutMilliseconds?: number;
  /** Sent as `User-Agent` where the runtime allows it. Browsers ignore it. */
  userAgent?: string;
  /** Replaces the wait between retries. For tests. */
  sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
}
