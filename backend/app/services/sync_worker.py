"""Background worker for processing sync queue."""

import asyncio
import json
import logging
import re
import time
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy import text, update
from sqlalchemy.orm import Session

from app.core.sync_engine import (
    ContentFingerprint,
    SyncErrorKind,
    SyncItem,
    SyncItemType,
    SyncResult,
)
from app.core.upserts import dialect_insert
from app.database import SessionLocal
from app.integrations.registry import PAGE_REMOVAL, create_target, supports
from app.models.notebook import Notebook
from app.models.page import Page
from app.models.sync_record import IntegrationConfig, SyncQueue, SyncRecord, SyncStatus
from app.models.todo import Todo
from app.services.fingerprinting import fingerprint_todo

logger = logging.getLogger(__name__)


# Retry/backoff policy for *transient* sync failures (network errors, provider
# 5xx / rate limits). Permanent failures — missing integration config, deleted
# page/todo, unknown target, revoked credentials, archived Notion blocks — are
# not retried and are marked 'failed' directly.
#
# MAX_SYNC_RETRIES is the total number of failed attempts before an item is
# dead-lettered: 8 attempts back off 60s, 120s, ... capped at 1h, so an item
# survives roughly a two-hour provider outage.
MAX_SYNC_RETRIES = 8
RETRY_BASE_DELAY_SECONDS = 60
RETRY_MAX_DELAY_SECONDS = 3600  # cap a single backoff at 1 hour

# A RATE_LIMITED result defers the row without using a retry attempt. To keep a
# permanently rate-limited row from being deferred forever, the consecutive
# deferrals are counted in the row's metadata_json; after this many, the next
# rate-limited result is handled as an ordinary transient failure (backoff and
# attempt cap). Any other outcome resets the count.
MAX_RATE_LIMIT_DEFERRALS = 20
RATE_LIMIT_DEFERRALS_KEY = "rate_limit_deferrals"
RATE_LIMIT_GROWTH_STEP = timedelta(seconds=30)
RATE_LIMIT_GROWTH_STEPS_MAX = 10
RATE_LIMIT_MAX_DELAY = timedelta(seconds=RETRY_MAX_DELAY_SECONDS)

# A claimed row is 'processing' with started_at stamped at claim time and again
# just before each item runs. A row still 'processing' this long after its
# started_at belongs to a worker that died (deploy, crash, OOM kill), so the
# next sweep takes it back. Must comfortably exceed the slowest single item.
PROCESSING_LEASE = timedelta(minutes=10)

# A target reports PARENT_GONE when the notebook's page in it was archived or
# deleted. The worker then forgets that notebook's records and requeues, so the
# next attempt recreates the page. If the same queue row hits it again within
# this window, it is handled as an ordinary transient failure instead (no loop).
PARENT_GONE_GUARD = timedelta(hours=1)
PARENT_GONE_REQUEUE_DELAY = timedelta(seconds=5)
# Priority for the notebook's other pages requeued after PARENT_GONE
# (background work, like the initial sync).
PARENT_GONE_RESYNC_PRIORITY = 8

# Used only when a result carries no error_kind (targets that do not classify
# their errors): a FAILED result whose message matches this is permanent:
# retrying can't fix revoked credentials, a bad request, or a block the user
# archived (CLAUDE.md: treat archived blocks as deleted). Anything else is
# assumed transient.
_PERMANENT_ERROR = re.compile(
    r"archived|unauthori[sz]ed|forbidden|not found|could not find|invalid token"
    r"|\b(400|401|403|404)\b",
    re.IGNORECASE,
)


def compute_retry_delay(retry_count: int) -> timedelta:
    """Exponential backoff for the Nth failed attempt (retry_count >= 1), capped.

    retry_count=1 -> 60s, 2 -> 120s, 3 -> 240s, ... up to RETRY_MAX_DELAY_SECONDS.
    """
    exponent = max(retry_count - 1, 0)
    delay = RETRY_BASE_DELAY_SECONDS * (2 ** exponent)
    return timedelta(seconds=min(delay, RETRY_MAX_DELAY_SECONDS))


def apply_sync_failure(
    queue_item: "SyncQueue", error_message: str, *, now: Optional[datetime] = None
) -> bool:
    """Record a transient failure on a queue item.

    Increments retry_count exactly once. While under MAX_SYNC_RETRIES the item is
    returned to 'pending' with a future scheduled_at so the poller retries it
    after a backoff; once the retries are exhausted it is dead-lettered ('failed').

    Returns True if the item was rescheduled for retry, False if dead-lettered.
    """
    now = now or datetime.utcnow()
    queue_item.retry_count += 1
    queue_item.error_message = error_message

    if queue_item.retry_count >= MAX_SYNC_RETRIES:
        queue_item.status = 'failed'
        return False

    queue_item.status = 'pending'
    queue_item.scheduled_at = now + compute_retry_delay(queue_item.retry_count)
    return True


def apply_sync_result(
    queue_item: "SyncQueue", result: SyncResult, *, now: Optional[datetime] = None
) -> str:
    """Record a sync result that wasn't a success, using the target's own status.

    - SKIPPED (e.g. empty page): nothing to sync, so the item is completed.
    - error_kind RATE_LIMITED: back to 'pending' at ``retry_after`` (default
      30s); no retry attempt is used up.
    - error_kind AUTH or PERMANENT: 'failed', no retry.
    - error_kind TRANSIENT or PARENT_GONE (when the worker did not handle it
      itself): transient, see below.
    - No error_kind: FAILED with a permanent cause (see _PERMANENT_ERROR) is
      'failed', no retry.
    - RETRY, or any other FAILED: transient, rescheduled via apply_sync_failure,
      no earlier than the target's ``retry_after`` when it gives one.

    Returns "skipped", "retry" or "failed".
    """
    now = now or datetime.utcnow()

    if result.status == SyncStatus.SKIPPED:
        _set_rate_limit_deferrals(queue_item, 0)
        queue_item.status = 'completed'
        queue_item.completed_at = now
        queue_item.error_message = None
        return "skipped"

    message = result.error_message or "sync failed"
    retry_after = getattr(result, "retry_after", None)
    if not isinstance(retry_after, datetime):
        retry_after = None
    kind = getattr(result, "error_kind", None)
    if not isinstance(kind, SyncErrorKind):
        kind = None

    if kind is SyncErrorKind.RATE_LIMITED:
        deferrals = _get_rate_limit_deferrals(queue_item)
        if deferrals < MAX_RATE_LIMIT_DEFERRALS:
            # The provider asked us to slow down; that is not a failed attempt.
            deferrals += 1
            _set_rate_limit_deferrals(queue_item, deferrals)
            delay = max(
                (retry_after - now) if retry_after else timedelta(0),
                RATE_LIMIT_GROWTH_STEP * min(deferrals, RATE_LIMIT_GROWTH_STEPS_MAX),
            )
            queue_item.status = 'pending'
            queue_item.error_message = message
            queue_item.scheduled_at = now + min(delay, RATE_LIMIT_MAX_DELAY)
            return "retry"
        # Deferred too often in a row: fall through to the ordinary transient path.
    else:
        _set_rate_limit_deferrals(queue_item, 0)

    if kind is not None:
        permanent = kind in (SyncErrorKind.AUTH, SyncErrorKind.PERMANENT)
    else:
        permanent = result.status == SyncStatus.FAILED and bool(_PERMANENT_ERROR.search(message))
    if permanent:
        queue_item.status = 'failed'
        queue_item.error_message = message
        return "failed"

    if not apply_sync_failure(queue_item, message, now=now):
        return "failed"
    if retry_after and retry_after > queue_item.scheduled_at:
        queue_item.scheduled_at = retry_after
    return "retry"


