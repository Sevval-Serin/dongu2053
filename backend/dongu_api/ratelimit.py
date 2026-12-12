"""Basic in-memory rate limiting and cost control for live AI endpoints.

Per client IP sliding window + a global daily budget of AI calls. On serverless hosting each warm instance keeps its
own counters, so this is a best-effort guard (documented); the provider's own project quota remains the hard limit.
"""

from __future__ import annotations

import os
import threading
import time
from collections import defaultdict, deque


class Limiter:
    def __init__(self, per_hour: int, daily: int):
        self.per_hour = per_hour
        self.daily = daily
        self._hits: dict[str, deque] = defaultdict(deque)
        self._day = time.strftime("%Y-%m-%d")
        self._day_count = 0
        self._lock = threading.Lock()

    def check(self, key: str, cost: int = 1) -> tuple[bool, str | None]:
        now = time.time()
        with self._lock:
            today = time.strftime("%Y-%m-%d")
            if today != self._day:
                self._day, self._day_count = today, 0
            if self._day_count + cost > self.daily:
                return False, "Günlük yapay zekâ analiz bütçesine ulaşıldı (maliyet kontrolü). Yarın tekrar deneyin."
            q = self._hits[key]
            while q and now - q[0] > 3600:
                q.popleft()
            if len(q) + cost > self.per_hour:
                return False, f"Saatlik analiz sınırına ulaşıldı ({self.per_hour}/saat). Lütfen daha sonra tekrar deneyin."
            for _ in range(cost):
                q.append(now)
            self._day_count += cost
            return True, None

    def snapshot(self) -> dict:
        return {"perClientPerHour": self.per_hour, "dailyBudget": self.daily, "usedToday": self._day_count, "scope": "sunucu örneği başına (best-effort)"}


ai_limiter = Limiter(int(os.environ.get("AI_RATE_PER_HOUR", "20")), int(os.environ.get("AI_DAILY_LIMIT", "300")))
search_limiter = Limiter(int(os.environ.get("SEARCH_RATE_PER_HOUR", "240")), int(os.environ.get("SEARCH_DAILY_LIMIT", "5000")))
