"""Hourly catch-up for todo status changes whose webhook was missed.

Reads the remote done / open states from Todoist and Notion and applies every
one that differs, through ``todo_inbound.apply_remote_completed`` (the only
place a remote state is applied). A todo the remote side does not report (deleted,
moved, archived, unreadable) is left alone, and so is a todo with a push still
queued: its local state is newer than the remote one.
"""

import asyncio
import logging
from datetime import datetime, timedelta
from typing import Callable

from sqlalchemy.orm import Session

from app.integrations.registry import TODO, create_target
from app.models.sync_record import IntegrationConfig, SyncQueue
from app.models.todo import Todo
from app.services.todo_inbound import apply_remote_completed, find_todo_record

logger = logging.getLogger(__name__)

TODO_RECONCILE_INTERVAL_SECONDS = 3600
# One PostgreSQL advisory lock for the whole job, so one process runs it at a time.
TODO_RECONCILE_LOCK_CLASS = 0x54445243
RECONCILE_TARGETS = ("todoist", "notion-todos")
# Look back further than the interval, so a run that was late still overlaps the last one.
LOOKBACK = timedelta(hours=2)
# Pause between users: be gentle with the provider APIs.
PAUSE_BETWEEN_USERS_SECONDS = 0.5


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


def _has_unsent_change(db: Session, todo_id: int) -> bool:
    return (
        db.query(SyncQueue.id)
        .filter(
            SyncQueue.item_type == TODO,
            SyncQueue.item_id == str(todo_id),
            SyncQueue.status.in_(("pending", "processing")),
        )
        .first()
        is not None
    )


async def reconcile_todo_states(db: Session, user_id: int, target_name: str, since: datetime) -> int:
    """Apply every remote state that differs. Returns how many todos changed.

    Raises whatever the target raises when it cannot read the remote states
    (rate limit included); the caller ends that user's run.
    """
    target = _load_target(db, user_id, target_name)
    if target is None:
        return 0
    states = await target.remote_states(since)

    changed = 0
    for external_id, completed in states.items():
        try:
            record = find_todo_record(db, target_name, external_id)
            if record is None or record.user_id != user_id:
                continue
            try:
                todo_id = int(record.item_id)
            except (TypeError, ValueError):
                continue
            todo = db.query(Todo).filter(Todo.id == todo_id).first()
            if todo is None or bool(todo.completed) == completed:
                continue
            if _has_unsent_change(db, todo_id):
                continue
            if apply_remote_completed(db, record, completed):
                changed += 1
        except Exception as exc:
            db.rollback()
            logger.error("Todo reconcile could not apply one %s state: %s", target_name, type(exc).__name__)
    return changed


async def reconcile_all_todo_targets(
    session_factory: Callable[[], Session],
    now: datetime | None = None,
    pause: float = PAUSE_BETWEEN_USERS_SECONDS,
) -> int:
    """Reconcile every user with an enabled Todoist / Notion todo integration.

    Each user runs in its own session and its own try/except: a failure (a 429
    included) ends that user's run for this pass and never the others.
    """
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
