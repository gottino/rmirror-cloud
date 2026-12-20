"""The hourly reconcile: apply the remote done / open states a missed webhook left behind."""

import asyncio
import json
import time
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy.orm import sessionmaker

from app.models.notebook import Notebook
from app.models.sync_record import IntegrationConfig, SyncQueue, SyncRecord
from app.models.todo import Todo
from app.services import todo_reconcile
from app.services.fingerprinting import fingerprint_todo
from app.services.todo_reconcile import reconcile_all_todo_targets, reconcile_todo_states
from tests.conftest import create_user_with_quota

SINCE = datetime(2026, 12, 20, 10, 0, 0)


def _add_world(db, email="reconcile@example.com", ext_prefix="task"):
    user = create_user_with_quota(db, email=email)
    notebook = Notebook(
        notebook_uuid=f"nb-{email}", user_id=user.id, visible_name="Shopping", document_type="notebook"
    )
    db.add(notebook)
    db.commit()
    for target in ("todoist", "notion-todos"):
        db.add(IntegrationConfig(user_id=user.id, target_name=target, is_enabled=True, config_encrypted="x"))
    todos = []
    for n in (1, 2):
        todo = Todo(
            user_id=user.id, notebook_id=notebook.id, page_number=n,
            title=f"Todo {n}", text=f"Todo {n}", completed=False, confidence=0.9,
        )
        db.add(todo)
        db.commit()
        todos.append(todo)
        for target, ext in (("todoist", f"{ext_prefix}-{n}"), ("notion-todos", f"page-{ext_prefix}-{n}")):
            db.add(
                SyncRecord(
                    user_id=user.id, target_name=target, item_type="todo", item_id=str(todo.id),
                    content_hash=fingerprint_todo(
                        todo.text, False, notebook.notebook_uuid, todo.page_number, todo.date_extracted
                    ),
                    external_id=ext, status="success", synced_at=datetime.utcnow(),
                    notebook_uuid=notebook.notebook_uuid, page_number=todo.page_number,
                    metadata_json=json.dumps({"completed": False}),
                )
            )
    db.commit()
    return SimpleNamespace(user=user, notebook=notebook, todos=todos)


@pytest.fixture
def world(db):
    return _add_world(db)


@pytest.fixture(autouse=True)
def wake():
    with patch("app.services.todo_inbound.wake_sync_worker") as mock:
        yield mock


@pytest.fixture
def fake_target():
    target = MagicMock()
    target.remote_states = AsyncMock(return_value={})
    with patch.object(todo_reconcile, "_load_target", return_value=target):
        yield target


@pytest.mark.asyncio
async def test_reconcile_applies_only_differences(db, world, fake_target):
    fake_target.remote_states.return_value = {"task-1": True, "task-2": False, "unknown": True}
    assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 1
    db.refresh(world.todos[0])
    db.refresh(world.todos[1])
    assert world.todos[0].completed is True
    assert world.todos[1].completed is False
    fake_target.remote_states.assert_awaited_once_with(SINCE)


@pytest.mark.asyncio
async def test_task_missing_remotely_is_left_alone(db, world, fake_target):
    fake_target.remote_states.return_value = {}
    assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 0
    db.refresh(world.todos[0])
    assert world.todos[0].completed is False


@pytest.mark.asyncio
async def test_second_run_changes_nothing(db, world, fake_target):
    fake_target.remote_states.return_value = {"task-1": True}
    assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 1
    assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 0


@pytest.mark.asyncio
async def test_a_pending_push_to_another_target_does_not_block(db, world, fake_target):
    db.add(
        SyncQueue(
            user_id=world.user.id, item_type="todo", item_id=str(world.todos[0].id),
            content_hash="h", target_name="notion-todos", status="pending",
        )
    )
    db.commit()
    fake_target.remote_states.return_value = {"task-1": True}
    assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 1


@pytest.mark.asyncio
async def test_failed_push_means_the_old_remote_state_does_not_undo_the_local_tick(db, world, fake_target):
    # The user ticked todo 1 here; the push to Todoist failed, so its record is stale.
    world.todos[0].completed = True
    record = (
        db.query(SyncRecord)
        .filter(SyncRecord.target_name == "todoist", SyncRecord.item_id == str(world.todos[0].id))
        .one()
    )
    record.status = "failed"
    db.commit()
    fake_target.remote_states.return_value = {"task-1": False}
    assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 0
    db.refresh(world.todos[0])
    assert world.todos[0].completed is True


