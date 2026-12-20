"""GET /todos/by-page: the user's todos grouped by the page they were written on."""

import base64
import uuid
from datetime import date, datetime, timedelta

from app.models.notebook import Notebook
from app.models.notebook_page import NotebookPage
from app.models.page import Page
from app.models.sync_record import SyncRecord
from app.models.todo import Todo
from app.models.user import User
from tests.test_config import test_app  # noqa: F401 - fixture used by client_user
from tests.unit.test_query_counts import client_user  # noqa: F401 - fixture

URL = "/v1/todos/by-page"


def _notebook(db, user, name, parent_uuid=None, document_type="notebook", full_path=None, deleted=False):
    nb = Notebook(
        user_id=user.id,
        notebook_uuid=str(uuid.uuid4()),
        visible_name=name,
        document_type=document_type,
        parent_uuid=parent_uuid,
        full_path=full_path,
        deleted=deleted,
    )
    db.add(nb)
    db.flush()
    return nb


def _page(db, nb, number, title=None, written_on=None, removed_at=None):
    page = Page(
        notebook_id=nb.id,
        page_uuid=str(uuid.uuid4()),
        ocr_status="completed",
        ocr_text="t",
        title=title,
        written_on=written_on,
        removed_at=removed_at,
    )
    db.add(page)
    db.flush()
    db.add(NotebookPage(notebook_id=nb.id, page_id=page.id, page_number=number))
    db.flush()
    return page


def _todo(db, user, nb, page, text, completed=False, created_at=None, removed_at=None, page_number=None):
    todo = Todo(
        user_id=user.id,
        notebook_id=nb.id,
        page_id=page.id if page else None,
        page_number=page_number,
        title=text[:200],
        text=text,
        completed=completed,
        fuzzy_signature=f"{text}-{uuid.uuid4()}"[:100],
        created_at=created_at or datetime(2026, 12, 1, 8, 0),
        removed_at=removed_at,
    )
    db.add(todo)
    db.flush()
    return todo


def _record(db, user, todo, target, status="success"):
    db.add(
        SyncRecord(
            user_id=user.id,
            target_name=target,
            item_type="todo",
            item_id=str(todo.id),
            status=status,
            content_hash="h",
            external_id="x",
            synced_at=datetime.utcnow(),
        )
    )


def _seed_basic(db, user):
    kitchen = _notebook(db, user, "Kitchen")
    journal = _notebook(db, user, "Journal")
    garden = _notebook(db, user, "Garden")
    p_kitchen = _page(db, kitchen, 12, title="Call with Marta", written_on=date(2026, 11, 14))
    p_journal = _page(db, journal, 118)
    p_garden = _page(db, garden, 17, written_on=date(2026, 11, 3))
    t_measure = _todo(db, user, kitchen, p_kitchen, "Measure alcove", page_number=12)
    t_send = _todo(db, user, kitchen, p_kitchen, "Send floor plan", completed=True, page_number=12)
    _todo(db, user, journal, p_journal, "Book the dentist", created_at=datetime(2026, 11, 15, 10, 0), page_number=118)
    _todo(db, user, garden, p_garden, "Turn the compost", completed=True, page_number=17)
    db.commit()
    return {"kitchen": kitchen, "journal": journal, "garden": garden, "measure": t_measure, "send": t_send}


def test_groups_by_page_newest_first(client_user, db):  # noqa: F811
    client, user = client_user
    _seed_basic(db, user)

    body = client.get(URL).json()

    assert [(g["notebook_name"], g["page_number"]) for g in body["groups"]] == [("Journal", 118), ("Kitchen", 12)]
    assert [t["text"] for t in body["groups"][1]["todos"]] == ["Measure alcove"]
    assert body["groups"][1]["todos"][0].keys() == {"id", "text", "completed"}
    assert body["counts"] == {"open": 2, "done": 2, "pages": 3}
    assert body["groups"][0]["last_todo_at"].endswith("Z")
    kitchen = body["groups"][1]
    assert kitchen["title"] == "Call with Marta"
    assert kitchen["written_on"] == "2026-11-14"
    assert kitchen["full_path"] is None
    assert body["next_cursor"] is None
    journal = body["groups"][0]
    assert journal["title"] is None and journal["written_on"] is None


