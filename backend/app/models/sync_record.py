"""Sync record models for tracking synchronization to external services."""

import logging
from datetime import datetime
from enum import Enum

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

logger = logging.getLogger(__name__)


class SyncStatus(str, Enum):
    """Status of a sync operation."""

    PENDING = "pending"
    SUCCESS = "success"
    FAILED = "failed"
    SKIPPED = "skipped"
    RETRY = "retry"


class SyncItemType(str, Enum):
    """Type of item being synced."""

    NOTEBOOK = "notebook"
    NOTEBOOK_METADATA = "notebook_metadata"  # Lightweight metadata-only sync
    PAGE_TEXT = "page_text"
    TODO = "todo"
    HIGHLIGHT = "highlight"


class SyncRecord(Base):
    """
    Unified sync records for all targets (Notion, Readwise, etc.).

    Tracks sync operations using content-hash based deduplication.
    Consolidates page-level and item-level sync tracking in one table.
    """

    __tablename__ = "sync_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )

    # Content tracking
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    target_name: Mapped[str] = mapped_column(String(50), nullable=False, index=True)  # "notion", "readwise", etc.
    external_id: Mapped[str] = mapped_column(String(500), nullable=False)  # ID in external system

    # Item details
    item_type: Mapped[str] = mapped_column(String(50), nullable=False)  # SyncItemType value
    item_id: Mapped[str | None] = mapped_column(String(500), nullable=True, index=True)  # Local ID

    # Page tracking (from consolidated page_sync_records)
    page_uuid: Mapped[str | None] = mapped_column(String(255), nullable=True)  # reMarkable page UUID
    notebook_uuid: Mapped[str | None] = mapped_column(String(255), nullable=True)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)

    # Sync status
    status: Mapped[str] = mapped_column(String(20), nullable=False, index=True)  # SyncStatus value
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    retry_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    # Metadata
    metadata_json: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )
    synced_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

    __table_args__ = (
        Index('idx_sync_content_target', 'content_hash', 'target_name', 'user_id'),
        Index('idx_sync_content_target_item', 'content_hash', 'target_name', 'item_id'),
        Index('idx_sync_page_uuid', 'page_uuid', 'target_name', 'user_id', unique=True),
        Index('idx_sync_notebook_page', 'notebook_uuid', 'page_number'),
        # Webhook lookup of a record by the remote task / block id.
        Index('idx_sync_target_external', 'target_name', 'external_id'),
        # One metadata-sync record per notebook and target (migration b4e7d2a9c1f3).
        Index(
            'uq_sync_notebook_metadata',
            'user_id',
            'target_name',
            'notebook_uuid',
            unique=True,
            postgresql_where=text("item_type = 'notebook_metadata'"),
            sqlite_where=text("item_type = 'notebook_metadata'"),
        ),
    )

    def __repr__(self) -> str:
        return f"<SyncRecord(id={self.id}, target={self.target_name}, status={self.status})>"


class SyncQueue(Base):
    """
    Background sync queue for processing sync operations asynchronously.

    Items are added to this queue on OCR completion or when catch-up sync is needed.
    """

    __tablename__ = "sync_queue"

    # Column indexes are declared once, in __table_args__ (idx_queue_*), as the
    # migrations create them.
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )

    # Item to sync
    item_type: Mapped[str] = mapped_column(String(50), nullable=False)  # 'page_text', 'todo', 'highlight'
    item_id: Mapped[str] = mapped_column(String(255), nullable=False)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)

    # Context
    page_uuid: Mapped[str | None] = mapped_column(String(255), nullable=True)
    notebook_uuid: Mapped[str | None] = mapped_column(String(255), nullable=True)
    page_number: Mapped[int | None] = mapped_column(Integer, nullable=True)

    # Target
    target_name: Mapped[str] = mapped_column(String(50), nullable=False)

    # Queue status
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    priority: Mapped[int] = mapped_column(Integer, nullable=False, default=5)  # 1-10, lower = higher priority
    retry_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)  # For retry backoff
    started_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

    __table_args__ = (
        Index('idx_queue_user', 'user_id'),
        Index('idx_queue_status', 'status'),
        Index('idx_queue_target', 'target_name'),
        Index('idx_queue_scheduled', 'scheduled_at'),
        Index('idx_queue_priority_status', 'priority', 'status', 'scheduled_at'),
        Index('idx_queue_dedup', 'content_hash', 'target_name', 'user_id', 'status'),
    )

    def __repr__(self) -> str:
        return f"<SyncQueue(id={self.id}, item_type={self.item_type}, target={self.target_name}, status={self.status})>"


class IntegrationConfig(Base):
    """
    User integration configurations for external services.

    Stores encrypted API keys and settings for Notion, Readwise, etc.
    Credentials are encrypted at rest using Fernet (symmetric encryption).
    """

    __tablename__ = "integration_configs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )

    # Integration details
    target_name: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    # Configuration (encrypted JSON containing API keys, database IDs, etc.)
    config_encrypted: Mapped[str] = mapped_column(Text, nullable=False)

    # API key hash for Obsidian plugin auth (stored outside encrypted config for O(1) lookup)
    api_key_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

    __table_args__ = (
        Index('idx_integration_user_target', 'user_id', 'target_name', unique=True),
    )

    def set_config(self, config_dict: dict) -> None:
        """
        Encrypt and store configuration.

        Args:
            config_dict: Configuration data (API keys, tokens, etc.)

        Example:
            >>> integration.set_config({"notion_token": "secret_xyz", "database_id": "abc123"})
        """
        from app.services.encryption import get_encryption_service

        encryption_service = get_encryption_service()
        self.config_encrypted = encryption_service.encrypt_config(config_dict, self.user_id)
        self.updated_at = datetime.utcnow()

    def get_config(self) -> dict:
        """
        Decrypt and return configuration.

        Returns:
            Decrypted configuration dictionary

        Raises:
            ConfigDecryptionError: If the stored config cannot be decrypted

        Example:
            >>> config = integration.get_config()
            >>> notion_token = config["notion_token"]
        """
        from app.services.encryption import get_encryption_service

        encryption_service = get_encryption_service()
        return encryption_service.decrypt_config(self.config_encrypted, self.user_id)

    def get_config_or_none(self) -> dict | None:
        """Decrypted configuration, or None if it cannot be decrypted.

        None means the integration needs reconnecting (e.g. the row was
        encrypted under another environment's key). The failure is logged at
        WARNING with the user id and target name, never the stored data.
        """
        from app.services.encryption import ConfigDecryptionError

        try:
            return self.get_config()
        except ConfigDecryptionError:
            logger.warning(
                "Stored %s credentials for user %s cannot be decrypted; "
                "the integration needs reconnecting",
                self.target_name,
                self.user_id,
            )
            return None

    def __repr__(self) -> str:
        return f"<IntegrationConfig(id={self.id}, user={self.user_id}, target={self.target_name})>"
