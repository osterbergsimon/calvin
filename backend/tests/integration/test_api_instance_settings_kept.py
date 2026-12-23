"""A request changes only the settings it carries, on every path that saves an instance.

Names, states and settings a request leaves out stay as stored, and a blank
secret means "unchanged" (calvin-0djj).
"""

import asyncio
import json

import pytest

from app.models.db_models import PluginDB, PluginTypeDB
from app.plugins.base import PluginType
from app.plugins.definitions import PluginMetadata
from app.plugins.loader import plugin_loader
from app.plugins.manager import plugin_manager
from app.plugins.protocols import ServicePlugin
from app.services.config_service import config_service

KEY = "stored-key"
SCHEMA = {
    "url": {"type": "string", "default": ""},
    "api_key": {"type": "password", "default": ""},
    "count": {"type": "integer", "default": 5},
}
STORED = {"url": "http://demo.local", "api_key": KEY, "count": 3, "extra": "kept"}

SINGLE = "keepsingle"
SINGLE_ID = "keepsingle-instance"
MULTI = "keepmulti"
MULTI_ID = "keepmulti-1"


class SinglePlugin(ServicePlugin):
    metadata = PluginMetadata(
        type_id=SINGLE,
        name="Keep Single",
        supports_multiple_instances=False,
        fixed_instance_id=SINGLE_ID,
        instance_config_schema=SCHEMA,
    )

    async def fetch(self, start_date=None, end_date=None):
        return {}


class NeedsKeyPlugin(SinglePlugin):
    """The single-instance plugin, refusing settings without a key."""

    metadata = SinglePlugin.metadata.model_copy(
        update={
            "instance_config_schema": {
                **SCHEMA,
                "api_key": {**SCHEMA["api_key"], "ui": {"validation": {"required": True}}},
            }
        }
    )


class DefaultAddressPlugin(SinglePlugin):
    """The single-instance plugin, with an address of its own for a blank one."""

    metadata = SinglePlugin.metadata.model_copy(
        update={
            "instance_config_schema": {
                **SCHEMA,
                "url": {"type": "string", "default": "http://default.local"},
            }
        }
    )


class MultiPlugin(ServicePlugin):
    metadata = PluginMetadata(
        type_id=MULTI,
        name="Keep Multi",
        instance_identity=["url"],
        instance_config_schema=SCHEMA,
    )

    async def fetch(self, start_date=None, end_date=None):
        return {}


def _run(coro):
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


def _rows(type_id):
    return _run(PluginDB.objects.filter(type_id=type_id).all())


def _row(type_id=SINGLE):
    (row,) = _rows(type_id)
    return row


def _live_config(instance_id=SINGLE_ID):
    return plugin_manager.get_plugin(instance_id).get_config()


def _forget_live_instance(instance_id=SINGLE_ID):
    """What a restart does to an instance the host does not load again."""
    _run(plugin_manager.remove_plugin(instance_id))


async def _add(cls, instance_id, *, config=None, enabled=True, live=True):
    type_id = cls.metadata.type_id
    if not await PluginTypeDB.objects.get_or_none(type_id=type_id):
        await PluginTypeDB.objects.create(
            type_id=type_id, plugin_type="service", name=cls.metadata.name, enabled=True
        )
    await PluginDB.objects.create(
        id=instance_id,
        type_id=type_id,
        plugin_type=PluginType.SERVICE.value,
        name="My name",
        enabled=enabled,
        config=STORED if config is None else config,
        display_order=4,
    )
    if live:
        plugin = cls(instance_id, "My name", enabled)
        await plugin.configure(STORED if config is None else config)
        await plugin_manager.register(plugin)
        if enabled:
            await plugin_manager.start_plugin(instance_id)


@pytest.fixture
def types(test_client, monkeypatch):
    monkeypatch.setitem(plugin_loader._types, SINGLE, SinglePlugin)
    monkeypatch.setitem(plugin_loader._types, MULTI, MultiPlugin)
    yield
    for plugin in plugin_manager.get_plugins(enabled_only=False):
        if plugin.plugin_id.startswith(("keepsingle", "keepmulti")):
            _run(plugin_manager.remove_plugin(plugin.plugin_id))


