"""Images that service plugins serve through Calvin (calvin-ze3p).

A plugin puts an opaque image id in its ``/data`` payload and implements
``ServicePlugin.fetch_image(image_id)``. The kiosk asks Calvin, never the
plugin's own server (which may need a sign-in, sit behind a proxy, or be plain
http under an https Calvin):

    GET /api/plugins/{instance_id}/images/{image_id}?w=<width>

The host checks the id, calls the plugin with a timeout, refuses anything over
the size limit or that is not a raster image by its bytes, then re-encodes it
at display size (rounded up to :data:`PLUGIN_IMAGE_WIDTHS`, never upscaled) and
caches that on disk under ``settings.image_cache_dir / "plugin-images"``. A
cached image expires after ``plugin_image_cache_ttl_hours`` and is then fetched
again; the cache is capped by ``plugin_image_cache_max_mb`` (least recently
used first). Storage, encoding and eviction are the slideshow's
:class:`ImageVariantCache`.

Two guards are this cache's own. Decoding has a far smaller budget than the
slideshow's (:data:`MAX_PLUGIN_IMAGE_PIXELS`, checked from the header before any
raster is loaded) and runs one image at a time, so a large upload on a recipe
server cannot exhaust a 1 GB Pi. A cold image asked for by several screens at
once is fetched from the plugin once: they all share that fetch, its failure
included, and each encodes its own width.
"""

import asyncio
import re
import time
from io import BytesIO
from pathlib import Path

from PIL import Image

from app.config import settings
from app.services.image_variant_cache import (
    ImageVariantCache,
    VariantTooLargeError,
)

# Display sizes only: a hero is at most about 640 CSS px wide, so 1280 covers a
# 2x screen. Each is also a slideshow bucket, so the shared encoder keeps it.
PLUGIN_IMAGE_WIDTHS: tuple[int, ...] = (640, 960, 1280)
MAX_PLUGIN_IMAGE_WIDTH = PLUGIN_IMAGE_WIDTHS[-1]
# An id is opaque to the host. It is hashed before it touches the disk, so this
# only keeps URLs and logs sane: no slashes, no spaces, no control characters.
IMAGE_ID_PATTERN = re.compile(r"^[A-Za-z0-9._~:-]{1,200}$")
FETCH_TIMEOUT_S = 20.0
# Decode budget: 16 MP is 64 MB as RGBA, and no side over 8192 px. A recipe
# photo never needs more; the slideshow's 60 MP limit is for whole albums.
MAX_PLUGIN_IMAGE_PIXELS = 16_000_000
MAX_PLUGIN_IMAGE_SIDE = 8192
_FINGERPRINT = "plugin-image:v1"
_MB = 1024 * 1024


class PluginImageError(Exception):
    """A plugin image that cannot be served; ``status`` and ``code`` go to the caller."""

    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def display_width(width: int | None) -> int:
    """Round a requested width up to a display bucket, capped at the largest."""
    if width is None:
        return MAX_PLUGIN_IMAGE_WIDTH
    if width <= 0:
        raise ValueError("width must be positive")
    for bucket in PLUGIN_IMAGE_WIDTHS:
        if width <= bucket:
            return bucket
    return MAX_PLUGIN_IMAGE_WIDTH


def sniff_image_type(data: bytes) -> str | None:
    """The image type by magic number: jpeg, png, gif or webp; None for anything else.

    The bytes decide, never a header the plugin's server sent: SVG (scriptable),
    HTML and every other format are refused before a decoder sees them.
    """
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def _within_decode_budget(data: bytes) -> bool:
    """True when the header's size fits the plugin decode budget.

    ``Image.open`` reads only the header; no raster is allocated here.
    """
    try:
        with Image.open(BytesIO(data)) as opened:
            width, height = (int(side) for side in opened.size)
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        return False
    except Exception:
        # Not readable at all: the encoder reports it as an invalid image.
        return True
    return (
        width <= MAX_PLUGIN_IMAGE_SIDE
        and height <= MAX_PLUGIN_IMAGE_SIDE
        and width * height <= MAX_PLUGIN_IMAGE_PIXELS
    )


