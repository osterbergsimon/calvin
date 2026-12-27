"""Two configs are the same settings when the plugin reads the same values from them."""

import pytest

from app.plugins.definitions import PluginMetadata
from app.plugins.loader import plugin_loader
from app.plugins.protocols import ServicePlugin
from app.plugins.utils.secrets import same_settings

TYPE = "samesettings"


class Plugin(ServicePlugin):
    metadata = PluginMetadata(
        type_id=TYPE,
        name="Same Settings",
        instance_config_schema={
            "count": {"type": "integer", "default": 5},
            "loud": {"type": "boolean", "default": False},
            "api_key": {"type": "password", "default": ""},
        },
    )

    async def fetch(self, start_date=None, end_date=None):
        return {}


@pytest.fixture(autouse=True)
def plugin_type(monkeypatch):
    monkeypatch.setitem(plugin_loader._types, TYPE, Plugin)


@pytest.mark.parametrize(
    ("before", "after"),
    [
        ({"count": 3}, {"count": "3"}),
        ({"count": {"value": 3}}, {"count": 3}),
        ({}, {"count": 5, "loud": False}),
        ({"loud": "true"}, {"loud": True}),
        ({"count": 3}, {"count": 3, "enabled": True}),
        ({"enabled": True}, {"enabled": False}),
        ({"list": [{"a": 1, "b": 2}]}, {"list": [{"b": 2, "a": 1}]}),
    ],
)
def test_the_same_settings(before, after):
    assert same_settings(TYPE, before, after)


@pytest.mark.parametrize(
    ("before", "after"),
    [
        ({"count": 3}, {"count": 4}),
        ({"api_key": "a"}, {"api_key": "b"}),
        ({"loud": True}, {}),
        ({}, {"other": "x"}),
        ({"other": 1}, {"other": True}),
        ({"list": [1, 2]}, {"list": [2, 1]}),
    ],
)
def test_other_settings(before, after):
    assert not same_settings(TYPE, before, after)


def test_a_declared_enabled_field_is_a_setting(monkeypatch):
    schema = {"enabled": {"type": "boolean", "default": False}}
    metadata = Plugin.metadata.model_copy(update={"instance_config_schema": schema})
    monkeypatch.setattr(Plugin, "metadata", metadata)

    assert not same_settings(TYPE, {"enabled": True}, {"enabled": False})
