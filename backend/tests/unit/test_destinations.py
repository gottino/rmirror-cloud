"""Where pages and notebooks were sent, read from sync_records."""

import uuid
from datetime import datetime

import pytest

from app.models.notebook import Notebook
from app.models.page import Page
from app.models.sync_record import SyncRecord
from app.models.user import User
from app.services.destinations import (
    PageRef,
    display_names,
    notebook_destinations,
    page_destinations,
)
from tests.unit.test_query_counts import count_statements


@pytest.fixture
def user(db):
    u = User(email="dest@example.com", clerk_user_id="clerk_dest")
    db.add(u)
    db.commit()
    return u


def _notebook(db, user):
    nb = Notebook(
        user_id=user.id, notebook_uuid=str(uuid.uuid4()), visible_name="N", document_type="notebook"
    )
    db.add(nb)
    db.flush()
    return nb


@pytest.fixture
def notebook(db, user):
    nb = _notebook(db, user)
    db.commit()
    return nb


def _page(db, nb, completed_at=None):
    page = Page(
        notebook_id=nb.id, page_uuid=str(uuid.uuid4()), ocr_status="completed", ocr_completed_at=completed_at
    )
    db.add(page)
    db.flush()
    return page


@pytest.fixture
def page(db, notebook):
    p = _page(db, notebook)
    db.commit()
    return p


def _record(db, user, target, item_type, status="success", page_uuid=None, notebook_uuid=None, synced_at=None):
    db.add(
        SyncRecord(
            user_id=user.id,
            target_name=target,
            item_type=item_type,
            status=status,
            content_hash="h",
            external_id="x",
            page_uuid=page_uuid or str(uuid.uuid4()),
            notebook_uuid=notebook_uuid,
            synced_at=synced_at,
        )
    )
    db.flush()


def _ref(page, nb):
    return PageRef(page.id, page.page_uuid, nb.notebook_uuid, page.ocr_completed_at)


def test_display_names_map_dedupe_and_order():
    assert display_names(["obsidian", "notion-todos", "notion", "todoist", "readwise"]) == [
        "Notion",
        "Obsidian",
        "Todoist",
    ]


def test_page_sent_to_notion_only_on_success(db, user, notebook, page):
    _record(db, user, "notion", "page_text", page_uuid=page.page_uuid, notebook_uuid=notebook.notebook_uuid)
    _record(db, user, "notion-todos", "todo", notebook_uuid=notebook.notebook_uuid)
    db.commit()
    assert page_destinations(db, user.id, [_ref(page, notebook)]) == {page.id: ["Notion"]}

    db.query(SyncRecord).filter_by(target_name="notion").update({"status": "failed"})
    db.commit()
    assert page_destinations(db, user.id, [_ref(page, notebook)]) == {}


def test_obsidian_counts_only_after_the_page_was_transcribed(db, user, notebook):
    a = _page(db, notebook, datetime(2026, 12, 1, 9, 0))
    b = _page(db, notebook, datetime(2026, 12, 1, 11, 0))
    _record(
        db, user, "obsidian", "notebook",
        page_uuid=notebook.notebook_uuid, notebook_uuid=notebook.notebook_uuid,
        synced_at=datetime(2026, 12, 1, 10, 0),
    )
    db.commit()
    result = page_destinations(db, user.id, [_ref(a, notebook), _ref(b, notebook)])
    assert result == {a.id: ["Obsidian"]}


def test_notebook_destinations_ignore_notion_notebook_rows_and_todos(db, user, notebook):
    _record(db, user, "notion", "notebook", notebook_uuid=notebook.notebook_uuid)
    _record(db, user, "todoist", "todo", notebook_uuid=notebook.notebook_uuid)
    db.commit()
    assert notebook_destinations(db, user.id) == {}


def test_notebook_destinations_notion_pages_and_obsidian(db, user, notebook):
    _record(db, user, "notion", "page_text", notebook_uuid=notebook.notebook_uuid)
    _record(db, user, "obsidian", "notebook", notebook_uuid=notebook.notebook_uuid, synced_at=datetime.utcnow())
    db.commit()
    assert notebook_destinations(db, user.id) == {notebook.notebook_uuid: ["Notion", "Obsidian"]}
    assert notebook_destinations(db, user.id, ["other"]) == {}
    assert notebook_destinations(db, user.id, []) == {}


def test_destinations_never_leak_across_users(db, user, notebook, page):
    other = User(email="dest2@example.com", clerk_user_id="clerk_dest2")
    db.add(other)
    db.flush()
    _record(db, other, "notion", "page_text", page_uuid=page.page_uuid, notebook_uuid=notebook.notebook_uuid)
    _record(
        db, other, "obsidian", "notebook", page_uuid=notebook.notebook_uuid,
        notebook_uuid=notebook.notebook_uuid, synced_at=datetime(2030, 1, 1),
    )
    db.commit()
    page.ocr_completed_at = datetime(2026, 1, 1)
    db.commit()
    assert page_destinations(db, user.id, [_ref(page, notebook)]) == {}
    assert notebook_destinations(db, user.id) == {}
    assert notebook_destinations(db, other.id) == {notebook.notebook_uuid: ["Notion", "Obsidian"]}


def test_empty_page_list_runs_no_query(db, db_engine, user):
    user_id = user.id  # read first: a lazy refresh of the user would count as a statement
    with count_statements(db_engine) as s:
        assert page_destinations(db, user_id, []) == {}
    assert s == []


def test_notebook_destinations_select_distinct_rows(db, db_engine, user, notebook):
    _record(db, user, "notion", "page_text", notebook_uuid=notebook.notebook_uuid)
    _record(db, user, "notion", "page_text", notebook_uuid=notebook.notebook_uuid)
    db.commit()
    user_id, nb_uuid = user.id, notebook.notebook_uuid  # read first: lazy refreshes would count
    with count_statements(db_engine) as s:
        assert notebook_destinations(db, user_id) == {nb_uuid: ["Notion"]}
    assert len(s) == 1
    assert "DISTINCT" in s[0].upper()


def test_duplicate_page_uuid_in_another_notebook_shows_no_destination(db, user, notebook):
    other_nb = _notebook(db, user)
    shared_uuid = str(uuid.uuid4())
    a = Page(notebook_id=notebook.id, page_uuid=shared_uuid, ocr_status="completed")
    b = Page(notebook_id=other_nb.id, page_uuid=shared_uuid, ocr_status="completed")
    db.add_all([a, b])
    db.flush()
    _record(db, user, "notion", "page_text", page_uuid=shared_uuid, notebook_uuid=notebook.notebook_uuid)
    db.commit()

    result = page_destinations(db, user.id, [_ref(a, notebook), _ref(b, other_nb)])
    assert result == {a.id: ["Notion"]}
