"""Tests for the Todoist webhook (task completed / reopened)."""

import base64
import hashlib
import hmac
import json
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.webhooks import todoist as todoist_webhook
from app.database import get_db
from app.models.notebook import Notebook
from app.models.sync_record import IntegrationConfig, SyncRecord
from app.models.todo import Todo
from app.services.fingerprinting import fingerprint_todo
from tests.conftest import create_user_with_quota

URL = "/webhooks/todoist"
SECRET = "test-client-secret"
HEADER = "X-Todoist-Hmac-SHA256"


def _sign(body: bytes, secret: str = SECRET) -> str:
    return base64.b64encode(hmac.new(secret.encode(), body, hashlib.sha256).digest()).decode()


@pytest.fixture(autouse=True)
def secret():
    settings = SimpleNamespace(todoist_client_secret=SECRET)
    with patch.object(todoist_webhook, "get_settings", return_value=settings):
        yield settings


@pytest.fixture(autouse=True)
def wake():
    with patch("app.services.todo_inbound.wake_sync_worker") as mock:
        yield mock


@pytest.fixture
def client(db):
    app = FastAPI()
    app.state.limiter = todoist_webhook.limiter
    app.include_router(todoist_webhook.router, prefix="/webhooks/todoist")
    app.dependency_overrides[get_db] = lambda: db
    return TestClient(app)


@pytest.fixture
def signed():
    def make(payload):
        body = json.dumps(payload).encode()
        return {"content": body, "headers": {HEADER: _sign(body)}}

    return make


@pytest.fixture
def world(db):
    user = create_user_with_quota(db, email="hook@example.com")
    notebook = Notebook(
        notebook_uuid="nb-hook", user_id=user.id, visible_name="Shopping", document_type="notebook"
    )
    db.add(notebook)
    db.commit()
    for target in ("todoist", "notion-todos"):
        db.add(IntegrationConfig(user_id=user.id, target_name=target, is_enabled=True, config_encrypted="x"))
    todo = Todo(
        user_id=user.id, notebook_id=notebook.id, page_number=3, title="Buy milk",
        text="Buy milk", completed=False, confidence=0.95,
    )
    db.add(todo)
    db.commit()
    db.add(
        SyncRecord(
            user_id=user.id, target_name="todoist", item_type="todo", item_id=str(todo.id),
            content_hash=fingerprint_todo(todo.text, False, "nb-hook", 3, todo.date_extracted),
            external_id="task-1", status="success", synced_at=datetime.utcnow(),
            notebook_uuid="nb-hook", page_number=3, metadata_json=json.dumps({"completed": False}),
        )
    )
    db.commit()

    def todo_completed():
        db.expire_all()
        return db.query(Todo).filter(Todo.id == todo.id).one().completed

    return SimpleNamespace(todo=todo, todo_completed=todo_completed)


def test_completed_event_completes_the_todo(client, world, signed):
    r = client.post(URL, **signed({"event_name": "item:completed", "event_data": {"id": "task-1"}}))
    assert r.status_code == 200 and world.todo_completed() is True


def test_uncompleted_event_reopens_the_todo(client, world, signed, db):
    world.todo.completed = True
    db.commit()
    r = client.post(URL, **signed({"event_name": "item:uncompleted", "event_data": {"id": "task-1"}}))
    assert r.status_code == 200 and world.todo_completed() is False


def test_bad_signature_is_rejected(client, world):
    r = client.post(
        URL,
        content=b'{"event_name":"item:completed","event_data":{"id":"task-1"}}',
        headers={HEADER: "bm9wZQ=="},
    )
    assert r.status_code == 401 and world.todo_completed() is False


def test_signature_over_other_bytes_is_rejected(client, world):
    body = b'{"event_name": "item:completed", "event_data": {"id": "task-1"}}'
    other = b'{"event_name":"item:completed","event_data":{"id":"task-1"}}'
    r = client.post(URL, content=body, headers={HEADER: _sign(other)})
    assert r.status_code == 401 and world.todo_completed() is False


def test_signature_with_wrong_secret_is_rejected(client, world):
    body = b'{"event_name":"item:completed","event_data":{"id":"task-1"}}'
    r = client.post(URL, content=body, headers={HEADER: _sign(body, "other-secret")})
    assert r.status_code == 401 and world.todo_completed() is False


