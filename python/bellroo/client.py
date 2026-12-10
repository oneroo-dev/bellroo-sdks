# SPDX-License-Identifier: MIT
from __future__ import annotations

import email.utils
import json
import random
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Dict, Iterator, Mapping, Optional, Tuple

from ._operations import Operations
from .errors import NetworkError, error_for

DEFAULT_MAX_RETRIES = 2
DEFAULT_TIMEOUT_SECONDS = 30.0
FIRST_BACKOFF_SECONDS = 0.5
LONGEST_WAIT_SECONDS = 30.0
# Methods that are safe to send twice.
IDEMPOTENT_METHODS = frozenset({"GET", "PUT", "DELETE"})
# Besides 429, these mean the server could not take the call right now.
RETRYABLE_STATUSES = frozenset({429, 502, 503, 504})

# One HTTP exchange: (method, url, headers, body, timeout) in, (status, headers, body) out. Replace it to test or to use another HTTP library.
Transport = Callable[[str, str, Dict[str, str], Optional[bytes], float], Tuple[int, Mapping[str, str], bytes]]


def urllib_transport(method: str, url: str, headers: Dict[str, str], body: Optional[bytes], timeout: float) -> Tuple[int, Mapping[str, str], bytes]:
    request = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - the scheme is the one the caller gave in base_url
            return response.status, dict(response.headers.items()), response.read()
    except urllib.error.HTTPError as failure:
        return failure.code, dict(failure.headers.items()), failure.read()
    except (urllib.error.URLError, TimeoutError, OSError) as failure:
        raise NetworkError(f"The request could not be sent: {failure}") from failure


def retry_after_seconds(header: Optional[str], now: Optional[float] = None) -> Optional[float]:
    """The seconds a `Retry-After` header asks for: a number of seconds or an HTTP date. None when absent or unreadable."""
    if header is None or header.strip() == "":
        return None
    try:
        seconds = float(header)
    except ValueError:
        parsed = email.utils.parsedate_to_datetime(header) if email.utils.parsedate_tz(header) is not None else None
        if parsed is None:
            return None
        return max(0.0, parsed.timestamp() - (time.time() if now is None else now))
    return seconds if seconds >= 0 else None


def _fill(template: str, path_values: Dict[str, str]) -> str:
    result = template
    for name, value in path_values.items():
        result = result.replace("{" + name + "}", urllib.parse.quote(str(value), safe=""))
    return result


class Client(Operations):
    """The Bellroo API client: one method for each operation, standard library only.

    A call that gets a 429, 502, 503 or 504, or fails on the network, is sent again up to `max_retries` times, but only when it is a GET, PUT or DELETE,
    or the call is made with `retry=True`. A 429 or 503 waits what `Retry-After` asks (at most 30 seconds); otherwise the wait doubles from half a second.
    """

    def __init__(
        self,
        token: str,
        base_url: str,
        *,
        max_retries: int = DEFAULT_MAX_RETRIES,
        timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
        user_agent: str = "bellroo-python/0.1.0",
        transport: Transport = urllib_transport,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        if token == "":
            raise ValueError("A token is needed.")
        self._token = token
        self._origin = base_url.rstrip("/")
        self._max_retries = max(0, max_retries)
        self._timeout_seconds = timeout_seconds
        self._user_agent = user_agent
        self._transport = transport
        self._sleep = sleep
        self.retry_non_idempotent = False

    def _send(self, method: str, template: str, path_values: Dict[str, str], body: Any, query: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        return self.request(method, _fill(template, path_values), body=body, query=query)

    def request(self, method: str, path: str, *, body: Any = None, query: Optional[Dict[str, Any]] = None, retry: bool = False) -> Dict[str, Any]:
        """Sends one call by hand, for a route this version of the library does not know yet. `path` starts with `/v1/`."""
        url = self._origin + path
        if query:
            pairs = [(name, str(value).lower() if isinstance(value, bool) else str(value)) for name, value in query.items() if value is not None]
            if pairs:
                url += "?" + urllib.parse.urlencode(pairs)
        headers = {"Accept": "application/json", "Authorization": f"Bearer {self._token}", "User-Agent": self._user_agent}
        payload: Optional[bytes] = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            payload = json.dumps(body).encode("utf-8")
        may_retry = method in IDEMPOTENT_METHODS or retry or self.retry_non_idempotent
        attempt = 0
        while True:
            can_retry = may_retry and attempt < self._max_retries
            try:
                status, response_headers, raw = self._transport(method, url, headers, payload, self._timeout_seconds)
            except NetworkError:
                if not can_retry:
                    raise
                self._sleep(self._backoff(attempt, None))
                attempt += 1
                continue
            headers_by_name = {name.lower(): value for name, value in response_headers.items()}
            parsed = self._parse(raw)
            if 200 <= status < 300:
                return parsed if isinstance(parsed, dict) else {}
            wait = retry_after_seconds(headers_by_name.get("retry-after"))
            if can_retry and status in RETRYABLE_STATUSES:
                self._sleep(self._backoff(attempt, wait))
                attempt += 1
                continue
            raise error_for(status, parsed, wait)

    @staticmethod
    def _parse(raw: bytes) -> Any:
        if not raw:
            return {}
        try:
            return json.loads(raw.decode("utf-8"))
        except ValueError:
            return None

    @staticmethod
    def _backoff(attempt: int, wait_seconds: Optional[float]) -> float:
        if wait_seconds is not None:
            return min(wait_seconds, LONGEST_WAIT_SECONDS)
        base = FIRST_BACKOFF_SECONDS * (2**attempt)
        return min(base / 2 + random.random() * (base / 2), LONGEST_WAIT_SECONDS)

    def paginate(self, fetch_page: Callable[[Dict[str, Any]], Dict[str, Any]], *, per_page: Optional[int] = None, max_pages: Optional[int] = None) -> Iterator[Any]:
        """Walks a list page by page and yields each item of `data`, following `meta.last_page`::

        for conversation in client.paginate(lambda query: client.list_conversations(query=query)):
            ...
        """
        page = 1
        while max_pages is None or page <= max_pages:
            query: Dict[str, Any] = {"page": page}
            if per_page is not None:
                query["per_page"] = per_page
            result = fetch_page(query)
            items = result.get("data")
            items = items if isinstance(items, list) else []
            yield from items
            meta = result.get("meta")
            last_page = meta.get("last_page") if isinstance(meta, dict) else None
            if not items or not isinstance(last_page, int) or page >= last_page:
                return
            page += 1
