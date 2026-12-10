# SPDX-License-Identifier: MIT
from __future__ import annotations

from typing import Any, Dict, List, Optional


class BellrooError(Exception):
    """Any answer that is not a success. `status` is the HTTP status and `body` what the API sent, when it was JSON."""

    def __init__(self, message: str, status: int, body: Any = None, retry_after_seconds: Optional[float] = None) -> None:
        super().__init__(message)
        self.message = message
        self.status = status
        self.body = body
        self.retry_after_seconds = retry_after_seconds


class AuthenticationError(BellrooError):
    """401: no token, a wrong one, a revoked one, or a suspended account."""


class ForbiddenError(BellrooError):
    """403: the role of the token does not hold the permission the call needs (`x-bellroo-permission` in the API description)."""


class NotFoundError(BellrooError):
    """404."""


class ValidationError(BellrooError):
    """422: `field_errors` is the `errors` object, a list of messages for each field."""

    def __init__(self, message: str, status: int, body: Any = None, retry_after_seconds: Optional[float] = None) -> None:
        super().__init__(message, status, body, retry_after_seconds)
        errors = body.get("errors") if isinstance(body, dict) else None
        self.field_errors: Dict[str, List[str]] = errors if isinstance(errors, dict) else {}


class RateLimitError(BellrooError):
    """429 after the built in retries ran out. `retry_after_seconds` is what the last answer asked for."""


class NetworkError(Exception):
    """The request never got an answer: the network failed or the call timed out."""


def error_for(status: int, body: Any, retry_after_seconds: Optional[float]) -> BellrooError:
    message = body.get("message") if isinstance(body, dict) and isinstance(body.get("message"), str) else f"The API answered HTTP {status}."
    kinds = {401: AuthenticationError, 403: ForbiddenError, 404: NotFoundError, 422: ValidationError, 429: RateLimitError}
    return kinds.get(status, BellrooError)(message, status, body, retry_after_seconds)
