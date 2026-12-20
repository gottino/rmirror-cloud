"""GET /pages/recent: pages across notebooks, newest arrival first."""

import uuid
from datetime import datetime, timedelta

import pytest

from app.models.notebook import Notebook
from app.models.notebook_page import NotebookPage
from app.models.page import Page
from app.models.sync_record import SyncRecord
from app.models.user import User
from app.schemas.recent_pages import RecentPage
from tests.test_config import test_app  # noqa: F401 - fixture used by client_user
from tests.unit.test_query_counts import API, client_user  # noqa: F401 - fixture

URL = f"{API}/pages/recent"


def _notebook(db, user, name, parent=None, document_type="notebook", full_path=None, deleted=False):
    nb = Notebook(
        user_id=user.id,
        notebook_uuid=str(uuid.uuid4()),
        visible_name=name,
        document_type=document_type,
        parent_uuid=parent.notebook_uuid if parent else None,
        full_path=full_path,
        deleted=deleted,
    )
    db.add(nb)
    db.flush()
    return nb


def _page(db, nb, number, arrived, status="completed", title=None, text="text", removed=False, pdf_s3_key=None):
    """A page that arrived at `arrived` (transcribed time, or updated_at while pending)."""
    page = Page(
        notebook_id=nb.id,
        page_uuid=str(uuid.uuid4()),
        ocr_status=status,
        ocr_text=text,
        title=title,
        pdf_s3_key=pdf_s3_key,
        ocr_completed_at=arrived if status == "completed" else None,
        updated_at=arrived,
        removed_at=datetime(2026, 12, 1) if removed else None,
    )
    db.add(page)
    db.flush()
    db.add(NotebookPage(notebook_id=nb.id, page_id=page.id, page_number=number))
    db.flush()
    return page


def test_newest_first_with_notebook_and_destinations(client_user, db):
    client, user = client_user
    kitchen = _notebook(db, user, "Kitchen")
    journal = _notebook(db, user, "Journal")
    k = _page(db, kitchen, 13, datetime(2026, 12, 18, 18, 42), title="Worktop samples")
    _page(db, journal, 120, datetime(2026, 12, 18, 9, 10))
    db.add(
        SyncRecord(
            user_id=user.id, target_name="notion", item_type="page_text", status="success",
            content_hash="h", external_id="x", page_uuid=k.page_uuid, notebook_uuid=kitchen.notebook_uuid,
        )
    )
    db.commit()

    body = client.get(URL).json()
    assert [(i["notebook_name"], i["page_number"]) for i in body["items"]] == [("Kitchen", 13), ("Journal", 120)]
    first = body["items"][0]
    assert set(first) == set(RecentPage.model_fields)
    assert first["sent_to"] == ["Notion"]
    assert first["title"] == "Worktop samples"
    assert first["notebook_uuid"] == kitchen.notebook_uuid
    assert body["items"][1]["sent_to"] == []
    assert body["next_cursor"] is None
    assert body["today_count"] is None
    assert body["first_sync"] is None


def test_has_pdf_is_true_only_when_the_page_has_a_pdf(client_user, db):
    client, user = client_user
    nb = _notebook(db, user, "Kitchen")
    _page(db, nb, 2, datetime(2026, 12, 18, 18, 42), pdf_s3_key="pdfs/2.pdf")
    _page(db, nb, 1, datetime(2026, 12, 18, 9, 10))
    db.commit()
    items = client.get(URL).json()["items"]
    assert [(i["page_number"], i["has_pdf"]) for i in items] == [(2, True), (1, False)]


def test_arrived_at_is_utc_with_z(client_user, db):
    client, user = client_user
    _page(db, _notebook(db, user, "A"), 1, datetime(2026, 12, 18, 18, 42))
    db.commit()
    items = client.get(URL).json()["items"]
    assert items[0]["arrived_at"] == "2026-12-18T18:42:00Z"


def test_pending_pages_arrive_by_updated_at(client_user, db):
    client, user = client_user
    nb = _notebook(db, user, "A")
    done = _page(db, nb, 1, datetime(2026, 12, 18, 10, 0))
    pending = _page(db, nb, 2, datetime(2026, 12, 18, 11, 0), status="pending_quota", text=None)
    db.commit()
    items = client.get(URL).json()["items"]
    assert [i["id"] for i in items] == [pending.id, done.id]
    assert items[0]["ocr_status"] == "pending_quota"
    assert items[0]["arrived_at"] == "2026-12-18T11:00:00Z"


