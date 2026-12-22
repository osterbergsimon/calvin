"""Saves of one plugin at the same time: each changes what it carries, the last one wins.

A plugin that takes its time holds up neither the row nor another plugin's saves.
"""

import asyncio
import json
import threading
from concurrent.futures import ThreadPoolExecutor, wait

import pytest

from app.models.db_models import PluginDB, PluginTypeDB
from app.plugins.manager import plugin_manager
from app.services.config_service import config_service

from .test_api_instance_settings_kept import (  # noqa: F401 - types is a fixture
    MULTI,
    MULTI_ID,
    SINGLE,
    SINGLE_ID,
    STORED,
    MultiPlugin,
    SinglePlugin,
    _add,
    _forget_live_instance,
    _live_config,
    _row,
    _run,
    types,
)


@pytest.fixture(autouse=True)
def fresh_locks(monkeypatch):
    """A lock that was waited for belongs to its event loop; every test has another loop."""
    monkeypatch.setattr(plugin_manager, "_lifecycle_locks", {})


class Gate:
    """Holds a plugin's method the first time it is called, until opened."""

    def __init__(self, monkeypatch, cls, method):
        self._entered = threading.Event()
        self._open = threading.Event()
        original = getattr(cls, method)
        gate = self

        async def held(*args, **kwargs):
            if not gate._entered.is_set():
                gate._entered.set()
                while not gate._open.is_set():
                    await asyncio.sleep(0.005)
            return await original(*args, **kwargs)

        is_classmethod = getattr(original, "__self__", None) is cls
        monkeypatch.setattr(cls, method, staticmethod(held) if is_classmethod else held)

    def run(self, slow, *others, expected=None):
        """Run ``slow`` until it is held, then the others in order, then let go."""
        with ThreadPoolExecutor(max_workers=1 + len(others)) as pool:
            try:
                calls = [pool.submit(slow)]
                assert self._entered.wait(10), "the plugin was not called"
                for other in others:
                    calls.append(pool.submit(other))
                    # Done, or waiting for the plugin: either way its turn is taken.
                    wait(calls[-1:], timeout=0.4)
            finally:
                self._open.set()
            answers = [call.result(timeout=20) for call in calls]
        statuses = [answer.status_code for answer in answers]
        assert statuses == list(expected or [200] * len(answers)), answers[0].text
        return answers


def _type_enabled(type_id=SINGLE):
    return _run(PluginTypeDB.objects.get(type_id=type_id)).enabled


def _restart():
    """Load the stored instances the way a start of Calvin does."""
    from app.plugins.registry.loader import load_plugin_instances

    _forget_live_instance()
    _run(load_plugin_instances())


def _runs(instance_id=SINGLE_ID):
    plugin = plugin_manager.get_plugin(instance_id)
    return plugin is not None and plugin.is_running()


@pytest.fixture
def put(test_client):
    """A later PUT with this body, on the single plugin's type by default."""

    def later(body, path=f"/api/plugins/{SINGLE}"):
        return lambda: test_client.put(path, json=body)

    return later


SWITCHES = [
    pytest.param(f"/api/plugins/{SINGLE}", id="type"),
    pytest.param(f"/api/plugins/instances/{SINGLE_ID}", id="instance"),
]


# --- the last switch wins -----------------------------------------------------


@pytest.mark.parametrize("path", SWITCHES)
@pytest.mark.parametrize("live", [True, False], ids=["loaded", "not-loaded"])
@pytest.mark.parametrize("method", ["initialize", "configure"])
def test_off_during_a_slow_start_stays_off(types, monkeypatch, put, path, live, method):  # noqa: F811
    if live and method == "configure":
        pytest.skip("a loaded instance is not configured by its switch")
    _run(_add(SinglePlugin, SINGLE_ID, enabled=False, live=live))
    gate = Gate(monkeypatch, SinglePlugin, method)

    gate.run(put({"enabled": True}, path), put({"enabled": False}, path))

    assert _row().enabled is False
    assert not _runs()
    if path.endswith(SINGLE):
        assert _type_enabled() is False
    _restart()
    assert not _runs()


@pytest.mark.parametrize("path", SWITCHES)
def test_on_after_off_during_a_slow_start_stays_on(types, monkeypatch, put, path):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID, enabled=False))
    gate = Gate(monkeypatch, SinglePlugin, "initialize")

    gate.run(*(put({"enabled": state}, path) for state in (True, False, True)))

    assert _row().enabled is True
    assert _type_enabled() is True
    assert _runs()


def test_off_while_the_settings_are_checked_stays_off(types, monkeypatch, put):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID, enabled=False))
    gate = Gate(monkeypatch, SinglePlugin, "validate_config")

    gate.run(put({"enabled": True}), put({"enabled": False}))

    assert _row().enabled is False
    assert _type_enabled() is False
    assert not _runs()


@pytest.mark.parametrize("method", ["initialize", "configure"])
def test_off_while_the_first_instance_is_made_stays_off(types, monkeypatch, put, method):  # noqa: F811
    gate = Gate(monkeypatch, SinglePlugin, method)

    gate.run(put({"enabled": True}), put({"enabled": False}))

    assert _row().enabled is False
    assert _type_enabled() is False
    assert not _runs()


