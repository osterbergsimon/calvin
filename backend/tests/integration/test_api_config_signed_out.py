"""What ``POST /api/config`` saves with and without an admin session (calvin-nf9f)."""

import asyncio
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


def test_view_change_with_another_name_saves_only_the_view(signed_out):
    screens = _week_on_home()
    _rename(screens)
    assert _save(signed_out, screens).status_code == 200
    assert _stored(signed_out) == _week_on_home()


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


# ── a failed read never leads to a write ─────────────────────────────────────


def _fail_page_reads(monkeypatch, error: Exception, times: int | None = None) -> None:
    """Make the next reads of the stored pages fail (all of them by default)."""
    from ormar import QuerySet

    real = QuerySet.get_or_none
    left = [times]

    async def get_or_none(self, *args, **kwargs):
        if kwargs.get("key") == "dashboard_screens" and left[0] != 0:
            if left[0] is not None:
                left[0] -= 1
            raise error
        return await real(self, *args, **kwargs)

    monkeypatch.setattr(QuerySet, "get_or_none", get_or_none)


def _week_on_home() -> dict:
    screens = _screens()
    screens["screens"][0]["layout"]["regions"][0]["view"]["mode"] = "week"
    return screens


WEEK_CHANGE = {"regionView": {"screenId": "home", "regionId": "region-1", "view": {"mode": "week"}}}


@pytest.mark.parametrize(
    "body", [{"dashboardScreens": _week_on_home()}, {"dashboardScreensChange": WEEK_CHANGE}]
)
def test_a_failed_read_saves_nothing(signed_out, monkeypatch, body):
    with monkeypatch.context() as patch:
        _fail_page_reads(patch, RuntimeError("disk I/O error"))
        with pytest.raises(RuntimeError, match="disk I/O error"):
            signed_out.post("/api/config", json=body)

    assert _stored(signed_out) == _screens()


def test_a_locked_read_is_tried_again(signed_out, monkeypatch):
    _fail_page_reads(monkeypatch, RuntimeError("database is locked"), times=1)

    assert _save(signed_out, _week_on_home()).status_code == 200
    assert _stored(signed_out) == _week_on_home()


# ── the dashboard sends only what it changed ─────────────────────────────────


def _change(client, **change):
    return client.post("/api/config", json={"dashboardScreensChange": change})


def _view_change(view, region="region-1", screen="home") -> dict:
    return {"screenId": screen, "regionId": region, "view": view}


def test_page_change_is_saved_signed_out(signed_out):
    response = _change(signed_out, activeScreenId="photos")

    assert response.status_code == 200
    expected = {**_screens(), "activeScreenId": "photos"}
    assert response.json()["dashboardScreens"] == expected
    assert _stored(signed_out) == expected
    assert "dashboardScreensChange" not in response.json()


def test_page_change_to_the_stored_page_is_accepted(signed_out):
    """Another browser already switched there: nothing to save, no sign-in."""
    assert _change(signed_out, activeScreenId="home").status_code == 200
    assert _stored(signed_out) == _screens()


@pytest.mark.parametrize("region,view", [("region-1", {"mode": "week"}), ("region-2-a", {})])
def test_view_change_keeps_every_other_setting(signed_out, region, view):
    """Only the sent keys change, so a newer setting of an admin stays."""
    assert _change(signed_out, regionView=_view_change(view, region)).status_code == 200
    expected = _screens()
    if region == "region-1":
        expected["screens"][0]["layout"]["regions"][0]["view"]["mode"] = "week"
    assert _stored(signed_out) == expected


def test_view_change_null_goes_back_to_the_default(signed_out):
    change = _view_change({"cardSize": None, "linkAction": "off"}, "region-2-b")
    assert _change(signed_out, regionView=change).status_code == 200
    split = _stored(signed_out)["screens"][0]["layout"]["regions"][1]["split"]
    assert split["regions"][1]["view"] == {"linkAction": "off"}


