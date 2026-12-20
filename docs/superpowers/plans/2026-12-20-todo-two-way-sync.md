# Two-way Todo Status Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Done / not done of a todo is the same in rMirror, Todoist and Notion within seconds of a change in any of them.

**Architecture:** Todoist and Notion call two new signature-verified webhook endpoints. A small service maps the external id to the todo through `sync_records`, applies the state if it differs, and queues the todo for the other target through the existing `sync_queue`. The sync worker is woken on enqueue instead of waiting for its poll. Notion's status is written only when done-ness differs, so "In progress" survives.

**Tech Stack:** FastAPI, SQLAlchemy, Alembic, httpx, notion-client, pytest (SQLite test DB). Backend only.

**Spec:** `docs/superpowers/specs/2026-12-20-todo-two-way-sync-design.md`

## Global Constraints

- All commands run from `backend/` with `poetry run` (`pytest`, `alembic`, `ruff`). Never bare `alembic`.
- Before every commit: `poetry run ruff check .` and `poetry run pytest -x -q --ignore=test_notion_properties.py`.
- Blocking SDK calls inside `async def` (the Notion SDK) go through `run_off_loop` from `app/utils/concurrency.py`.
- Close SQLAlchemy sessions in `finally` blocks in worker code.
- Secrets are never logged, never committed, never written to files other than the server's `.env`.
- Webhook routes take no login. They must reject a request whose signature does not verify, and must refuse to run (HTTP 503) when their secret is not configured.
- Branch from `origin/main`. The checkout in `~/Documents/Development/rmirror-cloud` was 108 commits behind it on 2026-12-20; names in this plan were checked against `origin/main`.
- Work in a worktree under `~/Code/`, on a branch, as a draft PR. Do not merge. Do not deploy. Commit with the personal (gmail) git identity.
- No changes to nginx, docker, certbot or the production database outside Alembic migrations. The routes sit under the existing `/api/v1` prefix (the Clerk webhook is already at `/api/v1/webhooks/clerk`).
- Update `CLAUDE.md` (root) in the task that changes how the system works (Task 7).

## Review Focus

1. Our own write comes back as a webhook with the state we already have: nothing changes and no queue row is created (Task 3).
2. A todo ticked on paper, reopened in Todoist, page transcribed again: it stays open (Task 2).
3. A Notion todo set to "In progress" gets a text update from rMirror: the status is still "In progress" (Task 4).
4. A webhook with a wrong or missing signature, or arriving when the secret is unset: rejected, nothing changes (Tasks 5 and 6).
5. A webhook for a task or page rMirror never created, or for a todo removed in rMirror: HTTP 200, nothing changes (Tasks 3, 5 and 6).

## File Structure

| File | Responsibility |
|---|---|
| `app/services/sync_worker.py` (modify) | wake-up event for the worker loop; hourly reconcile hook |
| `app/models/todo.py`, `app/processors/todo_extractor.py` (modify) | `paper_completed` and the "box changed" rule |
| `app/models/sync_record.py` (modify) | index on (`target_name`, `external_id`) |
| `alembic/versions/<new>_todo_two_way_sync.py` (create) | the column and the index |
| `app/services/todo_inbound.py` (create) | apply a remote done / not done to a todo and pass it on |
| `app/integrations/notion_todos_sync.py` (modify) | status written only on a done-ness difference; `read_completed` |
| `app/api/webhooks/todoist.py`, `app/api/webhooks/notion.py` (create) | the two endpoints |
| `app/services/todo_reconcile.py` (create) | periodic comparison for missed events |
| `app/config.py`, `.env.example`, `app/api/__init__.py` (modify) | setting and route registration |

---

### Task 1: Wake the sync worker when a todo is queued

**Files:**
- Modify: `app/services/sync_worker.py` (`SyncWorker.__init__`, `SyncWorker._run`, module bottom)
- Modify: `app/api/todos.py` (the `PATCH /{todo_id}` handler, after `queue_todo_sync`)
- Test: `tests/unit/test_sync_worker_wake.py` (create)

**Interfaces:**
- Produces: `SyncWorker.wake() -> None`; module function `wake_sync_worker() -> None` in `app/services/sync_worker.py` (does nothing when no worker is running).

- [ ] **Step 1: Write the failing tests**

