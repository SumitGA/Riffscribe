"""Product analytics from the server: events only the server knows (ADR-0017, docs/analytics.md).

Events go to PostHog's capture endpoint from a background thread, so a slow or unreachable
PostHog never delays a stage or a webhook; a failed send is logged and dropped. Without
`POSTHOG_API_KEY` (development, staging, tests) nothing is sent. A user who turned off
"Share usage data" (`users.analytics_opt_out`) is never sent.
"""

import json
import logging
import queue
import threading
import urllib.request
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any, Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session

from tabscribe_platform.db import User
from tabscribe_platform.settings import Settings

logger = logging.getLogger(__name__)

# The app's library identifies people by the same id, so app and server events join up.
USER_AGENT = "riffscribe-server/1.0"
SEND_TIMEOUT_S = 5
MAX_PENDING = 1000  # events waiting to be sent; more are dropped (PostHog down for long)


class ServerEvent(StrEnum):
    """Every event the server may send: the server rows of docs/analytics.md."""

    TRANSCRIPTION_COMPLETED = "transcription_completed"
    TRANSCRIPTION_FAILED = "transcription_failed"
    SUBSCRIPTION_STARTED = "subscription_started"
    SUBSCRIPTION_RENEWED = "subscription_renewed"
    SUBSCRIPTION_CANCELLED = "subscription_cancelled"
    SUBSCRIPTION_EXPIRED = "subscription_expired"
    SUBSCRIPTION_REFUNDED = "subscription_refunded"


Property = str | int | float | bool | None


class Analytics(Protocol):
    def capture(
        self, user_id: str, event: ServerEvent, properties: Mapping[str, Property]
    ) -> None: ...


class NoAnalytics:
    """Analytics switched off: nothing is sent."""

    def capture(self, user_id: str, event: ServerEvent, properties: Mapping[str, Property]) -> None:
        pass


def _post(url: str, body: dict[str, Any]) -> None:
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=SEND_TIMEOUT_S) as response:
        response.read()


class PostHogAnalytics:
    """Sends each event to PostHog's capture endpoint, one at a time, from one daemon thread."""

    def __init__(
        self,
        api_key: str,
        host: str,
        *,
        send: Callable[[str, dict[str, Any]], None] = _post,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._api_key = api_key
        self._url = host.rstrip("/") + "/i/v0/e/"
        self._send = send
        self._clock = clock
        self._pending: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=MAX_PENDING)
        self._started = False
        self._start_lock = threading.Lock()

    def capture(self, user_id: str, event: ServerEvent, properties: Mapping[str, Property]) -> None:
        body = {
            "api_key": self._api_key,
            "event": str(event),
            "distinct_id": user_id,
            "timestamp": self._clock().isoformat(),
            "properties": {
                **properties,
                "$lib": "riffscribe-server",
                # The server's own address would place every event in the home lab.
                "$geoip_disable": True,
            },
        }
        try:
            self._pending.put_nowait(body)
        except queue.Full:
            logger.warning("analytics event dropped: too many pending", extra={"event": event})
            return
        self._start()

    def flush(self) -> None:
        """Wait until every captured event has been sent or dropped (tests, shutdown)."""
        self._pending.join()

    def _start(self) -> None:
        with self._start_lock:
            if not self._started:
                threading.Thread(target=self._run, name="analytics", daemon=True).start()
                self._started = True

    def _run(self) -> None:
        while True:
            body = self._pending.get()
            try:
                self._send(self._url, body)
            except Exception as exc:  # analytics must never take anything else down
                logger.warning(
                    "analytics event not sent",
                    extra={"event": body["event"], "error": type(exc).__name__},
                )
            finally:
                self._pending.task_done()


def make_analytics(settings: Settings) -> Analytics:
    if settings.posthog_api_key is None:
        return NoAnalytics()
    return PostHogAnalytics(settings.posthog_api_key, settings.posthog_host)


def track(
    session: Session,
    analytics: Analytics,
    user_id: str,
    event: ServerEvent,
    properties: Mapping[str, Property],
) -> None:
    """Send `event` for this user unless they opted out. Never raises: a failure is logged."""
    if isinstance(analytics, NoAnalytics):
        return
    try:
        opted_out = session.scalar(select(User.analytics_opt_out).where(User.id == user_id))
        if opted_out:
            return
        analytics.capture(user_id, event, properties)
    except Exception:
        logger.exception("analytics event not captured", extra={"event": str(event)})
