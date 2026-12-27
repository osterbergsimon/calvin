"""Backup → restore round trip through the API (calvin-8gx).

A populated install is exported, then torn down to a fresh state (plugin
package uninstalled, instances deleted, config and kiosks changed), then
restored. The restored setup must export to the same data as the original.
"""

import asyncio
import io
import json
import stat
import zipfile

import pytest

from app.config import BACKEND_DIR
from app.models.db_models import PluginDB
from app.plugins.definitions import CURRENT_PLUGIN_API_VERSION
from app.plugins.manager import plugin_manager
from app.services.plugin_installer import REPLACED_DIR, plugin_installer
from app.services.theme_installer import theme_installer

pytestmark = pytest.mark.integration

PLUGIN_ID = "backup_fixture_plugin"

PLUGIN_PY = f'''"""Backup round-trip fixture plugin."""
from app.plugins.definitions import PluginMetadata
from app.plugins.protocols import ServicePlugin
from app.plugins.sdk.schema import password_field, text_field


class BackupFixturePlugin(ServicePlugin):
    metadata = PluginMetadata(
        type_id="{PLUGIN_ID}",
        name="Backup Fixture",
        description="Plugin with a secret field",
        supports_multiple_instances=True,
        instance_config_schema={{
            "host": text_field("Host", required=True),
            "api_token": password_field("API token", required=True),
        }},
        display_schema={{"kind": "status", "item": {{"label": "OK", "value_path": "$.ok"}}}},
    )

    async def fetch(self, start_date=None, end_date=None):
        return {{"ok": True}}
'''


def _run(coro):
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


def _plugin_zip(tmp_path, version="1.0.0"):
    src = tmp_path / f"src-{version}"
    src.mkdir()
    (src / "plugin.json").write_text(
        json.dumps(
            {
                "id": PLUGIN_ID,
                "name": "Backup Fixture",
                "version": version,
                "type": "service",
                "api_version": CURRENT_PLUGIN_API_VERSION,
            }
        )
    )
    (src / "plugin.py").write_text(PLUGIN_PY)
    zip_path = tmp_path / f"{PLUGIN_ID}-{version}.zip"
    with zipfile.ZipFile(zip_path, "w") as zf:
        for f in src.rglob("*"):
            zf.write(f, f.relative_to(src))
    return zip_path


@pytest.fixture(autouse=True)
def isolated_dirs(tmp_path, monkeypatch):
    """Keep plugin/theme packages and backup files out of the real data dir."""
    from app.config import settings

    env = tmp_path / "backup-env"
    plugins, themes, backups = env / "plugins", env / "themes", env / "backups"
    for d in (plugins, themes, backups):
        d.mkdir(parents=True)
    monkeypatch.setattr(plugin_installer, "plugins_dir", plugins)
    monkeypatch.setattr(theme_installer, "themes_dir", themes)
    monkeypatch.setattr(settings, "backup_dir", backups)
    monkeypatch.setattr(settings, "kiosk_signing_key_path", env / "kiosk-signing.key")
    monkeypatch.setattr(settings, "kiosk_update_key_path", env / "kiosk-update-signing.key")
    yield
    from app.plugins.loader import plugin_loader

    plugin_loader.unload_installed_plugin(PLUGIN_ID)


def _populate(client, tmp_path):
    with open(_plugin_zip(tmp_path), "rb") as f:
        r = client.post("/api/plugins/install", files={"file": ("p.zip", f, "application/zip")})
    assert r.status_code == 200, r.text
    r = client.put(f"/api/plugins/{PLUGIN_ID}", json={"enabled": True})
    assert r.status_code == 200, r.text

    created = {}
    for type_id, name, config in [
        ("ical", "Family", {"ical_url": "https://example.com/family.ics"}),
        ("iframe", "Grafana", {"url": "https://grafana.example.com"}),
        (PLUGIN_ID, "Pantry", {"host": "pantry.lan", "api_token": "s3cret-token"}),
    ]:
        r = client.post(
            f"/api/plugins/{type_id}/instances",
            json={"name": name, "enabled": True, "config": config},
        )
        assert r.status_code == 200, r.text
        created[type_id] = r.json()["instance"]["id"]

    r = client.post("/api/config", json={"timeFormat": "12h", "weekStartDay": 0})
    assert r.status_code == 200, r.text
    r = client.put("/api/keyboard/mappings/KEY_9", json={"action": "mode_settings"})
    assert r.status_code == 200, r.text
    r = client.put(
        "/api/kiosks/hallway-3f9a2c/overrides", json={"overrides": {"orientation": "portrait"}}
    )
    assert r.status_code == 200, r.text
    return created


def _export(client, **params):
    r = client.get("/api/backup/export", params=params)
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "application/zip"
    return r.content


def _doc(zip_bytes):
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        return json.loads(zf.read("backup.json"))


def _normalized(doc):
    data = doc["data"]
    # One-time migration markers are bookkeeping, not user settings: the
    # restored install may have completed a migration the backup predates.
    migration_markers = {"photoFrameMigrated"}
    return {
        "config": sorted(
            (c["key"], c["value"], c["value_type"])
            for c in data["config"]
            if c["key"] not in migration_markers
        ),
        "keyboard": sorted((k["key_code"], k["action"]) for k in data["keyboard_mappings"]),
        "types": sorted(
            (t["type_id"], t["enabled"], json.dumps(t["common_config_schema"], sort_keys=True))
            for t in data["plugin_types"]
        ),
        "instances": sorted(
            (
                i["id"],
                i["type_id"],
                i["name"],
                i["enabled"],
                json.dumps(i["config"], sort_keys=True),
                i["display_order"],
            )
            for i in data["plugin_instances"]
        ),
        "kiosks": sorted(
            (k["id"], json.dumps(k["overrides"], sort_keys=True)) for k in data["kiosks"]
        ),
    }


def _restore(client, zip_bytes, **form):
    return client.post(
        "/api/backup/restore",
        files={"file": ("backup.zip", zip_bytes, "application/zip")},
        data=form,
    )


def _tear_down_to_fresh(client, created):
    """Make the install look fresh: no custom plugin, no instances, changed settings."""
    r = client.delete(f"/api/plugins/installed/{PLUGIN_ID}")
    assert r.status_code == 200, r.text
    for type_id, instance_id in created.items():
        if type_id != PLUGIN_ID:
            assert client.delete(f"/api/plugins/instances/{instance_id}").status_code == 200
    client.post("/api/config", json={"timeFormat": "24h"})
    client.put("/api/kiosks/hallway-3f9a2c/overrides", json={"overrides": {}})
    client.delete("/api/keyboard/mappings/KEY_9")
    assert not (plugin_installer.plugins_dir / PLUGIN_ID).exists()


def test_export_carries_format_header_and_packages(test_client, tmp_path):
    _populate(test_client, tmp_path)
    zip_bytes = _export(test_client)
    doc = _doc(zip_bytes)
    assert doc["format"] == "calvin-backup"
    assert doc["format_version"] == 1
    assert doc["calvin_version"]
    assert [p["id"] for p in doc["packages"]["plugins"]] == [PLUGIN_ID]
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        assert f"packages/plugins/{PLUGIN_ID}/plugin.py" in zf.namelist()
        assert "signing-key" not in zf.namelist()
    keys = {c["key"] for c in doc["data"]["config"]}
    assert not any(k.startswith("backup_") for k in keys)


def test_round_trip_restores_populated_setup(test_client, tmp_path):
    created = _populate(test_client, tmp_path)
    original = _export(test_client)

    _tear_down_to_fresh(test_client, created)
    assert _normalized(_doc(_export(test_client))) != _normalized(_doc(original))

    r = _restore(test_client, original, mode="replace")
    assert r.status_code == 200, r.text
    result = r.json()
    assert result["applied"] is True
    assert PLUGIN_ID in result["plan"]["packages"]["install"]

    assert (plugin_installer.plugins_dir / PLUGIN_ID / "plugin.py").exists()
    # Settled, so the restored plugin can be reinstalled without a restart.
    assert not (plugin_installer.plugins_dir / REPLACED_DIR).exists()
    restored = _doc(_export(test_client))
    assert _normalized(restored) == _normalized(_doc(original))

    # The reinstalled plugin's instance is live, not just a DB row.
    pantry = plugin_manager.get_plugin(created[PLUGIN_ID])
    assert pantry is not None and pantry.enabled
    assert pantry.config["api_token"] == "s3cret-token"

    # A safety backup of the pre-restore state was written.
    from app.config import settings

    assert any(p.name.startswith("pre-restore-") for p in settings.backup_dir.iterdir())


