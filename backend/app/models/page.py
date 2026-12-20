"""Page model for individual document pages with OCR tracking."""

from datetime import date, datetime
from enum import Enum

from sqlalchemy import Date, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class OcrStatus(str, Enum):
    """OCR processing status."""

    NOT_SYNCED = "not_synced"  # Page registered in metadata sync, content not yet uploaded
    PENDING = "pending"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"
    SKIPPED = "skipped"
    PENDING_QUOTA = "pending_quota"  # Page uploaded, PDF generated, OCR pending due to quota
    # Page uploaded, PDF stored, OCR call failed (provider error, timeout,
    # network); the sync worker retries it with backoff, see ``ocr_attempts``.
    PENDING_RETRY = "pending_retry"


class Page(Base):
    """Individual pages within notebooks, with OCR tracking."""

    __tablename__ = "pages"
    __table_args__ = (
        # One row per reMarkable page per notebook; NULL page_uuids never
        # conflict. Find-or-create sites insert with ON CONFLICT against it.
        Index("uq_pages_notebook_page_uuid", "notebook_id", "page_uuid", unique=True),
        # PostgreSQL-only search index (migration f8a2b4c9d1e7).
        Index(
            "idx_pages_ocr_text_trgm",
            "ocr_text",
            postgresql_using="gin",
            postgresql_ops={"ocr_text": "gin_trgm_ops"},
        ).ddl_if(dialect="postgresql"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    notebook_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("notebooks.id", ondelete="CASCADE"), nullable=False, index=True
    )

    # Page identification
    page_uuid: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)

    # Storage
    s3_key: Mapped[str | None] = mapped_column(String(500), nullable=True)  # .rm file
    pdf_s3_key: Mapped[str | None] = mapped_column(String(500), nullable=True)  # PDF version
    file_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)

    # OCR
    ocr_status: Mapped[str] = mapped_column(
        String(20), default=OcrStatus.PENDING, nullable=False, index=True
    )
    ocr_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    ocr_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Failed OCR calls for the current content (PENDING_RETRY backoff and
    # give-up bound); reset to 0 whenever new content is OCR'd or queued.
    ocr_attempts: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )

    # Derived from ocr_text by app/services/page_title.py: the first heading,
    # and the first date line. NULL when the transcript has none.
    title: Mapped[str | None] = mapped_column(String(300), nullable=True)
    written_on: Mapped[date | None] = mapped_column(Date, nullable=True)

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )
    ocr_completed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    # Soft removal: set when the notebook's page list marks the page deleted or
    # no longer lists it (app/services/page_removal.py). A removed page is
    # hidden wherever pages are shown or counted; listing it again clears this,
    # and the sync worker purges it once removed for PAGE_PURGE_AFTER_DAYS.
    removed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, index=True)

    # Relationships
    notebook: Mapped["Notebook"] = relationship("Notebook", back_populates="pages")
    notebook_pages: Mapped[list["NotebookPage"]] = relationship(
        "NotebookPage", back_populates="page", cascade="all, delete-orphan"
    )
    todos: Mapped[list["Todo"]] = relationship(
        "Todo", back_populates="page", cascade="all, delete-orphan"
    )

    def __repr__(self) -> str:
        return f"<Page(id={self.id}, notebook_id={self.notebook_id}, uuid={self.page_uuid})>"
