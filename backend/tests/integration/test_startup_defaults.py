"""What startup writes when the database answers late or not at all (calvin-bmtc).

Startup fills in what a household has not chosen. A stored choice stays as it
is, whatever happens to a read, and startup goes on.
"""

import asyncio
import json

import pytest
from ormar import QuerySet

import app.main as main
from app.models.db_models import KeyboardMappingDB, KioskDB, PluginDB, PluginTypeDB

pytestmark = pytest.mark.integration

LOCKED = "database is locked"
BROKEN = "disk I/O error"


def _run(coro):
    return asyncio.run(coro)


def _config():
    from app.services.config_service import config_service

    return config_service


def _fail_reads(
    monkeypatch, table: str, error: str, times: int | None = None, key=None, whole=True
) -> None:
    """Make the next reads of ``table`` fail: all of them, or the first ``times``.

    With ``key``, single-row reads of other config keys still work. Without
    ``whole``, reads of the whole table do too.
    """
    left = [times]

    def failing(name):
        real = getattr(QuerySet, name)

        async def read(self, *args, **kwargs):
            other = key is not None and "key" in kwargs and kwargs["key"] != key
            if self.model.ormar_config.tablename == table and not other and left[0] != 0:
                if left[0] is not None:
                    left[0] -= 1
                raise RuntimeError(error)
            return await real(self, *args, **kwargs)

        return read

    for name in ("get_or_none", "all") if whole else ("get_or_none",):
        monkeypatch.setattr(QuerySet, name, failing(name))


@pytest.fixture(autouse=True)
def _own_folders(tmp_path, monkeypatch):
    """Keep plugin and theme packages and backup files out of the real data dir."""
    from app.config import settings
    from app.services.plugin_installer import plugin_installer
    from app.services.theme_installer import theme_installer

    folders = {name: tmp_path / "own" / name for name in ("plugins", "themes", "backups")}
    for folder in folders.values():
        folder.mkdir(parents=True)
    monkeypatch.setattr(plugin_installer, "plugins_dir", folders["plugins"])
    monkeypatch.setattr(theme_installer, "themes_dir", folders["themes"])
    monkeypatch.setattr(settings, "backup_dir", folders["backups"])
    monkeypatch.setattr(settings, "kiosk_signing_key_path", tmp_path / "own" / "kiosk-signing.key")


@pytest.fixture(autouse=True)
def _short_waits(monkeypatch):
    """The pauses between tries are not what these tests are about."""
    real_sleep = asyncio.sleep
    monkeypatch.setattr("app.utils.db_retry.asyncio.sleep", lambda _delay: real_sleep(0))


# A stored choice for each kind of default: pages, a switch, a number, a text and
# the schedule, which is stored as a JSON text.
CHOICES = {
    "dashboard_screens": {
        "version": 2,
        "activeScreenId": "two",
        "screens": [
            {"id": page, "name": page, "layout": {"regions": [{"id": "r", "kind": "photos"}]}}
            for page in ("one", "two")
        ],
    },
    "show_ui": False,
    "calendar_split": 55.0,
    "theme_mode": "dark",
    "display_schedule": "[]",
}


@pytest.mark.parametrize("error,times", [(BROKEN, 1), (LOCKED, 1), (BROKEN, None), (LOCKED, None)])
@pytest.mark.parametrize("key", CHOICES)
def test_stored_settings_stay_when_a_startup_read_fails(
    test_client, monkeypatch, key, error, times
):
    for name, value in CHOICES.items():
        _run(_config().set_value(name, value))

    with monkeypatch.context() as patch:
        _fail_reads(patch, "config", error, times, key=key)
        _run(main._initialize_default_config())

    stored = _run(_config().get_config())
    assert {name: stored[name] for name in CHOICES} == CHOICES


def test_defaults_are_added_after_a_locked_read(test_client, monkeypatch):
    _run(_config().set_value("theme_mode", "dark"))

    _fail_reads(monkeypatch, "config", LOCKED, times=1)
    _run(main._initialize_default_config())

    stored = _run(_config().get_config())
    assert stored["theme_mode"] == "dark"
    assert stored["config_poll_interval"] == 30
    assert [page["id"] for page in stored["dashboard_screens"]["screens"]] == ["screen-home"]
    assert len(json.loads(stored["display_schedule"])) == 7


def test_a_setting_saved_after_the_startup_read_stays(test_client, monkeypatch):
    """The write itself leaves a row that is there alone, not only the read before it."""
    config = _config()
    real_all = QuerySet.all

    async def all_then_saved(self, *args, **kwargs):
        rows = await real_all(self, *args, **kwargs)
        if self.model.ormar_config.tablename == "config":
            await config.set_value("theme_mode", "dark")
        return rows

    _run(config.delete_value("theme_mode"))
    with monkeypatch.context() as patch:
        patch.setattr(QuerySet, "all", all_then_saved)
        _run(main._initialize_default_config())

    assert _run(config.get_value("theme_mode")) == "dark"