@pytest.mark.asyncio
async def test_a_record_with_an_old_hash_counts_as_not_in_sync(db, world, fake_target):
    world.todos[0].text = "Todo 1, edited"  # edited here, push not yet received
    db.commit()
    fake_target.remote_states.return_value = {"task-1": True}
    assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 0


@pytest.mark.asyncio
async def test_lookups_are_batched_not_per_task(db, world, fake_target):
    from sqlalchemy import event

    fake_target.remote_states.return_value = {f"x-{n}": True for n in range(40)} | {"task-1": False}
    statements = []
    engine = db.get_bind()

    def count(conn, cursor, statement, *a):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", count)
    try:
        assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 0
    finally:
        event.remove(engine, "before_cursor_execute", count)
    selects = [st for st in statements if st.lstrip().upper().startswith("SELECT")]
    assert len(selects) <= 6  # config, records, todos, notebooks; nothing per task


@pytest.mark.asyncio
async def test_a_truncated_read_is_applied_and_logged_once(db, world, fake_target, caplog):
    fake_target.truncated = True
    fake_target.remote_states.return_value = {"task-1": True}
    with caplog.at_level("WARNING"):
        assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 1
    assert len([r for r in caplog.records if "truncated" in r.getMessage()]) == 1


@pytest.mark.asyncio
async def test_record_of_another_user_is_not_applied(db, world, fake_target):
    other = _add_world(db, email="other@example.com", ext_prefix="theirs")
    fake_target.remote_states.return_value = {"theirs-1": True}
    assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 0
    db.refresh(other.todos[0])
    assert other.todos[0].completed is False


@pytest.mark.asyncio
async def test_one_bad_todo_does_not_stop_the_rest(db, world, fake_target):
    fake_target.remote_states.return_value = {"task-1": True, "task-2": True}
    real = todo_reconcile.apply_remote_completed
    calls = []

    def flaky(db_, record, completed, **kw):
        calls.append(record.external_id)
        if record.external_id == "task-1":
            raise RuntimeError("boom")
        return real(db_, record, completed, **kw)

    with patch.object(todo_reconcile, "apply_remote_completed", side_effect=flaky):
        assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 1
    assert calls == ["task-1", "task-2"]


@pytest.mark.asyncio
async def test_reconcile_without_a_usable_config_does_nothing(db, world):
    with patch.object(todo_reconcile, "_load_target", return_value=None):
        assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 0


# --- all users -------------------------------------------------------------


@pytest.fixture
def factory(db):
    return sessionmaker(autocommit=False, autoflush=False, bind=db.get_bind())


@pytest.mark.asyncio
async def test_one_users_failure_does_not_stop_the_others(db, world, factory):
    other = _add_world(db, email="second@example.com", ext_prefix="second")
    seen = []

    async def fake_reconcile(session, user_id, target_name, since):
        seen.append((user_id, target_name))
        if user_id == world.user.id:
            raise RuntimeError("429")
        return 1

    with patch.object(todo_reconcile, "reconcile_todo_states", fake_reconcile):
        changed = await reconcile_all_todo_targets(factory, now=SINCE, pause=0)

    # The failing user is not asked for a second target; the other user runs both.
    assert len([s for s in seen if s[0] == world.user.id]) == 1
    assert {(other.user.id, "todoist"), (other.user.id, "notion-todos")} <= set(seen)
    assert changed == 2


@pytest.mark.asyncio
async def test_since_is_two_hours_back_and_disabled_configs_are_skipped(db, world, factory):
    db.query(IntegrationConfig).filter(
        IntegrationConfig.user_id == world.user.id, IntegrationConfig.target_name == "notion-todos"
    ).update({"is_enabled": False})
    db.commit()
    mock = AsyncMock(return_value=0)
    with patch.object(todo_reconcile, "reconcile_todo_states", mock):
        await reconcile_all_todo_targets(factory, now=SINCE, pause=0)
    assert [c.args[2] for c in mock.await_args_list] == ["todoist"]
    assert mock.await_args_list[0].args[3] == SINCE - timedelta(hours=2)


# --- the worker's hourly step ----------------------------------------------


async def _start_worker_step(worker, run):
    with patch("app.services.todo_reconcile.reconcile_all_todo_targets", run):
        await worker._reconcile_todo_states()
        if worker._reconcile_task is not None:
            await asyncio.sleep(0.05)


@pytest.mark.asyncio
async def test_worker_starts_the_step_once_an_hour_as_its_own_task():
    from app.services.sync_worker import SyncWorker

    worker = SyncWorker()
    run = AsyncMock(return_value=0)
    await _start_worker_step(worker, run)  # first run is an hour after start-up
    assert run.await_count == 0
    worker._last_todo_reconcile = time.time() - 3601
    await _start_worker_step(worker, run)
    await _start_worker_step(worker, run)
    assert run.await_count == 1


