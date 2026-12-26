"""The checked shape of ``dashboardScreens``: the household's pages and regions.

It mirrors what ``normalizeDashboardScreens`` in ``frontend/src/utils/layout.js``
saves. A field may be missing (the frontend fills in its default), but a field
that is present must have a known name, type and range.

:class:`DashboardScreensChange` is the small form: only what one screen changed.
"""

from __future__ import annotations

import json
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictFloat,
    StrictInt,
    ValidationError,
    model_validator,
)

# The page count and name length are checked where pages are saved
# (app.services.dashboard_screens), because a household that is already over one
# must still be able to use and repair its pages. MAX_PAGES is in layout.js too.
MAX_PAGES = 50
MAX_NAME_LENGTH = 200
# MAX_TOP_REGIONS in layout.js; it holds for a split's regions too.
MAX_REGIONS = 8
MAX_SCREENS_BYTES = 256 * 1024

_Id = Annotated[str, Field(max_length=200)]
_Size = Annotated[StrictInt | StrictFloat, Field(ge=0, le=100, allow_inf_nan=False)]
_Direction = Literal["row", "column"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RegionView(_Strict):
    """A region's view settings: calendar, service and photos keys together."""

    mode: Literal["month", "week", "day"] | None = None
    rolling: StrictBool | None = None
    weeks: StrictInt | None = Field(None, ge=1, le=12)
    days: StrictInt | None = Field(None, ge=1, le=14)
    extraWeeks: StrictInt | None = Field(None, ge=0, le=8)
    weekNumbers: StrictBool | None = None
    maxVisibleEvents: StrictInt | None = Field(None, ge=1, le=20)
    linkAction: Literal["handoff", "embed", "off"] | None = None
    cardSize: Literal["xsmall", "small", "medium", "large", "xlarge"] | None = None
    # "crop" is the retired name of "fill"; an older page may still hold it.
    fit: Literal["smart", "fit", "fill", "center", "crop"] | None = None


class _Region(_Strict):
    id: _Id | None = None
    kind: Literal["calendar", "photos", "service"]
    serviceId: Annotated[str, Field(max_length=255)] | None = None
    instanceIds: (
        Annotated[list[Annotated[str, Field(max_length=255)]], Field(max_length=200)] | None
    ) = None
    size: _Size | None = None
    view: RegionView | None = None


# One class per level: a split nests at most MAX_SPLIT_DEPTH (3) levels.
class _LeafRegion(_Region):
    split: None = None


class _InnerSplit(_Strict):
    direction: _Direction | None = None
    regions: list[_LeafRegion] = Field(max_length=MAX_REGIONS)


class _InnerRegion(_Region):
    split: _InnerSplit | None = None


class _Split(_Strict):
    direction: _Direction | None = None
    regions: list[_InnerRegion] = Field(max_length=MAX_REGIONS)


class _TopRegion(_Region):
    split: _Split | None = None


class _Layout(_Strict):
    version: StrictInt | None = None
    preset: Annotated[str, Field(max_length=64)] | None = None
    direction: _Direction | None = None
    regions: list[_TopRegion] = Field(max_length=MAX_REGIONS)


class _PageClockBar(_Strict):
    enabled: StrictBool | None = None
    mode: Literal["horizontal", "vertical"] | None = None
    position: (
        Annotated[
            str, Field(pattern=r"^(top|bottom|left|right|between(:[0-9]{1,2})?)$", max_length=16)
        ]
        | None
    ) = None


class _Page(_Strict):
    id: _Id
    name: str | None = None
    demo: StrictBool | None = None  # Marks a page of the demo seed (app.demo.seed)
    layout: _Layout
    activeRegionId: _Id | None = None
    clockBar: _PageClockBar | None = None


class DashboardScreens(_Strict):
    version: StrictInt | None = None
    activeScreenId: _Id | None = None
    screens: list[_Page]


class RegionViewChange(_Strict):
    """New view settings for one region; null goes back to the default."""

    screenId: _Id
    regionId: _Id
    view: RegionView


class RegionSizesChange(_Strict):
    """New sizes, by region id, for every region of a row or split."""

    screenId: _Id
    sizes: dict[_Id, _Size] = Field(min_length=1, max_length=100)


class DashboardScreensChange(_Strict):
    """What the dashboard changed, applied to the pages as they are stored."""

    activeScreenId: _Id | None = None
    regionView: RegionViewChange | None = None
    regionSizes: RegionSizesChange | None = None  # Needs admin

    @model_validator(mode="after")
    def _check_not_empty(self) -> DashboardScreensChange:
        if self.activeScreenId is None and not self.regionView and not self.regionSizes:
            raise ValueError("send activeScreenId, regionView or regionSizes")
        return self


def check_dashboard_screens(value: dict[str, Any]) -> dict[str, Any]:
    """Return ``value`` unchanged, or raise ``ValueError`` naming the bad field."""
    if len(json.dumps(value)) > MAX_SCREENS_BYTES:
        raise ValueError(f"dashboardScreens is larger than {MAX_SCREENS_BYTES // 1024} KiB")
    try:
        DashboardScreens.model_validate(value)
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(part) for part in first["loc"])[:200]
        raise ValueError(f"dashboardScreens.{where}: {first['msg']}") from None
    return value