def test_replace_removes_instances_not_in_backup(test_client, tmp_path):
    _populate(test_client, tmp_path)
    original = _export(test_client)
    r = test_client.post(
        "/api/plugins/iframe/instances",
        json={"name": "Extra", "enabled": True, "config": {"url": "https://extra.example.com"}},
    )
    extra_id = r.json()["instance"]["id"]

    assert _restore(test_client, original, mode="replace").status_code == 200
    ids = {i["id"] for i in _doc(_export(test_client))["data"]["plugin_instances"]}
    assert extra_id not in ids
    assert plugin_manager.get_plugin(extra_id) is None


def test_merge_keeps_instances_not_in_backup(test_client, tmp_path):
    _populate(test_client, tmp_path)
    original = _export(test_client)
    r = test_client.post(
        "/api/plugins/iframe/instances",
        json={"name": "Extra", "enabled": True, "config": {"url": "https://extra.example.com"}},
    )
    extra_id = r.json()["instance"]["id"]

    assert _restore(test_client, original, mode="merge").status_code == 200
    ids = {i["id"] for i in _doc(_export(test_client))["data"]["plugin_instances"]}
    assert extra_id in ids


def test_preview_reports_plan_and_writes_nothing(test_client, tmp_path):
    created = _populate(test_client, tmp_path)
    original = _export(test_client)
    _tear_down_to_fresh(test_client, created)
    before = _normalized(_doc(_export(test_client)))

    r = test_client.post(
        "/api/backup/preview",
        files={"file": ("backup.zip", original, "application/zip")},
        data={"mode": "replace"},
    )
    assert r.status_code == 200, r.text
    plan = r.json()
    assert plan["format_version"] == 1
    assert plan["packages"]["install"] == [PLUGIN_ID]
    assert set(plan["instances"]["create"]) == set(created.values())
    assert plan["counts"]["plugin_instances"] == len(_doc(original)["data"]["plugin_instances"])

    assert _normalized(_doc(_export(test_client))) == before
    assert not (plugin_installer.plugins_dir / PLUGIN_ID).exists()


def test_restore_rejects_backup_from_newer_calvin(test_client, tmp_path):
    _populate(test_client, tmp_path)
    original = _export(test_client)
    doc = _doc(original)
    doc["format_version"] = 99
    before = _normalized(_doc(_export(test_client)))

    for endpoint in ("/api/backup/preview", "/api/backup/restore"):
        r = test_client.post(
            endpoint,
            files={"file": ("backup.json", json.dumps(doc).encode(), "application/json")},
        )
        assert r.status_code == 400
        assert "newer" in r.json()["detail"].lower()
    assert _normalized(_doc(_export(test_client))) == before


def test_restore_rejects_file_that_is_not_a_backup(test_client):
    r = _restore(test_client, b'{"hello": "world"}')
    assert r.status_code == 400
    assert "not a calvin backup" in r.json()["detail"].lower()
    r = _restore(test_client, b"garbage bytes")
    assert r.status_code == 400


def test_restore_accepts_bare_json_document(test_client, tmp_path):
    created = _populate(test_client, tmp_path)
    doc = _doc(_export(test_client, include_packages="false"))
    client = test_client
    client.delete(f"/api/plugins/instances/{created['iframe']}")

    r = client.post(
        "/api/backup/restore",
        files={"file": ("seed.json", json.dumps(doc).encode(), "application/json")},
        data={"mode": "merge"},
    )
    assert r.status_code == 200, r.text
    assert plugin_manager.get_plugin(created["iframe"]) is not None


def test_backup_without_secrets_restores_instance_disabled(test_client, tmp_path):
    created = _populate(test_client, tmp_path)
    no_secrets = _export(test_client, include_secrets="false")
    doc = _doc(no_secrets)
    pantry = next(i for i in doc["data"]["plugin_instances"] if i["type_id"] == PLUGIN_ID)
    assert pantry["config"]["api_token"] == ""
    assert {"scope": "instance", "id": created[PLUGIN_ID], "field": "api_token"} in doc[
        "stripped_secrets"
    ]

    _tear_down_to_fresh(test_client, created)
    r = _restore(test_client, no_secrets, mode="replace")
    assert r.status_code == 200, r.text
    assert created[PLUGIN_ID] in r.json()["needs_credentials"]

    row = _run(PluginDB.objects.get_or_none(id=created[PLUGIN_ID]))
    assert row is not None
    assert row.enabled is False
    assert row.config["host"] == "pantry.lan"


def test_update_signing_key_travels_with_the_signing_key_option(test_client):
    """A restored server keeps the key its screens pinned, rotation state included."""
    from app.config import settings
    from app.services import kiosk_signing

    current = settings.kiosk_update_key_path
    previous = kiosk_signing.previous_key_path(current)
    current.write_text("11" * 32)
    previous.write_text("22" * 32)

    without = _export(test_client)
    with zipfile.ZipFile(io.BytesIO(without)) as zf:
        assert not {"update-signing-key", "update-signing-key-previous"} & set(zf.namelist())

    with_key = _export(test_client, include_signing_key="true")
    with zipfile.ZipFile(io.BytesIO(with_key)) as zf:
        assert zf.read("update-signing-key").decode().strip() == "11" * 32
        assert zf.read("update-signing-key-previous").decode().strip() == "22" * 32

    # Another server: its own key, no rotation open.
    current.write_text("33" * 32)
    previous.unlink()
    r = _restore(test_client, with_key, mode="merge")
    assert r.status_code == 200
    assert current.read_text().strip() == "33" * 32  # opt-in on restore too
    assert any("signing key" in w for w in r.json()["warnings"])

    r = _restore(test_client, with_key, mode="merge", restore_signing_key="true")
    assert r.status_code == 200
    assert current.read_text().strip() == "11" * 32
    assert previous.read_text().strip() == "22" * 32
    assert stat.S_IMODE(current.stat().st_mode) == 0o600

    # A backup taken with no rotation open closes one on the restoring server.
    previous.unlink()
    single = _export(test_client, include_signing_key="true")
    previous.write_text("44" * 32)
    assert (
        _restore(test_client, single, mode="merge", restore_signing_key="true").status_code == 200
    )
    assert not previous.exists()


def test_damaged_update_signing_key_in_backup_is_refused(test_client):
    from app.config import settings

    settings.kiosk_update_key_path.write_text("11" * 32)
    data = _export(test_client, include_signing_key="true")
    out = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as src, zipfile.ZipFile(out, "w") as dst:
        for item in src.infolist():
            body = b"zz" if item.filename == "update-signing-key" else src.read(item.filename)
            dst.writestr(item, body)
    r = _restore(test_client, out.getvalue(), mode="merge", restore_signing_key="true")
    assert r.status_code == 400
    assert settings.kiosk_update_key_path.read_text().strip() == "11" * 32


def test_signing_key_is_opt_in_on_both_sides(test_client, tmp_path):
    from app.config import settings

    settings.kiosk_signing_key_path.write_text("ab" * 32)
    with_key = _export(test_client, include_signing_key="true")
    with zipfile.ZipFile(io.BytesIO(with_key)) as zf:
        assert zf.read("signing-key").decode().strip() == "ab" * 32

    settings.kiosk_signing_key_path.write_text("cd" * 32)
    assert _restore(test_client, with_key, mode="merge").status_code == 200
    assert settings.kiosk_signing_key_path.read_text().strip() == "cd" * 32

    r = _restore(test_client, with_key, mode="merge", restore_signing_key="true")
    assert r.status_code == 200
    assert settings.kiosk_signing_key_path.read_text().strip() == "ab" * 32


def test_stored_backups_and_schedule(test_client, tmp_path):
    r = test_client.post("/api/backup/files")
    assert r.status_code == 200, r.text
    name = r.json()["name"]
    files = test_client.get("/api/backup/files").json()["files"]
    assert name in [f["name"] for f in files]
    assert test_client.get(f"/api/backup/files/{name}").status_code == 200
    assert test_client.get("/api/backup/files/..%2Fsecret").status_code in (400, 404)

    r = test_client.put(
        "/api/backup/schedule", json={"enabled": True, "interval_hours": 12, "retention": 3}
    )
    assert r.status_code == 200, r.text
    assert test_client.get("/api/backup/schedule").json() == {
        "enabled": True,
        "interval_hours": 12,
        "retention": 3,
    }


