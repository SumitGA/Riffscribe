"""Tells the operator when a job fails for a reason that is ours to fix (TD-55).

A job that fails as `invalid_input` (too long, not audio) is the user's recording, and the user
is told. Anything else (a stage that kept failing, a worker that kept dying) is a problem in our
system: the worker sends a push notification to the operator's own phone, through the Expo push
service the app already uses, to every device the accounts in `WORKER_OPERATOR_USER_IDS` have
registered. The message holds the stage, the first line of its error and the job's ID, never
the user's recording, name or score.
"""

import logging
import time
import uuid
from collections import deque
from collections.abc import Callable, Iterable
from typing import Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from tabscribe_platform.db import PushToken
from worker.notify import MAX_DEVICES, Sender

logger = logging.getLogger(__name__)

# One bad deploy can fail every job: a handful of alerts says that as well as a hundred.
MAX_ALERTS_PER_HOUR = 6
DETAIL_CHARS = 140


class OperatorAlerts(Protocol):
    def job_failed(
        self, *, job_id: uuid.UUID, user_id: str, stage: str, error_code: str, detail: str
    ) -> None: ...


class NoAlerts:
    def job_failed(
        self, *, job_id: uuid.UUID, user_id: str, stage: str, error_code: str, detail: str
    ) -> None:
        pass


def alert_text(stage: str, error_code: str, detail: str, job_id: uuid.UUID) -> tuple[str, str]:
    """The notification's title and body."""
    first_line = next((line.strip() for line in detail.splitlines() if line.strip()), error_code)
    if len(first_line) > DETAIL_CHARS:
        first_line = first_line[: DETAIL_CHARS - 1] + "…"
    return f"Riffscribe: a job failed in {stage}", f"{first_line} (job {str(job_id)[:8]})"


class ExpoOperatorAlerts:
    """Push notifications to the operator's devices; at most `max_per_hour` per worker process.

    Never raises: an alert that can't be sent must not affect the job.
    """

    def __init__(
        self,
        sessions: sessionmaker[Session],
        send: Sender,
        operator_ids: Iterable[str],
        *,
        max_per_hour: int = MAX_ALERTS_PER_HOUR,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._sessions = sessions
        self._send = send
        self._operators = sorted(set(operator_ids))
        self._max_per_hour = max_per_hour
        self._clock = clock
        self._sent: deque[float] = deque()

    def job_failed(
        self, *, job_id: uuid.UUID, user_id: str, stage: str, error_code: str, detail: str
    ) -> None:
        try:
            self._alert(job_id, stage, error_code, detail)
        except Exception:
            logger.exception("could not send the operator alert")

    def _alert(self, job_id: uuid.UUID, stage: str, error_code: str, detail: str) -> None:
        now = self._clock()
        while self._sent and now - self._sent[0] >= 3600:
            self._sent.popleft()
        if len(self._sent) >= self._max_per_hour:
            logger.warning("operator alert skipped: %d sent in the last hour", len(self._sent))
            return
        with self._sessions() as session:
            tokens = session.scalars(
                select(PushToken.token)
                .where(PushToken.user_id.in_(self._operators))
                .limit(MAX_DEVICES)
            ).all()
        if not tokens:
            logger.warning("operator alert not sent: no operator device is registered")
            return
        title, body = alert_text(stage, error_code, detail, job_id)
        # No `jobId` in the data: the job belongs to another user, so the app has nothing to open.
        self._send(
            [
                {
                    "to": token,
                    "title": title,
                    "body": body,
                    "data": {"kind": "operator_alert"},
                    "sound": "default",
                    "channelId": "default",
                }
                for token in tokens
            ]
        )
        self._sent.append(now)
        logger.info("operator alert sent to %d device(s)", len(tokens))