@pytest.mark.asyncio
async def test_a_slow_reconcile_does_not_block_the_loop_nor_start_a_second_run():
    from app.services.sync_worker import SyncWorker

    worker = SyncWorker(poll_interval=0.01)
    release = asyncio.Event()
    started = []

    async def slow(*_a, **_k):
        started.append(1)
        await release.wait()
        return 0

    polls = []

    async def fake_pending(limit=10):
        polls.append(1)

    with patch("app.services.todo_reconcile.reconcile_all_todo_targets", slow), patch.object(
        worker, "_process_pending_items", fake_pending
    ), patch.object(worker, "_process_dirty_notebook_pdfs", AsyncMock()), patch.object(
        worker, "_process_pending_quota_pages", AsyncMock()
    ), patch.object(worker, "_purge_removed_pages", AsyncMock()), patch.object(
        worker, "_prune_sync_queue", MagicMock()
    ):
        worker._last_drip_check = time.time()
        worker._last_todo_reconcile = time.time() - 3601
        await worker.start()
        await asyncio.sleep(0.1)
        polls_while_running = len(polls)
        worker._last_todo_reconcile = time.time() - 3601  # a second hourly tick arrives
        await asyncio.sleep(0.1)
        assert len(started) == 1
        assert polls_while_running >= 2 and len(polls) > polls_while_running
        await worker.stop()  # during the run: ends cleanly
    assert worker._reconcile_task is None


@pytest.mark.asyncio
async def test_the_lock_is_taken_inside_the_task_and_not_claimed_means_no_run():
    from contextlib import contextmanager

    from app.services.sync_worker import SyncWorker

    worker = SyncWorker()
    run = AsyncMock(return_value=0)

    @contextmanager
    def not_claimed(*_a):
        yield False

    worker._last_todo_reconcile = time.time() - 3601
    with patch("app.jobs.process_pending_pages.advisory_claim", not_claimed):
        await _start_worker_step(worker, run)
    assert run.await_count == 0


@pytest.mark.asyncio
async def test_worker_step_survives_a_failing_reconcile():
    from app.services.sync_worker import SyncWorker

    worker = SyncWorker()
    worker._last_todo_reconcile = time.time() - 3601
    await _start_worker_step(worker, AsyncMock(side_effect=RuntimeError("x")))
    assert worker._reconcile_task.done() and worker._reconcile_task.exception() is None
    assert time.time() - worker._last_todo_reconcile < 5


def test_the_run_loop_calls_the_step():
    import inspect

    from app.services.sync_worker import SyncWorker

    assert "_reconcile_todo_states" in inspect.getsource(SyncWorker._run)


NOTION_UUID = "11111111-2222-3333-4444-555555555555"


@pytest.mark.asyncio
@pytest.mark.parametrize("reported", [NOTION_UUID, NOTION_UUID.replace("-", ""), NOTION_UUID.upper()])
async def test_notion_id_reported_with_or_without_dashes_matches_the_record(db, world, fake_target, reported):
    record = db.query(SyncRecord).filter_by(target_name="notion-todos", item_id=str(world.todos[0].id)).one()
    record.external_id = NOTION_UUID
    db.commit()
    fake_target.remote_states.return_value = {reported: True}
    assert await reconcile_todo_states(db, world.user.id, "notion-todos", SINCE) == 1
    db.refresh(world.todos[0])
    assert world.todos[0].completed is True


@pytest.mark.asyncio
async def test_todoist_ids_are_matched_exactly(db, world, fake_target):
    fake_target.remote_states.return_value = {"TASK-1": True}  # a different id from "task-1"
    assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 0
    db.refresh(world.todos[0])
    assert world.todos[0].completed is False


def test_the_external_id_lookups_leave_the_column_bare_so_the_index_can_be_used(db, world, fake_target):
    from sqlalchemy import event

    statements = []
    engine = db.get_bind()
    listener = lambda conn, cursor, statement, *a: statements.append(statement)
    event.listen(engine, "before_cursor_execute", listener)
    try:
        todo_reconcile._apply_states(db, world.user.id, "todoist", {"task-1": True})
        from app.services.todo_inbound import find_todo_record

        find_todo_record(db, "notion-todos", NOTION_UUID)
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    lookups = [s for s in statements if "sync_records" in s and "external_id" in s]
    assert lookups and not any("lower(sync_records.external_id)" in s.lower() for s in lookups)