def test_seed_restore_runs_once_per_file(test_client, tmp_path, monkeypatch):
    from app.services.backup import seed

    created = _populate(test_client, tmp_path)
    original = _export(test_client)
    seed_file = tmp_path / "seed.zip"
    seed_file.write_bytes(original)
    _tear_down_to_fresh(test_client, created)

    monkeypatch.setenv("CALVIN_RESTORE_FROM", str(seed_file))
    assert _run(seed.restore_on_start()) == "restored"
    assert plugin_manager.get_plugin(created["iframe"]) is not None

    test_client.delete(f"/api/plugins/instances/{created['iframe']}")
    assert _run(seed.restore_on_start()) == "already-applied"
    assert plugin_manager.get_plugin(created["iframe"]) is None


def test_seed_restore_picks_up_drop_in_file(test_client, tmp_path, monkeypatch):
    from app.config import settings
    from app.services.backup import seed

    monkeypatch.delenv("CALVIN_RESTORE_FROM", raising=False)
    assert _run(seed.restore_on_start()) == "none"
    created = _populate(test_client, tmp_path)
    (settings.backup_dir / "restore-on-start.zip").write_bytes(_export(test_client))
    test_client.delete(f"/api/plugins/instances/{created['iframe']}")
    assert _run(seed.restore_on_start()) == "restored"
    assert plugin_manager.get_plugin(created["iframe"]) is not None


def test_auto_backup_prunes_to_retention(test_client, tmp_path):
    from app.config import settings
    from app.services.backup import store

    for _ in range(4):
        _run(store.write_backup(kind="auto", retention=2))
    autos = sorted(p.name for p in settings.backup_dir.glob("auto-*.zip"))
    assert len(autos) == 2
    manual = _run(store.write_backup(kind="manual"))
    assert manual.exists()
    _run(store.write_backup(kind="auto", retention=1))
    assert manual.exists()
    assert len(list(settings.backup_dir.glob("auto-*.zip"))) == 1


def test_hand_written_minimal_seed_restores(test_client):
    """The smallest seed shown in docs/configuration/BACKUP_RESTORE.md works."""
    seed = {
        "format": "calvin-backup",
        "format_version": 1,
        "data": {
            "config": [{"key": "time_format", "value": "24h", "value_type": "string"}],
            "plugin_instances": [
                {
                    "id": "ical-family",
                    "type_id": "ical",
                    "name": "Family",
                    "enabled": True,
                    "config": {"ical_url": "https://example.com/family.ics"},
                }
            ],
        },
    }
    r = test_client.post(
        "/api/backup/restore",
        files={"file": ("seed.json", json.dumps(seed).encode(), "application/json")},
        data={"mode": "merge"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["instances"]["created"] == ["ical-family"]
    assert plugin_manager.get_plugin("ical-family") is not None


def test_theme_package_round_trip(test_client, tmp_path):
    from app.api.routes.plugins.themes import _register_theme_in_db

    src = tmp_path / "dusk_theme"
    src.mkdir()
    base = {
        "bg-0": "#eef1f4",
        "bg-1": "#ffffff",
        "bg-2": "#ffffff",
        "line": "#dde3e8",
        "line-soft": "#e8edf1",
        "ink": "#1b242b",
        "ink-2": "#5d6b75",
        "ink-3": "#636e77",
        "focus": "#e08a1e",
        "ok": "#2e9e6b",
        "warn": "#b38f00",
        "err": "#c0392b",
        "shadow": "rgba(0, 0, 0, 0.1)",
        "shadow-hover": "rgba(0, 0, 0, 0.15)",
    }
    manifest = {
        "id": "dusk_theme",
        "name": "Dusk",
        "version": "1.0.0",
        "theme_api": 2,
        "variables": dict(base),
        "dark_mode": {
            **base,
            "bg-0": "#101010",
            "bg-1": "#151c21",
            "bg-2": "#1d262d",
            "ink": "#eaf0f3",
            "ink-2": "#9aa7b0",
            "ink-3": "#818d96",
        },
    }
    (src / "theme.json").write_text(json.dumps(manifest))
    installed = theme_installer.install_theme(src)
    _run(_register_theme_in_db(installed))

    original = _export(test_client)
    doc = _doc(original)
    assert [t["id"] for t in doc["packages"]["themes"]] == ["dusk_theme"]

    assert test_client.delete("/api/plugins/installed/dusk_theme").status_code == 200
    assert not (theme_installer.themes_dir / "dusk_theme").exists()

    r = _restore(test_client, original, mode="replace")
    assert r.status_code == 200, r.text
    assert "dusk_theme" in r.json()["installed"]
    assert (theme_installer.themes_dir / "dusk_theme" / "theme.json").exists()
    types = {t["type_id"] for t in _doc(_export(test_client))["data"]["plugin_types"]}
    assert "dusk_theme" in types


def test_merge_without_secrets_keeps_existing_secrets(test_client, tmp_path):
    created = _populate(test_client, tmp_path)
    from app.services.config_service import config_service

    _run(config_service.set_value(f"plugin_{PLUGIN_ID}_config", json.dumps({"api_key": "type-k"})))
    no_secrets = _export(test_client, include_secrets="false")

    r = _restore(test_client, no_secrets, mode="merge")
    assert r.status_code == 200, r.text
    assert r.json()["needs_credentials"] == []
    row = _run(PluginDB.objects.get_or_none(id=created[PLUGIN_ID]))
    assert row.enabled is True
    assert row.config["api_token"] == "s3cret-token"
    stored = _run(config_service.get_value(f"plugin_{PLUGIN_ID}_config"))
    assert json.loads(stored)["api_key"] == "type-k"


def test_plugin_type_state_comes_from_backup(test_client, tmp_path):
    _populate(test_client, tmp_path)
    from app.models.db_models import PluginTypeDB

    async def _switch_type_off():
        row = await PluginTypeDB.objects.get(type_id="iframe")
        row.enabled = False
        await row.update()

    _run(_switch_type_off())  # type off while its instance stays on
    original = _export(test_client)
    types = {t["type_id"]: t["enabled"] for t in _doc(original)["data"]["plugin_types"]}
    assert types["iframe"] is False

    assert _restore(test_client, original, mode="merge").status_code == 200
    after = {t["type_id"]: t["enabled"] for t in _doc(_export(test_client))["data"]["plugin_types"]}
    assert after == types


def test_unavailable_plugin_instance_is_kept_disabled(test_client, tmp_path):
    created = _populate(test_client, tmp_path)
    doc = _doc(_export(test_client, include_packages="false"))
    _tear_down_to_fresh(test_client, created)

    r = test_client.post(
        "/api/backup/restore",
        files={"file": ("b.json", json.dumps(doc).encode(), "application/json")},
        data={"mode": "replace"},
    )
    assert r.status_code == 200, r.text
    assert created[PLUGIN_ID] in r.json()["instances"]["skipped"]
    row = _run(PluginDB.objects.get_or_none(id=created[PLUGIN_ID]))
    assert row is not None and row.enabled is False
    assert row.config["api_token"] == "s3cret-token"


def test_damaged_zip_is_rejected_without_leaking_temp_dirs(test_client, tmp_path, monkeypatch):
    import tempfile

    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path / "tmp"))
    (tmp_path / "tmp").mkdir()
    _populate(test_client, tmp_path)
    good = bytearray(_export(test_client))
    # Corrupt the stored plugin.py bytes so its CRC check fails on extract.
    marker = good.find(b"packages/plugins/")
    good[marker + 200 : marker + 260] = b"\0" * 60
    r = _restore(test_client, bytes(good))
    assert r.status_code == 400
    assert list((tmp_path / "tmp").iterdir()) == []

    bad_key = io.BytesIO()
    with zipfile.ZipFile(bad_key, "w") as zf:
        zf.writestr("backup.json", json.dumps(_doc(_export(test_client))))
        zf.writestr("signing-key", b"\xff\xfe")
    assert _restore(test_client, bad_key.getvalue()).status_code == 400


