"""Integration tests for the kiosk registry."""

import asyncio
import hashlib
import json
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

# Root of the Calvin checkout — used to give bundle tests a real repo_dir.
_REPO_ROOT = Path(__file__).parent.parent.parent.parent


def _run(coro):
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


@pytest.fixture(autouse=True)
def _bundle_from_repo_dir(monkeypatch):
    """Tests steer the bundle via settings.repo_dir; an ambient KIOSK_BUNDLE_DIR
    (e.g. running inside the Docker image) would silently take precedence."""
    from app.services import kiosk_bundle

    monkeypatch.setattr(kiosk_bundle.settings, "kiosk_bundle_dir", None)


@pytest.mark.integration
def test_kiosks_table_exists_and_lists_empty(test_client: TestClient):
    """The kiosks registry starts empty and is queryable (table created by migration)."""
    response = test_client.get("/api/kiosks")
    assert response.status_code == 200
    assert response.json() == {"kiosks": []}


@pytest.mark.integration
def test_effective_config_merges_overrides_and_records(test_client: TestClient):
    test_client.put(
        "/api/kiosks/hallway-3f9a2c/overrides",
        json={"overrides": {"orientation": "portrait"}},
    )
    resp = test_client.get("/api/kiosks/hallway-3f9a2c/config?khost=pi-hallway")
    assert resp.status_code == 200
    body = resp.json()
    assert body["orientation"] == "portrait"  # override applied
    assert "timeFormat" in body  # global defaults present
    assert "deviceConfigVersion" in body
    # The ETag covers the whole body (calvin-fufd); see the etag tests below.
    assert resp.headers.get("ETag")

    kiosks = test_client.get("/api/kiosks").json()["kiosks"]
    assert any(k["id"] == "hallway-3f9a2c" and k["hostname"] == "pi-hallway" for k in kiosks)


@pytest.mark.integration
def test_effective_config_names_the_screens_own_keys(test_client: TestClient):
    """A screen value equal to the household value still reads as the screen's
    own (calvin-dugi.1): a theme's font sits between the two layers."""
    household = test_client.get("/api/config").json()["typeTheme"]
    before = test_client.get("/api/kiosks/hall-own-keys/config").json()["overrideKeys"]
    assert "typeTheme" not in before

    test_client.put(
        "/api/kiosks/hall-own-keys/overrides",
        json={"overrides": {"typeTheme": household or "instrument", "orientation": "portrait"}},
    )
    body = test_client.get("/api/kiosks/hall-own-keys/config").json()
    assert {"orientation", "typeTheme"} <= set(body["overrideKeys"])
    assert body["overrideKeys"] == sorted(body["overrideKeys"])
    assert not any(key.startswith("_") for key in body["overrideKeys"])


@pytest.mark.integration
def test_camel_override_wins_for_both_spellings(test_client: TestClient):
    """CLV-101: the Settings UI writes camelCase; the household config and the
    agent's snake-first lookup must see the override, not the household value."""
    test_client.post("/api/config", json={"displayScheduleEnabled": True})
    test_client.put(
        "/api/kiosks/hall-schedule/overrides",
        json={"overrides": {"displayScheduleEnabled": False}},
    )
    body = test_client.get("/api/kiosks/hall-schedule/config").json()
    assert body["displayScheduleEnabled"] is False
    assert body["display_schedule_enabled"] is False


@pytest.mark.integration
def test_config_fetch_records_viewport(test_client: TestClient):
    """The kiosk reports vw/vh on its config fetch; GET /kiosks returns them (CLV-36)."""
    resp = test_client.get("/api/kiosks/hall-viewport/config?khost=pi&vw=1080&vh=1920")
    assert resp.status_code == 200
    listed = test_client.get("/api/kiosks").json()["kiosks"]
    kiosk = next(k for k in listed if k["id"] == "hall-viewport")
    assert kiosk["viewport"] == {"w": 1080, "h": 1920}


@pytest.mark.integration
def test_config_fetch_records_display_stack(test_client: TestClient):
    """The agent reports its display stack on the config poll; GET /kiosks returns it."""
    resp = test_client.get("/api/kiosks/hall-stack/config?khost=pi&kstack=cog")
    assert resp.status_code == 200
    listed = test_client.get("/api/kiosks").json()["kiosks"]
    kiosk = next(k for k in listed if k["id"] == "hall-stack")
    assert kiosk["displayStack"] == "cog"


