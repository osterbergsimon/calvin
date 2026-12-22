"""What ``POST /api/config`` saves with and without an admin session (calvin-nf9f)."""

import copy

import pytest

from app.security.admin_auth import get_admin_store

pytestmark = pytest.mark.integration

CALENDAR_VIEW = {"mode": "month", "rolling": False, "weeks": 4, "days": 7, "extraWeeks": 0}


def _region(region_id: str, kind: str, size: float, **extra) -> dict:
    return {
        "id": region_id,
        "kind": kind,
        "serviceId": None,
        "instanceIds": [],
        "size": size,
        "split": None,
        **extra,
    }


def _screens() -> dict:
    """Two pages in the form the frontend saves, one with a nested split."""
    split = {
        "direction": "row",
        "regions": [
            _region("region-2-a", "photos", 50, view={"fit": "smart"}),
            _region(
                "region-2-b",
                "service",
                50,
                serviceId="meals",
                instanceIds=["meals"],
                view={"cardSize": "large"},
            ),
        ],
    }
    return {
        "version": 2,
        "activeScreenId": "home",
        "screens": [
            {
                "id": "home",
                "name": "Home",
                "layout": {
                    "version": 1,
                    "preset": "split_two",
                    "direction": None,
                    "regions": [
                        _region("region-1", "calendar", 70, view=dict(CALENDAR_VIEW)),
                        _region("region-2", "photos", 30, split=split),
                    ],
                },
                "activeRegionId": "region-1",
                "clockBar": None,
            },
            {
                "id": "photos",
                "name": "Photos",
                "layout": {
                    "version": 1,
                    "preset": "single",
                    "direction": None,
                    "regions": [_region("region-1", "photos", 100)],
                },
                "activeRegionId": "region-1",
                "clockBar": {"enabled": False},
            },
        ],
    }


def _save(client, screens, **more):
    return client.post("/api/config", json={"dashboardScreens": screens, **more})


def _stored(client) -> dict:
    return client.get("/api/config").json()["dashboardScreens"]


@pytest.fixture
def signed_out(test_client):
    """A signed-out client on an install that already has two pages."""
    assert _save(test_client, _screens()).status_code == 200
    test_client.cookies.clear()
    return test_client


# ── what a signed-out screen still saves ─────────────────────────────────────


def test_signed_out_page_switch_is_saved(signed_out):
    screens = _screens()
    screens["activeScreenId"] = "photos"

    response = _save(signed_out, screens)

    assert response.status_code == 200
    assert response.json()["dashboardScreens"] == screens
    assert _stored(signed_out) == screens


def test_signed_out_region_focus_is_saved(signed_out):
    screens = _screens()
    screens["screens"][0]["activeRegionId"] = "region-2-b"

    assert _save(signed_out, screens).status_code == 200
    assert _stored(signed_out) == screens


def test_signed_out_view_controls_are_saved(signed_out):
    """The on-screen calendar and service controls, also inside a split."""
    screens = _screens()
    regions = screens["screens"][0]["layout"]["regions"]
    regions[0]["view"] = {**CALENDAR_VIEW, "mode": "week", "days": 5, "weekNumbers": True}
    regions[1]["split"]["regions"][1]["view"] = {"linkAction": "handoff"}

    assert _save(signed_out, screens).status_code == 200
    assert _stored(signed_out) == screens


@pytest.mark.no_admin_login
def test_signed_out_display_migration_on_a_fresh_install(test_client):
    """The first screen to load writes the region views and the one-time flag."""
    screens = _stored(test_client)
    regions = screens["screens"][0]["layout"]["regions"]
    regions[0]["view"] = {**CALENDAR_VIEW, "weekNumbers": False, "maxVisibleEvents": 4}
    regions[1]["view"] = {"fit": "smart"}

    response = _save(test_client, screens, displaySettingsMigrated=True)

    assert response.status_code == 200
    assert response.json()["displaySettingsMigrated"] is True
    assert _stored(test_client) == screens


def test_signed_out_repeat_of_the_stored_state_is_accepted(signed_out):
    assert _save(signed_out, _screens()).status_code == 200
    assert _stored(signed_out) == _screens()


@pytest.mark.parametrize(
    "payload",
    [
        {"regionsLocked": False},
        {"typeTheme": "marquee"},
        {
            "themeMode": "dark",
            "selectedTheme": None,
            "darkModeStart": 18,
            "darkModeEnd": 6,
        },
    ],
)
def test_signed_out_screen_keys_are_accepted(signed_out, payload):
    assert signed_out.post("/api/config", json=payload).status_code == 200


# ── what needs admin ─────────────────────────────────────────────────────────


def _rename(s):
    s["screens"][0]["name"] = "Renamed"


def _remove_page(s):
    del s["screens"][1]


def _add_page(s):
    s["screens"].append({**copy.deepcopy(s["screens"][1]), "id": "extra"})


def _reorder_pages(s):
    s["screens"].reverse()


def _change_kind(s):
    s["screens"][1]["layout"]["regions"][0]["kind"] = "calendar"


def _resize(s):
    regions = s["screens"][0]["layout"]["regions"]
    regions[0]["size"], regions[1]["size"] = 40, 60


def _change_source(s):
    s["screens"][1]["layout"]["regions"][0]["instanceIds"] = ["album"]


