"""Server-side product analytics (ADR-0017): what is sent to PostHog, and that a failure to
send never reaches the caller."""

import logging
import threading
from datetime import UTC, datetime
from typing import Any

import pytest

from tabscribe_platform import analytics
from tabscribe_platform.analytics import (
    NoAnalytics,
    PostHogAnalytics,
    ServerEvent,
    make_analytics,
)
from tabscribe_platform.settings import Settings

pytestmark = pytest.mark.unit

WHEN = datetime(2026, 12, 10, 1, 2, 3, tzinfo=UTC)


def _settings(**values: Any) -> Settings:
    return Settings(
        database_url="postgresql://u:p@localhost/db",
        redis_url="redis://localhost:6379/0",
        s3_bucket="bucket",
        **values,
    )


def test_without_a_key_nothing_is_sent() -> None:
    assert isinstance(make_analytics(_settings()), NoAnalytics)
    assert isinstance(make_analytics(_settings(posthog_api_key="  ")), NoAnalytics)
    sender = make_analytics(_settings(posthog_api_key="phc_test"))
    assert isinstance(sender, PostHogAnalytics)


def test_an_event_goes_to_the_capture_endpoint() -> None:
    sent: list[tuple[str, dict[str, Any]]] = []
    posthog = PostHogAnalytics(
        "phc_test",
        "https://eu.i.posthog.com/",
        send=lambda url, body: sent.append((url, body)),
        clock=lambda: WHEN,
    )
    posthog.capture("user_1", ServerEvent.TRANSCRIPTION_COMPLETED, {"total_s": 9.5})
    posthog.flush()

    assert sent == [
        (
            "https://eu.i.posthog.com/i/v0/e/",
            {
                "api_key": "phc_test",
                "event": "transcription_completed",
                "distinct_id": "user_1",
                "timestamp": WHEN.isoformat(),
                "properties": {
                    "total_s": 9.5,
                    "$lib": "riffscribe-server",
                    "$geoip_disable": True,
                },
            },
        )
    ]


def test_a_failed_send_is_logged_and_dropped(caplog: pytest.LogCaptureFixture) -> None:
    def fail(url: str, body: dict[str, Any]) -> None:
        raise TimeoutError

    posthog = PostHogAnalytics("phc_test", "https://eu.i.posthog.com", send=fail)
    with caplog.at_level(logging.WARNING):
        posthog.capture("user_1", ServerEvent.SUBSCRIPTION_STARTED, {})  # doesn't raise
        posthog.flush()
    [record] = [r for r in caplog.records if r.getMessage() == "analytics event not sent"]
    assert getattr(record, "error", None) == "TimeoutError"


def test_capture_never_waits_for_posthog(monkeypatch: pytest.MonkeyPatch) -> None:
    """PostHog hanging: events queue up to a limit, then are dropped, and capture returns."""
    monkeypatch.setattr(analytics, "MAX_PENDING", 2)
    release = threading.Event()
    sent: list[str] = []

    def slow(url: str, body: dict[str, Any]) -> None:
        release.wait(5)
        sent.append(body["event"])

    posthog = PostHogAnalytics("phc_test", "https://eu.i.posthog.com", send=slow)
    for _ in range(10):
        posthog.capture("user_1", ServerEvent.SUBSCRIPTION_RENEWED, {})
    release.set()
    posthog.flush()
    # One in flight when the queue filled, two queued; the rest were dropped.
    assert 2 <= len(sent) <= 3