def test_done_and_all_tabs(client_user, db):  # noqa: F811
    client, user = client_user
    _seed_basic(db, user)

    done = client.get(URL, params={"status": "done"}).json()
    assert [g["notebook_name"] for g in done["groups"]] == ["Kitchen", "Garden"]
    assert [t["text"] for t in done["groups"][0]["todos"]] == ["Send floor plan"]

    everything = client.get(URL, params={"status": "all"}).json()
    assert len(everything["groups"]) == 3
    kitchen = next(g for g in everything["groups"] if g["notebook_name"] == "Kitchen")
    assert [t["text"] for t in kitchen["todos"]] == ["Measure alcove", "Send floor plan"]


def test_sent_to_names_from_success_records(client_user, db):  # noqa: F811
    client, user = client_user
    seeded = _seed_basic(db, user)
    _record(db, user, seeded["send"], "todoist")
    _record(db, user, seeded["measure"], "notion-todos", status="failed")
    db.commit()

    body = client.get(URL).json()

    by_name = {g["notebook_name"]: g for g in body["groups"]}
    assert by_name["Kitchen"]["sent_to"] == ["Todoist"]
    assert by_name["Journal"]["sent_to"] == []


def test_excludes_removed_deleted_orphaned_and_foreign(client_user, db):  # noqa: F811
    client, user = client_user
    seeded = _seed_basic(db, user)
    before = client.get(URL, params={"status": "all"}).json()
    assert len(before["groups"]) == 3

    kitchen, journal = seeded["kitchen"], seeded["journal"]
    page = _page(db, kitchen, 13)
    _todo(db, user, kitchen, page, "Removed todo", removed_at=datetime(2026, 12, 2))
    gone_page = _page(db, kitchen, 14, removed_at=datetime(2026, 12, 2))
    _todo(db, user, kitchen, gone_page, "On a removed page")
    deleted_nb = _notebook(db, user, "Deleted", deleted=True)
    _todo(db, user, deleted_nb, _page(db, deleted_nb, 1), "In a deleted notebook")
    _todo(db, user, journal, None, "Orphan")

    other = User(email="other@example.com", clerk_user_id="clerk_other")
    db.add(other)
    db.flush()
    other_nb = _notebook(db, other, "Other's")
    other_page = _page(db, other_nb, 1, title="Other title")
    other_todo = _todo(db, other, other_nb, other_page, "Other's todo")
    _record(db, other, other_todo, "todoist")
    # A foreign todo that points at one of this user's pages must not show either.
    _todo(db, other, other_nb, _page(db, kitchen, 15), "Foreign on mine")
    db.commit()

    after = client.get(URL, params={"status": "all"}).json()

    assert after == before


def test_folder_scope(client_user, db):  # noqa: F811
    client, user = client_user
    house = _notebook(db, user, "House", document_type="folder", full_path="House")
    kitchen = _notebook(db, user, "Kitchen", parent_uuid=house.notebook_uuid, full_path="House/Kitchen")
    garden = _notebook(db, user, "Garden")
    journal = _notebook(db, user, "Journal")
    for nb, text, done in ((kitchen, "Measure alcove", False), (garden, "Turn the compost", True), (journal, "Dentist", False)):
        _todo(db, user, nb, _page(db, nb, 1), text, completed=done)
    db.commit()

    scoped = client.get(URL, params={"folder": house.notebook_uuid, "status": "all"}).json()
    assert [g["notebook_name"] for g in scoped["groups"]] == ["Kitchen"]
    assert scoped["groups"][0]["full_path"] == "House/Kitchen"
    assert scoped["counts"] == {"open": 1, "done": 0, "pages": 1}

    unknown = client.get(URL, params={"folder": str(uuid.uuid4())}).json()
    assert unknown["groups"] == []
    assert unknown["counts"] == {"open": 0, "done": 0, "pages": 0}


def test_cursor_walks_every_group_once(client_user, db):  # noqa: F811
    client, user = client_user
    nb = _notebook(db, user, "Many")
    shared = date(2026, 11, 20)
    pages = []
    for number in range(1, 8):
        written = shared if number in (2, 3, 4) else date(2026, 11, number)
        pages.append(_page(db, nb, number, written_on=written))
        _todo(db, user, nb, pages[-1], f"Todo {number}", page_number=number)
    db.commit()

    seen, cursor = [], None
    while True:
        params = {"limit": 2, **({"cursor": cursor} if cursor else {})}
        body = client.get(URL, params=params).json()
        assert len(body["groups"]) <= 2
        seen.extend(g["page_id"] for g in body["groups"])
        cursor = body["next_cursor"]
        if cursor is None:
            break

    assert len(seen) == 7 and len(set(seen)) == 7
    expected = sorted(pages, key=lambda p: (datetime.combine(p.written_on, datetime.min.time()), p.id), reverse=True)
    assert seen == [p.id for p in expected]


