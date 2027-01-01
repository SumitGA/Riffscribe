"""The worker against real Postgres, Redis and S3, running the real pipeline on short clips."""

import json
import logging
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
import redis
from opentelemetry import trace
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from prometheus_client import REGISTRY
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

import pipeline.runner
import worker.handler
from pipeline.runner import RunResult
from tabscribe_platform.analytics import ServerEvent
from tabscribe_platform.db import (
    Job,
    JobStatus,
    ScoreVersion,
    StageRun,
    StageStatus,
    User,
    VersionStatus,
    make_session_factory,
)
from tabscribe_platform.jobqueue import (
    MAX_ATTEMPTS,
    RENDER,
    QueueName,
    RedisJobQueue,
    StageMessage,
)
from tabscribe_platform.limits import Limiter
from tabscribe_platform.observability import JsonFormatter, inject_trace
from tabscribe_platform.storage import ObjectStore, job_key, job_prefix
from testsupport.analytics import RecordingAnalytics
from worker.handler import INTERNAL_ERROR_MESSAGE, StageWorker, user_message
from worker.settings import WorkerSettings

pytestmark = pytest.mark.integration

FIXTURES = Path(__file__).parents[3] / "packages/pipeline/tests/fixtures"
GUITAR_CLIP = FIXTURES / "guitarset/05_BN1-129-Eb_solo.flac"  # 20 s
PIANO_CLIP = FIXTURES / "piano_synth/melody_chords_100bpm.flac"


class FakeClock:
    now = 1_000_000.0

    def __call__(self) -> float:
        return self.now


class RecordingNotifier:
    def __init__(self) -> None:
        self.sent: list[tuple[str, uuid.UUID, JobStatus]] = []

    def job_finished(self, user_id: str, job_id: uuid.UUID, status: JobStatus) -> None:
        self.sent.append((user_id, job_id, status))


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def queue(
    redis_client: "redis.Redis", key_prefix: str, clock: FakeClock, job_queue: RedisJobQueue
) -> RedisJobQueue:
    """Same keys as `job_queue` (cleaned up afterwards), with a fake clock for retry delays."""
    return RedisJobQueue(redis_client, visibility_timeout_s=60, prefix=key_prefix, clock=clock)


class RecordingAlerts:
    def __init__(self) -> None:
        self.sent: list[tuple[str, str]] = []  # (stage, error_code)

    def job_failed(
        self, *, job_id: uuid.UUID, user_id: str, stage: str, error_code: str, detail: str
    ) -> None:
        self.sent.append((stage, error_code))


@pytest.fixture
def notifier() -> RecordingNotifier:
    return RecordingNotifier()


@pytest.fixture
def alerts() -> RecordingAlerts:
    return RecordingAlerts()


@pytest.fixture
def limiter(redis_client: "redis.Redis", key_prefix: str, queue: RedisJobQueue) -> Limiter:
    """Under the queue's prefix, so its keys are cleaned up with the queue's."""
    return Limiter(redis_client, prefix=f"{key_prefix}:limits")


@pytest.fixture
def stage_worker(
    db: Engine,
    object_store: ObjectStore,
    queue: RedisJobQueue,
    notifier: RecordingNotifier,
    alerts: RecordingAlerts,
    limiter: Limiter,
) -> StageWorker:
    return StageWorker(
        make_session_factory(db),
        object_store,
        queue,
        notifier,
        heartbeat_s=20,
        alerts=alerts,
        limiter=limiter,
    )


SubmitJob = Callable[..., uuid.UUID]


@pytest.fixture
def submit_job(
    db: Engine, object_store: ObjectStore, queue: RedisJobQueue, s3_user: str, tmp_path: Path
) -> SubmitJob:
    """What the API does: a queued job with its upload in storage and `normalize` enqueued."""

    def submit(
        clip: Path | bytes = GUITAR_CLIP,
        instrument: str = "guitar",
        *,
        user_id: str = s3_user,
        config: dict[str, Any] | None = None,
        max_duration_s: int | None = None,
        **job: Any,
    ) -> uuid.UUID:
        job_id = uuid.uuid4()
        key = job_key(user_id, str(job_id), "source", "upload.flac")
        if isinstance(clip, bytes):
            path = tmp_path / f"{job_id}.flac"
            path.write_bytes(clip)
            clip = path
        object_store.upload_file(clip, key, "audio/flac")
        with Session(db) as session:
            if session.get(User, user_id) is None:
                session.add(User(id=user_id))
                session.flush()
            session.add(
                Job(
                    id=job_id,
                    user_id=user_id,
                    status=job.pop("status", JobStatus.QUEUED),
                    config={"instrument": instrument, **(config or {})},
                    source_key=key,
                    source_content_type="audio/flac",
                    source_size_bytes=clip.stat().st_size,
                    max_duration_s=max_duration_s,
                    submitted_at=job.pop("submitted_at", datetime.now(UTC)),
                )
            )
            session.commit()
        message = StageMessage(job_id=job_id, user_id=user_id, stage="normalize", **job)
        queue.enqueue(QueueName.CPU, message)
        return job_id

    return submit