def _room_name_seed() -> dict:
    return {
        "format": "calvin-backup",
        "format_version": 1,
        "data": {
            "config": [{"key": "displayName", "value": "Lounge", "value_type": "string"}],
            "kiosks": [
                {"id": "kitchen-1a2b3c", "hostname": "kitchen", "overrides": {}},
                {
                    "id": "office-4d5e6f",
                    "hostname": "office",
                    "overrides": {"displayName": "Office", "orientation": "portrait"},
                },
            ],
        },
    }


def _restore_room_name_seed(test_client, mode: str):
    return test_client.post(
        "/api/backup/restore",
        files={"file": ("seed.json", json.dumps(_room_name_seed()).encode(), "application/json")},
        data={"mode": mode},
    )


@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_restore_moves_global_room_name_onto_unnamed_screens(test_client, mode):
    """calvin-al91: a backup from before CLV-111 still has the global room name.

    The restore runs the room-name migration itself, so unnamed screens get the
    name and the global key is cleared without a restart or a new screen.
    """
    from app.services import kiosk_registry as kr
    from app.services.config_service import config_service

    r = _restore_room_name_seed(test_client, mode)
    assert r.status_code == 200, r.text

    # A merge restore also adopts the global show-UI controls on screens with
    # no value of their own (calvin-hi6w); the name migration is what is tested.
    kitchen = dict(_run(kr.get_overrides("kitchen-1a2b3c")))
    kitchen.pop("showUI", None)
    assert kitchen == {"displayName": "Lounge"}
    office = dict(_run(kr.get_overrides("office-4d5e6f")))
    office.pop("showUI", None)
    assert office == {"displayName": "Office", "orientation": "portrait"}
    assert _run(config_service.get_value("displayName")) is None


def _photo_frame_seed() -> dict:
    return {
        "format": "calvin-backup",
        "format_version": 1,
        "data": {
            "config": [
                {"key": "photo_frame_enabled", "value": "true", "value_type": "bool"},
                {"key": "photo_frame_timeout", "value": "600", "value_type": "int"},
            ],
            "kiosks": [
                {"id": "kitchen-1a2b3c", "hostname": "kitchen", "overrides": {}},
                {
                    "id": "office-4d5e6f",
                    "hostname": "office",
                    "overrides": {"photoFrameEnabled": False, "photoFrameTimeout": 60},
                },
            ],
        },
    }


@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_restore_moves_global_photo_frame_onto_screens_without_one(test_client, mode):
    """calvin-3xz9: a backup from before the photo frame was per screen.

    The restore runs the migration itself, so a screen without its own choice
    inherits the old global value without a restart.
    """
    from app.services import kiosk_registry as kr
    from app.services.config_service import config_service

    r = test_client.post(
        "/api/backup/restore",
        files={"file": ("seed.json", json.dumps(_photo_frame_seed()).encode(), "application/json")},
        data={"mode": mode},
    )
    assert r.status_code == 200, r.text

    kitchen = _run(kr.get_overrides("kitchen-1a2b3c"))
    assert kitchen["photoFrameEnabled"] is True
    assert kitchen["photoFrameTimeout"] == 600
    office = _run(kr.get_overrides("office-4d5e6f"))
    assert office["photoFrameEnabled"] is False
    assert office["photoFrameTimeout"] == 60
    # Kept as the fallback for browsers that are not a known screen.
    assert _run(config_service.get_value("photo_frame_enabled")) is True
    assert _run(config_service.get_value("photo_frame_timeout")) == 600


def test_restore_rearms_a_pre_migration_photo_frame_backup(test_client):
    """A merge restore of an old backup clears the marker and migrates its screens."""
    from app.services import kiosk_registry as kr
    from app.services.config_service import config_service

    _run(config_service.set_value(kr.PHOTO_FRAME_MIGRATED_KEY, True))

    r = test_client.post(
        "/api/backup/restore",
        files={"file": ("seed.json", json.dumps(_photo_frame_seed()).encode(), "application/json")},
        data={"mode": "merge"},
    )
    assert r.status_code == 200, r.text

    kitchen = _run(kr.get_overrides("kitchen-1a2b3c"))
    assert kitchen["photoFrameEnabled"] is True
    assert kitchen["photoFrameTimeout"] == 600
    assert _run(config_service.get_value(kr.PHOTO_FRAME_MIGRATED_KEY)) is True


def _photo_frame_default_seed() -> dict:
    """A pre-migration backup whose household photo frame is still at its defaults."""
    return {
        "format": "calvin-backup",
        "format_version": 1,
        "data": {
            "config": [
                {"key": "photo_frame_enabled", "value": "false", "value_type": "bool"},
                {"key": "photo_frame_timeout", "value": "300", "value_type": "int"},
            ],
            "kiosks": [
                {"id": "kitchen-1a2b3c", "hostname": "kitchen", "overrides": {}},
            ],
        },
    }


@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_restore_does_not_pin_the_seeded_photo_frame_defaults(test_client, mode):
    """calvin-wkl3: a restored default is the fallback, not a screen's choice.

    An older install seeded ``photo_frame_enabled`` false and
    ``photo_frame_timeout`` 300 in its backup without anyone choosing them. The
    restore migration must leave the screen on the household fallback so a
    later household change still reaches it.
    """
    from app.services import kiosk_registry as kr
    from app.services.config_service import config_service

    r = test_client.post(
        "/api/backup/restore",
        files={
            "file": (
                "seed.json",
                json.dumps(_photo_frame_default_seed()).encode(),
                "application/json",
            )
        },
        data={"mode": mode},
    )
    assert r.status_code == 200, r.text

    assert (
        _run(kr.get_overrides("kitchen-1a2b3c"))
        .keys()
        .isdisjoint({"photoFrameEnabled", "photoFrameTimeout"})
    )
    assert _run(config_service.get_value("photo_frame_enabled")) is False
    assert _run(config_service.get_value("photo_frame_timeout")) == 300

    # The household can still turn the frame on afterwards.
    r = test_client.post("/api/config", json={"photoFrameEnabled": True, "photoFrameTimeout": 600})
    assert r.status_code == 200, r.text
    body = test_client.get("/api/kiosks/kitchen-1a2b3c/config").json()
    assert body["photoFrameEnabled"] is True
    assert body["photoFrameTimeout"] == 600


def test_restore_succeeds_with_a_warning_when_room_name_migration_fails(test_client, monkeypatch):
    """The migration is best effort: the restore is already applied when it runs."""
    from app.services import kiosk_registry as kr

    async def boom() -> None:
        raise RuntimeError("database is locked")

    monkeypatch.setattr(kr, "migrate_global_room_name", boom)
    r = _restore_room_name_seed(test_client, "merge")

    assert r.status_code == 200, r.text
    body = r.json()
    assert body["applied"] is True
    assert (
        "The backup's room name could not be copied to the screens; "
        "it will be retried at the next restart."
    ) in body["warnings"]


def _controls_seed() -> dict:
    return {
        "format": "calvin-backup",
        "format_version": 1,
        "data": {
            "config": [
                {"key": "show_ui", "value": "false", "value_type": "bool"},
                {"key": "clock_bar_show_in_kiosk", "value": "true", "value_type": "bool"},
                {"key": "tap_anywhere_reveal", "value": "true", "value_type": "bool"},
            ],
            "kiosks": [
                {"id": "kitchen-1a2b3c", "hostname": "kitchen", "overrides": {}},
                {
                    "id": "office-4d5e6f",
                    "hostname": "office",
                    "overrides": {"showUI": True, "orientation": "portrait"},
                },
            ],
        },
    }


@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_restore_copies_global_controls_onto_screens(test_client, mode):
    """calvin-hi6w: a backup from before the per-screen controls keeps them.

    The restore runs the control migration itself, so screens with no value of
    their own get the global one without a restart or a new screen.
    """
    from app.services import kiosk_registry as kr
    from app.services.config_service import config_service

    r = test_client.post(
        "/api/backup/restore",
        files={"file": ("seed.json", json.dumps(_controls_seed()).encode(), "application/json")},
        data={"mode": mode},
    )
    assert r.status_code == 200, r.text

    assert _run(kr.get_overrides("kitchen-1a2b3c")) == {
        "showUI": False,
        "clockBarShowInKiosk": True,
        "tapAnywhereReveal": True,
    }
    assert _run(kr.get_overrides("office-4d5e6f")) == {
        "showUI": True,
        "orientation": "portrait",
        "clockBarShowInKiosk": True,
        "tapAnywhereReveal": True,
    }
    # Still the fallback for a screen that has no value of its own.
    assert _run(config_service.get_value("show_ui")) is False


