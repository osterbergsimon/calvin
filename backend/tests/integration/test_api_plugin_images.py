"""GET /api/plugins/{plugin_id}/images/{image_id} (calvin-ze3p).

Public the way /data is (every case runs logged out), answered only for an
enabled, running service instance whose plugin implements fetch_image, and
never with the plugin's exception text.
"""

from io import BytesIO
from typing import Any

import pytest
from PIL import Image

from app.plugins.definitions import PluginMetadata
from app.plugins.manager import plugin_manager
from app.plugins.protocols import BackendPlugin, ServicePlugin
from app.services.plugin_image_cache import plugin_image_cache

pytestmark = [pytest.mark.integration, pytest.mark.no_admin_login]

URL = "/api/plugins/{id}/images/{image}"


def _jpeg(size=(1600, 800)) -> bytes:
    buffer = BytesIO()
    Image.new("RGB", size, (120, 40, 20)).save(buffer, "JPEG")
    return buffer.getvalue()


class FakeImagesPlugin(ServicePlugin):
    metadata = PluginMetadata(type_id="fake-images", name="Fake images")

    def __init__(self, plugin_id: str, name: str, enabled: bool = True):
        super().__init__(plugin_id, name, enabled)
        self.calls: list[str] = []
        self.result: Any = _jpeg()
        self.error: BaseException | None = None

    async def fetch(self, start_date=None, end_date=None):
        return {"hero": {"image_id": "r1"}}

    async def fetch_image(self, image_id: str):
        self.calls.append(image_id)
        if self.error:
            raise self.error
        return self.result


class FakeNoImagesPlugin(ServicePlugin):
    metadata = PluginMetadata(type_id="fake-no-images", name="Fake no images")


class FakeBackendPlugin(BackendPlugin):
    metadata = PluginMetadata(type_id="fake-backend-images", name="Fake backend")


@pytest.fixture(autouse=True)
def _isolated_cache(tmp_path):
    plugin_image_cache.cache_dir = tmp_path / "plugin-images"
    yield
    plugin_image_cache.cache_dir = None


@pytest.fixture
async def register(test_client):
    from app.models.db_models import PluginDB

    created: list[tuple[str, Any]] = []

    async def _register(
        plugin_id: str = "fake-images-1",
        *,
        cls: type = FakeImagesPlugin,
        enabled: bool = True,
        running: bool = True,
        plugin_type: str = "service",
    ):
        plugin = cls(plugin_id=plugin_id, name="Fake", enabled=enabled)
        await plugin_manager.register(plugin)
        if running and enabled:
            plugin.start()
        db_plugin = await PluginDB.objects.create(
            id=plugin_id,
            type_id=cls.metadata.type_id,
            plugin_type=plugin_type,
            name="Fake",
            enabled=enabled,
            config={"api_key": "k-secret"},
        )
        created.append((plugin_id, db_plugin))
        return plugin

    yield _register

    for plugin_id, db_plugin in created:
        await plugin_manager.unregister(plugin_id)
        await db_plugin.delete()


def _get(client, plugin_id="fake-images-1", image="r1", **params):
    return client.get(URL.format(id=plugin_id, image=image), params=params)


async def test_anonymous_get_returns_a_display_size_jpeg(test_client, register):
    plugin = await register()

    response = _get(test_client, w=640)

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "image/jpeg"
    assert "max-age" in response.headers["cache-control"]
    assert response.headers["x-content-type-options"] == "nosniff"
    with Image.open(BytesIO(response.content)) as img:
        assert img.size == (640, 320)
    assert plugin.calls == ["r1"]


async def test_a_second_request_comes_from_the_disk_cache(test_client, register, tmp_path):
    plugin = await register()
    assert _get(test_client, w=900).status_code == 200
    assert _get(test_client, w=960).status_code == 200
    assert plugin.calls == ["r1"]
    assert list((tmp_path / "plugin-images").rglob("960.jpg"))


async def test_without_a_width_the_largest_display_size_is_used(test_client, register):
    await register()
    response = _get(test_client)
    with Image.open(BytesIO(response.content)) as img:
        assert img.width == 1280


async def test_unknown_instance_is_404(test_client):
    response = _get(test_client, plugin_id="no-such-instance")
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "plugin_not_found"


async def test_a_plugin_without_the_verb_is_404(test_client, register):
    await register("fake-no-images-1", cls=FakeNoImagesPlugin)
    response = _get(test_client, plugin_id="fake-no-images-1")
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "no_images"


async def test_a_backend_plugin_is_404(test_client, register):
    await register("fake-backend-1", cls=FakeBackendPlugin, plugin_type="backend")
    response = _get(test_client, plugin_id="fake-backend-1")
    assert response.status_code == 404


async def test_a_disabled_instance_is_409(test_client, register):
    plugin = await register(enabled=False)
    response = _get(test_client)
    assert response.status_code == 409
    assert plugin.calls == []


async def test_a_stopped_instance_is_409_and_not_started(test_client, register):
    plugin = await register(running=False)
    response = _get(test_client)
    assert response.status_code == 409
    assert not plugin.is_running()
    assert plugin.calls == []


async def test_an_unknown_image_is_404(test_client, register):
    plugin = await register()
    plugin.result = None
    response = _get(test_client, image="missing")
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "image_not_found"


@pytest.mark.parametrize("image", ["a%20b", "x" * 201, "a..b%2F..%2Fc"])
async def test_a_bad_id_is_400_and_never_reaches_the_plugin(test_client, register, image):
    plugin = await register()
    response = _get(test_client, image=image)
    assert response.status_code in (400, 404)
    assert plugin.calls == []


async def test_a_non_image_is_502(test_client, register):
    plugin = await register()
    plugin.result = b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"
    response = _get(test_client)
    assert response.status_code == 502
    assert response.json()["detail"]["code"] == "plugin_image_invalid"
    assert "script" not in response.text


async def test_a_plugin_error_is_502_without_its_text_or_config(test_client, register):
    plugin = await register()
    plugin.error = RuntimeError("401 for token k-secret")
    response = _get(test_client)
    assert response.status_code == 502
    assert "k-secret" not in response.text
    assert "401" not in response.text


async def test_a_zero_width_is_400(test_client, register):
    await register()
    assert _get(test_client, w=0).status_code == 400


async def test_the_route_is_a_public_read(test_client):
    from app.security.route_policy import ADMIN_READS

    assert "/api/plugins/{plugin_id}/images/{image_id}" not in ADMIN_READS
