"""Title and written date derived from a page's transcript."""
from datetime import date

import pytest

from app.models.page import Page
from app.services.page_title import apply_page_title, derive_title, derive_written_on


@pytest.mark.parametrize(
    "text, expected",
    [
        ("**Date: 16-11-2026**\n---\n## Worktop samples\nOak, oiled", "Worktop samples"),
        ("# **Call with _Marta_**", "Call with Marta"),
        ("### `Plan` ~~old~~ new ##", "Plan old new"),
        ("## 20-11-2026\n## Real heading", "Real heading"),
        ("## \n### Next", "Next"),
        ("#### Too deep\n#hashtag", None),
        ("Just text\n- [ ] a todo", None),
        ("", None),
        (None, None),
        ("## Überschrift für Größe", "Überschrift für Größe"),
        ("# Città è così", "Città è così"),
        ("## plan for snake_case names", "plan for snake_case names"),
    ],
)
def test_derive_title(text, expected):
    assert derive_title(text) == expected


def test_title_is_capped():
    assert derive_title("## " + "a" * 400) == "a" * 300


@pytest.mark.parametrize(
    "text, expected",
    [
        ("**Date: 16-11-2026**\n---\n## X", date(2026, 11, 16)),
        ("Date: 16/11/26", date(2026, 11, 16)),
        ("**Date: 16.11.2026**", date(2026, 11, 16)),
        ("**Date: 31-02-2026**", None),
        ("Met on 16-11-2026 at the shop", None),
        ("## A\n**Date: 01-12-2026**\n**Date: 02-12-2026**", date(2026, 12, 1)),
        (None, None),
    ],
)
def test_derive_written_on(text, expected):
    assert derive_written_on(text) == expected


@pytest.mark.parametrize(
    "text", ["\x00", "#" * 10_000, "## **", "**Date: 99-99-9999**", "\n" * 5000]
)
def test_never_raises(text):
    derive_title(text)
    derive_written_on(text)


def test_apply_page_title_reports_change():
    page = Page(ocr_text="## Beds for spring\n**Date: 03-11-2026**")
    assert apply_page_title(page) is True
    assert (page.title, page.written_on) == ("Beds for spring", date(2026, 11, 3))
    assert apply_page_title(page) is False
    page.ocr_text = None
    assert apply_page_title(page) is True and page.title is None and page.written_on is None
