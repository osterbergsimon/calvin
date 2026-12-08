"""Holiday routes and the household holiday settings (calvin-xlyk)."""

import pytest
from fastapi.testclient import TestClient

RANGE = "/api/holidays?start=2026-12-24&end=2026-12-26"


def _save(client: TestClient, body: dict):
    return client.post("/api/config", json=body)


@pytest.mark.integration
def test_countries_route(test_client: TestClient):
    response = test_client.get("/api/holidays/countries")
    assert response.status_code == 200
    assert {"code": "SE", "name": "Sweden", "regions": []} in response.json()


@pytest.mark.integration
def test_holidays_follow_the_household_country(test_client: TestClient):
    assert test_client.get(RANGE).json() == []
    assert _save(test_client, {"holidaysCountry": "SE"}).status_code == 200
    assert {"date": "2026-12-25", "name": "Christmas Day"} in test_client.get(RANGE).json()
    assert _save(test_client, {"holidaysCountry": None}).status_code == 200
    assert test_client.get(RANGE).json() == []
    assert test_client.get("/api/config").json()["holidaysCountry"] is None


@pytest.mark.integration
@pytest.mark.parametrize(
    "query",
    [
        "start=2026-01-01&end=2027-02-05",  # 401 days
        "start=2026-02-01&end=2026-01-31",
        "start=2026-13-01&end=2026-12-31",
        "start=20260101&end=2026-12-31",
        "start=2026-01-01",
    ],
)
def test_bad_ranges_are_400(test_client: TestClient, query: str):
    assert test_client.get(f"/api/holidays?{query}").status_code == 400


@pytest.mark.integration
def test_a_400_day_range_is_allowed(test_client: TestClient):
    assert test_client.get("/api/holidays?start=2026-01-01&end=2027-02-04").status_code == 200


@pytest.mark.integration
@pytest.mark.parametrize(
    "body",
    [
        {"holidaysCountry": "XX"},
        {"holidaysCountry": "SWE"},
        {"holidays_country": "XX"},
        {"holidaysCountry": "SE", "holidaysRegion": "BY"},
        {"holidaysRegion": "BY"},  # no country stored
    ],
)
def test_invalid_choices_are_422(test_client: TestClient, body: dict):
    assert _save(test_client, body).status_code == 422
    assert test_client.get("/api/config").json()["holidaysCountry"] is None


@pytest.mark.integration
def test_region_against_the_stored_country(test_client: TestClient):
    _save(test_client, {"holidaysCountry": "DE"})
    assert _save(test_client, {"holidaysRegion": "BY"}).status_code == 200
    assert _save(test_client, {"holidaysRegion": "ZZ"}).status_code == 422
    assert test_client.get("/api/config").json()["holidaysRegion"] == "BY"


@pytest.mark.integration
def test_a_country_write_clears_the_region_unless_it_sends_one(test_client: TestClient):
    _save(test_client, {"holidaysCountry": "DE", "holidaysRegion": "BY"})
    assert _save(test_client, {"holidaysCountry": "US"}).json()["holidaysRegion"] is None
    data = _save(test_client, {"holidays_country": "DE", "holidays_region": "BE"}).json()
    assert (data["holidaysCountry"], data["holidaysRegion"]) == ("DE", "BE")


@pytest.mark.integration
def test_the_choice_is_household_only(test_client: TestClient):
    for body in ({"holidaysCountry": "SE"}, {"holidays_region": "BY"}):
        response = test_client.put("/api/kiosks/wall-1/overrides", json={"overrides": body})
        assert response.status_code == 422


@pytest.mark.integration
def test_show_red_days_is_retired(test_client: TestClient):
    import asyncio

    from app.services.config_service import config_service

    asyncio.run(config_service.set_value("show_red_days", True))
    data = test_client.get("/api/config").json()
    assert "showRedDays" not in data and "show_red_days" not in data
    _save(test_client, {"timeFormat": "24h", "showRedDays": True})
    stored = asyncio.run(config_service.get_config())
    assert not {"show_red_days", "showRedDays"} & stored.keys()
