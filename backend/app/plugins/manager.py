"""Plugin manager for registering and managing plugins."""

import asyncio
from collections.abc import Awaitable, Callable
from functools import partial
from typing import Any

from loguru import logger

from app.plugins.base import BasePlugin, PluginType
from app.plugins.protocols import BackendPlugin

# Loguru automatically includes module/function info in logs

# Seconds the host waits for one call into a plugin. Whoever makes the call holds
# the instance's lifecycle lock, so without a limit one hanging plugin would block
# every later start, stop and edit of that instance.
PLUGIN_START_TIMEOUT = 30.0
PLUGIN_STOP_TIMEOUT = 10.0

# Calls given up on. The event loop keeps only weak references to tasks.
_abandoned_calls: set[asyncio.Task[Any]] = set()


class PluginCallError(RuntimeError):
    """A plugin did not answer in time, cancelled itself or tried to exit."""


def _drop_abandoned_call(task: asyncio.Task[Any]) -> None:
    _abandoned_calls.discard(task)
    if not task.cancelled():
        task.exception()  # mark it retrieved


async def call_plugin[T](call: Awaitable[T], *, stopping: bool = False) -> T:
    """Await a plugin's own code, for a limited time.

    It runs in a task of its own, so a plugin that swallows the cancellation
    cannot hold the caller, and a ``CancelledError`` the plugin lets out (the
    usual ``task.cancel(); await task``) is not taken for the caller's own.
    Ordinary exceptions pass through.

    Raises:
        PluginCallError: On a timeout, or when the plugin cancelled itself or exited.
    """

    timeout = PLUGIN_STOP_TIMEOUT if stopping else PLUGIN_START_TIMEOUT

    async def guarded() -> T:
        try:
            return await call
        except SystemExit as exc:
            # Let out of a task it would stop the event loop.
            raise PluginCallError("it called sys.exit()") from exc

    task = asyncio.create_task(guarded())
    try:
        done, _ = await asyncio.wait({task}, timeout=timeout)
    except asyncio.CancelledError:
        task.cancel()
        raise
    if not done:
        _abandoned_calls.add(task)
        task.add_done_callback(_drop_abandoned_call)
        task.cancel()
        raise PluginCallError(f"it did not finish within {timeout:g} s")
    if task.cancelled():
        raise PluginCallError("it cancelled itself")
    return task.result()


