"""page title and written_on

Revision ID: a9d4e2f7c1b3
Revises: e4b9c7a1d2f3
Create Date: 2026-12-20

``title`` is the first heading of a page's transcript and ``written_on`` its
first date line, both derived by ``app/services/page_title.py``. Existing rows
stay NULL until they are backfilled.
"""
from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a9d4e2f7c1b3"
down_revision: Union[str, Sequence[str], None] = "e4b9c7a1d2f3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("pages") as batch_op:
        batch_op.add_column(sa.Column("title", sa.String(length=300), nullable=True))
        batch_op.add_column(sa.Column("written_on", sa.Date(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("pages") as batch_op:
        batch_op.drop_column("written_on")
        batch_op.drop_column("title")
