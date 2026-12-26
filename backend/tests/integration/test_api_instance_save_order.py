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

from .test_api_instance_settings_kept import (  # noqa: F401 - types and backup_dir are fixtures
    KEY,
    MULTI,
    MULTI_ID,
    SINGLE,
    SINGLE_ID,
    STORED,
    MultiPlugin,
    NeedsKeyPlugin,
    SinglePlugin,
    _add,
    _forget_live_instance,
    _live_config,
    _restore,
    _row,
    _rows,
    _run,
    _save_type_config,
    backup_dir,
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

    off = _while_held(gate, put({"enabled": False}, path))

    gate.run(put({"enabled": True}, path), off)

    assert off.early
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


BAD = 13
INSTANCE = f"/api/plugins/instances/{SINGLE_ID}"


@pytest.fixture
def refusing(types, monkeypatch):  # noqa: F811
    """Both plugins raise on a count of 13, after taking it in like a careless plugin does."""
    for cls in (SinglePlugin, MultiPlugin):

        async def configure(self, config, _super=cls.configure):
            await _super(self, config)
            if self.config["count"] == BAD:
                raise ValueError("no")

        monkeypatch.setattr(cls, "configure", configure)


def _type_settings(type_id=SINGLE):
    return json.loads(_run(config_service.get_value(f"plugin_{type_id}_config")) or "{}")


LATER = [
    pytest.param(f"/api/plugins/{SINGLE}", {"extra": "blue"}, {"extra": "blue"}, id="type"),
    pytest.param(INSTANCE, {"config": {"api_key": "NEW"}}, {"api_key": "NEW"}, id="instance"),
    pytest.param(
        INSTANCE,
        {"config": {**STORED, "api_key": "", "extra": "blue"}, "enabled": True},
        {"extra": "blue"},
        id="edit-form",
    ),
]


@pytest.mark.parametrize("first", ["type", "instance"])
@pytest.mark.parametrize(("path", "body", "change"), LATER)
def test_a_good_save_during_a_refused_one_is_kept(
    refusing, monkeypatch, put, first, path, body, change
):
    _run(_add(SinglePlugin, SINGLE_ID))
    gate = Gate(monkeypatch, SinglePlugin, "configure")
    refused = put({"count": BAD}) if first == "type" else put({"config": {"count": BAD}}, INSTANCE)

    gate.run(refused, put(body, path), expected=(500, 200))

    assert _row().config == {**STORED, **change}
    assert _live_config() == {**STORED, **change}
    _restart()
    assert _runs()


def test_a_refused_save_during_a_good_one_takes_back_only_its_own(refusing, monkeypatch, put):
    _run(_add(SinglePlugin, SINGLE_ID))
    gate = Gate(monkeypatch, SinglePlugin, "configure")

    gate.run(
        put({"extra": "blue"}),
        put({"count": BAD, "_instance_name": "X"}),
        put({"name": "Renamed"}, INSTANCE),
        expected=(200, 500, 200),
    )

    assert (_row().config, _row().name) == ({**STORED, "extra": "blue"}, "Renamed")
    assert _live_config() == {**STORED, "extra": "blue"}
    assert _type_settings() == {"extra": "blue"}


def test_two_refused_saves_leave_the_settings_from_before(refusing, monkeypatch, put):
    _run(_add(SinglePlugin, SINGLE_ID))
    gate = Gate(monkeypatch, SinglePlugin, "configure")

    gate.run(
        put({"count": BAD, "extra": "a"}),
        put({"config": {"count": BAD, "extra": "b"}}, INSTANCE),
        expected=(500, 500),
    )

    assert _row().config == _live_config() == STORED
    assert _type_settings() == {}


@pytest.mark.parametrize("path", [f"/api/plugins/{SINGLE}", INSTANCE])
def test_a_secret_saved_for_an_address_that_is_refused_stays_with_it(
    refusing, monkeypatch, put, path
):
    _run(_add(SinglePlugin, SINGLE_ID))
    gate = Gate(monkeypatch, SinglePlugin, "configure")
    seen = []
    configure = SinglePlugin.configure

    async def watch(self, config):
        seen.append((config["url"], config["api_key"]))
        await configure(self, config)

    monkeypatch.setattr(SinglePlugin, "configure", watch)
    new = {"url": "http://new.local", "api_key": "first"}
    later = {"api_key": "second"}

    gate.run(
        put({**new, "count": BAD}),
        put(later if path != INSTANCE else {"config": later}, path),
        expected=(500, 200),
    )

    assert _row().config == {**STORED, "url": "http://new.local", "api_key": "second"}
    assert ("http://demo.local", "second") not in seen
    assert ("http://new.local", KEY) not in seen


SAVES = [
    pytest.param("PUT", f"/api/plugins/{SINGLE}", {"count": BAD, "extra": "x"}, id="type"),
    pytest.param("PUT", INSTANCE, {"config": {"count": BAD, "extra": "x"}}, id="instance"),
    pytest.param(
        "POST",
        f"/api/plugins/{SINGLE}/instances",
        {"name": "X", "config": {"count": BAD, "extra": "x"}},
        id="post",
    ),
]


@pytest.mark.parametrize(("method", "path", "body"), SAVES)
def test_refused_settings_reach_nothing(test_client, refusing, method, path, body):
    _run(_add(SinglePlugin, SINGLE_ID))
    _save_type_config(SINGLE, {"count": 3})

    response = test_client.request(method, path, json=body)

    assert response.status_code == 500
    assert (_row().config, _row().name, _row().enabled) == (STORED, "My name", True)
    assert _live_config() == STORED
    assert _type_settings() == {"count": 3}
    assert _runs()


@pytest.mark.parametrize("how", ["type", "instance"])
def test_refused_settings_leave_an_instance_that_was_off_as_it_was(test_client, refusing, how):
    _run(_add(SinglePlugin, SINGLE_ID, enabled=False, live=False))
    _run(_type_off())
    path = f"/api/plugins/{SINGLE}" if how == "type" else INSTANCE
    settings = {"count": BAD} if how == "type" else {"config": {"count": BAD}}

    response = test_client.put(path, json={"enabled": True, **settings})

    assert response.status_code == 500
    assert (_row().config, _row().enabled, _type_enabled()) == (STORED, False, False)
    assert plugin_manager.get_plugin(SINGLE_ID) is None


async def _type_off(type_id=SINGLE):
    await (await PluginTypeDB.objects.get(type_id=type_id)).update(enabled=False)


@pytest.mark.parametrize("how", ["type", "post"])
def test_a_new_instance_the_plugin_refuses_is_not_kept(test_client, refusing, how):
    if how == "type":
        response = test_client.put(f"/api/plugins/{SINGLE}", json={"enabled": True, "count": BAD})
    else:
        body = {"name": "X", "config": {"url": "http://a.local", "count": BAD}}
        response = test_client.post(f"/api/plugins/{MULTI}/instances", json=body)

    assert response.status_code == 500
    assert _rows(SINGLE) == _rows(MULTI) == []
    assert _type_settings() == {}


@pytest.mark.parametrize("path", [f"/api/plugins/{SINGLE}", INSTANCE])
def test_an_instance_that_is_off_is_asked_when_it_is_turned_on(test_client, refusing, path):
    _run(_add(SinglePlugin, SINGLE_ID, enabled=False, live=False))
    _run(_type_off())

    saved = test_client.put(INSTANCE, json={"config": {"count": BAD}})
    response = test_client.put(path, json={"enabled": True})

    assert (saved.status_code, response.status_code) == (200, 500)
    assert (_row().config["count"], _row().enabled, _type_enabled()) == (BAD, False, False)


def test_settings_for_a_new_instance_go_with_it_when_it_is_refused(refusing, monkeypatch, put):
    gate = Gate(monkeypatch, SinglePlugin, "configure")

    gate.run(
        put({"enabled": True, "count": BAD}),
        put({"config": {"extra": "blue"}}, INSTANCE),
        expected=(500, 404),
    )

    assert _rows(SINGLE) == []


def test_a_slow_configure_that_runs_out_of_time_keeps_the_settings(
    test_client,
    types,  # noqa: F811
    monkeypatch,
):
    _run(_add(SinglePlugin, SINGLE_ID))

    async def hang(self, config):
        await asyncio.sleep(60)

    monkeypatch.setattr(SinglePlugin, "configure", hang)
    monkeypatch.setattr("app.plugins.manager.PLUGIN_START_TIMEOUT", 0.05)

    response = test_client.put(f"/api/plugins/{SINGLE}", json={"count": 8})

    assert response.status_code == 200
    assert _row().config == {**STORED, "count": 8}


@pytest.fixture
def hanging(types, monkeypatch):  # noqa: F811
    """Has one method of the single plugin run out of time."""

    def start(method):
        async def hang(*args):
            await asyncio.sleep(60)

        monkeypatch.setattr(SinglePlugin, method, hang)
        monkeypatch.setattr("app.plugins.manager.PLUGIN_START_TIMEOUT", 0.05)

    return start


def test_a_new_instance_that_runs_out_of_time_is_not_made(test_client, hanging):
    hanging("configure")
    body = {"name": "X", "config": {"count": 8}}

    response = test_client.post(f"/api/plugins/{SINGLE}/instances", json=body)

    assert response.status_code == 500
    assert _rows(SINGLE) == []


def test_settings_whose_check_runs_out_of_time_are_not_kept(test_client, hanging):
    _run(_add(SinglePlugin, SINGLE_ID))
    hanging("validate_config")

    response = test_client.put(f"/api/plugins/{SINGLE}", json={"count": 8})

    assert response.status_code == 500
    assert _row().config == _live_config() == STORED
    assert _type_settings() == {}


def test_settings_the_plugin_finds_not_valid_change_nothing(test_client, types, monkeypatch):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID))

    async def validate(config):
        return config["count"] != BAD

    monkeypatch.setattr(SinglePlugin, "validate_config", validate)

    response = test_client.put(f"/api/plugins/{SINGLE}", json={"count": BAD, "extra": "x"})

    assert response.status_code == 400
    assert _row().config == _live_config() == STORED
    assert _type_settings() == {}