class PluginManager:
    """Manages plugin registration and lifecycle."""

    def __init__(self):
        """Initialize plugin manager."""
        self._plugins: dict[str, BasePlugin] = {}
        self._plugins_by_type: dict[PluginType, list[BasePlugin]] = {
            PluginType.CALENDAR: [],
            PluginType.IMAGE: [],
            PluginType.SERVICE: [],
            PluginType.BACKEND: [],
        }
        # Serialises starting, stopping and configuring one instance. Concurrent
        # dashboard polls of a boot-failed plugin must not race each other
        # (calvin-olsx). Kept after unregister(): the old object may still be
        # shutting down under it when the id is registered again.
        self._lifecycle_locks: dict[str, asyncio.Lock] = {}
        # What a reinstall left to do for an id, under its lifecycle lock and
        # before its next start: shut down the replaced object, refresh the new.
        self._handovers: dict[str, list[Callable[[], Awaitable[Any]]]] = {}

    def get_lifecycle_lock(self, plugin_id: str) -> asyncio.Lock:
        """Return the per-instance lock guarding start, stop and configure.

        Keyed by instance id, so two instances never block each other and a
        poll that waited on another poll's successful start can re-check
        ``is_running()`` instead of initializing a second time.
        """
        lock = self._lifecycle_locks.get(plugin_id)
        if lock is None:
            lock = asyncio.Lock()
            self._lifecycle_locks[plugin_id] = lock
        return lock

    async def register(self, plugin: BasePlugin) -> None:
        """
        Register a plugin.

        Args:
            plugin: Plugin instance to register
        """
        self._add(plugin)

        # Register backend plugin scheduled tasks if applicable
        if isinstance(plugin, BackendPlugin) and plugin.enabled:
            # Schedule registration will happen in start_plugin()
            pass

        # Subscribe backend plugin to events if applicable
        await self._subscribe_to_events(plugin)

    def _add(self, plugin: BasePlugin) -> None:
        if plugin.plugin_id in self._plugins:
            raise ValueError(f"Plugin with ID '{plugin.plugin_id}' already registered")
        self._plugins[plugin.plugin_id] = plugin
        self._plugins_by_type.setdefault(plugin.plugin_type, []).append(plugin)

    def _remove(self, plugin: BasePlugin) -> None:
        """Take a registered object out, with its event subscriptions. Runs no plugin code."""
        from app.services.event_system import event_system

        del self._plugins[plugin.plugin_id]
        try:
            self._plugins_by_type.get(plugin.plugin_type, []).remove(plugin)
        except ValueError:
            # Plugin not in list, that's fine
            pass
        event_system.unsubscribe(plugin.plugin_id)

    async def _subscribe_to_events(self, plugin: BasePlugin) -> None:
        """Subscribe a backend plugin to the events it asks for, replacing its earlier ones."""
        if not isinstance(plugin, BackendPlugin):
            return
        try:
            from app.services.event_system import event_system

            subscribed_events = await call_plugin(plugin.get_subscribed_events())
            # It may have been deleted or replaced while it answered.
            if subscribed_events and self._plugins.get(plugin.plugin_id) is plugin:
                # Create handler wrapper
                async def event_handler(
                    event_type: str, event_data: dict[str, Any]
                ) -> dict[str, Any] | None:
                    return await plugin.handle_event(event_type, event_data)

                # Subscribe to events
                event_system.subscribe(plugin.plugin_id, subscribed_events, event_handler)
        except Exception:
            logger.opt(exception=True).warning(
                "Error subscribing backend plugin {} to events", plugin.plugin_id
            )

    async def unregister(self, plugin_id: str) -> bool:
        """
        Unregister a plugin.

        Note: Plugins should be stopped before unregistering to ensure proper cleanup
        of scheduled tasks and workers. Call stop_plugin() first for backend plugins.

        Args:
            plugin_id: ID of plugin to unregister

        Returns:
            True if unregistered, False if not found
        """
        plugin = self._plugins.get(plugin_id)
        if plugin is None:
            return False
        self._remove(plugin)
        return True

    async def remove_plugin(self, plugin_id: str) -> bool:
        """Unregister an instance and shut it down if it runs.

        It is out of the registry at once. A start still in flight notices that
        and shuts the object down itself, so this does not wait for it.

        Returns:
            True if removed, False if not found
        """
        plugin = self._plugins.get(plugin_id)
        if plugin is None:
            return False
        self._remove(plugin)
        if plugin.is_running():
            async with self.get_lifecycle_lock(plugin_id):
                if plugin.is_running():
                    await self._shut_down(plugin)
        return True

    def replace_instances(
        self,
        pairs: list[tuple[BasePlugin, BasePlugin | None]],
        added: list[BasePlugin],
        refresh: Callable[[BasePlugin], Awaitable[None]],
    ) -> list[str]:
        """Put new objects in the place of registered instances (plugin reinstall).

        Runs no plugin code and never waits, so the swap is all or nothing. Each
        new object takes its instance's id, position, enabled state and
        deliberate stop; ``None`` as the new object removes the instance, and
        ``added`` are instances that had no object. What is left for each id, the
        shutdown of the old object and ``refresh`` of the new one, is done under
        its lifecycle lock before anything starts the new object, so the two
        never hold the same connection, job or port.

        Returns:
            The ids the caller must ``settle``.
        """
        from app.services.event_system import event_system

        ids: list[str] = []

        def hand_over(plugin: BasePlugin, *steps: Callable[[], Awaitable[Any]]) -> None:
            self._handovers.setdefault(plugin.plugin_id, []).extend(steps)
            ids.append(plugin.plugin_id)

        for old, new in pairs:
            if self._plugins.get(old.plugin_id) is not old:
                # Deleted while the new version was being prepared.
                if new is not None:
                    hand_over(new, partial(self._shut_down, new))
                continue
            if new is None:
                self._remove(old)
                hand_over(old, partial(self._shut_down, old))
                continue
            new.enabled = old.enabled
            new.stopped_by_request = old.stopped_by_request
            # Whoever still holds the old object must not start it again.
            old.stopped_by_request = True
            self._plugins[old.plugin_id] = new
            family = self._plugins_by_type[old.plugin_type]
            if new.plugin_type == old.plugin_type:
                family[family.index(old)] = new
            else:
                family.remove(old)
                self._plugins_by_type.setdefault(new.plugin_type, []).append(new)
            event_system.unsubscribe(old.plugin_id)
            hand_over(new, partial(self._shut_down, old), partial(refresh, new))
        for new in added:
            if new.plugin_id not in self._plugins:
                self._add(new)
                hand_over(new, partial(refresh, new))
        return ids

    async def _hand_over(self, plugin_id: str) -> bool:
        """Do what a reinstall left for this id. The caller holds its lifecycle lock."""
        steps = self._handovers.get(plugin_id)
        if not steps:
            return False
        while steps:
            await steps[0]()
            # Only now: a cancelled caller leaves the step to the next one.
            steps.pop(0)
        self._handovers.pop(plugin_id, None)
        return True

    def _is_wanted(self, plugin: BasePlugin) -> bool:
        """Whether this object should run: not replaced, deleted, disabled or stopped."""
        return (
            self.get_plugin(plugin.plugin_id) is plugin
            and plugin.enabled
            and not plugin.stopped_by_request
        )

    async def settle(self, plugin_id: str) -> bool:
        """Bring an instance to the state last asked for: running, or shut down.

        Stop, delete and disable only record the wish when a start is in flight;
        the start checks it when the plugin answers. So none of them waits for a
        plugin that is slow to start.

        Returns:
            False if it should run and could not start, or did not stop cleanly.
        """
        async with self.get_lifecycle_lock(plugin_id):
            replaced = await self._hand_over(plugin_id)
            plugin = self.get_plugin(plugin_id)
            if plugin is None:
                return True
            if self._is_wanted(plugin):
                if plugin.is_running():
                    return True
                try:
                    return await self.bring_up(plugin) or not self._is_wanted(plugin)
                except (Exception, SystemExit):
                    logger.exception("Error starting plugin {}", plugin_id)
                    return False
            stopped = await self._shut_down(plugin) if plugin.is_running() else True
            if replaced:
                await self._subscribe_to_events(plugin)
            return stopped

    async def bring_up(self, plugin: BasePlugin) -> bool:
        """Start an instance. The caller holds its lifecycle lock.

        Returns:
            False if it was stopped, disabled, deleted or replaced meanwhile; it
            is shut down again then.

        Raises:
            Exception: What the plugin's ``initialize()`` raised.
        """
        from app.services.backend_scheduler import backend_plugin_scheduler

        await self._hand_over(plugin.plugin_id)
        if not self._is_wanted(plugin):
            return False
        worker = False
        try:
            await call_plugin(plugin.initialize())

            # Start background worker if backend plugin
            if isinstance(plugin, BackendPlugin) and self._is_wanted(plugin):
                worker = True
                try:
                    await call_plugin(plugin.start_worker())
                except NotImplementedError:
                    # Plugin doesn't implement start_worker, that's fine
                    worker = False
                except Exception:
                    logger.opt(exception=True).warning(
                        "Error starting worker for backend plugin {}", plugin.plugin_id
                    )

            if self._is_wanted(plugin):
                plugin.start()
                if isinstance(plugin, BackendPlugin):
                    try:
                        await call_plugin(backend_plugin_scheduler.register_plugin_tasks(plugin))
                    except Exception:
                        logger.exception(
                            "Error registering scheduled tasks for backend plugin {}",
                            plugin.plugin_id,
                        )
                    await self._subscribe_to_events(plugin)
                if self._is_wanted(plugin):
                    return True
        except (Exception, SystemExit):
            plugin.stop()
            if self._is_wanted(plugin):
                raise
            logger.exception("Error starting plugin {}", plugin.plugin_id)
        await self._shut_down(plugin, worker=worker)
        return False

    async def apply_config(self, plugin_id: str, config: dict[str, Any]) -> None:
        """Configure the registered instance, if any. Raises what ``configure()`` raises."""
        async with self.get_lifecycle_lock(plugin_id):
            plugin = self.get_plugin(plugin_id)
            if plugin is not None:
                await call_plugin(plugin.configure(config))

    async def _shut_down(self, plugin: BasePlugin, worker: bool | None = None) -> bool:
        """Stop an instance and close what it holds. Never raises.

        The caller holds its lifecycle lock. ``worker`` says whether the worker
        was started, when ``is_running()`` does not tell.

        Returns:
            False if the plugin failed to stop or clean up.
        """
        from app.services.backend_scheduler import backend_plugin_scheduler

        plugin_id = plugin.plugin_id
        if worker is None:
            worker = plugin.is_running()
        clean = True
        if isinstance(plugin, BackendPlugin):
            try:
                await backend_plugin_scheduler.unregister_plugin_tasks(plugin_id)
            except Exception:
                logger.opt(exception=True).warning(
                    "Error unregistering scheduled tasks for backend plugin {}", plugin_id
                )
        try:
            plugin.stop()
        except (Exception, SystemExit):
            logger.exception("Error stopping plugin {}", plugin_id)
            clean = False
        if isinstance(plugin, BackendPlugin) and worker:
            try:
                await call_plugin(plugin.stop_worker(), stopping=True)
            except NotImplementedError:
                # Plugin doesn't implement stop_worker, that's fine
                pass
            except Exception:
                logger.opt(exception=True).warning(
                    "Error stopping worker for backend plugin {}", plugin_id
                )
        try:
            # Also when it was not running: a failed start can leave a client open.
            await call_plugin(plugin.cleanup(), stopping=True)
        except Exception:
            logger.exception("Error cleaning up plugin {}", plugin_id)
            clean = False
        return clean

    def get_plugin(self, plugin_id: str) -> BasePlugin | None:
        """
        Get a plugin by ID.

        Args:
            plugin_id: Plugin ID

        Returns:
            Plugin instance or None if not found
        """
        return self._plugins.get(plugin_id)

    def get_plugins(
        self, plugin_type: PluginType | None = None, enabled_only: bool = True
    ) -> list[BasePlugin]:
        """
        Get plugins, optionally filtered by type and enabled status.

        Args:
            plugin_type: Optional plugin type filter
            enabled_only: If True, only return enabled plugins

        Returns:
            List of plugin instances
        """
        if plugin_type:
            plugins = self._plugins_by_type.get(plugin_type, [])
        else:
            plugins = list(self._plugins.values())

        if enabled_only:
            plugins = [p for p in plugins if p.enabled]

        return plugins

    async def initialize_all(self) -> None:
        """Initialize all registered plugins."""
        from app.services.backend_scheduler import backend_plugin_scheduler

        for plugin in self._plugins.values():
            if plugin.enabled:
                try:
                    await plugin.initialize()

                    # Start background worker if backend plugin
                    if isinstance(plugin, BackendPlugin):
                        try:
                            await plugin.start_worker()
                        except NotImplementedError:
                            # Plugin doesn't implement start_worker, that's fine
                            pass
                        except Exception:
                            logger.opt(exception=True).warning(
                                "Error starting worker for backend plugin {}", plugin.plugin_id
                            )

                    # Mark as running after successful initialization
                    plugin.start()

                    # Register scheduled tasks if backend plugin
                    if isinstance(plugin, BackendPlugin):
                        try:
                            await backend_plugin_scheduler.register_plugin_tasks(plugin)
                        except Exception:
                            logger.exception(
                                "Error registering scheduled tasks for backend plugin {}",
                                plugin.plugin_id,
                            )
                except (Exception, SystemExit):
                    # SystemExit: a plugin calling sys.exit() in initialize()
                    # must not kill the process (audit R12).
                    logger.exception("Error initializing plugin {}", plugin.plugin_id)
                    # Plugin failed to initialize, so it's not running
                    plugin.stop()

    async def cleanup_all(self) -> None:
        """Cleanup all registered plugins."""
        from app.services.backend_scheduler import backend_plugin_scheduler

        for plugin in self._plugins.values():
            try:
                # Unregister scheduled tasks if backend plugin
                if isinstance(plugin, BackendPlugin):
                    try:
                        await backend_plugin_scheduler.unregister_plugin_tasks(plugin.plugin_id)
                    except Exception:
                        logger.opt(exception=True).warning(
                            "Error unregistering scheduled tasks for backend plugin {}",
                            plugin.plugin_id,
                        )

                # Stop plugin before cleanup
                plugin.stop()

                # Stop background worker if backend plugin
                if isinstance(plugin, BackendPlugin):
                    try:
                        await plugin.stop_worker()
                    except NotImplementedError:
                        # Plugin doesn't implement stop_worker, that's fine
                        pass
                    except Exception:
                        logger.opt(exception=True).warning(
                            "Error stopping worker for backend plugin {}", plugin.plugin_id
                        )

                await plugin.cleanup()
            except Exception:
                logger.exception("Error cleaning up plugin {}", plugin.plugin_id)

    async def start_plugin(self, plugin_id: str) -> bool:
        """
        Start a plugin (if enabled).

        Args:
            plugin_id: ID of plugin to start

        Returns:
            True if started, False if not found or not enabled
        """
        plugin = self.get_plugin(plugin_id)
        if not plugin or not plugin.enabled:
            return False
        # Before the wait for the lock, so that a stop asked for later wins.
        plugin.stopped_by_request = False
        settled = await self.settle(plugin_id)
        current = self.get_plugin(plugin_id)
        return settled and current is not None and self._is_wanted(current)

    async def stop_plugin(self, plugin_id: str) -> bool:
        """
        Stop a plugin.

        Args:
            plugin_id: ID of plugin to stop

        Returns:
            True if stopped, False if not found
        """
        plugin = self.get_plugin(plugin_id)
        if not plugin:
            return False
        # Reaching here is a deliberate stop, even when the instance is
        # already down (e.g. initialize() failed at boot): the data route
        # must not retry it afterwards.
        plugin.stopped_by_request = True
        if not plugin.is_running():
            return True
        return await self.settle(plugin_id)

    def get_plugin_count(self, plugin_type: PluginType | None = None) -> int:
        """
        Get count of plugins, optionally filtered by type.

        Args:
            plugin_type: Optional plugin type filter

        Returns:
            Number of plugins
        """
        if plugin_type:
            return len(self._plugins_by_type.get(plugin_type, []))
        return len(self._plugins)


# Global plugin manager instance
plugin_manager = PluginManager()
