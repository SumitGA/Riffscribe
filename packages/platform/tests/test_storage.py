import logging
import socket
import threading
import time
import urllib.request
from collections.abc import Callable
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock
from urllib.error import HTTPError

import pytest
from botocore.exceptions import ReadTimeoutError
from prometheus_client import REGISTRY

from tabscribe_platform import storage
from tabscribe_platform.settings import Settings
from tabscribe_platform.storage import ObjectStore, job_key, job_prefix, user_prefix


@pytest.mark.unit
def test_keys_follow_the_job_layout() -> None:
    assert user_prefix("alice") == "users/alice/"
    assert job_prefix("alice", "j1") == "users/alice/jobs/j1/"
    assert job_key("alice", "j1", "tab", "tab.musicxml") == "users/alice/jobs/j1/tab/tab.musicxml"


@pytest.mark.unit
@pytest.mark.parametrize(
    ("user_id", "job_id", "stage", "name"),
    [
        ("", "j1", "tab", "x"),
        ("alice/../bob", "j1", "tab", "x"),
        ("alice", "..", "tab", "x"),
        ("alice", "j1", "tab/../..", "x"),
        ("alice", "j1", "tab", "a/b"),
        ("alice", "j1", "tab", "."),
    ],
)
def test_keys_cannot_escape_the_user_prefix(
    user_id: str, job_id: str, stage: str, name: str
) -> None:
    with pytest.raises(ValueError, match="invalid"):
        job_key(user_id, job_id, stage, name)


def _request(method: str, url: str, headers: dict[str, str], data: bytes | None = None) -> bytes:
    request = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(request, timeout=10) as response:
        body: bytes = response.read()
        return body


@pytest.mark.integration
def test_presigned_upload_and_download(object_store: ObjectStore, s3_user: str) -> None:
    key = job_key(s3_user, "j1", "source", "upload.m4a")
    put = object_store.presign_put(key, "audio/mp4")
    assert put.expires_in_s <= 15 * 60
    _request(put.method, put.url, put.headers, b"fake audio")

    info = object_store.head(key)
    assert info is not None
    assert (info.size, info.content_type) == (10, "audio/mp4")

    get = object_store.presign_get(key, download_name="song.m4a")
    assert _request(get.method, get.url, get.headers) == b"fake audio"


@pytest.mark.integration
def test_presigned_put_rejects_another_content_type(
    object_store: ObjectStore, s3_user: str
) -> None:
    put = object_store.presign_put(job_key(s3_user, "j1", "source", "upload.m4a"), "audio/mp4")
    with pytest.raises(HTTPError) as exc_info:
        _request("PUT", put.url, {"Content-Type": "text/html"}, b"<script>")
    assert exc_info.value.code == 403


@pytest.mark.integration
def test_head_of_missing_object_is_none(object_store: ObjectStore, s3_user: str) -> None:
    assert object_store.head(job_key(s3_user, "j1", "source", "missing")) is None


@pytest.mark.integration
def test_file_round_trip_list_and_delete(
    object_store: ObjectStore, s3_user: str, tmp_path: Path
) -> None:
    source = tmp_path / "in.mid"
    source.write_bytes(b"MThd")
    keys = [job_key(s3_user, job, "transcribe", "notes.mid") for job in ("j1", "j2")]
    for key in keys:
        object_store.upload_file(source, key, "audio/midi")

    assert object_store.list_keys(job_prefix(s3_user, "j1")) == [keys[0]]
    object_store.download_file(keys[0], tmp_path / "out" / "notes.mid")
    assert (tmp_path / "out" / "notes.mid").read_bytes() == b"MThd"

    assert object_store.delete_prefix(user_prefix(s3_user)) == 2
    assert object_store.list_keys(user_prefix(s3_user)) == []


@pytest.mark.integration
def test_delete_prefix_needs_a_trailing_slash(object_store: ObjectStore) -> None:
    with pytest.raises(ValueError, match="end with '/'"):
        object_store.delete_prefix("users/alice")


# Stale connections (TD-51): idle pooled connections are closed, and every request has a deadline.


def _offline_store(
    monkeypatch: pytest.MonkeyPatch, endpoint: str, clock: Callable[[], float] = time.monotonic
) -> ObjectStore:
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test")
    settings = Settings(
        database_url="postgresql://u:p@localhost/db",
        redis_url="redis://localhost:6379/0",
        s3_bucket="bucket",
        s3_endpoint_url=endpoint,
    )
    return ObjectStore(settings, clock=clock)


