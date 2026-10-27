"""Persistent, transaction-safe abuse and usage controls."""

from collections import defaultdict
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from hashlib import sha256
from threading import RLock
from time import time

from fastapi import HTTPException, Request
from sqlalchemy import text
from sqlalchemy.orm import Session

from .models import RateLimitBucket, AIUsageBucket

_local_locks: dict[str, RLock] = defaultdict(RLock)


@contextmanager
def quota_lock(db: Session, key: str):
    """Serialize one quota key across workers; PostgreSQL is authoritative in prod."""
    if db.bind and db.bind.dialect.name == "postgresql":
        # Two signed 32-bit values avoid relying on database hash functions.
        digest = sha256(key.encode()).digest()
        first = int.from_bytes(digest[:4], "big", signed=True)
        second = int.from_bytes(digest[4:8], "big", signed=True)
        db.execute(text("SELECT pg_advisory_xact_lock(:first, :second)"), {"first": first, "second": second})
        yield
    else:
        # SQLite serializes all writers at the database-file level. One local
        # mutex avoids unrelated quota keys racing into "database is locked"
        # errors in development and browser tests.
        lock_key = "__sqlite_write__" if db.bind and db.bind.dialect.name == "sqlite" else key
        with _local_locks[lock_key]:
            yield


def client_key(request: Request) -> str:
    # Uvicorn accepts proxy headers only on the private Docker network; Caddy
    # replaces forwarding metadata before the request reaches this process.
    return request.client.host if request.client else "unknown"


def require_limit(db: Session, key: str, limit: int, window_seconds: int, detail: str = "Too many requests") -> None:
    now_epoch = int(time())
    window_start = now_epoch - (now_epoch % window_seconds)
    expires = datetime.fromtimestamp(window_start + window_seconds * 2, timezone.utc)
    lock_key = f"rate:{key}:{window_start}"
    with quota_lock(db, lock_key):
        bucket = db.query(RateLimitBucket).filter_by(bucket_key=key, window_start=window_start).first()
        if not bucket:
            bucket = RateLimitBucket(bucket_key=key, window_start=window_start, count=0, expires_at=expires)
            db.add(bucket)
        if bucket.count >= limit:
            raise HTTPException(429, detail, headers={"Retry-After": str(window_seconds)})
        bucket.count += 1
        # Rate-limit sessions are deliberately isolated from application
        # transactions. Commit while the lock is still held so SQLite writers
        # and PostgreSQL advisory-lock peers cannot observe a stale counter.
        db.commit()


def consume_ai_budget(db: Session, user_id: str, group_id: str, requests: int, reserved_tokens: int, *, user_request_limit: int, room_request_limit: int, room_token_limit: int) -> None:
    day = datetime.now(timezone.utc).date().isoformat()
    scopes = [
        (f"user:{user_id}", user_request_limit, None),
        (f"room:{group_id}", room_request_limit, room_token_limit),
    ]
    # Sort locks to avoid deadlocks when two users invoke the same room at once.
    with quota_lock(db, f"ai:{day}:{scopes[0][0]}"):
        with quota_lock(db, f"ai:{day}:{scopes[1][0]}"):
            for scope, request_limit, token_limit in scopes:
                bucket = db.query(AIUsageBucket).filter_by(scope_key=scope, day=day).first()
                if not bucket:
                    bucket = AIUsageBucket(scope_key=scope, day=day, requests=0, reserved_tokens=0)
                    db.add(bucket)
                if bucket.requests + requests > request_limit:
                    raise HTTPException(429, "Daily AI request budget reached", headers={"Retry-After": "3600"})
                if token_limit is not None and bucket.reserved_tokens + reserved_tokens > token_limit:
                    raise HTTPException(429, "Daily room AI token budget reached", headers={"Retry-After": "3600"})
                bucket.requests += requests
                bucket.reserved_tokens += reserved_tokens
            # Release PostgreSQL transaction advisory locks before an async
            # provider call can yield back to the single-worker event loop.
            db.commit()


def cleanup_expired_limits(db: Session) -> int:
    cutoff = datetime.now(timezone.utc) - timedelta(days=2)
    return db.query(RateLimitBucket).filter(RateLimitBucket.expires_at < cutoff).delete(synchronize_session=False)


class _TestLimiter:
    """Compatibility hook used by the existing isolated test fixture."""
    def reset(self) -> None:
        _local_locks.clear()


limiter = _TestLimiter()
