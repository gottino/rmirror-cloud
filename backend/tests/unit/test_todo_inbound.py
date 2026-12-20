"""Tests for applying a completed state that arrived from Todoist or Notion."""

import json
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from app.models.notebook import Notebook
from app.models.sync_record import IntegrationConfig, SyncQueue, SyncRecord
from app.models.todo import Todo
from app.services.fingerprinting import fingerprint_todo
from app.services.todo_inbound import apply_remote_completed, find_todo_record
from tests.conftest import create_user_with_quota

NOTION_ID = "11111111-2222-3333-4444-555555555555"


def _add_world(db, email, todoist_id, notion_id):
    user = create_user_with_quota(db, email=email)
    notebook = Notebook(
        notebook_uuid=f"nb-{email}", user_id=user.id, visible_name="Shopping", document_type="notebook"
    )
    db.add(notebook)
    db.commit()
    for target in ("todoist", "notion-todos"):
        db.add(
            IntegrationConfig(
                user_id=user.id, target_name=target, is_enabled=True, config_encrypted="x"
            )
        )
    todo = Todo(
        user_id=user.id,
        notebook_id=notebook.id,
        page_number=3,
        title="Buy milk",
        text="Buy milk",
        completed=False,
        confidence=0.95,
    )
    db.add(todo)
    db.commit()
    for target, ext in (("todoist", todoist_id), ("notion-todos", notion_id)):
        db.add(
            SyncRecord(
                user_id=user.id,
                target_name=target,
                item_type="todo",
                item_id=str(todo.id),
                content_hash=fingerprint_todo(
                    todo.text, False, notebook.notebook_uuid, todo.page_number, todo.date_extracted
                ),
                external_id=ext,
                status="success",
                synced_at=datetime.utcnow(),
                notebook_uuid=notebook.notebook_uuid,
                page_number=todo.page_number,
                metadata_json=json.dumps({"completed": False}),
            )
        )
    db.commit()
    return SimpleNamespace(user=user, notebook=notebook, todo=todo)


@pytest.fixture
def world(db):
    return _add_world(db, "inbound@example.com", "task-1", NOTION_ID)


@pytest.fixture(autouse=True)
def wake():
    with patch("app.services.todo_inbound.wake_sync_worker") as mock:
        yield mock


def test_remote_completion_updates_todo_and_queues_other_target(db, world, wake):
    record = find_todo_record(db, "todoist", "task-1")
    assert apply_remote_completed(db, record, True) is True
    assert world.todo.completed is True
    queued = db.query(SyncQueue).filter_by(item_id=str(world.todo.id), status="pending").all()
    assert [q.target_name for q in queued] == ["notion-todos"]
    assert json.loads(record.metadata_json)["completed"] is True
    wake.assert_called_once()


def test_remote_reopen_is_applied_too(db, world):
    # Both targets were told "done"; the user then reopens it in Todoist.
    world.todo.completed = True
    other = find_todo_record(db, "notion-todos", NOTION_ID)
    other.content_hash = fingerprint_todo(
        world.todo.text, True, world.notebook.notebook_uuid, 3, world.todo.date_extracted
    )
    db.commit()
    record = find_todo_record(db, "todoist", "task-1")
    assert apply_remote_completed(db, record, False) is True
    assert world.todo.completed is False
    assert [q.target_name for q in db.query(SyncQueue)] == ["notion-todos"]


def test_echo_of_our_own_write_changes_nothing(db, world, wake):
    world.todo.completed = True
    db.commit()
    record = find_todo_record(db, "todoist", "task-1")
    assert apply_remote_completed(db, record, True) is False
    assert db.query(SyncQueue).count() == 0
    wake.assert_not_called()


def test_requeue_sender_also_queues_the_sender(db, world):
    record = find_todo_record(db, "notion-todos", "11111111222233334444555555555555")
    assert apply_remote_completed(db, record, True, requeue_sender=True) is True
    assert {q.target_name for q in db.query(SyncQueue)} == {"todoist", "notion-todos"}


def test_sender_is_not_queued_by_default(db, world):
    record = find_todo_record(db, "notion-todos", NOTION_ID)
    apply_remote_completed(db, record, True)
    assert [q.target_name for q in db.query(SyncQueue)] == ["todoist"]


def test_removed_todo_is_left_alone(db, world, wake):
    world.todo.removed_at = datetime.utcnow()
    db.commit()
    record = find_todo_record(db, "todoist", "task-1")
    assert apply_remote_completed(db, record, True) is False
    assert world.todo.completed is False
    assert db.query(SyncQueue).count() == 0
    wake.assert_not_called()


def test_missing_todo_is_left_alone(db, world):
    record = find_todo_record(db, "todoist", "task-1")
    record.item_id = "999999"
    db.commit()
    assert apply_remote_completed(db, record, True) is False