@pytest.mark.integration
def test_config_fetch_ignores_an_unknown_display_stack(test_client: TestClient):
    """A bad kstack must not fail the poll or store junk."""
    resp = test_client.get("/api/kiosks/hall-bad-stack/config?khost=pi&kstack=windows")
    assert resp.status_code == 200
    listed = test_client.get("/api/kiosks").json()["kiosks"]
    kiosk = next(k for k in listed if k["id"] == "hall-bad-stack")
    assert kiosk["displayStack"] is None


@pytest.mark.integration
def test_config_fetch_records_wifi_power_save(test_client: TestClient):
    """The agent reports the Wi-Fi power-save state; GET /kiosks returns it (calvin-grwq)."""
    resp = test_client.get("/api/kiosks/hall-wifi/config?khost=pi&kwifi=off")
    assert resp.status_code == 200
    kiosk = next(
        k for k in test_client.get("/api/kiosks").json()["kiosks"] if k["id"] == "hall-wifi"
    )
    assert kiosk["wifiPowerSave"] == "off"
    # A later poll that reports "on" replaces it; one that reports nothing keeps it.
    test_client.get("/api/kiosks/hall-wifi/config?khost=pi&kwifi=on")
    test_client.get("/api/kiosks/hall-wifi/config?khost=pi")
    kiosk = next(
        k for k in test_client.get("/api/kiosks").json()["kiosks"] if k["id"] == "hall-wifi"
    )
    assert kiosk["wifiPowerSave"] == "on"


@pytest.mark.integration
def test_config_fetch_ignores_an_unknown_wifi_power_save(test_client: TestClient):
    resp = test_client.get("/api/kiosks/hall-wifi-bad/config?khost=pi&kwifi=banana")
    assert resp.status_code == 200
    kiosk = next(
        k for k in test_client.get("/api/kiosks").json()["kiosks"] if k["id"] == "hall-wifi-bad"
    )
    assert kiosk["wifiPowerSave"] is None


@pytest.mark.integration
def test_list_kiosks_includes_overrides_without_agent_keys(test_client: TestClient):
    """GET /kiosks carries each kiosk's overrides, with host-internal keys stripped."""
    test_client.put(
        "/api/kiosks/hall-overrides/overrides",
        json={"overrides": {"displayName": "Hallway", "availableScreens": ["home"]}},
    )
    test_client.post("/api/kiosks/hall-overrides/update")
    listed = test_client.get("/api/kiosks").json()["kiosks"]
    kiosk = next(k for k in listed if k["id"] == "hall-overrides")
    # New screens also adopt the global show-UI controls (calvin-hi6w); this
    # test is about the override layer and the stripped agent key.
    overrides = dict(kiosk["overrides"])
    overrides.pop("showUI", None)
    assert overrides == {"displayName": "Hallway", "availableScreens": ["home"]}
    assert kiosk["agentUpdateRequested"] is True
    assert "_agentUpdateRequested" not in kiosk["overrides"]


@pytest.mark.integration
def test_effective_config_unknown_kiosk_is_global(test_client: TestClient):
    resp = test_client.get("/api/kiosks/brand-new-abc123/config")
    assert resp.status_code == 200
    assert resp.json()["orientation"] == "landscape"  # defaulted global


@pytest.mark.integration
def test_effective_config_if_none_match_304(test_client: TestClient):
    first = test_client.get("/api/kiosks/etagtest-1/config")
    etag = first.headers["ETag"]
    again = test_client.get("/api/kiosks/etagtest-1/config", headers={"If-None-Match": etag})
    assert again.status_code == 304
    assert again.content == b""


@pytest.mark.integration
def test_effective_config_etag_changes_when_a_non_device_setting_changes(
    test_client: TestClient,
):
    """A browser kiosk revalidates with If-None-Match. A non-device setting
    (here the focus light) changing must not be answered with 304, or the
    kiosk keeps rendering its cached old config (calvin-fufd)."""
    first = test_client.get("/api/kiosks/etagtest-2/config")
    etag = first.headers["ETag"]
    test_client.put(
        "/api/kiosks/etagtest-2/overrides",
        json={"overrides": {"focusLightMode": "off"}},
    )
    again = test_client.get("/api/kiosks/etagtest-2/config", headers={"If-None-Match": etag})
    assert again.status_code == 200
    assert again.json()["focusLightMode"] == "off"
    assert again.headers["ETag"] != etag


