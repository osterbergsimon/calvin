"""Plugin manager for registering and managing plugins."""

import asyncio
from typing import Any

from loguru import logger

from app.plugins.base import BasePlugin, PluginType
from app.plugins.protocols import BackendPlugin

# Loguru automatically includes module/function info in logs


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
        # Serialises initialize()/start() for one instance. Concurrent dashboard
        # polls of a boot-failed plugin must not race each other (calvin-olsx).
        self._lifecycle_locks: dict[str, asyncio.Lock] = {}

    def get_lifecycle_lock(self, plugin_id: str) -> asyncio.Lock:
        """Return the per-instance lock guarding initialize()/start().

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
        if plugin.plugin_id in self._plugins:
            raise ValueError(f"Plugin with ID '{plugin.plugin_id}' already registered")

        self._plugins[plugin.plugin_id] = plugin
        # Ensure plugin type list exists
        if plugin.plugin_type not in self._plugins_by_type:
            self._plugins_by_type[plugin.plugin_type] = []
        self._plugins_by_type[plugin.plugin_type].append(plugin)

        # Register backend plugin scheduled tasks if applicable
        if isinstance(plugin, BackendPlugin) and plugin.enabled:
            # Schedule registration will happen in start_plugin()
            pass

        # Subscribe backend plugin to events if applicable
        await self._subscribe_to_events(plugin)

    async def _subscribe_to_events(self, plugin: BasePlugin) -> None:
        """Subscribe a backend plugin to the events it asks for, replacing its earlier ones."""
        if not isinstance(plugin, BackendPlugin):
            return
        try:
            from app.services.event_system import event_system

            subscribed_events = await plugin.get_subscribed_events()
            if subscribed_events:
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
        if plugin_id not in self._plugins:
            return False

        plugin = self._plugins[plugin_id]
        del self._plugins[plugin_id]
        self._lifecycle_locks.pop(plugin_id, None)
        if plugin.plugin_type in self._plugins_by_type:
            try:
                self._plugins_by_type[plugin.plugin_type].remove(plugin)
            except ValueError:
                # Plugin not in list, that's fine
                pass

        # Unsubscribe backend plugin from events if applicable
        if isinstance(plugin, BackendPlugin):
            try:
                from app.services.event_system import event_system

                subscribed_events = await plugin.get_subscribed_events()
                if subscribed_events:
                    event_system.unsubscribe(plugin.plugin_id, subscribed_events)
                else:
                    # Unsubscribe from all if no specific events
                    event_system.unsubscribe(plugin.plugin_id)
            except Exception:
                logger.opt(exception=True).warning(
                    "Error unsubscribing backend plugin {} from events", plugin_id
                )

        return True

    async def replace_instances(self, pairs: list[tuple[BasePlugin, BasePlugin | None]]) -> None:
        """Put new objects in the place of running instances (plugin reinstall).

        Each new object takes its instance's id, position, enabled state and
        deliberate stop. ``None`` as the new object removes the instance. All
        new objects go in at once, so no lookup finds an id missing; until one
        has started, its lifecycle lock is held and a data request waits for it.
        The old object is shut down before the new one starts, so the two never
        hold the same connection, job or port.
        """
        from app.services.event_system import event_system

        placed: list[tuple[BasePlugin, BasePlugin]] = []
        removed: list[BasePlugin] = []
        for old, new in pairs:
            if self._plugins.get(old.plugin_id) is not old:
                # Deleted while the new version was being prepared.
                if new is not None:
                    removed.append(new)
                continue
            if new is None:
                removed.append(old)
                continue
            new.enabled = old.enabled
            new.stopped_by_request = old.stopped_by_request
            self._plugins[old.plugin_id] = new
            family = self._plugins_by_type[old.plugin_type]
            if new.plugin_type == old.plugin_type:
                family[family.index(old)] = new
            else:
                family.remove(old)
                self._plugins_by_type.setdefault(new.plugin_type, []).append(new)
            event_system.unsubscribe(old.plugin_id)
            placed.append((old, new))

        held: list[asyncio.Lock] = []
        try:
            for _, new in placed:
                lock = self.get_lifecycle_lock(new.plugin_id)
                await lock.acquire()
                held.append(lock)
            for old, new in placed:
                await self._shut_down(old)
                if new.enabled and not new.stopped_by_request:
                    await self.start_plugin(new.plugin_id)
                await self._subscribe_to_events(new)
                held.pop(0).release()
        finally:
            for lock in held:
                lock.release()

        for plugin in removed:
            if self._plugins.get(plugin.plugin_id) is plugin:
                await self.unregister(plugin.plugin_id)
            await self._shut_down(plugin)

    async def _shut_down(self, plugin: BasePlugin) -> None:
        """Stop an instance that is out of the registry. Never raises."""
        from app.services.backend_scheduler import backend_plugin_scheduler

        was_running = plugin.is_running()
        # Whoever still holds this object must not start it again.
        plugin.stopped_by_request = True
        try:
            if isinstance(plugin, BackendPlugin):
                await backend_plugin_scheduler.unregister_plugin_tasks(plugin.plugin_id)
            plugin.stop()
        except (Exception, SystemExit):
            logger.exception("Error stopping replaced plugin {}", plugin.plugin_id)
        if isinstance(plugin, BackendPlugin) and was_running:
            try:
                await plugin.stop_worker()
            except NotImplementedError:
                pass
            except (Exception, SystemExit):
                logger.exception("Error stopping worker of replaced plugin {}", plugin.plugin_id)
        try:
            # Also when it was not running: a failed start can leave a client open.
            await plugin.cleanup()
        except (Exception, SystemExit):
            logger.exception("Error cleaning up replaced plugin {}", plugin.plugin_id)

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
        from app.services.backend_scheduler import backend_plugin_scheduler

        plugin = self.get_plugin(plugin_id)
        if not plugin or not plugin.enabled:
            return False

        try:
            if not plugin.is_running():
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
                            "Error starting worker for backend plugin {}", plugin_id
                        )

                plugin.start()

                # Register scheduled tasks if backend plugin
                if isinstance(plugin, BackendPlugin):
                    try:
                        await backend_plugin_scheduler.register_plugin_tasks(plugin)
                    except Exception:
                        logger.exception(
                            "Error registering scheduled tasks for backend plugin {}", plugin_id
                        )

                    # Subscribe to events if not already subscribed
                    try:
                        from app.services.event_system import event_system

                        subscribed_events = await plugin.get_subscribed_events()
                        if subscribed_events:
                            # Check if already subscribed (simple check - if handler exists)
                            already_subscribed = any(
                                event_type in event_system._subscribers
                                and any(
                                    pid == plugin_id
                                    for pid, _ in event_system._subscribers[event_type]
                                )
                                for event_type in subscribed_events
                            )
                            if not already_subscribed:
                                # Create handler wrapper
                                async def event_handler(
                                    event_type: str, event_data: dict[str, Any]
                                ) -> dict[str, Any] | None:
                                    return await plugin.handle_event(event_type, event_data)

                                # Subscribe to events
                                event_system.subscribe(plugin_id, subscribed_events, event_handler)
                    except Exception:
                        logger.opt(exception=True).warning(
                            "Error subscribing backend plugin {} to events", plugin_id
                        )

            return True
        except (Exception, SystemExit):
            logger.exception("Error starting plugin {}", plugin_id)
            plugin.stop()
            return False

    async def stop_plugin(self, plugin_id: str) -> bool:
        """
        Stop a plugin.

        Args:
            plugin_id: ID of plugin to stop

        Returns:
            True if stopped, False if not found
        """
        from app.services.backend_scheduler import backend_plugin_scheduler

        plugin = self.get_plugin(plugin_id)
        if not plugin:
            return False

        try:
            # Reaching here is a deliberate stop, even when the instance is
            # already down (e.g. initialize() failed at boot): the data route
            # must not retry it afterwards.
            plugin.stopped_by_request = True
            if plugin.is_running():
                # Unregister scheduled tasks if backend plugin
                if isinstance(plugin, BackendPlugin):
                    try:
                        await backend_plugin_scheduler.unregister_plugin_tasks(plugin_id)
                    except Exception:
                        logger.opt(exception=True).warning(
                            "Error unregistering scheduled tasks for backend plugin {}", plugin_id
                        )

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
                            "Error stopping worker for backend plugin {}", plugin_id
                        )

                await plugin.cleanup()
            return True
        except Exception:
            logger.exception("Error stopping plugin {}", plugin_id)
            return False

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
