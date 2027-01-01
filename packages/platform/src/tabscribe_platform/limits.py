"""Per-user quotas and rate limits, kept in Redis so every API instance and worker sees the
same counts. The API counts a job when it is submitted; the worker gives it back if the job
fails (ADR-0016: only transcriptions you get count)."""

import uuid
from datetime import UTC, datetime

import redis

_MONTH_TTL_S = 40 * 24 * 3600  # a monthly counter outlives its month, then expires

# Gives a failed job's count back once: the marker makes a second call (a redelivered
# message) do nothing, and the count never goes below zero.
_REFUND_ONCE = """
if redis.call('SET', KEYS[2], '1', 'NX', 'EX', ARGV[1]) then
  if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then
    redis.call('DECR', KEYS[1])
    return 1
  end
end
return 0
"""


class Limiter:
    def __init__(self, client: "redis.Redis", *, prefix: str = "tabscribe:limits") -> None:
        self._redis = client
        self._prefix = prefix

    def _month_key(self, user_id: str, now: datetime | None) -> str:
        month = (now or datetime.now(UTC)).strftime("%Y-%m")
        return f"{self._prefix}:jobs:{user_id}:{month}"

    def take_monthly_job(self, user_id: str, limit: int, *, now: datetime | None = None) -> bool:
        """Count one job against this month's quota; False (and nothing counted) if it's used up."""
        key = self._month_key(user_id, now)
        with self._redis.pipeline() as pipe:
            pipe.incr(key)
            pipe.expire(key, _MONTH_TTL_S)
            used, _ = pipe.execute()
        if int(used) > limit:
            self._redis.decr(key)
            return False
        return True

    def count_monthly_job(self, user_id: str, *, now: datetime | None = None) -> None:
        """Count one job without a limit (unlimited plan): usage stays visible, and counts if the
        plan goes back to free this month."""
        key = self._month_key(user_id, now)
        with self._redis.pipeline() as pipe:
            pipe.incr(key)
            pipe.expire(key, _MONTH_TTL_S)
            pipe.execute()

    def refund_monthly_job(self, user_id: str, *, now: datetime | None = None) -> None:
        self._redis.decr(self._month_key(user_id, now))

    def refund_failed_job(self, user_id: str, job_id: uuid.UUID, submitted_at: datetime) -> bool:
        """Give back a failed job's count, in the month it was counted in; True if it was given
        back now, False if it already had been (or there was nothing to give back)."""
        keys = [self._month_key(user_id, submitted_at), f"{self._prefix}:refunded:{job_id}"]
        return bool(self._redis.eval(_REFUND_ONCE, 2, *keys, _MONTH_TTL_S))

    def monthly_jobs_used(self, user_id: str, *, now: datetime | None = None) -> int:
        value = self._redis.get(self._month_key(user_id, now))
        # int() takes str and bytes alike, so it works whether the client decodes or not.
        return max(0, int(value)) if value is not None else 0

    def hit(self, user_id: str, action: str, limit: int, window_s: int) -> bool:
        """Fixed-window rate limit: False once `limit` hits happened in the current window."""
        window = int(datetime.now(UTC).timestamp()) // window_s
        key = f"{self._prefix}:rate:{action}:{user_id}:{window}"
        with self._redis.pipeline() as pipe:
            pipe.incr(key)
            pipe.expire(key, window_s)
            count, _ = pipe.execute()
        return int(count) <= limit
