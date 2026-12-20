"""The Stream: the user's pages across notebooks, newest arrival first.

A page "arrives" when it was transcribed (``ocr_completed_at``); until then
(pending, failed, waiting for quota) it arrives by ``updated_at``. Paging is
keyset based on (arrived, page id), so ties never repeat or skip a page. Every
query is scoped to the user's own notebooks and a fixed number of statements
runs however many pages or notebooks there are.
"""

import base64
import binascii
from datetime import UTC, datetime, timedelta

from sqlalchemy import ColumnElement, and_, case, false, func, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql import Select

from app.models.notebook import Notebook
from app.models.notebook_page import NotebookPage
from app.models.page import Page
from app.schemas.recent_pages import FirstSync, FirstSyncNotebook, RecentPage, RecentPagesResponse
from app.services.destinations import PageRef, notebook_destinations, page_destinations

DEFAULT_LIMIT = 30
MAX_LIMIT = 50
FIRST_SYNC_MIN_PAGES = 30  # more than this many pages in the window is a first sync
FIRST_SYNC_WINDOW = timedelta(hours=24)

_ARRIVED = func.coalesce(Page.ocr_completed_at, Page.updated_at)

# A page is listed once, in the notebook that owns it. notebook_pages is unique on
# (notebook_id, page_id) only, so without the notebook_id match a page mapped into a
# second notebook would come back twice and break the cursor.
_PAGE_IN_OWN_NOTEBOOK = and_(NotebookPage.page_id == Page.id, NotebookPage.notebook_id == Page.notebook_id)

_MIN_CURSOR_YEAR = 1970
_MAX_CURSOR_YEAR = 9999
_MAX_PAGE_ID = 2**31 - 1


class InvalidCursor(ValueError):  # noqa: N818 - named by the API contract
    pass


def encode_cursor(arrived_at: datetime, page_id: int) -> str:
    raw = f"{arrived_at.isoformat()}|{page_id}".encode()
    return base64.urlsafe_b64encode(raw).decode()


def decode_cursor(cursor: str) -> tuple[datetime, int]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
        stamp, page_id_text = raw.split("|")
        arrived_at = datetime.fromisoformat(stamp)
        page_id = int(page_id_text)
        if arrived_at.tzinfo is not None:
            arrived_at = arrived_at.astimezone(UTC).replace(tzinfo=None)
    except (ValueError, OverflowError, UnicodeError, binascii.Error) as exc:
        raise InvalidCursor("Invalid cursor") from exc
    if not 1 <= page_id <= _MAX_PAGE_ID or not _MIN_CURSOR_YEAR <= arrived_at.year <= _MAX_CURSOR_YEAR:
        raise InvalidCursor("Invalid cursor")
    return arrived_at, page_id


def folder_notebook_filter(db: Session, user_id: int, folder_uuid: str) -> ColumnElement[bool]:
    """Notebooks in a folder: the folder itself, its children and all its descendants.

    One lookup of the folder row for this user. A folder this user does not
    have matches nothing.
    """
    folder = (
        db.query(Notebook)
        .filter(Notebook.notebook_uuid == folder_uuid, Notebook.user_id == user_id)
        .first()
    )
    if folder is None:
        return false()
    conditions = [Notebook.notebook_uuid == folder_uuid, Notebook.parent_uuid == folder_uuid]
    if folder.full_path:
        conditions.append(Notebook.full_path.startswith(f"{folder.full_path}/", autoescape=True))
    return or_(*conditions)


def _live_scope(user_id: int) -> list[ColumnElement[bool]]:
    return [
        Notebook.user_id == user_id,
        Notebook.deleted == False,  # noqa: E712
        Page.removed_at.is_(None),
    ]


def _pages_from() -> Select:
    return (
        select()
        .select_from(Page)
        .join(NotebookPage, _PAGE_IN_OWN_NOTEBOOK)
        .join(Notebook, Notebook.id == NotebookPage.notebook_id)
    )


def first_sync_window(db: Session, user_id: int) -> tuple[datetime, datetime] | None:
    """(started_at, ended_at) of the account's first sync, or None.

    The first sync is the burst of more than FIRST_SYNC_MIN_PAGES live pages
    that arrived within FIRST_SYNC_WINDOW of the user's earliest arrival, over
    every live notebook (no folder). ended_at is the last arrival inside the
    window. Two statements: the minimum, then the count and last arrival.
    """
    scope = _live_scope(user_id)
    started_at = db.execute(_pages_from().add_columns(func.min(_ARRIVED)).where(*scope)).scalar_one()
    if started_at is None:
        return None
    count, ended_at = db.execute(
        _pages_from()
        .add_columns(func.count(), func.max(_ARRIVED))
        .where(*scope, _ARRIVED <= started_at + FIRST_SYNC_WINDOW)
    ).one()
    if count <= FIRST_SYNC_MIN_PAGES:
        return None
    return started_at, ended_at


