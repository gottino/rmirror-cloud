"""Page.title and Page.written_on follow the transcript at every write site."""

from datetime import date

import pytest

from app.models.notebook import Notebook
from app.jobs.process_pending_pages import record_ocr_failure
from app.models.page import Page
from app.services.page_events import on_ocr_completed
from tests.conftest import create_user_with_quota
from tests.test_config import test_app  # noqa: F401 - fixture
from tests.unit.test_todo_pipeline import api  # noqa: F401 - fixture


@pytest.fixture
def test_notebook(db):
    """A notebook of its own (the shared fixture uses a removed column name)."""
    user = create_user_with_quota(db, email="titles@example.com", used=0, limit=100)
    notebook = Notebook(
        notebook_uuid="2b6f0c1e-7a4d-4e8b-9c3a-5d1e8f7a6b40",
        user_id=user.id,
        visible_name="Titles",
        document_type="notebook",
    )
    db.add(notebook)
    db.commit()
    return notebook


@pytest.mark.asyncio
async def test_upload_sets_title_and_date(db, api):  # noqa: F811
    upload, _, _ = api
    upload("**Date: 16-11-2026**\n---\n## Worktop samples\nOak")
    page = db.query(Page).one()
    assert (page.title, page.written_on) == ("Worktop samples", date(2026, 11, 16))


@pytest.mark.asyncio
async def test_reupload_without_heading_clears_title(db, api):  # noqa: F811
    upload, _, _ = api
    upload("## Worktop samples\nOak")
    upload("Only a line of text")
    db.expire_all()
    page = db.query(Page).one()
    assert page.title is None
    assert page.written_on is None


def test_ocr_failure_clears_title(db, test_notebook):
    page = Page(
        notebook_id=test_notebook.id,
        page_uuid="p1",
        ocr_status="completed",
        ocr_text="## Old",
        title="Old",
        written_on=date(2026, 1, 1),
    )
    record_ocr_failure(page)
    assert page.title is None and page.written_on is None


def test_on_ocr_completed_fills_a_missing_title(db, test_notebook):
    page = Page(
        notebook_id=test_notebook.id,
        page_uuid="p2",
        ocr_status="completed",
        ocr_text="## Beds",
    )
    db.add(page)
    db.commit()
    on_ocr_completed(db, page, test_notebook)
    db.expire_all()
    assert db.get(Page, page.id).title == "Beds"
