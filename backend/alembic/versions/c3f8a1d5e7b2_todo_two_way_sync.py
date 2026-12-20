"""todo two-way sync: todos.paper_completed and an index on sync_records

Revision ID: c3f8a1d5e7b2
Revises: a9d4e2f7c1b3
Create Date: 2026-12-20

``todos.paper_completed`` is what the page's box showed at the last extraction,
so paper completes a todo only when its box changes. Existing rows take their
current ``completed`` value. ``idx_sync_target_external`` finds a sync record
by the remote task / block id (webhooks); ``idx_todos_user_page`` serves the
by-page query (``todos.page_id`` had no index).

Both indexes are built without CONCURRENTLY and the backfill is one UPDATE:
deploy while the sync queue is idle.
"""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c3f8a1d5e7b2"
down_revision: Union[str, Sequence[str], None] = "a9d4e2f7c1b3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("todos") as batch_op:
        batch_op.add_column(sa.Column("paper_completed", sa.Boolean(), nullable=True))
    op.execute("UPDATE todos SET paper_completed = completed")
    op.create_index(
        "idx_sync_target_external", "sync_records", ["target_name", "external_id"]
    )
    op.create_index("idx_todos_user_page", "todos", ["user_id", "page_id"])


def downgrade() -> None:
    op.drop_index("idx_todos_user_page", table_name="todos")
    op.drop_index("idx_sync_target_external", table_name="sync_records")
    with op.batch_alter_table("todos") as batch_op:
        batch_op.drop_column("paper_completed")