def _load_json(raw: Optional[str]) -> dict:
    try:
        value = json.loads(raw) if raw else {}
    except (TypeError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _get_rate_limit_deferrals(queue_item: "SyncQueue") -> int:
    value = _load_json(queue_item.metadata_json).get(RATE_LIMIT_DEFERRALS_KEY)
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def _set_rate_limit_deferrals(queue_item: "SyncQueue", count: int) -> None:
    meta = _load_json(queue_item.metadata_json)
    if count > 0:
        meta[RATE_LIMIT_DEFERRALS_KEY] = count
    elif RATE_LIMIT_DEFERRALS_KEY in meta:
        del meta[RATE_LIMIT_DEFERRALS_KEY]
    else:
        return
    queue_item.metadata_json = json.dumps(meta) if meta else None


def handle_parent_gone(
    db: Session, queue_item: "SyncQueue", result: SyncResult, *, now: Optional[datetime] = None
) -> bool:
    """React to PARENT_GONE: the notebook's page in the target was archived/deleted.

    Deletes the notebook-level SyncRecord and every other SyncRecord of that
    notebook for this user and target (their blocks lived on the gone page),
    requeues the notebook's other synced pages, and puts this row back to
    'pending' after a short delay without using up a retry. The next attempt
    then finds no notebook record and creates a new notebook page.

    Returns False, changing nothing, when this row already did this within
    PARENT_GONE_GUARD (or has no notebook); the caller then records an
    ordinary failure.
    """
    now = now or datetime.utcnow()
    if not queue_item.notebook_uuid:
        return False

    meta = _load_json(queue_item.metadata_json)
    last = meta.get("parent_gone_at")
    if last:
        try:
            if now - datetime.fromisoformat(last) < PARENT_GONE_GUARD:
                return False
        except (TypeError, ValueError):
            pass

    records = (
        db.query(SyncRecord)
        .filter(
            SyncRecord.user_id == queue_item.user_id,
            SyncRecord.target_name == queue_item.target_name,
            SyncRecord.notebook_uuid == queue_item.notebook_uuid,
        )
        .all()
    )
    resync = [
        r for r in records
        if r.item_type == 'page_text'
        and r.page_uuid
        and r.item_id
        and r.page_uuid != queue_item.page_uuid
    ]
    for record in records:
        db.delete(record)

    already_pending = {
        page_uuid
        for (page_uuid,) in db.query(SyncQueue.page_uuid).filter(
            SyncQueue.user_id == queue_item.user_id,
            SyncQueue.target_name == queue_item.target_name,
            SyncQueue.notebook_uuid == queue_item.notebook_uuid,
            SyncQueue.status == 'pending',
            SyncQueue.item_type == 'page_text',
        )
    }
    for record in resync:
        if record.page_uuid in already_pending:
            continue
        db.add(
            SyncQueue(
                user_id=queue_item.user_id,
                item_type='page_text',
                item_id=record.item_id,
                content_hash=record.content_hash,
                page_uuid=record.page_uuid,
                notebook_uuid=record.notebook_uuid,
                page_number=record.page_number,
                target_name=queue_item.target_name,
                status='pending',
                priority=PARENT_GONE_RESYNC_PRIORITY,
                scheduled_at=now + PARENT_GONE_REQUEUE_DELAY,
            )
        )

    meta["parent_gone_at"] = now.isoformat()
    queue_item.metadata_json = json.dumps(meta)
    queue_item.status = 'pending'
    queue_item.scheduled_at = now + PARENT_GONE_REQUEUE_DELAY
    queue_item.error_message = result.error_message or "Notebook page gone in target; recreating"
    logger.warning(
        "Notebook page gone in %s for notebook %s; dropped %d sync record(s), "
        "requeued %d page(s)",
        queue_item.target_name,
        queue_item.notebook_uuid,
        len(records),
        len(resync),
        extra={
            "event": "sync.parent_gone",
            "queue_id": queue_item.id,
            "target": queue_item.target_name,
            "notebook_uuid": queue_item.notebook_uuid,
        },
    )
    return True


def reclaim_stale_processing(db: Session, *, now: Optional[datetime] = None) -> tuple[int, int]:
    """Take back queue rows stranded in 'processing' by a worker that went away.

    A row whose ``started_at`` is older than PROCESSING_LEASE (or NULL) is
    treated as abandoned. It counts as one failed attempt (retry_count + 1), like
    apply_sync_failure, and is either returned to 'pending' or, once
    MAX_SYNC_RETRIES is reached, dead-lettered as 'failed'.

    Unlike apply_sync_failure no backoff is applied: the row did not fail, its
    worker vanished, so it is retryable immediately (scheduled_at = now). The
    attempt cap still bounds a row that keeps killing its worker.

    Done as two set-based UPDATE statements rather than read-then-write per row,
    so two uvicorn workers sweeping at once are safe: the loser of a row lock
    re-checks ``status = 'processing'`` and skips rows the winner already moved.

    Returns (requeued, dead_lettered).
    """
    now = now or datetime.utcnow()
    cutoff = now - PROCESSING_LEASE
    stale = (
        SyncQueue.status == 'processing',
        (SyncQueue.started_at.is_(None)) | (SyncQueue.started_at < cutoff),
    )

    dead = db.execute(
        update(SyncQueue)
        .where(*stale, SyncQueue.retry_count + 1 >= MAX_SYNC_RETRIES)
        .values(
            status='failed',
            retry_count=SyncQueue.retry_count + 1,
            error_message=(
                f"Abandoned in 'processing' after {MAX_SYNC_RETRIES} attempts "
                "(worker stopped before finishing); giving up"
            ),
            updated_at=now,
        )
        .execution_options(synchronize_session=False)
    ).rowcount
    requeued = db.execute(
        update(SyncQueue)
        .where(*stale, SyncQueue.retry_count + 1 < MAX_SYNC_RETRIES)
        .values(
            status='pending',
            retry_count=SyncQueue.retry_count + 1,
            scheduled_at=now,
            error_message="Reclaimed: worker stopped before finishing this item",
            updated_at=now,
        )
        .execution_options(synchronize_session=False)
    ).rowcount
    db.commit()

    if requeued or dead:
        logger.warning(
            "Reclaimed stale 'processing' sync items: %d requeued, %d dead-lettered",
            requeued,
            dead,
            extra={"event": "sync.reclaim", "requeued": requeued, "dead_lettered": dead},
        )
    return requeued, dead


class SyncWorker:
    """Background worker that processes items from the sync queue."""

    def __init__(self, poll_interval: int = 5):
        """
        Initialize sync worker.

        Args:
            poll_interval: Seconds to wait between checking for new items (default: 5)
        """
        self.poll_interval = poll_interval
        self.running = False
        self._task: Optional[asyncio.Task] = None
        self._last_drip_check: Optional[float] = None
        # Hourly todo-status reconcile; the first run is an hour after start-up
        # (not at start-up, so a deploy does not hit Todoist / Notion at once).
        self._last_todo_reconcile: float = time.time()
        self._reconcile_task: Optional[asyncio.Task] = None
        # The loop the worker runs on, set in start(): wake() may be called from threads
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        # Round-robin cursor (last user id handled) for retroactive OCR
        self._pending_quota_cursor = 0
        self._last_queue_prune: Optional[float] = None
        self._last_page_purge: Optional[float] = None
        # Set by wake() to end the poll wait early; cleared once the wait ends
        self._wake = asyncio.Event()

    def wake(self) -> None:
        """Ask the worker to poll now instead of waiting out the interval.

        Never blocks and is safe from any thread (the webhooks call it from
        ``asyncio.to_thread``): from another thread the event is set through
        the worker's loop. Does nothing when the worker has no running loop.
        Repeated calls before the worker loops again count as one.
        """
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        try:
            on_worker_loop = asyncio.get_running_loop() is loop
        except RuntimeError:  # called from a thread without a running loop
            on_worker_loop = False
        if on_worker_loop:
            self._wake.set()
            return
        try:
            loop.call_soon_threadsafe(self._wake.set)
        except RuntimeError:  # the loop closed in the meantime
            pass

    async def _wait_for_next_poll(self) -> None:
        """Sleep until the poll interval passes or wake() is called."""
        try:
            await asyncio.wait_for(self._wake.wait(), timeout=self.poll_interval)
        except asyncio.TimeoutError:
            pass  # the normal case: nobody woke us
        self._wake.clear()

    async def start(self):
        """Start the background worker."""
        if self.running:
            logger.warning("Sync worker already running")
            return

        self.running = True
        self._loop = asyncio.get_running_loop()
        self._task = asyncio.create_task(self._run())
        logger.info(f"🔄 Sync worker started (poll interval: {self.poll_interval}s)")

    async def stop(self):
        """Stop the background worker."""
        if not self.running:
            return

        self.running = False
        self._loop = None
        if self._reconcile_task is not None:
            self._reconcile_task.cancel()
            try:
                await self._reconcile_task
            except asyncio.CancelledError:
                pass
            self._reconcile_task = None
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        logger.info("🛑 Sync worker stopped")

    async def _run(self):
        """Main worker loop that polls the queue and processes items."""
        logger.info("Starting sync worker main loop")

        while self.running:
            try:
                # Process pending items
                await self._process_pending_items()

                # Rebuild combined notebook PDFs that have gone quiet (debounced)
                await self._process_dirty_notebook_pdfs()

                # OCR pages left PENDING_QUOTA once their owner's quota has room again
                await self._process_pending_quota_pages()

                # Delete old finished queue rows (about hourly, small batches)
                self._prune_sync_queue()

                # Purge pages removed on the tablet long ago (about hourly)
                await self._purge_removed_pages()

                # Check drip emails every hour
                if self._last_drip_check is None or (time.time() - self._last_drip_check) > 3600:
                    try:
                        from app.services.drip_email_service import get_drip_email_service
                        drip_service = get_drip_email_service()
                        await drip_service.process_all_drips()
                        self._last_drip_check = time.time()
                    except Exception as e:
                        logger.error(f"Error processing drip emails: {e}")

                # Catch todo status changes whose webhook was missed (about hourly)
                await self._reconcile_todo_states()

                # Wait before next poll
                await self._wait_for_next_poll()

            except asyncio.CancelledError:
                logger.info("Sync worker cancelled")
                break
            except Exception as e:
                logger.error(f"Error in sync worker loop: {e}", exc_info=True)
                # Continue running even if there's an error
                await self._wait_for_next_poll()

    async def _process_pending_items(self, limit: int = 10):
        """
        Process pending items from the queue.

        Args:
            limit: Maximum number of items to process in one batch
        """
        db: Session = SessionLocal()
        try:
            # Recover rows a dead worker left in 'processing' before claiming more.
            reclaim_stale_processing(db)

            # Get pending items with row-level locking to prevent race conditions
            # FOR UPDATE SKIP LOCKED ensures each worker gets different items
            pending_items = (
                db.query(SyncQueue)
                .filter(
                    SyncQueue.status == 'pending',
                    SyncQueue.scheduled_at <= datetime.utcnow(),
                )
                .order_by(
                    SyncQueue.priority.asc(),  # Lower number = higher priority
                    SyncQueue.created_at.asc(),  # FIFO within same priority
                )
                .limit(limit)
                .with_for_update(skip_locked=True)
                .all()
            )

            if not pending_items:
                return

            logger.info(
                "Processing %d pending sync items",
                len(pending_items),
                extra={"event": "sync.batch", "batch_size": len(pending_items)},
            )

            # Mark all items as 'processing' immediately to prevent other workers
            # from picking them up (FOR UPDATE locks are released on commit)
            claimed_ids = [item.id for item in pending_items]
            index = -1  # position of the item in flight, for cancellation cleanup
            for item in pending_items:
                item.status = 'processing'
                item.started_at = datetime.utcnow()
            db.commit()

            try:
                for index, queue_item in enumerate(pending_items):
                    try:
                        # Renew the lease: a long batch must not have its later
                        # items reclaimed while this worker is alive. Guarded on
                        # status so an item another sweep already reclaimed
                        # (we were stalled past the lease) is not run twice.
                        renewed = db.execute(
                            update(SyncQueue)
                            .where(
                                SyncQueue.id == queue_item.id,
                                SyncQueue.status == 'processing',
                            )
                            .values(started_at=datetime.utcnow())
                            .execution_options(synchronize_session=False)
                        ).rowcount
                        db.commit()
                        if not renewed:
                            logger.warning(
                                "Sync item %s was reclaimed before it started; skipping",
                                queue_item.id,
                            )
                            continue
                        db.refresh(queue_item)
                        await self._process_queue_item(db, queue_item)
                    except Exception as e:
                        # The failed attempt may have left the session needing a
                        # rollback (e.g. an IntegrityError on commit); discard its
                        # partial writes before recording the failure.
                        db.rollback()
                        # Unexpected exceptions (network, provider 5xx) are transient:
                        # reschedule with backoff, or dead-letter once retries exhausted.
                        retrying = apply_sync_failure(queue_item, str(e))
                        logger.error(
                            "Sync item failed",
                            exc_info=True,
                            extra={
                                "event": "sync.retry" if retrying else "sync.fail",
                                "queue_id": queue_item.id,
                                "target": queue_item.target_name,
                                "error": str(e),
                                "retry_count": queue_item.retry_count,
                                "retrying": retrying,
                                "next_attempt_at": (
                                    queue_item.scheduled_at.isoformat() if retrying else None
                                ),
                            },
                        )
                        try:
                            db.commit()
                        except Exception:
                            # Leave this item for later; keep processing the batch.
                            db.rollback()
                            logger.error(
                                "Could not record sync failure",
                                exc_info=True,
                                extra={"event": "sync.fail_unrecorded", "queue_id": queue_item.id},
                            )
            except asyncio.CancelledError:
                # Shutdown mid-batch: hand back the claimed rows not yet started
                # so they do not wait out the lease. The item in flight (if any)
                # is left to the lease reclaim, since it may have partly synced.
                self._release_unstarted(db, claimed_ids[index + 1:])
                raise
        finally:
            db.close()

    @staticmethod
    def _release_unstarted(db: Session, ids: list[int]) -> None:
        """Return claimed-but-unstarted rows to 'pending' (no attempt counted)."""
        if not ids:
            return
        try:
            db.rollback()
            db.execute(
                update(SyncQueue)
                .where(SyncQueue.id.in_(ids), SyncQueue.status == 'processing')
                .values(status='pending', started_at=None)
                .execution_options(synchronize_session=False)
            )
            db.commit()
        except Exception:
            # Best effort: the lease reclaim recovers them anyway.
            db.rollback()
            logger.error("Could not release unstarted sync items", exc_info=True)

    async def _process_dirty_notebook_pdfs(self):
        """Rebuild combined notebook PDFs for notebooks that have gone quiet.

        Page uploads mark a notebook dirty (``pdf_dirty_at``) instead of
        rebuilding the combined PDF inline; this debounced sweep rebuilds once
        per burst. Failures are logged and isolated per notebook.
        """
        from app.dependencies import get_storage_service
        from app.services.notebook_pdf import rebuild_dirty_notebook_pdfs

        db: Session = SessionLocal()
        try:
            storage = get_storage_service()
            rebuilt = await rebuild_dirty_notebook_pdfs(db, storage)
            if rebuilt:
                logger.info("Rebuilt %d combined notebook PDF(s)", rebuilt)
        except Exception as e:
            logger.error(f"Error rebuilding dirty notebook PDFs: {e}", exc_info=True)
        finally:
            db.close()

    async def _process_pending_quota_pages(self):
        """Retroactive OCR for pages uploaded while their owner's quota was exhausted.

        Quota resets happen lazily in request code, which must not start
        background work; instead each poll looks for users that have
        ``PENDING_QUOTA`` pages and quota room again, and OCRs a bounded batch
        of their pages, newest first. Users are claimed per worker process, so
        running several uvicorn workers is safe.
        """
        from app.jobs.process_pending_pages import process_pending_quota_pages

        db: Session = SessionLocal()
        try:
            processed, self._pending_quota_cursor = await process_pending_quota_pages(
                db, after_user_id=self._pending_quota_cursor
            )
            if processed:
                logger.info("Retroactively OCR'd %d pending-quota page(s)", processed)
        except Exception as e:
            logger.error(f"Error processing pending-quota pages: {e}", exc_info=True)
        finally:
            db.close()

    def _prune_sync_queue(self, interval_seconds: int = 3600):
        """Delete finished sync_queue rows past their retention, about once an hour.

        Retention comes from the SYNC_QUEUE_*_RETENTION_DAYS settings. Only
        completed and failed queue rows are deleted, in bounded batches (see
        ``prune_sync_queue``); sync_records and content are never touched.
        """
        if self._last_queue_prune is not None and (
            time.time() - self._last_queue_prune
        ) < interval_seconds:
            return
        self._last_queue_prune = time.time()

        from app.config import get_settings
        from app.services.sync_queue import prune_sync_queue

        settings = get_settings()
        db: Session = SessionLocal()
        try:
            deleted = prune_sync_queue(
                db,
                completed_days=settings.sync_queue_completed_retention_days,
                failed_days=settings.sync_queue_failed_retention_days,
            )
            if deleted:
                logger.info("Pruned %d finished sync_queue row(s)", deleted)
        except Exception as e:
            db.rollback()
            logger.error(f"Error pruning sync queue: {e}", exc_info=True)
        finally:
            db.close()

    async def _reconcile_todo_states(self):
        """Start the hourly todo-status reconcile as its own task; never waits for it.

        It can take minutes with many users, and the poll loop must keep
        pushing queued items meanwhile. At most one run exists per worker; the
        timestamp is set when a run starts, so a failing run is not retried
        before the next hour.
        """
        from app.services.todo_reconcile import TODO_RECONCILE_INTERVAL_SECONDS

        if self._reconcile_task is not None and not self._reconcile_task.done():
            return
        if (time.time() - self._last_todo_reconcile) < TODO_RECONCILE_INTERVAL_SECONDS:
            return
        self._last_todo_reconcile = time.time()
        self._reconcile_task = asyncio.create_task(self._run_todo_reconcile())

    async def _run_todo_reconcile(self):
        """Body of the reconcile task: with several uvicorn processes only one runs it at a time
        (a PostgreSQL advisory lock taken and released here; SQLite needs none)."""
        from app.jobs.process_pending_pages import advisory_claim
        from app.services.todo_reconcile import (
            TODO_RECONCILE_LOCK_CLASS,
            reconcile_all_todo_targets,
        )

        db: Session = SessionLocal()
        try:
            with advisory_claim(db, TODO_RECONCILE_LOCK_CLASS, 0) as claimed:
                if not claimed:
                    return
                changed = await reconcile_all_todo_targets(SessionLocal)
                if changed:
                    logger.info("Todo reconcile applied %d remote state change(s)", changed)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.error(f"Error reconciling todo states: {type(e).__name__}")
        finally:
            db.close()

    async def _purge_removed_pages(self):
        """Delete pages removed more than PAGE_PURGE_AFTER_DAYS ago, about once an hour.

        A bounded batch per run (``purge_removed_pages``). On PostgreSQL one
        worker process at a time holds an advisory lock for it; a page whose
        stored files could not be deleted stays for the next run.
        """
        from app.dependencies import get_storage_service
        from app.jobs.process_pending_pages import advisory_claim
        from app.services.page_removal import (
            PAGE_PURGE_INTERVAL_SECONDS,
            PAGE_PURGE_LOCK_CLASS,
            purge_removed_pages,
        )

        if self._last_page_purge is not None and (
            time.time() - self._last_page_purge
        ) < PAGE_PURGE_INTERVAL_SECONDS:
            return
        self._last_page_purge = time.time()

        db: Session = SessionLocal()
        try:
            with advisory_claim(db, PAGE_PURGE_LOCK_CLASS, 0) as claimed:
                if not claimed:
                    return
                purged = await purge_removed_pages(db, get_storage_service())
                if purged:
                    logger.info("Purged %d removed page(s)", purged)
        except Exception as e:
            db.rollback()
            logger.error(f"Error purging removed pages: {e}", exc_info=True)
        finally:
            db.close()

    async def _process_queue_item(self, db: Session, queue_item: SyncQueue):
        """
        Process a single queue item.

        Args:
            db: Database session
            queue_item: Queue item to process
        """
        # retry_count is only bumped on actual failures (see apply_sync_failure),
        # not on every attempt — a successful sync must leave it untouched.
        _item_start = time.monotonic()

        logger.info(
            "Processing queue item %d: %s -> %s",
            queue_item.id,
            queue_item.item_type,
            queue_item.target_name,
            extra={
                "event": "sync.start",
                "queue_id": queue_item.id,
                "target": queue_item.target_name,
                "page_uuid": getattr(queue_item, "page_uuid", None),
                "notebook_uuid": getattr(queue_item, "notebook_uuid", None),
            },
        )

        # Get integration config
        config = (
            db.query(IntegrationConfig)
            .filter(
                IntegrationConfig.user_id == queue_item.user_id,
                IntegrationConfig.target_name == queue_item.target_name,
                IntegrationConfig.is_enabled == True,
            )
            .first()
        )

        if not config:
            logger.warning(
                f"No active integration found for {queue_item.target_name}"
            )
            queue_item.status = 'failed'
            queue_item.error_message = f"Integration {queue_item.target_name} not active"
            db.commit()
            return

        # Credentials this server cannot decrypt (e.g. encrypted under another
        # environment's key) will not become readable by retrying: fail the
        # item for good. The user has to reconnect the integration.
        if config.get_config_or_none() is None:
            queue_item.status = 'failed'
            queue_item.error_message = (
                f"Stored {queue_item.target_name} credentials cannot be decrypted; "
                f"reconnect the integration"
            )
            db.commit()
            return

        # The target registry says which item types each target accepts
        if not supports(queue_item.target_name, queue_item.item_type):
            logger.warning(
                f"Target {queue_item.target_name} does not accept {queue_item.item_type} items"
            )
            queue_item.status = 'failed'
            queue_item.error_message = (
                f"Target {queue_item.target_name} does not accept {queue_item.item_type} items"
            )
            db.commit()
            return

        # Process based on item type
        if queue_item.item_type == 'page_text':
            await self._process_page_sync(db, queue_item, config, _item_start)
        elif queue_item.item_type == 'notebook_metadata':
            await self._process_notebook_metadata_sync(db, queue_item, config, _item_start)
        elif queue_item.item_type == 'todo':
            await self._process_todo_sync(db, queue_item, config, _item_start)
        elif queue_item.item_type == PAGE_REMOVAL:
            await self._process_page_removal(db, queue_item, config, _item_start)
        else:
            logger.warning(f"Unsupported item type: {queue_item.item_type}")
            queue_item.status = 'failed'
            queue_item.error_message = f"Unsupported item type: {queue_item.item_type}"
            db.commit()

    async def _process_page_sync(
        self,
        db: Session,
        queue_item: SyncQueue,
        config: IntegrationConfig,
        _item_start: float = 0.0,
    ):
        """
        Process a page text sync.

        Args:
            db: Database session
            queue_item: Queue item
            config: Integration config
            _item_start: Monotonic start time for duration tracking
        """
        # Get the page data
        page = db.query(Page).filter(Page.id == int(queue_item.item_id)).first()
        if not page:
            logger.warning(f"Page {queue_item.item_id} not found")
            queue_item.status = 'failed'
            queue_item.error_message = "Page not found"
            db.commit()
            return

        if page.removed_at is not None:
            # Deleted on the tablet since this row was queued; restoring the
            # page queues it again.
            logger.info(f"Page {page.id} was removed; not syncing it to {queue_item.target_name}")
            queue_item.status = 'completed'
            queue_item.completed_at = datetime.utcnow()
            db.commit()
            return

        # Get notebook info
        notebook = db.query(Notebook).filter(Notebook.id == page.notebook_id).first()

        # Get decrypted config
        config_dict = config.get_config()

        target = create_target(queue_item.target_name, config_dict)

        # Check if the NOTEBOOK was previously synced to get the parent Notion page ID
        # This prevents creating multiple Notion pages for the same notebook
        notebook_record = (
            db.query(SyncRecord)
            .filter(
                SyncRecord.user_id == queue_item.user_id,
                SyncRecord.notebook_uuid == queue_item.notebook_uuid,
                SyncRecord.item_type == 'notebook',
                SyncRecord.target_name == queue_item.target_name,
            )
            .first()
        )

        existing_notebook_page_id = notebook_record.external_id if notebook_record else None

        # Check if this PAGE was previously synced to get the existing Notion block ID
        # Use page_uuid as the primary identifier (reMarkable's unique page ID)
        existing_record = (
            db.query(SyncRecord)
            .filter(
                SyncRecord.user_id == queue_item.user_id,
                SyncRecord.page_uuid == queue_item.page_uuid,
                SyncRecord.target_name == queue_item.target_name,
            )
            .first()
        )

        existing_block_id = existing_record.external_id if existing_record else None
        existing_content_hash = existing_record.content_hash if existing_record else None
        # Old blocks a previous update appended over but could not delete.
        stale_block_ids = (
            _load_json(existing_record.metadata_json).get("stale_block_ids") or []
            if existing_record
            else []
        )

        # Check if content actually changed
        content_changed = existing_content_hash != queue_item.content_hash

        if existing_record and not content_changed:
            # Content unchanged, skip sync
            logger.info(f"⏭️ Page {queue_item.page_number} unchanged, skipping Notion sync")
            queue_item.status = 'completed'
            queue_item.completed_at = datetime.utcnow()
            db.commit()
            return

        # Blocks other pages of this notebook are recorded at; the target never
        # adopts or deletes these when looking for this page's own toggle.
        claimed_block_ids = [
            external_id
            for (external_id,) in db.query(SyncRecord.external_id).filter(
                SyncRecord.user_id == queue_item.user_id,
                SyncRecord.target_name == queue_item.target_name,
                SyncRecord.notebook_uuid == queue_item.notebook_uuid,
                SyncRecord.item_type != 'notebook',
                SyncRecord.page_uuid != queue_item.page_uuid,
            )
        ]

        # Create sync item with existing IDs if available
        metadata = json.loads(queue_item.metadata_json) if queue_item.metadata_json else {}
        sync_item = SyncItem(
            item_type=SyncItemType.PAGE_TEXT,
            item_id=str(page.id),
            content_hash=queue_item.content_hash,
            data={
                'page_uuid': queue_item.page_uuid,
                'notebook_uuid': queue_item.notebook_uuid,
                'page_number': queue_item.page_number,
                'text': page.ocr_text or '',
                'notebook_name': notebook.visible_name if notebook else 'Unknown',
                'existing_block_id': existing_block_id,  # Pass existing page block ID
                'existing_notebook_page_id': existing_notebook_page_id,  # Pass existing notebook page ID
                'stale_block_ids': stale_block_ids,
                'claimed_block_ids': claimed_block_ids,
                'user_id': queue_item.user_id,
                **metadata
            },
            source_table='pages',
            created_at=page.created_at,
            updated_at=page.updated_at,
        )

        # Sync the item
        result = await target.sync_item(sync_item)

        if result.success:
            # Check if sync record already exists (upsert pattern)
            # Use page_uuid (reMarkable's unique page identifier), not content_hash
            # since content_hash changes when page content changes
            existing_record = (
                db.query(SyncRecord)
                .filter(
                    SyncRecord.user_id == queue_item.user_id,
                    SyncRecord.page_uuid == queue_item.page_uuid,
                    SyncRecord.target_name == queue_item.target_name,
                )
                .first()
            )

            result_metadata = result.metadata or {}
            if existing_record:
                # Update existing record with new content hash and block ID
                existing_record.external_id = result.target_id
                existing_record.content_hash = queue_item.content_hash
                existing_record.status = 'success'
                existing_record.synced_at = datetime.utcnow()
                existing_record.updated_at = datetime.utcnow()
                self._store_stale_block_ids(existing_record, result_metadata)
                logger.info(f"Updated existing sync record for page {page.id}")
            else:
                # Create new sync record
                sync_record = SyncRecord(
                    user_id=queue_item.user_id,
                    target_name=queue_item.target_name,
                    item_type=queue_item.item_type,
                    item_id=queue_item.item_id,
                    content_hash=queue_item.content_hash,
                    external_id=result.target_id,
                    status='success',
                    synced_at=datetime.utcnow(),
                    page_uuid=queue_item.page_uuid,
                    notebook_uuid=queue_item.notebook_uuid,
                    page_number=queue_item.page_number,
                )
                self._store_stale_block_ids(sync_record, result_metadata)
                db.add(sync_record)

            # If a new notebook page was created in Notion, also create a SyncRecord for it
            # This prevents duplicate notebook pages on future syncs
            if result_metadata.get('notebook_created') and result_metadata.get('notebook_page_id'):
                notebook_page_id = result_metadata['notebook_page_id']
                # Check if notebook SyncRecord already exists (shouldn't happen but be safe)
                existing_notebook_record = (
                    db.query(SyncRecord)
                    .filter(
                        SyncRecord.user_id == queue_item.user_id,
                        SyncRecord.notebook_uuid == queue_item.notebook_uuid,
                        SyncRecord.item_type == 'notebook',
                        SyncRecord.target_name == queue_item.target_name,
                    )
                    .first()
                )
                if not existing_notebook_record:
                    notebook_sync_record = SyncRecord(
                        user_id=queue_item.user_id,
                        target_name=queue_item.target_name,
                        item_type='notebook',
                        item_id=str(notebook.id) if notebook else '',
                        external_id=notebook_page_id,
                        content_hash='notebook',  # Placeholder - notebooks don't have content hash
                        status='success',
                        synced_at=datetime.utcnow(),
                        notebook_uuid=queue_item.notebook_uuid,
                    )
                    db.add(notebook_sync_record)
                    logger.info(
                        f"📒 Created notebook sync record for {queue_item.notebook_uuid} "
                        f"-> Notion page {notebook_page_id}"
                    )

            # Mark queue item as completed
            _set_rate_limit_deferrals(queue_item, 0)
            queue_item.status = 'completed'
            queue_item.completed_at = datetime.utcnow()

            duration_ms = round((time.monotonic() - _item_start) * 1000, 1)
            logger.info(
                "Sync item completed: page %d -> %s",
                page.id,
                queue_item.target_name,
                extra={
                    "event": "sync.done",
                    "queue_id": queue_item.id,
                    "target": queue_item.target_name,
                    "duration_ms": duration_ms,
                    "page_uuid": queue_item.page_uuid,
                    "notebook_uuid": queue_item.notebook_uuid,
                },
            )
        elif (
            getattr(result, "error_kind", None) is SyncErrorKind.PARENT_GONE
            and handle_parent_gone(db, queue_item, result)
        ):
            pass  # requeued to recreate the notebook page; logged by the helper
        else:
            duration_ms = round((time.monotonic() - _item_start) * 1000, 1)
            outcome = apply_sync_result(queue_item, result)
            logger.log(
                logging.INFO if outcome == "skipped" else logging.ERROR,
                "Sync item %s: page %d: %s",
                outcome,
                page.id,
                result.error_message,
                extra={
                    "event": f"sync.{'fail' if outcome == 'failed' else outcome}",
                    "queue_id": queue_item.id,
                    "target": queue_item.target_name,
                    "duration_ms": duration_ms,
                    "error": result.error_message,
                    "retrying": outcome == "retry",
                },
            )

        db.commit()

    async def _process_notebook_metadata_sync(
        self,
        db: Session,
        queue_item: SyncQueue,
        config: IntegrationConfig,
        _item_start: float = 0.0,
    ):
        """Write a notebook's properties (title, path, page count, dates) to the target.

        The payload is rebuilt from the database now, so the latest metadata is
        written even if it changed after the row was queued. On success one
        ``notebook_metadata`` SyncRecord per notebook and target holds the hash
        last written; queue_sync uses it to skip unchanged metadata.
        """
        from app.services.sync_queue import notebook_metadata_payload

        notebook_uuid = queue_item.notebook_uuid or queue_item.item_id
        notebook = (
            db.query(Notebook)
            .filter(
                Notebook.user_id == queue_item.user_id,
                Notebook.notebook_uuid == notebook_uuid,
            )
            .first()
        )
        if not notebook:
            logger.info(f"Notebook {notebook_uuid} no longer exists; skipping metadata sync")
            queue_item.status = 'completed'
            queue_item.completed_at = datetime.utcnow()
            db.commit()
            return

        data = notebook_metadata_payload(notebook)
        content_hash = ContentFingerprint.for_notebook_metadata(data)

        # Already written with this exact metadata (e.g. by another row for the
        # same notebook): nothing to push.
        record = (
            db.query(SyncRecord)
            .filter(
                SyncRecord.user_id == queue_item.user_id,
                SyncRecord.target_name == queue_item.target_name,
                SyncRecord.item_type == 'notebook_metadata',
                SyncRecord.notebook_uuid == notebook.notebook_uuid,
            )
            .first()
        )
        if record is not None and record.status == 'success' and record.content_hash == content_hash:
            _set_rate_limit_deferrals(queue_item, 0)
            queue_item.status = 'completed'
            queue_item.completed_at = datetime.utcnow()
            queue_item.error_message = None
            db.commit()
            return

        target = create_target(queue_item.target_name, config.get_config())
        sync_item = SyncItem(
            item_type=SyncItemType.NOTEBOOK_METADATA,
            item_id=notebook.notebook_uuid,
            content_hash=content_hash,
            data=data,
            source_table='notebooks',
            created_at=notebook.created_at,
            updated_at=notebook.updated_at,
        )

        result = await target.sync_item(sync_item)
        duration_ms = round((time.monotonic() - _item_start) * 1000, 1)

        if result.success:
            now = datetime.utcnow()
            # One record per (user, target, notebook), enforced by the partial
            # unique index uq_sync_notebook_metadata. Upsert against it so two
            # workers finishing rows for the same notebook cannot collide.
            insert_stmt = dialect_insert(db, SyncRecord).values(
                user_id=queue_item.user_id,
                target_name=queue_item.target_name,
                item_type='notebook_metadata',
                item_id=notebook.notebook_uuid,
                notebook_uuid=notebook.notebook_uuid,
                content_hash=content_hash,
                external_id=result.target_id or "",
                status='success',
                error_message=None,
                synced_at=now,
                created_at=now,
                updated_at=now,
            )
            db.execute(
                insert_stmt.on_conflict_do_update(
                    index_elements=['user_id', 'target_name', 'notebook_uuid'],
                    index_where=text("item_type = 'notebook_metadata'"),
                    set_={
                        'content_hash': insert_stmt.excluded.content_hash,
                        'external_id': insert_stmt.excluded.external_id,
                        'status': insert_stmt.excluded.status,
                        'error_message': None,
                        'synced_at': insert_stmt.excluded.synced_at,
                        'updated_at': insert_stmt.excluded.updated_at,
                    },
                )
            )
            if record is not None:
                db.expire(record)

            _set_rate_limit_deferrals(queue_item, 0)
            queue_item.status = 'completed'
            queue_item.completed_at = now
            logger.info(
                "Metadata sync completed: notebook %s -> %s",
                notebook.notebook_uuid,
                queue_item.target_name,
                extra={
                    "event": "sync.done",
                    "queue_id": queue_item.id,
                    "target": queue_item.target_name,
                    "duration_ms": duration_ms,
                    "notebook_uuid": notebook.notebook_uuid,
                },
            )
        else:
            outcome = apply_sync_result(queue_item, result)
            logger.log(
                logging.INFO if outcome == "skipped" else logging.ERROR,
                "Metadata sync %s: notebook %s: %s",
                outcome,
                notebook.notebook_uuid,
                result.error_message,
                extra={
                    "event": f"sync.{'fail' if outcome == 'failed' else outcome}",
                    "queue_id": queue_item.id,
                    "target": queue_item.target_name,
                    "duration_ms": duration_ms,
                    "error": result.error_message,
                    "retrying": outcome == "retry",
                },
            )

        db.commit()

    async def _process_page_removal(
        self,
        db: Session,
        queue_item: SyncQueue,
        config: IntegrationConfig,
        _item_start: float = 0.0,
    ):
        """Delete a removed page's toggle block from the notebook's Notion page.

        The block is the page's SyncRecord ``external_id`` (plus old blocks an
        update could not delete). Once Notion confirms they are gone (missing
        or archived counts), the SyncRecord is deleted, so restoring the page
        later syncs a new toggle at its position. Nothing to do when the page
        was restored meanwhile or was never synced. Failures are retried like
        page syncs (rate limits deferred, transient errors backed off).
        """
        def complete() -> None:
            _set_rate_limit_deferrals(queue_item, 0)
            queue_item.status = 'completed'
            queue_item.completed_at = datetime.utcnow()
            queue_item.error_message = None
            db.commit()

        page = db.query(Page).filter(Page.id == int(queue_item.item_id)).first()
        if page is not None and page.removed_at is None:
            logger.info(f"Page {page.id} was restored; keeping its {queue_item.target_name} block")
            complete()
            return

        record = (
            db.query(SyncRecord)
            .filter(
                SyncRecord.user_id == queue_item.user_id,
                SyncRecord.page_uuid == queue_item.page_uuid,
                SyncRecord.target_name == queue_item.target_name,
                SyncRecord.item_type == 'page_text',
            )
            .first()
        )
        if record is None or not queue_item.page_uuid:
            complete()
            return

        notebook_record = (
            db.query(SyncRecord)
            .filter(
                SyncRecord.user_id == queue_item.user_id,
                SyncRecord.notebook_uuid == record.notebook_uuid,
                SyncRecord.item_type == 'notebook',
                SyncRecord.target_name == queue_item.target_name,
            )
            .first()
        )
        notebook_page_id = notebook_record.external_id if notebook_record else None

        block_ids = [
            b
            for b in dict.fromkeys(
                [record.external_id, *(_load_json(record.metadata_json).get("stale_block_ids") or [])]
            )
            if b
            # Never archive the notebook page itself through a stale id.
            and (not notebook_page_id or b.replace("-", "") != notebook_page_id.replace("-", ""))
        ]

        result = None
        if not notebook_page_id:
            # Without the notebook's Notion page the stored ids cannot be
            # checked, so nothing is deleted in Notion; the record is forgotten.
            logger.warning(
                "No notebook record for removed page %s; leaving %s untouched",
                queue_item.page_uuid,
                queue_item.target_name,
            )
        else:
            target = create_target(queue_item.target_name, config.get_config())
            for block_id in block_ids:
                result = await target.remove_page_block(block_id, notebook_page_id)
                if not result.success:
                    break

        duration_ms = round((time.monotonic() - _item_start) * 1000, 1)
        if result is None or result.success:
            db.delete(record)
            logger.info(
                "Removed page %s from %s",
                queue_item.page_uuid,
                queue_item.target_name,
                extra={
                    "event": "sync.page_removed",
                    "queue_id": queue_item.id,
                    "target": queue_item.target_name,
                    "duration_ms": duration_ms,
                    "page_uuid": queue_item.page_uuid,
                    "notebook_uuid": queue_item.notebook_uuid,
                },
            )
            complete()
            # The page may have been restored while Notion was being called.
            # That restore saw the record still in place and queued nothing,
            # so queue the page's sync here: it recreates the toggle.
            if page is not None:
                db.refresh(page)
                if page.removed_at is None and page.ocr_text:
                    from app.services.page_events import enqueue_integration_syncs

                    notebook = db.query(Notebook).filter(Notebook.id == page.notebook_id).first()
                    if notebook is not None:
                        logger.info(f"Page {page.id} was restored during its removal; re-syncing it")
                        enqueue_integration_syncs(db, page, notebook)
            return

        outcome = apply_sync_result(queue_item, result)
        logger.log(
            logging.INFO if outcome == "skipped" else logging.ERROR,
            "Page removal %s: page %s: %s",
            outcome,
            queue_item.page_uuid,
            result.error_message,
            extra={
                "event": f"sync.{'fail' if outcome == 'failed' else outcome}",
                "queue_id": queue_item.id,
                "target": queue_item.target_name,
                "duration_ms": duration_ms,
                "error": result.error_message,
                "retrying": outcome == "retry",
            },
        )
        db.commit()

    @staticmethod
    def _store_stale_block_ids(record: SyncRecord, result_metadata: dict) -> None:
        """Keep the target's undeleted old block ids in the record's metadata_json."""
        if not isinstance(result_metadata, dict) or "stale_block_ids" not in result_metadata:
            return
        meta = _load_json(record.metadata_json)
        stale = [b for b in (result_metadata.get("stale_block_ids") or []) if b]
        if stale:
            meta["stale_block_ids"] = stale
        else:
            meta.pop("stale_block_ids", None)
        record.metadata_json = json.dumps(meta) if meta else None

    async def _process_todo_sync(
        self,
        db: Session,
        queue_item: SyncQueue,
        config: IntegrationConfig,
        _item_start: float = 0.0,
    ):
        """Process a todo sync to Todoist or Notion Todos.

        The todo is read now, so the target gets its current text and completed
        state; the sync record keeps the hash of what was sent. A removed todo
        is not sent (its remote task is left as it is).
        """
        # Get the todo
        todo = db.query(Todo).filter(Todo.id == int(queue_item.item_id)).first()
        if not todo:
            logger.warning(f"Todo {queue_item.item_id} not found")
            queue_item.status = 'failed'
            queue_item.error_message = "Todo not found"
            db.commit()
            return

        # Get notebook info
        notebook = db.query(Notebook).filter(Notebook.id == todo.notebook_id).first()
        notebook_uuid = notebook.notebook_uuid if notebook else queue_item.notebook_uuid

        if todo.removed_at is not None:
            logger.info(f"Todo {todo.id} was removed; not syncing it to {queue_item.target_name}")
            queue_item.status = 'completed'
            queue_item.completed_at = datetime.utcnow()
            db.commit()
            return

        current_hash = fingerprint_todo(
            todo.text, todo.completed, notebook_uuid, todo.page_number, todo.date_extracted
        )

        # Check for existing sync record (update vs create)
        existing_record = (
            db.query(SyncRecord)
            .filter(
                SyncRecord.user_id == queue_item.user_id,
                SyncRecord.item_id == str(todo.id),
                SyncRecord.item_type == 'todo',
                SyncRecord.target_name == queue_item.target_name,
            )
            .first()
        )

        # If exists and content unchanged, skip
        if existing_record and existing_record.content_hash == current_hash:
            logger.info(f"Todo {todo.id} unchanged for {queue_item.target_name}, skipping")
            queue_item.status = 'completed'
            queue_item.completed_at = datetime.utcnow()
            db.commit()
            return

        # Get decrypted config
        config_dict = config.get_config()

        target = create_target(queue_item.target_name, config_dict)

        # Build sync item
        metadata = json.loads(queue_item.metadata_json) if queue_item.metadata_json else {}
        metadata.pop(RATE_LIMIT_DEFERRALS_KEY, None)
        data = {
            **metadata,
            'text': todo.text,
            'completed': todo.completed,
            'notebook_uuid': notebook_uuid,
            'notebook_name': notebook.visible_name if notebook else 'Unknown',
            'page_number': todo.page_number,
            'confidence': todo.confidence,
            # Date only: the page's handwritten date has no time of day.
            'date_extracted': todo.date_extracted.date().isoformat() if todo.date_extracted else None,
        }
        if existing_record:
            # Completed state the target was last given (unknown: created open).
            data['previous_completed'] = bool(
                _load_json(existing_record.metadata_json).get('completed', False)
            )
        sync_item = SyncItem(
            item_type=SyncItemType.TODO,
            item_id=str(todo.id),
            content_hash=current_hash,
            data=data,
            source_table='todos',
            created_at=todo.created_at,
            updated_at=todo.updated_at,
        )

        # Sync
        if existing_record:
            result = await target.update_item(existing_record.external_id, sync_item)
        else:
            result = await target.sync_item(sync_item)

        if not result.success and result.target_id and not existing_record:
            # Created remotely but not finished (e.g. created, then closing the
            # task failed): record the task as open so the retry updates it
            # instead of creating a second one.
            db.add(
                SyncRecord(
                    user_id=queue_item.user_id,
                    target_name=queue_item.target_name,
                    item_type='todo',
                    item_id=str(todo.id),
                    content_hash=fingerprint_todo(
                        todo.text, False, notebook_uuid, todo.page_number, todo.date_extracted
                    ),
                    external_id=result.target_id,
                    status='success',
                    synced_at=datetime.utcnow(),
                    notebook_uuid=notebook_uuid,
                    page_number=todo.page_number,
                    metadata_json=json.dumps({'completed': False}),
                )
            )

        if result.success:
            record_meta = json.dumps({'completed': bool(todo.completed)})
            if existing_record:
                existing_record.external_id = result.target_id or existing_record.external_id
                existing_record.content_hash = current_hash
                existing_record.status = 'success'
                existing_record.synced_at = datetime.utcnow()
                existing_record.updated_at = datetime.utcnow()
                existing_record.page_number = todo.page_number
                existing_record.metadata_json = record_meta
            else:
                sync_record = SyncRecord(
                    user_id=queue_item.user_id,
                    target_name=queue_item.target_name,
                    item_type='todo',
                    item_id=str(todo.id),
                    content_hash=current_hash,
                    external_id=result.target_id,
                    status='success',
                    synced_at=datetime.utcnow(),
                    notebook_uuid=notebook_uuid,
                    page_number=todo.page_number,
                    metadata_json=record_meta,
                )
                db.add(sync_record)

            _set_rate_limit_deferrals(queue_item, 0)
            queue_item.status = 'completed'
            queue_item.completed_at = datetime.utcnow()

            duration_ms = round((time.monotonic() - _item_start) * 1000, 1)
            logger.info(
                "Todo sync completed: todo %d -> %s",
                todo.id,
                queue_item.target_name,
                extra={
                    "event": "sync.done",
                    "queue_id": queue_item.id,
                    "target": queue_item.target_name,
                    "duration_ms": duration_ms,
                },
            )
        else:
            duration_ms = round((time.monotonic() - _item_start) * 1000, 1)
            outcome = apply_sync_result(queue_item, result)
            logger.log(
                logging.INFO if outcome == "skipped" else logging.ERROR,
                "Todo sync %s: todo %d: %s",
                outcome,
                todo.id,
                result.error_message,
                extra={
                    "event": f"sync.{'fail' if outcome == 'failed' else outcome}",
                    "queue_id": queue_item.id,
                    "target": queue_item.target_name,
                    "duration_ms": duration_ms,
                    "error": result.error_message,
                    "retrying": outcome == "retry",
                },
            )

        db.commit()


# Global worker instance
_worker: Optional[SyncWorker] = None


async def start_sync_worker(poll_interval: int = 5):
    """
    Start the global sync worker.

    Args:
        poll_interval: Seconds to wait between checking for new items
    """
    global _worker

    if _worker is not None:
        logger.warning("Sync worker already exists")
        return

    _worker = SyncWorker(poll_interval=poll_interval)
    await _worker.start()


async def stop_sync_worker():
    """Stop the global sync worker."""
    global _worker

    if _worker is None:
        return

    await _worker.stop()
    _worker = None


def wake_sync_worker() -> None:
    """Wake this process's sync worker; does nothing when none is running.

    Other uvicorn processes have their own workers and are not reached, which is
    enough: any worker can claim a queued row (FOR UPDATE SKIP LOCKED).
    """
    if _worker is not None:
        _worker.wake()
