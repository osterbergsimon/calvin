"""The checked shape and limits of ``dashboardScreens`` and its neighbours (calvin-nf9f)."""

import pytest
from pydantic import ValidationError

from app.schemas.config_update import ConfigUpdate

pytestmark = pytest.mark.unit


def _region(region_id="region-1", **extra) -> dict:
    return {"id": region_id, "kind": "calendar", "size": 50, **extra}


def _page(page_id="home", regions=None, **extra) -> dict:
    return {
        "id": page_id,
        "name": "Home",
        "layout": {"version": 1, "preset": "split_two", "regions": regions or [_region()]},
        "activeRegionId": "region-1",
        **extra,
    }


def _screens(*pages, **extra) -> dict:
    return {"version": 2, "activeScreenId": "home", "screens": list(pages or [_page()]), **extra}


def _nested(levels: int) -> dict:
    region = _region(f"level-{levels}")
    for level in range(levels - 1, 0, -1):
        region = _region(f"level-{level}", split={"direction": None, "regions": [region, region]})
    return region


def _accepts(value) -> bool:
    try:
        ConfigUpdate(dashboardScreens=value)
    except ValidationError:
        return False
    return True


def test_a_valid_value_is_kept_exactly_as_sent():
    value = _screens(
        _page(
            regions=[
                _region(serviceId=None, instanceIds=["family"], view={"mode": "week"}),
                _region("region-2", kind="service", view={"cardSize": "xlarge"}),
            ],
            clockBar={"enabled": True, "mode": "vertical", "position": "between:1"},
        )
    )
    assert ConfigUpdate(dashboardScreens=value).model_dump(exclude_unset=True) == {
        "dashboardScreens": value
    }


@pytest.mark.parametrize(
    "value",
    [
        {},
        {"screens": "home"},
        _screens(note="x"),
        _screens(_page(note="x")),
        _screens(_page(regions=[_region(note="x")])),
        _screens(_page(regions=[_region(kind="video")])),
        _screens(_page(regions=[_region(size=101)])),
        _screens(_page(regions=[_region(size=-1)])),
        _screens(_page(regions=[_region(size=float("nan"))])),
        _screens(_page(regions=[_region(view={"mode": "year"})])),
        _screens(_page(regions=[_region(view={"days": 1000})])),
        _screens(_page(regions=[_region(view={"linkAction": "open"})])),
        _screens(_page(clockBar={"position": "middle"})),
    ],
)
def test_a_value_of_another_shape_is_refused(value):
    assert not _accepts(value)


def test_page_count_limit():
    assert _accepts(_screens(*[_page(f"p{i}") for i in range(50)]))
    assert not _accepts(_screens(*[_page(f"p{i}") for i in range(51)]))


def test_regions_per_container_limit():
    assert _accepts(_screens(_page(regions=[_region(f"r{i}") for i in range(8)])))
    assert not _accepts(_screens(_page(regions=[_region(f"r{i}") for i in range(9)])))


def test_split_depth_limit():
    assert _accepts(_screens(_page(regions=[_nested(3)])))
    assert not _accepts(_screens(_page(regions=[_nested(4)])))


def test_text_length_limits():
    assert _accepts(_screens(_page(name="n" * 200)))
    assert not _accepts(_screens(_page(name="n" * 201)))
    assert not _accepts(_screens(_page("i" * 201)))
    assert not _accepts(_screens(_page(regions=[_region(instanceIds=["s" * 256])])))


def test_total_size_limit():
    """Each part is inside its own limit; the whole is over 256 KiB."""
    ids = [f"{i:03d}" + "s" * 200 for i in range(200)]
    page = _page(regions=[_region(instanceIds=ids)])
    assert _accepts(_screens(page))
    assert not _accepts(_screens(*[page] * 10))


def test_selected_theme_length_limit():
    assert ConfigUpdate(selectedTheme="t" * 255).selectedTheme == "t" * 255
    assert ConfigUpdate(selectedTheme=None).selectedTheme is None
    for key in ("selectedTheme", "selected_theme"):
        with pytest.raises(ValidationError):
            ConfigUpdate(**{key: "t" * 256})


@pytest.mark.parametrize("key", ["regionsLocked", "displaySettingsMigrated"])
def test_dashboard_flags_are_booleans(key):
    assert ConfigUpdate(**{key: True}).model_dump(exclude_unset=True) == {key: True}
    with pytest.raises(ValidationError):
        ConfigUpdate(**{key: {"a": 1}})
