"""Public holiday endpoints (calvin-xlyk).

Read-only and public, like ``GET /api/calendar/*``: the wall screens read them
and they hold nothing personal.
"""

import asyncio
import re
from datetime import date

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.services import holidays_service
from app.services.config_service import config_service

router = APIRouter()

MAX_RANGE_DAYS = 400


class HolidayRegion(BaseModel):
    code: str
    name: str


class HolidayCountry(BaseModel):
    code: str
    name: str
    regions: list[HolidayRegion]


class Holiday(BaseModel):
    date: str
    name: str


def _parse_date(value: str | None) -> date:
    # fromisoformat also takes "20260101"; only YYYY-MM-DD is accepted here.
    if value and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        try:
            return date.fromisoformat(value)
        except ValueError:
            pass
    raise HTTPException(status_code=400, detail="start and end must be dates as YYYY-MM-DD")


@router.get("/holidays/countries", response_model=list[HolidayCountry])
async def get_holiday_countries():
    """The countries and regions the household can choose from."""
    # The first build imports every country module: keep it off the event loop.
    return await asyncio.to_thread(holidays_service.list_countries)


@router.get("/holidays", response_model=list[Holiday])
async def get_holidays(
    start: str | None = Query(None, description="First date, YYYY-MM-DD"),
    end: str | None = Query(None, description="Last date, YYYY-MM-DD (included)"),
):
    """The household's public holidays between two dates (empty when off)."""
    first, last = _parse_date(start), _parse_date(end)
    if last < first or (last - first).days >= MAX_RANGE_DAYS:
        raise HTTPException(
            status_code=400,
            detail=f"end must be on or after start, within {MAX_RANGE_DAYS} days",
        )
    country = await config_service.get_value("holidays_country")
    region = await config_service.get_value("holidays_region")
    return await asyncio.to_thread(holidays_service.holidays_between, country, region, first, last)
