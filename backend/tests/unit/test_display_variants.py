"""Display variants: an instance setting picks one of a plugin's display schemas.

Contract: docs/plugins/PLUGIN_INTERFACE.md, "Display variants" (calvin-ze3p).
Every rule is checked at load, the same way a bad ``kind`` is.
"""

import pytest
from pydantic import ValidationError

from app.plugins.definitions import PluginMetadata
from app.plugins.sdk.schema import select_field

CARDS = {"kind": "card-grid", "data_path": "$.days"}
SPOT = {"kind": "spotlight", "hero": {"path": "$.hero", "title_path": "$.name"}}


def _variants(**overrides):
    schema = {
        "variant_key": "layout",
        "default_variant": "cards",
        "variants": {"cards": CARDS, "spotlight": SPOT},
    }
    schema.update(overrides)
    return schema


def _metadata(display_schema, config_schema=None):
    if config_schema is None:
        config_schema = {
            "layout": select_field("Layout", [("cards", "Cards"), ("spotlight", "Spotlight")])
        }
    return PluginMetadata(
        type_id="variant-test",
        name="Variant test",
        instance_config_schema=config_schema,
        display_schema=display_schema,
    )


def test_a_plain_schema_is_unchanged():
    meta = _metadata(CARDS, config_schema={})
    assert meta.display_schema == CARDS
    assert meta.default_display_schema() == CARDS
    assert meta.display_schema_for({"anything": "x"}) == CARDS
    assert meta.display_variant_names() == []


def test_no_schema_resolves_to_none():
    meta = _metadata(None, config_schema={})
    assert meta.default_display_schema() is None
    assert meta.display_schema_for({}) is None


def test_variants_load_and_resolve_per_instance():
    meta = _metadata(_variants())
    assert meta.display_variant_names() == ["cards", "spotlight"]
    assert meta.default_display_schema() == CARDS
    assert meta.display_schema_for({"layout": "spotlight"}) == SPOT
    assert meta.display_schema_for({"layout": "cards"}) == CARDS


@pytest.mark.parametrize("config", [{}, {"layout": None}, {"layout": ""}, {"layout": "nope"}])
def test_a_missing_or_unknown_value_gets_the_default(config):
    assert _metadata(_variants()).display_schema_for(config) == CARDS


def test_a_legacy_wrapped_config_value_is_unwrapped():
    meta = _metadata(_variants())
    assert meta.display_schema_for({"layout": {"value": "spotlight"}}) == SPOT


def test_resolution_returns_a_copy():
    meta = _metadata(_variants())
    meta.display_schema_for({"layout": "spotlight"})["kind"] = "mutated"
    assert meta.display_schema_for({"layout": "spotlight"})["kind"] == "spotlight"


def test_the_key_may_be_a_plain_string_field_without_options():
    meta = _metadata(_variants(), config_schema={"layout": {"type": "string"}})
    assert meta.display_schema_for({"layout": "spotlight"}) == SPOT


@pytest.mark.parametrize(
    ("schema", "message"),
    [
        (_variants(variants={"cards": {"kind": "nope"}}), "kind must be one of"),
        (_variants(variants={"cards": {"data_path": "$"}}), "kind is required"),
        (_variants(variants={"cards": {**CARDS, "render_template": "x"}}), "retired"),
        (_variants(variants={"cards": {**CARDS, "panel_variant": "huge"}}), "panel_variant"),
        (_variants(variants={}), "at least one variant"),
        (_variants(variants={"": CARDS}), "variant names"),
        (_variants(variants={"cards": "card-grid"}), "must be an object"),
        (_variants(default_variant="missing"), "default_variant"),
        (_variants(default_variant=None), "default_variant"),
        (_variants(variant_key=""), "variant_key"),
        (_variants(variant_key=None), "variant_key"),
        (_variants(kind="card-grid"), "not both"),
        (_variants(extra="x"), "unknown key"),
    ],
)
def test_bad_variants_fail_at_load(schema, message):
    with pytest.raises(ValidationError, match=message):
        _metadata(schema)


def test_the_key_must_be_an_instance_setting():
    with pytest.raises(ValidationError, match="variant_key 'layout'"):
        _metadata(_variants(), config_schema={"other": {"type": "string"}})


def test_every_option_of_the_setting_must_name_a_variant():
    config = {
        "layout": select_field(
            "Layout", [("cards", "Cards"), ("spotlight", "Spotlight"), ("strip", "Strip")]
        )
    }
    with pytest.raises(ValidationError, match="'strip'"):
        _metadata(_variants(), config_schema=config)


def test_a_variant_need_not_be_offered_as_an_option():
    config = {"layout": select_field("Layout", [("cards", "Cards")])}
    assert _metadata(_variants(), config_schema=config).display_variant_names() == [
        "cards",
        "spotlight",
    ]


def test_a_variant_schema_is_not_allowed_in_the_statusbar():
    with pytest.raises(ValidationError):
        PluginMetadata(type_id="x", name="x", statusbar_schema=_variants())