def test_page_linked_twice_or_sharing_uuid_is_one_group(client_user, db):  # noqa: F811
    client, user = client_user
    nb = _notebook(db, user, "Main")
    second = _notebook(db, user, "Second")
    page = _page(db, nb, 1, written_on=date(2026, 11, 1))
    db.add(NotebookPage(notebook_id=second.id, page_id=page.id, page_number=5))
    twin = Page(notebook_id=second.id, page_uuid=page.page_uuid, ocr_status="completed", written_on=date(2026, 11, 1))
    db.add(twin)
    db.flush()
    _todo(db, user, nb, page, "One")
    _todo(db, user, nb, page, "Two")
    _todo(db, user, second, twin, "Twin")
    db.commit()

    body = client.get(URL, params={"status": "all"}).json()

    assert sorted((g["notebook_name"], len(g["todos"])) for g in body["groups"]) == [("Main", 2), ("Second", 1)]
    assert len({g["page_id"] for g in body["groups"]}) == 2
    assert body["counts"]["pages"] == 2


def test_bad_input(client_user, db):  # noqa: F811
    client, _ = client_user
    assert client.get(URL, params={"cursor": "nope"}).status_code == 400
    assert client.get(URL, params={"status": "maybe"}).status_code == 422
    assert client.get(URL, params={"limit": 101}).status_code == 422
    assert client.get(URL, params={"limit": 0}).status_code == 422


def test_list_todos_unchanged(client_user, db):  # noqa: F811
    client, user = client_user
    _seed_basic(db, user)

    body = client.get("/v1/todos/").json()

    assert sorted(t["text"] for t in body) == [
        "Book the dentist", "Measure alcove", "Send floor plan", "Turn the compost",
    ]
    assert client.get("/v1/todos/999999").status_code == 404


def test_old_todos_still_group_when_nothing_written_on(client_user, db):  # noqa: F811
    client, user = client_user
    nb = _notebook(db, user, "Plain")
    older = _page(db, nb, 1)
    newer = _page(db, nb, 2)
    _todo(db, user, nb, older, "Older", created_at=datetime(2026, 10, 1))
    _todo(db, user, nb, newer, "Newer", created_at=datetime(2026, 10, 1) + timedelta(days=1))
    db.commit()

    body = client.get(URL).json()

    assert [g["page_number"] for g in body["groups"]] == [None, None]
    assert [g["todos"][0]["text"] for g in body["groups"]] == ["Newer", "Older"]


def _walk(client, **params):
    seen, cursor = [], None
    while True:
        body = client.get(URL, params={"limit": 2, **params, **({"cursor": cursor} if cursor else {})}).json()
        seen.extend(g["page_id"] for g in body["groups"])
        cursor = body["next_cursor"]
        if cursor is None:
            return seen


def test_cursor_walk_in_done_tab_and_inside_a_folder(client_user, db):  # noqa: F811
    client, user = client_user
    house = _notebook(db, user, "House", document_type="folder", full_path="House")
    inside = _notebook(db, user, "Inside", parent_uuid=house.notebook_uuid, full_path="House/Inside")
    outside = _notebook(db, user, "Outside")
    done_ids, inside_ids = [], []
    for number in range(1, 6):
        page = _page(db, inside, number, written_on=date(2026, 10, number))
        _todo(db, user, inside, page, f"Done {number}", completed=True)
        _todo(db, user, inside, page, f"Open {number}")
        inside_ids.append(page.id)
    for number in range(1, 4):
        page = _page(db, outside, number, written_on=date(2026, 9, number))
        _todo(db, user, outside, page, f"Open outside {number}")
    db.commit()

    newest_first = list(reversed(inside_ids))
    assert _walk(client, status="done") == newest_first
    assert _walk(client, folder=house.notebook_uuid, status="all") == newest_first
    assert len(_walk(client, status="all")) == 8


