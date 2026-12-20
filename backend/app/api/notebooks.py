"""Notebook management endpoints."""

import json
import logging
import re
import uuid
from datetime import datetime
from io import BytesIO
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.auth.clerk import get_clerk_active_user, get_clerk_session_user
from app.config import get_settings
from app.core.pdf_service import PDFService
from app.database import get_db
from app.dependencies import get_storage_service
from app.models.deleted_notebook import DeletedNotebook
from app.models.notebook import Notebook
from app.models.notebook_page import NotebookPage
from app.models.page import Page
from app.models.sync_record import IntegrationConfig, SyncQueue, SyncRecord
from app.models.user import User
from app.schemas.notebook import Notebook as NotebookSchema
from app.schemas.notebook import (
    NotebookPageCounts,
    NotebookPagesResponse,
    NotebookUploadResponse,
    NotebookWithPages,
)
from app.schemas.page import Page as PageSchema
from app.services import quota_service
from app.services.destinations import PageRef, notebook_destinations, page_destinations
from app.services.page_removal import apply_page_lists, finish_page_lists, parse_content_pages
from app.storage import StorageService
from app.utils.files import (
    calculate_file_hash,
    get_document_type,
    read_upload_limited,
    require_uuid,
    validate_upload_file,
)

logger = logging.getLogger(__name__)

router = APIRouter()


@router.post("/upload", response_model=NotebookUploadResponse, status_code=status.HTTP_201_CREATED)
async def upload_notebook(
    file: UploadFile = File(...),
    current_user: Annotated[User, Depends(get_clerk_active_user)] = None,
    db: Annotated[Session, Depends(get_db)] = None,
    storage: Annotated[StorageService, Depends(get_storage_service)] = None,
):
    """
    Upload a notebook file (PDF or EPUB).

    Args:
        file: Uploaded file
        current_user: Current authenticated user
        db: Database session
        storage: Storage service

    Returns:
        Notebook record and upload confirmation
    """
    # Validate extension, size (413 if too large) and content type (400)
    settings = get_settings()
    extension, file_content = await validate_upload_file(
        file, settings.allowed_file_types, settings.max_upload_size
    )
    document_type = get_document_type(extension)
    file_size = len(file_content)

    # Calculate file hash
    file_stream = BytesIO(file_content)
    file_hash = calculate_file_hash(file_stream)

    # Check if file already exists for this user
    existing_notebook = (
        db.query(Notebook)
        .filter(
            Notebook.user_id == current_user.id,
            Notebook.file_hash == file_hash,
        )
        .first()
    )

    if existing_notebook:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This file has already been uploaded",
        )

    # Generate unique notebook UUID
    notebook_uuid = str(uuid.uuid4())

    # Create storage key
    storage_key = f"users/{current_user.id}/notebooks/{notebook_uuid}{extension}"

    # Upload to storage
    file_stream.seek(0)
    await storage.upload_file(
        file_stream,
        storage_key,
        content_type=file.content_type,
    )

    # Create notebook record
    notebook = Notebook(
        user_id=current_user.id,
        notebook_uuid=notebook_uuid,
        visible_name=file.filename or f"Unnamed {document_type.upper()}",
        document_type=document_type,
        s3_key=storage_key,
        file_hash=file_hash,
        file_size=file_size,
        last_synced_at=datetime.utcnow(),
    )

    db.add(notebook)
    db.commit()
    db.refresh(notebook)

    # Track first notebook milestone
    if not current_user.first_notebook_synced_at:
        current_user.first_notebook_synced_at = datetime.utcnow()
        db.commit()

    return NotebookUploadResponse(
        notebook=notebook,
        message="File uploaded successfully",
    )


@router.get("/", response_model=list[NotebookSchema])
async def list_notebooks(
    current_user: Annotated[User, Depends(get_clerk_session_user)],
    db: Annotated[Session, Depends(get_db)],
    skip: int = 0,
    limit: int = 100,
):
    """
    List all notebooks for the current user.

    Args:
        current_user: Current authenticated user
        db: Database session
        skip: Number of records to skip
        limit: Maximum number of records to return

    Returns:
        List of notebooks
    """
    notebooks = (
        db.query(Notebook)
        .filter(Notebook.user_id == current_user.id)
        .order_by(Notebook.created_at.desc())
        .offset(skip)
        .limit(limit)
        .all()
    )

    return notebooks


