"""Serve an image a service plugin names in its payload (calvin-ze3p).

``GET /api/plugins/{plugin_id}/images/{image_id}?w=<width>`` is public the way
``GET /api/plugins/{plugin_id}/data`` is: a GET, so the default-deny admin
policy leaves it open, and the guest gate and Host checks still apply. It
answers only for an enabled, running service plugin instance and only through
``ServicePlugin.fetch_image``. See :mod:`app.services.plugin_image_cache`.
"""

from fastapi import APIRouter, HTTPException, Query, Response
from loguru import logger

from app.models.db_models import PluginDB
from app.plugins.manager import plugin_manager
from app.plugins.protocols import ServicePlugin
from app.services.plugin_image_cache import PluginImageError, plugin_image_cache

router = APIRouter()

_MEDIA_TYPES = {"jpg": "image/jpeg", "png": "image/png"}
# The kiosk may keep a display image for an hour; the disk cache holds it longer.
_CACHE_CONTROL = "public, max-age=3600"


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code, "message": message})


@router.get("/plugins/{plugin_id}/images/{image_id}")
async def get_plugin_image(
    plugin_id: str,
    image_id: str,
    w: int | None = Query(None, description="Display width in px; rounded up, capped at 1280"),
):
    """Return a plugin's image at display size, from Calvin's disk cache when it can."""
    db_plugin = await PluginDB.objects.get_or_none(id=plugin_id)
    if not db_plugin:
        raise _error(404, "plugin_not_found", "Plugin instance not found.")
    plugin = plugin_manager.get_plugin(plugin_id)
    if not plugin or not isinstance(plugin, ServicePlugin):
        raise _error(404, "plugin_not_found", "Plugin instance not found.")
    if type(plugin).fetch_image is ServicePlugin.fetch_image:
        raise _error(404, "no_images", "This plugin serves no images.")
    if not db_plugin.enabled or not plugin.enabled:
        raise _error(409, "plugin_disabled", "Plugin instance is disabled.")
    if not plugin.is_running():
        # The dashboard's /data poll restarts an instance that never came up;
        # an image request does not start plugins on its own.
        raise _error(409, "plugin_not_running", "Plugin instance is not running.")

    try:
        content, ext = await plugin_image_cache.get(plugin, plugin_id, image_id, w)
    except PluginImageError as e:
        if e.status >= 500:
            # Type name only: plugin exception text can carry config.
            cause = type(e.__cause__).__name__ if e.__cause__ else e.code
            logger.warning("Plugin image {} for {} failed: {}", e.code, plugin_id, cause)
        raise _error(e.status, e.code, e.message) from None

    return Response(
        content=content,
        media_type=_MEDIA_TYPES.get(ext, "application/octet-stream"),
        headers={"Cache-Control": _CACHE_CONTROL, "X-Content-Type-Options": "nosniff"},
    )
