"""A screen that is not registered still shows the dashboard and can be paired (calvin-zg5v)."""

import asyncio
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from app.config import settings
from app.services import kiosk_registry
from app.services.kiosk_pairing import new_secret, pairing_store


@pytest.fixture(autouse=True)
def _clean():
    pairing_store._pending.clear()
    pairing_store._new_by_address.clear()
    yield
    pairing_store._pending.clear()
    pairing_store._new_by_address.clear()


def _ids(client: TestClient) -> set[str]:
    return {row["id"] for row in client.get("/api/kiosks").json()["kiosks"]}


@pytest.mark.integration
def test_a_screen_over_the_limit_shows_the_dashboard_and_can_be_paired(
    test_client: TestClient, monkeypatch
):
    monkeypatch.setattr(kiosk_registry, "NEVER_PAIRED_MAX", 1)
    test_client.get("/api/kiosks/first/config?khost=pi-1")
    response = test_client.get("/api/kiosks/second/config?khost=pi-2")
    assert response.status_code == 200
    assert response.json()["theme"] == "default"
    assert _ids(test_client) == {"first"}

    bearer = {"Authorization": f"Bearer {new_secret()}"}
    asked = test_client.post("/api/kiosks/second/pair", json={"hostname": "pi-2"}, headers=bearer)
    code = asked.json()["code"]
    approved = test_client.post("/api/kiosks/pairings", json={"code": code})
    assert approved.status_code == 200, approved.text
    assert _ids(test_client) == {"first", "second"}


@pytest.mark.integration
def test_saving_settings_or_restoring_a_backup_is_not_limited(
    test_client: TestClient, monkeypatch, tmp_path
):
    monkeypatch.setattr(settings, "backup_dir", tmp_path)
    monkeypatch.setattr(kiosk_registry, "NEVER_PAIRED_MAX", 1)
    for kiosk_id in ("first", "second"):
        saved = test_client.put(f"/api/kiosks/{kiosk_id}/overrides", json={"overrides": {}})
        assert saved.status_code == 200
    backup = test_client.get("/api/backup/export").content
    for kiosk_id in ("first", "second"):
        assert test_client.delete(f"/api/kiosks/{kiosk_id}").status_code == 200
    restored = test_client.post(
        "/api/backup/restore",
        files={"file": ("backup.zip", backup, "application/zip")},
        data={"mode": "merge"},
    )
    assert restored.status_code == 200, restored.text
    assert _ids(test_client) == {"first", "second"}


@pytest.mark.integration
def test_only_the_live_screen_reports_its_sleep(test_client: TestClient, monkeypatch):
    peer = {"ip": "192.0.2.10"}
    monkeypatch.setattr("app.api.routes.kiosks.direct_peer_ip", lambda request: peer["ip"])
    test_client.get("/api/kiosks/wall/config?khost=wall-pi&kagent=v1")

    peer["ip"] = "192.0.2.77"
    assert test_client.get("/api/kiosks/wall/config?khost=laptop").status_code == 200
    assert test_client.post("/api/kiosks/wall/screen-sleep").status_code == 403

    peer["ip"] = "192.0.2.10"
    assert test_client.post("/api/kiosks/wall/screen-sleep").status_code == 200


@pytest.mark.integration
def test_unpairing_keeps_the_screen_and_shows_it_as_unpaired(test_client: TestClient):
    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(kiosk_registry.set_credential("wall", "a" * 64))
    finally:
        loop.close()
    assert test_client.delete("/api/kiosks/wall/pairing").status_code == 200
    row = next(r for r in test_client.get("/api/kiosks").json()["kiosks"] if r["id"] == "wall")
    assert row["paired"] is False and row["pairedAt"] is None


def _from(test_client: TestClient, address: str, through_uvicorn: bool = False) -> TestClient:
    app = ProxyHeadersMiddleware(test_client.app) if through_uvicorn else test_client.app
    return TestClient(app, client=(address, 50000), cookies=dict(test_client.cookies))