@pytest.fixture
def single(types):
    _run(_add(SinglePlugin, SINGLE_ID))


@pytest.fixture
def multi(types):
    _run(_add(MultiPlugin, MULTI_ID))


def _switch(client, enabled, type_id=SINGLE):
    response = client.put(f"/api/plugins/{type_id}", json={"enabled": enabled})
    assert response.status_code == 200, response.text
    return response


# --- the plugin switch ------------------------------------------------------


@pytest.mark.parametrize("restart", [False, True], ids=["running", "restarted-while-off"])
def test_switching_off_and_on_brings_back_the_same_instance(test_client, single, restart):
    _switch(test_client, False)
    off = _row()
    assert off.config == STORED
    assert off.enabled is False
    if restart:
        _forget_live_instance()

    _switch(test_client, True)

    on = _row()
    assert (on.id, on.name, on.display_order) == (SINGLE_ID, "My name", 4)
    assert on.config == STORED
    assert on.enabled is True
    assert plugin_manager.get_plugin(SINGLE_ID).is_running()
    assert _live_config() == STORED


def test_switching_off_after_a_restart_keeps_the_row(test_client, types):
    _run(_add(SinglePlugin, SINGLE_ID, live=False))

    _switch(test_client, False)

    assert _row().config == STORED
    assert _row().enabled is False


def test_switching_on_keeps_settings_saved_while_the_plugin_starts(test_client, types, monkeypatch):
    _run(_add(SinglePlugin, SINGLE_ID, enabled=False, live=False))
    edited = {**STORED, "count": 8}

    async def edit_meanwhile(self):
        row = await PluginDB.objects.get(id=SINGLE_ID)
        row.config = edited
        await row.update()

    monkeypatch.setattr(SinglePlugin, "initialize", edit_meanwhile)

    _switch(test_client, True)

    assert _row().config == edited
    assert _row().enabled is True


def test_the_typed_config_route_switches_without_settings(test_client, single):
    response = test_client.put(f"/api/plugins/{SINGLE}/config", json={"enabled": False})

    assert response.status_code == 200
    assert _row().config == STORED


def test_switch_keeps_the_saved_type_settings(test_client, single):
    row = f"plugin_{SINGLE}_config"
    _run(config_service.set_value(row, json.dumps({"api_key": KEY, "count": 3})))

    _switch(test_client, False)
    _switch(test_client, True)

    assert json.loads(_run(config_service.get_value(row))) == {"api_key": KEY, "count": 3}


def test_switching_a_multi_instance_type_leaves_its_instances_alone(test_client, multi):
    _switch(test_client, False, MULTI)
    _switch(test_client, True, MULTI)

    row = _row(MULTI)  # and no second instance
    assert (row.id, row.name, row.config, row.enabled) == (MULTI_ID, "My name", STORED, True)


def test_switching_on_leaves_an_instance_with_incomplete_settings_off(
    test_client, types, monkeypatch
):
    monkeypatch.setitem(plugin_loader._types, SINGLE, NeedsKeyPlugin)
    _run(_add(NeedsKeyPlugin, SINGLE_ID, config={**STORED, "api_key": ""}, enabled=False))

    _switch(test_client, True)

    assert _row().enabled is False
    assert _row().config == {**STORED, "api_key": ""}


@pytest.mark.parametrize("how", ["type", "post"])
def test_settings_that_leave_a_required_one_empty_are_refused(test_client, types, monkeypatch, how):
    monkeypatch.setitem(plugin_loader._types, SINGLE, NeedsKeyPlugin)
    config = {**STORED, "api_key": ""}
    _run(_add(NeedsKeyPlugin, SINGLE_ID, config=config))

    if how == "type":
        response = test_client.put(f"/api/plugins/{SINGLE}", json={"count": 7})
    else:
        response = _post(test_client, SINGLE, {"count": 7}, name="X")

    assert response.status_code == 400
    assert (_row().config, _row().name) == (config, "My name")
    saved = _run(config_service.get_value(f"plugin_{SINGLE}_config"))
    assert json.loads(saved or "{}") == {}


