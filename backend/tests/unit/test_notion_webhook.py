"""Tests for the Notion webhook (todo page properties changed) and its handshake."""

import hashlib
import hmac
import json
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import admin as admin_api
from app.api.webhooks import notion as notion_webhook
from app.database import get_db
from app.models.notebook import Notebook
from app.models.sync_record import IntegrationConfig, SyncQueue, SyncRecord
from app.models.todo import Todo
from app.services.fingerprinting import fingerprint_todo
from tests.conftest import create_user_with_quota

URL = "/webhooks/notion"
ADMIN_URL = "/admin/notion-webhook-token"
TOKEN = "test-verification-token"
HEADER = "X-Notion-Signature"
PAGE = "0a1b2c3d-0000-4000-8000-000000000001"


def _sign(body: bytes, token: str = TOKEN) -> str:
    return "sha256=" + hmac.new(token.encode(), body, hashlib.sha256).hexdigest()


def event(page_id, properties, event_type="page.properties_updated"):
    return {
        "type": event_type,
        "entity": {"id": page_id, "type": "page"},
        "data": {"updated_properties": properties},
    }


@pytest.fixture(autouse=True)
def settings():
    value = SimpleNamespace(notion_webhook_verification_token=TOKEN)
    notion_webhook.clear_pending_verification_token()
    with patch.object(notion_webhook, "get_settings", return_value=value):
        yield value
    notion_webhook.clear_pending_verification_token()


@pytest.fixture(autouse=True)
def wake():
    with patch("app.services.todo_inbound.wake_sync_worker") as mock:
        yield mock


@pytest.fixture
def client(db):
    app = FastAPI()
    app.state.limiter = notion_webhook.limiter
    app.include_router(notion_webhook.router, prefix="/webhooks/notion")
    app.dependency_overrides[get_db] = lambda: db
    return TestClient(app)


@pytest.fixture
def admin_client(db):
    app = FastAPI()
    app.include_router(admin_api.router)
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[admin_api.get_admin_user] = lambda: SimpleNamespace(id=1)
    return TestClient(app)


@pytest.fixture
def signed():
    def make(payload):
        body = json.dumps(payload).encode()
        return {"content": body, "headers": {HEADER: _sign(body)}}

    return make


@pytest.fixture
def fake_target():
    target = MagicMock()
    target.read_completed = AsyncMock(return_value=True)
    with patch.object(notion_webhook, "create_target", return_value=target) as create, patch.object(
        IntegrationConfig, "get_config_or_none", return_value={"access_token": "x", "database_id": "d"}
    ):
        target.create = create
        yield target


@pytest.fixture
def world(db):
    user = create_user_with_quota(db, email="notion-hook@example.com")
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
            user_id=user.id, target_name="notion-todos", item_type="todo", item_id=str(todo.id),
            content_hash=fingerprint_todo(todo.text, False, "nb-hook", 3, todo.date_extracted),
            external_id=PAGE, status="success", synced_at=datetime.utcnow(),
            notebook_uuid="nb-hook", page_number=3, metadata_json=json.dumps({"completed": False}),
        )
    )
    db.commit()

    def todo_completed():
        db.expire_all()
        return db.query(Todo).filter(Todo.id == todo.id).one().completed

    def queued_targets():
        db.expire_all()
        return sorted(row.target_name for row in db.query(SyncQueue).all())

    return SimpleNamespace(
        user=user, todo=todo, todo_completed=todo_completed, queued_targets=queued_targets
    )


def test_status_moved_to_done_completes_the_todo(client, world, signed, fake_target):
    fake_target.read_completed.return_value = True
    r = client.post(URL, **signed(event(PAGE, ["xyz"])))
    assert r.status_code == 200 and world.todo_completed() is True
    fake_target.read_completed.assert_awaited_once_with(PAGE, ["xyz"])
    assert "notion-todos" in world.queued_targets()  # requeue_sender=True


def test_in_progress_changes_nothing(client, world, signed, fake_target):
    fake_target.read_completed.return_value = False
    r = client.post(URL, **signed(event(PAGE, ["xyz"])))
    assert r.status_code == 200 and world.todo_completed() is False and world.queued_targets() == []


def test_owner_config_is_used_to_build_the_target(client, world, signed, fake_target):
    client.post(URL, **signed(event(PAGE, [])))
    fake_target.create.assert_called_once_with(
        "notion-todos", {"access_token": "x", "database_id": "d"}
    )


def test_unknown_page_makes_no_notion_call(client, signed, fake_target):
    r = client.post(URL, **signed(event("other-page", [])))
    assert r.status_code == 200 and fake_target.read_completed.await_count == 0


def test_unreadable_page_is_ignored(client, world, signed, fake_target):
    fake_target.read_completed.return_value = None
    r = client.post(URL, **signed(event(PAGE, [])))
    assert r.status_code == 200 and world.todo_completed() is False and world.queued_targets() == []