def test_excludes_removed_pages_deleted_notebooks_and_other_users(client_user, db):
    client, user = client_user
    other = User(email="recent-other@example.com", clerk_user_id="clerk_recent_other")
    db.add(other)
    db.flush()
    live = _page(db, _notebook(db, user, "Live"), 1, datetime(2026, 12, 18, 10, 0))
    _page(db, _notebook(db, user, "Live2"), 1, datetime(2026, 12, 18, 11, 0), removed=True)
    _page(db, _notebook(db, user, "Gone", deleted=True), 1, datetime(2026, 12, 18, 12, 0))
    _page(db, _notebook(db, other, "Theirs"), 1, datetime(2026, 12, 18, 13, 0))
    db.commit()
    body = client.get(URL, params={"today_start": "2026-12-01T00:00:00Z"}).json()
    assert [i["id"] for i in body["items"]] == [live.id]
    assert body["today_count"] == 1


def test_other_users_stream_never_shows_my_pages(client_user, db):
    client, user = client_user
    other = User(email="recent-other2@example.com", clerk_user_id="clerk_recent_other2")
    db.add(other)
    db.flush()
    mine = _page(db, _notebook(db, user, "Mine"), 1, datetime(2026, 12, 18, 10, 0))
    theirs = _page(db, _notebook(db, other, "Theirs"), 1, datetime(2026, 12, 18, 13, 0))
    db.commit()

    from app.services.recent_pages import recent_pages

    mine_ids = [i.id for i in recent_pages(db, user.id, cursor=None, limit=30, folder=None, today_start=None).items]
    their_ids = [i.id for i in recent_pages(db, other.id, cursor=None, limit=30, folder=None, today_start=None).items]
    assert mine_ids == [mine.id]
    assert their_ids == [theirs.id]


def test_cursor_walks_every_page_once_with_ties(client_user, db):
    client, user = client_user
    nb = _notebook(db, user, "A")
    tie = datetime(2026, 12, 18, 10, 0)
    times = [tie, tie, tie, tie, datetime(2026, 12, 18, 11, 0), datetime(2026, 12, 17, 9, 0), datetime(2026, 12, 19, 8, 0)]
    pages = [_page(db, nb, n, t) for n, t in enumerate(times, start=1)]
    db.commit()
    expected = [p.id for p in sorted(pages, key=lambda p: (p.ocr_completed_at, p.id), reverse=True)]

    ids, cursor = [], None
    for _ in range(10):
        params = {"limit": 3}
        if cursor:
            params["cursor"] = cursor
        body = client.get(URL, params=params).json()
        ids.extend(i["id"] for i in body["items"])
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert ids == expected
    assert len(ids) == len(set(ids)) == 7


def test_limit_default_and_cap(client_user, db):
    client, user = client_user
    nb = _notebook(db, user, "A")
    for n in range(1, 36):
        _page(db, nb, n, datetime(2026, 11, 1) + timedelta(days=n))
    db.commit()
    body = client.get(URL).json()
    assert len(body["items"]) == 30
    assert body["next_cursor"] is not None
    assert client.get(URL, params={"limit": 51}).status_code == 422
    assert client.get(URL, params={"limit": 0}).status_code == 422


def test_bad_cursor_is_400(client_user, db):
    client, _ = client_user
    resp = client.get(URL, params={"cursor": "not-a-cursor"})
    assert resp.status_code == 400
    assert resp.json()["detail"] == "Invalid cursor"


def test_cursor_round_trip():
    from app.services.recent_pages import InvalidCursor, decode_cursor, encode_cursor

    moment = datetime(2026, 12, 18, 18, 42, 3, 123456)
    assert decode_cursor(encode_cursor(moment, 42)) == (moment, 42)
    for bad in ("", "x", encode_cursor(moment, 1)[:-3]):
        with pytest.raises(InvalidCursor):
            decode_cursor(bad)