@pytest.mark.integration
def test_effective_config_bad_id_400(test_client: TestClient):
    assert test_client.get("/api/kiosks/bad id!/config").status_code == 400


@pytest.mark.integration
def test_effective_config_best_effort_recording(test_client: TestClient):
    # A recording failure must not break config delivery.
    with patch(
        "app.api.routes.kiosks.kiosk_registry.record_kiosk",
        side_effect=RuntimeError("db down"),
    ):
        resp = test_client.get("/api/kiosks/besteffort-1/config")
    assert resp.status_code == 200
    assert "orientation" in resp.json()


@pytest.mark.integration
def test_overrides_put_then_get_roundtrip(test_client: TestClient):
    put = test_client.put(
        "/api/kiosks/kitchen-1/overrides",
        json={"overrides": {"orientation": "portrait", "timeFormat": "12h"}},
    )
    assert put.status_code == 200
    got = test_client.get("/api/kiosks/kitchen-1/overrides").json()
    # A newly registered screen also adopts the global show-UI controls
    # (calvin-hi6w); the values written here must survive that migration.
    overrides = dict(got["overrides"])
    overrides.pop("showUI", None)
    assert got["id"] == "kitchen-1"
    assert overrides == {"orientation": "portrait", "timeFormat": "12h"}


@pytest.mark.integration
def test_overrides_put_replaces_and_clears(test_client: TestClient):
    test_client.put("/api/kiosks/k2/overrides", json={"overrides": {"orientation": "portrait"}})
    test_client.put("/api/kiosks/k2/overrides", json={"overrides": {"themeMode": "dark"}})
    assert test_client.get("/api/kiosks/k2/overrides").json()["overrides"] == {"themeMode": "dark"}
    test_client.put("/api/kiosks/k2/overrides", json={"overrides": {}})
    assert test_client.get("/api/kiosks/k2/overrides").json()["overrides"] == {}


@pytest.mark.integration
def test_overrides_get_unknown_404(test_client: TestClient):
    assert test_client.get("/api/kiosks/ghost-1/overrides").status_code == 404


@pytest.mark.integration
def test_screen_now_is_no_longer_a_layer_setting(test_client: TestClient):
    """The command column replaced a Screen now in the layer (calvin-25g9).

    A stale Settings page still sends one; the server strips it from the write,
    so it is neither stored nor returned nor projected.
    """
    screen_now = {"power": "off", "setAt": "2026-11-01T20:00:00Z"}
    put = test_client.put(
        "/api/kiosks/hall-now/overrides",
        json={"overrides": {"displayName": "Hall", "screenNow": screen_now}},
    )
    assert put.status_code == 200
    stored = dict(test_client.get("/api/kiosks/hall-now/overrides").json()["overrides"])
    stored.pop("showUI", None)  # per-screen control migrated on first touch
    assert stored == {"displayName": "Hall"}

    body = test_client.get("/api/kiosks/hall-now/config").json()
    assert "screenNow" not in body and "screen_now" not in body

    listed = test_client.get("/api/kiosks").json()["kiosks"]
    kiosk = next(k for k in listed if k["id"] == "hall-now")
    assert "screenNow" not in kiosk["overrides"]


@pytest.mark.integration
def test_overrides_put_bad_id_400(test_client: TestClient):
    assert (
        test_client.put("/api/kiosks/bad id/overrides", json={"overrides": {}}).status_code == 400
    )


@pytest.mark.integration
def test_overrides_put_oversized_rejected(test_client: TestClient):
    big = {"x": "a" * 70000}
    assert test_client.put("/api/kiosks/k3/overrides", json={"overrides": big}).status_code == 400


@pytest.mark.integration
def test_overrides_put_type_invalid_known_key_400(test_client: TestClient):
    """A type-invalid value for a typed ConfigUpdate field must return 400, not 500."""
    resp = test_client.put(
        "/api/kiosks/k4/overrides",
        json={"overrides": {"weekendDays": "nope"}},
    )
    assert resp.status_code == 400


