"""Secret config values never reach the frontend and survive an edit (audit S4, calvin-ua2).

The instance list used to return ``s***t``; the edit form loaded that and PUT
merged it verbatim, so the first edit or rename broke every stored credential.
"""

import asyncio

import pytest

from app.models.db_models import PluginDB
from app.plugins.base import PluginType
from app.plugins.definitions import PluginMetadata
from app.plugins.loader import plugin_loader
from app.plugins.protocols import ServicePlugin

TYPE_ID = "secretdemo"
INSTANCE_ID = "secretdemo-1"
SECRET = "s3cr3t-value"
PIN = "4321"


class SecretDemoPlugin(ServicePlugin):
    metadata = PluginMetadata(
        type_id=TYPE_ID,
        name="Secret Demo",
        instance_config_schema={
            "url": {"type": "string", "default": ""},
            "api_key": {"type": "password", "default": ""},
            "pin": {"type": "string", "default": "", "ui": {"component": "password"}},
            # Not a well-known secret name and not a password field: a plain value.
            "token_count": {"type": "integer", "default": 5},
        },
    )

    tested_with: list = []

    @classmethod
    async def test_connection(cls, config):
        cls.tested_with.append(dict(config))
        return {"success": config.get("api_key") == SECRET, "message": "checked"}

    async def fetch(self, start_date=None, end_date=None):
        return {}


def _run(coro):
    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


@pytest.fixture
def secret_instance(test_client, monkeypatch):
    monkeypatch.setitem(plugin_loader._types, TYPE_ID, SecretDemoPlugin)

    async def create():
        await PluginDB.objects.create(
            id=INSTANCE_ID,
            type_id=TYPE_ID,
            plugin_type=PluginType.SERVICE.value,
            name="Demo",
            enabled=False,
            config={"url": "http://demo.local", "api_key": SECRET, "pin": PIN, "token_count": 7},
        )

    _run(create())
    yield INSTANCE_ID


def _stored_config():
    async def get():
        return (await PluginDB.objects.get(id=INSTANCE_ID)).config

    return _run(get())


def _listed_instance(test_client):
    response = test_client.get(f"/api/plugins/{TYPE_ID}/instances")
    assert response.status_code == 200
    assert SECRET not in response.text
    assert PIN not in response.text
    (instance,) = response.json()["instances"]
    return instance


def test_list_returns_blank_secrets_with_has_value(test_client, secret_instance):
    instance = _listed_instance(test_client)

    assert instance["config"]["api_key"] == ""
    assert instance["config"]["pin"] == ""
    assert instance["config"]["url"] == "http://demo.local"
    assert instance["config"]["token_count"] == 7
    assert instance["has_value"] == {"api_key": True, "pin": True}


def test_edit_round_trip_keeps_secret(test_client, secret_instance):
    """Load the instance as the edit form does, rename it, save it back."""
    instance = _listed_instance(test_client)

    response = test_client.put(
        f"/api/plugins/instances/{INSTANCE_ID}",
        json={"name": "Renamed", "config": instance["config"], "enabled": False},
    )

    assert response.status_code == 200
    assert SECRET not in response.text
    stored = _stored_config()
    assert stored["api_key"] == SECRET
    assert stored["pin"] == PIN
    assert response.json()["instance"]["has_value"]["api_key"] is True


@pytest.mark.parametrize("masked", ["s***e", "***", None])
def test_put_ignores_masked_or_null_secret(test_client, secret_instance, masked):
    response = test_client.put(
        f"/api/plugins/instances/{INSTANCE_ID}", json={"config": {"api_key": masked}}
    )

    assert response.status_code == 200
    assert _stored_config()["api_key"] == SECRET


def test_put_with_new_secret_replaces_it(test_client, secret_instance):
    response = test_client.put(
        f"/api/plugins/instances/{INSTANCE_ID}", json={"config": {"api_key": "rotated"}}
    )

    assert response.status_code == 200
    assert _stored_config()["api_key"] == "rotated"
    assert "rotated" not in response.text


def test_test_connection_fills_blank_secret_from_instance(test_client, secret_instance):
    instance = _listed_instance(test_client)

    response = test_client.post(
        f"/api/plugins/{TYPE_ID}/test",
        params={"instance_id": INSTANCE_ID},
        json=instance["config"],
    )

    assert response.status_code == 200
    assert response.json()["success"] is True


@pytest.fixture
def secret_type_config(test_client, monkeypatch):
    import json

    from app.services.config_service import config_service

    monkeypatch.setitem(plugin_loader._types, TYPE_ID, SecretDemoPlugin)
    _run(
        config_service.set_value(
            f"plugin_{TYPE_ID}_config", json.dumps({"url": "http://demo.local", "api_key": SECRET})
        )
    )

    def stored():
        return json.loads(_run(config_service.get_value(f"plugin_{TYPE_ID}_config")))

    return stored


def test_type_config_get_returns_blank_secret(test_client, secret_type_config):
    response = test_client.get(f"/api/plugins/{TYPE_ID}/config")

    assert response.status_code == 200
    assert SECRET not in response.text
    assert response.json()["api_key"] == ""
    assert response.json()["url"] == "http://demo.local"


