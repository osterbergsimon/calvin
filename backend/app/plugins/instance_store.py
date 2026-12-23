"""Saving plugin types and instances: one save of a plugin at a time, changed columns only.

Every save reads the stored row, puts in what its request carries and writes it,
all inside ``saving(type_id)``. So saves of one plugin take effect in the order
they came in, and none works from a row another save has changed since.

What can take its time comes afterwards, outside ``saving``: checking an address
over the network, the plugin's ``validate_config``, ``configure``, start and
cleanup. Inside run only the database and the plugin class's synchronous hooks
that shape settings, such as ``normalize_config``.

If the plugin then refuses what was stored, ``Save.take_back`` undoes it setting
by setting: back to the last accepted value, except where a later save has put
its own.

Lock order: whoever holds ``saving`` takes no instance's lifecycle lock
(``PluginManager.get_lifecycle_lock``) and no reinstall lock. The other way round
is fine, so none of them can wait for another in a circle.
"""

import asyncio
import json
from collections.abc import AsyncIterator, Collection
from contextlib import asynccontextmanager
from typing import Any
from weakref import WeakValueDictionary

from app.models.db_models import PluginDB, PluginTypeDB, utcnow
from app.utils.db_retry import retry_on_db_locked

# Kept only while someone holds or waits for them.
_save_locks: WeakValueDictionary[str, asyncio.Lock] = WeakValueDictionary()


@asynccontextmanager
async def saving(type_id: str) -> AsyncIterator[None]:
    """Hold the saves of one plugin type, its settings and its instances. Not reentrant."""
    lock = _save_locks.get(type_id)
    if lock is None:
        lock = _save_locks[type_id] = asyncio.Lock()
    async with lock:
        yield


@retry_on_db_locked(max_retries=5, initial_delay=0.1, max_delay=1.0)
async def save_columns(row: PluginDB | PluginTypeDB, **changes: Any) -> None:
    """Write only these columns of a row, retrying while SQLite is locked (R11)."""
    for column, value in {**changes, "updated_at": utcnow()}.items():
        setattr(row, column, value)
    await row.update(_columns=[*changes, "updated_at"])


async def switch_row_off(instance_id: str) -> bool:
    """Record that an instance is off. False if it is not stored."""
    row = await PluginDB.objects.get_or_none(id=instance_id)
    if row is None:
        return False
    await save_columns(row, enabled=False)
    return True


@retry_on_db_locked(max_retries=5, initial_delay=0.1, max_delay=1.0)
async def _delete_row(instance_id: str) -> None:
    row = await PluginDB.objects.get_or_none(id=instance_id)
    if row is not None:
        await row.delete()


async def stored_type_settings(type_id: str) -> dict[str, Any]:
    """The saved settings of a plugin type, empty if there are none."""
    from app.services.config_service import config_service

    value = await config_service.get_value(f"plugin_{type_id}_config")
    try:
        stored = json.loads(value) if value else {}
    except json.JSONDecodeError:
        stored = {}
    return stored if isinstance(stored, dict) else {}


# One stored value: the table, the row, the column and, in a JSON column, the key.
Slot = tuple[str, str, str, str | None]
SETTINGS = "settings"  # the "table" of the saved settings of plugin types
_MISSING: Any = object()

# The values of the slots that saves still in flight have written, oldest first,
# each with its save. None instead of a save: an accepted value. The first is one.
_in_flight: dict[Slot, list[tuple["Save | None", Any]]] = {}


def _slot(row: PluginDB | PluginTypeDB, column: str) -> Slot:
    return (type(row).__name__, str(row.pk), column, None)


def type_settings_slot(type_id: str) -> Slot:
    """The saved settings of a plugin type."""
    return (SETTINGS, type_id, "value", None)


def _forget_if_settled(slot: Slot) -> None:
    if all(owner is None for owner, _ in _in_flight.get(slot, [])):
        _in_flight.pop(slot, None)


def _with(values: dict[str, Any], key: str, value: Any) -> None:
    if value is _MISSING:
        values.pop(key, None)
    else:
        values[key] = value


def settings_for(save: "Save | None", slot: Slot, stored: dict[str, Any]) -> dict[str, Any]:
    """The accepted settings in a JSON column, with those of ``save`` put in.

    ``stored`` is the column as it is now, which also has what other saves in
    flight have written.
    """
    settings = dict(stored)
    for (*column, key), history in _in_flight.items():
        if key is not None and tuple(column) == slot[:3]:
            _with(settings, key, [v for owner, v in history if owner in (None, save)][-1])
    return settings


def instance_settings(save: "Save | None", row: PluginDB) -> dict[str, Any]:
    """``settings_for`` an instance's config: what ``configure()`` is to be tried with."""
    return settings_for(save, _slot(row, "config"), row.config or {})


