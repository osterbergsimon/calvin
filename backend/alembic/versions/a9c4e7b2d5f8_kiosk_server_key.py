"""Add server_key to the kiosks table.

``server_key`` is the server's public update key the screen has saved, as its
display agent reports it (``kkey`` on its config poll). It tells which screens
have not moved to a new key yet while a key rotation is open (calvin-edzq).

Revision ID: a9c4e7b2d5f8
Revises: d4a8b0e1f2c3
Create Date: 2026-12-22
"""

import sqlalchemy as sa

from alembic import op

revision = "a9c4e7b2d5f8"
down_revision = "d4a8b0e1f2c3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("kiosks", sa.Column("server_key", sa.String(length=64), nullable=True))


def downgrade() -> None:
    op.drop_column("kiosks", "server_key")
