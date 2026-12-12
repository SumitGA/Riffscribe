import urllib.error
import urllib.request
from email.message import Message
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session

from api import account as account_module
from api.account import TERMS_VERSION
from api.deps import get_api_settings
from api.main import app
from tabscribe_platform.db import AdminAction, Job, PushToken, User
from tabscribe_platform.storage import ObjectStore, job_key
from testsupport.api import LIMITS, auth

pytestmark = pytest.mark.integration


def make_job(api: TestClient, user: str) -> str:
    body = {"instrument": "guitar", "content_type": "audio/mp4", "size_bytes": 1000}
    return str(api.post("/jobs", json=body, headers=auth(user)).json()["job"]["id"])


def jobs_of(db: Engine, user: str) -> int:
    with Session(db) as session:
        return session.scalar(select(func.count()).where(Job.user_id == user)) or 0


def tokens_of(db: Engine, user: str) -> int:
    with Session(db) as session:
        return session.scalar(select(func.count()).where(PushToken.user_id == user)) or 0


def test_deleting_an_account_removes_everything_and_is_safe_to_repeat(
    api: TestClient, alice: str, db: Engine, object_store: ObjectStore, tmp_path: Path
) -> None:
    job_id = make_job(api, alice)
    other_job = make_job(api, f"{alice}-bob")
    api.put(
        "/me/push-tokens",
        json={"token": "ExponentPushToken[x]", "platform": "android"},
        headers=auth(alice),
    )
    (tmp_path / "f").write_text("score")
    object_store.upload_file(tmp_path / "f", job_key(alice, job_id, "notation", "score.musicxml"))
    with Session(db) as session:  # an admin once changed her plan, and someone else's
        for target in (alice, f"{alice}-bob"):
            session.add(AdminAction(admin_id="admin", action="set_plan", target_user_id=target))
        session.commit()

    assert api.delete("/me", headers=auth(alice)).status_code == 204
    with Session(db) as session:
        targets = session.scalars(select(AdminAction.target_user_id)).all()
        assert alice not in targets and f"{alice}-bob" in targets
        assert session.get(User, alice) is None
    assert jobs_of(db, alice) == 0 and tokens_of(db, alice) == 0
    assert object_store.list_keys(f"users/{alice}/") == []
    assert jobs_of(db, f"{alice}-bob") == 1 and other_job  # nobody else's data
    assert api.delete("/me", headers=auth(alice)).status_code == 204  # again: nothing left