@router.get("/tree")
async def get_notebooks_tree(
    current_user: Annotated[User, Depends(get_clerk_session_user)],
    db: Annotated[Session, Depends(get_db)],
):
    """
    Get all notebooks organized in a tree structure by folders.

    Args:
        current_user: Current authenticated user
        db: Database session

    Returns:
        Tree structure with folders and notebooks
    """
    # Get all notebooks for the user
    all_notebooks = (
        db.query(Notebook)
        .filter(Notebook.user_id == current_user.id)
        .order_by(Notebook.visible_name)
        .all()
    )

    # Identify which notebooks have children (i.e., are folders)
    has_children = set()
    for nb in all_notebooks:
        if nb.parent_uuid:
            has_children.add(nb.parent_uuid)

    # Sync progress and preview text, computed for all notebooks at once: one
    # grouped aggregate for the status counts and one query for the previews,
    # so the number of queries does not grow with the number of notebooks.
    preview_map = {}
    sync_progress_map = {}

    notebook_ids = (
        select(Notebook.id)
        .where(Notebook.user_id == current_user.id, Notebook.document_type == "notebook")
        .scalar_subquery()
    )

    status_counts = db.execute(
        select(
            NotebookPage.notebook_id,
            func.count(Page.id),
            func.coalesce(func.sum(case((Page.ocr_status == "not_synced", 1), else_=0)), 0),
            func.coalesce(func.sum(case((Page.ocr_status == "pending_quota", 1), else_=0)), 0),
        )
        .join(Page, NotebookPage.page_id == Page.id)
        .where(NotebookPage.notebook_id.in_(notebook_ids), Page.removed_at.is_(None))
        .group_by(NotebookPage.notebook_id)
    ).all()
    counts_by_id = {row[0]: (row[1], row[2], row[3]) for row in status_counts}

    # For every notebook: its highest-numbered page (rn_all == 1) and its
    # highest-numbered page with OCR text (has_text == 1 and rn_text == 1).
    has_text = case(
        (and_(Page.ocr_text.isnot(None), Page.ocr_text != ""), 1), else_=0
    ).label("has_text")
    has_title = case((and_(Page.title.isnot(None), Page.title != ""), 1), else_=0).label("has_title")
    ranked = (
        select(
            NotebookPage.notebook_id.label("notebook_id"),
            Page.ocr_status.label("ocr_status"),
            Page.ocr_text.label("ocr_text"),
            Page.title.label("title"),
            has_text,
            has_title,
            func.row_number()
            .over(partition_by=NotebookPage.notebook_id, order_by=NotebookPage.page_number.desc())
            .label("rn_all"),
            func.row_number()
            .over(
                partition_by=(NotebookPage.notebook_id, has_text),
                order_by=NotebookPage.page_number.desc(),
            )
            .label("rn_text"),
            # Newest titled page, by when it was transcribed.
            func.row_number()
            .over(
                partition_by=(NotebookPage.notebook_id, has_title),
                order_by=(
                    func.coalesce(Page.ocr_completed_at, Page.updated_at).desc(),
                    NotebookPage.page_number.desc(),
                ),
            )
            .label("rn_title"),
        )
        .join(Page, NotebookPage.page_id == Page.id)
        .where(NotebookPage.notebook_id.in_(notebook_ids), Page.removed_at.is_(None))
        .subquery()
    )
    preview_rows = db.execute(
        select(
            ranked.c.notebook_id,
            ranked.c.rn_all,
            ranked.c.has_text,
            ranked.c.rn_text,
            ranked.c.ocr_status,
            # Only the text row's OCR text is needed; skip the other row's.
            case((ranked.c.has_text == 1, ranked.c.ocr_text), else_=None),
            ranked.c.has_title,
            ranked.c.rn_title,
            ranked.c.title,
        ).where(
            or_(
                ranked.c.rn_all == 1,
                and_(ranked.c.has_text == 1, ranked.c.rn_text == 1),
                and_(ranked.c.has_title == 1, ranked.c.rn_title == 1),
            )
        )
    ).all()
    latest_status_by_id = {}
    latest_text_by_id = {}
    latest_title_by_id = {}
    for nb_id, rn_all, row_has_text, rn_text, ocr_status, ocr_text, row_has_title, rn_title, title in preview_rows:
        if row_has_title == 1 and rn_title == 1:
            latest_title_by_id[nb_id] = title
        if rn_all == 1:
            latest_status_by_id[nb_id] = ocr_status
        if row_has_text == 1 and rn_text == 1:
            latest_text_by_id[nb_id] = ocr_text

    destinations_by_uuid = notebook_destinations(db, current_user.id)

    for nb in all_notebooks:
        if nb.document_type == "notebook":
            total_pages, not_synced_count, pending_quota_count = counts_by_id.get(nb.id, (0, 0, 0))
            sync_progress_map[nb.notebook_uuid] = {
                "total_pages": total_pages,
                "synced_pages": total_pages - not_synced_count,
                "not_synced_pages": not_synced_count,
                "pending_quota_pages": pending_quota_count,
            }

            # If most recent page is pending quota or not synced, don't show preview
            # (frontend will show "OCR Pending" or "Not synced" message)
            if latest_status_by_id.get(nb.id) in ["pending_quota", "not_synced"]:
                preview_map[nb.notebook_uuid] = None
            else:
                # Most recent page with OCR text
                ocr_text = latest_text_by_id.get(nb.id)
                if ocr_text:
                    # Get first 100 characters
                    preview_text = ocr_text.strip()
                    preview_map[nb.notebook_uuid] = preview_text[:100] + ("..." if len(preview_text) > 100 else "")

    # Build tree structure
    def build_tree_node(notebook):
        """Convert a notebook to a tree node with children."""
        node = {
            "id": notebook.id,
            "notebook_uuid": notebook.notebook_uuid,
            "visible_name": notebook.visible_name,
            "document_type": notebook.document_type,
            "parent_uuid": notebook.parent_uuid,
            "full_path": notebook.full_path,
            "created_at": notebook.created_at.isoformat() if notebook.created_at else None,
            "last_synced_at": notebook.last_synced_at.isoformat() if notebook.last_synced_at else None,
            "last_opened": notebook.last_opened.isoformat() if notebook.last_opened else None,
            "is_folder": notebook.notebook_uuid in has_children,
            "preview": preview_map.get(notebook.notebook_uuid),
            "sync_progress": sync_progress_map.get(notebook.notebook_uuid),
            "latest_title": (
                latest_title_by_id.get(notebook.id) if notebook.document_type == "notebook" else None
            ),
            "destinations": (
                destinations_by_uuid.get(notebook.notebook_uuid, [])
                if notebook.document_type == "notebook"
                else []
            ),
            "children": [],
        }
        return node

    # Create tree nodes
    tree_nodes = {}
    root_nodes = []

    # First pass: create all nodes
    for nb in all_notebooks:
        tree_nodes[nb.notebook_uuid] = build_tree_node(nb)

    # Second pass: build parent-child relationships
    for notebook_uuid, node in tree_nodes.items():
        parent_uuid = node["parent_uuid"]
        if parent_uuid and parent_uuid in tree_nodes:
            # Add to parent's children
            tree_nodes[parent_uuid]["children"].append(node)
        else:
            # Root level item
            root_nodes.append(node)

    # Sort children by name
    def sort_children(node):
        if node["children"]:
            # Sort folders first, then by name
            node["children"].sort(key=lambda x: (not x["is_folder"], x["visible_name"].lower()))
            for child in node["children"]:
                sort_children(child)

    for node in root_nodes:
        sort_children(node)

    # Sort root nodes (folders first, then by name)
    root_nodes.sort(key=lambda x: (not x["is_folder"], x["visible_name"].lower()))

    return {"tree": root_nodes, "total": len(all_notebooks)}


