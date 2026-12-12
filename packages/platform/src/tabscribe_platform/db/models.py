"""Database tables. Postgres holds metadata only; audio and scores live in object storage.

Every query on user data must filter by `user_id` (tenant isolation, CLAUDE.md).
"""

import uuid
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any, ClassVar

from sqlalchemy import (
    BigInteger,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    false,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

# Stable constraint names, so Alembic migrations can refer to them.
NAMING_CONVENTION = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


def utcnow() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)
    type_annotation_map: ClassVar[dict[Any, Any]] = {
        datetime: DateTime(timezone=True),
        dict[str, Any]: JSONB,
    }


def _enum[E: StrEnum](cls: type[E]) -> Enum:
    # VARCHAR + CHECK rather than a native Postgres enum: adding a value is then a plain migration.
    return Enum(
        cls,
        native_enum=False,
        create_constraint=True,
        length=32,
        values_callable=lambda members: [m.value for m in members],
    )


JOB_NAME_MAX = 120
PUSH_TOKEN_MAX = 255


class JobStatus(StrEnum):
    PENDING_UPLOAD = "pending_upload"
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class VersionStatus(StrEnum):
    PENDING = "pending"  # an edit waiting for the worker to render it
    READY = "ready"
    FAILED = "failed"


class StageStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    SKIPPED = "skipped"
    FAILED = "failed"
    CACHED = "cached"  # reused from an identical earlier job (dedup cache); nothing ran


class Plan(StrEnum):
    """What a user may do (ADR-0016). Each plan's limits are API settings (`api.plans`).

    Free is the default. Pro is the paid plan (a store subscription, or granted in the admin
    section); unlimited is granted in the admin section only, never sold.
    """

    FREE = "free"
    PRO = "pro"
    UNLIMITED = "unlimited"


class User(Base):
    """A user known to the auth provider. `id` is the JWT `sub`; no passwords are stored here."""

    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    # The terms of use the user accepted before uploading (ADR-0009: they confirm they have the
    # right to use their recordings), and when.
    terms_version: Mapped[str | None] = mapped_column(String(32))
    terms_accepted_at: Mapped[datetime | None]
    plan: Mapped[Plan] = mapped_column(_enum(Plan), default=Plan.FREE, server_default="free")
    plan_changed_at: Mapped[datetime | None]
    plan_changed_by: Mapped[str | None] = mapped_column(String(128))  # the admin's user ID
    # "Share usage data" switched off in the app: no product analytics, app or server (ADR-0017).
    analytics_opt_out: Mapped[bool] = mapped_column(default=False, server_default=false())


class BillingEnvironment(StrEnum):
    """Real money, or the stores' test purchases (Apple sandbox, Google Play license testers)."""

    SANDBOX = "sandbox"
    PRODUCTION = "production"