def test_the_clerk_sign_in_is_deleted_too_and_a_failure_can_be_retried(
    api: TestClient, alice: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    app.dependency_overrides[get_api_settings] = lambda: LIMITS.model_copy(
        update={"clerk_secret_key": SecretStr("sk_test_x")}
    )
    calls: list[tuple[str, str]] = []

    def failing(user_id: str, key: str) -> None:
        calls.append((user_id, key))
        raise OSError("clerk unreachable")

    monkeypatch.setattr(account_module, "delete_clerk_user", failing)
    first = api.delete("/me", headers=auth(alice))
    assert first.status_code == 502 and "try again" in first.json()["detail"]

    monkeypatch.setattr(account_module, "delete_clerk_user", lambda u, k: calls.append((u, k)))
    assert api.delete("/me", headers=auth(alice)).status_code == 204
    assert calls == [(alice, "sk_test_x"), (alice, "sk_test_x")]


def test_the_clerk_call_names_itself_and_treats_a_missing_user_as_done(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent: list[urllib.request.Request] = []

    class Response:
        def __enter__(self) -> "Response":
            return self

        def __exit__(self, *args: object) -> None:
            pass

        def read(self) -> bytes:
            return b"{}"

    def urlopen(request: urllib.request.Request, timeout: float) -> Response:
        sent.append(request)
        return Response()

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    account_module.delete_clerk_user("user_1", "sk_test_x")
    request = sent[0]
    assert request.get_method() == "DELETE"
    assert request.full_url == "https://api.clerk.com/v1/users/user_1"
    # Cloudflare in front of Clerk blocks the default "Python-urllib" agent.
    assert request.get_header("User-agent") == account_module.USER_AGENT

    def gone(request: urllib.request.Request, timeout: float) -> Response:
        raise urllib.error.HTTPError(request.full_url, 404, "not found", Message(), None)

    monkeypatch.setattr(urllib.request, "urlopen", gone)
    account_module.delete_clerk_user("user_1", "sk_test_x")  # already deleted: no error


def test_uploading_needs_the_current_terms_accepted(
    api: TestClient, alice: str, db: Engine
) -> None:
    app.dependency_overrides[get_api_settings] = lambda: LIMITS.model_copy(
        update={"require_terms": True}
    )
    body = {"instrument": "guitar", "content_type": "audio/mp4", "size_bytes": 1000}
    me = api.get("/me", headers=auth(alice)).json()
    assert (me["terms_version"], me["terms_accepted"]) == (TERMS_VERSION, False)
    refused = api.post("/jobs", json=body, headers=auth(alice))
    assert refused.status_code == 403 and "terms" in refused.json()["detail"]

    old = api.put("/me/terms", json={"version": "2000-01-01"}, headers=auth(alice))
    assert old.status_code == 409  # an app showing outdated terms
    assert (
        api.put("/me/terms", json={"version": TERMS_VERSION}, headers=auth(alice)).status_code
        == 204
    )

    assert api.get("/me", headers=auth(alice)).json()["terms_accepted"] is True
    assert api.post("/jobs", json=body, headers=auth(alice)).status_code == 201
    with Session(db) as session:
        user = session.get(User, alice)
        assert user is not None and user.terms_version == TERMS_VERSION
        assert user.terms_accepted_at is not None
    # Accepting again (another phone) is fine.
    assert (
        api.put("/me/terms", json={"version": TERMS_VERSION}, headers=auth(alice)).status_code
        == 204
    )


def test_the_usage_data_is_deleted_too_and_a_failure_can_be_retried(
    api: TestClient, alice: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    app.dependency_overrides[get_api_settings] = lambda: LIMITS.model_copy(
        update={"posthog_personal_api_key": SecretStr("phx_test"), "posthog_project_id": "42"}
    )
    calls: list[tuple[str, str, str]] = []

    def failing(user_id: str, *, host: str, project_id: str, key: str) -> None:
        calls.append((user_id, project_id, key))
        raise OSError("posthog unreachable")

    monkeypatch.setattr(account_module, "delete_posthog_person", failing)
    first = api.delete("/me", headers=auth(alice))
    assert first.status_code == 502 and "usage data" in first.json()["detail"]

    def ok(user_id: str, *, host: str, project_id: str, key: str) -> None:
        calls.append((user_id, project_id, key))

    monkeypatch.setattr(account_module, "delete_posthog_person", ok)
    assert api.delete("/me", headers=auth(alice)).status_code == 204
    assert calls == [(alice, "42", "phx_test")] * 2


def test_the_posthog_call_deletes_the_person_and_their_events(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent: list[urllib.request.Request] = []

    class Response:
        def __enter__(self) -> "Response":
            return self

        def __exit__(self, *args: object) -> None:
            pass

        def read(self) -> bytes:
            return b'{"persons_queued_for_deletion": 1, "deletion_errors": []}'

    def urlopen(request: urllib.request.Request, timeout: float) -> Response:
        sent.append(request)
        return Response()

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    account_module.delete_posthog_person(
        "user_1", host="https://eu.posthog.com/", project_id="42", key="phx_test"
    )
    [request] = sent
    assert request.full_url == "https://eu.posthog.com/api/projects/42/persons/bulk_delete/"
    assert request.get_method() == "POST"
    assert request.get_header("Authorization") == "Bearer phx_test"
    assert request.data == b'{"distinct_ids": ["user_1"], "delete_events": true}'
