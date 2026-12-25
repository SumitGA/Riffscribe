import uuid
from collections.abc import Iterator
from datetime import UTC, datetime

import pytest
import redis

from tabscribe_platform.limits import Limiter
from tabscribe_platform.settings import Settings

pytestmark = pytest.mark.integration

DEC = datetime(2026, 12, 31, 23, 59, tzinfo=UTC)
JAN = datetime(2027, 1, 1, 0, 5, tzinfo=UTC)


@pytest.fixture
def limiter(redis_client: "redis.Redis", key_prefix: str) -> Iterator[Limiter]:
    yield Limiter(redis_client, prefix=f"{key_prefix}:limits")
    keys = list(redis_client.scan_iter(f"{key_prefix}:*"))
    if keys:
        redis_client.delete(*keys)


def test_a_failed_job_is_given_back_once(limiter: Limiter) -> None:
    job = uuid.uuid4()
    assert limiter.take_monthly_job("alice", 10, now=DEC)
    assert limiter.take_monthly_job("alice", 10, now=DEC)

    assert limiter.refund_failed_job("alice", job, DEC)
    assert not limiter.refund_failed_job("alice", job, DEC)  # a redelivered message
    assert limiter.monthly_jobs_used("alice", now=DEC) == 1


def test_the_refund_goes_to_the_month_the_job_was_counted_in(limiter: Limiter) -> None:
    assert limiter.take_monthly_job("alice", 10, now=DEC)
    assert limiter.take_monthly_job("alice", 10, now=JAN)

    assert limiter.refund_failed_job("alice", uuid.uuid4(), DEC)  # submitted 31 Dec, failed 1 Jan
    assert limiter.monthly_jobs_used("alice", now=DEC) == 0
    assert limiter.monthly_jobs_used("alice", now=JAN) == 1


def test_the_count_never_goes_below_zero(limiter: Limiter) -> None:
    assert not limiter.refund_failed_job("bob", uuid.uuid4(), DEC)
    assert limiter.monthly_jobs_used("bob", now=DEC) == 0
    assert limiter.take_monthly_job("bob", 1, now=DEC)
    assert not limiter.take_monthly_job("bob", 1, now=DEC)  # still a limit of one


def test_counts_read_with_a_client_that_doesnt_decode(
    limiter: Limiter, settings: Settings, key_prefix: str
) -> None:
    assert limiter.take_monthly_job("carol", 10, now=DEC)
    raw = Limiter(redis.Redis.from_url(str(settings.redis_url)), prefix=f"{key_prefix}:limits")
    assert raw.monthly_jobs_used("carol", now=DEC) == 1
