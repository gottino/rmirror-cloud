"""API endpoints for sync operations."""

import json
import logging
from datetime import datetime
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import bindparam, delete, func, select, update
from sqlalchemy.orm import Session

from app.api.notebooks import list_notebook_pages
from app.api.pages import page_pdf_response
from app.auth.clerk import get_clerk_active_user, get_clerk_session_user
from app.core.unified_sync_manager import UnifiedSyncManager
from app.core.upserts import insert_ignoring_conflicts
from app.database import get_db
from app.dependencies import get_storage_service
from app.integrations.registry import PAGE_TEXT, missing_config, supports
from app.middleware.rate_limit import limiter
from app.models.deleted_notebook import DeletedNotebook
from app.models.notebook import Notebook
from app.models.notebook_page import NotebookPage
from app.models.page import OcrStatus, Page
from app.models.sync_record import IntegrationConfig
from app.models.user import User
from app.schemas.notebook import NotebookPagesResponse
from app.services.initial_sync import queue_pages_for_sync
from app.services.page_removal import PageListOutcome, apply_page_lists, finish_page_lists
from app.storage import StorageService
from app.utils.files import parse_uuid

logger = logging.getLogger(__name__)
router = APIRouter(tags=["sync"])


class SyncRequest(BaseModel):
    """Request to trigger a sync operation."""

    target_name: str  # a target that accepts page text (e.g. "notion"), or "all"
    item_type: str | None = None  # Ignored; kept so existing clients still validate
    limit: int = 100  # Ignored; every unsynced page is queued
    notebook_uuids: list[str] | None = None  # Optional list of specific notebook UUIDs to sync


class SyncResponse(BaseModel):
    """Response from a sync operation."""

    success: bool
    message: str
    synced_count: int
    failed_count: int
    skipped_count: int


class SyncStatsResponse(BaseModel):
    """Sync statistics response."""

    target_name: str
    total_records: int
    status_counts: dict
    target_counts: dict
    type_counts: dict


# ============================================================================
# Metadata Sync Models (Two-Phase Sync Architecture)
# ============================================================================


# The agent sends its whole library in one request, and a large library can hold
# a few thousand notebooks. These caps sit well above that; they exist to reject
# absurd payloads, not to shape normal use.
MAX_METADATA_NOTEBOOKS = 5000
MAX_PAGES_PER_NOTEBOOK = 5000


class NotebookMetadataItem(BaseModel):
    """Metadata for a single notebook to sync."""

    uuid: str = Field(..., description="reMarkable notebook UUID")
    visible_name: str = Field(..., description="Display name of the notebook")
    parent_uuid: Optional[str] = Field(None, description="Parent folder UUID, if any")
    document_type: str = Field("notebook", description="Document type (notebook, pdf, epub, folder)")
    pages: List[str] = Field(
        default_factory=list,
        max_length=MAX_PAGES_PER_NOTEBOOK,
        description="Ordered list of page UUIDs from .content file",
    )
    # Optional metadata fields
    pinned: Optional[bool] = None
    deleted: Optional[bool] = None
    version: Optional[int] = None
    last_opened: Optional[str] = None
    last_opened_page: Optional[int] = None


class MetadataSyncRequest(BaseModel):
    """Request to sync notebook metadata and page structure.

    This is Phase 1 of the two-phase sync architecture:
    - Fast: Creates notebook records and page stubs (no OCR, no file uploads)
    - Establishes structure immediately so users see their content right away
    - Dashboard shows pages as "Not synced" until content is uploaded
    """

    notebooks: List[NotebookMetadataItem] = Field(
        ..., max_length=MAX_METADATA_NOTEBOOKS, description="List of notebooks with their page structure"
    )


class MetadataSyncResponse(BaseModel):
    """Response from metadata sync operation."""

    success: bool
    notebooks_created: int = Field(..., description="Number of new notebooks created")
    notebooks_updated: int = Field(..., description="Number of existing notebooks updated")
    pages_registered: int = Field(..., description="Total number of page stubs registered")
    pages_already_synced: int = Field(..., description="Pages that already have content")
    skipped: int = Field(0, description="Notebooks and pages skipped because their id was not a UUID")
    message: str


# Rows per IN (...) list, well below the bind-parameter limits of SQLite and PostgreSQL.
_IN_CHUNK = 1000