def test_cursor_round_trips_old_sort_keys(client_user, db):  # noqa: F811
    client, user = client_user
    nb = _notebook(db, user, "Old")
    recent = _page(db, nb, 1, written_on=date(2026, 11, 1))
    ancient_written = _page(db, nb, 2, written_on=date(1969, 12, 31))
    ancient_created = _page(db, nb, 3)
    _todo(db, user, nb, recent, "Recent")
    _todo(db, user, nb, ancient_written, "Written 1969", created_at=datetime(2026, 3, 1))
    _todo(db, user, nb, ancient_created, "Created 1960", created_at=datetime(1960, 1, 1))
    db.commit()

    # limit 2: the window ends on the 1960 page, so next_cursor carries year 1960 or earlier keys.
    first = client.get(URL, params={"limit": 2}).json()
    assert [g["page_id"] for g in first["groups"]] == [recent.id, ancient_written.id]
    second = client.get(URL, params={"limit": 1, "cursor": first["next_cursor"]}).json()
    assert [g["page_id"] for g in second["groups"]] == [ancient_created.id]
    assert second["next_cursor"] is None
    # The stored date is returned unchanged.
    assert first["groups"][1]["written_on"] == "1969-12-31"

    # A window that ends on the 1960 page produces a cursor the next request accepts.
    by_one = client.get(URL, params={"limit": 3}).json()
    assert by_one["next_cursor"] is None
    only_old = client.get(URL, params={"limit": 1, "cursor": first["next_cursor"]})
    assert only_old.status_code == 200
    page_three = _walk(client)
    assert page_three == [recent.id, ancient_written.id, ancient_created.id]


def test_cursor_after_a_1960_row_is_accepted(client_user, db):  # noqa: F811
    client, user = client_user
    nb = _notebook(db, user, "Old")
    newer = _page(db, nb, 1, written_on=date(2026, 11, 1))
    ancient = _page(db, nb, 2)
    last = _page(db, nb, 3)
    _todo(db, user, nb, newer, "Newer")
    _todo(db, user, nb, ancient, "Created 1960", created_at=datetime(1960, 1, 1))
    _todo(db, user, nb, last, "Created 1950", created_at=datetime(1950, 1, 1))
    db.commit()

    first = client.get(URL, params={"limit": 2}).json()
    assert [g["page_id"] for g in first["groups"]] == [newer.id, ancient.id]
    assert first["next_cursor"] is not None
    nxt = client.get(URL, params={"limit": 2, "cursor": first["next_cursor"]})
    assert nxt.status_code == 200
    assert [g["page_id"] for g in nxt.json()["groups"]] == [last.id]


def test_implausible_written_on_is_ignored_for_ordering(client_user, db):  # noqa: F811
    client, user = client_user
    nb = _notebook(db, user, "Dates")
    normal = _page(db, nb, 1, written_on=date(2026, 12, 1))
    future = _page(db, nb, 2, written_on=date(2099, 1, 1))
    ancient = _page(db, nb, 3, written_on=date(1969, 12, 31))
    _todo(db, user, nb, normal, "Normal", created_at=datetime(2026, 12, 1, 12))
    _todo(db, user, nb, future, "Future", created_at=datetime(2026, 11, 1))
    _todo(db, user, nb, ancient, "Ancient", created_at=datetime(2026, 10, 1))
    db.commit()

    body = client.get(URL).json()

    assert [g["page_id"] for g in body["groups"]] == [normal.id, future.id, ancient.id]
    assert {g["page_id"]: g["written_on"] for g in body["groups"]}[future.id] == "2099-01-01"


def test_bad_cursor_content_is_400(client_user, db):  # noqa: F811
    client, _ = client_user

    def enc(text):
        return base64.urlsafe_b64encode(text.encode()).decode()

    for text in ("x|y", "2026-01-01T00:00:00|0", "2026-01-01T00:00:00|-3", "2026-01-01T00:00:00|99999999999",
                 "2026-01-01T00:00:00", "a|b|c", "2026-13-45T00:00:00|4"):
        assert client.get(URL, params={"cursor": enc(text)}).status_code == 400, text


def test_todos_by_page_handler_is_a_plain_def_so_it_runs_off_the_event_loop():
    import inspect

    from app.api.todos import list_todos_by_page

    assert not inspect.iscoroutinefunction(list_todos_by_page)


def test_todos_page_id_is_indexed(db_engine):
    import sqlalchemy as sa

    indexes = sa.inspect(db_engine).get_indexes("todos")
    assert any(ix["column_names"][:2] == ["user_id", "page_id"] for ix in indexes)
