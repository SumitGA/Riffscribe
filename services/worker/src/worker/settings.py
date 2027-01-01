import os
import socket
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from tabscribe_platform.jobqueue import QueueName


def _default_worker_id() -> str:
    return f"{socket.gethostname()}-{os.getpid()}"


class WorkerSettings(BaseSettings):
    """`WORKER_*` environment variables. Shared settings are `tabscribe_platform`'s."""

    model_config = SettingsConfigDict(env_prefix="WORKER_", frozen=True, extra="ignore")

    # Which queues this worker serves, comma-separated. The MVP's one CPU pool serves both;
    # GPU workers would set WORKER_QUEUES=ml and CPU workers WORKER_QUEUES=cpu.
    queues: Annotated[list[QueueName], NoDecode] = Field(
        default=[QueueName.CPU, QueueName.ML], min_length=1
    )
    # Consumer name in the queue; unique per process.
    id: str = Field(default_factory=_default_worker_id)
    # How long one receive call blocks (on all the queues) before checking for shutdown.
    poll_s: float = Field(default=2.0, gt=0)
    # Prometheus metrics on http://<host>:<port>/metrics; 0 turns the server off.
    metrics_port: int = Field(default=9100, ge=0, le=65535)

    # How finished jobs are announced: `log` (local runs, tests) or `expo` push notifications.
    notifier: Literal["log", "expo"] = "log"
    # Only needed if push security is turned on for the Expo project.
    expo_access_token: SecretStr | None = None
    # Clerk user IDs whose devices get a push when a job fails for a reason that isn't the
    # user's audio (TD-55), comma-separated. Needs `notifier=expo`; empty sends none.
    operator_user_ids: str = ""

    @property
    def operator_ids(self) -> frozenset[str]:
        return frozenset(i.strip() for i in self.operator_user_ids.split(",") if i.strip())

    @field_validator("queues", mode="before")
    @classmethod
    def _comma_separated(cls, value: object) -> object:
        if isinstance(value, str):
            return [part.strip() for part in value.split(",") if part.strip()]
        return value