@router.get("/uuid/{notebook_uuid}", response_model=NotebookSchema)
async def get_notebook_by_uuid(
    notebook_uuid: str,
    current_user: Annotated[User, Depends(get_clerk_session_user)],
    db: Annotated[Session, Depends(get_db)],
):
    """
    Get a specific notebook by UUID.

    Args:
        notebook_uuid: Notebook UUID
        current_user: Current authenticated user
        db: Database session

    Returns:
        Notebook record
    """
    notebook = (
        db.query(Notebook)
        .filter(
            Notebook.notebook_uuid == notebook_uuid,
            Notebook.user_id == current_user.id,
        )
        .first()
    )

    if not notebook:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notebook not found",
        )

    return notebook


def _get_owned_notebook(db: Session, notebook_id: int, user_id: int) -> Notebook:
    """Load a notebook owned by ``user_id`` or raise 404."""
    notebook = (
        db.query(Notebook)
        .filter(
            Notebook.id == notebook_id,
            Notebook.user_id == user_id,
        )
        .first()
    )

    if not notebook:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notebook not found",
        )
    return notebook


def _page_counts(db: Session, notebook_id: int) -> dict[str, int]:
    """Count a notebook's pages by OCR status in one grouped query."""
    rows = (
        db.query(Page.ocr_status, func.count(NotebookPage.id))
        .join(Page, NotebookPage.page_id == Page.id)
        .filter(NotebookPage.notebook_id == notebook_id, Page.removed_at.is_(None))
        .group_by(Page.ocr_status)
        .all()
    )
    by_status = {ocr_status: count for ocr_status, count in rows}
    total = sum(by_status.values())
    not_synced = by_status.get("not_synced", 0)
    return {
        "total_pages": total,
        "synced_pages": total - not_synced,
        "not_synced_pages": not_synced,
        "pending_quota_pages": by_status.get("pending_quota", 0),
    }


