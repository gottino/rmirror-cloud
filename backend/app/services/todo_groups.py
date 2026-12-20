"""The Todos screen: the user's todos grouped by the page they were written on.

A todo belongs to exactly one page (``todos.page_id``) and that page to exactly
one notebook (``pages.notebook_id``), so ``notebook_pages`` is not joined and a
page cannot come back twice. Todos without a page are left out. Where a todo
was sent is read from its ``sync_records`` (item type ``todo``). Every query is
scoped to the user, and a fixed number of statements runs however many todos,
pages or notebooks there are: the folder lookup (folder only), one grouped
select, the todos of the window, their sync records.
"""

import base64
import binascii
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from pydantic import BaseModel, field_serializer
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.models.notebook import Notebook
from app.models.page import Page
from app.models.sync_record import SyncRecord
from app.models.todo import Todo
from app.schemas.recent_pages import _utc_z
from app.services.destinations import display_names
from app.services.recent_pages import (
    InvalidCursor,
    folder_notebook_filter,
)

DEFAULT_PAGES = 30
MAX_PAGES = 100

TodoStatus = Literal["open", "done", "all"]

# The targets a todo is sent to (``sync_records.target_name``).
_TODO_ITEM_TYPE = "todo"

__all__ = [
    "DEFAULT_PAGES",
    "MAX_PAGES",
    "InvalidCursor",
    "PageTodo",
    "TodoCounts",
    "TodoPageGroup",
    "TodoStatus",
    "TodosByPageResponse",
    "todos_by_page",
]


class PageTodo(BaseModel):
    id: int
    text: str
    completed: bool


class TodoPageGroup(BaseModel):
    notebook_id: int
    notebook_uuid: str
    notebook_name: str
    full_path: str | None
    page_id: int
    page_number: int | None
    title: str | None
    written_on: date | None
    last_todo_at: datetime  # UTC; the database stores naive UTC
    todos: list[PageTodo]
    sent_to: list[str]

    @field_serializer("last_todo_at")
    def _serialize_last_todo_at(self, value: datetime) -> str:
        return _utc_z(value)


class TodoCounts(BaseModel):
    open: int
    done: int
    pages: int


class TodosByPageResponse(BaseModel):
    groups: list[TodoPageGroup]
    counts: TodoCounts
    next_cursor: str | None


# A written date is read from handwriting and can be anything. Outside this
# range (before 1990, or after tomorrow) it is ignored for ordering only; the
# response still carries the stored date.
_EARLIEST_WRITTEN_ON = date(1990, 1, 1)
_MAX_PAGE_ID = 2**31 - 1


def _naive_utc(value: datetime) -> datetime:
    if value.tzinfo is not None:
        return value.astimezone(UTC).replace(tzinfo=None)
    return value


def _sort_at(written_on: date | None, last_todo_at: datetime, latest_written_on: date) -> datetime:
    """Pages are ordered by the day written on, else by their newest todo."""
    if written_on is not None and _EARLIEST_WRITTEN_ON <= written_on <= latest_written_on:
        return datetime.combine(written_on, time.min)
    return _naive_utc(last_todo_at)


# This endpoint has its own cursor: the sort key can be any datetime (a todo's
# created_at), while the Stream's cursor rejects years before 1970.
def _encode_cursor(sort_at: datetime, page_id: int) -> str:
    return base64.urlsafe_b64encode(f"{sort_at.isoformat()}|{page_id}".encode()).decode()


def _decode_cursor(cursor: str) -> tuple[datetime, int]:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
        stamp, page_id_text = raw.split("|")
        sort_at = _naive_utc(datetime.fromisoformat(stamp))
        page_id = int(page_id_text)
    except (ValueError, OverflowError, UnicodeError, binascii.Error) as exc:
        raise InvalidCursor("Invalid cursor") from exc
    if not 1 <= page_id <= _MAX_PAGE_ID:
        raise InvalidCursor("Invalid cursor")
    return sort_at, page_id


def _wanted(status: TodoStatus, completed: bool) -> bool:
    return status == "all" or (status == "done") == completed


