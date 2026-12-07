"""The plugin image cache: id and width rules, the byte check, limits, expiry (calvin-ze3p)."""

import asyncio
import os
import time
from io import BytesIO

import pytest
from PIL import Image

from app.config import settings
from app.services.plugin_image_cache import (
    PluginImageCache,
    PluginImageError,
    display_width,
    sniff_image_type,
)


def _image(size=(2000, 1000), fmt="JPEG", mode="RGB") -> bytes:
    buffer = BytesIO()
    Image.new(mode, size, (30, 90, 60) if mode == "RGB" else (30, 90, 60, 128)).save(buffer, fmt)
    return buffer.getvalue()


class FakePlugin:
    def __init__(self, result=None, error: BaseException | None = None, delay: float = 0):
        self.result = result
        self.error = error
        self.delay = delay
        self.calls: list[str] = []

    async def fetch_image(self, image_id):
        self.calls.append(image_id)
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.error:
            raise self.error
        return self.result


@pytest.fixture
def cache(tmp_path):
    return PluginImageCache(cache_dir=tmp_path / "plugin-images", max_bytes=50 * 1024 * 1024)


def test_default_dir_is_under_the_data_dirs_image_cache():
    assert PluginImageCache().cache_dir == settings.image_cache_dir / "plugin-images"
    assert PluginImageCache().cache_dir.is_absolute()


@pytest.mark.parametrize(
    ("asked", "bucket"),
    [(None, 1280), (1, 640), (640, 640), (641, 960), (1280, 1280), (9999, 1280)],
)
def test_widths_round_up_to_a_display_bucket(asked, bucket):
    assert display_width(asked) == bucket


@pytest.mark.parametrize("asked", [0, -5])
def test_a_non_positive_width_is_refused(asked):
    with pytest.raises(ValueError):
        display_width(asked)


@pytest.mark.parametrize(
    ("data", "kind"),
    [
        (_image(fmt="JPEG"), "jpeg"),
        (_image(fmt="PNG"), "png"),
        (_image(fmt="GIF"), "gif"),
        (_image(fmt="WEBP"), "webp"),
        (b"<svg xmlns='http://www.w3.org/2000/svg'><script>x</script></svg>", None),
        (b"<!doctype html><html>", None),
        (_image(fmt="BMP"), None),
        (b"", None),
    ],
)
def test_only_raster_web_images_pass_the_byte_check(data, kind):
    assert sniff_image_type(data) == kind


async def test_an_image_is_scaled_to_display_size_and_cached(cache):
    plugin = FakePlugin(_image())
    content, ext = await cache.get(plugin, "inst", "abc", 640)
    assert ext == "jpg"
    with Image.open(BytesIO(content)) as img:
        assert img.size == (640, 320)
    again, _ = await cache.get(plugin, "inst", "abc", 600)
    assert again == content
    assert plugin.calls == ["abc"]
    assert list(cache.cache_dir.rglob("640.jpg"))


async def test_a_small_image_is_never_upscaled(cache):
    content, _ = await cache.get(FakePlugin(_image((300, 200))), "inst", "small", 1280)
    with Image.open(BytesIO(content)) as img:
        assert img.size == (300, 200)


async def test_alpha_stays_png(cache):
    _, ext = await cache.get(FakePlugin(_image(fmt="PNG", mode="RGBA")), "inst", "a", 640)
    assert ext == "png"


async def test_instances_never_share_an_image(cache):
    plugin = FakePlugin(_image())
    await cache.get(plugin, "inst-1", "same", 640)
    await cache.get(plugin, "inst-2", "same", 640)
    assert plugin.calls == ["same", "same"]


async def test_an_expired_image_is_fetched_again(tmp_path):
    cache = PluginImageCache(cache_dir=tmp_path / "c", max_bytes=10**8, ttl_seconds=60)
    plugin = FakePlugin(_image())
    await cache.get(plugin, "inst", "old", 640)
    for path in cache.cache_dir.rglob("*.jpg"):
        past = time.time() - 120
        os.utime(path, (past, past))
    await cache.get(plugin, "inst", "old", 640)
    assert plugin.calls == ["old", "old"]
    # Refetched and rewritten: fresh again.
    await cache.get(plugin, "inst", "old", 640)
    assert plugin.calls == ["old", "old"]


@pytest.mark.parametrize(
    "image_id", ["", "a/b", "../etc", "a b", "x" * 201, "é", "a\nb", "a?b", "a%2Fb"]
)
async def test_bad_ids_are_refused_before_the_plugin_is_called(cache, image_id):
    plugin = FakePlugin(_image())
    with pytest.raises(PluginImageError) as err:
        await cache.get(plugin, "inst", image_id, 640)
    assert err.value.status == 400
    assert plugin.calls == []


async def test_a_good_id_shape_is_accepted(cache):
    plugin = FakePlugin(_image())
    await cache.get(plugin, "inst", "Recipe-1_2.v3:min~x", 640)
    assert plugin.calls == ["Recipe-1_2.v3:min~x"]


async def test_a_zero_width_is_a_400(cache):
    with pytest.raises(PluginImageError) as err:
        await cache.get(FakePlugin(_image()), "inst", "a", 0)
    assert err.value.status == 400


async def test_none_is_not_found(cache):
    with pytest.raises(PluginImageError) as err:
        await cache.get(FakePlugin(None), "inst", "a", 640)
    assert (err.value.status, err.value.code) == (404, "image_not_found")


@pytest.mark.parametrize(
    "result",
    [
        b"<svg xmlns='http://www.w3.org/2000/svg'/>",
        b"not an image at all",
        "a string",
        {"url": "x"},
        b"\xff\xd8\xff" + b"\x00" * 64,  # a JPEG header on garbage
    ],
)
async def test_anything_but_a_raster_image_is_refused(cache, result):
    with pytest.raises(PluginImageError) as err:
        await cache.get(FakePlugin(result), "inst", "a", 640)
    assert (err.value.status, err.value.code) == (502, "plugin_image_invalid")
    assert not list(cache.cache_dir.rglob("*.jpg"))


async def test_an_image_over_the_size_limit_is_refused(cache, monkeypatch):
    monkeypatch.setattr(settings, "plugin_image_max_item_mb", 1)
    big = b"\xff\xd8\xff" + b"\x00" * (1024 * 1024)
    with pytest.raises(PluginImageError) as err:
        await cache.get(FakePlugin(big), "inst", "a", 640)
    assert (err.value.status, err.value.code) == (502, "plugin_image_too_large")


async def test_a_plugin_error_is_a_502_without_its_text(cache):
    with pytest.raises(PluginImageError) as err:
        await cache.get(FakePlugin(error=RuntimeError("token=secret")), "inst", "a", 640)
    assert err.value.status == 502
    assert "secret" not in err.value.message


async def test_a_slow_plugin_times_out(cache, monkeypatch):
    from app.services import plugin_image_cache as module

    monkeypatch.setattr(module, "FETCH_TIMEOUT_S", 0.05)
    with pytest.raises(PluginImageError) as err:
        await cache.get(FakePlugin(_image(), delay=1), "inst", "a", 640)
    assert err.value.status == 504


async def test_the_cache_stays_under_its_cap(tmp_path):
    cache = PluginImageCache(cache_dir=tmp_path / "c", max_bytes=1)
    plugin = FakePlugin(_image())
    await cache.get(plugin, "inst", "one", 640)
    await cache.get(plugin, "inst", "two", 640)
    # Only the newest survives a 1-byte cap.
    assert len(list(cache.cache_dir.rglob("*.jpg"))) == 1