def test_folder_scope(client_user, db):
    client, user = client_user
    house = _notebook(db, user, "House", document_type="folder", full_path="House")
    reno = _notebook(db, user, "Renovation", parent=house, document_type="folder", full_path="House/Renovation")
    kitchen = _notebook(db, user, "Kitchen", parent=reno, full_path="House/Renovation/Kitchen")
    garden = _notebook(db, user, "Garden", parent=house, full_path="House/Garden")
    journal = _notebook(db, user, "Journal", full_path="Journal")
    pk = _page(db, kitchen, 1, datetime(2026, 12, 18, 10, 0))
    pg = _page(db, garden, 1, datetime(2026, 12, 18, 11, 0))
    _page(db, journal, 1, datetime(2026, 12, 18, 12, 0))
    db.commit()

    body = client.get(URL, params={"folder": house.notebook_uuid}).json()
    assert [i["id"] for i in body["items"]] == [pg.id, pk.id]
    body = client.get(URL, params={"folder": reno.notebook_uuid}).json()
    assert [i["id"] for i in body["items"]] == [pk.id]


def test_unknown_or_foreign_folder_is_empty(client_user, db):
    client, user = client_user
    other = User(email="recent-other3@example.com", clerk_user_id="clerk_recent_other3")
    db.add(other)
    db.flush()
    foreign = _notebook(db, other, "Foreign", document_type="folder", full_path="Foreign")
    foreign_nb = _notebook(db, other, "Inside", parent=foreign, full_path="Foreign/Inside")
    _page(db, foreign_nb, 1, datetime(2026, 12, 18, 10, 0))
    _page(db, _notebook(db, user, "Mine"), 1, datetime(2026, 12, 18, 11, 0))
    db.commit()
    for folder in (str(uuid.uuid4()), foreign.notebook_uuid):
        resp = client.get(URL, params={"folder": folder, "today_start": "2026-12-01T00:00:00Z"})
        assert resp.status_code == 200
        body = resp.json()
        assert body["items"] == []
        assert body["next_cursor"] is None
        assert body["today_count"] == 0


def test_today_count(client_user, db):
    client, user = client_user
    nb = _notebook(db, user, "A")
    # Midnight at +01:00 is 23:00 UTC the day before.
    for n, t in enumerate(
        [datetime(2026, 11, 15, 23, 0), datetime(2026, 11, 16, 8, 0), datetime(2026, 11, 16, 20, 0),
         datetime(2026, 11, 15, 22, 59), datetime(2026, 11, 10, 8, 0)],
        start=1,
    ):
        _page(db, nb, n, t)
    db.commit()
    body = client.get(URL, params={"today_start": "2026-11-16T00:00:00+01:00"}).json()
    assert body["today_count"] == 3
    assert len(body["items"]) == 5
    assert client.get(URL).json()["today_count"] is None


# ---------------------------------------------------------------------------
# First-sync summary
# ---------------------------------------------------------------------------

DAY1 = datetime(2026, 12, 1, 9, 0)


def _first_day(db, user, kitchen, journal, total=31, waiting=3):
    """`total` pages in Kitchen and Journal within three hours of DAY1 (Kitchen: 20, rest Journal)."""
    pages = []
    for n in range(total):
        nb = kitchen if n < 20 else journal
        status = "pending_quota" if (nb is kitchen and n < waiting) else "completed"
        pages.append(
            _page(db, nb, n + 1, DAY1 + timedelta(minutes=n * 5), status=status, text=None if status != "completed" else "t")
        )
    return pages


def test_31_pages_on_the_first_day_become_a_summary(client_user, db):
    client, user = client_user
    kitchen = _notebook(db, user, "Kitchen")
    journal = _notebook(db, user, "Journal")
    garden = _notebook(db, user, "Garden")
    _first_day(db, user, kitchen, journal)
    g1 = _page(db, garden, 1, DAY1 + timedelta(days=3))
    g2 = _page(db, garden, 2, DAY1 + timedelta(days=3, minutes=5))
    db.add(
        SyncRecord(
            user_id=user.id, target_name="notion", item_type="page_text", status="success",
            content_hash="h", external_id="x", page_uuid=g1.page_uuid, notebook_uuid=kitchen.notebook_uuid,
        )
    )
    db.commit()

    body = client.get(URL, params={"today_start": "2026-12-01T00:00:00Z"}).json()
    assert [i["id"] for i in body["items"]] == [g2.id, g1.id]
    assert body["next_cursor"] is None
    summary = body["first_sync"]
    assert summary["pages"] == 31
    assert summary["started_at"] == "2026-12-01T09:00:00Z"
    assert summary["ended_at"] == "2026-12-01T11:30:00Z"
    names = [n["name"] for n in summary["notebooks"]]
    assert names == ["Journal", "Kitchen"]  # latest arrival first
    journal_row, kitchen_row = summary["notebooks"]
    assert set(kitchen_row) == {
        "notebook_id", "notebook_uuid", "name", "pages", "transcribed", "waiting", "sent_to", "arrived_at",
    }
    assert (kitchen_row["pages"], kitchen_row["transcribed"], kitchen_row["waiting"]) == (20, 17, 3)
    assert (journal_row["pages"], journal_row["transcribed"], journal_row["waiting"]) == (11, 11, 0)
    assert kitchen_row["sent_to"] == ["Notion"]
    assert journal_row["sent_to"] == []
    assert kitchen_row["arrived_at"] == "2026-12-01T10:35:00Z"
    assert body["today_count"] == 33