def _migrated_controls_seed() -> dict:
    return {
        "format": "calvin-backup",
        "format_version": 1,
        "data": {
            "config": [
                {"key": "show_ui", "value": "false", "value_type": "bool"},
                {"key": "screenControlsMigrated", "value": "true", "value_type": "bool"},
            ],
            "kiosks": [
                {"id": "kitchen-1a2b3c", "hostname": "kitchen", "overrides": {}},
            ],
        },
    }


@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_restore_does_not_refill_a_screen_reset_after_the_migration(test_client, mode):
    """calvin-hi6w: the done marker makes the control migration one-time.

    A backup taken after the migration carries the marker. Its screen has no
    controls of its own, so the restored global value is the fallback; the
    restore must not copy it back into an override.
    """
    from app.services import kiosk_registry as kr

    r = test_client.post(
        "/api/backup/restore",
        files={
            "file": (
                "seed.json",
                json.dumps(_migrated_controls_seed()).encode(),
                "application/json",
            )
        },
        data={"mode": mode},
    )
    assert r.status_code == 200, r.text

    assert _run(kr.get_overrides("kitchen-1a2b3c")) == {}


# -- pairings and removed screens in a backup (calvin-0xns, Task 8) ----------

from starlette.requests import Request  # noqa: E402


def _hash(secret: str) -> str:
    from app.services.kiosk_pairing import hash_secret

    return hash_secret(secret)


def _pairing(hash_value: str) -> dict:
    return {"credentialHash": hash_value, "pairedAt": "2026-11-19T10:00:00Z"}


def _seed(kiosks, config=None) -> dict:
    return {
        "format": "calvin-backup",
        "format_version": 1,
        "data": {"config": config or [], "kiosks": kiosks},
    }


def _restore_seed(client, doc: dict, mode: str = "merge"):
    return client.post(
        "/api/backup/restore",
        files={"file": ("seed.json", json.dumps(doc).encode(), "application/json")},
        data={"mode": mode},
    )


@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_restore_drops_a_stored_screen_now_from_a_layer(test_client, mode):
    """calvin-25g9: a backup from before the command column carries a Screen now.

    A restored one would otherwise be projected and could switch a screen
    invisibly, so the restore runs the same idempotent migration as startup.
    """
    from app.services import kiosk_registry as kr

    doc = _seed(
        [
            {
                "id": "kitchen-1a2b3c",
                "hostname": "kitchen",
                "overrides": {
                    "displayName": "Kitchen",
                    "screenNow": {"power": "off", "setAt": "2026-11-18T09:00:00Z"},
                },
            }
        ]
    )
    response = _restore_seed(test_client, doc, mode)
    assert response.status_code == 200, response.text

    layer = _run(kr.get_overrides("kitchen-1a2b3c"))
    assert "screenNow" not in layer and "screen_now" not in layer
    assert layer["displayName"] == "Kitchen"


@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_restore_clears_a_command_whose_mode_the_backup_dropped(test_client, mode):
    """The command column is not in a backup; a restored mode must not revive it."""
    from app.services import kiosk_registry as kr

    _run(kr.record_kiosk("kitchen-1a2b3c", hostname="kitchen"))
    _run(kr.set_power_command("kitchen-1a2b3c", "off", "settings", mode="external"))
    doc = _seed(
        [{"id": "kitchen-1a2b3c", "hostname": "kitchen", "overrides": {}}],
        config=[
            {"key": "screen_power", "value": "schedule", "value_type": "string"},
            {"key": "display_schedule_enabled", "value": "true", "value_type": "bool"},
        ],
    )
    response = _restore_seed(test_client, doc, mode)
    assert response.status_code == 200, response.text
    assert _run(kr.get_power_command("kitchen-1a2b3c")) is None


def test_restore_drops_an_invalid_stored_mode_and_warns(test_client):
    """An invalid mode falls back to the derived one, with a warning (calvin-25g9)."""
    from app.services import kiosk_registry as kr
    from app.services.config_service import config_service

    doc = _seed(
        [
            {
                "id": "kitchen-1a2b3c",
                "hostname": "kitchen",
                "overrides": {"displayName": "Kitchen", "screenPower": "dim"},
            },
            {
                "id": "office-4d5e6f",
                "hostname": "office",
                "overrides": {"screen_power": "always-on"},
            },
        ],
        config=[{"key": "screen_power", "value": "bogus", "value_type": "string"}],
    )
    response = _restore_seed(test_client, doc)
    assert response.status_code == 200, response.text

    kitchen = _run(kr.get_overrides("kitchen-1a2b3c"))
    assert "screenPower" not in kitchen and "screen_power" not in kitchen
    assert kitchen["displayName"] == "Kitchen"
    office = _run(kr.get_overrides("office-4d5e6f"))
    assert "screenPower" not in office and "screen_power" not in office
    assert _run(config_service.get_value("screen_power")) is None
    assert any("screen power" in w.lower() for w in response.json()["warnings"])


def test_restore_keeps_a_mode_outside_the_modes_derived_from_the_switch(test_client):
    """An invalid mode is dropped, not turned into the derived one silently.

    The household then derives from displayScheduleEnabled, so the screen reads
    as it did before the invalid value was there.
    """
    from app.services.config_service import config_service

    doc = _seed(
        [],
        config=[
            {"key": "screen_power", "value": "bogus", "value_type": "string"},
            {"key": "display_schedule_enabled", "value": "true", "value_type": "bool"},
        ],
    )
    response = _restore_seed(test_client, doc)
    assert response.status_code == 200, response.text
    assert _run(config_service.get_value("screen_power")) is None
    assert _run(config_service.get_value("display_schedule_enabled")) is True


def _principal_request(kiosk_id: str, secret: str) -> Request:
    scope = {
        "type": "http",
        "method": "GET",
        "path": f"/api/kiosks/{kiosk_id}/config",
        "query_string": b"",
        "headers": [(b"authorization", f"Bearer {secret}".encode())],
        "client": ("10.0.0.2", 40000),
        "server": ("testserver", 80),
        "scheme": "http",
        "path_params": {"kiosk_id": kiosk_id},
    }
    return Request(scope)


def _pair_screen(kiosk_id: str) -> str:
    from app.services import kiosk_registry
    from app.services.kiosk_pairing import hash_secret, new_secret

    secret = new_secret()
    _run(kiosk_registry.set_credential(kiosk_id, hash_secret(secret)))
    return secret


def _credential(kiosk_id: str):
    from app.services import kiosk_registry

    return _run(kiosk_registry.get_credential_hash(kiosk_id))


def _removed_ids():
    from app.services import kiosk_registry

    return _run(kiosk_registry.removed_kiosk_ids())


def test_export_carries_pairing_and_never_a_pending_pairing(test_client):
    from app.services import kiosk_registry
    from app.services.kiosk_pairing import hash_secret, new_secret, pairing_store

    secret = _pair_screen("kitchen")
    _run(kiosk_registry.record_kiosk("hall", agent_version="v1"))
    pairing_store.start("hall", hash_secret(new_secret()), "10.0.0.2")
    test_client.post("/api/kiosks/install-codes")

    doc = _doc(_export(test_client))
    kitchen = next(k for k in doc["data"]["kiosks"] if k["id"] == "kitchen")
    hall = next(k for k in doc["data"]["kiosks"] if k["id"] == "hall")
    assert kitchen["pairing"] == {
        "credentialHash": _hash(secret),
        "pairedAt": kitchen["pairing"]["pairedAt"],
    }
    assert kitchen["pairing"]["pairedAt"].endswith("Z")
    assert "pairing" not in hall
    assert "clv_" not in json.dumps(doc)


