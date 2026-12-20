"""The hand-run backfill of Page.title and Page.written_on."""

from unittest.mock import patch

import pytest

from app.jobs.backfill_page_titles import BackfillReport, backfill_page_titles, main
from app.models.notebook import Notebook
from app.models.page import Page
from tests.conftest import create_user_with_quota


@pytest.fixture
def seeded(db):
    user = create_user_with_quota(db, email="backfill@example.com", used=0, limit=100)
    notebook = Notebook(
        notebook_uuid="7c1d9e52-3b8a-4f6e-a2d4-0e5b9c8f1a63",
        user_id=user.id,
        visible_name="Backfill",
        document_type="notebook",
    )
    db.add(notebook)
    db.flush()
    rows = [
        ("p1", "completed", "**Date: 16-11-2026**\n---\n## Worktop samples\nOak"),
        ("p2", "completed", "Just a line of text"),
        ("p3", "completed", ""),
        ("p4", "pending_quota", "## Not transcribed yet"),
    ]
    for page_uuid, status, text in rows:
        db.add(Page(notebook_id=notebook.id, page_uuid=page_uuid, ocr_status=status, ocr_text=text))
    db.commit()
    return notebook


def test_dry_run_reports_and_writes_nothing(db, seeded):
    report = backfill_page_titles(db, apply=False, batch_size=2)
    assert (report.scanned, report.titled, report.dated, report.changed) == (2, 1, 1, 1)
    db.expire_all()
    assert db.query(Page).filter(Page.title.isnot(None)).count() == 0
    assert db.query(Page).filter(Page.written_on.isnot(None)).count() == 0


def test_apply_writes_and_is_idempotent(db, seeded):
    assert backfill_page_titles(db, apply=True, batch_size=2).changed == 1
    assert backfill_page_titles(db, apply=True, batch_size=2).changed == 0
    assert db.query(Page).filter(Page.title.isnot(None)).count() == 1
    assert db.query(Page).filter(Page.written_on.isnot(None)).count() == 1


def test_removed_pages_are_included(db, seeded):
    from datetime import datetime

    db.query(Page).filter(Page.page_uuid == "p1").update({"removed_at": datetime.utcnow()})
    db.commit()
    assert backfill_page_titles(db, apply=True).changed == 1


def test_main_closes_its_session():
    with patch("app.jobs.backfill_page_titles.SessionLocal") as factory, patch(
        "app.jobs.backfill_page_titles.backfill_page_titles",
        return_value=BackfillReport(0, 0, 0, 0),
    ):
        assert main([]) == 0
    factory.return_value.close.assert_called_once()


def test_main_output_has_counts_only(capsys):
    with patch("app.jobs.backfill_page_titles.SessionLocal"), patch(
        "app.jobs.backfill_page_titles.backfill_page_titles",
        return_value=BackfillReport(4, 3, 1, 3),
    ):
        main([])
    assert capsys.readouterr().out.strip() == (
        "scanned=4 titled=3 (75.0%) dated=1 (25.0%) changed=3"
    )