@router.get("/{notebook_id}", response_model=NotebookWithPages)
async def get_notebook(
    notebook_id: int,
    current_user: Annotated[User, Depends(get_clerk_session_user)],
    db: Annotated[Session, Depends(get_db)],
    include_pages: Annotated[
        bool,
        Query(description="Include every page in the response. Set to false and use "
              "GET /notebooks/{id}/pages to load pages in windows."),
    ] = True,
):
    """
    Get a specific notebook by ID with its pages.

    Uses the notebook_pages mapping table to determine page order.

    Args:
        notebook_id: Notebook ID
        current_user: Current authenticated user
        db: Database session
        include_pages: When false, ``pages`` is left empty (metadata and
            ``page_counts`` only)

    Returns:
        Notebook record with pages in correct order
    """
    notebook = _get_owned_notebook(db, notebook_id, current_user.id)

    pages = []
    if include_pages:
        # Get pages through the mapping table (source of truth for order)
        notebook_pages = (
            db.query(NotebookPage, Page)
            .join(Page, NotebookPage.page_id == Page.id)
            .filter(NotebookPage.notebook_id == notebook.id, Page.removed_at.is_(None))
            .order_by(NotebookPage.page_number)
            .all()
        )

        # Set page_number from the mapping table (since it's no longer in the pages table)
        for notebook_page, page in notebook_pages:
            # Temporarily set page_number attribute for serialization
            page.page_number = notebook_page.page_number
            pages.append(page)

    sent_to = _page_sent_to(db, current_user.id, notebook, pages)
    destinations = notebook_destinations(db, current_user.id, [notebook.notebook_uuid])

    # Build the response from the notebook's columns only; validating the ORM
    # object directly would lazy-load the unordered ``Notebook.pages`` relationship.
    return NotebookWithPages(
        **NotebookSchema.model_validate(notebook, from_attributes=True).model_dump(),
        pages=[_page_schema(page, sent_to) for page in pages],
        page_counts=NotebookPageCounts(**_page_counts(db, notebook.id)),
        destinations=destinations.get(notebook.notebook_uuid, []),
    )


def _page_sent_to(db: Session, user_id: int, notebook: Notebook, pages: list[Page]) -> dict[int, list[str]]:
    """Where each page was sent (page id -> display names); one query for all pages."""
    refs = [PageRef(p.id, p.page_uuid, notebook.notebook_uuid, p.ocr_completed_at) for p in pages]
    return page_destinations(db, user_id, refs)


def _page_schema(page: Page, sent_to: dict[int, list[str]]) -> PageSchema:
    return PageSchema.model_validate(page, from_attributes=True).model_copy(
        update={"sent_to": sent_to.get(page.id, [])}
    )