def _add_screens(client: TestClient, prefix: str, count: int, **headers: str) -> int:
    """Poll for ``count`` new screens; how many of them are listed."""
    for n in range(count):
        url = f"/api/kiosks/{prefix}-{n}/config?khost=pi"
        assert client.get(url, headers=headers).status_code == 200
    return sum(kiosk_id.startswith(f"{prefix}-") for kiosk_id in _ids(client))


LIMIT = kiosk_registry.NEW_SCREENS_PER_ADDRESS


@pytest.mark.integration
def test_the_hourly_limit_counts_by_connection(test_client: TestClient):
    one = _from(test_client, "192.0.2.1")
    assert _add_screens(one, "direct", LIMIT - 1) == LIMIT - 1
    forwarded = {"X-Forwarded-For": "192.0.2.9"}
    assert _add_screens(one, "forwarded", 3, **forwarded) == 1
    assert _add_screens(_from(test_client, "192.0.2.2"), "other", 1) == 1
    assert _add_screens(_from(test_client, "172.18.0.2"), "proxied", 1, **forwarded) == 1


@pytest.mark.integration
def test_a_home_behind_one_proxy_sets_up_thirty_screens(test_client: TestClient):
    proxy = _from(test_client, "172.18.0.2")
    assert _add_screens(proxy, "room", LIMIT + 1, **{"X-Forwarded-For": "192.0.2.9"}) == LIMIT == 30


@pytest.mark.integration
def test_a_proxy_on_the_server_itself_counts_each_screens_address(test_client: TestClient):
    """uvicorn puts the last address such a proxy names in place of its own."""
    proxy = _from(test_client, "127.0.0.1", through_uvicorn=True)
    for n in range(LIMIT + 2):
        proxy.get(
            f"/api/kiosks/one-{n}/config?khost=pi",
            headers={"X-Forwarded-For": f"198.51.100.{n}, 192.0.2.1"},
        )
    assert len([i for i in _ids(test_client) if i.startswith("one-")]) == LIMIT
    assert _add_screens(proxy, "two", 1, **{"X-Forwarded-For": "192.0.2.2"}) == 1


@pytest.mark.integration
def test_a_forwarded_poll_with_another_name_does_not_join_a_screen(test_client: TestClient):
    url = "/api/kiosks/wall/config"
    forwarded = {"X-Forwarded-For": "192.0.2.9"}
    _from(test_client, "172.18.0.2").get(f"{url}?khost=wall-pi", headers=forwarded)
    for headers in ({}, forwarded):
        _from(test_client, "192.0.2.77").get(f"{url}?khost=laptop", headers=headers)
    row = next(r for r in test_client.get("/api/kiosks").json()["kiosks"] if r["id"] == "wall")
    assert row["hostname"] == "wall-pi"


@pytest.mark.integration
@pytest.mark.no_admin_login
def test_hide_controls_from_a_screen_does_not_keep_it_listed(test_client: TestClient, monkeypatch):
    test_client.get("/api/kiosks/gone/config?khost=pi")
    patched = test_client.patch("/api/kiosks/gone/overrides", json={"overrides": {"showUI": False}})
    assert patched.status_code == 200
    later = kiosk_registry.utcnow() + timedelta(days=31)
    monkeypatch.setattr(kiosk_registry, "utcnow", lambda: later)
    monkeypatch.setattr(kiosk_registry, "_next_drop_check", 0.0)
    test_client.get("/api/kiosks/live/config?khost=pi-2")
    assert _ids(test_client) == {"live"}


@pytest.mark.integration
def test_a_screens_own_sleep_counts_whatever_polled_for_it(test_client: TestClient):
    url = "/api/kiosks/wall/config"
    wall = _from(test_client, "192.0.2.10")
    wall.get(f"{url}?khost=wall-pi&kagent=v1")
    for n in range(4):
        _from(test_client, f"192.0.2.{70 + n}").get(f"{url}?khost=wall-pi")
    _from(test_client, "192.0.2.70").get(f"{url}?khost=laptop&kagent=v9")
    wall.get(f"{url}?khost=wall-pi&kagent=v1")
    assert wall.post("/api/kiosks/wall/screen-sleep").status_code == 200