def test_settings_being_taken_in_when_calvin_stops_stay_stored(refusing, monkeypatch, put):
    _run(_add(SinglePlugin, SINGLE_ID))
    gate = Gate(monkeypatch, SinglePlugin, "configure")
    stored = []

    def look():
        stored.append(_row())
        return put({"name": "My name"}, INSTANCE)()

    gate.run(put({"count": BAD}), look, expected=(500, 200))
    assert stored[0].config == {**STORED, "count": BAD}

    async def stopped_then():
        await (await PluginDB.objects.get(id=SINGLE_ID)).update(config=stored[0].config)

    _run(stopped_then())
    _restart()

    assert (_row().config["count"], _row().enabled) == (BAD, False)


# --- settings that are sent but not changed -----------------------------------


@pytest.fixture
def failing(monkeypatch):
    """Lets the single plugin's configure() raise from now on; returns the configs it was given."""

    def start(cls=SinglePlugin):
        given = []

        async def configure(self, config):
            given.append(config)
            raise OSError("no connection")

        monkeypatch.setattr(cls, "configure", configure)
        return given

    return start


def _loaded(test_client):
    """The instance's settings as the settings page has them."""
    (instance,) = test_client.get(f"/api/plugins/{SINGLE}/instances").json()["instances"]
    return instance["config"]