@pytest.mark.parametrize(
    "change",
    [
        {"activeScreenId": "gone"},
        {"regionView": _view_change({"mode": "week"}, screen="gone")},
        {"regionView": _view_change({"mode": "week"}, region="gone")},
        # The region shows photos now, so a calendar setting has no place in it.
        {"regionView": _view_change({"mode": "week"}, region="region-2-a")},
        # One half that fits does not save when the other does not.
        {"activeScreenId": "photos", "regionView": _view_change({"mode": "week"}, "gone")},
    ],
)
def test_a_change_of_something_that_is_gone_is_refused(signed_out, change):
    assert _change(signed_out, **change).status_code == 409
    assert _stored(signed_out) == _screens()


@pytest.mark.parametrize(
    "change",
    [
        {},
        {"activeScreenId": "photos", "note": "x"},
        {"activeScreenId": 3},
        {"activeScreenId": "i" * 201},
        {"regionView": {"screenId": "home", "view": {"mode": "week"}}},
        {"regionView": _view_change({"mode": "year"})},
        {"regionView": _view_change({"days": 1000})},
        {"regionView": _view_change({"kind": "photos"})},
        {"regionSizes": {"screenId": "home", "sizes": {"region-1": 101, "region-2": 0}}},
        {"regionSizes": {"screenId": "home", "sizes": {}}},
    ],
)
def test_a_change_of_another_shape_is_refused(test_client, change):
    assert _save(test_client, _screens()).status_code == 200
    assert _change(test_client, **change).status_code == 422
    assert _stored(test_client) == _screens()


def test_a_change_next_to_a_full_copy_is_refused(test_client):
    assert _save(test_client, _screens()).status_code == 200
    body = {
        "dashboardScreens": _screens(),
        "dashboardScreensChange": {"activeScreenId": "photos"},
    }
    assert test_client.post("/api/config", json=body).status_code == 422
    assert _stored(test_client) == _screens()


# ── dragging a region border ─────────────────────────────────────────────────

DRAG = {"screenId": "home", "sizes": {"region-1": 40, "region-2": 60}}


def test_drag_needs_admin(signed_out):
    response = _change(signed_out, regionSizes=DRAG)
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "admin_required"
    assert _stored(signed_out) == _screens()


def test_drag_after_another_browser_switched_page_needs_admin(signed_out):
    assert _change(signed_out, activeScreenId="photos").status_code == 200
    assert _change(signed_out, regionSizes=DRAG).status_code == 401
    assert _stored(signed_out) == {**_screens(), "activeScreenId": "photos"}


def test_view_change_after_the_region_shows_another_service_is_saved(signed_out):
    """The kind of content decides whether a setting fits, not the service."""
    stored = _screens()
    service = stored["screens"][0]["layout"]["regions"][1]["split"]["regions"][1]
    service["serviceId"], service["instanceIds"] = "weather", ["weather"]
    _store_directly(stored)

    change = _view_change({"cardSize": "small"}, "region-2-b")
    assert _change(signed_out, regionView=change).status_code == 200
    service["view"] = {"cardSize": "small"}
    assert _stored(signed_out) == stored


def test_drag_next_to_a_page_change_saves_neither_signed_out(signed_out):
    assert _change(signed_out, activeScreenId="photos", regionSizes=DRAG).status_code == 401
    assert _stored(signed_out) == _screens()


def test_signed_in_drag_changes_only_the_sizes(test_client):
    """Also when this copy was older: pages, names and views stay as stored."""
    stored = _screens()
    _rename(stored)
    stored["activeScreenId"] = "photos"
    assert _save(test_client, stored).status_code == 200

    assert _change(test_client, regionSizes=DRAG).status_code == 200

    regions = stored["screens"][0]["layout"]["regions"]
    regions[0]["size"], regions[1]["size"] = 40, 60
    assert _stored(test_client) == stored


def test_signed_in_drag_inside_a_split(test_client):
    assert _save(test_client, _screens()).status_code == 200
    drag = {"screenId": "home", "sizes": {"region-2-a": 25, "region-2-b": 75}}

    assert _change(test_client, regionSizes=drag).status_code == 200

    expected = _screens()
    subs = expected["screens"][0]["layout"]["regions"][1]["split"]["regions"]
    subs[0]["size"], subs[1]["size"] = 25, 75
    assert _stored(test_client) == expected


def _swap_regions(s):
    s["screens"][0]["layout"]["regions"].reverse()


def _change_kind_on_home(s):
    s["screens"][0]["layout"]["regions"][0]["kind"] = "photos"


