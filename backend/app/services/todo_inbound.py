"""Apply a todo's done / not done state that arrived from Todoist or Notion.

The webhooks and the reconcile job call these two functions. The incoming
value is a state, not an event: applying a state the todo already has changes
nothing and queues nothing, which is what stops our own writes from bouncing
back and forth between the targets.
"""

import json
import logging
import uuid
from datetime import datetime

from sqlalchemy.orm import Session

from app.integrations.registry import TODO
from app.models.notebook import Notebook
from app.models.sync_record import SyncRecord
from app.models.todo import Todo
from app.services.fingerprinting import fingerprint_todo
from app.services.sync_queue import enabled_todo_targets, queue_todo_sync
from app.services.sync_worker import wake_sync_worker

logger = logging.getLogger(__name__)


def _id_variants(external_id: str) -> list[str]:
    """The id as given, without dashes, and (for 32 hex digits) re-dashed 8-4-4-4-12."""
    bare = external_id.replace("-", "")
    variants = [external_id, bare]
    try:
        if len(bare) == 32:
            variants.append(str(uuid.UUID(bare)))
    except ValueError:
        pass
    return list(dict.fromkeys(variants))


def find_todo_record(db: Session, target_name: str, external_id: str) -> SyncRecord | None:
    """The todo sync record for this external id. Notion ids match with or without dashes."""
    return (
        db.query(SyncRecord)
        .filter(
            SyncRecord.target_name == target_name,
            SyncRecord.item_type == TODO,
            SyncRecord.external_id.in_(_id_variants(external_id)),
        )
        .first()
    )


def apply_remote_completed(
    db: Session, record: SyncRecord, completed: bool, *, requeue_sender: bool = False
) -> bool:
    """Set the todo behind ``record`` to ``completed`` and pass it on to the other target.

    Returns True when the todo's state changed. Nothing happens (False) when the
    todo is missing, belongs to another user than the record, is removed, or
    already has this state. The sender's record is brought up to date so the
    state is not sent back, unless ``requeue_sender`` is set. ``paper_completed``
    is never touched.
    """
    try:
        todo_id = int(record.item_id)
    except (TypeError, ValueError):
        return False
    todo = db.query(Todo).filter(Todo.id == todo_id).first()
    if todo is None or todo.user_id != record.user_id:
        return False
    if todo.removed_at is not None or bool(todo.completed) == completed:
        return False

    notebook_uuid = (
        db.query(Notebook.notebook_uuid).filter(Notebook.id == todo.notebook_id).scalar()
    )
    todo.completed = completed
    if not requeue_sender:
        record.content_hash = fingerprint_todo(
            todo.text, completed, notebook_uuid, todo.page_number, todo.date_extracted
        )
        record.metadata_json = json.dumps({"completed": completed})
        record.updated_at = datetime.utcnow()
    db.commit()

    targets = enabled_todo_targets(db, todo.user_id)
    if not requeue_sender:
        targets = [t for t in targets if t != record.target_name]
    if targets:
        queue_todo_sync(db, todo, notebook_uuid, targets)
        wake_sync_worker()
    return True