SAME_SETTINGS = {
    "list-switch": lambda loaded, state: loaded,
    "edit-form": lambda loaded, state: {
        "url": loaded["url"],
        "api_key": "",
        "count": int(loaded.get("count", 5)),
        "enabled": state,
    },
    "masked-secret": lambda loaded, state: {**loaded, "api_key": "s***y"},
    "null-secret": lambda loaded, state: {**loaded, "api_key": None},
}
STORED_AS = [
    pytest.param("list-switch", STORED, id="list-switch"),
    pytest.param("list-switch", {**STORED, "count": {"value": 3}}, id="list-switch-wrapped"),
    pytest.param("edit-form", {**STORED, "count": "3"}, id="edit-form-text"),
    pytest.param("edit-form", {"url": STORED["url"], "api_key": KEY}, id="edit-form-default"),
    pytest.param("masked-secret", STORED, id="masked-secret"),
    pytest.param("null-secret", STORED, id="null-secret"),
]


@pytest.mark.parametrize(("form", "stored"), STORED_AS)
def test_switching_off_with_the_same_settings_does_not_ask_the_plugin(
    test_client,
    types,  # noqa: F811
    failing,
    form,
    stored,
):
    _run(_add(SinglePlugin, SINGLE_ID, config=stored))
    config = SAME_SETTINGS[form](_loaded(test_client), False)
    given = failing()

    response = test_client.put(
        INSTANCE, json={"name": "My name", "enabled": False, "config": config}
    )

    assert response.status_code == 200, response.text
    assert given == []
    assert _row().enabled is False
    assert _row().config["api_key"] == KEY
    assert not _runs()