def drain(stage_worker: StageWorker, queue: RedisJobQueue, limit: int = 20) -> int:
    """Handle messages from both queues until none are left; returns how many were handled."""
    handled = 0
    while handled < limit:
        delivery = queue.receive([QueueName.CPU, QueueName.ML], "w", wait_s=0.01)
        if delivery is None:
            return handled
        stage_worker.handle(delivery)
        handled += 1
    raise AssertionError("queue never drained")


def load(db: Engine, job_id: uuid.UUID) -> tuple[Job, dict[str, StageRun]]:
    with Session(db) as session:
        job = session.get_one(Job, job_id)
        runs = session.scalars(select(StageRun).where(StageRun.job_id == job_id)).all()
        session.expunge_all()
    return job, {run.stage: run for run in runs}


def test_guitar_job_runs_every_stage(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    db: Engine,
    object_store: ObjectStore,
    notifier: RecordingNotifier,
    s3_user: str,
) -> None:
    job_id = submit_job()
    assert drain(stage_worker, queue) == 6  # one message per stage

    job, runs = load(db, job_id)
    assert job.status is JobStatus.SUCCEEDED
    assert job.pipeline_version and job.audio_sha256 and job.finished_at
    assert job.error_code is None
    assert {stage: run.status for stage, run in runs.items()} == dict.fromkeys(
        ["normalize", "separate", "transcribe", "quantize", "notation", "tab"],
        StageStatus.SUCCEEDED,
    )
    assert all(run.attempts == 1 and run.duration_s is not None for run in runs.values())

    with Session(db) as session:
        score = session.scalars(select(ScoreVersion).where(ScoreVersion.job_id == job_id)).one()
    assert score.version == 0
    for key in (score.musicxml_key, score.tab_musicxml_key, score.midi_key, score.sync_key):
        assert key is not None and object_store.head(key) is not None
    keys = object_store.list_keys(job_prefix(s3_user, str(job_id)))
    # ADR-0009: the audio is gone once the job is over (the upload and the normalized copy);
    # the scores and the stages' other files stay.
    assert not [k for k in keys if "/source/" in k or k.endswith("/normalize/audio.flac")]
    assert any(k.endswith("/quantize/quantized.json") for k in keys)
    assert notifier.sent == [(s3_user, job_id, JobStatus.SUCCEEDED)]


