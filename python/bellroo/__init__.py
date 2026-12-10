# SPDX-License-Identifier: MIT
"""The Bellroo API client. Standard library only."""

from .client import Client, retry_after_seconds, urllib_transport
from .errors import (
    AuthenticationError,
    BellrooError,
    ForbiddenError,
    NetworkError,
    NotFoundError,
    RateLimitError,
    ValidationError,
)

__all__ = [
    "AuthenticationError",
    "BellrooError",
    "Client",
    "ForbiddenError",
    "NetworkError",
    "NotFoundError",
    "RateLimitError",
    "ValidationError",
    "retry_after_seconds",
    "urllib_transport",
]

__version__ = "0.1.0"
