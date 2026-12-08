"""The theme editor mirrors the contract in the browser (themeContrast.js).

Both sides are checked against one file of cases, so neither can drift alone.
"""

import json
from pathlib import Path

import pytest

from app.services.theme_contract import PAIR_KEYS, check_theme

CASES = json.loads(
    (Path(__file__).parent.parent / "fixtures" / "theme_contract_cases.json").read_text()
)


@pytest.mark.parametrize("case", CASES["cases"], ids=lambda case: case["name"])
def test_contract_matches_the_shared_cases(case):
    palette = {**CASES["base"], **case["change"]}
    check = check_theme({"variables": palette, "dark_mode": palette})

    failed = {e.split(" is below")[0] for e in check.errors if e.endswith("light mode")}
    assert sorted(failed) == case["errors"]
    assert {key: check.variables[key] for key in PAIR_KEYS} == case["pairs"]