@pytest.mark.integration
def test_overrides_get_bad_id_400(test_client: TestClient):
    """GET /overrides with a shape-invalid kiosk id must return 400."""
    assert test_client.get("/api/kiosks/bad id/overrides").status_code == 400


@pytest.mark.integration
def test_overrides_accepts_content_assignment(test_client: TestClient):
    put = test_client.put(
        "/api/kiosks/kroom-1/overrides",
        json={"overrides": {"availableScreens": ["screen-home"], "defaultScreenId": "screen-home"}},
    )
    assert put.status_code == 200
    eff = test_client.get("/api/kiosks/kroom-1/config").json()
    assert eff["availableScreens"] == ["screen-home"]
    assert eff["defaultScreenId"] == "screen-home"


@pytest.mark.integration
def test_overrides_photo_show_time_is_per_screen(test_client: TestClient):
    """How long each photo shows is a screen's own setting, over the household one."""
    put = test_client.put(
        "/api/kiosks/kphoto-1/overrides",
        json={"overrides": {"photoRotationInterval": 600}},
    )
    assert put.status_code == 200
    eff = test_client.get("/api/kiosks/kphoto-1/config").json()
    assert eff["photoRotationInterval"] == 600
    assert eff["photo_rotation_interval"] == 600


@pytest.mark.integration
@pytest.mark.parametrize("seconds", [0, 4, 86401, "ten"])
def test_overrides_reject_a_photo_show_time_out_of_range(test_client: TestClient, seconds):
    resp = test_client.put(
        "/api/kiosks/kphoto-2/overrides",
        json={"overrides": {"photoRotationInterval": seconds}},
    )
    assert resp.status_code == 400


@pytest.mark.integration
def test_overrides_rejects_bad_available_screens_type(test_client: TestClient):
    resp = test_client.put(
        "/api/kiosks/kroom-2/overrides",
        json={"overrides": {"availableScreens": "not-a-list"}},
    )
    assert resp.status_code == 400


@pytest.mark.integration
def test_agent_manifest_served(test_client: TestClient):
    from app.services import kiosk_bundle

    with patch.object(kiosk_bundle.settings, "repo_dir", _REPO_ROOT):
        r = test_client.get("/api/kiosks/agent/manifest")
    assert r.status_code == 200
    body = r.json()
    assert len(body["version"]) == 16
    assert body["min_python"] == "3.9"
    assert any(f["name"] == "calvin_display_agent.py" for f in body["files"])


@pytest.mark.integration
def test_agent_manifest_is_signed_by_the_published_key(test_client: TestClient):
    from app.services import kiosk_bundle, kiosk_signing

    with patch.object(kiosk_bundle.settings, "repo_dir", _REPO_ROOT):
        manifest = test_client.get("/api/kiosks/agent/manifest").json()
    r = test_client.get("/api/kiosks/agent/signing-key")
    assert r.status_code == 200
    info = r.json()
    assert info["alg"] == "ed25519"
    assert info["fingerprint"] == kiosk_signing.fingerprint(info["publicKey"])
    assert manifest["signing_key"] == info["publicKey"]
    assert kiosk_signing.verify_ed25519(manifest, info["publicKey"]) is True
    # The private half never leaves the server.
    private = kiosk_bundle.settings.kiosk_update_key_path.read_text().strip()
    assert private not in r.text and private not in json.dumps(manifest)


@pytest.mark.integration
def test_signing_key_503_when_the_key_file_is_damaged(test_client: TestClient):
    from app.services import kiosk_bundle

    path = kiosk_bundle.settings.kiosk_update_key_path
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("not a key")
    r = test_client.get("/api/kiosks/agent/signing-key")
    assert r.status_code == 503
    assert r.json()["detail"]["code"] == "kiosk_signing_key_unavailable"
    with patch.object(kiosk_bundle.settings, "repo_dir", _REPO_ROOT):
        assert test_client.get("/api/kiosks/agent/manifest").status_code == 503
        assert test_client.get("/api/kiosks/install.sh").status_code == 503
    assert path.read_text() == "not a key"  # never silently replaced