@pytest.mark.unit
def test_requests_have_deadlines_and_three_attempts(monkeypatch: pytest.MonkeyPatch) -> None:
    config: Any = _offline_store(monkeypatch, "http://127.0.0.1:9")._s3.meta.config
    assert (config.connect_timeout, config.read_timeout) == (
        storage.CONNECT_TIMEOUT_S,
        storage.READ_TIMEOUT_S,
    )
    assert config.retries == {"mode": "standard", "total_max_attempts": 3}


@pytest.mark.unit
def test_connections_idle_too_long_are_closed_before_the_next_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = [0.0]
    store = _offline_store(monkeypatch, "http://127.0.0.1:9", clock=lambda: now[0])
    close = MagicMock()
    monkeypatch.setattr(store._s3, "close", close)

    with store._request():
        pass
    now[0] += storage.MAX_IDLE_S  # exactly the limit: the pool is kept
    with store._request():
        pass
    close.assert_not_called()

    now[0] += storage.MAX_IDLE_S + 1
    with store._request():
        pass
    close.assert_called_once()


@pytest.mark.unit
def test_connections_in_use_are_never_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    now = [0.0]
    store = _offline_store(monkeypatch, "http://127.0.0.1:9", clock=lambda: now[0])
    close = MagicMock()
    monkeypatch.setattr(store._s3, "close", close)

    with store._request():  # a long upload, say
        now[0] += 10 * storage.MAX_IDLE_S
        with store._request():  # another thread's request meanwhile
            pass
    close.assert_not_called()
    with store._request():  # idle time counts from when the last request finished
        pass
    close.assert_not_called()


@pytest.mark.unit
def test_a_server_that_never_answers_costs_seconds_and_is_logged(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """What production saw: connections that get no answer. Each attempt gives up at the read
    timeout (shortened here), is logged and counted, and the call fails after three tries."""
    monkeypatch.setattr(storage, "READ_TIMEOUT_S", 0.2)
    with socket.create_server(("127.0.0.1", 0)) as server:
        accepted: list[socket.socket] = []

        def accept() -> None:
            for _ in range(3):
                try:
                    accepted.append(server.accept()[0])
                except OSError:  # the test closed the server
                    return

        threading.Thread(target=accept, daemon=True).start()
        store = _offline_store(monkeypatch, f"http://127.0.0.1:{server.getsockname()[1]}")
        before = _retries("HeadObject")

        start = time.monotonic()
        with caplog.at_level(logging.WARNING), pytest.raises(ReadTimeoutError):
            store.head("users/alice/jobs/j1/source/upload.m4a")
        elapsed = time.monotonic() - start
        for conn in accepted:
            conn.close()

    assert elapsed < 10  # three 0.2 s attempts plus backoff, not 3 x 60 s
    assert _retries("HeadObject") - before == 3
    failed = [r for r in caplog.records if r.getMessage() == "storage request failed"]
    assert [getattr(r, "attempt", None) for r in failed] == [1, 2, 3]


def _retries(operation: str) -> float:
    value = REGISTRY.get_sample_value(
        "tabscribe_storage_retries_total",
        {"operation": operation, "error": "ReadTimeoutError"},
    )
    return value or 0.0


@pytest.mark.unit
def test_after_an_idle_spell_a_forgotten_connection_is_not_reused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The production incident: the first connection answers once, then goes silent, as when a
    router forgets it while idle. After an idle spell the next request must open a new one
    rather than wait on the silent one (which would cost a full read timeout)."""
    served: list[int] = []

    def serve(conn: socket.socket, number: int) -> None:
        with conn:
            while conn.recv(65536):
                if number == 0 and served.count(0):
                    continue  # the forgotten connection: requests arrive, nothing comes back
                served.append(number)
                conn.sendall(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 3\r\nContent-Type: audio/mp4\r\n"
                    b'ETag: "abc"\r\n\r\n'
                )

    with socket.create_server(("127.0.0.1", 0)) as server:

        def accept() -> None:
            for number in range(5):
                try:
                    conn, _ = server.accept()
                except OSError:  # the test closed the server
                    return
                threading.Thread(target=serve, args=(conn, number), daemon=True).start()

        threading.Thread(target=accept, daemon=True).start()
        now = [0.0]
        store = _offline_store(
            monkeypatch, f"http://127.0.0.1:{server.getsockname()[1]}", clock=lambda: now[0]
        )
        assert store.head("users/alice/a") is not None

        now[0] += storage.MAX_IDLE_S + 1
        start = time.monotonic()
        assert store.head("users/alice/a") is not None
        assert time.monotonic() - start < 1  # a new connection, no timeout
        assert served == [0, 1]
