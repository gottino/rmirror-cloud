"""Page management endpoints."""

import logging
from datetime import UTC, datetime
from io import BytesIO
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.auth.clerk import get_clerk_session_user
from app.database import get_db
from app.dependencies import get_storage_service
from app.models.page import Page
from app.models.user import User
from app.schemas.recent_pages import RecentPagesResponse
from app.services import recent_pages as recent_pages_service
from app.storage import StorageService

router = APIRouter()
logger = logging.getLogger(__name__)


async def page_pdf_response(
    db: Session,
    storage: StorageService,
    page_id: int,
    user: User,
) -> StreamingResponse:
    """Stream a page's PDF after checking it exists, is live and is the user's.

    Shared by the dashboard route and the agent-readable ``/sync`` route.
    ``storage.download_file`` already keeps its blocking S3 read off the event loop.
    """
    # Get the page and verify ownership via notebook
    page = (
        db.query(Page)
        .filter(Page.id == page_id)
        .first()
    )

    # A page deleted on the tablet (removed_at set) is gone for the user too.
    if not page or page.removed_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Page not found",
        )

    # Verify user owns this page via notebook
    if page.notebook.user_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You don't have access to this page",
        )

    # Check if PDF exists
    if not page.pdf_s3_key:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="PDF not available for this page",
        )

    # Get PDF from storage
    try:
        pdf_bytes = await storage.download_file(page.pdf_s3_key)

        # Wrap bytes in BytesIO for streaming
        pdf_stream = BytesIO(pdf_bytes)

        # Return as streaming response
        return StreamingResponse(
            pdf_stream,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'inline; filename="page_{page.page_uuid}.pdf"'
            }
        )
    except Exception:
        # The storage error can name buckets and keys: log it here, never send it to the caller
        logger.exception("Error retrieving PDF for page %s", page_id)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Error retrieving PDF",
        ) from None


@router.get("/recent", response_model=RecentPagesResponse)
def get_recent_pages(
    current_user: Annotated[User, Depends(get_clerk_session_user)],
    db: Annotated[Session, Depends(get_db)],
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=1, le=recent_pages_service.MAX_LIMIT)] = recent_pages_service.DEFAULT_LIMIT,
    folder: str | None = None,
    today_start: datetime | None = None,
):
    """The user's pages across notebooks, newest arrival first (the Stream).

    A ``today_start`` without a timezone is read as UTC.
    """
    if today_start is not None and today_start.tzinfo is not None:
        today_start = today_start.astimezone(UTC).replace(tzinfo=None)
    try:
        return recent_pages_service.recent_pages(
            db, current_user.id, cursor=cursor, limit=limit, folder=folder, today_start=today_start
        )
    except recent_pages_service.InvalidCursor:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid cursor") from None


@router.get("/{page_id}/pdf")
async def get_page_pdf(
    page_id: int,
    current_user: Annotated[User, Depends(get_clerk_session_user)],
    db: Annotated[Session, Depends(get_db)],
    storage: Annotated[StorageService, Depends(get_storage_service)],
):
    """
    Get the PDF for a specific page.

    Args:
        page_id: Page ID
        current_user: Current authenticated user
        db: Database session
        storage: Storage service

    Returns:
        PDF file as streaming response
    """
    return await page_pdf_response(db, storage, page_id, current_user)
