"""POST /processing/rm-file with pages from firmware before 3.0 and unreadable files.

Before: a version 5 page and a corrupt file both looked like "no content", so
the upload answered success without a page record and the page stub stayed
"Not synced yet" forever. Now a version 5 page gets a PDF and OCR, and an
unreadable file becomes a FAILED page with a clear reason.
"""

import shutil
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.api.processing import UNREADABLE_PAGE_MESSAGE
from app.core.rm_converter import RMConverter
from app.models.page import OcrStatus, Page
from app.models.quota_usage import QuotaType, QuotaUsage
from tests.rm_lines_writer import ERASER, header, stroke, write_lines
from tests.test_config import test_app  # noqa: F401 - fixture
from tests.unit.test_request_level_risky_paths import (  # noqa: F401 - fixture
    FIXTURES,
    NB_UUID,
    PAGE_UUID,
    _upload_page,
    api,
)

BASE = f"notebooks/{NB_UUID}/pages/{PAGE_UUID}"


def _ocr(text="handwriting"):
    ocr = MagicMock()
    ocr.extract_text_from_pdf = AsyncMock(return_value=text)
    return ocr


def _page(db):
    db.expire_all()
    return db.query(Page).filter_by(page_uuid=PAGE_UUID).one()


def _used(db, user):
    db.expire_all()
    return db.query(QuotaUsage).filter_by(user_id=user.id, quota_type=QuotaType.OCR).one().used


def _stub(db, client):
    """Register the page as a NOT_SYNCED stub, as the metadata sync does."""
    resp = client.post(
        "/v1/sync/metadata",
        json={
            "notebooks": [
                {"uuid": NB_UUID, "visible_name": "Old notebook", "pages": [PAGE_UUID]}
            ]
        },
    )
    assert resp.status_code == 200, resp.text
    assert _page(db).ocr_status == OcrStatus.NOT_SYNCED


@pytest.mark.parametrize("version", [3, 5])
def test_v5_page_gets_a_pdf_and_ocr(db, api, version):  # noqa: F811
    client, user, storage = api
    seen = {}

    def fake_pdf(self, svg):
        seen["svg"] = svg
        return b"%PDF-1.4 v5"

    ocr = _ocr()
    with patch.object(RMConverter, "svg_to_pdf_bytes", fake_pdf), patch(
        "app.api.processing.OCRService", return_value=ocr
    ):
        resp = _upload_page(client, write_lines([[stroke(), stroke()]], version=version))

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["page_count"] == 1 and body["ocr_status"] == "completed"
    assert body["extracted_text"] == "handwriting"
    assert seen["svg"].count("<polyline") == 2
    ocr.extract_text_from_pdf.assert_awaited_once_with(b"%PDF-1.4 v5")

    page = _page(db)
    assert page.id == body["page_id"]
    assert page.ocr_status == OcrStatus.COMPLETED and page.ocr_text == "handwriting"
    assert page.pdf_s3_key == f"users/{user.id}/{BASE}.pdf"
    assert storage.stored[page.pdf_s3_key] == b"%PDF-1.4 v5"
    assert _used(db, user) == 1


def test_v5_page_replaces_a_not_synced_stub(db, api):  # noqa: F811
    client, _, _ = api
    _stub(db, client)

    with patch.object(RMConverter, "svg_to_pdf_bytes", lambda self, svg: b"%PDF"), patch(
        "app.api.processing.OCRService", return_value=_ocr()
    ):
        resp = _upload_page(client, write_lines([[stroke()]]))

    assert resp.status_code == 200, resp.text
    page = _page(db)
    assert page.ocr_status == OcrStatus.COMPLETED and page.pdf_s3_key


@pytest.mark.skipif(shutil.which("rsvg-convert") is None, reason="rsvg-convert not installed")
def test_v5_page_through_the_real_pdf_conversion(db, api):  # noqa: F811
    client, _, storage = api
    ocr = _ocr()
    with patch("app.api.processing.OCRService", return_value=ocr):
        resp = _upload_page(client, write_lines([[stroke()]]))
    assert resp.status_code == 200, resp.text
    assert ocr.extract_text_from_pdf.await_args.args[0].startswith(b"%PDF")
    assert storage.stored[_page(db).pdf_s3_key].startswith(b"%PDF")


