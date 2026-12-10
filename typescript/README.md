# Bellroo for TypeScript

The Bellroo API client for Cloudflare Workers, Node 18 and later, and browsers. It uses `fetch` and has no dependencies. ESM, with types.

Licence: MIT. See [bellroo.com/docs](https://bellroo.com/docs) for the full API documentation.

## Install

```
npm install @bellroo/sdk
```

## Sign in

```ts
import { BellrooClient } from '@bellroo/sdk';

const client = new BellrooClient({ token: 'sra_...', baseUrl: 'https://support.example.com' });
console.log(await client.getMe());
```

The token goes in `Authorization: Bearer`. Three kinds work, each on its own part of the API:

| Token | Starts with | How it is made | Works on |
| --- | --- | --- | --- |
| Personal token | `sra_` | By a team member, or an admin for them (`POST /v1/agent/agents/{id}/tokens`) | The agent API, with that person's role |
| App token | `bra_` | By the app platform when an app is installed | The agent API, with the permissions the app was given |
| API key | `srk_` | By an admin (`/v1/agent/api-keys`) | The AI agent API (`ai_agent` scope), the MCP endpoint (`mcp` scope) and the read only Analytics API (`analytics` scope, see `docs/api/analytics.md`) |

Keep the token on your server. Never put it in a browser bundle or a phone app: the mobile libraries use the public workspace key instead (see `docs/api/mobile.md`).

## Calls

Each operation of the API is a method with typed path parameters. The names come from `docs/api/openapi.json`: `listConversations`, `getConversation`, `sendMessage`, and so on; the others are the method and the path (`getConversationsByUuidMessagesSearch`).

```ts
const page = await client.listConversations({ query: { view: 'mine', per_page: 25 } });
await client.sendMessage('<conversation uuid>', { body: 'On it.', client_message_id: '<uuid>' });
const answer = await client.aiAgentAsk({ user_id: 'user-42', message: 'Where is my order?' }); // needs an srk_ key
```

Where the API states the fields of a body, the method types it (`SendMessageBody`); the rest take any object. Every method takes `{ query, signal, headers, retry }` last. For a route this version does not know yet: `client.request('GET', '/v1/agent/...')`.

## Pagination

A list takes `page` and `per_page` (at most 50) and answers `{ data: [...], meta: { current_page, per_page, total, last_page } }`. To walk all of it:

```ts
for await (const conversation of client.paginate((query) => client.listConversations({ query }), { perPage: 50 })) {
  console.log(conversation);
}
```

## Errors

Every failure is a `BellrooError` with `status`, `body` and `message`:

| Class | Status |
| --- | --- |
| `AuthenticationError` | 401 |
| `PermissionError` | 403: the role does not hold the permission the call needs (`x-bellroo-permission` in the API description) |
| `NotFoundError` | 404 |
| `ValidationError` | 422, with `fieldErrors` |
| `RateLimitError` | 429, with `retryAfterSeconds` |
| `ConnectionError` | no answer: network failure, timeout or cancel |

## Rate limits and retries

The API limits each token per minute and answers `429` with a `Retry-After` header. The client waits that long (at most 30 seconds) and sends the call again, up to `maxRetries` times (default 2). With no `Retry-After` it waits half a second, then a second, and so on, with some jitter. The same happens for `502`, `503`, `504` and a network failure.

Only calls that are safe to send twice are retried: `GET`, `PUT` and `DELETE`. A `POST` or `PATCH` is never sent again on its own, because the first one may have been done. A call that carries its own idempotency, such as a message with a `client_message_id`, can opt in with `{ retry: true }`.

## Tests

From the Bellroo repository: `npx vitest run --project node sdks/typescript`. They run against a mocked `fetch`.

## Keeping it in step

`src/generated/operations.ts` is generated from `docs/api/openapi.json`. In the Bellroo repository, `npm run build:api` regenerates the API description and this file; a test fails when they are stale.
