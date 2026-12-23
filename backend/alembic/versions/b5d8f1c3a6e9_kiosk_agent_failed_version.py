"""Add agent_failed_version to the kiosks table.

``agent_failed_version`` is the kiosk software version that failed on the screen, as
its display agent reports it (``kfail`` on its config poll). The agent skips that
version, so Settings offers the next one instead (calvin-e9nj).

Revision ID: b5d8f1c3a6e9
Revises: a9c4e7b2d5f8
Create Date: 2026-12-23
"""

import sqlalchemy as sa

from alembic import op

revision = "b5d8f1c3a6e9"
down_revision = "a9c4e7b2d5f8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("kiosks", sa.Column("agent_failed_version", sa.String(length=64), nullable=True))


def downgrade() -> None:
    op.drop_column("kiosks", "agent_failed_version")