def _first_sync_summary(
    db: Session,
    user_id: int,
    scope: list[ColumnElement[bool]],
    window: tuple[datetime, datetime],
) -> FirstSync:
    started_at, ended_at = window
    latest = func.max(_ARRIVED)
    rows = db.execute(
        _pages_from()
        .add_columns(
            Notebook.id,
            Notebook.notebook_uuid,
            Notebook.visible_name,
            func.count().label("pages"),
            func.coalesce(func.sum(case((Page.ocr_status == "completed", 1), else_=0)), 0).label("transcribed"),
            func.coalesce(func.sum(case((Page.ocr_status == "pending_quota", 1), else_=0)), 0).label("waiting"),
            latest.label("arrived"),
        )
        .where(*scope, _ARRIVED >= started_at, _ARRIVED <= ended_at)
        .group_by(Notebook.id, Notebook.notebook_uuid, Notebook.visible_name)
        .order_by(latest.desc(), Notebook.id.desc())
    ).all()
    sent_to = notebook_destinations(db, user_id, [r.notebook_uuid for r in rows])
    notebooks = [
        FirstSyncNotebook(
            notebook_id=r.id,
            notebook_uuid=r.notebook_uuid,
            name=r.visible_name,
            pages=r.pages,
            transcribed=r.transcribed,
            waiting=r.waiting,
            sent_to=sent_to.get(r.notebook_uuid, []),
            arrived_at=r.arrived,
        )
        for r in rows
    ]
    return FirstSync(
        started_at=started_at,
        ended_at=ended_at,
        pages=sum(n.pages for n in notebooks),
        notebooks=notebooks,
    )


def recent_pages(
    db: Session,
    user_id: int,
    *,
    cursor: str | None,
    limit: int,
    folder: str | None,
    today_start: datetime | None,
) -> RecentPagesResponse:
    """today_start is naive UTC."""
    arrived = _ARRIVED
    scope = _live_scope(user_id)
    if folder:
        scope.append(folder_notebook_filter(db, user_id, folder))
    sync_window = first_sync_window(db, user_id)

    stmt = (
        select(
            Page.id,
            NotebookPage.page_number,
            Notebook.id,
            Notebook.notebook_uuid,
            Notebook.visible_name,
            Notebook.full_path,
            Page.ocr_status,
            Page.ocr_text,
            Page.title,
            Page.written_on,
            Page.page_uuid,
            Page.pdf_s3_key,
            Page.ocr_completed_at,
            arrived.label("arrived"),
        )
        .select_from(Page)
        .join(NotebookPage, _PAGE_IN_OWN_NOTEBOOK)
        .join(Notebook, Notebook.id == NotebookPage.notebook_id)
        .where(*scope)
    )
    if sync_window is not None:
        # The first sync is summarised, not streamed.
        stmt = stmt.where(arrived > sync_window[1])
    if cursor is not None:
        cursor_arrived, cursor_id = decode_cursor(cursor)
        stmt = stmt.where(
            or_(arrived < cursor_arrived, and_(arrived == cursor_arrived, Page.id < cursor_id))
        )
    rows = db.execute(stmt.order_by(arrived.desc(), Page.id.desc()).limit(limit + 1)).all()

    window = rows[:limit]
    next_cursor = None
    if len(rows) > limit:
        next_cursor = encode_cursor(window[-1].arrived, window[-1].id)

    sent_to = page_destinations(
        db,
        user_id,
        [PageRef(r[0], r.page_uuid, r.notebook_uuid, r.ocr_completed_at) for r in window],
    )
    items = [
        RecentPage(
            id=r[0],
            page_number=r.page_number,
            notebook_id=r[2],
            notebook_uuid=r.notebook_uuid,
            notebook_name=r.visible_name,
            full_path=r.full_path,
            ocr_status=r.ocr_status,
            ocr_text=r.ocr_text,
            title=r.title,
            written_on=r.written_on,
            sent_to=sent_to.get(r[0], []),
            has_pdf=bool(r.pdf_s3_key),
            arrived_at=r.arrived,
        )
        for r in window
    ]

    today_count = None
    if today_start is not None:
        today_count = db.execute(
            select(func.count())
            .select_from(Page)
            .join(NotebookPage, _PAGE_IN_OWN_NOTEBOOK)
            .join(Notebook, Notebook.id == NotebookPage.notebook_id)
            .where(*scope, arrived >= today_start)
        ).scalar_one()

    first_sync = None
    if sync_window is not None and next_cursor is None:
        summary = _first_sync_summary(db, user_id, scope, sync_window)
        # A folder that holds none of the first-sync pages has nothing to summarise.
        first_sync = summary if summary.pages else None

    return RecentPagesResponse(
        items=items, next_cursor=next_cursor, today_count=today_count, first_sync=first_sync
    )