def test_type_settings_that_make_no_instance_yet_are_kept(test_client, types, monkeypatch):
    monkeypatch.setitem(plugin_loader._types, SINGLE, NeedsKeyPlugin)

    response = test_client.put(f"/api/plugins/{SINGLE}", json={"enabled": True, "count": 7})

    assert response.status_code == 200
    assert _rows(SINGLE) == []
    saved = json.loads(_run(config_service.get_value(f"plugin_{SINGLE}_config")))
    assert saved == {"count": "7"}


def test_switching_on_creates_the_single_instance_when_there_is_none(test_client, types):
    _switch(test_client, True)

    assert _row().id == SINGLE_ID
    assert _row().config == {"url": "", "api_key": "", "count": 5}


# --- PUT of a plugin type ---------------------------------------------------


@pytest.mark.parametrize("blank", ["", None, "s***y"])
def test_type_put_changes_only_what_it_carries(test_client, single, blank):
    response = test_client.put(f"/api/plugins/{SINGLE}", json={"api_key": blank, "count": 9})

    assert response.status_code == 200
    assert KEY not in response.text
    row = _row()
    assert row.config == {**STORED, "count": 9}
    assert row.name == "My name"
    assert _live_config() == {**STORED, "count": 9}


def test_type_put_replaces_a_secret_it_carries(test_client, single):
    test_client.put(f"/api/plugins/{SINGLE}", json={"api_key": "new-key"})

    assert _row().config == {**STORED, "api_key": "new-key"}


def test_type_reorder_keeps_instance_and_type_settings(test_client, single):
    row = f"plugin_{SINGLE}_config"
    _run(config_service.set_value(row, json.dumps({"api_key": KEY, "count": 3})))

    response = test_client.put(f"/api/plugins/{SINGLE}", json={"display_order": "2"})

    assert response.status_code == 200
    assert _row().config == STORED
    assert json.loads(_run(config_service.get_value(row))) == {
        "api_key": KEY,
        "count": 3,
        "display_order": "2",
    }


@pytest.mark.parametrize("sent", [{"url": ""}, {"url": None, "api_key": ""}, {"url": "***"}])
@pytest.mark.parametrize("how", ["type", "post", "instance", "test"])
def test_a_blank_address_counts_as_the_default_one(test_client, types, monkeypatch, how, sent):
    monkeypatch.setitem(plugin_loader._types, SINGLE, DefaultAddressPlugin)
    _run(_add(DefaultAddressPlugin, SINGLE_ID))

    if how == "type":
        response = test_client.put(f"/api/plugins/{SINGLE}", json=sent)
    elif how == "post":
        response = _post(test_client, SINGLE, sent)
    elif how == "instance":
        response = test_client.put(f"/api/plugins/instances/{SINGLE_ID}", json={"config": sent})
    else:
        response = test_client.post(
            f"/api/plugins/{SINGLE}/test",
            params={"instance_id": SINGLE_ID},
            json={**sent, "api_key": ""},
        )

    assert response.status_code == 400
    assert "api_key" in response.json()["detail"]
    assert _row().config == STORED


def test_the_default_address_written_out_is_the_same_address(test_client, types, monkeypatch):
    monkeypatch.setitem(plugin_loader._types, SINGLE, DefaultAddressPlugin)
    _run(_add(DefaultAddressPlugin, SINGLE_ID, config={**STORED, "url": ""}))

    response = test_client.put(
        f"/api/plugins/{SINGLE}", json={"url": "http://default.local", "api_key": ""}
    )

    assert response.status_code == 200
    assert _row().config == {**STORED, "url": "http://default.local"}


def _save_type_config(type_id, config):
    _run(config_service.set_value(f"plugin_{type_id}_config", json.dumps(config)))


@pytest.mark.parametrize(
    ("type_url", "key"), [("http://older.local", ""), (STORED["url"], "type-key")]
)
def test_an_instance_takes_the_types_secret_only_for_the_same_address(
    test_client, types, type_url, key
):
    without_key = {k: v for k, v in STORED.items() if k != "api_key"}
    _run(_add(SinglePlugin, SINGLE_ID, config=without_key))
    _save_type_config(SINGLE, {"url": type_url, "api_key": "type-key"})

    response = test_client.put(f"/api/plugins/{SINGLE}", json={"api_key": "", "count": 2})

    assert response.status_code == 200
    assert _row().config == {**STORED, "api_key": key, "count": 2}


