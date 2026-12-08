"""Public holidays from the offline ``holidays`` package (calvin-xlyk).

Everything is computed locally: no network call and no data file to update.
A holiday is a calendar date, not an instant, so nothing here converts time
zones.
"""

import re
from datetime import date, timedelta
from functools import lru_cache

import holidays
from holidays.constants import PUBLIC
from holidays.registry import COUNTRIES

ENGLISH = "en_US"
DE_FACTO = "de_facto"

# Names the class name cannot spell (accents, hyphens, apostrophes).
_NAME_OVERRIDES = {
    "AX": "Åland Islands",
    "CD": "DR Congo",
    "CI": "Côte d'Ivoire",
    "CW": "Curaçao",
    "GW": "Guinea-Bissau",
    "RE": "Réunion",
    "BL": "Saint Barthélemy",
    "ST": "São Tomé and Príncipe",
    "TL": "Timor-Leste",
}

_CLASS_NAMES = {entry[1]: entry[0] for entry in COUNTRIES.values()}


def _country_name(code: str) -> str:
    if code in _NAME_OVERRIDES:
        return _NAME_OVERRIDES[code]
    class_name = _CLASS_NAMES.get(code)
    if not class_name:
        return code
    # "BosniaAndHerzegovina" -> "Bosnia and Herzegovina".
    spaced = re.sub(r"(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", " ", class_name)
    return re.sub(r"(?<= )(And|Of|The)(?= )", lambda m: m.group(1).lower(), spaced)


@lru_cache(maxsize=1)
def _supported() -> dict[str, list[str]]:
    return holidays.list_supported_countries(include_aliases=False)


def is_country(code: object) -> bool:
    return isinstance(code, str) and code in _supported()


def is_region(country: object, region: object) -> bool:
    return isinstance(country, str) and region in _supported().get(country, ())


def _regions(code: str) -> list[dict[str, str]]:
    subdivisions = _supported()[code]
    if not subdivisions:
        return []
    names: dict[str, str] = {}
    for alias, region in type(holidays.country_holidays(code)).subdivisions_aliases.items():
        # Skip the short abbreviations some countries list before the name.
        if region not in names and not (len(alias) <= 3 and alias.isupper()):
            names[region] = alias
    regions = [{"code": region, "name": names.get(region, region)} for region in subdivisions]
    return sorted(regions, key=lambda r: r["name"].casefold())


@lru_cache(maxsize=1)
def list_countries() -> list[dict]:
    """Every country with its regions, sorted by English name. Built once."""
    countries = [
        {"code": code, "name": _country_name(code), "regions": _regions(code)}
        for code in _supported()
    ]
    return sorted(countries, key=lambda c: c["name"].casefold())


def holidays_between(
    country: str | None, region: str | None, start: date, end: date
) -> list[dict[str, str]]:
    """Holidays from ``start`` to ``end`` inclusive, one entry per name.

    A country the package does not know gives nothing, and an unknown region
    the whole country: a stored value must never break the calendar.
    """
    if country is None or not is_country(country):
        return []
    subdivision = region if is_region(country, region) else None
    years = range(start.year, end.year + 1)
    calendar = holidays.country_holidays(country, subdiv=subdivision, years=years)
    options: dict = {}
    if ENGLISH in calendar.supported_languages:
        options["language"] = ENGLISH
    # Days off by custom (Sweden's Christmas Eve) belong on a family wall too.
    if DE_FACTO in calendar.supported_categories:
        options["categories"] = (PUBLIC, DE_FACTO)
    if options:
        calendar = holidays.country_holidays(country, subdiv=subdivision, years=years, **options)
    found: list[dict[str, str]] = []
    for offset in range((end - start).days + 1):
        day = start + timedelta(days=offset)
        found.extend({"date": day.isoformat(), "name": name} for name in calendar.get_list(day))
    return found