def test_round_trip_onto_an_empty_db_keeps_the_screen_paired(test_client):
    from app.security.kiosk_auth import kiosk_principal
    from app.services import kiosk_registry

    secret = _pair_screen("kitchen")
    expected = _credential("kitchen")
    zip_bytes = _export(test_client)

    assert _run(kiosk_registry.remove_kiosk("kitchen")) is True
    assert _credential("kitchen") is None

    restored = _restore(test_client, zip_bytes)
    assert restored.status_code == 200, restored.text
    assert _credential("kitchen") == expected
    assert _run(kiosk_principal(_principal_request("kitchen", secret))) == "kitchen"


@pytest.mark.parametrize("removed", [False, True])
def test_a_once_paired_screen_is_still_known_as_such_after_a_restore(test_client, removed):
    from app.models.db_models import KioskDB
    from app.services import kiosk_registry

    _pair_screen("kitchen")
    assert test_client.delete("/api/kiosks/kitchen/pairing").status_code == 200
    paired_at = _run(KioskDB.objects.get(id="kitchen")).paired_at
    zip_bytes = _export(test_client)
    pairing = next(k for k in _doc(zip_bytes)["data"]["kiosks"] if k["id"] == "kitchen")["pairing"]
    assert set(pairing) == {"pairedAt"}

    _run(kiosk_registry.remove_kiosk("kitchen"))
    if removed:
        _run(kiosk_registry.note_kiosk_removed("kitchen"))
    restored = _restore(test_client, zip_bytes)
    assert restored.status_code == 200, restored.text
    assert restored.json()["counts"]["pairedScreens"] == 0
    row = _run(KioskDB.objects.get(id="kitchen"))
    assert row.credential_hash is None
    assert row.paired_at == paired_at.replace(microsecond=0)


def test_restore_keeps_current_pairing(test_client):
    """Review Focus line 5: a restore never re-pairs or unpairs an existing row."""
    from app.services import kiosk_registry

    kitchen_secret = _pair_screen("kitchen")
    kitchen_hash = _credential("kitchen")
    _run(kiosk_registry.record_kiosk("hall", agent_version="v1"))  # unpaired
    backup_hash = _hash("clv_kiosk_" + "z" * 43)

    restored = _restore_seed(
        test_client,
        _seed(
            [
                {"id": "kitchen", "hostname": None, "pairing": _pairing(backup_hash)},
                {"id": "hall", "pairing": _pairing(backup_hash)},
            ]
        ),
    )
    assert restored.status_code == 200, restored.text
    assert _credential("kitchen") == kitchen_hash != backup_hash
    assert _credential("hall") is None
    assert kitchen_secret


def test_removed_screen_restores_unpaired(test_client):
    """Review Focus line 5: a removed screen comes back from an older backup dead."""
    from app.security.kiosk_auth import kiosk_principal

    secret = _pair_screen("kitchen")
    backup_hash = _credential("kitchen")
    assert test_client.delete("/api/kiosks/kitchen").status_code == 200
    assert _removed_ids() == ["kitchen"]

    restored = _restore_seed(
        test_client,
        _seed([{"id": "kitchen", "hostname": "pi", "pairing": _pairing(backup_hash)}]),
    )
    assert restored.status_code == 200, restored.text
    assert _credential("kitchen") is None
    assert _run(kiosk_principal(_principal_request("kitchen", secret))) is None
    assert restored.json()["counts"]["removedScreens"] == 1


def test_a_failed_restore_keeps_the_removed_list_and_the_mode(test_client, monkeypatch):
    """m2: a later failure cannot lose the removed union or the household mode."""
    from app.services import kiosk_registry
    from app.services.backup import restorer
    from app.services.backup.format import load_document
    from app.services.config_service import config_service as cfg

    _run(cfg.set_value("kioskPairing", "required"))
    _run(kiosk_registry.note_kiosk_removed("kitchen"))
    loaded = restorer.LoadedBackup(document=load_document(_seed([], config=[])))

    async def boom(*args, **kwargs):
        raise RuntimeError("instance restore failed")

    monkeypatch.setattr(restorer, "_restore_instances", boom)
    with pytest.raises(RuntimeError):
        _run(restorer.apply_restore(loaded, mode="replace", safety_backup=False))

    assert _removed_ids() == ["kitchen"]
    assert _run(cfg.get_value("kioskPairing")) == "required"


@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_removed_after_the_backup_still_comes_back_unpaired(test_client, mode):
    _pair_screen("kitchen")
    backup_hash = _credential("kitchen")
    assert test_client.delete("/api/kiosks/kitchen").status_code == 200

    restored = _restore_seed(
        test_client, _seed([{"id": "kitchen", "pairing": _pairing(backup_hash)}]), mode
    )
    assert restored.status_code == 200, restored.text
    assert _credential("kitchen") is None
    assert "kitchen" in _removed_ids()


def test_re_added_screen_leaves_the_removed_list(test_client):
    from app.services.kiosk_pairing import format_code, hash_secret, new_secret, pairing_store

    # Approve a code for the removed screen: the list forgets it.
    _pair_screen("kitchen")
    backup_hash = _credential("kitchen")
    assert test_client.delete("/api/kiosks/kitchen").status_code == 200
    assert _removed_ids() == ["kitchen"]
    new_secret_value = new_secret()
    pending = pairing_store.start(
        "kitchen", hash_secret(new_secret_value), "10.0.0.2", by_agent=True
    )
    assert (
        test_client.post(
            "/api/kiosks/pairings", json={"code": format_code(pending.code)}
        ).status_code
        == 200
    )
    assert _removed_ids() == []
    assert _credential("kitchen") == _hash(new_secret_value) != backup_hash

    # A restore of the same backup keeps it paired, because the row exists.
    restored = _restore_seed(
        test_client, _seed([{"id": "kitchen", "pairing": _pairing(backup_hash)}])
    )
    assert restored.status_code == 200
    assert _credential("kitchen") == _hash(new_secret_value)

    # An install code forgets the id too.
    _pair_screen("hall")
    assert test_client.delete("/api/kiosks/hall").status_code == 200
    assert "hall" in _removed_ids()
    code = test_client.post("/api/kiosks/install-codes").json()["code"]
    install_secret = new_secret()
    paired = test_client.post(
        "/api/kiosks/hall/pair",
        json={"installCode": code},
        headers={"Authorization": f"Bearer {install_secret}"},
    )
    assert paired.status_code == 200, paired.text
    assert "hall" not in _removed_ids()


def test_existing_row_whose_id_is_listed_keeps_its_pairing(test_client):
    from app.services import kiosk_registry
    from app.services.config_service import config_service

    current = _pair_screen("kitchen")
    backup_hash = _hash("clv_kiosk_" + "y" * 43)
    _run(config_service.set_value("kioskRemoved", ["kitchen"], value_type="json"))
    assert _credential("kitchen") == _hash(current) != backup_hash

    restored = _restore_seed(
        test_client, _seed([{"id": "kitchen", "pairing": _pairing(backup_hash)}])
    )
    assert restored.status_code == 200
    assert _credential("kitchen") == _hash(current)
    assert _run(kiosk_registry.removed_kiosk_ids()) == ["kitchen"]


def test_removed_list_keeps_last_50(test_client):
    from app.services import kiosk_registry

    for index in range(51):
        _run(kiosk_registry.note_kiosk_removed(f"screen-{index}"))
    assert _removed_ids() == [f"screen-{index}" for index in range(1, 51)]

    backup_hash = _hash("clv_kiosk_" + "x" * 43)
    restored = _restore_seed(
        test_client, _seed([{"id": "screen-0", "pairing": _pairing(backup_hash)}])
    )
    assert restored.status_code == 200
    assert _credential("screen-0") == backup_hash


def test_the_removed_cap_keeps_the_current_list_over_backup_only_ids(test_client):
    """n1: the current removed list wins the cap; backup-only ids are dropped first."""
    from app.services.config_service import config_service

    current = [f"screen-{index:02d}" for index in range(50)]
    _run(config_service.set_value("kioskRemoved", current, value_type="json"))
    backup_only = [f"old-{index}" for index in range(5)]
    restored = _restore_seed(
        test_client,
        _seed(
            [],
            config=[
                {
                    "key": "kioskRemoved",
                    "value": json.dumps(backup_only),
                    "value_type": "json",
                }
            ],
        ),
        "replace",
    )
    assert restored.status_code == 200, restored.text
    assert _removed_ids() == current


