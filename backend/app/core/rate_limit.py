"""In-memory HMAC-hashed rate limiter for authentication endpoints (no raw IP/PII stored)."""

import asyncio
import hashlib
import hmac
import math
import time
from collections import defaultdict, deque
from collections.abc import Callable, Coroutine
from typing import Annotated

from fastapi import Depends, Request

from app.core.config import Settings, get_settings
from app.core.errors import AppError


class RateLimiter:
    """Sliding-window rate limiter using HMAC-SHA256 hashed keys."""

    def __init__(self, clock: Callable[[], float] | None = None) -> None:
        self._clock = clock or time.monotonic
        self._lock = asyncio.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._login_failures: dict[str, deque[float]] = defaultdict(deque)

    @staticmethod
    def hash_identifier(namespace: str, raw_value: str, secret: bytes) -> str:
        """Compute non-reversible HMAC-SHA256 key so raw IPs/logins are never persisted."""
        payload = f"{namespace}:{raw_value}".encode()
        return hmac.new(secret, payload, hashlib.sha256).hexdigest()

    async def check_and_record(
        self,
        *,
        namespace: str,
        raw_identifier: str,
        secret: bytes,
        limit: int,
        window_seconds: int,
    ) -> None:
        """Enforce sliding-window limit; raise 429 RATE_LIMIT_EXCEEDED with Retry-After."""
        key = self.hash_identifier(namespace, raw_identifier, secret)
        now = self._clock()
        cutoff = now - window_seconds

        async with self._lock:
            bucket = self._buckets[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= limit:
                retry_after = max(1, math.ceil(bucket[0] + window_seconds - now))
                raise AppError(
                    status_code=429,
                    code="RATE_LIMIT_EXCEEDED",
                    detail="Превышен лимит запросов. Повторите попытку позже.",
                    headers={"Retry-After": str(retry_after)},
                    meta={"retry_after_sec": retry_after},
                )

            bucket.append(now)

    async def ensure_login_not_locked(
        self,
        *,
        login: str,
        secret: bytes,
        max_failures: int = 5,
        window_seconds: int = 300,
    ) -> None:
        """Reject login if failed attempts for this hashed login reached threshold."""
        key = self.hash_identifier("login_fail", login, secret)
        now = self._clock()
        cutoff = now - window_seconds

        async with self._lock:
            bucket = self._login_failures[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= max_failures:
                retry_after = max(1, math.ceil(bucket[0] + window_seconds - now))
                raise AppError(
                    status_code=429,
                    code="RATE_LIMIT_EXCEEDED",
                    detail="Слишком много неудачных попыток входа. Повторите попытку позже.",
                    headers={"Retry-After": str(retry_after)},
                    meta={"retry_after_sec": retry_after},
                )

    async def record_login_failure(
        self,
        *,
        login: str,
        secret: bytes,
        window_seconds: int = 300,
    ) -> None:
        """Record a failed login timestamp under HMAC-hashed login key."""
        key = self.hash_identifier("login_fail", login, secret)
        now = self._clock()
        cutoff = now - window_seconds
        async with self._lock:
            bucket = self._login_failures[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            bucket.append(now)

    async def clear_login_failures(self, *, login: str, secret: bytes) -> None:
        """Clear failed login counter after a successful authentication."""
        key = self.hash_identifier("login_fail", login, secret)
        async with self._lock:
            self._login_failures.pop(key, None)

    async def reset(self) -> None:
        """Reset all in-memory buckets (primarily for test isolation)."""
        async with self._lock:
            self._buckets.clear()
            self._login_failures.clear()


rate_limiter = RateLimiter()


def extract_client_key_source(request: Request) -> str:
    """Extract transient client source string solely for immediate HMAC hashing."""
    if request.client and request.client.host:
        return request.client.host
    return "unknown-client"


def make_rate_limit_dependency(
    namespace: str,
    *,
    limit: int = 10,
    window_seconds: int = 60,
) -> Callable[..., Coroutine[object, object, None]]:
    """Create a FastAPI dependency applying per-client rate limiting to an endpoint."""

    async def _rate_limit_dep(
        request: Request, settings: Annotated[Settings, Depends(get_settings)]
    ) -> None:
        if not settings.RATE_LIMIT_ENABLED:
            return
        client_source = extract_client_key_source(request)
        await rate_limiter.check_and_record(
            namespace=namespace,
            raw_identifier=client_source,
            secret=settings.effective_rate_limit_key,
            limit=limit,
            window_seconds=window_seconds,
        )

    return _rate_limit_dep
