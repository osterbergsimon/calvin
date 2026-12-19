"""Bring a freshly installed plugin into service, over a running older version.

The new files are on disk and passed the child-process check. What still runs is
the old version, held in three places: the loader's registry, ``sys.modules``
(``plugin.py`` and the plugin's own helper modules) and the live instances, which
are objects of the old class. All three change together, or none does.
"""

from loguru import logger

from app.models.db_models import PluginDB
from app.plugins.base import BasePlugin, PluginType
from app.plugins.loader import DetachedPlugin, plugin_loader
from app.plugins.manager import plugin_manager


class PluginReinstall:
    """One plugin's change of version: ``load``, ``prepare``, then ``commit`` or ``undo``.

    The old instances serve until ``commit``. For a plugin that was not
    installed before there is nothing to replace, and the same steps just load it.
    """

    def __init__(self, plugin_id: str):
        self._plugin_id = plugin_id
        self._old: DetachedPlugin | None = None
        self._pairs: list[tuple[BasePlugin, BasePlugin | None]] = []

    def load(self) -> None:
        """Import the new version. The caller reads the loader for a load error."""
        self._old = plugin_loader.detach_installed_plugin(self._plugin_id)
        plugin_loader.load_installed_plugins()
        plugin_loader.restore_type_order(self._old.type_order)

    async def prepare(self) -> list[str]:
        """Build the new version's instances from the stored config, not started.

        Returns:
            Human-readable errors; with any, the caller must ``undo``.
        """
        assert self._old is not None
        old_types = {cls: type_id for type_id, cls in self._old.types.items()}
        errors: list[str] = []
        for old in list(plugin_manager.get_plugins(enabled_only=False)):
            type_id = old_types.get(type(old))
            if type_id is None:
                continue
            try:
                row = await PluginDB.objects.get_or_none(id=old.plugin_id)
                new = plugin_loader.create_plugin_instance(
                    plugin_id=old.plugin_id,
                    type_id=type_id,
                    name=row.name if row else old.name,
                    config={"enabled": old.enabled},
                )
                if new is None:
                    logger.warning(
                        "The new version of {} no longer has type {}; instance {} stops",
                        self._plugin_id,
                        type_id,
                        old.plugin_id,
                    )
                self._pairs.append((old, new))
                if new is not None:
                    await new.configure((row.config if row else old.config) or {})
            except (Exception, SystemExit) as exc:
                logger.exception("The new version cannot set up instance {}", old.plugin_id)
                # Type name only: a plugin's exception text can carry config.
                errors.append(
                    f"Instance {old.plugin_id} could not be set up with the new version "
                    f"({type(exc).__name__}). Check the server logs."
                )
        return errors

    async def undo(self) -> None:
        """Go back to the old version, whose instances never stopped."""
        for _, new in self._pairs:
            if new is None:
                continue
            try:
                await new.cleanup()
            except (Exception, SystemExit):
                logger.exception("Error cleaning up unused instance {}", new.plugin_id)
        self._pairs = []
        if self._old is not None:
            plugin_loader.reattach_installed_plugin(self._old)

    async def commit(self) -> None:
        """Swap the instances and drop what the host cached from the old ones."""
        await plugin_manager.replace_instances(self._pairs)
        families = {plugin.plugin_type for pair in self._pairs for plugin in pair if plugin}
        if PluginType.IMAGE in families:
            from app.services import plugin_image_service

            plugin_image_service.invalidate_cache()
        if PluginType.CALENDAR in families:
            from app.services import plugin_calendar_service

            await plugin_calendar_service.clear_cache()
