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

from sqlalchemy import case
from sqlalchemy.orm import Session

from app.integrations.registry import TODO
from app.models.notebook import Notebook
from app.models.sync_record import SyncRecord
from app.models.todo import Todo
from app.services.fingerprinting import fingerprint_todo
from app.services.sync_queue import enabled_todo_targets, queue_todo_sync
from app.services.sync_worker import wake_sync_worker

logger = logging.getLogger(__name__)


def _id_variants(target_name: str, external_id: str) -> list[str]:
    """The exact values to look the id up by, so `idx_sync_target_external` serves the query.

    Todoist ids are case-sensitive: the id as given. Notion ids are UUIDs that the
    API and its webhooks give (and rMirror stores) lower case and dashed: the id
    lower-cased, without dashes, and re-dashed 8-4-4-4-12.
    """
    if target_name == "todoist":
        return [external_id]
    external_id = external_id.lower()
    bare = external_id.replace("-", "")
    variants = [external_id, bare]
    try:
        if len(bare) == 32:
            variants.append(str(uuid.UUID(bare)))
    except ValueError:
        pass
    return list(dict.fromkeys(variants))


def find_todo_record(db: Session, target_name: str, external_id: str) -> SyncRecord | None:
    """The todo sync record for this external id. Todoist ids match exactly; Notion ids
    match with or without dashes (stored lower case). With several records for one id, a successful one wins, then the lowest id."""
    return (
        db.query(SyncRecord)
        .filter(
            SyncRecord.target_name == target_name,
            SyncRecord.item_type == TODO,
            SyncRecord.external_id.in_(_id_variants(target_name, external_id)),
        )
        .order_by(case((SyncRecord.status == "success", 0), else_=1), SyncRecord.id)
        .first()
    )


def _merged_metadata(record: SyncRecord, completed: bool) -> str:
    try:
        meta = json.loads(record.metadata_json) if record.metadata_json else {}
    except ValueError:
        meta = {}
    if not isinstance(meta, dict):
        meta = {}
    meta["completed"] = completed
    return json.dumps(meta)


def record_is_in_sync(record: SyncRecord, todo: Todo, notebook_uuid: str | None) -> bool:
    """True when the target's record shows the todo as it is now (success, same fingerprint).

    False means rMirror holds a change this target has not received yet
    (pending, retrying or failed): the outbound sync owns it.
    """
    return record.status == "success" and record.content_hash == fingerprint_todo(
        todo.text, todo.completed, notebook_uuid, todo.page_number, todo.date_extracted
    )


def apply_remote_completed(
    db: Session, record: SyncRecord, completed: bool, *, requeue_sender: bool = False
) -> bool:
    """Set the todo behind ``record`` to ``completed`` and pass it on to the other target.

    Returns True when the todo's state changed. Nothing happens (False) when the
    todo is missing, belongs to another user than the record, is removed, or
    already has this state. The sender's record hash is advanced (so the state
    is not sent back) only when the record was in sync before this change and
    ``requeue_sender`` is not set; otherwise the sender is queued as well, so an
    unpushed edit is not lost. ``paper_completed`` is never touched. A failure
    while queueing is logged and swallowed: the state is already stored and the
    reconcile job repairs the other side.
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
    was_in_sync = record_is_in_sync(record, todo, notebook_uuid)
    todo.completed = completed
    queue_sender = requeue_sender or not was_in_sync
    record.metadata_json = _merged_metadata(record, completed)
    if not queue_sender:
        record.content_hash = fingerprint_todo(
            todo.text, completed, notebook_uuid, todo.page_number, todo.date_extracted
        )
        record.updated_at = datetime.utcnow()
    db.commit()

    # Read before the try: after a rollback these attributes are expired and
    # reading them would hit the database again (and raise on a broken connection).
    sender = record.target_name
    user_id = todo.user_id
    try:
        targets = enabled_todo_targets(db, user_id)
        if not queue_sender:
            targets = [t for t in targets if t != sender]
        if targets:
            queue_todo_sync(db, todo, notebook_uuid, targets)
            wake_sync_worker()
    except Exception as exc:
        db.rollback()
        logger.error(
            "Could not queue todo %s after a remote state change from %s: %s",
            todo_id,
            sender,
            type(exc).__name__,
        )
    return True
