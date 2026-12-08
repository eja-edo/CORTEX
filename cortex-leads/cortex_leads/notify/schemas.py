"""What the bell's endpoints take, the same on the console and on the student page (WP72)."""
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from cortex_leads.notify import webpush


class Read(BaseModel):
    ids: list[UUID] | None = Field(default=None, max_length=100)  # None: everything


class Browser(BaseModel):
    endpoint: str = Field(max_length=1000)


class Subscription(Browser):
    p256dh: str = Field(min_length=80, max_length=120)
    auth: str = Field(min_length=16, max_length=40)

    @field_validator("endpoint")
    @classmethod
    def _push_service(cls, value: str) -> str:
        if not webpush.allowed(value):
            raise ValueError("not a push service address")
        return value
