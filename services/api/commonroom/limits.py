"""Small, dependency-free abuse controls for the single-process API.

These limits are intentionally conservative defaults for a family/friends app.
For multiple API replicas, put the same limits in a shared gateway/Redis layer.
"""

from collections import defaultdict, deque
from threading import Lock
from time import monotonic

from fastapi import HTTPException, Request


class SlidingWindowLimiter:
    def __init__(self) -> None:
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def allowed(self, key: str, limit: int, window_seconds: int) -> bool:
        now = monotonic()
        cutoff = now - window_seconds
        with self._lock:
            events = self._events[key]
            while events and events[0] <= cutoff:
                events.popleft()
            if len(events) >= limit:
                return False
            events.append(now)
            return True

    def reset(self) -> None:
        with self._lock:
            self._events.clear()


limiter = SlidingWindowLimiter()


def client_key(request: Request) -> str:
    # Do not trust X-Forwarded-For here; Caddy is the trusted proxy and the
    # ASGI client address remains stable for the public edge in this setup.
    return request.client.host if request.client else "unknown"


def require_limit(key: str, limit: int, window_seconds: int, detail: str = "Too many requests") -> None:
    if not limiter.allowed(key, limit, window_seconds):
        raise HTTPException(429, detail, headers={"Retry-After": str(window_seconds)})
