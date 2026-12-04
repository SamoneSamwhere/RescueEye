"""
Sign-in attempt limits: stops password guessing.

After LOGIN_MAX_FAILURES wrong passwords for one email address within
LOGIN_WINDOW_S, that address is locked for LOGIN_LOCKOUT_S. A single network
address is also capped (LOGIN_MAX_FAILURES_PER_IP), so one machine cannot try
many accounts. A successful sign-in clears that email's count.

Kept in memory: a restart clears it, which is acceptable for a limit whose
only job is to make guessing slow.
"""
from __future__ import annotations

import os
import threading
import time
from collections import deque

LOGIN_MAX_FAILURES = int(os.getenv("LOGIN_MAX_FAILURES", "5"))
LOGIN_MAX_FAILURES_PER_IP = int(os.getenv("LOGIN_MAX_FAILURES_PER_IP", "30"))
LOGIN_WINDOW_S = float(os.getenv("LOGIN_WINDOW_S", "900"))
LOGIN_LOCKOUT_S = float(os.getenv("LOGIN_LOCKOUT_S", "900"))

_lock = threading.Lock()
_failures: dict[str, deque] = {}       # key -> monotonic times of recent failures
_locked_until: dict[str, float] = {}   # key -> monotonic time the lock ends


def _keys(email: str, ip: str | None) -> list[tuple[str, int]]:
    keys = [(f"email:{email.strip().lower()}", LOGIN_MAX_FAILURES)]
    if ip:
        keys.append((f"ip:{ip}", LOGIN_MAX_FAILURES_PER_IP))
    return keys


def retry_after(email: str, ip: str | None) -> int:
    """Seconds until this email/address may try again; 0 when it may try now."""
    now = time.monotonic()
    with _lock:
        waits = [until - now for key, _ in _keys(email, ip) if (until := _locked_until.get(key, 0)) > now]
    return int(max(waits)) + 1 if waits else 0


def record_failure(email: str, ip: str | None) -> None:
    now = time.monotonic()
    with _lock:
        for key, limit in _keys(email, ip):
            q = _failures.setdefault(key, deque())
            q.append(now)
            while q and now - q[0] > LOGIN_WINDOW_S:
                q.popleft()
            if len(q) >= limit:
                _locked_until[key] = now + LOGIN_LOCKOUT_S
                q.clear()


def record_success(email: str) -> None:
    key = f"email:{email.strip().lower()}"
    with _lock:
        _failures.pop(key, None)
        _locked_until.pop(key, None)


def reset() -> None:
    """Test hook."""
    with _lock:
        _failures.clear()
        _locked_until.clear()
