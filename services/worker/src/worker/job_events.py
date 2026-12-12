"""The analytics event for a job that has ended (docs/analytics.md: transcription_completed and
transcription_failed), built from what the database holds about it."""

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from tabscribe_platform.analytics import Property, ServerEvent
from tabscribe_platform.db import Job, JobStatus, StageRun, StageStatus


def job_event(session: Session, job: Job) -> tuple[ServerEvent, dict[str, Property]] | None:
    """The event for `job` if it has ended, else None."""
    runs = list(session.scalars(select(StageRun).where(StageRun.job_id == job.id)))
    instrument = job.config.get("instrument")
    properties: dict[str, Property] = {
        "instrument": instrument if isinstance(instrument, str) else None,
    }
    if job.status is JobStatus.SUCCEEDED:
        for run in runs:
            if run.duration_s is not None:
                properties[f"{run.stage}_s"] = round(run.duration_s, 3)
        starts = [r.started_at for r in runs if r.started_at is not None]
        if job.submitted_at is not None:
            if job.finished_at is not None:
                properties["total_s"] = _seconds(job.finished_at - job.submitted_at)
            if starts:
                properties["queued_s"] = _seconds(min(starts) - job.submitted_at)
        properties["cached"] = any(r.status is StageStatus.CACHED for r in runs)
        properties["pipeline_version"] = job.pipeline_version
        return ServerEvent.TRANSCRIPTION_COMPLETED, properties
    if job.status is JobStatus.FAILED:
        failed = next((r for r in runs if r.status is StageStatus.FAILED), None)
        properties["stage"] = failed.stage if failed else None
        properties["error_code"] = job.error_code
        return ServerEvent.TRANSCRIPTION_FAILED, properties
    return None


def _seconds(delta: timedelta) -> float:
    return round(delta.total_seconds(), 3)