@pytest.mark.parametrize("form", ["list-switch", "edit-form"])
@pytest.mark.parametrize("live", [True, False], ids=["loaded", "not-loaded"])
def test_renaming_with_the_same_settings_is_kept_when_the_plugin_fails(
    test_client,
    types,  # noqa: F811
    failing,
    form,
    live,
):
    _run(_add(SinglePlugin, SINGLE_ID, live=live))
    config = SAME_SETTINGS[form](_loaded(test_client), True)
    failing()

    response = test_client.put(
        INSTANCE, json={"name": "Renamed", "enabled": True, "config": config}
    )

    assert response.status_code == 200, response.text
    assert (_row().name, _row().enabled) == ("Renamed", True)
    assert _runs() is live


@pytest.mark.parametrize("how", ["type", "post"])
def test_other_saves_with_the_same_settings_switch_off_too(test_client, types, failing, how):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID))
    given = failing()

    if how == "type":
        body = {"enabled": False, "count": 3, "api_key": ""}
        response = test_client.put(f"/api/plugins/{SINGLE}", json=body)
    else:
        body = {"name": "My name", "enabled": False, "config": {"count": 3, "api_key": ""}}
        response = test_client.post(f"/api/plugins/{SINGLE}/instances", json=body)

    assert response.status_code == 200, response.text
    assert given == []
    assert (_row().enabled, _row().config) == (False, STORED)


def test_an_incomplete_instance_is_switched_off_with_the_same_settings(
    test_client,
    types,  # noqa: F811
    monkeypatch,
):
    from app.plugins.loader import plugin_loader

    monkeypatch.setitem(plugin_loader._types, SINGLE, NeedsKeyPlugin)
    _run(_add(NeedsKeyPlugin, SINGLE_ID, config={**STORED, "api_key": ""}))

    response = test_client.put(f"/api/plugins/{SINGLE}", json={"enabled": False, "count": 3})

    assert response.status_code == 200, response.text
    assert _row().enabled is False


def test_a_changed_setting_sent_with_the_switch_is_still_the_plugins_to_refuse(
    test_client,
    types,  # noqa: F811
    failing,
):
    _run(_add(SinglePlugin, SINGLE_ID))
    given = failing()

    response = test_client.put(INSTANCE, json={"enabled": False, "config": {"count": 4}})

    assert response.status_code == 500
    assert given[0]["count"] == 4
    assert (_row().enabled, _row().config) == (True, STORED)


def test_switching_off_with_the_same_settings_does_not_wait_for_a_slow_start(
    types,  # noqa: F811
    monkeypatch,
    put,
):
    _run(_add(SinglePlugin, SINGLE_ID, enabled=False))
    gate = Gate(monkeypatch, SinglePlugin, "initialize")
    off = _while_held(gate, put({"enabled": False, "config": STORED}, INSTANCE))

    gate.run(put({"enabled": True, "config": STORED}, INSTANCE), off)

    assert off.early
    assert _row().enabled is False
    assert not _runs()


def test_the_settings_from_before_win_over_a_save_the_plugin_is_taking_in(
    types,  # noqa: F811
    monkeypatch,
    put,
):
    _run(_add(SinglePlugin, SINGLE_ID))
    gate = Gate(monkeypatch, SinglePlugin, "configure")

    gate.run(put({"count": 8}), put({"config": {**STORED, "api_key": ""}}, INSTANCE))

    assert _row().config == _live_config() == STORED


def test_switching_off_with_the_settings_from_before_outlasts_a_refused_save(
    types,  # noqa: F811
    monkeypatch,
    failing,
    put,
):
    _run(_add(SinglePlugin, SINGLE_ID))
    failing()
    gate = Gate(monkeypatch, SinglePlugin, "configure")

    gate.run(
        put({"count": 8}),
        put({"enabled": False, "config": {**STORED, "api_key": ""}}, INSTANCE),
        expected=(500, 200),
    )

    assert (_row().enabled, _row().config) == (False, STORED)
    assert not _runs()


# --- the plugin type's saved settings go with the instance's ------------------


