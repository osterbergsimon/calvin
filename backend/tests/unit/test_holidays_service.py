"""Holiday data from the offline ``holidays`` package (calvin-xlyk)."""

from datetime import date

import pytest

from app.services import holidays_service


@pytest.mark.unit
def test_countries_are_sorted_by_english_name_with_regions():
    countries = holidays_service.list_countries()
    names = [c["name"] for c in countries]
    assert names == sorted(names, key=str.casefold)
    by_code = {c["code"]: c for c in countries}
    assert by_code["SE"] == {"code": "SE", "name": "Sweden", "regions": []}
    assert by_code["US"]["name"] == "United States"
    assert by_code["BA"]["name"] == "Bosnia and Herzegovina"
    assert {"code": "BY", "name": "Bayern"} in by_code["DE"]["regions"]
    region_names = [r["name"] for r in by_code["DE"]["regions"]]
    assert region_names == sorted(region_names, key=str.casefold)


@pytest.mark.unit
def test_fixed_holiday_in_english_and_inclusive_ends():
    days = holidays_service.holidays_between("SE", None, date(2026, 12, 25), date(2026, 12, 26))
    assert days == [
        {"date": "2026-12-25", "name": "Christmas Day"},
        {"date": "2026-12-26", "name": "Second Day of Christmas"},
    ]


@pytest.mark.unit
def test_region_only_holiday():
    epiphany = (date(2026, 1, 6), date(2026, 1, 6))
    assert holidays_service.holidays_between("DE", None, *epiphany) == []
    assert holidays_service.holidays_between("DE", "BY", *epiphany) == [
        {"date": "2026-01-06", "name": "Epiphany"}
    ]


@pytest.mark.unit
def test_two_holidays_on_one_date_come_back_as_two_entries():
    # 2028-10-03 in South Korea: National Foundation Day falls on Chuseok.
    days = holidays_service.holidays_between("KR", None, date(2028, 10, 3), date(2028, 10, 3))
    assert len(days) == 2
    assert {d["date"] for d in days} == {"2028-10-03"}


@pytest.mark.unit
def test_range_spanning_a_year_change():
    days = holidays_service.holidays_between("SE", None, date(2026, 12, 26), date(2027, 1, 1))
    assert [d["date"] for d in days] == ["2026-12-26", "2026-12-31", "2027-01-01"]


@pytest.mark.unit
def test_off_and_unknown_choices_give_nothing():
    span = (date(2026, 12, 1), date(2026, 12, 31))
    assert holidays_service.holidays_between(None, None, *span) == []
    # A stored value the package no longer knows must not break the calendar.
    assert holidays_service.holidays_between("XX", None, *span) == []
    assert holidays_service.holidays_between("SE", "ZZ", *span) != []


@pytest.mark.unit
def test_de_facto_days_off_are_marked_where_a_country_has_them():
    # Swedish Christmas Eve is not a statutory holiday, but the household is off.
    days = holidays_service.holidays_between("SE", None, date(2026, 12, 24), date(2026, 12, 24))
    assert days == [{"date": "2026-12-24", "name": "Christmas Eve"}]