```python
async def test_wake_ends_the_poll_wait_early():
    worker = SyncWorker(poll_interval=30)
    calls = []
    async def fake_pending(limit=10):
        calls.append(time.monotonic())
    with patch.object(worker, "_process_pending_items", fake_pending), \
         patch.object(worker, "_process_dirty_notebook_pdfs", AsyncMock()), \
         patch.object(worker, "_process_pending_quota_pages", AsyncMock()), \
         patch.object(worker, "_purge_removed_pages", AsyncMock()), \
         patch.object(worker, "_prune_sync_queue", MagicMock()):
        worker._last_drip_check = time.time()
        await worker.start()
        await asyncio.sleep(0.05)
        worker.wake()
        await asyncio.sleep(0.05)
        await worker.stop()
    assert len(calls) == 2

def test_wake_sync_worker_without_a_worker_does_nothing():
    with patch("app.services.sync_worker._worker", None):
        wake_sync_worker()  # must not raise
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_sync_worker_wake.py -v`
Expected: FAIL, `SyncWorker` has no attribute `wake`.

- [ ] **Step 3: Implement**

`SyncWorker.__init__` creates `self._wake = asyncio.Event()`. In `_run`, both `await asyncio.sleep(self.poll_interval)` calls become a wait on `self._wake` with `timeout=self.poll_interval` (a timeout is the normal case, not an error), followed by `self._wake.clear()`. `wake()` sets the event. `wake_sync_worker()` calls `_worker.wake()` when `_worker` is not None. In `app/api/todos.py`, call `wake_sync_worker()` right after `queue_todo_sync(...)` in the PATCH handler. Each uvicorn process has its own worker, and `wake` reaches only the one in the process that handled the request; that is enough, because any worker can claim the row (`FOR UPDATE SKIP LOCKED`).

- [ ] **Step 4: Run the tests**

Run: `poetry run pytest tests/unit/test_sync_worker_wake.py tests/unit/test_sync_worker.py tests/test_sync_worker_todos.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/services/sync_worker.py app/api/todos.py tests/unit/test_sync_worker_wake.py
git commit -m "feat(sync): wake the sync worker when a todo is queued"
```

---

### Task 2: Paper completes a todo only when its box changes