def _unsplit(s):
    s["screens"][0]["layout"]["regions"][1]["split"] = None


def _change_direction(s):
    s["screens"][0]["layout"]["direction"] = "column"


def _change_clock_bar(s):
    s["screens"][1]["clockBar"] = None


STRUCTURE_CHANGES = [
    _rename,
    _remove_page,
    _add_page,
    _reorder_pages,
    _change_kind,
    _resize,
    _change_source,
    _unsplit,
    _change_direction,
    _change_clock_bar,
]


@pytest.mark.parametrize("change", STRUCTURE_CHANGES)
def test_structure_change_needs_admin(signed_out, change):
    screens = _screens()
    change(screens)

    response = _save(signed_out, screens)

    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "admin_required"
    assert _stored(signed_out) == _screens()


@pytest.mark.parametrize("change", STRUCTURE_CHANGES)
def test_page_switch_with_another_structure_saves_only_the_switch(signed_out, change):
    """A screen that has not polled the newest pages can still switch page."""
    screens = _screens()
    change(screens)
    home = next(page for page in screens["screens"] if page["id"] == "home")
    home["activeRegionId"] = "region-2-a"
    if change is not _remove_page:
        screens["activeScreenId"] = "photos"

    expected = _screens()
    expected["screens"][0]["activeRegionId"] = "region-2-a"
    expected["activeScreenId"] = screens["activeScreenId"]

    assert _save(signed_out, screens).status_code == 200
    assert _stored(signed_out) == expected


def test_resize_needs_admin_when_no_active_ids_are_stored(test_client):
    """The frontend fills in the first page and region; that is no change of state."""
    stored = _screens()
    del stored["activeScreenId"], stored["screens"][0]["activeRegionId"]
    assert _save(test_client, stored).status_code == 200
    test_client.cookies.clear()

    screens = _screens()
    _resize(screens)

    assert _save(test_client, screens).status_code == 401
    assert _stored(test_client) == stored


def test_a_refused_request_saves_none_of_its_keys(signed_out):
    before = signed_out.get("/api/config").json()["themeMode"]
    screens = _screens()
    _rename(screens)

    assert _save(signed_out, screens, themeMode="dark").status_code == 401
    assert signed_out.get("/api/config").json()["themeMode"] == before


def test_unknown_page_and_region_ids_are_not_stored(signed_out):
    screens = _screens()
    screens["activeScreenId"] = "nowhere"
    screens["screens"][0]["activeRegionId"] = "nowhere"

    _save(signed_out, screens)

    assert _stored(signed_out) == _screens()


def test_clearing_the_pages_needs_admin(signed_out):
    response = _save(signed_out, None)
    assert response.status_code == 401
    assert _stored(signed_out) == _screens()


def test_structure_change_before_a_password_exists_says_setup_required(signed_out):
    get_admin_store().reset()
    screens = _screens()
    _rename(screens)
    response = _save(signed_out, screens)
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "setup_required"


def test_read_key_saves_what_a_signed_out_screen_saves(signed_out):
    from app.security.api_keys import get_api_key_store

    _, secret = get_api_key_store().create("pages-viewer", "read")
    headers = {"Authorization": f"Bearer {secret}"}
    renamed = _screens()
    _rename(renamed)
    switched = {**_screens(), "activeScreenId": "photos"}

    refused = signed_out.post("/api/config", json={"dashboardScreens": renamed}, headers=headers)
    saved = signed_out.post("/api/config", json={"dashboardScreens": switched}, headers=headers)

    assert refused.status_code == 401
    assert saved.status_code == 200
    assert _stored(signed_out) == switched


@pytest.mark.parametrize("key,value", [("showUI", False), ("lastSideViewMode", "photos")])
def test_keys_no_screen_sends_need_admin(signed_out, key, value):
    response = signed_out.post("/api/config", json={key: value})
    assert response.status_code == 401


# ── what an admin saves ──────────────────────────────────────────────────────


@pytest.mark.parametrize("change", STRUCTURE_CHANGES)
def test_admin_structure_change_is_saved(test_client, change):
    assert _save(test_client, _screens()).status_code == 200
    screens = _screens()
    change(screens)

    assert _save(test_client, screens).status_code == 200
    assert _stored(test_client) == screens


def test_admin_clearing_the_pages_brings_back_the_built_in_page(test_client):
    built_in = _stored(test_client)
    assert _save(test_client, _screens()).status_code == 200

    response = _save(test_client, None)

    assert response.status_code == 200
    assert response.json()["dashboardScreens"] == built_in


def test_admin_invalid_pages_are_refused_and_the_old_ones_stay(test_client):
    assert _save(test_client, _screens()).status_code == 200
    screens = _screens()
    screens["screens"][0]["layout"]["regions"][0]["kind"] = "unknown"

    assert _save(test_client, screens).status_code == 422
    assert _stored(test_client) == _screens()


def test_stored_spelling_is_checked_like_the_other(test_client):
    """``dashboard_screens`` names the same setting, so the same rules apply."""
    assert _save(test_client, _screens()).status_code == 200

    bad = test_client.post("/api/config", json={"dashboard_screens": {"screens": "x"}})
    assert bad.status_code == 422

    screens = _screens()
    _rename(screens)
    good = test_client.post("/api/config", json={"dashboard_screens": screens})
    assert good.status_code == 200
    assert _stored(test_client) == screens