def list_notebook_pages(
    db: Session,
    notebook: Notebook,
    offset: int,
    limit: int,
    order: Literal["asc", "desc"],
) -> NotebookPagesResponse:
    """One window of a notebook's live pages (with OCR text), in page order.

    Shared by the dashboard route and the agent-readable ``/sync`` route; the
    caller has already checked that the notebook belongs to the user.
    """
    total = (
        db.query(func.count(NotebookPage.id))
        .join(Page, NotebookPage.page_id == Page.id)
        .filter(NotebookPage.notebook_id == notebook.id, Page.removed_at.is_(None))
        .scalar()
    ) or 0

    sort_key = NotebookPage.page_number.desc() if order == "desc" else NotebookPage.page_number.asc()
    rows = (
        db.query(NotebookPage.page_number, Page)
        .join(Page, NotebookPage.page_id == Page.id)
        .filter(NotebookPage.notebook_id == notebook.id, Page.removed_at.is_(None))
        .order_by(sort_key)
        .offset(offset)
        .limit(limit)
        .all()
    )

    pages = []
    for page_number, page in rows:
        page.page_number = page_number
        pages.append(page)
    sent_to = _page_sent_to(db, notebook.user_id, notebook, pages)
    items = [_page_schema(page, sent_to) for page in pages]

    return NotebookPagesResponse(
        items=items,
        total=total,
        offset=offset,
        limit=limit,
        has_more=offset + len(items) < total,
    )


@router.get("/{notebook_id}/pages", response_model=NotebookPagesResponse)
async def get_notebook_pages(
    notebook_id: int,
    current_user: Annotated[User, Depends(get_clerk_session_user)],
    db: Annotated[Session, Depends(get_db)],
    offset: Annotated[int, Query(ge=0, description="Number of pages to skip")] = 0,
    limit: Annotated[int, Query(ge=1, le=100, description="Pages per window (1-100)")] = 50,
    order: Annotated[
        Literal["asc", "desc"],
        Query(description="Page-number order: asc (first page first) or desc"),
    ] = "asc",
):
    """
    Get one window of a notebook's pages (with OCR text), in page order.

    Args:
        notebook_id: Notebook ID
        current_user: Current authenticated user
        db: Database session
        offset: Number of pages to skip
        limit: Maximum pages to return (max 100)
        order: Page-number sort direction

    Returns:
        Items for the window plus total, offset, limit and has_more
    """
    notebook = _get_owned_notebook(db, notebook_id, current_user.id)
    return list_notebook_pages(db, notebook, offset, limit, order)


@router.get("/{notebook_id}/export")
async def export_notebook(
    notebook_id: int,
    format: Annotated[str, Query(description="Export format: markdown or pdf")] = "markdown",
    current_user: Annotated[User, Depends(get_clerk_session_user)] = None,
    db: Annotated[Session, Depends(get_db)] = None,
    storage: Annotated[StorageService, Depends(get_storage_service)] = None,
):
    """
    Export a notebook as Markdown or PDF.

    Requires quota to be available (like other premium features).
    Returns the combined content as a downloadable file.

    Args:
        notebook_id: Notebook ID
        format: Export format ('markdown' or 'pdf')
        current_user: Current authenticated user
        db: Database session
        storage: Storage service

    Returns:
        StreamingResponse with the exported content
    """
    # Validate format
    if format not in ("markdown", "pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid format. Must be 'markdown' or 'pdf'.",
        )

    # Check quota first (export is a premium feature like Notion sync)
    quota_status = quota_service.get_quota_status(db, current_user.id)
    if quota_status["is_exhausted"]:
        raise HTTPException(
            status_code=402,
            detail={
                "message": "Quota exceeded - export unavailable",
                "quota": quota_status,
            },
        )

    # Get the notebook
    notebook = (
        db.query(Notebook)
        .filter(
            Notebook.id == notebook_id,
            Notebook.user_id == current_user.id,
        )
        .first()
    )

    if not notebook:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notebook not found",
        )

    # Get pages through the mapping table (same query as display endpoint)
    notebook_pages = (
        db.query(NotebookPage, Page)
        .join(Page, NotebookPage.page_id == Page.id)
        .filter(NotebookPage.notebook_id == notebook.id, Page.removed_at.is_(None))
        .order_by(NotebookPage.page_number)
        .all()
    )

    if not notebook_pages:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notebook has no pages",
        )

    # Sanitize filename (remove special characters, limit length)
    safe_name = re.sub(r'[^\w\s-]', '', notebook.visible_name or "notebook")
    safe_name = re.sub(r'\s+', '_', safe_name)[:50]

    if format == "markdown":
        return await _export_markdown(notebook, notebook_pages, safe_name)
    else:
        return await _export_pdf(notebook, notebook_pages, safe_name, storage)


