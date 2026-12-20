"""Schemas for the Stream: pages across notebooks, newest arrival first."""

from datetime import UTC, date, datetime

from pydantic import BaseModel, field_serializer


def _utc_z(value: datetime) -> str:
    aware = value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
    text = aware.strftime("%Y-%m-%dT%H:%M:%S")
    if aware.microsecond:
        text += f".{aware.microsecond:06d}".rstrip("0")
    return text + "Z"


class RecentPage(BaseModel):
    id: int
    page_number: int
    notebook_id: int
    notebook_uuid: str
    notebook_name: str
    full_path: str | None
    ocr_status: str
    ocr_text: str | None
    title: str | None
    written_on: date | None
    sent_to: list[str]
    has_pdf: bool  # the page has an original PDF to show
    arrived_at: datetime  # UTC; the database stores naive UTC

    @field_serializer("arrived_at")
    def _serialize_arrived_at(self, value: datetime) -> str:
        return _utc_z(value)


class FirstSyncNotebook(BaseModel):
    notebook_id: int
    notebook_uuid: str
    name: str
    pages: int
    transcribed: int
    waiting: int  # pending_quota
    sent_to: list[str]
    arrived_at: datetime  # latest arrival in the window; UTC

    @field_serializer("arrived_at")
    def _serialize_arrived_at(self, value: datetime) -> str:
        return _utc_z(value)


class FirstSync(BaseModel):
    """What the account's first big sync brought in, one row per notebook."""

    started_at: datetime
    ended_at: datetime
    pages: int
    notebooks: list[FirstSyncNotebook]  # latest arrival first

    @field_serializer("started_at", "ended_at")
    def _serialize_bounds(self, value: datetime) -> str:
        return _utc_z(value)


class RecentPagesResponse(BaseModel):
    items: list[RecentPage]
    next_cursor: str | None
    today_count: int | None
    first_sync: FirstSync | None = None