def test_storage_transfers_run_in_parallel(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    db: Engine,
    object_store: ObjectStore,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Each transfer is a round trip to R2; one after another they took most of a job."""
    lock = threading.Lock()
    running = 0
    most = 0
    uploaded: list[str] = []

    def slow(move: Callable[..., None]) -> Callable[..., None]:
        def wrapper(*args: Any, **kwargs: Any) -> None:
            nonlocal running, most
            with lock:
                running += 1
                most = max(most, running)
            time.sleep(0.05)
            try:
                move(*args, **kwargs)
            finally:
                with lock:
                    running -= 1

        return wrapper

    upload = object_store.upload_file

    def record_upload(path: Path, key: str, content_type: str | None = None) -> None:
        upload(path, key, content_type)
        with lock:
            uploaded.append(key)

    monkeypatch.setattr(object_store, "download_file", slow(object_store.download_file))
    monkeypatch.setattr(object_store, "upload_file", slow(record_upload))
    job_id = submit_job()
    assert drain(stage_worker, queue) == 6

    job, _ = load(db, job_id)
    assert job.status is JobStatus.SUCCEEDED
    assert most > 1
    # A manifest in storage means its stage's files are all there: it's uploaded last.
    for i, key in enumerate(uploaded):
        if key.endswith("/manifest.json"):
            stage_dir = key.rsplit("/", 1)[0] + "/"
            assert not [k for k in uploaded[i + 1 :] if k.startswith(stage_dir)]


def test_piano_job_skips_tab(
    stage_worker: StageWorker, queue: RedisJobQueue, submit_job: SubmitJob, db: Engine
) -> None:
    job_id = submit_job(PIANO_CLIP, instrument="piano")
    drain(stage_worker, queue)
    job, runs = load(db, job_id)
    assert job.status is JobStatus.SUCCEEDED
    assert runs["tab"].status is StageStatus.SKIPPED
    with Session(db) as session:
        score = session.scalars(select(ScoreVersion).where(ScoreVersion.job_id == job_id)).one()
    assert score.tab_musicxml_key is None


def test_a_failed_job_deletes_its_audio_too(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    object_store: ObjectStore,
    s3_user: str,
) -> None:
    job_id = submit_job(b"not audio")
    drain(stage_worker, queue)

    assert object_store.list_keys(job_prefix(s3_user, str(job_id)) + "source/") == []


def test_bad_input_fails_the_job_without_retrying(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    db: Engine,
    notifier: RecordingNotifier,
    alerts: RecordingAlerts,
) -> None:
    job_id = submit_job(b"this is not audio")
    assert drain(stage_worker, queue) == 1

    job, runs = load(db, job_id)
    assert job.status is JobStatus.FAILED
    assert job.error_code == "invalid_input"
    # Only the reason: ffmpeg's output (with server paths) stays in stage_runs and the logs.
    assert job.error_message == (
        "This file couldn't be read as audio. Try an M4A, MP3, WAV, FLAC, OGG or AAC file."
    )
    last_error = runs["normalize"].last_error or ""
    assert last_error.startswith("stage 'normalize' failed: could not decode audio: ")
    assert runs["normalize"].status is StageStatus.FAILED
    assert len(queue.dead_letters()) == 1
    assert notifier.sent[-1][2] is JobStatus.FAILED
    assert alerts.sent == []  # the user's audio: no operator alert (TD-55)


def test_the_plans_clip_limit_applies(
    stage_worker: StageWorker, queue: RedisJobQueue, submit_job: SubmitJob, db: Engine
) -> None:
    # The API stores the user's plan's limit on the job (ADR-0016); the clip is longer than 1 s.
    job_id = submit_job(max_duration_s=1)
    assert drain(stage_worker, queue) == 1
    job, _ = load(db, job_id)
    assert job.status is JobStatus.FAILED
    assert job.error_code == "invalid_input"
    # In the user's words; the app looks for "longer than" to offer a shorter clip or Pro.
    assert job.error_message == (
        "This recording is longer than 1 second, the longest your plan takes. "
        "Trim it or choose a shorter one."
    )


def test_the_users_words_for_each_reason() -> None:
    assert (user_message("too_long", 300) or "").startswith(
        "This recording is longer than 5 minutes,"
    )
    assert (user_message("too_long", 900) or "").startswith(
        "This recording is longer than 15 minutes,"
    )
    assert (user_message("too_long", 90) or "").startswith(
        "This recording is longer than 90 seconds,"
    )
    for reason in ("not_audio", "no_audio", "too_short", "silent"):
        text = user_message(reason, 300)
        assert text and " s " not in text and "decode" not in text  # no jargon
    assert user_message(None, 300) is None  # falls back to the pipeline's own words


def test_a_failed_job_doesnt_count_against_the_month(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    limiter: Limiter,
    s3_user: str,
) -> None:
    submitted = datetime.now(UTC)
    assert limiter.take_monthly_job(s3_user, 10, now=submitted)  # what the API does on submit
    submit_job(b"this is not audio", submitted_at=submitted)
    assert drain(stage_worker, queue) == 1
    assert limiter.monthly_jobs_used(s3_user, now=submitted) == 0


def test_a_job_that_fails_every_attempt_is_given_back_once(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    limiter: Limiter,
    s3_user: str,
    clock: FakeClock,
    flaky_pipeline: list[int],
) -> None:
    submitted = datetime.now(UTC)
    for _ in range(2):
        assert limiter.take_monthly_job(s3_user, 10, now=submitted)
    flaky_pipeline[0] = MAX_ATTEMPTS
    submit_job()
    for _ in range(MAX_ATTEMPTS):
        drain(stage_worker, queue)
        clock.now += 1000
    assert limiter.monthly_jobs_used(s3_user, now=submitted) == 1  # retries don't refund


@pytest.fixture
def flaky_pipeline(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[int]]:
    """Makes the next N pipeline runs raise, N being the list's one value (default 1)."""
    failures = [1]
    real = pipeline.runner.run_pipeline

    def run(*args: Any, **kwargs: Any) -> RunResult:
        if failures[0] > 0:
            failures[0] -= 1
            raise ConnectionError("storage hiccup")
        return real(*args, **kwargs)

    monkeypatch.setattr(worker.handler, "run_pipeline", run)
    yield failures


def test_transient_failure_is_retried(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    db: Engine,
    clock: FakeClock,
    flaky_pipeline: list[int],
) -> None:
    job_id = submit_job()
    assert drain(stage_worker, queue) == 1
    job, runs = load(db, job_id)
    assert job.status is JobStatus.RUNNING
    assert runs["normalize"].status is StageStatus.QUEUED
    assert runs["normalize"].last_error == "ConnectionError: storage hiccup"

    clock.now += 10  # the retry delay
    drain(stage_worker, queue)
    job, runs = load(db, job_id)
    assert job.status is JobStatus.SUCCEEDED
    assert runs["normalize"].attempts == 2
    assert runs["normalize"].last_error is None


def test_failing_every_attempt_fails_the_job(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    db: Engine,
    clock: FakeClock,
    flaky_pipeline: list[int],
    alerts: RecordingAlerts,
) -> None:
    flaky_pipeline[0] = MAX_ATTEMPTS
    job_id = submit_job()
    for _ in range(MAX_ATTEMPTS):
        drain(stage_worker, queue)
        clock.now += 1000
    job, runs = load(db, job_id)
    assert job.status is JobStatus.FAILED
    assert (job.error_code, job.error_message) == ("stage_failed", INTERNAL_ERROR_MESSAGE)
    assert runs["normalize"].attempts == MAX_ATTEMPTS
    assert len(queue.dead_letters()) == 1
    assert alerts.sent == [("normalize", "stage_failed")]  # once, when the job gives up


def test_worker_that_kept_dying_fails_the_job(
    stage_worker: StageWorker, queue: RedisJobQueue, submit_job: SubmitJob, db: Engine
) -> None:
    job_id = submit_job(attempt=MAX_ATTEMPTS + 1)
    drain(stage_worker, queue)
    job, _ = load(db, job_id)
    assert (job.status, job.error_code) == (JobStatus.FAILED, "stage_failed")


def test_message_for_a_finished_job_is_dropped(
    stage_worker: StageWorker, queue: RedisJobQueue, submit_job: SubmitJob, db: Engine
) -> None:
    job_id = submit_job(status=JobStatus.FAILED)
    assert drain(stage_worker, queue) == 1
    job, runs = load(db, job_id)
    assert job.status is JobStatus.FAILED
    assert runs == {}
    assert queue.dead_letters() == []


def test_identical_upload_reuses_the_results(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    db: Engine,
    object_store: ObjectStore,
    notifier: RecordingNotifier,
) -> None:
    first = submit_job()
    drain(stage_worker, queue)
    second = submit_job()
    assert drain(stage_worker, queue) == 1  # normalize only; the rest is copied

    job, runs = load(db, second)
    assert job.status is JobStatus.SUCCEEDED
    assert job.pipeline_version == load(db, first)[0].pipeline_version
    assert runs["normalize"].status is StageStatus.SUCCEEDED
    later = ["separate", "transcribe", "quantize", "notation", "tab"]
    assert [runs[s].status for s in later] == [StageStatus.CACHED] * len(later)
    with Session(db) as session:
        score = session.scalars(select(ScoreVersion).where(ScoreVersion.job_id == second)).one()
    for key in (score.musicxml_key, score.tab_musicxml_key, score.midi_key, score.sync_key):
        assert key is not None and f"/jobs/{second}/" in key  # its own copy
        assert object_store.head(key) is not None
    assert notifier.sent[-1] == (job.user_id, second, JobStatus.SUCCEEDED)


def test_different_options_are_not_reused(
    stage_worker: StageWorker, queue: RedisJobQueue, submit_job: SubmitJob
) -> None:
    submit_job()
    drain(stage_worker, queue)
    submit_job(config={"capo": 2})
    assert drain(stage_worker, queue) == 6


def test_another_users_results_are_not_reused(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    object_store: ObjectStore,
    s3_user: str,
) -> None:
    submit_job()
    drain(stage_worker, queue)
    other = f"{s3_user}-b"
    try:
        submit_job(user_id=other)
        assert drain(stage_worker, queue) == 6
    finally:
        object_store.delete_prefix(f"users/{other}/")


def test_lost_files_mean_running_the_stages(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    db: Engine,
    object_store: ObjectStore,
    s3_user: str,
) -> None:
    first = submit_job()
    drain(stage_worker, queue)
    object_store.delete_prefix(f"{job_prefix(s3_user, str(first))}notation/")  # e.g. lifecycle
    second = submit_job()
    assert drain(stage_worker, queue) == 6
    assert load(db, second)[0].status is JobStatus.SUCCEEDED


def test_a_job_is_one_trace_with_metrics_and_logs(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    spans: InMemorySpanExporter,
    caplog: pytest.LogCaptureFixture,
) -> None:
    def runs(outcome: str) -> float:
        value = REGISTRY.get_sample_value(
            "tabscribe_stage_runs_total", {"stage": "transcribe", "outcome": outcome}
        )
        return value or 0.0

    before = runs("succeeded")
    with trace.get_tracer("test").start_as_current_span("api submit") as submit:
        job_id = submit_job(trace=inject_trace())
    caplog.handler.setFormatter(JsonFormatter("worker"))
    with caplog.at_level(logging.INFO):
        drain(stage_worker, queue)

    stage_spans = [s for s in spans.get_finished_spans() if s.name.startswith("stage ")]
    assert [s.name for s in stage_spans] == [
        f"stage {name}"
        for name in ("normalize", "separate", "transcribe", "quantize", "notation", "tab")
    ]
    assert {s.context.trace_id for s in stage_spans} == {submit.get_span_context().trace_id}
    assert all(s.attributes and s.attributes["job.id"] == str(job_id) for s in stage_spans)
    assert runs("succeeded") == before + 1

    lines = [json.loads(line) for line in caplog.text.splitlines()]
    pipeline_lines = [e for e in lines if e["logger"] == "pipeline.runner"]
    assert pipeline_lines  # the pipeline's own logs get the job's fields too
    assert all(e["job_id"] == str(job_id) and "trace_id" in e for e in pipeline_lines)
    assert any(e["message"] == "job succeeded" for e in lines)


@pytest.mark.unit
def test_queues_setting(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("WORKER_QUEUES", "ml")
    assert WorkerSettings().queues == [QueueName.ML]
    monkeypatch.setenv("WORKER_QUEUES", "cpu, ml")
    assert WorkerSettings().queues == [QueueName.CPU, QueueName.ML]


def add_edit(
    db: Engine, queue: RedisJobQueue, job_id: uuid.UUID, user_id: str, number: int, edits: list[Any]
) -> None:
    """What the API does on save: a pending version and a RENDER message (ADR-0011)."""
    with Session(db) as session:
        session.add(
            ScoreVersion(
                job_id=job_id,
                user_id=user_id,
                version=number,
                status=VersionStatus.PENDING,
                base_version=number - 1,
                edits={"edits": edits},
            )
        )
        session.commit()
    queue.enqueue(
        QueueName.CPU, StageMessage(job_id=job_id, user_id=user_id, stage=RENDER, version=number)
    )


def version(db: Engine, job_id: uuid.UUID, number: int) -> ScoreVersion:
    with Session(db) as session:
        return session.scalars(
            select(ScoreVersion).where(
                ScoreVersion.job_id == job_id, ScoreVersion.version == number
            )
        ).one()


def test_edits_render_new_versions_on_top_of_each_other(
    stage_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    db: Engine,
    object_store: ObjectStore,
    s3_user: str,
    tmp_path: Path,
) -> None:
    job_id = submit_job()
    drain(stage_worker, queue)
    object_store.download_file(
        job_key(s3_user, str(job_id), "quantize", "quantized.json"), tmp_path / "q.json"
    )
    notes = json.loads((tmp_path / "q.json").read_text())["notes"]
    first = {"onset_beats": notes[0]["onset_beats"], "pitch": notes[0]["pitch"]}

    add_edit(db, queue, job_id, s3_user, 1, [{"op": "delete", "note": first}])
    assert drain(stage_worker, queue) == 1
    v1 = version(db, job_id, 1)
    assert v1.status is VersionStatus.READY and v1.error_message is None
    for key in (v1.document_key, v1.musicxml_key, v1.tab_musicxml_key, v1.midi_key, v1.sync_key):
        assert key is not None and f"/jobs/{job_id}/versions/1/" in key
        assert object_store.head(key) is not None

    # Version 2 builds on version 1's document, not on the pipeline's output.
    added = {"op": "add", "onset_beats": "0", "duration_beats": "1", "pitch": 64, "string": 1}
    add_edit(db, queue, job_id, s3_user, 2, [added])
    drain(stage_worker, queue)
    v2 = version(db, job_id, 2)
    assert v2.status is VersionStatus.READY and v2.document_key is not None
    object_store.download_file(v2.document_key, tmp_path / "v2.json")
    v2_notes = json.loads((tmp_path / "v2.json").read_text())["score"]["notes"]
    assert len(v2_notes) == len(notes)  # one deleted, one added
    assert version(db, job_id, 0).status is VersionStatus.READY  # the original is untouched


def test_a_bad_edit_fails_the_version_with_a_message(
    stage_worker: StageWorker, queue: RedisJobQueue, submit_job: SubmitJob, db: Engine, s3_user: str
) -> None:
    job_id = submit_job()
    drain(stage_worker, queue)

    gone = {"op": "delete", "note": {"onset_beats": "999", "pitch": 60}}
    add_edit(db, queue, job_id, s3_user, 1, [gone])
    drain(stage_worker, queue)

    v1 = version(db, job_id, 1)
    assert v1.status is VersionStatus.FAILED and v1.musicxml_key is None
    assert v1.error_message == (
        "These changes can't be saved: Change 1: that note isn't in this version any more."
    )
    assert all(d.ready == 0 for d in queue.depth())  # not retried: retrying can't fix it
    assert queue.dead_letter_count() == 0


def test_a_render_message_for_a_finished_version_is_dropped(
    stage_worker: StageWorker, queue: RedisJobQueue, submit_job: SubmitJob, db: Engine, s3_user: str
) -> None:
    job_id = submit_job()
    drain(stage_worker, queue)
    add_edit(db, queue, job_id, s3_user, 1, [])  # an empty edit is a plain copy
    drain(stage_worker, queue)
    rendered = version(db, job_id, 1)
    assert rendered.status is VersionStatus.READY

    replay = StageMessage(job_id=job_id, user_id=s3_user, stage=RENDER, version=1)
    queue.enqueue(QueueName.CPU, replay)  # a duplicate delivery
    assert drain(stage_worker, queue) == 1
    assert version(db, job_id, 1).musicxml_key == rendered.musicxml_key


# Product analytics (ADR-0017): one event when a job ends, unless the user opted out.


@pytest.fixture
def recorded() -> RecordingAnalytics:
    return RecordingAnalytics()


@pytest.fixture
def reporting_worker(
    db: Engine,
    object_store: ObjectStore,
    queue: RedisJobQueue,
    notifier: RecordingNotifier,
    recorded: RecordingAnalytics,
) -> StageWorker:
    return StageWorker(
        make_session_factory(db), object_store, queue, notifier, heartbeat_s=20, analytics=recorded
    )


def test_a_finished_job_reports_its_stage_timings(
    reporting_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    recorded: RecordingAnalytics,
    s3_user: str,
) -> None:
    submit_job()
    drain(reporting_worker, queue)

    [(user_id, event, properties)] = recorded.sent
    assert (user_id, event) == (s3_user, ServerEvent.TRANSCRIPTION_COMPLETED)
    assert properties["instrument"] == "guitar"
    assert properties["cached"] is False and properties["pipeline_version"]
    for stage in ("normalize", "separate", "transcribe", "quantize", "notation", "tab"):
        assert isinstance(properties[f"{stage}_s"], float)


def test_a_failed_job_reports_where_it_failed(
    reporting_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    recorded: RecordingAnalytics,
) -> None:
    submit_job(b"this is not audio")
    drain(reporting_worker, queue)

    [(_, event, properties)] = recorded.sent
    assert event is ServerEvent.TRANSCRIPTION_FAILED
    assert properties == {
        "instrument": "guitar",
        "stage": "normalize",
        "error_code": "invalid_input",
    }


def test_nothing_is_reported_for_a_user_who_opted_out(
    reporting_worker: StageWorker,
    queue: RedisJobQueue,
    submit_job: SubmitJob,
    recorded: RecordingAnalytics,
    db: Engine,
    s3_user: str,
) -> None:
    with Session(db) as session:
        session.add(User(id=s3_user, analytics_opt_out=True))
        session.commit()
    submit_job()
    drain(reporting_worker, queue)
    assert recorded.sent == []
