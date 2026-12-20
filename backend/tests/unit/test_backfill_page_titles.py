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
    db.expire_all()
    titled = db.query(Page).filter(Page.title.isnot(None)).one()
    assert titled.page_uuid == "p1"
    assert titled.title == "Worktop samples"


def test_apply_keeps_updated_at(db, seeded):
    from datetime import datetime

    old = datetime(2025, 1, 2, 3, 4, 5)
    db.query(Page).update({"updated_at": old})
    db.commit()
    assert backfill_page_titles(db, apply=True).changed == 1
    db.expire_all()
    assert db.query(Page).filter(Page.title.isnot(None)).count() == 1
    assert {p.updated_at for p in db.query(Page).all()} == {old}


def test_main_reports_database_errors_without_details(capsys):
    from sqlalchemy.exc import SQLAlchemyError

    secret = "Private heading"
    with patch("app.jobs.backfill_page_titles.SessionLocal") as factory, patch(
        "app.jobs.backfill_page_titles.backfill_page_titles",
        side_effect=SQLAlchemyError(f"UPDATE pages SET title='{secret}'"),
    ):
        assert main(["--apply"]) == 1
    captured = capsys.readouterr()
    assert captured.err.strip() == "backfill failed: SQLAlchemyError"
    assert secret not in captured.out + captured.err
    factory.return_value.rollback.assert_called_once()
    factory.return_value.close.assert_called_once()


@pytest.mark.parametrize("value", ["0", "-5", "x"])
def test_main_rejects_bad_batch_size(value, capsys):
    with pytest.raises(SystemExit) as exit_info:
        main(["--batch-size", value])
    assert exit_info.value.code != 0
    assert "batch-size" in capsys.readouterr().err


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