@pytest.mark.parametrize("sent", ["", "s***e"])
def test_type_config_put_keeps_secret_sent_back_blank(test_client, secret_type_config, sent):
    response = test_client.put(
        f"/api/plugins/{TYPE_ID}/config",
        json={"config": {"url": "http://demo.local", "api_key": sent}},
    )

    assert response.status_code == 200
    assert SECRET not in response.text
    assert secret_type_config() == {"url": "http://demo.local", "api_key": SECRET}


def test_test_connection_fills_blank_secret_from_type_config(test_client, secret_type_config):
    response = test_client.post(
        f"/api/plugins/{TYPE_ID}/test", json={"url": "http://demo.local", "api_key": ""}
    )

    assert response.status_code == 200
    assert response.json()["success"] is True


# A stored secret must only ever go back to the endpoint it was stored for.
# Otherwise one request naming another URL makes Calvin send it there.


def test_test_connection_refuses_stored_secret_for_changed_url(test_client, secret_instance):
    SecretDemoPlugin.tested_with.clear()

    response = test_client.post(
        f"/api/plugins/{TYPE_ID}/test",
        params={"instance_id": INSTANCE_ID},
        json={"url": "http://attacker.example:18766", "api_key": ""},
    )

    assert response.status_code == 400
    assert "api_key" in response.json()["detail"]
    assert all(c.get("api_key") != SECRET for c in SecretDemoPlugin.tested_with)


def test_test_connection_refuses_stored_type_secret_for_changed_url(
    test_client, secret_type_config
):
    SecretDemoPlugin.tested_with.clear()

    response = test_client.post(
        f"/api/plugins/{TYPE_ID}/test", json={"url": "http://attacker.example", "api_key": ""}
    )

    assert response.status_code == 400
    assert all(c.get("api_key") != SECRET for c in SecretDemoPlugin.tested_with)


def test_test_connection_with_changed_url_and_new_secret_works(test_client, secret_instance):
    response = test_client.post(
        f"/api/plugins/{TYPE_ID}/test",
        params={"instance_id": INSTANCE_ID},
        json={"url": "http://elsewhere.example", "api_key": SECRET, "pin": PIN},
    )

    assert response.status_code == 200
    assert response.json()["success"] is True


def test_put_refuses_changed_url_with_blank_secret(test_client, secret_instance):
    response = test_client.put(
        f"/api/plugins/instances/{INSTANCE_ID}",
        json={"config": {"url": "http://attacker.example", "api_key": "", "pin": ""}},
    )

    assert response.status_code == 400
    stored = _stored_config()
    assert stored["url"] == "http://demo.local"
    assert stored["api_key"] == SECRET


def test_put_changed_url_with_new_secrets_is_saved(test_client, secret_instance):
    response = test_client.put(
        f"/api/plugins/instances/{INSTANCE_ID}",
        json={"config": {"url": "http://new.example", "api_key": "fresh", "pin": "9999"}},
    )

    assert response.status_code == 200
    stored = _stored_config()
    assert stored["url"] == "http://new.example"
    assert stored["api_key"] == "fresh"


def test_put_unchanged_url_with_blank_secret_still_keeps_it(test_client, secret_instance):
    """The normal edit (rename, other fields) keeps working."""
    response = test_client.put(
        f"/api/plugins/instances/{INSTANCE_ID}",
        json={"config": {"url": "http://demo.local", "api_key": "", "token_count": 9}},
    )

    assert response.status_code == 200
    assert _stored_config()["api_key"] == SECRET
    assert _stored_config()["token_count"] == 9


def test_type_config_put_refuses_changed_url_with_blank_secret(test_client, secret_type_config):
    response = test_client.put(
        f"/api/plugins/{TYPE_ID}/config",
        json={"config": {"url": "http://attacker.example", "api_key": ""}},
    )

    assert response.status_code == 400
    assert secret_type_config()["api_key"] == SECRET


def test_ical_instance_list_hides_feed_url(test_client):
    """The S5 credential must not be readable via the instances endpoint either."""
    feed = "https://calendar.example.com/feed/calendar.ics?token=PRIVATEFEEDTOKEN"

    async def create():
        await PluginDB.objects.create(
            id="ical-hidden-1",
            type_id="ical",
            plugin_type=PluginType.CALENDAR.value,
            name="Private",
            enabled=False,
            config={"ical_url": feed},
        )

    _run(create())

    response = test_client.get("/api/plugins/ical/instances")

    assert response.status_code == 200
    assert "PRIVATEFEEDTOKEN" not in response.text
    (instance,) = [i for i in response.json()["instances"] if i["id"] == "ical-hidden-1"]
    assert instance["config"]["ical_url"] == ""
    assert instance["has_value"]["ical_url"] is True


# The well-known-name rule and the schema add up: a schema can mark more keys
# secret, never fewer.

PLAIN_TYPE_ID = "plainkeydemo"


