"""Verify the kiosk server-key migration upgrades and downgrades cleanly (calvin-edzq)."""

import pytest
import sqlalchemy as sa
from alembic.config import Config

from alembic import command

_PREVIOUS = "d4a8b0e1f2c3"  # head before the server_key column
_REVISION = "a9c4e7b2d5f8"


def _columns(engine: sa.Engine, table: str) -> list[str]:
    with engine.connect() as conn:
        return [row[1] for row in conn.execute(sa.text(f"PRAGMA table_info({table})")).fetchall()]


@pytest.mark.integration
def test_kiosk_server_key_migration_upgrade_and_downgrade(tmp_path):
    db_path = tmp_path / "mig.db"
    engine = sa.create_engine(f"sqlite:///{db_path}")
    cfg = Config("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")

    command.upgrade(cfg, _PREVIOUS)
    assert "server_key" not in _columns(engine, "kiosks")
    with engine.begin() as conn:
        conn.execute(sa.text("INSERT INTO kiosks (id, last_seen) VALUES ('kitchen', '2026-11-18')"))

    command.upgrade(cfg, _REVISION)
    columns = _columns(engine, "kiosks")
    assert "server_key" in columns
    with engine.connect() as conn:
        row = conn.execute(sa.text("SELECT server_key FROM kiosks WHERE id = 'kitchen'")).one()
    assert tuple(row) == (None,)  # known once the screen reports it

    command.downgrade(cfg, _PREVIOUS)
    columns = _columns(engine, "kiosks")
    assert "server_key" not in columns