@pytest.mark.integration
def test_install_script_carries_the_server_key(test_client: TestClient):
    from app.services import kiosk_bundle

    with patch.object(kiosk_bundle.settings, "repo_dir", _REPO_ROOT):
        r = test_client.get("/api/kiosks/install.sh")
    public = test_client.get("/api/kiosks/agent/signing-key").json()["publicKey"]
    assert f"SERVER_KEY='{public}'" in r.text
    assert "@CALVIN_SERVER_KEY@" not in r.text


@pytest.mark.integration
def test_agent_manifest_503_on_broken_checkout(test_client: TestClient):
    """A missing bundle file (broken server checkout) degrades to 503, not a 500 stack."""
    from pathlib import Path

    from app.services import kiosk_bundle

    with patch.object(kiosk_bundle.settings, "repo_dir", Path("/nonexistent-checkout")):
        r = test_client.get("/api/kiosks/agent/manifest")
    assert r.status_code == 503
    detail = r.json()["detail"]
    assert detail["code"] == "kiosk_bundle_unavailable"
    assert "unavailable" in detail["message"].lower()


@pytest.mark.integration
def test_agent_file_served_and_allowlisted(test_client: TestClient):
    from app.services import kiosk_bundle

    with patch.object(kiosk_bundle.settings, "repo_dir", _REPO_ROOT):
        r = test_client.get("/api/kiosks/agent/files/calvin-x.service")
        assert r.status_code == 200
        assert r.content  # non-empty
        assert test_client.get("/api/kiosks/agent/files/..%2F..%2Fetc%2Fpasswd").status_code == 404
        assert test_client.get("/api/kiosks/agent/files/nope.txt").status_code == 404


@pytest.mark.integration
def test_config_reports_available_version_and_flag(test_client: TestClient):
    from app.services import kiosk_bundle

    with patch.object(kiosk_bundle.settings, "repo_dir", _REPO_ROOT):
        # first contact registers the kiosk + records its running version
        test_client.get("/api/kiosks/k-upd/config?khost=pi&kagent=oldver&kstat=ok")
        assert test_client.post("/api/kiosks/k-upd/update").json()["requested"] is True
        resp = test_client.get("/api/kiosks/k-upd/config")
        body = resp.json()
    assert len(body["agentAvailableVersion"]) == 16
    assert body["agentUpdateRequested"] is True
    assert "_agentUpdateRequested" not in body  # internal key never leaks
    # The ETag is a digest of the exact body served, so the available version
    # and the update flag (both in the body) change it too (calvin-fufd).
    expected_etag = hashlib.sha256(resp.content).hexdigest()[:32]
    assert resp.headers.get("ETag") == expected_etag


@pytest.mark.integration
def test_config_stores_agent_update_message(test_client: TestClient):
    """The agent reports the updater's failure message alongside its status, and
    the kiosk list exposes it for the software fleet view (CLV-19)."""
    test_client.get(
        "/api/kiosks/k-msg/config"
        "?khost=pi&kagent=oldver&kstat=error"
        "&kmsg=device%20python%20%3C%203.9%3B%20keeping%20current%20agent"
    )
    kiosks = test_client.get("/api/kiosks").json()["kiosks"]
    row = next(k for k in kiosks if k["id"] == "k-msg")
    assert row["agentUpdateStatus"] == "error"
    assert row["agentUpdateMessage"] == "device python < 3.9; keeping current agent"


@pytest.mark.integration
def test_post_update_unknown_kiosk_404(test_client: TestClient):
    assert test_client.post("/api/kiosks/never-seen/update").status_code == 404


@pytest.mark.integration
def test_install_script_served_with_server_url(test_client: TestClient):
    from app.services import kiosk_bundle

    with patch.object(kiosk_bundle.settings, "repo_dir", _REPO_ROOT):
        r = test_client.get("/api/kiosks/install.sh")
    assert r.status_code == 200
    assert r.text.startswith("#!")
    assert "SERVER_URL='http://testserver'" in r.text
    assert "@CALVIN_SERVER_URL@" not in r.text


@pytest.mark.integration
def test_install_script_prefers_public_url(test_client: TestClient, monkeypatch):
    """A server behind a TLS proxy bakes PUBLIC_URL, not the plain-http request (CLV-34)."""
    from app.services import kiosk_bundle
    from app.utils import public_url as public_url_module

    monkeypatch.setattr(public_url_module.settings, "public_url", "https://calvin.example.com/")
    with patch.object(kiosk_bundle.settings, "repo_dir", _REPO_ROOT):
        r = test_client.get("/api/kiosks/install.sh")
    assert r.status_code == 200
    assert "SERVER_URL='https://calvin.example.com'" in r.text
    assert "http://testserver" not in r.text