@pytest.fixture
def plain_key_type(test_client, monkeypatch):
    """A plugin type whose schema types a well-known secret name as a string."""

    class PlainKeyPlugin(ServicePlugin):
        metadata = PluginMetadata(
            type_id=PLAIN_TYPE_ID,
            name="Plain Key Demo",
            instance_config_schema={
                "api_key": {"type": "string", "default": "", "ui": {"component": "input"}},
                "count": {"type": "integer", "default": 5},
            },
        )

        async def fetch(self, start_date=None, end_date=None):
            return {}

    monkeypatch.setitem(plugin_loader._types, PLAIN_TYPE_ID, PlainKeyPlugin)


@pytest.fixture
def plain_key_instance(plain_key_type):
    async def create():
        await PluginDB.objects.create(
            id="plainkeydemo-1",
            type_id=PLAIN_TYPE_ID,
            plugin_type=PluginType.SERVICE.value,
            name="Plain",
            enabled=False,
            config={"api_key": SECRET, "count": 7},
        )

    _run(create())


def test_well_known_name_is_blank_in_instances_whatever_its_type(test_client, plain_key_instance):
    response = test_client.get(f"/api/plugins/{PLAIN_TYPE_ID}/instances")

    assert response.status_code == 200
    assert SECRET not in response.text
    (instance,) = response.json()["instances"]
    assert instance["config"] == {"api_key": "", "count": 7}
    assert instance["has_value"] == {"api_key": True}


def test_well_known_name_is_blank_in_type_config_whatever_its_type(test_client, plain_key_type):
    import json

    from app.services.config_service import config_service

    _run(
        config_service.set_value(
            f"plugin_{PLAIN_TYPE_ID}_config", json.dumps({"api_key": SECRET, "count": 7})
        )
    )

    response = test_client.get(f"/api/plugins/{PLAIN_TYPE_ID}/config")

    assert response.status_code == 200
    assert SECRET not in response.text
    assert response.json()["api_key"] == ""
    assert response.json()["count"] == 7


def test_well_known_name_survives_an_edit_round_trip(test_client, plain_key_instance):
    (instance,) = test_client.get(f"/api/plugins/{PLAIN_TYPE_ID}/instances").json()["instances"]

    response = test_client.put(
        "/api/plugins/instances/plainkeydemo-1",
        json={"config": {**instance["config"], "count": 9}},
    )

    assert response.status_code == 200
    assert SECRET not in response.text

    async def stored():
        return (await PluginDB.objects.get(id="plainkeydemo-1")).config

    assert _run(stored()) == {"api_key": SECRET, "count": 9}


# A plugin type's saved settings are config rows. The config answers leave those
# rows out; GET /api/plugins/{id}/config serves them, with secrets blank.

COMMON_TYPE_ID = "commonkeydemo"
COMMON_ROW = f"plugin_{COMMON_TYPE_ID}_config"
CATALOG_REPO = "https://github.com/example/addons"


@pytest.fixture(params=["password", "string"])
def common_secret(request, test_client, monkeypatch):
    """Saved type settings with a secret, typed as a password and as plain text."""
    import json

    from app.services.config_service import config_service

    class CommonKeyPlugin(ServicePlugin):
        metadata = PluginMetadata(
            type_id=COMMON_TYPE_ID,
            name="Common Key Demo",
            common_config_schema={"api_key": {"type": request.param, "default": ""}},
        )

        async def fetch(self, start_date=None, end_date=None):
            return {}

    monkeypatch.setitem(plugin_loader._types, COMMON_TYPE_ID, CommonKeyPlugin)
    _run(config_service.set_value(COMMON_ROW, json.dumps({"api_key": SECRET})))
    _run(config_service.set_value("plugin_catalog_repo", CATALOG_REPO))


@pytest.mark.no_admin_login
def test_config_answers_leave_out_plugin_type_settings(test_client, common_secret):
    assert test_client.get("/api/backup/files").status_code == 401  # signed out

    for response in (
        test_client.get("/api/config"),
        test_client.post("/api/config", json={"regionsLocked": True}),
        test_client.get("/api/kiosks/kitchen/config", params={"khost": "kitchen"}),
    ):
        assert response.status_code == 200, response.url
        assert SECRET not in response.text, response.url
        assert COMMON_ROW not in response.json(), response.url
        # Only the settings rows go; a household key that starts alike stays.
        assert response.json()["plugin_catalog_repo"] == CATALOG_REPO, response.url


@pytest.mark.no_admin_login
def test_other_public_answers_hold_no_plugin_type_secret(test_client, common_secret):
    # A screen is registered by its first poll, so its own answers exist.
    test_client.get("/api/kiosks/kitchen/config", params={"khost": "kitchen"})

    for path in (
        "/api/kiosks",
        "/api/kiosks/kitchen/overrides",
        "/api/plugins",
        f"/api/plugins/{COMMON_TYPE_ID}",
        f"/api/plugins/{COMMON_TYPE_ID}/config",
        f"/api/plugins/{COMMON_TYPE_ID}/instances",
    ):
        response = test_client.get(path)
        assert response.status_code == 200, path
        assert SECRET not in response.text, path

    # The page is 404 where the frontend is not built.
    assert SECRET not in test_client.get("/").text
