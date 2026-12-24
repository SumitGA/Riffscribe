import uuid
from typing import Any

import pytest
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from tabscribe_platform.db import PushToken, User, make_session_factory
from worker.alerts import ExpoOperatorAlerts, alert_text

pytestmark = pytest.mark.integration

JOB = uuid.UUID("d851491a-9471-4263-ac45-ff55614fc7d9")


class FakeExpo:
    def __init__(self, fail: bool = False) -> None:
        self.sent: list[dict[str, Any]] = []
        self._fail = fail

    def __call__(self, messages: list[dict[str, Any]]) -> dict[str, Any]:
        if self._fail:
            raise ConnectionError("exp.host unreachable")
        self.sent.extend(messages)
        return {"data": [{"status": "ok", "id": "ticket"} for _ in messages]}


class Clock:
    now = 0.0

    def __call__(self) -> float:
        return self.now


def register(db: Engine, user_id: str, *tokens: str) -> None:
    with Session(db) as session:
        session.add(User(id=user_id))
        session.flush()
        session.add_all(PushToken(token=t, user_id=user_id, platform="ios") for t in tokens)
        session.commit()


def fail(alerts: ExpoOperatorAlerts, detail: str = "RuntimeError: model exploded") -> None:
    alerts.job_failed(
        job_id=JOB, user_id="alice", stage="transcribe", error_code="stage_failed", detail=detail
    )


def test_the_operators_devices_get_the_stage_error_and_job(db: Engine) -> None:
    register(db, "user_op", "ExponentPushToken[op-phone]")
    register(db, "alice", "ExponentPushToken[alice-phone]")  # the job's owner: not alerted
    expo = FakeExpo()
    fail(ExpoOperatorAlerts(make_session_factory(db), expo, ["user_op"]))

    assert [m["to"] for m in expo.sent] == ["ExponentPushToken[op-phone]"]
    message = expo.sent[0]
    assert message["title"] == "Riffscribe: a job failed in transcribe"
    assert message["body"] == "RuntimeError: model exploded (job d851491a)"
    assert message["data"] == {"kind": "operator_alert"}  # no jobId: nothing for the app to open


def test_at_most_a_few_alerts_an_hour(db: Engine) -> None:
    register(db, "user_op", "ExponentPushToken[op-phone]")
    expo, clock = FakeExpo(), Clock()
    alerts = ExpoOperatorAlerts(
        make_session_factory(db), expo, ["user_op"], max_per_hour=2, clock=clock
    )
    for _ in range(5):
        fail(alerts)
    assert len(expo.sent) == 2
    clock.now = 3600
    fail(alerts)
    assert len(expo.sent) == 3


def test_an_unreachable_push_service_or_no_device_never_raises(db: Engine) -> None:
    fail(ExpoOperatorAlerts(make_session_factory(db), FakeExpo(fail=True), ["user_op"]))
    register(db, "user_op", "ExponentPushToken[op-phone]")
    fail(ExpoOperatorAlerts(make_session_factory(db), FakeExpo(fail=True), ["user_op"]))


def test_the_text_keeps_the_first_line_and_stays_short() -> None:
    detail = "\n  stage 'tab' failed: " + "x" * 300 + "\nTraceback (most recent call last): ..."
    title, body = alert_text("tab", "stage_failed", detail, JOB)
    assert title == "Riffscribe: a job failed in tab"
    assert body.startswith("stage 'tab' failed: xxx")
    assert body.endswith("… (job d851491a)")
    assert len(body) < 160
    assert alert_text("tab", "stage_failed", "", JOB)[1] == "stage_failed (job d851491a)"