async def _export_markdown(
    notebook: Notebook,
    notebook_pages: list[tuple[NotebookPage, Page]],
    safe_name: str,
) -> StreamingResponse:
    """Generate markdown export for notebook."""
    # Check if any pages have OCR text
    has_ocr_content = any(
        page.ocr_status == "completed" and page.ocr_text
        for _, page in notebook_pages
    )

    if not has_ocr_content:
        # Determine the reason for no content
        statuses = [page.ocr_status for _, page in notebook_pages]
        if all(s == "pending_quota" for s in statuses):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No OCR text available - all pages are awaiting quota",
            )
        elif all(s == "not_synced" for s in statuses):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No OCR text available - pages have not been synced yet",
            )
        elif all(s in ("pending", "processing") for s in statuses):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No OCR text available - pages are still being processed",
            )
        else:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No OCR text available for export",
            )

    lines = []

    # Add notebook title
    lines.append(f"# {notebook.visible_name or 'Untitled Notebook'}")
    lines.append("")

    # Add each page
    for notebook_page, page in notebook_pages:
        lines.append(f"## Page {notebook_page.page_number}")
        lines.append("")

        # Content based on OCR status
        if page.ocr_status == "completed" and page.ocr_text:
            lines.append(page.ocr_text)
        elif page.ocr_status == "processing":
            lines.append("*[OCR processing...]*")
        elif page.ocr_status == "pending":
            lines.append("*[OCR pending]*")
        elif page.ocr_status == "failed":
            lines.append("*[OCR failed]*")
        elif page.ocr_status == "pending_quota":
            lines.append("*[OCR pending - quota exceeded]*")
        elif page.ocr_status == "pending_retry":
            lines.append("*[OCR pending]*")
        elif page.ocr_status == "not_synced":
            lines.append("*[Page not yet synced]*")
        else:
            lines.append("*[No content available]*")

        lines.append("")
        lines.append("---")
        lines.append("")

    markdown_content = "\n".join(lines)

    return StreamingResponse(
        iter([markdown_content.encode("utf-8")]),
        media_type="text/markdown",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_name}.md"',
        },
    )


async def _export_pdf(
    notebook: Notebook,
    notebook_pages: list[tuple[NotebookPage, Page]],
    safe_name: str,
    storage: StorageService,
) -> StreamingResponse:
    """Generate PDF export by combining page PDFs."""
    page_pdfs = []

    for notebook_page, page in notebook_pages:
        if page.pdf_s3_key:
            try:
                pdf_bytes = await storage.download_file(page.pdf_s3_key)
                page_pdfs.append(pdf_bytes)
                continue
            except Exception as e:
                logger.warning(f"Failed to download PDF for page {page.id}: {e}")
        # No pdf_s3_key or download failed - generate placeholder
        placeholder = PDFService.create_placeholder_pdf(
            f"Page {notebook_page.page_number} - Content not available"
        )
        page_pdfs.append(placeholder)

    if not page_pdfs:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No PDF pages available for export",
        )

    try:
        combined_pdf = PDFService.combine_page_pdfs(page_pdfs)
    except Exception as e:
        logger.error(f"Failed to combine PDFs: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to generate combined PDF",
        )

    return StreamingResponse(
        iter([combined_pdf]),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{safe_name}.pdf"',
        },
    )


class DeleteNotebookResponse(BaseModel):
    notebook_uuid: str
    visible_name: str
    pages_deleted: int
    s3_files_deleted: int
    sync_records_deleted: int
    notion_cleanup: str  # "skipped" | "success" | "failed"