def test_notion_read_failure_asks_for_a_retry(client, world, signed, fake_target):
    fake_target.read_completed.side_effect = RuntimeError("boom")
    r = client.post(URL, **signed(event(PAGE, [])))
    assert r.status_code == 503 and world.todo_completed() is False


def test_missing_or_disabled_integration_is_ignored(client, world, signed, fake_target, db):
    db.query(IntegrationConfig).filter(IntegrationConfig.target_name == "notion-todos").update(
        {"is_enabled": False}
    )
    db.commit()
    r = client.post(URL, **signed(event(PAGE, [])))
    assert r.status_code == 200 and fake_target.read_completed.await_count == 0


def test_undecryptable_config_is_ignored(client, world, signed, fake_target):
    with patch.object(IntegrationConfig, "get_config_or_none", return_value=None):
        r = client.post(URL, **signed(event(PAGE, [])))
    assert r.status_code == 200 and fake_target.read_completed.await_count == 0


def test_user_comes_from_the_record_not_the_payload(client, world, signed, fake_target, db):
    other = create_user_with_quota(db, email="other@example.com")
    payload = event(PAGE, [])
    payload["user_id"] = other.id
    payload["workspace_id"] = "ws"
    client.post(URL, **signed(payload))
    assert world.todo_completed() is True


def test_bad_signature_is_rejected(client, world, fake_target):
    body = json.dumps(event(PAGE, [])).encode()
    r = client.post(URL, content=body, headers={HEADER: "sha256=" + "0" * 64})
    assert r.status_code == 401 and world.todo_completed() is False
    assert fake_target.read_completed.await_count == 0


def test_signature_with_wrong_token_is_rejected(client, world):
    body = json.dumps(event(PAGE, [])).encode()
    r = client.post(URL, content=body, headers={HEADER: _sign(body, "other")})
    assert r.status_code == 401 and world.todo_completed() is False


def test_missing_signature_is_rejected(client, world):
    r = client.post(URL, content=json.dumps(event(PAGE, [])).encode())
    assert r.status_code == 401 and world.todo_completed() is False


def test_signature_without_prefix_is_rejected(client, world):
    body = json.dumps(event(PAGE, [])).encode()
    r = client.post(URL, content=body, headers={HEADER: _sign(body).removeprefix("sha256=")})
    assert r.status_code == 401


def test_non_ascii_signature_is_rejected(client, world):
    r = client.post(
        URL, content=json.dumps(event(PAGE, [])).encode(), headers={HEADER: "sha256=\u00e9".encode("latin-1")}
    )
    assert r.status_code == 401 and world.todo_completed() is False


@pytest.mark.parametrize("value", [None, ""])
def test_unset_token_refuses_events(client, world, signed, settings, value):
    settings.notion_webhook_verification_token = value
    r = client.post(URL, **signed(event(PAGE, [])))
    assert r.status_code == 503 and world.todo_completed() is False


def test_unset_token_refuses_even_with_empty_key_signature(client, world, settings):
    settings.notion_webhook_verification_token = ""
    body = json.dumps(event(PAGE, [])).encode()
    r = client.post(URL, content=body, headers={HEADER: _sign(body, "")})
    assert r.status_code == 503 and world.todo_completed() is False


def test_other_event_types_are_ignored(client, world, signed, fake_target):
    r = client.post(URL, **signed(event(PAGE, [], "page.content_updated")))
    assert r.status_code == 200 and world.todo_completed() is False
    assert fake_target.read_completed.await_count == 0


@pytest.mark.parametrize(
    "payload",
    [
        {"type": "page.properties_updated"},
        {"type": "page.properties_updated", "entity": None},
        {"type": "page.properties_updated", "entity": {"id": 5, "type": "page"}},
        {"type": "page.properties_updated", "entity": {"id": PAGE, "type": "database"}},
        {"type": ["page.properties_updated"], "entity": {"id": PAGE, "type": "page"}},
        {"type": "page.properties_updated", "entity": {"id": "x" * 500, "type": "page"}},
        ["not", "an", "object"],
    ],
)
def test_malformed_signed_bodies_answer_200(client, world, signed, fake_target, payload):
    r = client.post(URL, **signed(payload))
    assert r.status_code == 200 and world.todo_completed() is False
    assert fake_target.read_completed.await_count == 0


def test_malformed_updated_properties_are_not_forwarded(client, world, signed, fake_target):
    payload = event(PAGE, "not-a-list")
    client.post(URL, **signed(payload))
    fake_target.read_completed.assert_awaited_once_with(PAGE, None)


def test_signed_non_json_body_answers_200(client, world):
    body = b"not json"
    assert client.post(URL, content=body, headers={HEADER: _sign(body)}).status_code == 200