def test_a_new_instance_takes_the_types_secret_only_for_the_same_address(test_client, types):
    _save_type_config(SINGLE, {"url": "http://older.local", "api_key": "type-key"})

    response = test_client.put(f"/api/plugins/{SINGLE}", json={"api_key": "", "count": 2})

    assert response.status_code == 200
    assert _row().config == {"url": "", "api_key": "", "count": 2}


@pytest.mark.parametrize("body", [{"count": 7}, {"display_order": "2"}])
def test_type_put_without_a_state_leaves_a_paused_instance_off(test_client, types, body):
    _run(_add(SinglePlugin, SINGLE_ID, enabled=False))

    assert test_client.put(f"/api/plugins/{SINGLE}", json=body).status_code == 200

    settings = {k: v for k, v in body.items() if k in STORED}
    assert _row().enabled is False
    assert _row().config == {**STORED, **settings}
    assert not plugin_manager.get_plugin(SINGLE_ID).is_running()


def test_type_put_without_a_state_leaves_a_stopped_instance_stopped(test_client, single):
    assert test_client.post(f"/api/plugins/instances/{SINGLE_ID}/stop").status_code == 200

    assert test_client.put(f"/api/plugins/{SINGLE}", json={"count": 7}).status_code == 200

    assert _row().enabled is True
    assert not plugin_manager.get_plugin(SINGLE_ID).is_running()


@pytest.mark.parametrize("identity", [["url"], []], ids=["identity", "no-identity"])
def test_type_reorder_adds_no_instance(test_client, types, monkeypatch, identity):
    class Reordered(MultiPlugin):
        metadata = MultiPlugin.metadata.model_copy(update={"instance_identity": identity})

    monkeypatch.setitem(plugin_loader._types, MULTI, Reordered)
    _run(_add(Reordered, MULTI_ID))

    for place in ("2", "3"):
        response = test_client.put(f"/api/plugins/{MULTI}", json={"display_order": place})
        assert response.status_code == 200

    assert _row(MULTI).config == STORED  # the only row


def test_type_reorder_makes_no_single_instance(test_client, types):
    assert test_client.put(f"/api/plugins/{SINGLE}", json={"display_order": "2"}).status_code == 200

    assert _rows(SINGLE) == []


def test_type_put_uses_the_instances_own_secret_not_the_types(test_client, single):
    row = f"plugin_{SINGLE}_config"
    _run(config_service.set_value(row, json.dumps({"api_key": "type-key"})))

    test_client.put(f"/api/plugins/{SINGLE}", json={"api_key": "", "count": 9})

    assert _row().config["api_key"] == KEY
    assert json.loads(_run(config_service.get_value(row)))["api_key"] == "type-key"


def test_type_put_for_an_existing_multi_instance_keeps_its_secret(test_client, types):
    instance_id = MultiPlugin.instance_id_for(STORED)
    _run(_add(MultiPlugin, instance_id))
    type_config = {"url": STORED["url"], "api_key": "type-key"}
    _run(config_service.set_value(f"plugin_{MULTI}_config", json.dumps(type_config)))

    response = test_client.put(
        f"/api/plugins/{MULTI}", json={"url": STORED["url"], "api_key": "", "count": 9}
    )

    assert response.status_code == 200
    assert _row(MULTI).config == {**STORED, "count": 9}


@pytest.mark.parametrize("sent", [{"url": "http://other.local"}, {"url": "x", "api_key": ""}])
def test_type_put_with_another_address_asks_for_the_secret(test_client, single, sent):
    response = test_client.put(f"/api/plugins/{SINGLE}", json=sent)

    assert response.status_code == 400
    assert "api_key" in response.json()["detail"]
    assert _row().config == STORED
    assert _run(config_service.get_value(f"plugin_{SINGLE}_config")) is None


@pytest.mark.parametrize("url", ["http://demo.local/", "http://DEMO.local", "http://demo.local:80"])
def test_an_address_written_another_way_counts_as_another_one(test_client, single, url):
    response = test_client.put(f"/api/plugins/{SINGLE}", json={"url": url})

    assert response.status_code == 400
    assert _row().config == STORED


