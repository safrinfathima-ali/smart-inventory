"""Very small in-memory rate limiter (one server process).

It slows down password guessing and mass sign-ups. It resets if the server
restarts, which is fine for this purpose.
"""
import time
from collections import defaultdict, deque
from threading import Lock


class RateLimiter:
    def __init__(self, max_events: int, window_seconds: int):
        self.max_events = max_events
        self.window = window_seconds
        self._events: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def _prune(self, key: str, now: float) -> deque[float]:
        events = self._events[key]
        while events and now - events[0] > self.window:
            events.popleft()
        if not events:
            self._events.pop(key, None)
            return self._events[key]
        return events

    def is_blocked(self, key: str) -> bool:
        with self._lock:
            return len(self._prune(key, time.monotonic())) >= self.max_events

    def record(self, key: str) -> None:
        with self._lock:
            now = time.monotonic()
            self._prune(key, now).append(now)
            if len(self._events) > 10_000:  # never grow without limit
                for stale in list(self._events)[:5_000]:
                    self._events.pop(stale, None)

    def reset(self, key: str) -> None:
        with self._lock:
            self._events.pop(key, None)


# 8 wrong passwords per 10 minutes per (address + email); 20 sign-ups per hour per address.
login_failures = RateLimiter(max_events=8, window_seconds=600)
signups = RateLimiter(max_events=20, window_seconds=3600)

# Password reset: 5 e-mails per hour per e-mail address, 20 per hour per network address,
# and 10 bad reset-link attempts per 10 minutes per network address.
reset_requests_email = RateLimiter(max_events=5, window_seconds=3600)
reset_requests_ip = RateLimiter(max_events=20, window_seconds=3600)
reset_failures = RateLimiter(max_events=10, window_seconds=600)
