"""Object storage through the S3 API: Cloudflare R2 in production, SeaweedFS locally (ADR-0002).

Only plain S3 calls, so any S3-compatible store works. Clients never get credentials, only
presigned URLs that expire within `Settings.presign_ttl_s` (15 minutes at most).
"""

import logging
import re
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from prometheus_client import Counter

from tabscribe_platform.settings import Settings

if TYPE_CHECKING:
    from mypy_boto3_s3 import S3Client

# User IDs are JWT `sub` claims. Restricting them keeps every key under its own user's prefix.
_USER_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
_SEGMENT = re.compile(r"[A-Za-z0-9_.-]{1,128}")

logger = logging.getLogger(__name__)

# Every request has a deadline (botocore's default is 60 s to connect and 60 s per read) and is
# tried at most 3 times with backoff, so a stuck request costs seconds rather than a minute.
CONNECT_TIMEOUT_S = 5
READ_TIMEOUT_S = 20
MAX_ATTEMPTS = 3
# Pooled connections idle longer than this are closed before the next request (TD-51). Routers
# on the way to R2 forget idle connections without telling either end; a request sent on one
# never gets an answer. Go's HTTP client uses 90 s; AWS NAT gateways forget after 350 s.
MAX_IDLE_S = 60

STORAGE_RETRIES = Counter(
    "tabscribe_storage_retries",
    "Object storage requests that failed and were retried or given up, by operation and error",
    ["operation", "error"],
)


def user_prefix(user_id: str) -> str:
    """`users/{user_id}/`: the prefix every object of this user lives under (tenant isolation)."""
    if not _USER_ID.fullmatch(user_id):
        raise ValueError(f"invalid user id: {user_id!r}")
    return f"users/{user_id}/"


def job_prefix(user_id: str, job_id: str) -> str:
    """`users/{user_id}/jobs/{job_id}/`: a job's stages keep their artifacts below this."""
    return f"{user_prefix(user_id)}jobs/{_segment(job_id)}/"


def job_key(user_id: str, job_id: str, stage: str, name: str) -> str:
    """`users/{user_id}/jobs/{job_id}/{stage}/{name}`, the layout in CLAUDE.md's job flow."""
    return f"{job_prefix(user_id, job_id)}{_segment(stage)}/{_segment(name)}"


def _segment(value: str) -> str:
    if not _SEGMENT.fullmatch(value) or value in {".", ".."}:
        raise ValueError(f"invalid key segment: {value!r}")
    return value


@dataclass(frozen=True)
class ObjectInfo:
    size: int
    content_type: str | None
    etag: str


@dataclass(frozen=True)
class PresignedRequest:
    """What a client needs to make the request: it must send `headers` exactly as given."""

    method: str
    url: str
    headers: dict[str, str] = field(default_factory=dict)
    expires_in_s: int = 0


def _client(settings: Settings, endpoint_url: str | None) -> "S3Client":
    config = Config(
        signature_version="s3v4",
        # Path-style URLs (endpoint/bucket/key) work on R2, SeaweedFS and S3 alike.
        s3={"addressing_style": "path"},
        connect_timeout=CONNECT_TIMEOUT_S,
        read_timeout=READ_TIMEOUT_S,
        retries={"mode": "standard", "total_max_attempts": MAX_ATTEMPTS},
        # Recent botocore adds CRC checksums to every upload; R2 and SeaweedFS don't accept all
        # of them, and a presigned PUT would require the client to send one. Only when required.
        request_checksum_calculation="when_required",
        response_checksum_validation="when_required",
    )
    client = boto3.client(
        "s3", endpoint_url=endpoint_url, region_name=settings.s3_region, config=config
    )
    # Before botocore's own handler decides whether to retry: log each failed attempt (with the
    # job_id from the log context) so a slow store shows up in the logs and on /metrics.
    client.meta.events.register_first("needs-retry.s3", _log_failed_attempt)
    return client


def _log_failed_attempt(
    attempts: int,
    response: Any = None,
    caught_exception: Exception | None = None,
    operation: Any = None,
    **_: Any,
) -> None:
    if caught_exception is not None:
        error = type(caught_exception).__name__
    elif response is not None and response[0].status_code in (429, 500, 502, 503, 504):
        error = f"HTTP {response[0].status_code}"
    else:
        return  # succeeded, or failed in a way retrying won't fix
    name = getattr(operation, "name", "unknown")
    STORAGE_RETRIES.labels(name, error).inc()
    logger.warning(
        "storage request failed",
        extra={"operation": name, "attempt": attempts, "of": MAX_ATTEMPTS, "error": error},
    )