def test_type_put_asks_for_the_types_own_secret_for_another_address(test_client, single):
    row = f"plugin_{SINGLE}_config"
    saved = {"url": "http://older.local", "api_key": "type-key"}
    _run(config_service.set_value(row, json.dumps(saved)))

    response = test_client.put(f"/api/plugins/{SINGLE}", json={"url": STORED["url"], "api_key": ""})

    assert response.status_code == 400
    assert json.loads(_run(config_service.get_value(row))) == saved
    assert _row().config == STORED


# --- POST of an instance ----------------------------------------------------


def _post(client, type_id, config, name="My name"):
    return client.post(f"/api/plugins/{type_id}/instances", json={"name": name, "config": config})


@pytest.mark.parametrize("live", [True, False], ids=["loaded", "not-loaded"])
def test_post_over_the_single_instance_keeps_what_it_leaves_out(test_client, types, live):
    _run(_add(SinglePlugin, SINGLE_ID, live=live))

    response = _post(test_client, SINGLE, {"api_key": "", "count": 4}, name="New name")

    assert response.status_code == 200, response.text
    assert KEY not in response.text
    row = _row()
    assert row.config == {**STORED, "count": 4}
    assert (row.name, row.display_order) == ("New name", 4)
    assert _live_config() == {**STORED, "count": 4}


def test_post_with_another_address_asks_for_the_secret(test_client, single):
    response = _post(test_client, SINGLE, {"url": "http://other.local", "api_key": ""})

    assert response.status_code == 400
    assert "api_key" in response.json()["detail"]
    assert _row().config == STORED


def test_post_of_a_known_multi_instance_keeps_its_secret(test_client, types):
    _run(_add(MultiPlugin, MultiPlugin.instance_id_for(STORED)))

    response = _post(test_client, MULTI, {"url": STORED["url"], "api_key": "", "count": 4})

    assert response.status_code == 200
    assert _row(MULTI).config == {**STORED, "count": 4}


# --- PUT of an instance, rename and reorder ---------------------------------


@pytest.mark.parametrize(
    "body",
    [
        {"enabled": False},
        {"name": "Renamed"},
        {"name": "Renamed", "enabled": True, "config": {}},
        {"config": {"api_key": ""}},
    ],
)
@pytest.mark.parametrize("cls", [SinglePlugin, MultiPlugin])
def test_instance_put_without_settings_keeps_them(test_client, types, cls, body):
    _run(_add(cls, "keepmulti-put"))

    response = test_client.put("/api/plugins/instances/keepmulti-put", json=body)

    assert response.status_code == 200
    row = _row(cls.metadata.type_id)
    assert row.config == STORED
    assert row.name == body.get("name", "My name")


def test_instance_reorder_keeps_settings(test_client, multi):
    response = test_client.put(f"/api/plugins/{MULTI}/instances/order", json={MULTI_ID: 1})

    assert response.json()["updated"] == 1
    assert _row(MULTI).config == STORED
    assert _row(MULTI).display_order == 1


# --- clearing a secret ------------------------------------------------------


def test_removing_and_adding_again_clears_the_secret(test_client, single):
    assert test_client.delete(f"/api/plugins/instances/{SINGLE_ID}").status_code == 200

    response = _post(test_client, SINGLE, {"url": STORED["url"], "api_key": ""})

    assert response.status_code == 200
    assert _row().config["api_key"] == ""


# --- restore ----------------------------------------------------------------


@pytest.fixture
def backup_dir(tmp_path, monkeypatch):
    """Keep the safety backup a restore makes out of the data dir."""
    from app.config import settings

    monkeypatch.setattr(settings, "backup_dir", tmp_path)


def _restore(client, config, *, mode="replace", instance_id=SINGLE_ID, type_config=None):
    rows = []
    if type_config is not None:
        value = json.dumps(type_config)
        rows = [{"key": f"plugin_{SINGLE}_config", "value": value, "value_type": "string"}]
    instance = {
        "id": instance_id,
        "type_id": SINGLE,
        "plugin_type": "service",
        "name": "My name",
        "enabled": True,
        "config": config,
        "display_order": 4,
    }
    document = {
        "format": "calvin-backup",
        "format_version": 1,
        "data": {"config": rows, "plugin_instances": [instance]},
    }
    response = client.post(
        "/api/backup/restore",
        files={"file": ("seed.json", json.dumps(document).encode(), "application/json")},
        data={"mode": mode},
    )
    assert response.status_code == 200, response.text
    return response.json()


