"""Where a notebook or page has been sent, for the dashboard.

Read from ``sync_records``: only successful rows count, only targets that take
page text (plus Obsidian, which pulls whole notebooks), never todo targets.
Every query filters by the user's id and loads all rows at once, so the number
of statements does not depend on the number of notebooks or pages.
"""

from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.integrations.registry import PAGE_TEXT, supports
from app.models.sync_record import SyncRecord

DISPLAY_NAMES: dict[str, str] = {
    "notion": "Notion",
    "obsidian": "Obsidian",
    "todoist": "Todoist",
    "notion-todos": "Notion",
}

# The order destinations are shown in.
_ORDER = ["Notion", "Obsidian", "Todoist"]

OBSIDIAN = "obsidian"


def display_names(targets: Iterable[str]) -> list[str]:
    """Mapped, deduplicated, in the order Notion, Obsidian, Todoist; unknown targets dropped."""
    names = {DISPLAY_NAMES[t] for t in targets if t in DISPLAY_NAMES}
    return [name for name in _ORDER if name in names]


@dataclass(frozen=True)
class PageRef:
    page_id: int
    page_uuid: str | None
    notebook_uuid: str
    ocr_completed_at: datetime | None


def _is_page_target(target_name: str) -> bool:
    return supports(target_name, PAGE_TEXT)


def notebook_destinations(
    db: Session, user_id: int, notebook_uuids: Collection[str] | None = None
) -> dict[str, list[str]]:
    """notebook_uuid -> display names. One query."""
    if notebook_uuids is not None and not notebook_uuids:
        return {}
    stmt = select(SyncRecord.target_name, SyncRecord.notebook_uuid).distinct().where(
        SyncRecord.user_id == user_id,
        SyncRecord.status == "success",
        SyncRecord.notebook_uuid.isnot(None),
        or_(
            SyncRecord.item_type == PAGE_TEXT,
            and_(SyncRecord.target_name == OBSIDIAN, SyncRecord.item_type == "notebook"),
        ),
    )
    if notebook_uuids is not None:
        stmt = stmt.where(SyncRecord.notebook_uuid.in_(list(notebook_uuids)))

    targets: dict[str, set[str]] = {}
    for target_name, notebook_uuid in db.execute(stmt).all():
        if _is_page_target(target_name) or target_name == OBSIDIAN:
            targets.setdefault(notebook_uuid, set()).add(target_name)
    return {uuid: display_names(names) for uuid, names in targets.items() if display_names(names)}


def page_destinations(db: Session, user_id: int, pages: Sequence[PageRef]) -> dict[int, list[str]]:
    """page_id -> display names. One query; no query for an empty sequence."""
    if not pages:
        return {}
    page_uuids = {p.page_uuid for p in pages if p.page_uuid}
    notebook_uuids = {p.notebook_uuid for p in pages}

    conditions = [
        and_(
            SyncRecord.target_name == OBSIDIAN,
            SyncRecord.item_type == "notebook",
            SyncRecord.notebook_uuid.in_(notebook_uuids),
        )
    ]
    if page_uuids:
        # Pages of other notebooks can share a page_uuid (pages.page_uuid is not unique),
        # so a page_text record only counts for the notebook it was written for.
        conditions.append(
            and_(
                SyncRecord.item_type == PAGE_TEXT,
                SyncRecord.page_uuid.in_(page_uuids),
                SyncRecord.notebook_uuid.in_(notebook_uuids),
            )
        )
    rows = db.execute(
        select(
            SyncRecord.target_name,
            SyncRecord.item_type,
            SyncRecord.page_uuid,
            SyncRecord.notebook_uuid,
            SyncRecord.synced_at,
        ).where(SyncRecord.user_id == user_id, SyncRecord.status == "success", or_(*conditions))
    ).all()

    by_page: dict[tuple[str, str], set[str]] = {}
    obsidian_synced: dict[str, datetime | None] = {}
    for target_name, item_type, page_uuid, notebook_uuid, synced_at in rows:
        if item_type == PAGE_TEXT and page_uuid and notebook_uuid and _is_page_target(target_name):
            by_page.setdefault((notebook_uuid, page_uuid), set()).add(target_name)
        elif item_type == "notebook" and target_name == OBSIDIAN and notebook_uuid:
            previous = obsidian_synced.get(notebook_uuid)
            if synced_at and (previous is None or synced_at > previous):
                obsidian_synced[notebook_uuid] = synced_at
            else:
                obsidian_synced.setdefault(notebook_uuid, previous)

    result: dict[int, list[str]] = {}
    for page in pages:
        targets = set(by_page.get((page.notebook_uuid, page.page_uuid), ())) if page.page_uuid else set()
        synced_at = obsidian_synced.get(page.notebook_uuid)
        if synced_at and page.ocr_completed_at and synced_at >= page.ocr_completed_at:
            targets.add(OBSIDIAN)
        names = display_names(targets)
        if names:
            result[page.page_id] = names
    return result