@router.delete("/{notebook_id}", status_code=status.HTTP_200_OK, response_model=DeleteNotebookResponse)
async def delete_notebook(
    notebook_id: int,
    current_user: Annotated[User, Depends(get_clerk_session_user)],
    db: Annotated[Session, Depends(get_db)],
    storage: Annotated[StorageService, Depends(get_storage_service)],
    cleanup_notion: bool = Query(default=False, description="Also archive the Notion page"),
):
    """
    Delete a notebook and all associated data.

    Performs complete cleanup: database records, S3 files, sync records,
    queue entries, and optionally Notion pages. Creates a tombstone so
    the agent can detect the deletion and exclude the notebook from sync.
    """
    notebook = (
        db.query(Notebook)
        .options(joinedload(Notebook.pages))
        .filter(
            Notebook.id == notebook_id,
            Notebook.user_id == current_user.id,
        )
        .first()
    )

    if not notebook:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notebook not found",
        )

    notebook_uuid = notebook.notebook_uuid
    visible_name = notebook.visible_name
    pages_deleted = len(notebook.pages)

    # 1. Collect S3 keys to delete (after commit)
    s3_keys = []
    if notebook.s3_key:
        s3_keys.append(notebook.s3_key)
    if notebook.notebook_pdf_s3_key:
        s3_keys.append(notebook.notebook_pdf_s3_key)
    for page in notebook.pages:
        if page.s3_key:
            s3_keys.append(page.s3_key)
        if page.pdf_s3_key:
            s3_keys.append(page.pdf_s3_key)

    # 2. Optional Notion cleanup (best-effort)
    notion_cleanup = "skipped"
    if cleanup_notion:
        try:
            # Find notebook-level sync record with Notion external_id
            notebook_sync = (
                db.query(SyncRecord)
                .filter(
                    SyncRecord.user_id == current_user.id,
                    SyncRecord.notebook_uuid == notebook_uuid,
                    SyncRecord.target_name == "notion",
                    SyncRecord.item_type == "notebook",
                )
                .first()
            )
            if notebook_sync and notebook_sync.external_id:
                # Get Notion access token from integration config
                integration = (
                    db.query(IntegrationConfig)
                    .filter(
                        IntegrationConfig.user_id == current_user.id,
                        IntegrationConfig.target_name == "notion",
                        IntegrationConfig.is_enabled == True,
                    )
                    .first()
                )
                if integration:
                    config = integration.get_config()
                    notion_token = config.get("notion_token") or config.get("access_token")
                    if notion_token:
                        async with httpx.AsyncClient() as client:
                            resp = await client.patch(
                                f"https://api.notion.com/v1/pages/{notebook_sync.external_id}",
                                headers={
                                    "Authorization": f"Bearer {notion_token}",
                                    "Notion-Version": "2022-06-28",
                                    "Content-Type": "application/json",
                                },
                                json={"archived": True},
                            )
                            if resp.status_code == 200:
                                notion_cleanup = "success"
                                logger.info(f"Archived Notion page {notebook_sync.external_id}")
                            elif resp.status_code == 400 and "archived" in resp.text.lower():
                                # Page already archived — goal achieved
                                notion_cleanup = "success"
                                logger.info(f"Notion page {notebook_sync.external_id} already archived")
                            else:
                                notion_cleanup = "failed"
                                logger.warning(
                                    f"Failed to archive Notion page: {resp.status_code} {resp.text}"
                                )
        except Exception as e:
            notion_cleanup = "failed"
            logger.warning(f"Notion cleanup failed for notebook {notebook_uuid}: {e}")

    # 3. Delete sync records for this notebook
    sync_records_deleted = (
        db.query(SyncRecord)
        .filter(
            SyncRecord.user_id == current_user.id,
            SyncRecord.notebook_uuid == notebook_uuid,
        )
        .delete()
    )

    # 4. Delete sync queue entries for this notebook
    db.query(SyncQueue).filter(
        SyncQueue.user_id == current_user.id,
        SyncQueue.notebook_uuid == notebook_uuid,
    ).delete()

    # 5. Upsert tombstone for agent discovery
    existing_tombstone = (
        db.query(DeletedNotebook)
        .filter(
            DeletedNotebook.user_id == current_user.id,
            DeletedNotebook.notebook_uuid == notebook_uuid,
        )
        .first()
    )
    if existing_tombstone:
        existing_tombstone.visible_name = visible_name
        existing_tombstone.deleted_at = datetime.utcnow()
    else:
        db.add(DeletedNotebook(
            user_id=current_user.id,
            notebook_uuid=notebook_uuid,
            visible_name=visible_name,
        ))

    # 6. Delete the notebook (cascades to pages, notebook_pages, highlights, todos)
    db.delete(notebook)
    db.commit()

    # 7. Fire-and-forget S3 cleanup (after commit so DB is consistent)
    s3_deleted = 0
    for key in s3_keys:
        try:
            await storage.delete_file(key)
            s3_deleted += 1
        except Exception as e:
            logger.warning(f"Failed to delete S3 file {key}: {e}")

    logger.info(
        f"Deleted notebook {notebook_uuid} for user {current_user.id}: "
        f"{pages_deleted} pages, {s3_deleted}/{len(s3_keys)} S3 files, "
        f"{sync_records_deleted} sync records"
    )

    return DeleteNotebookResponse(
        notebook_uuid=notebook_uuid,
        visible_name=visible_name,
        pages_deleted=pages_deleted,
        s3_files_deleted=s3_deleted,
        sync_records_deleted=sync_records_deleted,
        notion_cleanup=notion_cleanup,
    )


