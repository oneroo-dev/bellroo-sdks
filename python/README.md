# Bellroo for Python

The Bellroo API client for Python 3.9 and later. It uses the standard library only (`urllib`), so there is nothing else to install.

Licence: MIT. See [bellroo.com/docs](https://bellroo.com/docs) for the full API documentation.

## Install

```
pip install bellroo
```

## Sign in

```python
from bellroo import Client

client = Client(token="sra_...", base_url="https://support.example.com")
print(client.get_me())
```

The token goes in `Authorization: Bearer`. Three kinds work, each on its own part of the API:

| Token | Starts with | How it is made | Works on |
| --- | --- | --- | --- |
| Personal token | `sra_` | By a team member, or an admin for them (`POST /v1/agent/agents/{id}/tokens`) | The agent API, with that person's role |
| App token | `bra_` | By the app platform when an app is installed | The agent API, with the permissions the app was given |
| API key | `srk_` | By an admin (`/v1/agent/api-keys`) | The AI agent API (`ai_agent` scope), the MCP endpoint (`mcp` scope) and the read only Analytics API (`analytics` scope, see `docs/api/analytics.md`) |

Keep the token on your server. Never put it in a browser or a phone app: the mobile libraries use the public workspace key instead (see `docs/api/mobile.md`).

## Calls

Each operation of the API is a method. The names come from `docs/api/openapi.json`: `list_conversations`, `get_conversation`, `send_message`, and so on; the others are the method and the path (`get_conversations_by_uuid_messages_search`).

```python
page = client.list_conversations(query={"view": "mine", "per_page": 25})
client.send_message("<conversation uuid>", {"body": "On it.", "client_message_id": "<uuid>"})
answer = client.ai_agent_ask({"user_id": "user-42", "message": "Where is my order?"})   # needs an srk_ key
```

A body is a plain dict. Where the API states its fields, the method has a `TypedDict` for it (for example `SendMessageBody`); the rest take any dict. For a route this version of the library does not know yet: `client.request("GET", "/v1/agent/...")`.

## Pagination

A list takes `page` and `per_page` (at most 50) and answers `{"data": [...], "meta": {"current_page", "per_page", "total", "last_page"}}`. To walk all of it:

```python
for conversation in client.paginate(lambda query: client.list_conversations(query=query), per_page=50):
    print(conversation["id"])
```

## Errors

Every failure is a `BellrooError` with `status`, `body` and `message`:

| Class | Status |
| --- | --- |
| `AuthenticationError` | 401 |
| `ForbiddenError` | 403: the role does not hold the permission the call needs (`x-bellroo-permission` in the API description) |
| `NotFoundError` | 404 |
| `ValidationError` | 422, with `field_errors` |
| `RateLimitError` | 429, with `retry_after_seconds` |
| `NetworkError` | no answer: network failure or timeout |

## Rate limits and retries

The API limits each token per minute and answers `429` with a `Retry-After` header. The client waits that long (at most 30 seconds) and sends the call again, up to `max_retries` times (default 2). With no `Retry-After` it waits half a second, then a second, and so on, with some jitter. The same happens for `502`, `503`, `504` and a network failure.

Only calls that are safe to send twice are retried: `GET`, `PUT` and `DELETE`. A `POST` or `PATCH` is never sent again on its own, because the first one may have been done. A call that carries its own idempotency, such as a message with a `client_message_id`, can opt in with `client.request(..., retry=True)`, or turn it on for the whole client with `client.retry_non_idempotent = True`.

## Tests

```
python3 -m unittest discover -s sdks/python/tests
```

## Keeping it in step

`bellroo/_operations.py` is generated from `docs/api/openapi.json`. In the Bellroo repository, `npm run build:api` regenerates the API description and this file; a test fails when they are stale.