def test_exactly_30_pages_is_not_a_first_sync(client_user, db):
    client, user = client_user
    kitchen = _notebook(db, user, "Kitchen")
    journal = _notebook(db, user, "Journal")
    _first_day(db, user, kitchen, journal, total=30)
    db.commit()
    body = client.get(URL).json()
    assert body["first_sync"] is None
    assert len(body["items"]) == 30


def test_summary_only_at_the_end_of_the_stream(client_user, db):
    client, user = client_user
    kitchen = _notebook(db, user, "Kitchen")
    journal = _notebook(db, user, "Journal")
    _first_day(db, user, kitchen, journal)
    garden = _notebook(db, user, "Garden")
    for n in range(40):
        _page(db, garden, n + 1, DAY1 + timedelta(days=3, minutes=n))
    db.commit()

    first = client.get(URL, params={"limit": 30}).json()
    assert len(first["items"]) == 30
    assert first["first_sync"] is None
    assert first["next_cursor"] is not None
    second = client.get(URL, params={"limit": 30, "cursor": first["next_cursor"]}).json()
    assert len(second["items"]) == 10
    assert second["next_cursor"] is None
    assert second["first_sync"]["pages"] == 31
    assert all(i["notebook_name"] == "Garden" for i in first["items"] + second["items"])


def test_summary_respects_the_folder(client_user, db):
    client, user = client_user
    house = _notebook(db, user, "House", document_type="folder", full_path="House")
    kitchen = _notebook(db, user, "Kitchen", parent=house, full_path="House/Kitchen")
    journal = _notebook(db, user, "Journal", full_path="Journal")
    _first_day(db, user, kitchen, journal)
    db.commit()

    body = client.get(URL, params={"folder": house.notebook_uuid}).json()
    assert body["items"] == []
    summary = body["first_sync"]
    assert [n["name"] for n in summary["notebooks"]] == ["Kitchen"]
    assert summary["pages"] == 20


def test_pages_after_the_window_are_streamed(client_user, db):
    client, user = client_user
    kitchen = _notebook(db, user, "Kitchen")
    journal = _notebook(db, user, "Journal")
    _first_day(db, user, kitchen, journal)
    late = _page(db, journal, 99, DAY1 + timedelta(hours=25))
    db.commit()
    body = client.get(URL).json()
    assert [i["id"] for i in body["items"]] == [late.id]
    assert body["first_sync"]["pages"] == 31


def test_first_sync_ignores_other_users_pages(client_user, db):
    client, user = client_user
    other = User(email="recent-other4@example.com", clerk_user_id="clerk_recent_other4")
    db.add(other)
    db.flush()
    theirs = _notebook(db, other, "Theirs")
    for n in range(40):
        _page(db, theirs, n + 1, DAY1 + timedelta(minutes=n))
    mine = _page(db, _notebook(db, user, "Mine"), 1, DAY1 + timedelta(days=5))
    db.commit()
    body = client.get(URL).json()
    assert body["first_sync"] is None
    assert [i["id"] for i in body["items"]] == [mine.id]


def test_arrived_at_with_fractional_seconds_is_utc_with_z(client_user, db):
    client, user = client_user
    _page(db, _notebook(db, user, "A"), 1, datetime(2026, 12, 18, 18, 42, 3, 120000))
    _page(db, _notebook(db, user, "B"), 1, datetime(2026, 12, 18, 18, 42, 3, 123456))
    db.commit()
    stamps = [i["arrived_at"] for i in client.get(URL).json()["items"]]
    assert stamps == ["2026-12-18T18:42:03.123456Z", "2026-12-18T18:42:03.12Z"]