def test_startup_goes_on_when_the_defaults_cannot_be_written(test_client, monkeypatch):
    import app.services.config_service as module

    async def refuse(*_args):
        raise RuntimeError(LOCKED)

    _run(_config().delete_value("theme_mode"))
    with monkeypatch.context() as patch:
        patch.setattr(module.ConfigDB.ormar_config.database, "execute", refuse)
        _run(main._initialize_default_config())

    _run(main._initialize_default_config())
    assert _run(_config().get_value("theme_mode")) == "auto"


def test_a_value_that_is_no_json_gets_its_default(test_client):
    """Nothing can show such a row, so the built-in value takes its place."""
    from app.services.config_service import _upsert_config_row

    _run(_upsert_config_row("dashboard_screens", '{"screens": [', "json"))
    _run(main._initialize_default_config())

    pages = _run(_config().get_value("dashboard_screens"))["screens"]
    assert [page["id"] for page in pages] == ["screen-home"]


# ── key mapping ──────────────────────────────────────────────────────────────


@pytest.mark.parametrize("error,times", [(LOCKED, 1), (BROKEN, None), (LOCKED, None)])
def test_stored_key_mapping_stays_when_a_startup_read_fails(test_client, monkeypatch, error, times):
    from app.services.keyboard_mapping_service import keyboard_mapping_service

    mine = {"KEY_1": "images_next"}
    _run(keyboard_mapping_service.set_mappings(mine))
    keyboard_mapping_service._cache = None  # as in a new process

    with monkeypatch.context() as patch:
        _fail_reads(patch, "keyboard_mappings", error, times)
        _run(main._initialize_keyboard_mappings())

    rows = _run(KeyboardMappingDB.objects.all())
    assert {row.key_code: row.action for row in rows} == mine


# ── image plugin and plugin types ────────────────────────────────────────────


@pytest.mark.parametrize("table", ["plugins", "plugin_types"])
@pytest.mark.parametrize("error,times", [(LOCKED, 1), (BROKEN, None)])
def test_no_second_image_source_when_a_startup_read_fails(
    test_client, monkeypatch, table, error, times
):
    from app.plugins.registry import plugin_registry

    async def rows():
        return [
            (row.id, row.enabled) for row in await PluginDB.objects.filter(type_id="local").all()
        ]

    async def add():
        await main._create_default_plugin_instance(
            plugin_registry, "local", "local-images", "Local Images", {}
        )

    _run(add())
    before = _run(rows())
    assert before
    with monkeypatch.context() as patch:
        _fail_reads(patch, table, error, times)
        _run(add())
    assert _run(rows()) == before


@pytest.mark.parametrize("enabled", [True, False])
@pytest.mark.parametrize("error,times", [(BROKEN, 1), (LOCKED, 1), (LOCKED, None)])
def test_plugin_type_stays_on_or_off_when_a_startup_read_fails(
    test_client, monkeypatch, enabled, error, times
):
    from app.plugins.registry.loader import load_plugin_types

    async def types():
        return {row.type_id: row.enabled for row in await PluginTypeDB.objects.all()}

    async def set_enabled():
        for row in await PluginTypeDB.objects.all():
            row.enabled = enabled
            await row.update()

    _run(load_plugin_types())
    _run(set_enabled())
    before = _run(types())
    with monkeypatch.context() as patch:
        _fail_reads(patch, "plugin_types", error, times)
        _run(load_plugin_types())
    assert _run(types()) == before


def test_new_plugin_type_waits_while_sealed_mode_cannot_be_read(test_client, monkeypatch):
    """A type with outside origins starts off in sealed mode, so that is read first."""
    from unittest.mock import patch as mock_patch

    from app.plugins.base import PluginType
    from app.plugins.definitions import PluginMetadata
    from app.plugins.registry import loader

    meta = PluginMetadata(
        type_id="castish",
        plugin_type=PluginType.SERVICE,
        name="Castish",
        description="x",
        version="1.0.0",
        browser_origins=["cast.example.com"],
    )
    _run(_config().set_value("sealed_mode", True))
    with mock_patch.object(loader, "plugin_loader") as types:
        types.get_plugin_types.return_value = [meta]
        with monkeypatch.context() as patch:
            _fail_reads(patch, "config", BROKEN, key="sealed_mode")
            _run(loader.load_plugin_types())
        assert _run(PluginTypeDB.objects.get_or_none(type_id="castish")) is None

        _run(loader.load_plugin_types())
        assert _run(PluginTypeDB.objects.get(type_id="castish")).enabled is False