@pytest.mark.integration
def test_install_script_ignores_forwarded_headers_from_untrusted_client(
    test_client: TestClient, monkeypatch
):
    """X-Forwarded-* from an arbitrary client must not choose the baked URL (CLV-34)."""
    from app.services import kiosk_bundle
    from app.utils import public_url as public_url_module

    monkeypatch.setattr(public_url_module.settings, "public_url", "")
    monkeypatch.setattr(public_url_module.settings, "trusted_proxies", "127.0.0.1")
    with patch.object(kiosk_bundle.settings, "repo_dir", _REPO_ROOT):
        r = test_client.get(
            "/api/kiosks/install.sh",
            headers={
                "X-Forwarded-Proto": "https",
                "X-Forwarded-Host": "evil.example",
            },
        )
    assert r.status_code == 200
    assert "SERVER_URL='http://testserver'" in r.text
    assert "evil.example" not in r.text


@pytest.mark.integration
def test_installer_files_served_and_allowlisted(test_client: TestClient):
    from app.services import kiosk_bundle

    with patch.object(kiosk_bundle.settings, "repo_dir", _REPO_ROOT):
        r = test_client.get("/api/kiosks/installer/setup-kiosk.sh")
        assert r.status_code == 200
        assert r.content == (_REPO_ROOT / "scripts" / "setup-kiosk.sh").read_bytes()
        assert test_client.get("/api/kiosks/installer/setup-common.sh").status_code == 200
        assert test_client.get("/api/kiosks/installer/setup.sh").status_code == 404
        assert test_client.get("/api/kiosks/installer/..%2Fsetup.sh").status_code == 404


@pytest.mark.integration
def test_install_script_503_on_broken_checkout(test_client: TestClient):
    from app.services import kiosk_bundle

    with patch.object(kiosk_bundle.settings, "repo_dir", Path("/nonexistent-checkout")):
        r = test_client.get("/api/kiosks/install.sh")
    assert r.status_code == 503


@pytest.mark.integration
def test_wifi_power_save_configured_and_cleared_when_the_kiosk_goes_wired(test_client: TestClient):
    def state():
        listed = test_client.get("/api/kiosks").json()["kiosks"]
        return next(k for k in listed if k["id"] == "hall-wired")["wifiPowerSave"]

    test_client.get("/api/kiosks/hall-wired/config?khost=pi&kwifi=configured")
    assert state() == "configured"
    # Moved to Ethernet: the agent says "none", and the stale state goes.
    test_client.get("/api/kiosks/hall-wired/config?khost=pi&kwifi=none")
    assert state() is None


@pytest.mark.integration
def test_screen_follows_a_household_photo_frame_change_after_the_migration(test_client: TestClient):
    """calvin-wkl3: the startup defaults must not become per-screen overrides.

    The lifespan seeds ``photo_frame_enabled``/``photo_frame_timeout`` before
    the one-time per-screen migration runs (main.py). A screen that existed
    before the upgrade never chose those values, so after the migration it must
    still read the household value; otherwise turning the photo frame on in
    Settings never reaches it.
    """
    from app.main import _initialize_default_config
    from app.services import kiosk_registry as kr

    # A screen that registered before the upgrade (and keeps its row).
    assert test_client.get("/api/kiosks/kitchen-1a2b3c/config?khost=pi").status_code == 200
    # The startup order in the lifespan: seed defaults, then migrate.
    _run(_initialize_default_config())
    _run(kr.migrate_global_photo_frame())

    assert (
        _run(kr.get_overrides("kitchen-1a2b3c"))
        .keys()
        .isdisjoint({"photoFrameEnabled", "photoFrameTimeout"})
    )

    # The owner turns the photo frame on for the household (Default screen).
    r = test_client.post("/api/config", json={"photoFrameEnabled": True, "photoFrameTimeout": 600})
    assert r.status_code == 200, r.text

    body = test_client.get("/api/kiosks/kitchen-1a2b3c/config").json()
    assert body["photoFrameEnabled"] is True
    assert body["photoFrameTimeout"] == 600