class Save:
    """What one request has stored, until the plugin has accepted or refused it.

    Everything but ``accept`` is called while holding ``saving``.
    """

    def __init__(self) -> None:
        self._slots: set[Slot] = set()
        self._created: str | None = None

    async def create(self, row: dict[str, Any]) -> None:
        """Store a new instance."""

        @retry_on_db_locked(max_retries=5, initial_delay=0.1, max_delay=1.0)
        async def insert() -> None:
            await PluginDB.objects.create(**row)

        await insert()
        self._created = row["id"]

    async def write(
        self, row: PluginDB | PluginTypeDB, carried: Collection[str] = (), **changes: Any
    ) -> None:
        """``save_columns``, noting what it replaces. For ``carried`` see ``note``."""
        before = {column: getattr(row, column) for column in changes}
        await save_columns(row, **changes)
        for column, after in changes.items():
            self.note(_slot(row, column), before[column], after, carried)

    async def write_type_settings(
        self,
        type_id: str,
        before: dict[str, Any],
        after: dict[str, Any],
        carried: Collection[str] = (),
    ) -> None:
        """Store the saved settings of a plugin type."""
        await _write_type_settings(type_id, after)
        self.note(type_settings_slot(type_id), before, after, carried)

    def note(self, slot: Slot, before: Any, after: Any, carried: Collection[str] = ()) -> None:
        """Note a value that was written.

        Of a JSON column those keys count that changed and those in ``carried``:
        the settings the request names, also with a value that is stored already.
        """
        if not isinstance(after, dict):
            self._note_value(slot, before, after)
            return
        before = before or {}
        for key in {*before, *after, *carried}:
            old, new = before.get(key, _MISSING), after.get(key, _MISSING)
            if key in carried or old is _MISSING or new is _MISSING or old != new:
                self._note_value((*slot[:3], key), old, new)

    def _note_value(self, slot: Slot, before: Any, after: Any) -> None:
        history = _in_flight.setdefault(slot, [(None, before)])
        if history[-1][1] != before:
            # Written by the host itself, for example an instance it switched off.
            history.append((None, before))
        history[:] = [entry for entry in history if entry[0] is not self]
        history.append((self, after))
        self._slots.add(slot)

    def replaces_unanswered(self) -> bool:
        """Whether it wrote another value over one that another save still has in flight."""
        for slot in self._slots:
            history = _in_flight.get(slot, [])
            own = [value for owner, value in history if owner is self]
            if any(owner not in (None, self) and value != own[0] for owner, value in history):
                return True
        return False

    def accept(self) -> None:
        """Let go of what was written. Does nothing after ``take_back``."""
        for slot in self._slots:
            history = _in_flight.get(slot, [])
            for i, (owner, value) in enumerate(history):
                if owner is self:
                    history[: i + 1] = [(None, value)]
                    break
            _forget_if_settled(slot)
        self._slots.clear()

    async def take_back(self) -> None:
        """Undo what was written, except what has been replaced since.

        An instance this save created goes as a whole.
        """
        if self._created is not None:
            await _delete_row(self._created)
            for slot in [s for s in _in_flight if s[:2] == (PluginDB.__name__, self._created)]:
                del _in_flight[slot]
        undo: dict[Slot, tuple[Any, Any]] = {}
        for slot in self._slots:
            history = _in_flight.get(slot, [])
            at = next((i for i, entry in enumerate(history) if entry[0] is self), None)
            if at is None:
                continue
            wrote = history.pop(at)[1]
            if at == len(history):
                undo[slot] = (wrote, history[-1][1])
            _forget_if_settled(slot)
        self._slots.clear()
        for table, row_id in {slot[:2] for slot in undo}:
            await _put_back(
                table, row_id, {s: v for s, v in undo.items() if s[:2] == (table, row_id)}
            )


async def _write_type_settings(type_id: str, settings: dict[str, Any]) -> None:
    from app.services.config_service import config_service

    await config_service.set_value(f"plugin_{type_id}_config", json.dumps(settings))


async def _put_back(table: str, row_id: str, undo: dict[Slot, tuple[Any, Any]]) -> None:
    """Replace each value that is still the one written: ``{slot: (written, back)}``."""
    row: Any = None
    if table == SETTINGS:
        now = {"value": await stored_type_settings(row_id)}
    else:
        row = await (
            PluginDB.objects.get_or_none(id=row_id)
            if table == PluginDB.__name__
            else PluginTypeDB.objects.get_or_none(type_id=row_id)
        )
        if row is None:
            return
        now = {slot[2]: getattr(row, slot[2]) for slot in undo}
    changes: dict[str, Any] = {}
    for (_, _, column, key), (written, back) in undo.items():
        if key is None:
            if now[column] == written:
                changes[column] = back
            continue
        values = changes.get(column, now[column]) or {}
        if values.get(key, _MISSING) == written:
            changes[column] = dict(values)
            _with(changes[column], key, back)
    if not changes:
        return
    if row is None:
        await _write_type_settings(row_id, changes["value"])
    else:
        await save_columns(row, **changes)