# "replace" removes instances the backup does not list, so another id is a merge case.
@pytest.mark.parametrize(
    ("mode", "instance_id"),
    [("merge", SINGLE_ID), ("replace", SINGLE_ID), ("merge", "old-id")],
)
@pytest.mark.parametrize("live", [True, False], ids=["loaded", "not-loaded"])
@pytest.mark.usefixtures("backup_dir")
def test_restore_with_a_blank_secret_keeps_the_stored_one(
    test_client, types, mode, instance_id, live
):
    _run(_add(SinglePlugin, SINGLE_ID, live=live))

    _restore(
        test_client,
        {"url": STORED["url"], "api_key": "", "count": 8},
        mode=mode,
        instance_id=instance_id,
    )

    # The backup holds the whole instance, so settings it does not list go.
    assert _row().config == {"url": STORED["url"], "api_key": KEY, "count": 8}
    assert _row().enabled is True


@pytest.mark.parametrize("url", ["http://demo.local", "http://other.local"])
@pytest.mark.usefixtures("backup_dir")
def test_restore_without_an_entry_for_the_secret_keeps_the_stored_one(test_client, single, url):
    row = f"plugin_{SINGLE}_config"
    _run(config_service.set_value(row, json.dumps(STORED)))
    backup = {"url": url, "count": 8}

    result = _restore(test_client, backup, type_config=backup)

    same = url == STORED["url"]
    assert _row().config == {**backup, "api_key": KEY if same else ""}
    assert _row().enabled is same
    assert result["needs_credentials"] == ([] if same else [SINGLE_ID])
    type_config = json.loads(_run(config_service.get_value(row)))
    assert type_config == ({**backup, "api_key": KEY} if same else backup)
    assert any("Keep Single" in warning for warning in result["warnings"]) is not same


@pytest.mark.usefixtures("backup_dir")
def test_restore_with_another_address_waits_for_the_secret(test_client, single):
    result = _restore(test_client, {"url": "http://other.local", "api_key": "", "count": 8})

    assert result["needs_credentials"] == [SINGLE_ID]
    assert _row().enabled is False
    assert _row().config == {"url": "http://other.local", "api_key": "", "count": 8}


@pytest.mark.parametrize("mode", ["merge", "replace"])
@pytest.mark.usefixtures("backup_dir")
def test_restore_with_a_blank_type_secret_keeps_the_stored_one(test_client, single, mode):
    row = f"plugin_{SINGLE}_config"
    _run(config_service.set_value(row, json.dumps({"api_key": KEY, "count": 3})))

    _restore(test_client, STORED, mode=mode, type_config={"api_key": "", "count": 8})

    assert json.loads(_run(config_service.get_value(row))) == {"api_key": KEY, "count": 8}


def _upload(client, content, name="backup.json", mode="replace"):
    response = client.post(
        "/api/backup/restore",
        files={"file": (name, content, "application/octet-stream")},
        data={"mode": mode},
    )
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.usefixtures("backup_dir")
def test_restore_without_an_address_waits_for_the_secret(test_client, types, monkeypatch):
    monkeypatch.setitem(plugin_loader._types, SINGLE, DefaultAddressPlugin)
    _run(_add(DefaultAddressPlugin, SINGLE_ID))

    result = _restore(test_client, {"api_key": "", "count": 8})

    assert result["needs_credentials"] == [SINGLE_ID]
    assert _row().enabled is False
    assert _row().config == {"url": "http://default.local", "api_key": "", "count": 8}


