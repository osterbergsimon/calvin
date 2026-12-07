"""
Plugin protocols/interfaces for each plugin type.

This module defines the well-defined interface between core and plugins.
Core code MUST ONLY use methods defined in these protocols (plus the
`BasePlugin` contract). Plugins MUST implement all abstract methods and CAN
override optional methods.

Protocol Design Principles:
- MUST methods: Abstract methods that plugins MUST implement
- CAN methods: Non-abstract methods with default implementations that plugins CAN override
- No ad-hoc method checking: Core code should never use hasattr() or
  getattr() to access plugin functionality
- Type safety: Use isinstance() checks to ensure plugins conform to protocols
"""

from abc import abstractmethod
from datetime import datetime
from pathlib import Path
from typing import Any

from app.models.calendar import CalendarEvent
from app.plugins.actions import PluginActionError
from app.plugins.base import BasePlugin, PluginType


class CalendarPlugin(BasePlugin):
    """
    Protocol for calendar source plugins.

    MUST implement:
    - fetch_events()
    """

    @property
    def plugin_type(self) -> PluginType:
        """Return calendar plugin type."""
        return PluginType.CALENDAR

    @abstractmethod
    async def fetch_events(
        self,
        start_date: datetime,
        end_date: datetime,
    ) -> list[CalendarEvent]:
        """
        Fetch calendar events for a date range.

        Args:
            start_date: Start date for events (timezone-aware)
            end_date: End date for events (timezone-aware)

        Returns:
            List of calendar events
        """
        pass


class ImagePlugin(BasePlugin):
    """
    Protocol for image source plugins.

    MUST implement:
    - get_images()
    - get_image()
    - get_image_data()
    - scan_images()

    CAN implement (optional):
    - upload_image()
    - delete_image()
    - get_thumbnail_path()
    """

    @property
    def plugin_type(self) -> PluginType:
        """Return image plugin type."""
        return PluginType.IMAGE

    @abstractmethod
    async def get_images(self) -> list[dict[str, Any]]:
        """
        Get list of all available images.

        Returns:
            List of image metadata dictionaries with keys:
            - id: Unique image identifier
            - filename: Image filename
            - path: Image path/URL
            - width: Image width in pixels
            - height: Image height in pixels
            - size: File size in bytes
            - format: Image format (jpg, png, etc.)
            - source: Plugin ID that provided this image
        """
        pass

    @abstractmethod
    async def get_image(self, image_id: str) -> dict[str, Any] | None:
        """
        Get image metadata by ID.

        Args:
            image_id: Image identifier

        Returns:
            Image metadata dictionary or None if not found
        """
        pass

    @abstractmethod
    async def get_image_data(self, image_id: str) -> bytes | None:
        """
        Get image file data by ID.

        Args:
            image_id: Image identifier

        Returns:
            Image file data as bytes or None if not found
        """
        pass

    @abstractmethod
    async def scan_images(self) -> list[dict[str, Any]]:
        """
        Scan for new/updated images.

        Returns:
            List of image metadata dictionaries
        """
        pass

    async def upload_image(self, file_data: bytes, filename: str) -> dict[str, Any] | None:
        """
        Upload an image (optional - not all plugins support upload).

        Args:
            file_data: Image file data as bytes
            filename: Original filename

        Returns:
            Image metadata dictionary or None if upload not supported
        """
        return None

    async def delete_image(self, image_id: str) -> bool:
        """
        Delete an image (optional - not all plugins support deletion).

        Args:
            image_id: Image identifier

        Returns:
            True if deleted, False if deletion not supported or failed
        """
        return False

    def get_thumbnail_path(self, image_id: str) -> Path | None:
        """
        Get thumbnail file path for an image (optional - not all plugins support thumbnails).

        Args:
            image_id: Image identifier

        Returns:
            Path to thumbnail file or None if thumbnail not available
        """
        return None


