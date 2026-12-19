"""Bring a freshly installed plugin into service, over a running older version.

The new files are on disk and passed the child-process check. What still runs is
the old version, held in three places: the loader's registry, ``sys.modules``
(``plugin.py`` and the plugin's own helper modules) and the live instances, which
are objects of the old class. All three change together, or none does.

Two kinds of lock, always taken in this order:

1. The change lock (``one_plugin_change_at_a_time``), from the file install to the
   point where the new version is final. One for all plugins: the loader,
   ``sys.modules`` and the pip packages are shared between them.
2. An instance's lifecycle lock (``PluginManager.get_lifecycle_lock``), one
   instance at a time, for starting, stopping and configuring it.

The new version is final when the copy it replaced is dropped. The swap follows
without a pause, and the change lock is released before the instances restart, so
a plugin that hangs there holds up nobody but its own instance.
"""

import asyncio
from collections.abc import Awaitable, Callable, Coroutine
from functools import wraps
from typing import Any

from loguru import logger

from app.models.db_models import PluginDB
from app.plugins.base import BasePlugin, PluginType
from app.plugins.loader import DetachedPlugin, plugin_loader
from app.plugins.manager import PluginCallError, call_plugin, plugin_manager

_change_lock = asyncio.Lock()
# The event loop keeps only weak references to tasks.
_tasks: set[asyncio.Task[Any]] = set()


def _in_background[T](work: Coroutine[Any, Any, T]) -> asyncio.Task[T]:
    task = asyncio.create_task(work)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)
    return task


def one_plugin_change_at_a_time[**P, T](
    change: Callable[P, Coroutine[Any, Any, T]],
) -> Callable[P, Coroutine[Any, Any, T]]:
    """Run a change of the installed plugins alone, and to its end.

    The change runs in a task of its own: a cancelled request stops waiting for
    it, but does not leave it half done or give its lock away.
    """

    @wraps(change)
    async def wrapper(*args: P.args, **kwargs: P.kwargs) -> T:
        async def alone() -> T:
            async with _change_lock:
                return await change(*args, **kwargs)

        return await asyncio.shield(_in_background(alone()))

    return wrapper


def _reason(exc: BaseException) -> str:
    """What may be shown of a plugin's error: its own text can carry config."""
    return str(exc) if isinstance(exc, PluginCallError) else type(exc).__name__