@pytest.mark.parametrize("same_address", [True, False], ids=["same", "other"])
@pytest.mark.parametrize("mode", ["merge", "replace"])
@pytest.mark.parametrize(
    ("cls", "instance_id"), [(SinglePlugin, SINGLE_ID), (MultiPlugin, MULTI_ID)]
)
@pytest.mark.usefixtures("backup_dir")
def test_restore_of_an_export_without_secrets(
    test_client, types, cls, instance_id, mode, same_address
):
    type_id = cls.metadata.type_id
    _run(_add(cls, instance_id))
    _save_type_config(type_id, {"url": STORED["url"], "api_key": KEY})
    export = test_client.get(
        "/api/backup/export", params={"include_secrets": False, "include_packages": False}
    )
    assert KEY.encode() not in export.content
    now = {
        **STORED,
        "url": STORED["url"] if same_address else "http://new.local",
        "api_key": "new-key",
    }
    changed = test_client.put(f"/api/plugins/instances/{instance_id}", json={"config": now})
    assert changed.status_code == 200
    _save_type_config(type_id, {"url": now["url"], "api_key": "new-key"})

    name = export.headers["content-disposition"].split("filename=")[-1].strip('"')
    result = _upload(test_client, export.content, name, mode)

    kept = "new-key" if same_address else ""
    row = _row(type_id)
    assert row.config == {**STORED, "api_key": kept}
    assert row.enabled is same_address
    assert (instance_id in result["needs_credentials"]) is not same_address
    type_config = json.loads(_run(config_service.get_value(f"plugin_{type_id}_config")))
    assert type_config == {"url": STORED["url"], "api_key": kept}
    assert any(cls.metadata.name in w for w in result["warnings"]) is not same_address


@pytest.mark.usefixtures("backup_dir")
def test_restore_of_type_settings_with_another_address_says_what_is_missing(test_client, single):
    _save_type_config(SINGLE, {"url": STORED["url"], "api_key": KEY})

    result = _restore(test_client, STORED, type_config={"url": "http://other.local", "api_key": ""})

    stored = json.loads(_run(config_service.get_value(f"plugin_{SINGLE}_config")))
    assert stored == {"url": "http://other.local", "api_key": ""}
    assert any("Keep Single" in warning for warning in result["warnings"])


def _fill(config, current, paths=()):
    from app.services.backup.secrets import fill_secrets

    return fill_secrets(SINGLE, config, current, set(paths))


@pytest.mark.parametrize("same_address", [True, False], ids=["same", "other"])
def test_a_secret_inside_a_list_stays_with_its_address(types, same_address):
    current = {"feeds": [{"url": "http://a.local", "token": "t"}], "count": 3}
    url = "http://a.local" if same_address else "http://b.local"
    backup = {"feeds": [{"url": url, "token": ""}], "count": 4}

    config, missing, moved = _fill(backup, current, ["feeds.0.token"])

    token = "t" if same_address else ""
    assert config == {"feeds": [{"url": url, "token": token}], "count": 4}
    assert missing == moved == (set() if same_address else {"feeds.0.token"})


@pytest.mark.parametrize("place", ["here", "there"])
def test_without_the_plugin_any_other_setting_may_be_the_address(test_client, place):
    # The type is not registered, so nothing says that "place" is the address.
    config, missing, _ = _fill({"place": place, "api_key": ""}, {"place": "here", "api_key": KEY})

    kept = place == "here"
    assert config == {"place": place, "api_key": KEY if kept else ""}
    assert missing == (set() if kept else {"api_key"})


@pytest.mark.parametrize("live", [True, False], ids=["loaded", "not-loaded"])
@pytest.mark.usefixtures("backup_dir")
def test_a_plugins_error_is_named_by_its_type_only(test_client, types, monkeypatch, live):
    from loguru import logger

    _run(_add(SinglePlugin, SINGLE_ID, live=live))

    async def refuse(self, config):
        raise ValueError(f"bad key {config['api_key']}")

    monkeypatch.setattr(SinglePlugin, "configure", refuse)
    lines = []
    sink = logger.add(lines.append, level="DEBUG", diagnose=False)
    try:
        result = _restore(test_client, STORED)
        assert _row().enabled is False
        put = test_client.put(f"/api/plugins/{SINGLE}", json={"count": 4, "enabled": True})
        post = _post(test_client, SINGLE, {"count": 4})
    finally:
        logger.remove(sink)

    assert any("ValueError" in warning for warning in result["warnings"])
    assert KEY not in json.dumps(result) + put.text + post.text
    assert any("ValueError" in line for line in lines)
    assert KEY not in "".join(lines)