@router.post("/{notebook_uuid}/content", status_code=status.HTTP_200_OK)
async def upload_content_file(
    notebook_uuid: str,
    content_file: UploadFile = File(...),
    current_user: Annotated[User, Depends(get_clerk_active_user)] = None,
    db: Annotated[Session, Depends(get_db)] = None,
):
    """
    Upload and parse a .content file to update the notebook_pages mapping table.

    This endpoint:
    1. Accepts a .content JSON file for a notebook
    2. Parses the page list (old ``pages`` and new ``cPages`` formats; cPages
       entries marked deleted count as deleted)
    3. Removes pages the list marks deleted or no longer has, and restores
       removed pages it lists again (app/services/page_removal.py)
    4. Updates the notebook_pages mapping table with correct page order
    5. Stores the .content JSON in the notebooks table

    An empty page list, or one that would remove every page of the notebook,
    changes no pages and leaves the page order as it was.

    Args:
        notebook_uuid: UUID of the notebook
        content_file: The .content JSON file
        current_user: Authenticated user
        db: Database session

    Returns:
        Success message with page count
    """
    notebook_uuid = require_uuid(notebook_uuid, "notebook UUID")

    # Validate file type
    if not content_file.filename or not content_file.filename.endswith(".content"):
        raise HTTPException(
            status_code=400,
            detail="Invalid file type. Expected .content file.",
        )

    # Find the notebook
    notebook = (
        db.query(Notebook)
        .filter(
            Notebook.notebook_uuid == notebook_uuid,
            Notebook.user_id == current_user.id,
        )
        .first()
    )

    if not notebook:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notebook not found",
        )

    # Read with a size limit outside the try block so a 413 is not turned into a 500
    content_data = await read_upload_limited(
        content_file, get_settings().max_metadata_file_size, ".content file"
    )

    try:
        # Parse the .content file
        content_json = json.loads(content_data)

        # Store the raw content JSON
        notebook.content_json = json.dumps(content_json)

        # Ordered uuids of the pages the file lists as present (cPages entries
        # marked deleted are left out); None when it has no page list.
        listed = parse_content_pages(content_json)

        pages_added = 0
        outcome = None
        if listed:
            # Remove pages the list no longer has, restore ones it has again.
            # An empty or missing list changes nothing (see apply_page_lists).
            outcome = apply_page_lists(db, current_user.id, {notebook.id: listed})

        if outcome is not None and notebook.id not in outcome.skipped:
            # Rebuild the page order from the list (removed pages are not in it)
            db.query(NotebookPage).filter(
                NotebookPage.notebook_id == notebook.id
            ).delete()

            page_ids = {
                page_uuid: page_id
                for page_id, page_uuid in db.query(Page.id, Page.page_uuid)
                .filter(
                    Page.notebook_id == notebook.id,
                    Page.page_uuid.in_(listed),
                )
                .order_by(Page.id.desc())  # lowest id wins below
            }
            for index, page_uuid in enumerate(listed):
                page_id = page_ids.get(page_uuid)
                if page_id is None:
                    continue
                db.add(
                    NotebookPage(
                        notebook_id=notebook.id,
                        page_id=page_id,
                        page_number=index + 1,  # 1-indexed
                    )
                )
                pages_added += 1

        db.commit()
        if outcome is not None:
            finish_page_lists(db, current_user.id, outcome)

        return {
            "success": True,
            "message": "Content file processed successfully",
            "notebook_uuid": notebook_uuid,
            "pages_in_content": len(listed or []),
            "pages_mapped": pages_added,
        }

    except json.JSONDecodeError:
        raise HTTPException(
            status_code=400,
            detail="Invalid JSON in .content file",
        )
    except Exception as e:
        db.rollback()
        raise HTTPException(
            status_code=500,
            detail=f"Error processing .content file: {str(e)}",
        )
