"""The documented key rotation, end to end: rotate, update every screen, finish.

The server, the agent's own ``maybe_update`` and ``update-kiosk.sh`` are the real
ones; only curl and systemctl on the "screen" are stand-ins.
"""

import dataclasses
import importlib.util
import json
import os
import shutil
import subprocess
from pathlib import Path
from urllib.parse import urlencode

import pytest

from app.services import kiosk_bundle, kiosk_registry, kiosk_signing

_REPO_ROOT = Path(__file__).resolve().parents[3]
_AGENT = _REPO_ROOT / "deploy" / "kiosk-agent" / "calvin_display_agent.py"
_UPDATER = _REPO_ROOT / "deploy" / "kiosk-agent" / "update-kiosk.sh"


def _load_agent():
    spec = importlib.util.spec_from_file_location("calvin_display_agent_rotation", _AGENT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Screen:
    """One screen: its files, its agent and its updater."""

    def __init__(self, client, root: Path, monkeypatch, kiosk_id="kitchen"):
        self.client = client
        self.root = root
        self.kiosk_id = kiosk_id
        self.pin = root / "etc" / "server-key"
        self.state_dir = root / "state"
        self.state_dir.mkdir(parents=True)
        self.runs: list[int] = []
        self.agent = _load_agent()
        self.agent_state = {"attempted": set()}
        for name in ("bin", "systemd", "labwc", "stubs"):
            (root / name).mkdir()
        curl = root / "stubs" / "curl"
        curl.write_text(f'#!/usr/bin/env bash\ncat "{root}/manifest.json"\n')
        systemctl = root / "stubs" / "systemctl"
        systemctl.write_text("#!/usr/bin/env bash\nexit 0\n")
        curl.chmod(0o755)
        systemctl.chmod(0o755)
        self.env = {
            "PATH": os.environ["PATH"],
            "CALVIN_BACKEND_URL": "http://server.local:8000",
            "CALVIN_CURL": str(curl),
            "CALVIN_SYSTEMCTL": str(systemctl),
            "CALVIN_CHOWN": "true",
            "CALVIN_KIOSK_ENV_FILE": str(root / "none.env"),
            "CALVIN_KIOSK_SIGNING_ENV_FILE": str(root / "none-signing.env"),
            "CALVIN_KIOSK_DISPLAY_ENV_FILE": str(root / "display.env"),
            "CALVIN_KIOSK_SERVER_KEY_FILE": str(self.pin),
            "CALVIN_AGENT_STATE_DIR": str(self.state_dir),
            "CALVIN_SYS_NET_DIR": str(root / "net"),
            "CALVIN_BIN_DIR": str(root / "bin"),
            "CALVIN_SYSTEMD_DIR": str(root / "systemd"),
            "CALVIN_LABWC_DIR": str(root / "labwc"),
        }
        # The bundle, with its targets inside this screen's own folders.
        dirs = {
            "/usr/local/bin": root / "bin",
            "/etc/systemd/system": root / "systemd",
            "/home/calvin/.config/labwc": root / "labwc",
        }
        files = []
        for bf in kiosk_bundle.BUNDLE_FILES:
            target = dirs[str(Path(bf.target_path).parent)] / bf.name
            shutil.copy(_REPO_ROOT / bf.repo_path, target)
            target.chmod(int(bf.mode, 8))
            files.append(dataclasses.replace(bf, target_path=str(target)))
        monkeypatch.setattr(kiosk_bundle, "BUNDLE_FILES", files)

    def run_updater(self) -> int:
        manifest = self.client.get("/api/kiosks/agent/manifest").json()
        (self.root / "manifest.json").write_text(json.dumps(manifest))
        done = subprocess.run(
            ["bash", str(_UPDATER)], env=self.env, capture_output=True, text=True, timeout=60
        )
        self.runs.append(done.returncode)
        return done.returncode

    def poll(self) -> dict:
        """One pass of the agent's loop: report, read the config, maybe update."""
        status, message = self.agent.update_report(str(self.state_dir))
        query = {
            "khost": "pi",
            "kagent": self.agent.running_version(str(self.state_dir)) or "old",
            "kstat": status,
            "kmsg": message or "",
            "kkey": self.agent.pinned_server_key(str(self.pin)) or "none",
            "kfail": self.agent.last_failed_version(str(self.state_dir)) or "none",
        }
        cfg = self.client.get(f"/api/kiosks/{self.kiosk_id}/config?{urlencode(query)}").json()
        self.agent.maybe_update(
            cfg,
            trigger=self.run_updater,
            state=self.agent_state,
            state_dir=str(self.state_dir),
            pin_file=str(self.pin),
        )
        return cfg

    def row(self) -> dict:
        rows = self.client.get("/api/kiosks").json()["kiosks"]
        return next(r for r in rows if r["id"] == self.kiosk_id)

    def press_update(self) -> None:
        assert self.client.post(f"/api/kiosks/{self.kiosk_id}/update").status_code == 200


@pytest.fixture
def screen(test_client, tmp_path, monkeypatch):
    monkeypatch.setattr(kiosk_bundle.settings, "repo_dir", _REPO_ROOT)
    monkeypatch.setattr(kiosk_bundle.settings, "backup_dir", tmp_path / "backups")
    made = Screen(test_client, tmp_path / "screen", monkeypatch)
    assert made.run_updater() == 0  # first use: installed and pinned
    made.poll()
    made.runs.clear()
    return made


def _server_key() -> str:
    return kiosk_bundle.signing_public_key()


def _key_path() -> Path:
    return kiosk_bundle.settings.kiosk_update_key_path


@pytest.mark.integration
def test_documented_rotation_moves_the_screen_and_keeps_it_updating(screen):
    old = _server_key()
    assert screen.pin.read_text().strip() == old
    assert screen.row()["serverKey"] == "current"

    new = kiosk_signing.rotate(_key_path())
    screen.poll()
    assert screen.row()["serverKey"] == "previous"  # Settings can say: update this one
    assert screen.runs == []  # nothing happens until the owner presses Update

    screen.press_update()
    screen.poll()
    assert screen.runs == [0]
    assert screen.pin.read_text().strip() == new

    screen.poll()
    row = screen.row()
    assert row["serverKey"] == "current"
    assert row["agentUpdateRequested"] is False

    assert kiosk_signing.finish_rotation(_key_path()) is True
    assert screen.run_updater() == 0  # the next update is still accepted


@pytest.mark.integration
def test_a_key_that_differs_for_good_never_loops(screen):
    pinned = screen.pin.read_text()
    _key_path().unlink()  # the server lost its key and made another
    assert _server_key() != pinned.strip()

    for _ in range(5):
        screen.poll()
    assert screen.runs == []
    assert screen.row()["serverKey"] == "other"

    screen.press_update()
    for _ in range(5):
        screen.poll()
    assert len(screen.runs) <= 1
    assert screen.row()["agentUpdateRequested"] is False
    assert screen.pin.read_text() == pinned


@pytest.mark.integration
def test_a_refused_update_ends_the_request_and_says_why(screen):
    _key_path().unlink()
    # The screen runs an older version, so the server has something to offer.
    (screen.state_dir / "agent-version.json").write_text('{"version": "older"}')
    screen.poll()
    screen.press_update()
    for _ in range(4):
        screen.poll()
    assert screen.runs == [1]  # asked once, refused once
    row = screen.row()
    assert row["agentUpdateRequested"] is False
    assert row["agentUpdateStatus"] == "error"
    assert "not signed by the Calvin server this screen trusts" in row["agentUpdateMessage"]
    assert "--replace-key" in row["agentUpdateMessage"]  # not cut off on the way


@pytest.mark.integration
def test_a_version_that_failed_is_named_until_an_update_works(screen):
    version = kiosk_bundle.bundle_version()
    screen.poll()
    assert screen.row()["agentFailedVersion"] == "none"
    # An older version with a file to replace; this screen's curl hands it the wrong one.
    (screen.state_dir / "agent-version.json").write_text('{"version": "older"}')
    unit = screen.root / "systemd" / "calvin-x.service"
    good = unit.read_text()
    unit.write_text("old")
    screen.press_update()
    screen.poll()
    assert screen.runs == [1]
    screen.poll()
    row = screen.row()
    assert row["agentFailedVersion"] == version
    assert row["agentUpdateRequested"] is False
    screen.press_update()
    screen.poll()
    assert screen.runs == [1]  # the agent skips it, so Settings does not offer it

    unit.write_text(good)
    assert screen.run_updater() == 0  # started on the screen itself
    screen.poll()
    assert screen.row()["agentFailedVersion"] == "none"


@pytest.mark.integration
def test_an_old_agent_that_reports_no_key_still_finishes_its_update(screen):
    version = screen.agent.running_version(str(screen.state_dir))
    screen.press_update()
    screen.client.get(f"/api/kiosks/{screen.kiosk_id}/config?kagent={version}&kstat=ok")
    assert screen.row()["agentUpdateRequested"] is False


@pytest.mark.integration
def test_config_carries_the_key_but_works_without_one(test_client):
    cfg = test_client.get("/api/kiosks/kitchen/config").json()
    assert cfg["agentSigningKey"] == _server_key()
    _key_path().write_text("damaged")
    r = test_client.get("/api/kiosks/kitchen/config?kagent=v1")
    assert r.status_code == 200 and r.json()["agentSigningKey"] is None


@pytest.mark.integration
async def test_a_repeated_error_ends_the_request_only_after_a_wait(test_db, monkeypatch):
    from datetime import timedelta

    from app.utils.utc import utcnow

    report = {"agent_version": "v1", "agent_status": "error", "agent_message": "fetch failed"}
    await kiosk_registry.record_kiosk("k", **report)
    await kiosk_registry.request_agent_update("k")

    async def requested():
        return kiosk_registry.agent_update_requested(await kiosk_registry.get_overrides("k"))

    # The old error is still what the screen reports while the updater works.
    for _ in range(3):
        await kiosk_registry.record_kiosk("k", available_version="v2", **report)
        assert await requested() is True
    later = utcnow() + timedelta(seconds=kiosk_registry.UPDATE_ERROR_WAIT_S + 1)
    monkeypatch.setattr(kiosk_registry, "utcnow", lambda: later)
    await kiosk_registry.record_kiosk("k", available_version="v2", **report)
    assert await requested() is False


@pytest.mark.integration
def test_a_backup_with_the_key_keeps_the_screen_updating_and_one_without_does_not(screen):
    client = screen.client
    with_key = client.get("/api/backup/export", params={"include_signing_key": "true"}).content
    without = client.get("/api/backup/export").content

    def restore_on_a_new_server(data, **params) -> int:
        _key_path().unlink()
        _server_key()  # a new server makes its own key first
        r = client.post(
            "/api/backup/restore",
            data={"mode": "merge", **params},
            files={"file": ("b.zip", data, "application/zip")},
        )
        assert r.status_code == 200, r.text
        return screen.run_updater()

    assert restore_on_a_new_server(without) == 1
    assert restore_on_a_new_server(with_key, restore_signing_key="true") == 0
