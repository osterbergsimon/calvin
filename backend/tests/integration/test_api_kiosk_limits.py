"""A screen that is not registered still shows the dashboard and can be paired (calvin-zg5v)."""

import asyncio

import pytest
from fastapi.testclient import TestClient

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