@pytest.mark.parametrize("change", [_swap_regions, _change_kind_on_home, _change_direction])
def test_signed_in_drag_fits_a_row_with_the_same_regions(test_client, change):
    """Another order, content or direction keeps the ids, so the sizes still fit."""
    stored = _screens()
    change(stored)
    _store_directly(stored)

    assert _change(test_client, regionSizes=DRAG).status_code == 200

    for region in stored["screens"][0]["layout"]["regions"]:
        region["size"] = DRAG["sizes"][region["id"]]
    assert _stored(test_client) == stored


@pytest.mark.parametrize(
    "drag",
    [
        {"screenId": "gone", "sizes": DRAG["sizes"]},
        {"screenId": "home", "sizes": {"region-1": 40, "gone": 60}},
        {"screenId": "home", "sizes": {"region-1": 40}},
        {"screenId": "home", "sizes": {**DRAG["sizes"], "region-3": 10}},
    ],
)
def test_signed_in_drag_on_other_regions_is_refused(test_client, drag):
    assert _save(test_client, _screens()).status_code == 200
    assert _change(test_client, regionSizes=drag).status_code == 409
    assert _stored(test_client) == _screens()


# ── households already over a limit ──────────────────────────────────────────


def _store_directly(value) -> None:
    """Store a value as an older release could have, past today's checks."""
    from app.services.dashboard_screens import config_service

    asyncio.run(config_service.set_value("dashboard_screens", value))


def _many(count: int) -> dict:
    page = _screens()["screens"][1]
    pages = [{**copy.deepcopy(page), "id": f"page-{i}"} for i in range(count)]
    return {"version": 2, "activeScreenId": "page-0", "screens": pages}


def test_signed_out_switch_works_over_the_page_limit(signed_out):
    stored = _many(52)
    stored["screens"][3]["name"] = "n" * 201
    _store_directly(stored)
    switched = {**stored, "activeScreenId": "page-1"}

    assert _save(signed_out, switched).status_code == 200
    assert _stored(signed_out) == switched


def test_admin_can_repair_pages_over_a_limit_step_by_step(test_client):
    stored = _many(52)
    stored["screens"][3]["name"] = "n" * 201
    _store_directly(stored)

    stored["screens"].pop()
    assert _save(test_client, stored).status_code == 200
    stored["screens"][0]["name"] = "Renamed"
    assert _save(test_client, stored).status_code == 200
    assert _stored(test_client) == stored


def test_admin_cannot_go_further_over_a_limit(test_client):
    assert _save(test_client, _many(50)).status_code == 200
    assert _save(test_client, _many(51)).status_code == 422
    _store_directly(_many(52))
    assert _save(test_client, _many(53)).status_code == 422

    named = _many(2)
    named["screens"][0]["name"] = "n" * 200
    assert _save(test_client, named).status_code == 200
    named["screens"][0]["name"] = "n" * 201
    response = _save(test_client, named)
    assert response.status_code == 422
    assert "200" in response.json()["detail"]


def test_admin_can_shorten_a_long_name_in_steps(test_client):
    stored = _many(2)
    stored["screens"][0]["name"] = "n" * 300
    _store_directly(stored)

    stored["screens"][0]["name"] = "m" * 250
    assert _save(test_client, stored).status_code == 200
    longer = copy.deepcopy(stored)
    longer["screens"][0]["name"] = "m" * 251
    assert _save(test_client, longer).status_code == 422
    assert _stored(test_client) == stored


# ── one refusal refuses the whole request ────────────────────────────────────


def test_a_refused_holiday_region_leaves_the_pages(test_client):
    assert _save(test_client, _screens()).status_code == 200
    screens = _screens()
    _rename(screens)

    assert _save(test_client, screens, holidaysRegion="ZZ").status_code == 422
    assert _stored(test_client) == _screens()


# ── older or hand-made pages ─────────────────────────────────────────────────


def _twins() -> dict:
    stored = _screens()
    regions = stored["screens"][0]["layout"]["regions"]
    regions[1] = _region("region-1", "calendar", 30, view=dict(CALENDAR_VIEW))
    return stored


