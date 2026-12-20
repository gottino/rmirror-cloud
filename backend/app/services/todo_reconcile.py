"""Hourly catch-up for todo status changes whose webhook was missed.

Reads the remote done / open states from Todoist and Notion and applies every
one that differs, through ``todo_inbound.apply_remote_completed`` (the only
place a remote state is applied). A todo the remote side does not report (deleted,
moved, archived, unreadable) is left alone, and so is a todo whose record for
that target is not in sync (a push is pending, retrying or failed): rMirror's
state is newer than the remote one and the outbound sync owns it.
"""

import asyncio
import logging
from datetime import datetime, timedelta
from typing import Callable

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.integrations.registry import TODO, create_target
from app.models.notebook import Notebook
from app.models.sync_record import IntegrationConfig, SyncRecord
from app.models.todo import Todo
from app.services.todo_inbound import _id_variants, apply_remote_completed, record_is_in_sync

logger = logging.getLogger(__name__)

TODO_RECONCILE_INTERVAL_SECONDS = 3600
# One PostgreSQL advisory lock for the whole job, so one process runs it at a time.
TODO_RECONCILE_LOCK_CLASS = 0x54445243
RECONCILE_TARGETS = ("todoist", "notion-todos")
# Look back further than the interval, so a run that was late still overlaps the last one.
LOOKBACK = timedelta(hours=2)
# Pause between users: be gentle with the provider APIs.
PAUSE_BETWEEN_USERS_SECONDS = 0.5
# Ids per IN (...) query (SQLite allows 999 variables; an id has up to 3 variants)
LOOKUP_CHUNK = 250


def _load_target(db: Session, user_id: int, target_name: str):
    """The user's enabled target, or None when it is missing or its config cannot be decrypted."""
    config = (
        db.query(IntegrationConfig)
        .filter(
            IntegrationConfig.user_id == user_id,
            IntegrationConfig.target_name == target_name,
            IntegrationConfig.is_enabled == True,  # noqa: E712
        )
        .first()
    )
    if config is None:
        return None
    values = config.get_config_or_none()
    if values is None:
        return None
    return create_target(target_name, values)


def _chunks(items: list, size: int = LOOKUP_CHUNK):
    for start in range(0, len(items), size):
        yield items[start : start + size]


def _apply_states(db: Session, user_id: int, target_name: str, states: dict[str, bool]) -> int:
    """Apply the remote states that differ; blocking database work (run it off the event loop).

    Records and todos are looked up in batches, not per task. A state is applied
    only when this target's record is in sync with the todo as it is now: if it
    is not (a push is pending, retrying or failed), rMirror holds a change the
    target has not received, and the outbound sync owns it.
    """
    wanted: dict[str, str] = {}  # lower-case id variant -> the id as the remote reported it
    for external_id in states:
        for variant in _id_variants(external_id):
            wanted.setdefault(variant, external_id)

    records: dict[str, SyncRecord] = {}  # remote id -> the preferred record
    variants = list(wanted)
    for chunk in _chunks(variants):
        rows = (
            db.query(SyncRecord)
            .filter(
                SyncRecord.target_name == target_name,
                SyncRecord.item_type == TODO,
                SyncRecord.user_id == user_id,
                func.lower(SyncRecord.external_id).in_(chunk),
            )
            .all()
        )
        for record in rows:
            external_id = wanted.get((record.external_id or "").lower())
            if external_id is None:
                continue
            best = records.get(external_id)
            # same preference as find_todo_record: a successful record, then the lowest id
            if best is None or (record.status != "success", record.id) < (best.status != "success", best.id):
                records[external_id] = record

    todo_ids = []
    for record in records.values():
        try:
            todo_ids.append(int(record.item_id))
        except (TypeError, ValueError):
            pass
    todos: dict[int, Todo] = {}
    for chunk in _chunks(todo_ids):
        for todo in db.query(Todo).filter(Todo.id.in_(chunk), Todo.user_id == user_id).all():
            todos[todo.id] = todo
    notebook_ids = list({t.notebook_id for t in todos.values()})
    notebook_uuids: dict[int, str] = {}
    for chunk in _chunks(notebook_ids):
        for nb_id, nb_uuid in db.query(Notebook.id, Notebook.notebook_uuid).filter(Notebook.id.in_(chunk)):
            notebook_uuids[nb_id] = nb_uuid

    changed = 0
    for external_id, completed in states.items():
        record = records.get(external_id)
        if record is None:
            continue
        try:
            todo = todos.get(int(record.item_id))
            if todo is None or bool(todo.completed) == completed:
                continue
            if not record_is_in_sync(record, todo, notebook_uuids.get(todo.notebook_id)):
                continue
            if apply_remote_completed(db, record, completed):
                changed += 1
        except Exception as exc:
            db.rollback()
            logger.error("Todo reconcile could not apply one %s state: %s", target_name, type(exc).__name__)
    return changed


async def reconcile_todo_states(db: Session, user_id: int, target_name: str, since: datetime) -> int:
    """Apply every remote state that differs. Returns how many todos changed.

    Raises whatever the target raises when it cannot read the remote states
    (rate limit included); the caller ends that user's run. Database work runs
    on a worker thread, the provider read on the event loop / its own thread.
    """
    target = await asyncio.to_thread(_load_target, db, user_id, target_name)
    if target is None:
        return 0
    states = await target.remote_states(since)
    if getattr(target, "truncated", False) is True:
        logger.warning("Todo reconcile read a truncated list for user %s (%s)", user_id, target_name)
    if not states:
        return 0
    return await asyncio.to_thread(_apply_states, db, user_id, target_name, states)


async def reconcile_all_todo_targets(
    session_factory: Callable[[], Session],
    now: datetime | None = None,
    pause: float = PAUSE_BETWEEN_USERS_SECONDS,
) -> int:
    """Reconcile every user with an enabled Todoist / Notion todo integration.

    Each user runs in its own session and its own try/except: a failure (a 429
    included) ends that user's run for this pass and never the others.
    """
    # utcnow() is naive but is UTC; the targets treat a naive datetime as UTC.
    now = now or datetime.utcnow()
    since = now - LOOKBACK

    db = session_factory()
    try:
        rows = (
            db.query(IntegrationConfig.user_id, IntegrationConfig.target_name)
            .filter(
                IntegrationConfig.is_enabled == True,  # noqa: E712
                IntegrationConfig.target_name.in_(RECONCILE_TARGETS),
            )
            .order_by(IntegrationConfig.user_id, IntegrationConfig.target_name)
            .all()
        )
    finally:
        db.close()

    targets_by_user: dict[int, list[str]] = {}
    for user_id, target_name in rows:
        targets_by_user.setdefault(user_id, []).append(target_name)

    total = 0
    for index, (user_id, targets) in enumerate(targets_by_user.items()):
        if index and pause:
            await asyncio.sleep(pause)
        session = session_factory()
        try:
            for target_name in targets:
                total += await reconcile_todo_states(session, user_id, target_name, since)
        except Exception as exc:
            session.rollback()
            logger.warning("Todo reconcile ended for user %s: %s", user_id, type(exc).__name__)
        finally:
            session.close()
    return total
