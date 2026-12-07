"""Display variants over the API: each instance gets the schema its config picks (calvin-ze3p)."""

from typing import Any

import pytest

from app.plugins.definitions import PluginMetadata
from app.plugins.loader import plugin_loader
from app.plugins.protocols import ServicePlugin
from app.plugins.sdk.schema import select_field

pytestmark = [pytest.mark.integration, pytest.mark.no_admin_login]

TYPE_ID = "fake-variants"


class FakeVariantPlugin(ServicePlugin):
    metadata = PluginMetadata(
        type_id=TYPE_ID,
        name="Fake variants",
        instance_config_schema={
            "layout": select_field("Layout", [("cards", "Cards"), ("spotlight", "Spotlight")]),
        },
        display_schema={
            "variant_key": "layout",
            "default_variant": "cards",
            "variants": {
                "cards": {"kind": "card-grid", "data_path": "$.days"},
                "spotlight": {"kind": "spotlight", "hero": {"path": "$.hero"}},
            },
        },
    )

    async def fetch(self, start_date=None, end_date=None):
        return {}


@pytest.fixture
async def variant_instances(test_client):
    from app.models.db_models import PluginDB

    plugin_loader._types[TYPE_ID] = FakeVariantPlugin
    rows: list[Any] = []
    for plugin_id, config in [
        ("fv-cards", {"layout": "cards"}),
        ("fv-spot", {"layout": "spotlight"}),
        ("fv-unset", {}),
    ]:
        rows.append(
            await PluginDB.objects.create(
                id=plugin_id,
                type_id=TYPE_ID,
                plugin_type="service",
                name=plugin_id,
                enabled=True,
                config=config,
            )
        )
    yield rows
    for row in rows:
        await row.delete()
    plugin_loader._types.pop(TYPE_ID, None)


async def test_each_instance_reports_the_schema_its_setting_picks(test_client, variant_instances):
    response = test_client.get(f"/api/plugins/{TYPE_ID}/instances")
    assert response.status_code == 200, response.text
    kinds = {i["id"]: i["display_schema"]["kind"] for i in response.json()["instances"]}
    assert kinds == {"fv-cards": "card-grid", "fv-spot": "spotlight", "fv-unset": "card-grid"}


async def test_the_plugin_reports_its_default_variant(test_client, variant_instances):
    response = test_client.get(f"/api/plugins/{TYPE_ID}")
    assert response.status_code == 200, response.text
    schema = response.json()["display_schema"]
    assert schema == {"kind": "card-grid", "data_path": "$.days"}
    assert "variant_key" not in response.text