def test_type_settings_go_with_a_new_instance_that_is_refused(refusing, monkeypatch, put):
    gate = Gate(monkeypatch, SinglePlugin, "configure")

    gate.run(
        put({"enabled": True, "count": BAD}),
        put({"extra": "blue"}),
        put({"count": BAD}),
        expected=(500, 500, 500),
    )

    assert _rows(SINGLE) == []
    assert _type_settings() == {}


def test_type_settings_go_with_an_instance_that_is_deleted(test_client, refusing, monkeypatch, put):
    _run(_add(SinglePlugin, SINGLE_ID))
    _save_type_config(SINGLE, {"count": 3})
    gate = Gate(monkeypatch, SinglePlugin, "configure")

    def delete():
        async def row():
            await (await PluginDB.objects.get(id=SINGLE_ID)).delete()

        _run(row())
        return test_client.get("/api/health")

    gate.run(put({"count": 8}), put({"extra": "blue"}), delete, expected=(200, 500, 200))

    assert _type_settings() == {"count": "8"}


def test_type_settings_the_plugin_cannot_read_are_not_kept(test_client, types, monkeypatch):  # noqa: F811
    _run(_add(SinglePlugin, SINGLE_ID))
    _save_type_config(SINGLE, {"count": 3})
    normalize = SinglePlugin.normalize_config

    def raising(config):
        if str(config.get("count")) == "99":
            raise ValueError("no")
        return normalize(config)

    monkeypatch.setattr(SinglePlugin, "normalize_config", staticmethod(raising))

    body = {"count": 99, "extra": "x", "enabled": False}
    response = test_client.put(f"/api/plugins/{SINGLE}", json=body)

    assert response.status_code == 500
    assert _type_settings() == {"count": 3}
    assert (_row().config, _row().enabled, _type_enabled()) == (STORED, True, True)


# --- no save waits for plugin code or a network call --------------------------


def _while_held(gate, call):
    """The call, noting in ``.early`` whether it was answered before the gate opened."""

    def run():
        answer = call()
        run.early = not gate._open.is_set()
        return answer

    return run


@pytest.mark.parametrize("method", ["configure", "initialize", "validate_config"])
def test_adding_an_instance_holds_up_no_save_of_another(
    test_client,
    types,  # noqa: F811
    monkeypatch,
    put,
    method,  # noqa: F811
):
    _run(_add(MultiPlugin, MULTI_ID))
    gate = Gate(monkeypatch, MultiPlugin, method)
    other = f"/api/plugins/instances/{MULTI_ID}"
    rename = _while_held(gate, put({"name": "Renamed"}, other))
    off = _while_held(gate, put({"enabled": False}, other))
    body = {"name": "New", "config": {"url": "http://b.local"}}

    gate.run(lambda: test_client.post(f"/api/plugins/{MULTI}/instances", json=body), rename, off)

    assert rename.early and off.early
    rows = {row.name: row.enabled for row in _rows(MULTI)}
    assert rows == {"Renamed": False, "New": True}


def _calendars():
    from app.plugins.loader import plugin_loader

    cls = plugin_loader.get_plugin_class("ical")
    for name in ("order-ical", "order-other"):
        config = {"ical_url": "https://feed.example/a.ics", "color": "#111111", "show_time": True}
        _run(_add(cls, name, config=config))
    return cls


@pytest.fixture
def feed(test_client, monkeypatch):
    """Two calendars, and the check of a feed address, which answers 400 for "bad"."""
    from fastapi import HTTPException

    from app.api.routes import calendar

    class Feed:
        @staticmethod
        async def check(url, kind):
            if "bad" in url:
                raise HTTPException(status_code=400, detail="no such feed")

    monkeypatch.setattr(calendar, "validate_calendar_url", lambda *args: Feed.check(*args))
    _calendars()
    yield Feed
    for name in ("order-ical", "order-other"):
        _forget_live_instance(name)


def _calendar_row(name="order-ical"):
    return _run(PluginDB.objects.get(id=name))


def test_checking_a_feed_address_holds_up_no_other_calendar(feed, monkeypatch, put):
    gate = Gate(monkeypatch, feed, "check")
    body = {
        "id": "order-ical",
        "type": "ical",
        "name": "A",
        "ical_url": "https://new.example/b.ics",
    }
    path = "/api/calendar/sources/order-other"
    off = {"id": "order-other", "type": "ical", "name": "B", "enabled": False}
    other = _while_held(gate, put(off, path))

    gate.run(put(body, "/api/calendar/sources/order-ical"), other)

    assert other.early
    assert _calendar_row("order-other").enabled is False
    assert _calendar_row().config["ical_url"] == "https://new.example/b.ics"


