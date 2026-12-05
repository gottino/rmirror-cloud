"""Agent-readable page reads under /sync (list a notebook's pages, fetch a page PDF).

Real signed agent tokens against the real app; only the database and storage are
swapped. The dashboard twins (GET /notebooks/{id}/pages, GET /pages/{id}/pdf)
must keep rejecting agent tokens.
"""

from datetime import datetime
from typing import Generator
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.dependencies import get_storage_service
from app.models.notebook import Notebook
from app.models.notebook_page import NotebookPage
from app.models.page import Page
from app.models.user import User
from tests.unit.test_agent_token_scope import _auth, _make_token

API = f"/{get_settings().api_version}"


def _user(db: Session, name: str) -> User:
    user = User(
        email=f"{name}@example.com",
        full_name=name,
        clerk_user_id=f"clerk_{name}",
        is_active=True,
        is_verified=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _notebook(db: Session, user: User, uuid: str, deleted: bool = False) -> Notebook:
    notebook = Notebook(
        notebook_uuid=uuid,
        user_id=user.id,
        visible_name=f"Notebook {uuid}",
        document_type="notebook",
        deleted=deleted,
    )
    db.add(notebook)
    db.commit()
    db.refresh(notebook)
    return notebook


def _page(db: Session, notebook: Notebook, number: int, removed: bool = False) -> Page:
    page = Page(
        notebook_id=notebook.id,
        page_uuid=f"{notebook.notebook_uuid}-p{number}",
        pdf_s3_key=f"pdf/{notebook.notebook_uuid}-p{number}.pdf",
        ocr_status="completed",
        ocr_text=f"text {number}",
        removed_at=datetime.utcnow() if removed else None,
    )
    db.add(page)
    db.commit()
    db.refresh(page)
    db.add(NotebookPage(notebook_id=notebook.id, page_id=page.id, page_number=number))
    db.commit()
    return page


@pytest.fixture
def owner(db: Session) -> User:
    return _user(db, "owner")


@pytest.fixture
def stranger(db: Session) -> User:
    return _user(db, "stranger")


@pytest.fixture
def client(db: Session) -> Generator[TestClient, None, None]:
    from app.main import app

    storage = MagicMock()
    storage.download_file = AsyncMock(return_value=b"%PDF-1.4 fake")

    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_storage_service] = lambda: storage
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(get_storage_service, None)


def _agent(user: User) -> dict:
    return _auth(_make_token(user.id, token_type="agent"))


def test_agent_token_lists_pages_with_ocr_text(client, db, owner):
    nb = _notebook(db, owner, "nb-1")
    for n in (1, 2, 3):
        _page(db, nb, n)

    resp = client.get(f"{API}/sync/notebooks/nb-1/pages", headers=_agent(owner))

    assert resp.status_code == 200
    body = resp.json()
    assert body["total"] == 3
    assert [i["ocr_text"] for i in body["items"]] == ["text 1", "text 2", "text 3"]


def test_page_list_honours_offset_limit_and_order(client, db, owner):
    nb = _notebook(db, owner, "nb-1")
    for n in (1, 2, 3):
        _page(db, nb, n)

    resp = client.get(
        f"{API}/sync/notebooks/nb-1/pages?offset=1&limit=1&order=desc", headers=_agent(owner)
    )

    body = resp.json()
    assert [i["ocr_text"] for i in body["items"]] == ["text 2"]
    assert body["has_more"] is True


def test_page_list_skips_removed_pages(client, db, owner):
    nb = _notebook(db, owner, "nb-1")
    _page(db, nb, 1)
    _page(db, nb, 2, removed=True)

    body = client.get(f"{API}/sync/notebooks/nb-1/pages", headers=_agent(owner)).json()

    assert body["total"] == 1


def test_other_users_notebook_uuid_is_404(client, db, owner, stranger):
    _notebook(db, stranger, "nb-theirs")

    resp = client.get(f"{API}/sync/notebooks/nb-theirs/pages", headers=_agent(owner))

    assert resp.status_code == 404


def test_deleted_notebook_is_404(client, db, owner):
    _notebook(db, owner, "nb-gone", deleted=True)

    resp = client.get(f"{API}/sync/notebooks/nb-gone/pages", headers=_agent(owner))

    assert resp.status_code == 404


def test_same_uuid_for_two_users_resolves_to_the_callers_notebook(client, db, owner, stranger):
    theirs = _notebook(db, stranger, "shared-uuid")
    _page(db, theirs, 1)
    mine = _notebook(db, owner, "shared-uuid")
    _page(db, mine, 1)
    _page(db, mine, 2)

    body = client.get(f"{API}/sync/notebooks/shared-uuid/pages", headers=_agent(owner)).json()

    assert body["total"] == 2


def test_agent_token_fetches_page_pdf(client, db, owner):
    page = _page(db, _notebook(db, owner, "nb-1"), 1)

    resp = client.get(f"{API}/sync/pages/{page.id}/pdf", headers=_agent(owner))

    assert resp.status_code == 200
    assert resp.headers["content-type"] == "application/pdf"
    assert resp.content == b"%PDF-1.4 fake"


def test_storage_error_is_a_generic_500_logged_server_side(client, db, owner, caplog):
    page = _page(db, _notebook(db, owner, "nb-1"), 1)
    storage = client.app.dependency_overrides[get_storage_service]()
    storage.download_file.side_effect = RuntimeError("bucket rmirror-secret-name: access denied")

    with caplog.at_level("ERROR"):
        resp = client.get(f"{API}/sync/pages/{page.id}/pdf", headers=_agent(owner))

    assert resp.status_code == 500
    assert "rmirror-secret-name" not in resp.text
    assert resp.json()["detail"] == "Error retrieving PDF"
    assert "rmirror-secret-name" in caplog.text


def test_other_users_page_pdf_is_403(client, db, owner, stranger):
    page = _page(db, _notebook(db, stranger, "nb-theirs"), 1)

    resp = client.get(f"{API}/sync/pages/{page.id}/pdf", headers=_agent(owner))

    assert resp.status_code == 403


def test_removed_page_pdf_is_404(client, db, owner):
    page = _page(db, _notebook(db, owner, "nb-1"), 1, removed=True)

    resp = client.get(f"{API}/sync/pages/{page.id}/pdf", headers=_agent(owner))

    assert resp.status_code == 404


def test_missing_page_pdf_is_404(client, owner):
    resp = client.get(f"{API}/sync/pages/999999/pdf", headers=_agent(owner))

    assert resp.status_code == 404


def test_dashboard_routes_still_reject_agent_tokens(client, db, owner):
    nb = _notebook(db, owner, "nb-1")
    page = _page(db, nb, 1)

    pages = client.get(f"{API}/notebooks/{nb.id}/pages", headers=_agent(owner))
    pdf = client.get(f"{API}/pages/{page.id}/pdf", headers=_agent(owner))

    assert pages.status_code == 403
    assert pdf.status_code == 403
