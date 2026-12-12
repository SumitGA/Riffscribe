"""A stand-in for PostHog: records what would have been sent (ADR-0017)."""

from collections.abc import Mapping
from dataclasses import dataclass, field

from tabscribe_platform.analytics import Property, ServerEvent


@dataclass
class RecordingAnalytics:
    sent: list[tuple[str, ServerEvent, dict[str, Property]]] = field(default_factory=list)

    def capture(self, user_id: str, event: ServerEvent, properties: Mapping[str, Property]) -> None:
        self.sent.append((user_id, event, dict(properties)))