# Notebook columns the metadata sync updates only when the agent sent a value.
_OPTIONAL_NOTEBOOK_FIELDS = ("pinned", "deleted", "version", "last_opened", "last_opened_page", "content_json")


def _chunks(values: list, size: int = _IN_CHUNK):
    for i in range(0, len(values), size):
        yield values[i : i + size]


def _parse_last_opened(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _apply_metadata_sync(
    db: Session, user_id: int, entries: list
) -> tuple[int, int, int, int, PageListOutcome]:
    """Upsert notebooks, page stubs and page order for a metadata sync in bulk.

    ``entries`` is a list of ``(notebook_uuid, NotebookMetadataItem, page_uuids)``
    with validated, lowercase UUIDs. Reads existing rows with a few IN queries
    and writes with multi-row INSERTs and executemany UPDATEs, so the number of
    statements does not grow with the number of notebooks or pages (apart from
    one extra statement per 1,000 ids in an IN list).

    Semantics match the former row-by-row version: a notebook or page seen
    again (in the database or earlier in the same request) is updated, pages
    that already have content are left alone, and pages without content that
    are not completed/pending/processing are reset to NOT_SYNCED. A notebook's
    page order is the page list of its last entry that has pages; pages no
    longer listed lose their order mapping and are removed, removed pages
    listed again are restored (``apply_page_lists``, the same rule as the
    ``.content`` upload). A list ``apply_page_lists`` refuses (it would remove
    every page) leaves the notebook's pages and order as they were.

    Inserts use ON CONFLICT DO NOTHING against the unique indexes and then
    re-read the rows a concurrent sync created first, so two syncs of the same
    notebook at once neither fail nor duplicate rows.

    Returns (notebooks_created, notebooks_updated, pages_registered,
    pages_already_synced, page_list_outcome); the caller commits and then
    passes the outcome to ``finish_page_lists``.
    """
    notebooks_created = notebooks_updated = pages_registered = pages_already_synced = 0
    now = datetime.utcnow()

    # 1. Existing notebooks (lowest id wins if a uuid is duplicated).
    notebook_ids: dict[str, int] = {}
    uuids = list(dict.fromkeys(nb_uuid for nb_uuid, _, _ in entries))
    for chunk in _chunks(uuids):
        rows = db.execute(
            select(Notebook.id, Notebook.notebook_uuid)
            .where(Notebook.user_id == user_id, Notebook.notebook_uuid.in_(chunk))
            .order_by(Notebook.id)
        ).all()
        for nb_id, nb_uuid in rows:
            notebook_ids.setdefault(nb_uuid, nb_id)
    existing_notebook_ids = list(notebook_ids.values())

    # 2. Fold the request into one insert row or one update per notebook.
    new_notebooks: dict[str, dict] = {}
    notebook_updates: dict[int, dict] = {}
    for nb_uuid, nb_data, page_uuids in entries:
        values = {
            "pinned": nb_data.pinned,
            "deleted": nb_data.deleted,
            "version": nb_data.version,
            "last_opened": _parse_last_opened(nb_data.last_opened),
            "last_opened_page": nb_data.last_opened_page,
            # Store page UUIDs in content_json for reference
            "content_json": (
                json.dumps({"pages": page_uuids, "pageCount": len(page_uuids)}) if page_uuids else None
            ),
        }
        if nb_uuid in notebook_ids or nb_uuid in new_notebooks:
            target = new_notebooks.get(nb_uuid)
            if target is None:
                target = notebook_updates.setdefault(
                    notebook_ids[nb_uuid], dict.fromkeys(_OPTIONAL_NOTEBOOK_FIELDS)
                )
            target["visible_name"] = nb_data.visible_name
            target["parent_uuid"] = nb_data.parent_uuid
            target["last_synced_at"] = now
            for field in _OPTIONAL_NOTEBOOK_FIELDS:
                if values[field] is not None:
                    target[field] = values[field]
            notebooks_updated += 1
            logger.debug(f"Updated notebook: {nb_data.visible_name} ({nb_uuid})")
        else:
            values["pinned"] = nb_data.pinned or False
            values["deleted"] = nb_data.deleted or False
            new_notebooks[nb_uuid] = {
                "user_id": user_id,
                "notebook_uuid": nb_uuid,
                "visible_name": nb_data.visible_name,
                "parent_uuid": nb_data.parent_uuid,
                "document_type": nb_data.document_type,
                "last_synced_at": now,
                **values,
            }
            notebooks_created += 1
            logger.debug(f"Created notebook: {nb_data.visible_name} ({nb_uuid})")

    if new_notebooks:
        # ON CONFLICT DO NOTHING: a concurrent sync may create the same notebook
        # first. RETURNING yields only the rows inserted here.
        result = db.execute(
            insert_ignoring_conflicts(db, Notebook, ["user_id", "notebook_uuid"]).returning(
                Notebook.id, Notebook.notebook_uuid
            ),
            sorted(new_notebooks.values(), key=lambda row: row["notebook_uuid"]),
        )
        for nb_id, nb_uuid in result:
            notebook_ids[nb_uuid] = nb_id
        lost = [nb_uuid for nb_uuid in new_notebooks if nb_uuid not in notebook_ids]
        for chunk in _chunks(lost):
            rows = db.execute(
                select(Notebook.id, Notebook.notebook_uuid)
                .where(Notebook.user_id == user_id, Notebook.notebook_uuid.in_(chunk))
            ).all()
            for nb_id, nb_uuid in rows:
                # Created by a concurrent sync: update it like an existing one.
                row = new_notebooks[nb_uuid]
                notebook_ids[nb_uuid] = nb_id
                existing_notebook_ids.append(nb_id)
                notebook_updates[nb_id] = {
                    key: row[key]
                    for key in ("visible_name", "parent_uuid", "last_synced_at", *_OPTIONAL_NOTEBOOK_FIELDS)
                }
                notebooks_created -= 1
                notebooks_updated += 1

    if notebook_updates:
        table = Notebook.__table__
        optional = {
            field: func.coalesce(bindparam(f"b_{field}", type_=table.c[field].type), table.c[field])
            for field in _OPTIONAL_NOTEBOOK_FIELDS
        }
        db.execute(
            update(table)
            .where(table.c.id == bindparam("b_id"))
            .values(
                visible_name=bindparam("b_visible_name"),
                parent_uuid=bindparam("b_parent_uuid"),
                last_synced_at=bindparam("b_last_synced_at"),
                **optional,
            ),
            [
                {"b_id": nb_id, **{f"b_{key}": value for key, value in values.items()}}
                for nb_id, values in sorted(notebook_updates.items())
            ],
        )

    # 3. Existing pages and page-order mappings of the existing notebooks.
    pages: dict[tuple[int, str], tuple[int, str | None, str]] = {}
    page_index: dict[tuple[int, str], tuple[int, datetime | None, bool]] = {}  # for apply_page_lists
    mappings: dict[int, dict[int, int]] = {}  # notebook_id -> {page_id: page_number}
    for chunk in _chunks(existing_notebook_ids):
        page_rows = db.execute(
            select(
                Page.id, Page.notebook_id, Page.page_uuid, Page.s3_key, Page.ocr_status, Page.removed_at
            )
            .where(Page.notebook_id.in_(chunk))
            .order_by(Page.id)
        ).all()
        for page_id, nb_id, page_uuid, s3_key, ocr_status, removed_at in page_rows:
            pages.setdefault((nb_id, page_uuid), (page_id, s3_key, ocr_status))
            if page_uuid:
                page_index.setdefault((nb_id, page_uuid), (page_id, removed_at, bool(s3_key)))
        mapping_rows = db.execute(
            select(NotebookPage.notebook_id, NotebookPage.page_id, NotebookPage.page_number)
            .where(NotebookPage.notebook_id.in_(chunk))
        ).all()
        for nb_id, page_id, page_number in mapping_rows:
            mappings.setdefault(nb_id, {})[page_id] = page_number

    # 4. Page stubs: which to create and which to reset. The wanted page order
    # of a notebook is the page list of its last entry with pages (the last
    # position wins if a page is listed twice).
    new_pages: dict[tuple[int, str], None] = {}
    reset_page_ids: set[int] = set()
    wanted_order: dict[int, dict[str, int]] = {}
    for nb_uuid, _, page_uuids in entries:
        nb_id = notebook_ids[nb_uuid]
        if page_uuids:
            wanted_order[nb_id] = {page_uuid: idx + 1 for idx, page_uuid in enumerate(page_uuids)}  # 1-indexed
        for page_uuid in page_uuids:
            key = (nb_id, page_uuid)
            page = pages.get(key)
            if page and page[1]:
                # Page already has content uploaded - don't reset it
                pages_already_synced += 1
            elif page:
                # Page exists but no content - ensure NOT_SYNCED status
                if page[2] not in (
                    OcrStatus.COMPLETED,
                    OcrStatus.PENDING,
                    OcrStatus.PROCESSING,
                    OcrStatus.NOT_SYNCED,
                ):
                    reset_page_ids.add(page[0])
                pages_registered += 1
            else:
                new_pages[key] = None
                pages_registered += 1

    if new_pages:
        result = db.execute(
            insert_ignoring_conflicts(db, Page, ["notebook_id", "page_uuid"]).returning(
                Page.id, Page.notebook_id, Page.page_uuid
            ),
            [
                {"notebook_id": nb_id, "page_uuid": page_uuid, "ocr_status": OcrStatus.NOT_SYNCED.value}
                for nb_id, page_uuid in sorted(new_pages)
            ],
        )
        for page_id, nb_id, page_uuid in result:
            pages[(nb_id, page_uuid)] = (page_id, None, OcrStatus.NOT_SYNCED.value)
        # Stubs a concurrent sync inserted first: load their ids.
        lost_notebooks = sorted({nb_id for nb_id, page_uuid in new_pages if (nb_id, page_uuid) not in pages})
        for chunk in _chunks(lost_notebooks):
            page_rows = db.execute(
                select(Page.id, Page.notebook_id, Page.page_uuid, Page.s3_key, Page.ocr_status)
                .where(Page.notebook_id.in_(chunk))
                .order_by(Page.id)
            ).all()
            for page_id, nb_id, page_uuid, s3_key, ocr_status in page_rows:
                pages.setdefault((nb_id, page_uuid), (page_id, s3_key, ocr_status))

    for chunk in _chunks(sorted(reset_page_ids)):
        db.execute(
            update(Page).where(Page.id.in_(chunk)).values(ocr_status=OcrStatus.NOT_SYNCED.value),
            execution_options={"synchronize_session": False},
        )

    # 5. Page order. notebook_pages is unique on (notebook_id, page_number) and
    # (notebook_id, page_id), so renumbering rows one by one collides with a row
    # that still holds the wanted number (reordered pages, a removed page). A
    # notebook whose order changed gets its mapping rows replaced instead:
    # delete them, then insert the wanted order, ignoring conflicts with rows a
    # concurrent sync of the same notebook inserted meanwhile. Pages no longer
    # listed lose their mapping.
    # Pages deleted on the tablet: remove the ones no longer listed, restore
    # removed ones listed again. Notebooks whose list is refused keep their order.
    page_lists = {nb_id: list(order) for nb_id, order in wanted_order.items()}
    outcome = apply_page_lists(db, user_id, page_lists, pages=page_index, now=now)

    replaced: list[int] = []
    new_mappings = []
    for nb_id, order in sorted(wanted_order.items()):
        if nb_id in outcome.skipped:
            continue
        wanted = {pages[(nb_id, page_uuid)][0]: number for page_uuid, number in order.items()}
        if wanted == mappings.get(nb_id, {}):
            continue
        if nb_id in mappings:
            replaced.append(nb_id)
        new_mappings.extend(
            {"notebook_id": nb_id, "page_id": page_id, "page_number": number}
            for page_id, number in sorted(wanted.items(), key=lambda item: item[1])
        )
    for chunk in _chunks(replaced):
        db.execute(
            delete(NotebookPage).where(NotebookPage.notebook_id.in_(chunk)),
            execution_options={"synchronize_session": False},
        )
    if new_mappings:
        db.execute(insert_ignoring_conflicts(db, NotebookPage), new_mappings)

    return notebooks_created, notebooks_updated, pages_registered, pages_already_synced, outcome


@router.post("/metadata", response_model=MetadataSyncResponse)
@limiter.limit("100/minute")  # Higher limit for lightweight metadata sync
async def sync_metadata(
    request: Request,
    sync_request: MetadataSyncRequest,
    current_user: User = Depends(get_clerk_active_user),
    db: Session = Depends(get_db),
):
    """
    Sync notebook metadata and page structure (Phase 1 of two-phase sync).

    This endpoint:
    1. Creates or updates Notebook records with metadata
    2. Creates Page stubs with NOT_SYNCED status for each page UUID
    3. Creates NotebookPage mappings to establish page order

    The result is that users immediately see their notebook structure in the
    dashboard, with pages shown as "Not synced" until content is uploaded.

    This is designed to be fast (no file processing, no OCR) and can handle
    many notebooks in a single request.

    Args:
        sync_request: List of notebooks with their page UUIDs
        current_user: Authenticated user
        db: Database session

    Returns:
        MetadataSyncResponse with counts of created/updated items
    """
    logger.info(
        f"Metadata sync started for user {current_user.id}: "
        f"{len(sync_request.notebooks)} notebooks"
    )

    notebooks_created = 0
    notebooks_updated = 0
    pages_registered = 0
    pages_already_synced = 0
    skipped = 0

    try:
        entries = []
        for nb_data in sync_request.notebooks:
            # Ids become storage keys later: skip anything that is not a UUID
            # instead of failing the whole batch. Never log the raw value.
            try:
                nb_uuid = parse_uuid(nb_data.uuid)
            except ValueError:
                logger.warning(
                    f"Skipping notebook with invalid uuid (length {len(nb_data.uuid)}) "
                    f"for user {current_user.id}"
                )
                skipped += 1
                continue

            page_uuids = []
            for raw_page in nb_data.pages:
                try:
                    page_uuids.append(parse_uuid(raw_page))
                except ValueError:
                    logger.warning(
                        f"Skipping page with invalid uuid (length {len(raw_page)}) "
                        f"for user {current_user.id}"
                    )
                    skipped += 1
            entries.append((nb_uuid, nb_data, page_uuids))

        result = _apply_metadata_sync(db, current_user.id, entries)
        notebooks_created, notebooks_updated, pages_registered, pages_already_synced, outcome = result

        db.commit()
        finish_page_lists(db, current_user.id, outcome)

        total_pages = pages_registered + pages_already_synced
        logger.info(
            f"Metadata sync completed for user {current_user.id}: "
            f"{notebooks_created} created, {notebooks_updated} updated, "
            f"{pages_registered} new page stubs, {pages_already_synced} already synced"
        )

        return MetadataSyncResponse(
            success=True,
            notebooks_created=notebooks_created,
            notebooks_updated=notebooks_updated,
            pages_registered=pages_registered,
            pages_already_synced=pages_already_synced,
            skipped=skipped,
            message=f"Synced {notebooks_created + notebooks_updated} notebooks with {total_pages} pages",
        )

    except Exception as e:
        db.rollback()
        logger.error(f"Metadata sync failed for user {current_user.id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=500,
            detail=f"Metadata sync failed: {str(e)}"
        )


@router.post("/trigger", response_model=SyncResponse)
async def trigger_sync(
    request: SyncRequest,
    current_user: User = Depends(get_clerk_session_user),
    db: Session = Depends(get_db),
):
    """
    Queue a sync to the specified target (or every enabled target for "all").

    Every OCR-completed page that has not been synced to the target yet, and
    is not already queued, gets a ``page_text`` row in the sync queue
    (optionally only pages of ``notebook_uuids``). The sync worker does the
    writing; this endpoint never calls the target. ``skipped_count`` counts
    pages already synced or queued. Only targets that accept page text are
    used.
    """
    try:
        if request.target_name == "all":
            configs = [
                config
                for config in db.query(IntegrationConfig)
                .filter(
                    IntegrationConfig.user_id == current_user.id,
                    IntegrationConfig.is_enabled == True,
                )
                .all()
                if supports(config.target_name, PAGE_TEXT)
            ]
        else:
            if not supports(request.target_name, PAGE_TEXT):
                raise HTTPException(
                    status_code=400,
                    detail=f"Integration '{request.target_name}' does not sync notebook pages",
                )
            config = (
                db.query(IntegrationConfig)
                .filter(
                    IntegrationConfig.user_id == current_user.id,
                    IntegrationConfig.target_name == request.target_name,
                    IntegrationConfig.is_enabled == True,
                )
                .first()
            )

            if not config:
                raise HTTPException(
                    status_code=404,
                    detail=f"Integration '{request.target_name}' not found or disabled",
                )

            configs = [config]

        if not configs:
            raise HTTPException(
                status_code=404, detail="No enabled integrations found"
            )

        for config in configs:
            if missing_config(config.target_name, config.get_config()):
                raise HTTPException(
                    status_code=400,
                    detail=f"Integration '{config.target_name}' is not fully configured. Please reconnect it.",
                )

        queued = 0
        skipped = 0
        for config in configs:
            stats = queue_pages_for_sync(
                db, current_user.id, config.target_name, request.notebook_uuids
            )
            queued += stats["queued_count"]
            skipped += stats["skipped_count"]

        return SyncResponse(
            success=True,
            message=f"Queued {queued} pages for {request.target_name}",
            synced_count=0,
            failed_count=0,
            skipped_count=skipped,
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error triggering sync: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="An internal error occurred")


@router.get("/stats", response_model=SyncStatsResponse)
async def get_sync_stats(
    target_name: str | None = None,
    current_user: User = Depends(get_clerk_active_user),
    db: Session = Depends(get_db),
):
    """
    Get sync statistics.

    Returns statistics about sync operations for the current user.
    """
    try:
        sync_manager = UnifiedSyncManager(db, current_user.id)
        stats = sync_manager.get_sync_stats(target_name)

        return SyncStatsResponse(
            target_name=stats.get("target_name", "all"),
            total_records=stats.get("total_records", 0),
            status_counts=stats.get("status_counts", {}),
            target_counts=stats.get("target_counts", {}),
            type_counts=stats.get("type_counts", {}),
        )

    except Exception as e:
        logger.error(f"Error getting sync stats: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="An internal error occurred")


@router.get("/status/{target_name}")
async def get_sync_status(
    target_name: str,
    current_user: User = Depends(get_clerk_active_user),
    db: Session = Depends(get_db),
):
    """
    Get detailed sync status for a specific target.

    Returns information about recent sync operations and any errors.
    """
    try:
        sync_manager = UnifiedSyncManager(db, current_user.id)
        stats = sync_manager.get_sync_stats(target_name)

        # Get integration config
        config = (
            db.query(IntegrationConfig)
            .filter(
                IntegrationConfig.user_id == current_user.id,
                IntegrationConfig.target_name == target_name,
            )
            .first()
        )

        if not config:
            raise HTTPException(
                status_code=404, detail=f"Integration '{target_name}' not found"
            )

        return {
            "target_name": target_name,
            "is_enabled": config.is_enabled,
            "last_synced_at": config.last_synced_at.isoformat()
            if config.last_synced_at
            else None,
            "stats": stats,
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting sync status: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="An internal error occurred")


# --- Deleted notebook endpoints (agent-facing) ---


class DeletedNotebookItem(BaseModel):
    notebook_uuid: str
    visible_name: str
    deleted_at: str


class DeletedNotebooksResponse(BaseModel):
    deleted_notebooks: list[DeletedNotebookItem]


class AcknowledgeRequest(BaseModel):
    action: Literal["resync", "dismiss"] = Field(..., description="'resync' or 'dismiss'")


@router.get("/deleted-notebooks", response_model=DeletedNotebooksResponse)
async def get_deleted_notebooks(
    current_user: User = Depends(get_clerk_active_user),
    db: Session = Depends(get_db),
):
    """Return notebooks deleted on the server that the agent hasn't acknowledged yet."""
    tombstones = (
        db.query(DeletedNotebook)
        .filter(DeletedNotebook.user_id == current_user.id)
        .all()
    )

    return DeletedNotebooksResponse(
        deleted_notebooks=[
            DeletedNotebookItem(
                notebook_uuid=t.notebook_uuid,
                visible_name=t.visible_name,
                deleted_at=t.deleted_at.isoformat(),
            )
            for t in tombstones
        ]
    )


class StoredPageItem(BaseModel):
    """One page the server holds the file for."""

    page_uuid: str = Field(..., description="reMarkable page UUID")
    file_hash: str = Field(..., description="SHA-256 hex digest of the raw .rm file as stored")
    ocr_status: str = Field(..., description="OCR status as stored (e.g. completed, pending_quota)")


class StoredNotebookItem(BaseModel):
    """A notebook and the pages of it the server holds files for."""

    notebook_uuid: str = Field(..., description="reMarkable notebook UUID")
    pages: list[StoredPageItem] = Field(..., description="Pages with a stored file hash")


class StoredPagesResponse(BaseModel):
    """Which page files the server already holds, for first-contact reconciliation."""

    notebooks: list[StoredNotebookItem] = Field(
        ..., description="Live notebooks with at least one stored page"
    )
    notebook_count: int = Field(..., description="Number of notebooks returned")
    page_count: int = Field(..., description="Number of pages returned in total")


@router.get("/stored-pages", response_model=StoredPagesResponse)
def get_stored_pages(
    current_user: User = Depends(get_clerk_active_user),
    db: Session = Depends(get_db),
):
    """List the page files the server holds (page UUID, file hash, OCR status).

    The Mac app calls this once when it meets a server or account for the first
    time and uploads only the pages that are missing or whose hash differs.
    Left out: deleted notebooks, removed pages, and pages without a page UUID or
    file hash. One query; pages are grouped by notebook row. A plain `def`, so the
    query and the large response are built off the event loop.
    """
    rows = db.execute(
        select(Notebook.id, Notebook.notebook_uuid, Page.page_uuid, Page.file_hash, Page.ocr_status)
        .join(Page, Page.notebook_id == Notebook.id)
        .where(
            Notebook.user_id == current_user.id,
            Notebook.deleted.is_(False),
            Page.removed_at.is_(None),
            Page.page_uuid.is_not(None),
            Page.file_hash.is_not(None),
        )
        .order_by(Notebook.id, Page.id)
    ).all()

    by_notebook: dict[int, StoredNotebookItem] = {}
    for notebook_id, notebook_uuid, page_uuid, file_hash, ocr_status in rows:
        item = by_notebook.get(notebook_id)
        if item is None:
            item = by_notebook[notebook_id] = StoredNotebookItem(notebook_uuid=notebook_uuid, pages=[])
        item.pages.append(
            StoredPageItem(page_uuid=page_uuid, file_hash=file_hash, ocr_status=getattr(ocr_status, "value", ocr_status))
        )

    return StoredPagesResponse(
        notebooks=list(by_notebook.values()),
        notebook_count=len(by_notebook),
        page_count=len(rows),
    )


@router.post("/deleted-notebooks/{notebook_uuid}/acknowledge")
async def acknowledge_deleted_notebook(
    notebook_uuid: str,
    body: AcknowledgeRequest,
    current_user: User = Depends(get_clerk_active_user),
    db: Session = Depends(get_db),
):
    """
    Acknowledge a deleted notebook tombstone.

    Actions:
    - 'resync': Agent will re-sync the notebook from scratch. Tombstone is removed.
    - 'dismiss': Agent will keep the notebook excluded. Tombstone is removed.
    """
    deleted = (
        db.query(DeletedNotebook)
        .filter(
            DeletedNotebook.user_id == current_user.id,
            DeletedNotebook.notebook_uuid == notebook_uuid,
        )
        .delete()
    )

    if not deleted:
        raise HTTPException(status_code=404, detail="Tombstone not found")

    db.commit()

    logger.info(
        f"User {current_user.id} acknowledged deleted notebook {notebook_uuid} "
        f"with action={body.action}"
    )

    return {"status": "ok", "action": body.action}


# ============================================================================
# Page reads for the Mac agent (first step towards a reader app)
# ============================================================================
#
# These are read-only twins of GET /notebooks/{id}/pages and GET /pages/{id}/pdf.
# They allow agent tokens (get_clerk_active_user); the dashboard routes keep
# rejecting them.


@router.get("/notebooks/{notebook_uuid}/pages", response_model=NotebookPagesResponse)
def get_synced_notebook_pages(
    notebook_uuid: str,
    current_user: User = Depends(get_clerk_active_user),
    db: Session = Depends(get_db),
    offset: int = Query(0, ge=0, description="Number of pages to skip"),
    limit: int = Query(50, ge=1, le=100, description="Pages per window (1-100)"),
    order: Literal["asc", "desc"] = Query("asc", description="Page-number order"),
):
    """One window of a notebook's pages (with OCR text), looked up by reMarkable UUID."""
    notebook = (
        db.query(Notebook)
        .filter(
            Notebook.user_id == current_user.id,
            Notebook.notebook_uuid == notebook_uuid,
            Notebook.deleted.is_(False),
        )
        .first()
    )
    if not notebook:
        raise HTTPException(status_code=404, detail="Notebook not found")
    return list_notebook_pages(db, notebook, offset, limit, order)


@router.get("/pages/{page_id}/pdf")
async def get_synced_page_pdf(
    page_id: int,
    current_user: User = Depends(get_clerk_active_user),
    db: Session = Depends(get_db),
    storage: StorageService = Depends(get_storage_service),
):
    """The PDF of one page, same rules as GET /pages/{id}/pdf."""
    return await page_pdf_response(db, storage, page_id, current_user)