@pytest.mark.parametrize("address", ["good", "bad"])
def test_a_calendar_switched_off_while_its_address_is_checked_stays_off(
    feed, monkeypatch, put, address
):
    gate = Gate(monkeypatch, feed, "check")
    path = "/api/calendar/sources/order-ical"
    body = {"id": "order-ical", "type": "ical", "name": "A"}
    url = f"https://{address}.example/b.ics"

    gate.run(
        put({**body, "ical_url": url, "enabled": True}, path),
        put({**body, "color": "#222222", "enabled": False}, path),
        expected=(200 if address == "good" else 400, 200),
    )

    row = _calendar_row()
    assert row.enabled is False
    assert row.config["color"] == "#222222"
    kept = url if address == "good" else "https://feed.example/a.ics"
    assert row.config["ical_url"] == kept
    assert not _runs("order-ical")


def test_a_calendar_keeps_its_settings_when_the_plugin_refuses_new_ones(feed, monkeypatch, put):
    from app.plugins.loader import plugin_loader

    cls = plugin_loader.get_plugin_class("ical")
    configure = cls.configure

    async def refuse(self, config):
        await configure(self, config)
        if config["color"] == "#bad":
            raise ValueError("no")

    monkeypatch.setattr(cls, "configure", refuse)
    before = _calendar_row()
    body = {"id": "order-ical", "type": "ical", "name": "A", "color": "#bad"}

    response = put(body, "/api/calendar/sources/order-ical")()

    assert response.status_code == 500
    assert (_calendar_row().config, _calendar_row().name) == (before.config, before.name)
    assert _live_config("order-ical")["ical_url"] == before.config["ical_url"]
    assert _runs("order-ical")


@pytest.mark.parametrize("refuses", ["configure", "validate"])
@pytest.mark.usefixtures("backup_dir")
def test_a_restore_that_shuts_an_instance_down_holds_up_no_save(
    test_client, refusing, monkeypatch, put, refuses
):
    from app.plugins.loader import plugin_loader

    config = {**STORED, "count": BAD}
    if refuses == "validate":
        monkeypatch.setitem(plugin_loader._types, SINGLE, NeedsKeyPlugin)
        config = {"url": "http://demo.local", "count": 8}
        _run(_add(NeedsKeyPlugin, SINGLE_ID, config={**STORED, "api_key": ""}))
    else:
        _run(_add(SinglePlugin, SINGLE_ID))
    gate = Gate(monkeypatch, SinglePlugin, "cleanup")
    rename = _while_held(gate, put({"name": "Renamed"}, INSTANCE))

    class Done:
        status_code, text = 200, ""

    def restore():
        result = _restore(test_client, config)
        assert result["warnings"]
        return Done

    gate.run(restore, rename)

    assert rename.early
    assert (_row().name, _row().enabled) == ("Renamed", False)
    assert _row().config["count"] == config["count"]
    assert plugin_manager.get_plugin(SINGLE_ID) is None


@pytest.mark.usefixtures("backup_dir")
def test_a_restore_gives_up_on_a_shutdown_that_hangs(test_client, refusing, monkeypatch):
    _run(_add(SinglePlugin, SINGLE_ID))

    async def hang(self):
        await asyncio.sleep(60)

    monkeypatch.setattr(SinglePlugin, "cleanup", hang)
    monkeypatch.setattr("app.plugins.manager.PLUGIN_STOP_TIMEOUT", 0.05)

    with ThreadPoolExecutor(max_workers=1) as pool:
        restore = pool.submit(_restore, test_client, {**STORED, "count": BAD})
        assert restore.result(timeout=20)["warnings"]
    assert _row().enabled is False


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


def test_a_calendar_is_switched_off_with_the_same_settings_when_the_plugin_fails(
    feed, failing, put
):
    from app.plugins.loader import plugin_loader

    given = failing(plugin_loader.get_plugin_class("ical"))
    body = {
        "id": "order-ical",
        "type": "ical",
        "name": "My name",
        "ical_url": "",
        "color": "#111111",
        "show_time": True,
        "enabled": False,
    }

    response = put(body, "/api/calendar/sources/order-ical")()

    assert response.status_code == 200, response.text
    assert given == []
    assert _calendar_row().enabled is False