class ObjectStore:
    def __init__(self, settings: Settings, *, clock: Callable[[], float] = time.monotonic) -> None:
        self.bucket = settings.s3_bucket
        self.presign_ttl_s = settings.presign_ttl_s
        self._s3 = _client(settings, settings.s3_endpoint_url)
        # Idle-connection tracking (see `_request`); requests run from several threads at once.
        self._clock = clock
        self._lock = threading.Lock()
        self._in_flight = 0
        self._idle_since = clock()
        # Presigning is local (no request is sent), so a second client for the public endpoint
        # costs nothing. The signature covers the host, so it must be the one clients use.
        self._presigner = (
            _client(settings, settings.s3_public_endpoint_url)
            if settings.s3_public_endpoint_url
            else self._s3
        )

    @contextmanager
    def _request(self) -> Iterator[None]:
        """Wrap every call that talks to the store: after `MAX_IDLE_S` without one, the pooled
        connections are closed first, so the call opens a fresh one instead of using one a
        router may have forgotten (about 0.3 s once, instead of waiting for a timeout)."""
        with self._lock:
            if self._in_flight == 0 and self._clock() - self._idle_since > MAX_IDLE_S:
                self._s3.close()  # the client stays usable; it reconnects on the next request
            self._in_flight += 1
        try:
            yield
        finally:
            with self._lock:
                self._in_flight -= 1
                if self._in_flight == 0:
                    self._idle_since = self._clock()

    def presign_put(self, key: str, content_type: str) -> PresignedRequest:
        """URL for a client to upload one object. The size is checked afterwards with `head`."""
        url = self._presigner.generate_presigned_url(
            "put_object",
            Params={"Bucket": self.bucket, "Key": key, "ContentType": content_type},
            ExpiresIn=self.presign_ttl_s,
        )
        return PresignedRequest("PUT", url, {"Content-Type": content_type}, self.presign_ttl_s)

    def presign_get(self, key: str, download_name: str | None = None) -> PresignedRequest:
        params = {"Bucket": self.bucket, "Key": key}
        if download_name:
            params["ResponseContentDisposition"] = f'attachment; filename="{download_name}"'
        url = self._presigner.generate_presigned_url(
            "get_object", Params=params, ExpiresIn=self.presign_ttl_s
        )
        return PresignedRequest("GET", url, {}, self.presign_ttl_s)

    def head(self, key: str) -> ObjectInfo | None:
        """Size and type of an object, or None if it doesn't exist."""
        try:
            with self._request():
                response = self._s3.head_object(Bucket=self.bucket, Key=key)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in {"404", "NoSuchKey", "NotFound"}:
                return None
            raise
        return ObjectInfo(
            size=response["ContentLength"],
            content_type=response.get("ContentType"),
            etag=response["ETag"].strip('"'),
        )

    def upload_file(self, path: Path, key: str, content_type: str | None = None) -> None:
        extra = {"ContentType": content_type} if content_type else None
        with self._request():
            self._s3.upload_file(str(path), self.bucket, key, ExtraArgs=extra)

    def download_file(self, key: str, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        with self._request():
            self._s3.download_file(self.bucket, key, str(path))

    def copy(self, source_key: str, dest_key: str) -> None:
        """Server-side copy within the bucket: nothing passes through this process."""
        with self._request():
            self._s3.copy_object(
                Bucket=self.bucket,
                Key=dest_key,
                CopySource={"Bucket": self.bucket, "Key": source_key},
            )

    def list_keys(self, prefix: str) -> list[str]:
        keys: list[str] = []
        with self._request():
            for page in self._s3.get_paginator("list_objects_v2").paginate(
                Bucket=self.bucket, Prefix=prefix
            ):
                keys.extend(obj["Key"] for obj in page.get("Contents", []))
        return keys

    def delete_keys(self, keys: list[str]) -> None:
        """Delete these objects; keys that don't exist are ignored."""
        for start in range(0, len(keys), 1000):  # DeleteObjects takes at most 1000 keys
            batch = keys[start : start + 1000]
            with self._request():
                self._s3.delete_objects(
                    Bucket=self.bucket,
                    Delete={"Objects": [{"Key": k} for k in batch], "Quiet": True},
                )

    def delete_prefix(self, prefix: str) -> int:
        """Delete every object under `prefix`; returns how many there were."""
        if not prefix.endswith("/"):
            raise ValueError("prefix must end with '/' so it can't match a sibling's keys")
        keys = self.list_keys(prefix)
        self.delete_keys(keys)
        return len(keys)