# --- every save keeps what the others carry -----------------------------------


@pytest.mark.parametrize("how", ["type", "post"])
def test_a_slow_save_keeps_what_is_saved_meanwhile(test_client, types, monkeypatch, put, how):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID))
    gate = Gate(monkeypatch, SinglePlugin, "configure")
    instance = f"/api/plugins/instances/{SINGLE_ID}"

    def post():
        body = {"name": "My name", "config": {"count": 8}}
        return test_client.post(f"/api/plugins/{SINGLE}/instances", json=body)

    gate.run(
        put({"count": 8}) if how == "type" else post,
        put({"config": {"api_key": "new-key"}}, instance),
        put({"name": "Renamed"}, instance),
        put({SINGLE_ID: 9}, f"/api/plugins/{SINGLE}/instances/order"),
        put({"extra": "changed"}),
    )

    row = _row()
    assert row.config == {**STORED, "count": 8, "api_key": "new-key", "extra": "changed"}
    assert (row.name, row.display_order, row.enabled) == ("Renamed", 9, True)
    assert _live_config() == row.config


def test_a_rename_during_a_slow_start_stays(types, monkeypatch, put):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID, enabled=False))
    gate = Gate(monkeypatch, SinglePlugin, "initialize")

    gate.run(
        put({"enabled": True}), put({"name": "Renamed"}, f"/api/plugins/instances/{SINGLE_ID}")
    )

    assert (_row().name, _row().enabled) == ("Renamed", True)


def test_the_last_value_of_one_setting_wins(types, monkeypatch, put):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID))
    gate = Gate(monkeypatch, SinglePlugin, "configure")

    gate.run(put({"count": 8}), put({"count": 9}))

    assert _row().config == {**STORED, "count": 9}
    assert _live_config() == {**STORED, "count": 9}


@pytest.mark.parametrize("method", ["configure", "validate_config"])
def test_type_settings_of_two_saves_are_both_kept(types, monkeypatch, put, method):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID))
    gate = Gate(monkeypatch, SinglePlugin, method)

    gate.run(put({"count": 8}), put({"extra": "changed"}))

    saved = json.loads(_run(config_service.get_value(f"plugin_{SINGLE}_config")))
    assert {k: str(v) for k, v in saved.items()} == {"count": "8", "extra": "changed"}
    assert _row().config == {**STORED, "count": 8, "extra": "changed"}


@pytest.mark.parametrize("method", ["configure", "validate_config"])
def test_a_slow_plugin_does_not_hold_up_another_plugin(types, monkeypatch, put, method):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID))
    _run(_add(MultiPlugin, MULTI_ID))
    gate = Gate(monkeypatch, SinglePlugin, method)
    seen = {}

    def other():
        answer = put({"config": {"count": 7}}, f"/api/plugins/instances/{MULTI_ID}")()
        seen["while_held"] = not gate._open.is_set()
        return answer

    gate.run(put({"count": 8}), other)

    assert seen["while_held"]
    assert _row(MULTI).config == {**STORED, "count": 7}


# --- settings the plugin refuses ----------------------------------------------


def test_refused_settings_are_not_kept(test_client, types, monkeypatch):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID, enabled=False))

    async def refuse(self, config):
        raise ValueError("no")

    monkeypatch.setattr(SinglePlugin, "configure", refuse)

    response = test_client.put(f"/api/plugins/{SINGLE}", json={"count": 8, "_instance_name": "X"})

    assert response.status_code == 500
    row: PluginDB = _row()
    assert (row.config, row.name, row.enabled) == (STORED, "My name", False)


def test_refusing_settings_keeps_what_is_saved_meanwhile(test_client, types, monkeypatch, put):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID))

    async def refuse(self, config):
        raise ValueError("no")

    monkeypatch.setattr(SinglePlugin, "configure", refuse)
    gate = Gate(monkeypatch, SinglePlugin, "configure")

    gate.run(
        put({"count": 8}),
        put({"name": "Renamed"}, f"/api/plugins/instances/{SINGLE_ID}"),
        expected=(500, 200),
    )

    assert (_row().config, _row().name) == (STORED, "Renamed")


# --- calendars ----------------------------------------------------------------


@pytest.mark.parametrize("live", [True, False], ids=["loaded", "not-loaded"])
def test_a_calendar_switched_off_during_a_slow_start_stays_off(test_client, monkeypatch, put, live):
    from app.plugins.loader import plugin_loader

    cls = plugin_loader.get_plugin_class("ical")
    config = {"ical_url": "https://feed.example/a.ics", "color": "#111111", "show_time": True}
    _run(_add(cls, "order-ical", config=config, enabled=False, live=live))
    gate = Gate(monkeypatch, cls, "initialize")
    body = {"id": "order-ical", "type": "ical", "name": "My name"}
    path = "/api/calendar/sources/order-ical"

    _, answer = gate.run(
        put({**body, "enabled": True}, path), put({**body, "enabled": False}, path)
    )

    assert answer.json()["enabled"] is False
    assert _run(PluginDB.objects.get(id="order-ical")).enabled is False
    assert not _runs("order-ical")
