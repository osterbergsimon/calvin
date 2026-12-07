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


def _png_header_only(width: int, height: int, mode_bytes: bytes = b"\x08\x06") -> bytes:
    """A PNG whose IHDR claims ``width`` x ``height`` RGBA, with no real pixels.

    Enough for a header read; a decoder that tried to load it would allocate the
    whole raster (width * height * 4 bytes) before failing on the empty data.
    """
    import struct
    import zlib

    ihdr = struct.pack(">II", width, height) + mode_bytes + b"\x00\x00\x00"
    chunk = b"IHDR" + ihdr
    return (
        b"\x89PNG\r\n\x1a\n"
        + struct.pack(">I", len(ihdr))
        + chunk
        + struct.pack(">I", zlib.crc32(chunk) & 0xFFFFFFFF)
        + b"\x00\x00\x00\x00IEND\xaeB`\x82"
    )


async def test_a_huge_raster_is_refused_before_any_decode(cache, monkeypatch):
    """Review M1: 10,000 x 5,999 RGBA is under the slideshow's 60 MP cutoff but
    would expand to about 240 MB on a 1 GB Pi; the plugin budget refuses it from
    the header, and the decoder never runs."""
    from app.services import image_variant_cache

    decodes: list[int] = []
    real = image_variant_cache._encode_variant
    monkeypatch.setattr(
        image_variant_cache,
        "_encode_variant",
        lambda data, width: decodes.append(width) or real(data, width),
    )
    with pytest.raises(PluginImageError) as err:
        await cache.get(FakePlugin(_png_header_only(10_000, 5_999)), "inst", "huge", 640)
    assert err.value.code == "plugin_image_too_large"
    assert err.value.status == 502
    assert decodes == []


async def test_a_long_thin_raster_is_refused_by_its_side(cache):
    with pytest.raises(PluginImageError) as err:
        await cache.get(FakePlugin(_png_header_only(20_000, 10)), "inst", "thin", 640)
    assert err.value.code == "plugin_image_too_large"


async def test_plugin_image_decodes_run_one_at_a_time(cache, monkeypatch):
    """Review M1: plugin decodes are serialised, not two at once beside the slideshow's."""
    import threading

    from app.services import image_variant_cache

    real = image_variant_cache._encode_variant
    state = {"now": 0, "most": 0}
    guard = threading.Lock()

    def counting(data, width):
        with guard:
            state["now"] += 1
            state["most"] = max(state["most"], state["now"])
        try:
            time.sleep(0.05)
            return real(data, width)
        finally:
            with guard:
                state["now"] -= 1

    monkeypatch.setattr(image_variant_cache, "_encode_variant", counting)
    plugin = FakePlugin(_image((800, 400)))
    await asyncio.gather(*(cache.get(plugin, "inst", f"id{n}", 640) for n in range(3)))
    assert state["most"] == 1


async def test_concurrent_requests_for_one_image_fetch_it_once(cache):
    """Review M2: a cold image asked for twice at once is fetched from the plugin once."""
    plugin = FakePlugin(_image(), delay=0.05)
    first, second = await asyncio.gather(
        cache.get(plugin, "inst", "same", 640), cache.get(plugin, "inst", "same", 640)
    )
    assert first == second
    assert plugin.calls == ["same"]


@pytest.mark.parametrize("widths", [(640, 640, 640), (640, 960, 1280)])
async def test_concurrent_callers_share_one_failed_fetch(cache, widths):
    """calvin-4b2f: waiters get the in-flight failure; they do not ask the plugin again."""
    plugin = FakePlugin(error=RuntimeError("upstream down"), delay=0.05)
    outcomes = await asyncio.gather(
        *(cache.get(plugin, "inst", "same", w) for w in widths), return_exceptions=True
    )
    assert [o.code for o in outcomes] == ["plugin_image_failed"] * 3
    assert plugin.calls == ["same"]


async def test_a_failed_fetch_is_not_remembered(cache):
    plugin = FakePlugin(error=RuntimeError("upstream down"))
    with pytest.raises(PluginImageError):
        await cache.get(plugin, "inst", "same", 640)
    plugin.error, plugin.result = None, _image()
    content, _ext = await cache.get(plugin, "inst", "same", 640)
    assert content
    assert plugin.calls == ["same", "same"]


async def test_concurrent_widths_share_one_fetch(cache):
    plugin = FakePlugin(_image(), delay=0.05)
    small, large = await asyncio.gather(
        cache.get(plugin, "inst", "same", 640), cache.get(plugin, "inst", "same", 1280)
    )
    assert plugin.calls == ["same"]
    assert [Image.open(BytesIO(c)).width for c, _ in (small, large)] == [640, 1280]


async def test_a_caller_that_leaves_does_not_cancel_the_others_fetch(cache):
    plugin = FakePlugin(_image(), delay=0.05)
    leaving = asyncio.create_task(cache.get(plugin, "inst", "same", 640))
    staying = asyncio.create_task(cache.get(plugin, "inst", "same", 640))
    await asyncio.sleep(0.02)
    leaving.cancel()
    content, _ext = await staying
    assert content
    assert plugin.calls == ["same"]
