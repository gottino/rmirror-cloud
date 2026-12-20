"""Fill Page.title and Page.written_on for pages transcribed before they existed.

Run by hand, never from deploy. The first line only reports (it writes
nothing, so it doubles as the measurement); the second writes:

    cd /var/www/rmirror-cloud/backend && poetry run python -m app.jobs.backfill_page_titles
    cd /var/www/rmirror-cloud/backend && poetry run python -m app.jobs.backfill_page_titles --apply

It covers completed pages with a non-empty transcript, removed pages
included. Output is counts only: transcripts and titles are private notes.

Read-only SQL for production, to run after --apply:

    SELECT count(*)                                              AS transcribed,
           count(*) FILTER (WHERE title IS NOT NULL)             AS titled,
           round(100.0 * count(*) FILTER (WHERE title IS NOT NULL) / nullif(count(*), 0), 1) AS titled_pct,
           count(*) FILTER (WHERE written_on IS NOT NULL)        AS dated
    FROM pages
    WHERE ocr_status = 'completed' AND coalesce(ocr_text, '') <> '' AND removed_at IS NULL;
    -- Per user: add  JOIN notebooks n ON n.id = pages.notebook_id  and  GROUP BY n.user_id
"""

import argparse
import sys
from dataclasses import dataclass

from sqlalchemy import select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models.page import OcrStatus, Page
from app.services.page_title import apply_page_title


@dataclass
class BackfillReport:
    scanned: int  # completed pages with non-empty text
    titled: int  # of those, pages that get (or have) a title
    dated: int  # of those, pages that get (or have) a written date
    changed: int  # rows whose title or date differs from the stored value


def backfill_page_titles(db: Session, *, apply: bool, batch_size: int = 500) -> BackfillReport:
    """Derive title and written date for every transcribed page, in id order.

    With apply=False nothing is written: each batch is rolled back.
    """
    report = BackfillReport(0, 0, 0, 0)
    last_id = 0
    while True:
        pages = db.scalars(
            select(Page)
            .where(
                Page.id > last_id,
                Page.ocr_status == OcrStatus.COMPLETED.value,
                Page.ocr_text.isnot(None),
                Page.ocr_text != "",
            )
            .order_by(Page.id)
            .limit(batch_size)
        ).all()
        if not pages:
            return report
        last_id = pages[-1].id
        changes = []
        for page in pages:
            report.scanned += 1
            if apply_page_title(page):
                report.changed += 1
                changes.append((page.id, page.title, page.written_on))
            if page.title is not None:
                report.titled += 1
            if page.written_on is not None:
                report.dated += 1
        if apply:
            # Write through Core with updated_at set to itself: the ORM would
            # fire Page.updated_at's onupdate and make old pages look edited.
            db.expire_all()  # drop the ORM-side edits; the Core update replaces them
            for page_id, title, written_on in changes:
                db.execute(
                    update(Page)
                    .where(Page.id == page_id)
                    .values(title=title, written_on=written_on, updated_at=Page.updated_at)
                    .execution_options(synchronize_session=False)
                )
            db.commit()
        else:
            db.rollback()


def _batch_size(value: str) -> int:
    try:
        number = int(value)
    except ValueError:
        number = 0
    if number < 1:
        raise argparse.ArgumentTypeError("must be an integer of at least 1")
    return number


def _pct(part: int, whole: int) -> float:
    return 100.0 * part / whole if whole else 0.0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Backfill page titles and written dates.")
    parser.add_argument("--apply", action="store_true", help="write the changes (default: report only)")
    parser.add_argument("--batch-size", type=_batch_size, default=500)
    args = parser.parse_args(argv)

    db = SessionLocal()
    try:
        report = backfill_page_titles(db, apply=args.apply, batch_size=args.batch_size)
    except SQLAlchemyError as exc:
        # Print the class only: the message carries bound parameters (titles).
        db.rollback()
        print(f"backfill failed: {type(exc).__name__}", file=sys.stderr)
        return 1
    finally:
        db.close()
    print(
        f"scanned={report.scanned} "
        f"titled={report.titled} ({_pct(report.titled, report.scanned):.1f}%) "
        f"dated={report.dated} ({_pct(report.dated, report.scanned):.1f}%) "
        f"changed={report.changed}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