class PluginReinstall:
    """One plugin's change of version: ``load``, ``prepare``, then ``commit`` or ``undo``.

    The old instances serve until ``commit``. For a plugin that was not
    installed before there is nothing to replace, and the same steps just load it.
    """

    def __init__(self, plugin_id: str):
        self._plugin_id = plugin_id
        self._old: DetachedPlugin | None = None
        self._pairs: list[tuple[BasePlugin, BasePlugin | None]] = []
        # Enabled instances that had no object, e.g. because the old version did not load.
        self._added: list[BasePlugin] = []
        self._not_started: list[str] = []
        # instance id -> the stored config its new object was built from
        self._configs: dict[str, dict[str, Any] | None] = {}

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
        new_types = plugin_loader.installed_plugin_type_ids(self._plugin_id)
        rows = {
            row.id: row
            for row in await PluginDB.objects.filter(
                type_id__in=sorted(new_types | set(old_types.values()))
            ).all()
        }

        async def build(
            instance_id: str, type_id: str, name: str, config: dict[str, Any] | None, enabled: bool
        ) -> BasePlugin | None:
            new = plugin_loader.create_plugin_instance(
                plugin_id=instance_id, type_id=type_id, name=name, config={"enabled": enabled}
            )
            if new is not None:
                self._configs[instance_id] = config
                try:
                    await call_plugin(new.configure(config or {}))
                except Exception:
                    await self._discard(new)
                    raise
            return new

        async def replace(old: BasePlugin, type_id: str) -> str | None:
            row = rows.get(old.plugin_id)
            try:
                new = await build(
                    old.plugin_id,
                    type_id,
                    row.name if row else old.name,
                    row.config if row else old.config,
                    old.enabled,
                )
            except (Exception, SystemExit) as exc:
                logger.exception("The new version cannot set up instance {}", old.plugin_id)
                return (
                    f"Instance {old.plugin_id} could not be set up with the new version "
                    f"({_reason(exc)}). Check the server logs."
                )
            if new is None:
                logger.warning(
                    "The new version of {} no longer has type {}; instance {} stops",
                    self._plugin_id,
                    type_id,
                    old.plugin_id,
                )
            self._pairs.append((old, new))
            return None

        async def add(row: PluginDB) -> BasePlugin | None:
            try:
                return await build(row.id, row.type_id, row.name, row.config, True)
            except (Exception, SystemExit):
                # It was down before, so it does not hold up the install.
                logger.exception("The new version cannot set up instance {}", row.id)
                self._not_started.append(row.id)
                return None

        live = [
            (plugin, old_types[type(plugin)])
            for plugin in plugin_manager.get_plugins(enabled_only=False)
            if type(plugin) in old_types
        ]
        missing = [
            row
            for row in rows.values()
            if row.enabled and row.type_id in new_types and not plugin_manager.get_plugin(row.id)
        ]
        errors = await asyncio.gather(*(replace(old, type_id) for old, type_id in live))
        self._added = [new for new in await asyncio.gather(*map(add, missing)) if new]
        return [error for error in errors if error]

    async def undo(self) -> None:
        """Go back to the old version, whose instances never stopped."""
        unused = [new for _, new in self._pairs if new is not None] + self._added
        self._pairs, self._added = [], []
        await asyncio.gather(*map(self._discard, unused))
        if self._old is not None:
            plugin_loader.reattach_installed_plugin(self._old)

    @staticmethod
    async def _discard(new: BasePlugin) -> None:
        try:
            await call_plugin(new.cleanup(), stopping=True)
        except Exception:
            logger.exception("Error cleaning up unused instance {}", new.plugin_id)

    def commit(self) -> Awaitable[list[str]]:
        """Swap the instances, now, and restart them in the background.

        Returns:
            To await: the ids of the instances that should run but did not start.
        """
        ids = plugin_manager.replace_instances(self._pairs, self._added, self._refresh)
        return asyncio.shield(_in_background(self._restart(ids)))

    async def _restart(self, ids: list[str]) -> list[str]:
        await self._drop_caches()
        results = await asyncio.gather(
            *(plugin_manager.settle(instance_id) for instance_id in ids), return_exceptions=True
        )
        for instance_id, result in zip(ids, results, strict=True):
            if isinstance(result, BaseException):
                logger.opt(exception=result).error("Error restarting instance {}", instance_id)
            if result is not True:
                self._not_started.append(instance_id)
        return self._not_started

    async def _refresh(self, new: BasePlugin) -> None:
        """Take over what was saved while the new version was prepared. Never raises.

        Runs after the swap: an edit saved later finds the new object itself.
        """
        instance_id = new.plugin_id
        try:
            row = await PluginDB.objects.get_or_none(id=instance_id)
            if new in self._added and (row is None or not row.enabled):
                if plugin_manager.get_plugin(instance_id) is new:
                    await plugin_manager.unregister(instance_id)
                return
            if row is None:
                return
            new.name = row.name
            if row.config != self._configs.get(instance_id):
                await call_plugin(new.configure(row.config or {}))
        except Exception as exc:
            logger.error("Could not apply the latest settings to {}: {}", instance_id, _reason(exc))

    async def _drop_caches(self) -> None:
        """Drop what the host cached from the old instances. Never raises."""
        families = {plugin.plugin_type for pair in self._pairs for plugin in pair if plugin}
        try:
            if PluginType.IMAGE in families:
                from app.services import plugin_image_service

                plugin_image_service.invalidate_cache()
            if PluginType.CALENDAR in families:
                from app.services import plugin_calendar_service

                await plugin_calendar_service.clear_cache()
        except Exception:
            logger.exception("Could not drop what {} had cached", self._plugin_id)