@pytest.mark.parametrize(
    "layers", [[[]], [[stroke(ERASER)]]], ids=["blank", "eraser-only"]
)
def test_blank_v5_page_keeps_todays_no_content_answer(db, api, layers):  # noqa: F811
    client, user, storage = api
    ocr = _ocr()
    with patch("app.api.processing.OCRService", return_value=ocr):
        resp = _upload_page(client, write_lines(layers))

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["page_count"] == 0 and body["page_id"] is None
    ocr.extract_text_from_pdf.assert_not_awaited()
    assert db.query(Page).count() == 0 and storage.stored == {}


@pytest.mark.parametrize(
    "rm_bytes",
    [
        (FIXTURES / "corrupted_page.rm").read_bytes(),
        write_lines([[stroke(), stroke()]])[:70],  # truncated
        header(4) + b"\0" * 16,  # unknown version
    ],
    ids=["garbage", "truncated-v5", "unknown-version"],
)
def test_unreadable_file_becomes_a_failed_page(db, api, rm_bytes):  # noqa: F811
    client, user, storage = api
    ocr = _ocr()
    with patch("app.api.processing.OCRService", return_value=ocr):
        resp = _upload_page(client, rm_bytes)

    # Still a 200, so the agent records the upload and does not retry it in a loop
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["success"] is True and body["extracted_text"] == ""
    assert body["ocr_status"] == "failed"
    ocr.extract_text_from_pdf.assert_not_awaited()

    page = _page(db)
    assert page.id == body["page_id"]
    assert page.ocr_status == OcrStatus.FAILED
    assert page.ocr_error == UNREADABLE_PAGE_MESSAGE
    assert page.pdf_s3_key is None and page.ocr_text is None
    # The original bytes are kept, so the page can be re-processed later
    assert storage.stored[page.s3_key] == rm_bytes
    assert page.file_hash
    assert _used(db, user) == 0


def test_unreadable_file_marks_a_not_synced_stub_failed(db, api):  # noqa: F811
    client, _, _ = api
    _stub(db, client)

    resp = _upload_page(client, (FIXTURES / "corrupted_page.rm").read_bytes())

    assert resp.status_code == 200, resp.text
    page = _page(db)
    assert page.ocr_status == OcrStatus.FAILED and page.ocr_error == UNREADABLE_PAGE_MESSAGE


def test_failed_page_is_processed_when_a_readable_version_arrives(db, api):  # noqa: F811
    client, _, _ = api
    _upload_page(client, (FIXTURES / "corrupted_page.rm").read_bytes())
    assert _page(db).ocr_status == OcrStatus.FAILED

    with patch.object(RMConverter, "svg_to_pdf_bytes", lambda self, svg: b"%PDF"), patch(
        "app.api.processing.OCRService", return_value=_ocr("fixed")
    ):
        resp = _upload_page(client, write_lines([[stroke()]]))

    assert resp.status_code == 200, resp.text
    page = _page(db)
    assert page.ocr_status == OcrStatus.COMPLETED and page.ocr_text == "fixed"
    assert page.ocr_error is None and page.pdf_s3_key


def test_unreadable_upload_does_not_overwrite_a_readable_page(db, api):  # noqa: F811
    """E.g. a file caught half-written: the earlier, readable version stays."""
    client, user, storage = api
    good = write_lines([[stroke()]])
    with patch.object(RMConverter, "svg_to_pdf_bytes", lambda self, svg: b"%PDF good"), patch(
        "app.api.processing.OCRService", return_value=_ocr("kept")
    ):
        _upload_page(client, good)
    before = _page(db)
    hash_before, rm_key = before.file_hash, before.s3_key

    resp = _upload_page(client, good[:70])

    assert resp.status_code == 200, resp.text
    assert resp.json()["ocr_status"] == "completed"
    page = _page(db)
    assert page.ocr_status == OcrStatus.COMPLETED and page.ocr_text == "kept"
    assert page.file_hash == hash_before
    assert storage.stored[rm_key] == good
    assert _used(db, user) == 1