@pytest.mark.parametrize("whole", [True, False])
def test_the_first_of_two_regions_with_one_id_changes(signed_out, whole):
    """The dashboard changes the first one too (setRegionView in layout.js)."""
    _store_directly(_twins())
    expected = _twins()
    expected["screens"][0]["layout"]["regions"][0]["view"]["mode"] = "week"

    if whole:
        response = _save(signed_out, expected)
    else:
        response = _change(signed_out, regionView=_view_change({"mode": "week"}))

    assert response.status_code == 200
    assert _stored(signed_out) == expected


def _null_page(s):
    s["screens"].insert(0, None)


def _null_region(s):
    s["screens"][0]["layout"]["regions"].insert(0, None)


def _null_sub_region(s):
    s["screens"][0]["layout"]["regions"][1]["split"]["regions"].append(None)


def _no_page_id(s):
    del s["screens"][0]["id"]


def _no_region_ids(s):
    regions = s["screens"][0]["layout"]["regions"]
    del regions[0]["id"]
    for sub in regions[1]["split"]["regions"]:
        del sub["id"]


def _no_layout(s):
    s["screens"][0]["layout"] = None


def _no_pages(s):
    s["screens"] = []


def _broken_split(s):
    s["screens"][0]["layout"]["regions"][1]["split"] = "x"


def _no_kind(s):
    del s["screens"][0]["layout"]["regions"][0]["kind"]


def _unknown_kind(s):
    s["screens"][0]["layout"]["regions"][0]["kind"] = "cal"


def _list_kind(s):
    s["screens"][0]["layout"]["regions"][0]["kind"] = ["x"]


@pytest.mark.parametrize("whole", [True, False])
@pytest.mark.parametrize(
    "damage",
    [
        _null_page,
        _null_region,
        _null_sub_region,
        _no_page_id,
        _no_region_ids,
        _no_layout,
        _no_pages,
        _broken_split,
        _no_kind,
        _unknown_kind,
        _list_kind,
    ],
)
def test_view_change_on_malformed_stored_pages(signed_out, damage, whole):
    """The screen gets usable pages, and its view change on them is saved."""
    damaged = _screens()
    damage(damaged)
    _store_directly(damaged)

    shown = _stored(signed_out)
    page = shown["screens"][0]
    region = page["layout"]["regions"][0]
    assert page["id"] and region["id"] and region["kind"] == "calendar"
    region["view"] = {**region.get("view", {}), "mode": "week"}

    if whole:
        response = _save(signed_out, shown)
    else:
        change = _view_change({"mode": "week"}, region["id"], page["id"])
        response = _change(signed_out, regionView=change)

    assert response.status_code == 200
    assert _stored(signed_out) == shown


def test_filled_in_region_ids_are_the_ones_the_dashboard_uses(signed_out):
    damaged = _screens()
    _no_region_ids(damaged)
    _store_directly(damaged)
    assert _stored(signed_out) == _screens()


def test_filled_in_region_kinds_are_the_ones_the_dashboard_uses(signed_out):
    """The same kinds as "fills in a missing or unknown kind" in layout.spec.js."""
    damaged = _screens()
    layout = damaged["screens"][0]["layout"]
    layout["regions"] = [{"id": f"r{n}", "size": 25} for n in range(4)]
    layout["regions"][3]["split"] = {"regions": [{"id": "a"}, {"id": "b", "kind": "service"}]}
    _store_directly(damaged)

    regions = _stored(signed_out)["screens"][0]["layout"]["regions"]
    assert [region["kind"] for region in regions] == ["calendar", "photos", "service", "service"]
    assert [sub["kind"] for sub in regions[3]["split"]["regions"]] == ["photos", "service"]


# ── the demo seed's pages ────────────────────────────────────────────────────


def test_demo_pages_read_back_can_be_saved(test_client):
    """What the docs tour does: read the pages, change them, send them back."""
    from app.demo.seed import _demo_screens

    pages = _demo_screens()
    seeded = {"version": 2, "activeScreenId": pages[0]["id"], "screens": pages}
    _store_directly(seeded)
    screens = _stored(test_client)
    assert screens == seeded

    for page in screens["screens"]:
        page["layout"]["direction"] = "column"
    assert _save(test_client, screens).status_code == 200

    test_client.cookies.clear()
    screens["screens"][0]["layout"]["regions"][0]["view"] = {"mode": "month", "rolling": False}
    assert _save(test_client, screens).status_code == 200
    assert _stored(test_client) == screens