# ── the backup for a first start ─────────────────────────────────────────────


@pytest.mark.parametrize("error,times", [(BROKEN, None), (LOCKED, None), (LOCKED, 1)])
def test_an_applied_start_backup_is_not_applied_again(
    test_client, tmp_path, monkeypatch, error, times
):
    from app.services.backup import seed

    backup = tmp_path / "seed.json"
    backup.write_bytes(test_client.get("/api/backup/export").content)
    monkeypatch.setenv("CALVIN_RESTORE_FROM", str(backup))
    assert _run(seed.restore_on_start()) == "restored"
    _run(_config().set_value("theme_mode", "dark"))

    with monkeypatch.context() as patch:
        _fail_reads(patch, "config", error, times, key=seed.SEED_MARKER_KEY, whole=False)
        outcome = _run(seed.restore_on_start())

    assert outcome == ("failed" if times is None else "already-applied")
    assert _run(_config().get_value("theme_mode")) == "dark"


# ── household values copied onto screens ─────────────────────────────────────


@pytest.mark.parametrize(
    "migrate,marker,household",
    [
        ("migrate_global_screen_controls", "screenControlsMigrated", {"show_ui": False}),
        ("migrate_global_photo_frame", "photoFrameMigrated", {"photo_frame_enabled": True}),
    ],
)
@pytest.mark.parametrize("error,times", [(BROKEN, 1), (LOCKED, 1)])
def test_a_screen_on_default_stays_there_when_a_startup_read_fails(
    test_client, monkeypatch, migrate, marker, household, error, times
):
    from app.services import kiosk_registry

    _run(_config().update_config({**household, marker: True}))
    _run(kiosk_registry.record_kiosk("kitchen"))
    before = _run(KioskDB.objects.get(id="kitchen")).overrides

    with monkeypatch.context() as patch:
        _fail_reads(patch, "config", error, times, key=marker)
        _run(main._run_startup_copy(getattr(kiosk_registry, migrate)))

    assert _run(KioskDB.objects.get(id="kitchen")).overrides == before


def test_photo_frame_copy_is_not_marked_done_when_its_values_cannot_be_read(
    test_client, monkeypatch
):
    from app.services import kiosk_registry

    _run(kiosk_registry.record_kiosk("kitchen"))
    _run(_config().set_value("photo_frame_enabled", True))
    with monkeypatch.context() as patch:
        _fail_reads(patch, "config", BROKEN, key="photo_frame_enabled")
        _run(main._run_startup_copy(kiosk_registry.migrate_global_photo_frame))
    _run(main._run_startup_copy(kiosk_registry.migrate_global_photo_frame))

    assert _run(KioskDB.objects.get(id="kitchen")).overrides["photoFrameEnabled"] is True


# ── startup as a whole ───────────────────────────────────────────────────────


def test_reading_all_settings_waits_for_a_lock(test_client, monkeypatch):
    """Startup reads them all to check the screens' power commands."""
    _run(_config().set_value("theme_mode", "dark"))
    _fail_reads(monkeypatch, "config", LOCKED, times=1)
    assert _run(_config().get_config())["theme_mode"] == "dark"


@pytest.mark.parametrize(
    "table", ["config", "plugins", "plugin_types", "keyboard_mappings", "kiosks"]
)
def test_startup_finishes_when_the_first_reads_find_a_lock(test_client, monkeypatch, table):
    async def nothing(*_args, **_kwargs):
        return None

    # What reaches outside the test database: opening it, schedulers, the host.
    for step in ("_initialize_database", "_start_schedulers", "_sync_display_orientation"):
        monkeypatch.setattr(main, step, nothing)
    monkeypatch.setattr(main, "_shutdown_services", nothing)
    monkeypatch.setattr(main, "_ensure_kiosk_signing_key", lambda: None)
    monkeypatch.setattr(main, "apply_startup_admin_password", lambda: None)
    monkeypatch.setattr(main, "_start_warmup_tasks", lambda: [])
    monkeypatch.setattr("app.database.connect_db", nothing)
    monkeypatch.setattr("app.database.disconnect_db", nothing)
    monkeypatch.setattr("app.utils.legacy_data.migrate_legacy_data", lambda _settings: None)
    _run(_config().update_config(CHOICES))
    from app.services.keyboard_mapping_service import keyboard_mapping_service

    keyboard_mapping_service._cache = None

    async def start():
        async with main.lifespan(main.app):
            pass

    with monkeypatch.context() as patch:
        _fail_reads(patch, table, LOCKED, times=2)
        _run(start())

    stored = _run(_config().get_config())
    assert {name: stored[name] for name in CHOICES} == CHOICES
    assert stored["config_poll_interval"] == 30