**Files:**
- Modify: `app/models/todo.py` (new column after `completed`)
- Modify: `app/models/sync_record.py` (`SyncRecord.__table_args__`)
- Create: `alembic/versions/<rev>_todo_two_way_sync.py` (`down_revision = "a9d4e2f7c1b3"`, the Phase 2 page-title migration, which is built first; confirm with `poetry run alembic heads`)
- Modify: `app/processors/todo_extractor.py` (`extract_page_todos`: the `Todo(...)` constructor and the `if candidate.completed and not todo.completed` block; update the docstring bullet about checked boxes)
- Test: `tests/unit/test_todo_pipeline.py` (add tests; reuse that file's existing helpers for creating a page with OCR text)

**Interfaces:**
- Produces: `Todo.paper_completed: Mapped[bool | None]` (what the page last showed; NULL = never extracted since the migration). Index `idx_sync_target_external` on `sync_records (target_name, external_id)`, used by Task 3.

- [ ] **Step 1: Write the failing tests**

```python
def test_reopened_todo_stays_open_when_page_is_transcribed_again(db, ...):
    # page text "- [x] Call Marta"; first extraction
    todo = only_todo(db)
    assert todo.completed is True and todo.paper_completed is True
    todo.completed = False          # reopened in Todoist / Notion / dashboard
    db.commit()
    extract_page_todos(db, page, user.id, force_reprocess=True)
    assert only_todo(db).completed is False

def test_tick_on_paper_completes_an_open_todo(db, ...):
    # "- [ ] Call Marta" extracted, then page text becomes "- [x] Call Marta"
    assert todo.paper_completed is False
    extract_page_todos(db, page, user.id, force_reprocess=True)
    assert only_todo(db).completed is True and only_todo(db).paper_completed is True

def test_unticked_box_never_reopens(db, ...):
    # "- [x] ..." extracted, then page text becomes "- [ ] ..."
    assert only_todo(db).completed is True and only_todo(db).paper_completed is False
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_todo_pipeline.py -v -k "paper or reopened or unticked"`
Expected: FAIL, `Todo` has no attribute `paper_completed`.

- [ ] **Step 3: Migration and models**

Migration `upgrade`: add `todos.paper_completed` (Boolean, nullable); backfill `UPDATE todos SET paper_completed = completed`; create index `idx_sync_target_external` on `sync_records (target_name, external_id)`. `downgrade` drops both. Add the column to `Todo` and the index to `SyncRecord.__table_args__`.

- [ ] **Step 4: Extraction rule**

New todo: `paper_completed=candidate.completed`. Matched todo: complete it only when `candidate.completed and todo.paper_completed is not True and not todo.completed`; then always set `todo.paper_completed = candidate.completed` (this alone does not make the todo `dirty`).

- [ ] **Step 5: Run migration and tests**

Run: `poetry run alembic upgrade head && poetry run pytest tests/unit/test_todo_pipeline.py tests/unit/test_migration_sync_page_uuid_index.py -v`
Expected: migration applies on local SQLite; PASS.

- [ ] **Step 6: Commit**

```bash
git add app/models/todo.py app/models/sync_record.py app/processors/todo_extractor.py alembic/versions tests/unit/test_todo_pipeline.py
git commit -m "feat(todos): paper completes a todo only when its box changes"
```

---

### Task 3: Apply a remote done / not done and pass it on

**Files:**
- Create: `app/services/todo_inbound.py`
- Test: `tests/unit/test_todo_inbound.py` (create; build user, notebook, todo, two `IntegrationConfig` rows and `SyncRecord` rows the way the `setup` fixture in `tests/test_sync_worker_todos.py` does)

**Interfaces:**
- Consumes: `queue_todo_sync(db, todo, notebook_uuid, target_names=None, priority=2)` and `enabled_todo_targets(db, user_id)` from `app/services/sync_queue.py`; `fingerprint_todo(text, completed, notebook_uuid, page_number, date_written)` (pass `todo.date_extracted`, as `queue_todo_sync` does) from `app/services/fingerprinting.py`; `wake_sync_worker()` from Task 1.
- Produces:

```python
def find_todo_record(db: Session, target_name: str, external_id: str) -> SyncRecord | None:
    """The todo sync record for this external id. Notion ids match with or without dashes."""

def apply_remote_completed(
    db: Session, record: SyncRecord, completed: bool, *, requeue_sender: bool = False
) -> bool:
    """Returns True when the todo's state changed."""
```

- [ ] **Step 1: Write the failing tests**

```python
def test_remote_completion_updates_todo_and_queues_other_target(db, world):
    record = find_todo_record(db, "todoist", "task-1")
    assert apply_remote_completed(db, record, True) is True
    assert world.todo.completed is True
    queued = db.query(SyncQueue).filter_by(item_id=str(world.todo.id), status="pending").all()
    assert [q.target_name for q in queued] == ["notion-todos"]
    assert json.loads(record.metadata_json)["completed"] is True

def test_echo_of_our_own_write_changes_nothing(db, world):
    world.todo.completed = True; db.commit()
    record = find_todo_record(db, "todoist", "task-1")
    assert apply_remote_completed(db, record, True) is False
    assert db.query(SyncQueue).count() == 0

def test_requeue_sender_also_queues_the_sender(db, world):
    record = find_todo_record(db, "notion-todos", "page-1")
    apply_remote_completed(db, record, True, requeue_sender=True)
    assert {q.target_name for q in db.query(SyncQueue)} == {"todoist", "notion-todos"}

def test_removed_todo_is_left_alone(db, world):
    world.todo.removed_at = datetime.utcnow(); db.commit()
    record = find_todo_record(db, "todoist", "task-1")
    assert apply_remote_completed(db, record, True) is False
    assert world.todo.completed is False

def test_unknown_external_id_finds_nothing(db, world):
    assert find_todo_record(db, "todoist", "nope") is None

def test_notion_id_matches_without_dashes(db, world):
    # record.external_id "11111111-2222-3333-4444-555555555555"
    assert find_todo_record(db, "notion-todos", "11111111222233334444555555555555") is not None
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_todo_inbound.py -v`
Expected: FAIL, module `app.services.todo_inbound` not found.

- [ ] **Step 3: Implement `app/services/todo_inbound.py`**

`find_todo_record` filters `SyncRecord` on `target_name`, `item_type == 'todo'` and `external_id` in (the id as given, the id with dashes removed, the 32-hex id re-dashed 8-4-4-4-12).

`apply_remote_completed`: load the `Todo` by `int(record.item_id)`; return False if missing, removed, or `todo.completed == completed`. Otherwise set `todo.completed`. Unless `requeue_sender`, bring the sender's record up to date (`content_hash = fingerprint_todo(...)` with the new state, `metadata_json = {"completed": completed}`), so `queue_sync` queues nothing back to it. Commit, then `queue_todo_sync` for `enabled_todo_targets(...)` minus the sender (all of them when `requeue_sender`), then `wake_sync_worker()`. It never sets `paper_completed`.

- [ ] **Step 4: Run the tests**

Run: `poetry run pytest tests/unit/test_todo_inbound.py tests/unit/test_sync_queue.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/services/todo_inbound.py tests/unit/test_todo_inbound.py
git commit -m "feat(todos): apply a remote completed state and pass it to the other target"
```

---

### Task 4: Notion keeps its own status ("In progress" survives)

**Files:**
- Modify: `app/integrations/notion_todos_sync.py` (`update_item`; new `read_completed`; new private helpers)
- Test: `tests/unit/test_notion_todos_sync.py` (add tests; the file already fakes `self.client`)

**Interfaces:**
- Produces, on `NotionTodosSyncTarget`:

```python
async def read_completed(self, page_id: str, changed_property_ids: list[str] | None = None) -> bool | None:
    """Done-ness of a Notion todo page. None when the page is archived, in trash or unreadable."""
```

Rules (spec, decision 4). `status_done(page)`: with a `Status` property of type `status`, True when its option belongs to the group named "Complete" in the data source schema (`properties.Status.status.groups`); with a `Workflow` select, True when the option is named "Done"; None when the page has neither. `read_completed`: if `status_done` is None, return the `Completed` checkbox. If checkbox and status agree, return that. If they disagree, the property whose id is in `changed_property_ids` decides; when both or neither are listed, the status decides.

- [ ] **Step 1: Write the failing tests**

```python
async def test_update_of_open_todo_leaves_in_progress_alone(target, fake_client):
    fake_client.page(status="In progress", completed=False)
    await target.update_item("page-1", todo_item(completed=False, text="new text"))
    sent = fake_client.pages.update.call_args.kwargs["properties"]
    assert "Status" not in sent and sent["Completed"] == {"checkbox": False}

async def test_completing_sets_status_done(target, fake_client):
    fake_client.page(status="In progress", completed=False)
    await target.update_item("page-1", todo_item(completed=True))
    assert fake_client.pages.update.call_args.kwargs["properties"]["Status"] == {"status": {"name": "Done"}}

async def test_reopening_sets_status_not_started(target, fake_client):
    fake_client.page(status="Done", completed=True)
    await target.update_item("page-1", todo_item(completed=False))
    assert fake_client.pages.update.call_args.kwargs["properties"]["Status"] == {"status": {"name": "Not started"}}

async def test_custom_status_in_complete_group_counts_as_done(target, fake_client):
    fake_client.schema(groups={"Complete": ["Shipped"], "In progress": ["Doing"], "To-do": ["Backlog"]})
    fake_client.page(status="Shipped", completed=False)
    assert await target.read_completed("page-1") is True
    await target.update_item("page-1", todo_item(completed=True))
    assert "Status" not in fake_client.pages.update.call_args.kwargs["properties"]

async def test_checkbox_decides_when_it_is_the_changed_property(target, fake_client):
    fake_client.page(status="In progress", completed=True, ids={"Completed": "abc", "Status": "xyz"})
    assert await target.read_completed("page-1", ["abc"]) is True

async def test_read_completed_of_trashed_page_is_none(target, fake_client):
    fake_client.page(in_trash=True)
    assert await target.read_completed("page-1") is None
```

Also add the same first three tests for a `Workflow` select database (`use_status_property=False`).

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_notion_todos_sync.py -v`
Expected: the new tests FAIL (`Status` is sent on every update; `read_completed` missing).

- [ ] **Step 3: Implement**

`update_item` retrieves the page before writing and adds `Status` / `Workflow` to `properties` only when `status_done(page)` differs from `is_completed`. Value for done: the option named "Done" if the schema has one, else the first option of the "Complete" group. Value for open: "Not started" if present, else the first option of the "To-do" group. The data source schema is fetched once per target instance. `sync_item` (create) is unchanged. All SDK calls stay behind `run_off_loop`, as the existing methods are.

- [ ] **Step 4: Run the tests**

Run: `poetry run pytest tests/unit/test_notion_todos_sync.py tests/test_sync_worker_todos.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/integrations/notion_todos_sync.py tests/unit/test_notion_todos_sync.py
git commit -m "fix(notion-todos): write the status only when done-ness differs"
```

---

### Task 5: Todoist webhook

**Files:**
- Create: `app/api/webhooks/todoist.py`
- Modify: `app/api/__init__.py` (register next to the Clerk webhook: prefix `/webhooks/todoist`, tag `webhooks`)
- Test: `tests/unit/test_todoist_webhook.py` (create; use FastAPI `TestClient` with the `db` override the other API tests use, e.g. `tests/unit/test_clerk_webhook_terms.py`)

**Interfaces:**
- Consumes: `find_todo_record`, `apply_remote_completed` (Task 3); `settings.todoist_client_secret`.
- Produces: `POST /api/v1/webhooks/todoist`.

Request: header `X-Todoist-Hmac-SHA256` = base64 of HMAC-SHA256 over the raw body, keyed with the Todoist app's client secret. Body: `{"event_name": "item:completed" | "item:uncompleted" | ..., "event_data": {"id": "<task id>", ...}}`.

- [ ] **Step 1: Write the failing tests**

```python
def test_completed_event_completes_the_todo(client, world, signed):
    r = client.post(URL, **signed({"event_name": "item:completed", "event_data": {"id": "task-1"}}))
    assert r.status_code == 200 and world.todo_completed() is True

def test_uncompleted_event_reopens_the_todo(client, world, signed): ...   # -> False

def test_bad_signature_is_rejected(client, world):
    r = client.post(URL, content=b'{"event_name":"item:completed","event_data":{"id":"task-1"}}',
                    headers={"X-Todoist-Hmac-SHA256": "bm9wZQ=="})
    assert r.status_code == 401 and world.todo_completed() is False

def test_missing_signature_is_rejected(client, world): ...               # 401

def test_unset_secret_refuses(client, world, signed, monkeypatch):       # todoist_client_secret None
    assert r.status_code == 503

def test_unknown_task_is_accepted_and_ignored(client, signed):           # id "nope" -> 200
def test_other_events_are_ignored(client, world, signed):                # "item:updated" -> 200, unchanged
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_todoist_webhook.py -v`
Expected: FAIL with 404.

- [ ] **Step 3: Implement the route**

Read the raw body before parsing; compare digests with `hmac.compare_digest`. Order: 503 if the secret is unset, 401 on a bad or missing signature, then parse. `item:completed` → True, `item:uncompleted` → False, anything else → `{"ok": true}`. Look up with `find_todo_record(db, "todoist", str(event_data["id"]))`; when found, `apply_remote_completed(db, record, completed)`. Always answer 200 once the signature is good. The router has no auth dependency. Log the event name and whether a todo changed; never the body or the signature.

- [ ] **Step 4: Run the tests**

Run: `poetry run pytest tests/unit/test_todoist_webhook.py tests/unit/test_agent_token_scope.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/api/webhooks/todoist.py app/api/__init__.py tests/unit/test_todoist_webhook.py
git commit -m "feat(todoist): receive completed and reopened tasks by webhook"
```

---

### Task 6: Notion webhook

**Files:**
- Create: `app/api/webhooks/notion.py`
- Modify: `app/config.py` (`notion_webhook_verification_token: Optional[str] = None`, next to the Notion OAuth settings)
- Modify: `.env.example` (`NOTION_WEBHOOK_VERIFICATION_TOKEN=`; `tests/test_env_example.py` and `tests/test_check_config.py` check this file, keep them green)
- Modify: `app/api/__init__.py` (prefix `/webhooks/notion`)
- Modify: `app/api/admin.py` (one route, below)
- Test: `tests/unit/test_notion_webhook.py` (create)

**Interfaces:**
- Consumes: `find_todo_record`, `apply_remote_completed` (Task 3); `NotionTodosSyncTarget.read_completed` (Task 4); `create_target(target_name, config_dict)` from `app/integrations/registry.py`; `IntegrationConfig.get_config()`.
- Produces: `POST /api/v1/webhooks/notion`; `GET /api/v1/admin/notion-webhook-token`.

Request: header `X-Notion-Signature` = `sha256=` + hex HMAC-SHA256 over the raw body, keyed with the verification token. Body: `{"type": "page.properties_updated", "entity": {"id": "<page id>", "type": "page"}, "data": {"updated_properties": ["<property id>", ...]}}`.

One-time handshake: when the subscription is created, Notion posts `{"verification_token": "..."}` with no signature. The route keeps that token in process memory only and answers 200. `GET /admin/notion-webhook-token` (same admin dependency as the other routes in `app/api/admin.py`) returns it once and clears it, or 404. The user copies it into Notion and into the server's `.env`. It is never logged or stored.

- [ ] **Step 1: Write the failing tests**

```python
def test_status_moved_to_done_completes_the_todo(client, world, signed, fake_target):
    fake_target.read_completed.return_value = True
    r = client.post(URL, **signed(event("page-1", ["xyz"])))
    assert r.status_code == 200 and world.todo_completed() is True
    fake_target.read_completed.assert_awaited_once_with("page-1", ["xyz"])
    assert "notion-todos" in world.queued_targets()      # requeue_sender=True

def test_in_progress_changes_nothing(client, world, signed, fake_target):
    fake_target.read_completed.return_value = False
    client.post(URL, **signed(event("page-1", ["xyz"])))
    assert world.todo_completed() is False and world.queued_targets() == []

def test_unknown_page_makes_no_notion_call(client, signed, fake_target):
    r = client.post(URL, **signed(event("other-page", [])))
    assert r.status_code == 200 and fake_target.read_completed.await_count == 0

def test_unreadable_page_is_ignored(client, world, signed, fake_target):   # read_completed -> None, 200, unchanged
def test_notion_read_failure_asks_for_a_retry(client, world, signed, fake_target):
    fake_target.read_completed.side_effect = RuntimeError("boom")
    assert client.post(URL, **signed(event("page-1", []))).status_code == 503
def test_bad_signature_is_rejected(client, world): ...                     # 401
def test_unset_token_refuses_events(client, world, signed): ...            # 503
def test_handshake_is_kept_for_the_admin_once(client, admin_client):
    assert client.post(URL, json={"verification_token": "tok"}).status_code == 200
    assert admin_client.get(ADMIN_URL).json() == {"verification_token": "tok"}
    assert admin_client.get(ADMIN_URL).status_code == 404
def test_other_event_types_are_ignored(client, world, signed): ...         # "page.content_updated" -> 200
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_notion_webhook.py -v`
Expected: FAIL with 404.

- [ ] **Step 3: Implement**

Handshake body first (no signature needed). Otherwise: 503 if the setting is unset, 401 on a bad or missing signature. Only `page.properties_updated` is handled. `find_todo_record(db, "notion-todos", entity["id"])`; none → 200. Load the owner's enabled `notion-todos` `IntegrationConfig` (none → 200), build the target with `create_target`, `await target.read_completed(entity["id"], data.get("updated_properties"))`. `None` → 200. Otherwise `apply_remote_completed(db, record, completed, requeue_sender=True)`. An exception from the Notion read → 503 so Notion delivers again.

- [ ] **Step 4: Run the tests**

Run: `poetry run pytest tests/unit/test_notion_webhook.py tests/test_env_example.py tests/test_check_config.py tests/test_config.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add app/api/webhooks/notion.py app/api/admin.py app/api/__init__.py app/config.py .env.example tests/unit/test_notion_webhook.py
git commit -m "feat(notion-todos): receive status and checkbox changes by webhook"
```

---

### Task 7: Catch missed events, document, and test by hand on staging

**Files:**
- Create: `app/services/todo_reconcile.py`
- Modify: `app/integrations/todoist_sync.py` (new read method), `app/integrations/notion_todos_sync.py` (new read method)
- Modify: `app/services/sync_worker.py` (`_run`: call the reconcile step; same hourly pattern as `_last_drip_check`)
- Modify: `CLAUDE.md` (root)
- Test: `tests/unit/test_todo_reconcile.py` (create), plus one test per new read method in the two target test files

**Interfaces:**
- Consumes: `apply_remote_completed` (Task 3), `read_completed` rules (Task 4).
- Produces:

```python
# TodoistSyncTarget
async def remote_states(self, since: datetime) -> dict[str, bool]:
    """Task id -> completed. Open tasks of the project, plus tasks completed since `since`."""

# NotionTodosSyncTarget
async def remote_states(self, since: datetime) -> dict[str, bool]:
    """Page id -> done, for pages of the database edited since `since`."""

# app/services/todo_reconcile.py
async def reconcile_todo_states(db: Session, user_id: int, target_name: str, since: datetime) -> int:
    """Apply every remote state that differs. Returns how many todos changed."""
```

Todoist endpoints (API v1, same base URL and headers the target already uses): `GET /tasks?project_id=` for open tasks, `GET /tasks/completed/by_completion_date?since=&until=` for completed ones; both are paginated with a cursor. A task id in neither list is left alone (deleted or moved; spec decision 8). Notion: query the data source with a `last_edited_time` `on_or_after` filter and apply the Task 4 done rule to each page.

Worker: once an hour, for every enabled `todoist` / `notion-todos` config, call `reconcile_todo_states` with `since = now - 2 hours`, each user in its own try/except, session closed in `finally`. A 429 from either service ends that user's run for this hour.

- [ ] **Step 1: Write the failing tests**

```python
async def test_reconcile_applies_only_differences(db, world, fake_target):
    fake_target.remote_states.return_value = {"task-1": True, "task-2": False, "unknown": True}
    # todo 1 open, todo 2 open
    assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 1
    assert world.todo(1).completed is True and world.todo(2).completed is False

async def test_task_missing_remotely_is_left_alone(db, world, fake_target):
    fake_target.remote_states.return_value = {}
    assert await reconcile_todo_states(db, world.user.id, "todoist", SINCE) == 0

async def test_todoist_remote_states_merges_open_and_completed(target, httpx_mock): ...
    # open: [{"id": "a"}], completed: [{"id": "b"}]  ->  {"a": False, "b": True}; follows next_cursor
async def test_notion_remote_states_uses_the_done_rule(target, fake_client): ...
    # pages "In progress" and "Shipped" (Complete group)  ->  {p1: False, p2: True}
```

- [ ] **Step 2: Run to verify they fail**

Run: `poetry run pytest tests/unit/test_todo_reconcile.py -v`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement the two read methods, the service and the worker hook**

- [ ] **Step 4: Run the whole suite and the linter**

Run: `poetry run ruff check . && poetry run pytest -x -q --ignore=test_notion_properties.py`
Expected: no lint errors; all tests pass.

- [ ] **Step 5: Update `CLAUDE.md` (root)**

Add under "Key Architectural Patterns" a paragraph "Two-way todo status": the two webhook routes and their secrets, `todo_inbound.apply_remote_completed` as the only place a remote state is applied, the echo rule, `paper_completed`, the Notion status rule, the hourly reconcile, and `wake_sync_worker`. Add `paper_completed` to the schema section and a gotcha line: "Notion todos: never write Status unless done-ness differs."

- [ ] **Step 6: Commit and open a draft PR**

```bash
git add -A app tests ../CLAUDE.md
git commit -m "feat(todos): hourly reconcile of todo status with Todoist and Notion"
```

- [ ] **Step 7: Hand test on staging (needs the user for the two console setups in the spec)**

After the branch is on staging and both webhooks are registered against `staging.rmirror.io`:

| Do this | Expect |
|---|---|
| Close a synced task in Todoist | done in rMirror (`GET /todos/{id}`) and in Notion within about 10 seconds |
| Reopen it in Todoist | open in both; Notion status "Not started" |
| Set Notion status to "In progress" | nothing changes in rMirror or Todoist |
| Change that todo's text through `PATCH /todos/{id}` | Notion status still "In progress" |
| Set Notion status to "Done" | done in rMirror and Todoist; Notion checkbox ticked |
| Untick the Notion checkbox | open everywhere; status "Not started" |
| `PATCH /todos/{id}` `completed: true` | done in Todoist and Notion within about 2 seconds |
| `journalctl -u rmirror-staging` during the above | no repeating sync of the same todo (no loop) |

Also record here what the test showed for the three "Unverified" points in the spec: the Todoist signing key, Notion's delivery delay, and the names of Notion's status groups.