class ServicePlugin(BasePlugin):
    """
    Protocol for service plugins (dashboard panels, statusbar items).

    SHOULD implement:
    - fetch() — the canonical data source for schema-driven rendering. Returns
      the JSON payload that the plugin's `display_schema` / `statusbar_schema`
      binds to; served at /api/plugins/{plugin_id}/data.
    """

    @property
    def plugin_type(self) -> PluginType:
        """Return service plugin type."""
        return PluginType.SERVICE

    async def fetch(
        self,
        start_date: str | None = None,
        end_date: str | None = None,
    ) -> dict[str, Any] | None:
        """
        Fetch the data payload the plugin's display schema binds to.

        Args:
            start_date: Optional start date (YYYY-MM-DD format, plugin-specific)
            end_date: Optional end date (YYYY-MM-DD format, plugin-specific)

        Returns:
            Dictionary with service data, or None if data fetching not supported.
        """
        return None

    async def fetch_image(self, image_id: str) -> bytes | None:
        """Return the bytes of an image this plugin named in its payload.

        Optional (calvin-ze3p). Put an opaque ``image_id`` in the ``fetch()``
        payload (for example a spotlight hero's ``image_id_path``); the kiosk
        asks Calvin for ``GET /api/plugins/{instance_id}/images/{image_id}``,
        and Calvin calls this, so the screen never needs to reach (or sign in
        to) the plugin's own server.

        The id comes from the URL, so anyone at a screen can ask for any id:
        serve only images your payload could name, and never build a URL or a
        path from the id without checking it. Calvin limits ids to
        ``[A-Za-z0-9._~:-]``, at most 200 characters.

        Return raw JPEG, PNG, WebP or GIF bytes (at most
        ``plugin_image_max_item_mb``, 10 MB by default; prefer a small rendition
        when your server offers one), or ``None`` for an unknown id. Calvin
        checks the bytes, scales the image to display size, caches it on disk
        and refetches it after a day. Calvin waits 20 seconds at most. An
        exception becomes a 502 and its text is never shown.
        """
        return None

    async def perform_action(self, name: str, params: dict[str, Any]) -> dict[str, Any]:
        """Run one of the actions declared in ``metadata.actions``.

        Optional. Implement it only together with ``metadata.actions`` (the
        loader rejects one without the other). The host calls it from the
        public route ``POST /api/plugins/{instance_id}/actions/{name}`` only
        for a declared ``name``, with ``params`` already validated against the
        declaration (declared keys only, strict types).

        The route is open to anyone at a screen: enforce your own allowlist
        here (raise ``PluginActionRefused``, mapped to 403). Raise
        ``PluginActionError`` for a failure the caller should see (502); its
        message is shown on screen and must hold no secrets. Any other
        exception becomes a generic 500.

        Returns:
            The new state of what changed. The dict is returned unchanged to
            the (possibly anonymous) caller, so never include config or secrets.
        """
        raise PluginActionError("This plugin has no actions.")


class BackendPlugin(BasePlugin):
    """
    Protocol for backend/infrastructure plugins.

    Backend plugins provide background functionality such as:
    - Scheduled tasks (cron-like jobs)
    - Background workers (long-running processes)
    - Service providers (provide services to other plugins)
    - Data processors (transform/process data)
    - Event publishers (emit events for other plugins to consume)

    Plugins can implement any combination of optional capabilities.

    CAN implement (optional):
    - get_schedule_config(), run_scheduled_task() - Scheduled tasks
    - start_worker(), stop_worker() - Background workers
    - provide_service(), get_provided_services() - Service providers
    - handle_event(), get_subscribed_events() - Event handlers (subscribe to events)
    - emit_event() - Event publisher (publish events, inherited from BasePlugin)
    - fetch() - On-demand fetch/check triggered from the UI
    """

    @property
    def plugin_type(self) -> PluginType:
        """Return backend plugin type."""
        return PluginType.BACKEND

    async def fetch(
        self,
        start_date: str | None = None,
        end_date: str | None = None,
    ) -> dict[str, Any] | None:
        """Run an on-demand fetch/check (e.g. a "check now" UI action).

        Returns a result payload, or None if not supported.
        """
        return None

    # Optional: Scheduled tasks
    async def get_schedule_config(self) -> dict[str, Any] | None:
        """Return schedule configuration if this plugin runs scheduled tasks.

        Returns dict with:
        - interval: int (seconds between runs, e.g., 300 for 5 minutes)
        - cron: str (cron expression, alternative to interval)
        - enabled: bool (whether scheduling is enabled)
        - max_concurrent: int (max concurrent executions, default: 1)

        Returns None if plugin doesn't support scheduled tasks.
        """
        return None

    async def run_scheduled_task(self) -> dict[str, Any]:
        """Execute scheduled task. Called by scheduler if get_schedule_config() returns config.

        Returns:
            Dictionary with execution result:
            - success: bool
            - message: str (optional)
            - data: dict (optional, plugin-specific data)
        """
        raise NotImplementedError("This plugin doesn't support scheduled tasks")

    # Optional: Background workers
    async def start_worker(self) -> None:
        """Start background worker. Called when plugin is enabled.

        This is for long-running background processes that don't fit
        into scheduled tasks.
        """
        pass

    async def stop_worker(self) -> None:
        """Stop background worker. Called when plugin is disabled."""
        pass

    # Optional: Service provider (for other plugins to use)
    async def provide_service(self, service_name: str, **kwargs) -> Any:
        """Provide service to other plugins. Return None if service not supported.

        Args:
            service_name: Name of service (e.g., 'get_weather_data', 'process_image')
            **kwargs: Service-specific arguments

        Returns:
            Service result (type depends on service), or None if not supported
        """
        return None

    async def get_provided_services(self) -> list[str]:
        """Return list of services this plugin provides.

        Returns:
            List of service names (e.g., ['get_weather_data', 'process_image'])
        """
        return []

    # Optional: Event handlers
    async def handle_event(
        self, event_type: str, event_data: dict[str, Any]
    ) -> dict[str, Any] | None:
        """Handle system events. Called when events matching this plugin's interests occur.

        Args:
            event_type: Type of event (e.g., 'image_uploaded', 'plugin_enabled')
            event_data: Event payload (plugin-specific)

        Returns:
            Dictionary with result, or None if event not handled
        """
        return None

    async def get_subscribed_events(self) -> list[str]:
        """Return list of event types this plugin subscribes to.

        Returns:
            List of event type strings (e.g., ['image_uploaded', 'config_changed'])
        """
        return []