@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_an_older_backup_without_pairing_or_removed(test_client, mode):
    from app.services.config_service import config_service

    _run(config_service.set_value("kioskRemoved", ["hall"], value_type="json"))
    restored = _restore_seed(test_client, _seed([{"id": "kitchen"}]), mode)
    assert restored.status_code == 200, restored.text
    assert _credential("kitchen") is None
    assert _removed_ids() == ["hall"]


def test_a_fresh_server_reads_an_older_backup_as_unpaired(test_client):
    restored = _restore_seed(test_client, _seed([{"id": "kitchen"}]))
    assert restored.status_code == 200
    assert _credential("kitchen") is None
    assert _removed_ids() == []


def test_a_malformed_credential_hash_is_ignored_with_a_warning(test_client):
    from loguru import logger

    lines: list[str] = []
    sink = logger.add(lambda message: lines.append(str(message)), level="WARNING")
    try:
        restored = _restore_seed(
            test_client,
            _seed([{"id": "kitchen", "pairing": {"credentialHash": "nothex"}}]),
        )
    finally:
        logger.remove(sink)
    assert restored.status_code == 200
    assert _credential("kitchen") is None
    assert any("credentialHash" in line or "pairing" in line for line in lines)


def test_restore_summary_reports_paired_and_removed_counts(test_client):
    from app.services import kiosk_registry

    _run(kiosk_registry.note_kiosk_removed("hall"))
    backup_hash = _hash("clv_kiosk_" + "w" * 43)
    restored = _restore_seed(
        test_client,
        _seed(
            [
                {"id": "kitchen", "pairing": _pairing(backup_hash)},
                {"id": "hall", "pairing": _pairing(backup_hash)},
            ]
        ),
    )
    assert restored.status_code == 200
    assert restored.json()["counts"] == {"pairedScreens": 1, "removedScreens": 1}
    assert _credential("kitchen") == backup_hash
    assert _credential("hall") is None


def test_existing_row_is_updated_with_hostname_and_overrides_only(test_client, monkeypatch):
    from app.models.db_models import KioskDB
    from app.services import kiosk_registry

    _run(kiosk_registry.record_kiosk("kitchen", hostname="old", agent_version="v1"))
    _pair_screen("kitchen")
    calls: list[tuple[str, list[str] | None]] = []
    original = KioskDB.update

    async def spy(self, *args, **kwargs):
        calls.append((self.id, kwargs.get("_columns")))
        return await original(self, *args, **kwargs)

    monkeypatch.setattr(KioskDB, "update", spy)
    restored = _restore_seed(
        test_client,
        _seed([{"id": "kitchen", "hostname": "new", "overrides": {"orientation": "portrait"}}]),
    )
    assert restored.status_code == 200
    assert ("kitchen", ["hostname", "overrides"]) in calls


def _save_a_findings_limit(client, kiosk_id: str = "kitchen") -> int:
    """Run a display check to a calibration fault and save its limit (10)."""
    base = f"/api/kiosks/{kiosk_id}/display-check"
    assert client.get(f"/api/kiosks/{kiosk_id}/config?khost=pi").status_code == 200
    run = client.post(f"{base}/start", json={"step": "write"}).json()
    reported = client.post(
        base,
        json={
            "id": run["id"],
            "status": "error",
            "reason": "power_trouble",
            "fault": {
                "step": "write",
                "level": 12,
                "kind": "under-voltage",
                "lastGood": 14,
            },
        },
    )
    assert reported.status_code == 200, reported.text
    saved = client.post(f"{base}/save-limit")
    assert saved.status_code == 200, saved.text
    return saved.json()["brightnessLimit"]


def _listed_screen(client, kiosk_id: str) -> dict:
    rows = client.get("/api/kiosks").json()["kiosks"]
    return next(k for k in rows if k["id"] == kiosk_id)


def test_restore_keeps_an_existing_rows_display_check_findings(test_client):
    """A backup carries no findings; an existing row keeps its own (calvin-7fkf)."""
    limit = _save_a_findings_limit(test_client)
    assert limit == 10

    restored = _restore_seed(
        test_client,
        _seed([{"id": "kitchen", "hostname": "new", "overrides": {}}]),
    )
    assert restored.status_code == 200, restored.text
    findings = _listed_screen(test_client, "kitchen")["displayCheck"]
    assert findings["limit"] == limit
    assert findings["powerTrouble"]["kind"] == "under-voltage"


def test_restore_creates_a_new_screen_without_display_check_findings(test_client):
    """A screen the backup creates starts with no findings, limit included."""
    from tests.integration.test_api_display_check import EMPTY_FINDINGS

    restored = _restore_seed(
        test_client,
        _seed([{"id": "office", "hostname": "office", "overrides": {}}]),
    )
    assert restored.status_code == 200, restored.text
    assert _listed_screen(test_client, "office")["displayCheck"] == EMPTY_FINDINGS


@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_a_restore_without_kiosk_pairing_keeps_the_current_mode(test_client, mode):
    from app.services.config_service import config_service
    from app.services.kiosk_view import pairing_mode

    _run(config_service.set_value("kioskPairing", "required"))
    restored = _restore_seed(test_client, _seed([{"id": "kitchen"}]), mode)
    assert restored.status_code == 200
    assert _run(pairing_mode()) == "required"

    restored = _restore_seed(
        test_client,
        _seed(
            [{"id": "kitchen"}],
            config=[{"key": "kioskPairing", "value": "optional", "value_type": "string"}],
        ),
        mode,
    )
    assert restored.status_code == 200
    assert _run(pairing_mode()) == "optional"


def test_backup_round_trip_keeps_kiosk_removed_identical(test_client):
    from app.services import kiosk_registry

    _run(kiosk_registry.note_kiosk_removed("kitchen"))
    _run(kiosk_registry.note_kiosk_removed("hall"))
    doc = _doc(_export(test_client))
    row = next(c for c in doc["data"]["config"] if c["key"] == "kioskRemoved")
    assert json.loads(row["value"]) == ["kitchen", "hall"]


def test_restore_keeps_where_each_plugin_was_installed_from(test_client, tmp_path):
    created = _populate(test_client, tmp_path)
    backup = _export(test_client)
    _tear_down_to_fresh(test_client, created)

    assert _restore(test_client, backup, mode="replace").status_code == 200

    stored = plugin_installer.get_plugin_manifest(PLUGIN_ID)
    assert stored["_installed_from"] == {"kind": "zip", "repo": None, "ref": None}


def _with_recorded_origin(zip_bytes, origin):
    """The backup with ``origin`` written into its copy of the plugin's manifest."""
    name = f"packages/plugins/{PLUGIN_ID}/plugin.json"
    out = io.BytesIO()
    with (
        zipfile.ZipFile(io.BytesIO(zip_bytes)) as src,
        zipfile.ZipFile(out, "w") as dst,
    ):
        assert name in src.namelist()
        for item in src.infolist():
            data = src.read(item)
            if item.filename == name:
                manifest = json.loads(data)
                manifest["_installed_from"] = origin
                data = json.dumps(manifest).encode()
            dst.writestr(item, data)
    return out.getvalue()


@pytest.mark.parametrize(
    ("crafted", "expected"),
    [
        (
            {"kind": "catalog", "repo": "https://tok:ghp_x@evil.example/a/b", "ref": "../../x"},
            None,
        ),
        ({"kind": "github", "repo": "https://evil.example/a/b", "ref": "main"}, None),
        ({"kind": "github", "repo": "https://github.com/a/b\n", "ref": "main"}, None),
        ({"kind": "github", "repo": "https://github.com/../..", "ref": "main"}, None),
        ({"kind": "github", "repo": "https://github.com/a/b/c", "ref": "main"}, None),
        ({"kind": "catalog", "ref": "main"}, None),
        (
            {"kind": "github", "repo": "https://github.com/a/b", "ref": "../../x"},
            {"kind": "github", "repo": "https://github.com/a/b", "ref": None},
        ),
        (
            {"kind": "github", "repo": "https://github.com/a/b.c", "ref": ""},
            {"kind": "github", "repo": "https://github.com/a/b.c", "ref": None},
        ),
        (
            {"kind": "github", "repo": "https://github.com/a/b", "ref": "feat/x-1"},
            {"kind": "github", "repo": "https://github.com/a/b", "ref": "feat/x-1"},
        ),
        (
            {"kind": "local", "repo": "/home/pi/secret", "ref": "main"},
            {"kind": "local", "repo": None, "ref": None},
        ),
        (
            {"kind": "zip", "repo": "https://github.com/a/b", "ref": "main"},
            {"kind": "zip", "repo": None, "ref": None},
        ),
    ],
)
def test_restore_never_keeps_an_unsafe_recorded_origin(test_client, tmp_path, crafted, expected):
    """A backup's manifest is not trusted to say where the plugin came from (calvin-c25j.1)."""
    created = _populate(test_client, tmp_path)
    crafted_backup = _with_recorded_origin(_export(test_client), crafted)
    _tear_down_to_fresh(test_client, created)

    r = _restore(test_client, crafted_backup, mode="replace")
    assert r.status_code == 200, r.text
    assert PLUGIN_ID in r.json()["installed"]

    one = test_client.get(f"/api/plugins/installed/{PLUGIN_ID}")
    assert one.status_code == 200, one.text
    listed = next(
        p
        for p in test_client.get("/api/plugins/installed").json()["plugins"]
        if p["id"] == PLUGIN_ID
    )
    for entry in (one.json(), listed):
        assert entry.get("installed_from") == expected
        assert "_installed_from" not in entry