def test_error_while_applying_still_answers_200(client, world, signed, fake_target):
    with patch.object(notion_webhook, "apply_remote_completed", side_effect=RuntimeError("boom")):
        r = client.post(URL, **signed(event(PAGE, [])))
    assert r.status_code == 200 and world.todo_completed() is False


def test_logs_do_not_contain_body_signature_or_token(client, world, signed, fake_target, caplog):
    caplog.set_level("DEBUG")
    payload = event(PAGE, ["xyz"])
    payload["data"]["secret_text"] = "Secret todo text"
    kwargs = signed(payload)
    client.post(URL, **kwargs)
    client.post(URL, json={"verification_token": "hs-token"})
    text = caplog.text
    assert "Secret todo text" not in text
    assert kwargs["headers"][HEADER] not in text
    assert TOKEN not in text and "hs-token" not in text


# --- handshake ---------------------------------------------------------------


def test_handshake_is_kept_for_the_admin_once(client, admin_client, settings):
    settings.notion_webhook_verification_token = None
    assert client.post(URL, json={"verification_token": "tok"}).status_code == 200
    assert admin_client.get(ADMIN_URL).json() == {"verification_token": "tok"}
    assert admin_client.get(ADMIN_URL).status_code == 404


def test_handshake_is_refused_once_a_token_is_configured(client, admin_client):
    r = client.post(URL, json={"verification_token": "evil"})
    assert r.status_code == 401
    assert admin_client.get(ADMIN_URL).status_code == 404


def test_handshake_with_empty_configured_token_counts_as_unset(client, admin_client, settings):
    settings.notion_webhook_verification_token = ""
    assert client.post(URL, json={"verification_token": "tok"}).status_code == 200
    assert admin_client.get(ADMIN_URL).json() == {"verification_token": "tok"}


@pytest.mark.parametrize("value", [123, None, ["a"], {"a": 1}, "", "x" * 1000])
def test_handshake_rejects_odd_tokens(client, admin_client, settings, value):
    settings.notion_webhook_verification_token = None
    r = client.post(URL, json={"verification_token": value})
    assert r.status_code in (400, 503)
    assert admin_client.get(ADMIN_URL).status_code == 404


def test_admin_route_without_a_pending_token_is_404(admin_client):
    assert admin_client.get(ADMIN_URL).status_code == 404


def test_handshake_token_is_not_stored_in_the_database(client, settings, db):
    settings.notion_webhook_verification_token = None
    client.post(URL, json={"verification_token": "tok-not-in-db"})
    assert db.query(IntegrationConfig).count() == 0


# --- hardening ---------------------------------------------------------------


def test_declared_oversize_body_is_413_before_signature(client, world, fake_target):
    r = client.post(URL, content=b"x" * (64 * 1024 + 1), headers={HEADER: "sha256=bad"})
    assert r.status_code == 413 and fake_target.read_completed.await_count == 0


def test_oversize_body_without_content_length_is_413(client, world):
    def chunks():
        for _ in range(3):
            yield b"x" * (30 * 1024)

    r = client.post(URL, content=chunks())  # chunked: no Content-Length
    assert r.status_code == 413


def test_body_at_the_cap_is_accepted_for_signature_check(client, world):
    r = client.post(URL, content=b"x" * (64 * 1024))
    assert r.status_code == 401


@pytest.mark.parametrize("value", ["   ", "\t\n"])
def test_whitespace_only_token_counts_as_unset(client, world, signed, admin_client, settings, value):
    settings.notion_webhook_verification_token = value
    assert client.post(URL, **signed(event(PAGE, []))).status_code == 503
    assert client.post(URL, json={"verification_token": "tok"}).status_code == 200
    assert admin_client.get(ADMIN_URL).json() == {"verification_token": "tok"}


def test_whitespace_only_handshake_token_is_refused(client, admin_client, settings):
    settings.notion_webhook_verification_token = None
    assert client.post(URL, json={"verification_token": "   "}).status_code == 503
    assert admin_client.get(ADMIN_URL).status_code == 404


def test_failing_rollback_does_not_become_a_500(client, world, signed, fake_target, db):
    with patch.object(notion_webhook, "apply_remote_completed", side_effect=RuntimeError("boom")), patch.object(
        db, "rollback", side_effect=RuntimeError("rollback boom")
    ):
        r = client.post(URL, **signed(event(PAGE, [])))
    assert r.status_code == 200


def test_failing_rollback_after_lookup_error_does_not_become_a_500(client, world, signed, fake_target, db):
    with patch.object(notion_webhook, "find_todo_record", side_effect=RuntimeError("boom")), patch.object(
        db, "rollback", side_effect=RuntimeError("rollback boom")
    ):
        r = client.post(URL, **signed(event(PAGE, [])))
    assert r.status_code == 200