class PluginImageCache(ImageVariantCache):
    """The variant cache with its own directory, cap and an expiry by write time."""

    def __init__(
        self,
        cache_dir: Path | None = None,
        max_bytes: int | None = None,
        ttl_seconds: float | None = None,
    ):
        super().__init__(cache_dir=cache_dir, max_bytes=max_bytes)
        self._ttl_seconds = ttl_seconds
        self._fetches: dict[str, asyncio.Task[bytes]] = {}
        self._fetch_waiters: dict[str, int] = {}
        self._decode_locks: dict[asyncio.AbstractEventLoop, asyncio.Lock] = {}

    @property
    def cache_dir(self) -> Path:
        if self._cache_dir is not None:
            return self._cache_dir
        return settings.image_cache_dir / "plugin-images"

    @cache_dir.setter
    def cache_dir(self, value: Path | str | None) -> None:
        self._cache_dir = Path(value) if value is not None else None

    @property
    def max_bytes(self) -> int:
        if self._max_bytes is not None:
            return self._max_bytes
        return settings.plugin_image_cache_max_mb * _MB

    @max_bytes.setter
    def max_bytes(self, value: int | None) -> None:
        self._max_bytes = value

    @property
    def ttl_seconds(self) -> float:
        if self._ttl_seconds is not None:
            return self._ttl_seconds
        return settings.plugin_image_cache_ttl_hours * 3600.0

    def _find(self, source_key: str, width: int) -> Path | None:
        """A cached file younger than the expiry; an expired one is a miss.

        Reads touch only the access time (LRU), so the write time is the age.
        The refetched image replaces the expired file atomically.
        """
        path = super()._find(source_key, width)
        if path is None:
            return None
        try:
            age = time.time() - path.stat().st_mtime
        except OSError:
            return None
        return path if age < self.ttl_seconds else None

    async def render(self, data: bytes, width: int) -> tuple[bytes, str]:
        """One plugin decode at a time, inside the shared render limit too."""
        loop = asyncio.get_running_loop()
        lock = self._decode_locks.get(loop)
        if lock is None:
            lock = self._decode_locks[loop] = asyncio.Lock()
        async with lock:
            return await super().render(data, width)

    @staticmethod
    def key(instance_id: str, image_id: str) -> str:
        """Ids are per instance: two instances never share an image."""
        return f"{instance_id}\x00{image_id}"

    async def get(
        self, plugin, instance_id: str, image_id: str, width: int | None
    ) -> tuple[bytes, str]:
        """Return ``(bytes, extension)`` for the image at display size.

        Raises :class:`PluginImageError` for anything the caller should see as
        an error; the plugin's own exception text never leaves this function.
        """
        if not isinstance(image_id, str) or not IMAGE_ID_PATTERN.match(image_id):
            raise PluginImageError(400, "invalid_image_id", "That is not a valid image id.")
        try:
            bucket = display_width(width)
        except ValueError:
            raise PluginImageError(400, "invalid_width", "The width must be positive.") from None

        key = self.key(instance_id, image_id)
        cached = await self.read_cached(key, _FINGERPRINT, bucket)
        if cached is not None:
            return cached

        # Single flight: the first request starts the fetch and the rest await
        # the same task, so a failure is shared too and nobody waits past one
        # timeout. The task lives only while someone waits for it.
        fetch = self._fetches.get(key)
        if fetch is None:
            fetch = self._fetches[key] = asyncio.create_task(self._fetch(plugin, image_id))
        self._fetch_waiters[key] = self._fetch_waiters.get(key, 0) + 1
        try:
            # Shielded: one caller going away must not cancel the others' fetch.
            data = await asyncio.shield(fetch)
            return await self._encode_and_store(key, bucket, data)
        finally:
            self._fetch_waiters[key] -= 1
            if not self._fetch_waiters[key]:
                del self._fetch_waiters[key]
                del self._fetches[key]
                fetch.cancel()  # a no-op unless every caller left early

    async def _fetch(self, plugin, image_id: str) -> bytes:
        """The plugin's image, checked against every limit but not yet decoded."""
        try:
            data = await asyncio.wait_for(plugin.fetch_image(image_id), FETCH_TIMEOUT_S)
        except TimeoutError:
            raise PluginImageError(
                504, "plugin_image_timeout", "The plugin took too long to answer."
            ) from None
        except Exception as e:
            raise PluginImageError(
                502, "plugin_image_failed", "The plugin could not get the image."
            ) from e
        if data is None:
            raise PluginImageError(404, "image_not_found", "No such image.")
        if not isinstance(data, bytes | bytearray):
            raise PluginImageError(502, "plugin_image_invalid", "The plugin gave no image.")
        data = bytes(data)
        if len(data) > settings.plugin_image_max_item_mb * _MB:
            raise PluginImageError(502, "plugin_image_too_large", "The image is too large.")
        if sniff_image_type(data) is None:
            raise PluginImageError(502, "plugin_image_invalid", "The plugin gave no image.")
        if not await asyncio.to_thread(_within_decode_budget, data):
            raise PluginImageError(502, "plugin_image_too_large", "The image is too large.")
        return data

    async def _encode_and_store(self, key: str, bucket: int, data: bytes) -> tuple[bytes, str]:
        try:
            content, ext, _etag = await self.get_or_create(key, _FINGERPRINT, bucket, data)
        except VariantTooLargeError:
            raise PluginImageError(
                502, "plugin_image_too_large", "The image is too large."
            ) from None
        except Exception as e:
            # A truncated or corrupt file that passed the magic-number check.
            raise PluginImageError(502, "plugin_image_invalid", "The plugin gave no image.") from e
        return content, ext


plugin_image_cache = PluginImageCache()