class Subscription(Base):
    """A user's store subscription as RevenueCat last reported it (ADR-0016): one row per
    product the user has bought, replaced whenever the user is synced. The rows are a copy; the
    stores and RevenueCat are the source of truth. Deleted with the user.
    """

    __tablename__ = "subscriptions"
    __table_args__ = (UniqueConstraint("user_id", "environment", "store", "product_id"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    environment: Mapped[BillingEnvironment] = mapped_column(_enum(BillingEnvironment))
    # RevenueCat's names: app_store, play_store, promotional (Pro granted in RevenueCat), ...
    store: Mapped[str] = mapped_column(String(32))
    # The store's product ID: pro_monthly on the App Store, pro:monthly on Google Play.
    product_id: Mapped[str] = mapped_column(String(128))
    # The RevenueCat entitlement this product unlocks ("pro"), or None. Whether it does so now
    # depends on the dates below (`api.plans`).
    entitlement: Mapped[str | None] = mapped_column(String(64))
    period_type: Mapped[str] = mapped_column(String(16))  # normal, trial or intro
    purchased_at: Mapped[datetime | None]
    original_purchased_at: Mapped[datetime | None]
    expires_at: Mapped[datetime | None]  # end of the paid period; None: never expires
    # A failed renewal: the store retries, and during a grace period the user keeps access.
    billing_issue_at: Mapped[datetime | None]
    grace_period_expires_at: Mapped[datetime | None]
    # The user turned off auto-renewal: access lasts until expires_at.
    unsubscribed_at: Mapped[datetime | None]
    refunded_at: Mapped[datetime | None]
    store_transaction_id: Mapped[str | None] = mapped_column(String(128))
    synced_at: Mapped[datetime] = mapped_column(server_default=func.now())


class BillingEvent(Base):
    """Every webhook RevenueCat sent, as received (ADR-0016). The event ID makes a repeated
    delivery a no-op. Removed with the account it is about (`user_ids`).
    """

    __tablename__ = "billing_events"
    __table_args__ = (Index(None, "received_at"),)

    id: Mapped[str] = mapped_column(String(128), primary_key=True)  # RevenueCat's event ID
    received_at: Mapped[datetime] = mapped_column(server_default=func.now())
    type: Mapped[str] = mapped_column(String(64))  # INITIAL_PURCHASE, RENEWAL, EXPIRATION, ...
    environment: Mapped[str] = mapped_column(String(16))  # as sent: SANDBOX or PRODUCTION
    store: Mapped[str | None] = mapped_column(String(32))
    product_id: Mapped[str | None] = mapped_column(String(128))
    event_at: Mapped[datetime | None]
    # The users it is about: the buyer, or both sides of a transfer. No foreign key: an event
    # can arrive for someone without a row here yet, or who deleted their account.
    user_ids: Mapped[list[str]] = mapped_column(ARRAY(String(128)), default=list)
    # Set once handled; a delivery that failed (RevenueCat unreachable) is handled on its retry.
    processed_at: Mapped[datetime | None]
    # synced, test, other_environment, unknown_user or failed
    outcome: Mapped[str | None] = mapped_column(String(32))
    error: Mapped[str | None] = mapped_column(Text)
    payload: Mapped[dict[str, Any]]


class AdminAction(Base):
    """Audit log of what admins changed. No foreign key to users: the record outlives the user."""

    __tablename__ = "admin_actions"
    __table_args__ = (Index(None, "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    admin_id: Mapped[str] = mapped_column(String(128))
    action: Mapped[str] = mapped_column(String(32))  # e.g. "set_plan"
    target_user_id: Mapped[str] = mapped_column(String(128))
    detail: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)


class Job(Base):
    __tablename__ = "jobs"
    __table_args__ = (
        Index(None, "user_id", "created_at"),
        Index(None, "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    status: Mapped[JobStatus] = mapped_column(_enum(JobStatus), default=JobStatus.PENDING_UPLOAD)
    # The pipeline settings (instrument, tuning, capo, ...) as `PipelineConfig` JSON.
    config: Mapped[dict[str, Any]]
    # What the user called it ("Blues riff in A"); None shows as the instrument and date.
    name: Mapped[str | None] = mapped_column(String(JOB_NAME_MAX))

    # The upload, as declared by the client and checked on submit.
    source_key: Mapped[str] = mapped_column(String(512))
    source_content_type: Mapped[str] = mapped_column(String(128))
    source_size_bytes: Mapped[int] = mapped_column(BigInteger)
    # The longest audio the user's plan allowed when they submitted it (ADR-0016), read by the
    # normalize stage. Not part of the job's config: a limit doesn't change the result, so it
    # stays out of the dedup cache key. None (jobs from before plans had limits): the pipeline's
    # default.
    max_duration_s: Mapped[int | None]

    # Set by the worker: sha256 of the normalized audio, and the pipeline that produced the
    # result (CLAUDE.md: results always record their pipeline version).
    audio_sha256: Mapped[str | None] = mapped_column(String(64))
    pipeline_version: Mapped[str | None] = mapped_column(String(64))

    # Machine-readable reason (e.g. `invalid_input`, `stage_failed`) plus a message safe to show.
    error_code: Mapped[str | None] = mapped_column(String(64))
    error_message: Mapped[str | None] = mapped_column(Text)

    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=utcnow)
    submitted_at: Mapped[datetime | None]
    finished_at: Mapped[datetime | None]


class StageRun(Base):
    """One row per (job, stage): the stage's latest status and how many attempts it has used."""

    __tablename__ = "stage_runs"

    job_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("jobs.id", ondelete="CASCADE"), primary_key=True
    )
    stage: Mapped[str] = mapped_column(String(32), primary_key=True)
    status: Mapped[StageStatus] = mapped_column(_enum(StageStatus), default=StageStatus.QUEUED)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    started_at: Mapped[datetime | None]
    finished_at: Mapped[datetime | None]
    duration_s: Mapped[float | None]
    last_error: Mapped[str | None] = mapped_column(Text)


class ScoreVersion(Base):
    """A score for a job. Version 0 is the pipeline's output; editor saves add 1, 2, ...
    (ADR-0011): `edits` applied to `base_version`, rendered by the worker. Versions are never
    overwritten; a pending version has no files yet.
    """

    __tablename__ = "score_versions"
    __table_args__ = (UniqueConstraint("job_id", "version"), Index(None, "user_id"))

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    job_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("jobs.id", ondelete="CASCADE"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    version: Mapped[int] = mapped_column(Integer)
    status: Mapped[VersionStatus] = mapped_column(
        _enum(VersionStatus), default=VersionStatus.READY, server_default=VersionStatus.READY
    )
    error_message: Mapped[str | None] = mapped_column(String(500))
    base_version: Mapped[int | None] = mapped_column(Integer)
    # The edit operations (ADR-0011) as sent; also data for improving the fingering (TD-15).
    edits: Mapped[dict[str, Any] | None] = mapped_column()
    # score.json: the editable document (score, tab positions, trim offset)
    document_key: Mapped[str | None] = mapped_column(String(512))
    musicxml_key: Mapped[str | None] = mapped_column(String(512))
    tab_musicxml_key: Mapped[str | None] = mapped_column(String(512))
    midi_key: Mapped[str | None] = mapped_column(String(512))
    # sync.json: when each bar starts in the uploaded audio (None for scores made before it)
    sync_key: Mapped[str | None] = mapped_column(String(512))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class ResultCache(Base):
    """Dedup cache: a finished job whose results can be copied instead of recomputed.

    `key` = sha256 of (user ID, normalized audio sha256, pipeline version, pipeline config).
    The user ID keeps reuse within one user's jobs (tenant isolation, TD-19).
    """

    __tablename__ = "result_cache"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    job_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("jobs.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class PushToken(Base):
    """A device that gets notifications (an Expo push token), registered by the app."""

    __tablename__ = "push_tokens"
    __table_args__ = (Index(None, "user_id"),)

    # "ExponentPushToken[...]": one per app install. A device that signs in as someone else
    # moves its token to that user.
    token: Mapped[str] = mapped_column(String(PUSH_TOKEN_MAX), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    platform: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=utcnow)