def test_unknown_external_id_finds_nothing(db, world):
    assert find_todo_record(db, "todoist", "nope") is None


def test_only_todo_records_are_found(db, world):
    record = find_todo_record(db, "todoist", "task-1")
    record.item_type = "page_text"
    db.commit()
    assert find_todo_record(db, "todoist", "task-1") is None


def test_notion_id_matches_without_dashes(db, world):
    assert find_todo_record(db, "notion-todos", "11111111222233334444555555555555") is not None


def test_notion_id_matches_with_dashes_when_stored_without(db):
    _add_world(db, "nodash@example.com", "task-9", "99999999888877776666555555555555")
    found = find_todo_record(db, "notion-todos", "99999999-8888-7777-6666-555555555555")
    assert found is not None


def test_never_touches_another_users_todo(db, world):
    other = _add_world(db, "other@example.com", "task-2", "aaaaaaaabbbbccccddddeeeeeeeeeeee")
    # A record of user A that points at user B's todo must not change it.
    record = find_todo_record(db, "todoist", "task-1")
    record.item_id = str(other.todo.id)
    db.commit()
    assert apply_remote_completed(db, record, True) is False
    assert other.todo.completed is False
    assert db.query(SyncQueue).count() == 0


@pytest.mark.parametrize("paper", [True, False])
def test_paper_completed_is_never_touched(db, world, paper):
    world.todo.paper_completed = paper
    db.commit()
    record = find_todo_record(db, "todoist", "task-1")
    apply_remote_completed(db, record, True)
    db.refresh(world.todo)
    assert world.todo.paper_completed is paper


def test_unpushed_edit_is_not_lost(db, world):
    from app.services.sync_queue import queue_todo_sync

    record = find_todo_record(db, "todoist", "task-1")
    old_hash = record.content_hash
    world.todo.text = "Buy oat milk"
    db.commit()
    queue_todo_sync(db, world.todo, world.notebook.notebook_uuid, ["todoist"])

    assert apply_remote_completed(db, record, True) is True
    assert record.content_hash == old_hash
    assert json.loads(record.metadata_json)["completed"] is True
    pending = {q.target_name for q in db.query(SyncQueue).filter_by(status="pending")}
    assert pending == {"todoist", "notion-todos"}
    row = db.query(SyncQueue).filter_by(target_name="todoist", status="pending").one()
    assert row.content_hash == fingerprint_todo(
        "Buy oat milk", True, world.notebook.notebook_uuid, 3, world.todo.date_extracted
    )


def test_queue_failure_still_reports_the_change(db, world, caplog):
    record = find_todo_record(db, "todoist", "task-1")
    with patch("app.services.todo_inbound.queue_todo_sync", side_effect=RuntimeError("boom Buy milk")):
        assert apply_remote_completed(db, record, True) is True
    db.refresh(world.todo)
    assert world.todo.completed is True
    assert "Buy milk" not in caplog.text
    assert "RuntimeError" in caplog.text


def test_metadata_is_merged_not_replaced(db, world):
    record = find_todo_record(db, "todoist", "task-1")
    record.metadata_json = json.dumps({"completed": False, "extra": 1})
    db.commit()
    apply_remote_completed(db, record, True)
    assert json.loads(record.metadata_json) == {"completed": True, "extra": 1}


def test_notion_id_matches_in_any_case(db, world):
    assert find_todo_record(db, "notion-todos", NOTION_ID.upper()) is not None


def test_several_records_prefer_success_then_lowest_id(db, world):
    first = find_todo_record(db, "todoist", "task-1")
    dup_failed = SyncRecord(
        user_id=first.user_id, target_name="todoist", item_type="todo", item_id=first.item_id,
        content_hash="x", external_id="task-1", status="failed",
    )
    db.add(dup_failed)
    db.commit()
    first.status = "failed"
    dup_ok = SyncRecord(
        user_id=first.user_id, target_name="todoist", item_type="todo", item_id=first.item_id,
        content_hash="x", external_id="task-1", status="success",
    )
    db.add(dup_ok)
    db.commit()
    assert find_todo_record(db, "todoist", "task-1").id == dup_ok.id


def test_todoist_ids_match_exactly_not_case_insensitively(db, world):
    # Todoist ids are mixed-case: "TASK-1" is a different task from "task-1".
    assert find_todo_record(db, "todoist", "TASK-1") is None
    assert find_todo_record(db, "todoist", "task-1") is not None


def test_notion_id_matches_dashed_and_undashed_lower_case(db, world):
    dashed = find_todo_record(db, "notion-todos", NOTION_ID)
    bare = find_todo_record(db, "notion-todos", NOTION_ID.replace("-", ""))
    assert dashed is not None and bare is not None and dashed.id == bare.id


def test_notion_id_in_upper_case_still_matches(db, world):
    assert find_todo_record(db, "notion-todos", NOTION_ID.upper()) is not None
