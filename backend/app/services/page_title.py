"""Page title and written date, derived from a page's transcript.

The title is the first markdown heading (levels 1 to 3) that is not itself a
date line; the written date is the page's first date line. Callers commit.
"""
import re
from datetime import date

from app.models.page import Page
from app.processors.todo_extractor import extract_page_date, parse_date_line

TITLE_MAX_LENGTH = 300

_HEADING_RE = re.compile(r"^#{1,3}\s+(.+)$")
_TRAILING_HASHES_RE = re.compile(r"\s+#+\s*$")
_DOUBLE_MARKS_RE = re.compile(r"\*\*|__|~~|`")
# A single * or _ only counts as emphasis at the edge of a word, so that
# snake_case stays intact.
_SINGLE_MARKS_RE = re.compile(r"(?<!\w)[*_]|[*_](?!\w)")
_WHITESPACE_RE = re.compile(r"\s+")


def _clean_heading(text: str) -> str:
    text = _TRAILING_HASHES_RE.sub("", text)
    text = _DOUBLE_MARKS_RE.sub("", text)
    text = _SINGLE_MARKS_RE.sub("", text)
    return _WHITESPACE_RE.sub(" ", text).strip()


def derive_title(ocr_text: str | None) -> str | None:
    """The first non-date heading of the transcript, or None."""
    for line in (ocr_text or "").splitlines():
        match = _HEADING_RE.match(line.rstrip())
        if not match:
            continue
        heading = _clean_heading(match.group(1))
        if not heading or parse_date_line(heading) is not None:
            continue
        return heading[:TITLE_MAX_LENGTH].rstrip()
    return None


def derive_written_on(ocr_text: str | None) -> date | None:
    """The date of the transcript's first date line, or None."""
    found = extract_page_date(ocr_text)
    return found.date() if found else None


def apply_page_title(page: Page) -> bool:
    """Set page.title and page.written_on from page.ocr_text.

    Returns True if either changed. The caller commits.
    """
    title = derive_title(page.ocr_text)
    written_on = derive_written_on(page.ocr_text)
    changed = page.title != title or page.written_on != written_on
    if changed:
        page.title = title
        page.written_on = written_on
    return changed