def todos_by_page(
    db: Session,
    user_id: int,
    *,
    status: TodoStatus,
    folder: str | None,
    limit: int,
    cursor: str | None,
) -> TodosByPageResponse:
    latest_written_on = datetime.now(UTC).date() + timedelta(days=1)
    after = _decode_cursor(cursor) if cursor is not None else None

    scope = [
        Todo.user_id == user_id,
        Notebook.user_id == user_id,
        Todo.removed_at.is_(None),
        Page.removed_at.is_(None),
        Notebook.deleted == False,  # noqa: E712
    ]
    if folder:
        scope.append(folder_notebook_filter(db, user_id, folder))

    # One row per page that has todos: the counts need all of them, so the
    # window is cut and sorted in Python below.
    rows = db.execute(
        select(
            Page.id.label("page_id"),
            Page.title,
            Page.written_on,
            func.max(Todo.page_number).label("page_number"),
            Notebook.id.label("notebook_id"),
            Notebook.notebook_uuid,
            Notebook.visible_name,
            Notebook.full_path,
            func.max(Todo.created_at).label("last_todo_at"),
            func.coalesce(func.sum(case((Todo.completed == False, 1), else_=0)), 0).label("open"),  # noqa: E712
            func.coalesce(func.sum(case((Todo.completed == True, 1), else_=0)), 0).label("done"),  # noqa: E712
        )
        .select_from(Todo)
        .join(Page, Page.id == Todo.page_id)
        .join(Notebook, Notebook.id == Page.notebook_id)
        .where(*scope)
        .group_by(
            Page.id,
            Page.title,
            Page.written_on,
            Notebook.id,
            Notebook.notebook_uuid,
            Notebook.visible_name,
            Notebook.full_path,
        )
    ).all()

    counts = TodoCounts(
        open=sum(r.open for r in rows),
        done=sum(r.done for r in rows),
        pages=len(rows),
    )

    keyed = [
        ((_sort_at(r.written_on, r.last_todo_at, latest_written_on), r.page_id), r)
        for r in rows
        if (r.open if status == "open" else r.done if status == "done" else r.open + r.done)
    ]
    # Keyset paging on a key that can change between requests (a new todo, a
    # re-transcribed date) may skip or repeat a group.
    keyed.sort(key=lambda item: item[0], reverse=True)
    if after is not None:
        keyed = [item for item in keyed if item[0] < after]
    window = keyed[:limit]
    next_cursor = None
    if len(keyed) > limit:
        last_sort_at, last_page_id = window[-1][0]
        next_cursor = _encode_cursor(last_sort_at, last_page_id)

    todos_by_page_id: dict[int, list[Todo]] = {}
    targets_by_todo: dict[str, set[str]] = {}
    if window:
        page_ids = [r.page_id for _, r in window]
        todos = db.execute(
            select(Todo.id, Todo.page_id, Todo.text, Todo.completed)
            .where(Todo.user_id == user_id, Todo.page_id.in_(page_ids), Todo.removed_at.is_(None))
            .order_by(Todo.id)
        ).all()
        for todo in todos:
            todos_by_page_id.setdefault(todo.page_id, []).append(todo)
        if todos:
            for item_id, target_name in db.execute(
                select(SyncRecord.item_id, SyncRecord.target_name).where(
                    SyncRecord.user_id == user_id,
                    SyncRecord.item_type == _TODO_ITEM_TYPE,
                    SyncRecord.status == "success",
                    SyncRecord.item_id.in_([str(t.id) for t in todos]),
                )
            ).all():
                targets_by_todo.setdefault(item_id, set()).add(target_name)

    groups = []
    for _, r in window:
        page_todos = todos_by_page_id.get(r.page_id, [])
        targets = {t for todo in page_todos for t in targets_by_todo.get(str(todo.id), ())}
        groups.append(
            TodoPageGroup(
                notebook_id=r.notebook_id,
                notebook_uuid=r.notebook_uuid,
                notebook_name=r.visible_name,
                full_path=r.full_path,
                page_id=r.page_id,
                page_number=r.page_number,
                title=r.title,
                written_on=r.written_on,
                last_todo_at=r.last_todo_at,
                todos=[
                    PageTodo(id=todo.id, text=todo.text, completed=todo.completed)
                    for todo in page_todos
                    if _wanted(status, todo.completed)
                ],
                sent_to=display_names(targets),
            )
        )
    return TodosByPageResponse(groups=groups, counts=counts, next_cursor=next_cursor)