def _cursor(text):
    import base64

    return base64.urlsafe_b64encode(text.encode()).decode()


def test_tampered_cursors_are_400(client_user, db):
    client, _ = client_user
    for bad in (
        "2026-12-18T10:00:00|99999999999999999999",
        "2026-12-18T10:00:00|0",
        "2026-12-18T10:00:00|-5",
        "0001-01-01T00:00:00|5",
        "0001-01-01T00:00:00+14:00|5",
        "2026-12-18T10:00:00|2147483648",
    ):
        resp = client.get(URL, params={"cursor": _cursor(bad)})
        assert resp.status_code == 400, bad
        assert resp.json()["detail"] == "Invalid cursor"


def test_cursor_with_offset_is_the_same_instant_in_utc(client_user, db):
    client, user = client_user
    nb = _notebook(db, user, "A")
    older = _page(db, nb, 1, datetime(2026, 12, 18, 9, 0))
    _page(db, nb, 2, datetime(2026, 12, 18, 11, 0))
    db.commit()
    # 11:00 at +01:00 is 10:00 UTC: only the 09:00 page is older.
    resp = client.get(URL, params={"cursor": _cursor("2026-12-18T11:00:00+01:00|2147483647")})
    assert resp.status_code == 200
    assert [i["id"] for i in resp.json()["items"]] == [older.id]


def test_page_mapped_into_a_second_notebook_is_listed_once(client_user, db):
    client, user = client_user
    home = _notebook(db, user, "Home")
    other = _notebook(db, user, "Other")
    page = _page(db, home, 1, datetime(2026, 12, 18, 9, 0))
    db.add(NotebookPage(notebook_id=other.id, page_id=page.id, page_number=1))
    db.commit()
    items = client.get(URL, params={"today_start": "2026-12-01T00:00:00Z"}).json()
    assert [(i["id"], i["notebook_name"]) for i in items["items"]] == [(page.id, "Home")]
    assert items["today_count"] == 1


def test_summary_is_null_when_the_folder_holds_none_of_the_first_sync(client_user, db):
    client, user = client_user
    house = _notebook(db, user, "House", document_type="folder", full_path="House")
    _notebook(db, user, "Kitchen", parent=house, full_path="House/Kitchen")
    a = _notebook(db, user, "A", full_path="A")
    for n in range(31):
        _page(db, a, n + 1, DAY1 + timedelta(minutes=n))
    db.commit()
    assert client.get(URL).json()["first_sync"]["pages"] == 31
    body = client.get(URL, params={"folder": house.notebook_uuid}).json()
    assert body["items"] == []
    assert body["first_sync"] is None


def test_page_at_exactly_24_hours_is_in_the_summary_not_the_feed(client_user, db):
    client, user = client_user
    nb = _notebook(db, user, "A")
    for n in range(30):
        _page(db, nb, n + 1, DAY1 + timedelta(minutes=n))
    edge = _page(db, nb, 31, DAY1 + timedelta(hours=24))
    after = _page(db, nb, 32, DAY1 + timedelta(hours=24, seconds=1))
    db.commit()
    body = client.get(URL).json()
    assert body["first_sync"]["pages"] == 31
    assert body["first_sync"]["ended_at"] == "2026-12-02T09:00:00Z"
    ids = [i["id"] for i in body["items"]]
    assert ids == [after.id]
    assert edge.id not in ids


def test_folder_name_with_like_wildcards_is_matched_literally(client_user, db):
    client, user = client_user
    folder = _notebook(db, user, "100%_done", document_type="folder", full_path="100%_done")
    inside = _notebook(db, user, "Inside", parent=folder, full_path="100%_done/Inside")
    # "100%_done/%" would also match these if % and _ were wildcards.
    decoy_percent = _notebook(db, user, "Other", full_path="1005_done/Other")
    decoy_underscore = _notebook(db, user, "Other2", full_path="100%xdone/Other2")
    inside_page = _page(db, inside, 1, datetime(2026, 12, 18, 10, 0))
    _page(db, decoy_percent, 1, datetime(2026, 12, 18, 11, 0))
    _page(db, decoy_underscore, 1, datetime(2026, 12, 18, 12, 0))
    db.commit()

    body = client.get(URL, params={"folder": folder.notebook_uuid}).json()
    assert [i["id"] for i in body["items"]] == [inside_page.id]