def test_missing_signature_is_rejected(client, world):
    r = client.post(URL, content=b'{"event_name":"item:completed","event_data":{"id":"task-1"}}')
    assert r.status_code == 401 and world.todo_completed() is False


def test_non_ascii_signature_is_rejected(client, world):
    r = client.post(
        URL,
        content=b'{"event_name":"item:completed","event_data":{"id":"task-1"}}',
        headers={HEADER: "sig\u00e9".encode("latin-1")},
    )
    assert r.status_code == 401 and world.todo_completed() is False


@pytest.mark.parametrize("value", [None, "", "   ", "\t\n"])
def test_unset_secret_refuses(client, world, signed, secret, value):
    secret.todoist_client_secret = value
    r = client.post(URL, **signed({"event_name": "item:completed", "event_data": {"id": "task-1"}}))
    assert r.status_code == 503 and world.todo_completed() is False


def test_oversize_body_is_413_before_signature(client, world):
    body = b"x" * (64 * 1024 + 1)
    r = client.post(URL, content=body, headers={HEADER: "bm9wZQ=="})
    assert r.status_code == 413 and world.todo_completed() is False


def test_oversize_body_without_content_length_is_413(client, world):
    def chunks():
        for _ in range(3):
            yield b"x" * (32 * 1024)

    r = client.post(URL, content=chunks(), headers={HEADER: "bm9wZQ=="})
    assert r.status_code == 413 and world.todo_completed() is False


def test_failing_rollback_does_not_become_a_500(client, world, signed, db):
    with patch.object(todoist_webhook, "apply_remote_completed", side_effect=RuntimeError("boom")), patch.object(
        db, "rollback", side_effect=RuntimeError("rollback boom")
    ):
        r = client.post(URL, **signed({"event_name": "item:completed", "event_data": {"id": "task-1"}}))
    assert r.status_code == 200 and world.todo_completed() is False


def test_unset_secret_refuses_even_with_empty_key_signature(client, world, secret):
    secret.todoist_client_secret = ""
    body = b'{"event_name":"item:completed","event_data":{"id":"task-1"}}'
    r = client.post(URL, content=body, headers={HEADER: _sign(body, "")})
    assert r.status_code == 503 and world.todo_completed() is False


def test_unknown_task_is_accepted_and_ignored(client, signed):
    r = client.post(URL, **signed({"event_name": "item:completed", "event_data": {"id": "nope"}}))
    assert r.status_code == 200


def test_other_events_are_ignored(client, world, signed):
    for name in ("item:updated", "item:deleted", "item:added"):
        r = client.post(URL, **signed({"event_name": name, "event_data": {"id": "task-1"}}))
        assert r.status_code == 200
    assert world.todo_completed() is False


@pytest.mark.parametrize(
    "payload",
    [
        {"event_name": "item:completed"},
        {"event_name": "item:completed", "event_data": None},
        {"event_name": "item:completed", "event_data": {}},
        {"event_name": "item:completed", "event_data": "x"},
        {"event_name": ["item:completed"], "event_data": {"id": "task-1"}},
        ["not", "an", "object"],
    ],
)
def test_malformed_signed_bodies_answer_200(client, world, signed, payload):
    r = client.post(URL, **signed(payload))
    assert r.status_code == 200 and world.todo_completed() is False


def test_signed_non_json_body_answers_200(client, world):
    body = b"not json"
    r = client.post(URL, content=body, headers={HEADER: _sign(body)})
    assert r.status_code == 200


def test_error_while_applying_still_answers_200(client, world, signed):
    with patch.object(todoist_webhook, "apply_remote_completed", side_effect=RuntimeError("boom")):
        r = client.post(URL, **signed({"event_name": "item:completed", "event_data": {"id": "task-1"}}))
    assert r.status_code == 200 and world.todo_completed() is False


def test_logs_do_not_contain_body_or_signature(client, world, signed, caplog):
    caplog.set_level("DEBUG")
    payload = {"event_name": "item:completed", "event_data": {"id": "task-1", "content": "Secret todo text"}}
    kwargs = signed(payload)
    client.post(URL, **kwargs)
    text = caplog.text
    assert "Secret todo text" not in text
    assert kwargs["headers"][HEADER] not in text
    assert SECRET not in text