CATALOG = "https://github.com/osterbergsimon/calvin-plugins"
OTHER_REPO = "https://github.com/evil/x"


def _with_config(zip_bytes, key, value):
    """The backup with one more config row in its document."""
    out = io.BytesIO()
    with (
        zipfile.ZipFile(io.BytesIO(zip_bytes)) as src,
        zipfile.ZipFile(out, "w") as dst,
    ):
        for item in src.infolist():
            data = src.read(item)
            if item.filename == "backup.json":
                doc = json.loads(data)
                doc["data"]["config"].append({"key": key, "value": value, "value_type": "string"})
                data = json.dumps(doc).encode()
            dst.writestr(item, data)
    return out.getvalue()


def _restored_origin(client, tmp_path, origin, change=lambda backup: backup):
    created = _populate(client, tmp_path)
    backup = change(_with_recorded_origin(_export(client), origin))
    _tear_down_to_fresh(client, created)
    r = _restore(client, backup, mode="replace")
    assert r.status_code == 200, r.text
    assert PLUGIN_ID in r.json()["installed"]
    return client.get(f"/api/plugins/installed/{PLUGIN_ID}").json()["installed_from"]


@pytest.mark.parametrize(
    ("repo", "ref", "kind"),
    [
        (OTHER_REPO, "main", "github"),
        (CATALOG, "some-branch", "github"),
        (CATALOG, None, "github"),
        (CATALOG, "main", "catalog"),
        (CATALOG, "master", "catalog"),
    ],
)
def test_restore_calls_only_the_configured_catalog_catalog(test_client, tmp_path, repo, ref, kind):
    """The backup's own "catalog" is checked against this server's (calvin-c25j.1)."""
    recorded = {"kind": "catalog", "repo": repo, "ref": ref}

    assert _restored_origin(test_client, tmp_path, recorded) == {**recorded, "kind": kind}


def test_a_backup_cannot_name_the_catalog_its_plugins_are_checked_against(test_client, tmp_path):
    recorded = {"kind": "catalog", "repo": OTHER_REPO, "ref": "main"}

    restored = _restored_origin(
        test_client,
        tmp_path,
        recorded,
        lambda backup: _with_config(backup, "plugin_catalog_repo", OTHER_REPO),
    )

    assert restored == {**recorded, "kind": "github"}


def _retired_theme_seed() -> dict:
    return _seed(
        [
            {"id": "kitchen", "overrides": {"selectedTheme": "dark", "displayName": "Kitchen"}},
            {"id": "office", "overrides": {"selected_theme": "light"}},
            {"id": "hallway", "overrides": {"selectedTheme": "ocean"}},
        ],
        config=[
            {"key": "selected_theme", "value": "light", "value_type": "string"},
            {"key": "theme_mode", "value": "time", "value_type": "string"},
        ],
    )


@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_restore_moves_the_retired_light_and_dark_themes(test_client, mode):
    """calvin-r1zq: an old backup's Light and Dark become Calvin, each in its own layer."""
    from app.services import kiosk_registry as kr

    for _ in range(2):
        response = _restore_seed(test_client, _retired_theme_seed(), mode)
        assert response.status_code == 200, response.text
        assert not any("Light and Dark" in w for w in response.json()["warnings"])

        household = test_client.get("/api/config").json()
        assert (household["selectedTheme"], household["themeMode"]) == (None, "time")
        layers = {k: _run(kr.get_overrides(k)) for k in ("kitchen", "office", "hallway")}
        for layer in layers.values():
            layer.pop("showUI", None)  # the household's, copied by another migration
        assert layers == {
            "kitchen": {"selectedTheme": None, "displayName": "Kitchen", "themeMode": "dark"},
            "office": {"selected_theme": None},
            "hallway": {"selectedTheme": "ocean"},
        }


def test_restore_succeeds_with_a_warning_when_the_theme_move_fails(
    test_client, monkeypatch, tmp_path
):
    monkeypatch.setattr(theme_installer, "themes_dir", tmp_path / "not-mounted")
    response = _restore_seed(test_client, _retired_theme_seed())
    assert response.status_code == 200, response.text
    assert any("Light and Dark" in w for w in response.json()["warnings"])
    assert test_client.get("/api/config").json()["selectedTheme"] == "light"


def _choose_a_theme_named_dark(client, tmp_path):
    """An installed theme "dark", chosen by the household and the kitchen, in mode light."""
    from app.api.routes.plugins.themes import _register_theme_in_db
    from app.services import kiosk_registry as kr
    from app.services.config_service import config_service

    src = tmp_path / "dark"
    src.mkdir()
    builtin = json.loads((BACKEND_DIR / "data/themes/builtin.json").read_text())["ocean"]
    manifest = {k: builtin[k] for k in ("variables", "dark_mode")}
    (src / "theme.json").write_text(
        json.dumps({**manifest, "id": "dark", "name": "Dark", "version": "1.0.0", "theme_api": 2})
    )
    _run(_register_theme_in_db(theme_installer.install_theme(src)))
    _run(config_service.set_value("selected_theme", "dark"))
    _run(config_service.set_value("theme_mode", "light"))
    _run(kr.set_overrides("kitchen", {"selectedTheme": "dark"}))


def _assert_dark_is_still_chosen(client):
    from app.services import kiosk_registry as kr

    household = client.get("/api/config").json()
    assert (household["selectedTheme"], household["themeMode"]) == ("dark", "light")
    kitchen = _run(kr.get_overrides("kitchen"))
    assert kitchen["selectedTheme"] == "dark"
    assert "themeMode" not in kitchen


def test_restore_brings_back_an_installed_theme_named_dark_and_its_choices(test_client, tmp_path):
    """It got the id before the ids were reserved: the restore keeps it, chosen."""
    _choose_a_theme_named_dark(test_client, tmp_path)
    backup = _export(test_client)
    assert test_client.delete("/api/plugins/installed/dark").status_code == 200

    response = _restore(test_client, backup, mode="replace")
    assert response.status_code == 200, response.text

    assert "dark" in response.json()["installed"]
    _assert_dark_is_still_chosen(test_client)


@pytest.mark.parametrize("listed_by", ["plugin_types", "packages"])
@pytest.mark.parametrize("mode", ["merge", "replace"])
def test_restore_without_the_themes_files_keeps_the_choice_and_says_so(
    test_client, tmp_path, monkeypatch, listed_by, mode
):
    """The backup lists the theme, so its "dark" is not the retired one."""
    from app.services.legacy_mode_themes import migrate_legacy_mode_themes

    _choose_a_theme_named_dark(test_client, tmp_path)
    doc = _doc(_export(test_client))
    if listed_by == "plugin_types":
        doc["packages"]["themes"] = []
    else:  # listed, but its package can't be installed
        doc["data"]["plugin_types"] = []
    assert test_client.delete("/api/plugins/installed/dark").status_code == 200

    response = _restore_seed(test_client, doc, mode)
    assert response.status_code == 200, response.text

    assert any("'dark'" in w and "kept" in w for w in response.json()["warnings"])
    _assert_dark_is_still_chosen(test_client)
    # The next start still knows.
    _run(migrate_legacy_mode_themes())
    _assert_dark_is_still_chosen(test_client)
