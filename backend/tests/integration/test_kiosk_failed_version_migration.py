"""Verify the kiosk failed-version migration upgrades and downgrades cleanly (calvin-e9nj)."""

import pytest
import sqlalchemy as sa
from alembic.config import Config

from alembic import command

_PREVIOUS = "a9c4e7b2d5f8"  # head before the agent_failed_version column
_REVISION = "b5d8f1c3a6e9"


def _columns(engine: sa.Engine, table: str) -> list[str]:
    with engine.connect() as conn:
        return [row[1] for row in conn.execute(sa.text(f"PRAGMA table_info({table})")).fetchall()]


@pytest.mark.integration
def test_kiosk_failed_version_migration_upgrade_and_downgrade(tmp_path):
    db_path = tmp_path / "mig.db"
    engine = sa.create_engine(f"sqlite:///{db_path}")
    cfg = Config("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path}")

    command.upgrade(cfg, _PREVIOUS)
    assert "agent_failed_version" not in _columns(engine, "kiosks")
    with engine.begin() as conn:
        conn.execute(sa.text("INSERT INTO kiosks (id, last_seen) VALUES ('kitchen', '2026-11-18')"))

    command.upgrade(cfg, _REVISION)
    assert "agent_failed_version" in _columns(engine, "kiosks")
    with engine.connect() as conn:
        row = conn.execute(
            sa.text("SELECT id, agent_failed_version FROM kiosks WHERE id = 'kitchen'")
        ).one()
    assert tuple(row) == ("kitchen", None)  # known once the screen reports it

    command.downgrade(cfg, _PREVIOUS)
    assert "agent_failed_version" not in _columns(engine, "kiosks")
