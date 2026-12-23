"""How many unpaired screens are kept, for how long, and who reports for one (calvin-zg5v)."""

import asyncio
from datetime import timedelta
from sqlite3 import OperationalError

import pytest

from app.models.db_models import KioskDB
from app.services import kiosk_registry as kr
from app.services.config_service import config_service
from app.utils.utc import utcnow

pytestmark = [pytest.mark.asyncio, pytest.mark.unit]

START = 1_000_000.0
HASH = "a" * 64
DAY = 24 * 3600


@pytest.fixture
def clock(monkeypatch):
    """``now`` is time passing; ``set_by`` is how far the system time was corrected."""
    state = {"now": START, "set_by": 0.0}
    monkeypatch.setattr(kr, "_now", lambda: state["now"] + state["set_by"])
    monkeypatch.setattr(kr, "_uptime", lambda: state["now"])
    monkeypatch.setattr(
        kr, "utcnow", lambda: utcnow() + timedelta(seconds=state["now"] - START + state["set_by"])
    )
    monkeypatch.setattr(kr, "_clock_offset", 0.0, raising=False)
    monkeypatch.setattr(kr, "_next_drop_check", START + kr.UNSEEN_CHECK_INTERVAL_S)
    return state


async def _ids() -> set[str]:
    return {row.id for row in await KioskDB.objects.all()}


async def _fill(count: int, prefix: str = "old") -> None:
    for n in range(count):
        await KioskDB.objects.create(id=f"{prefix}-{n}", hostname="pi", last_seen=utcnow())


# -- how many ---------------------------------------------------------------


async def test_a_big_home_sets_up_thirty_screens_behind_one_address(test_db, clock):
    for n in range(30):
        await kr.record_kiosk(f"room-{n}", hostname=f"pi-{n}", peer_ip="172.17.0.1")
    assert len(await _ids()) == 30


async def test_new_screens_per_address_are_limited_per_hour(test_db, clock):
    for n in range(kr.NEW_SCREENS_PER_ADDRESS + 1):
        await kr.record_kiosk(f"room-{n}", hostname="pi", peer_ip="192.0.2.1")
    assert len(await _ids()) == kr.NEW_SCREENS_PER_ADDRESS

    await kr.record_kiosk("elsewhere", hostname="pi", peer_ip="192.0.2.2")
    assert "elsewhere" in await _ids()

    clock["now"] += kr.NEW_SCREENS_WINDOW_S
    await kr.record_kiosk("later", hostname="pi", peer_ip="192.0.2.1")
    assert "later" in await _ids()


async def test_ipv6_addresses_of_one_network_share_the_hourly_limit(test_db, clock):
    for n in range(kr.NEW_SCREENS_PER_ADDRESS + 1):
        await kr.record_kiosk(f"room-{n}", hostname="pi", peer_ip=f"2001:db8:0:1::{n + 1:x}")
    assert len(await _ids()) == kr.NEW_SCREENS_PER_ADDRESS
    await kr.record_kiosk("other-net", hostname="pi", peer_ip="2001:db8:0:2::1")
    assert "other-net" in await _ids()


async def test_a_corrected_clock_does_not_prolong_the_hourly_limit(test_db, clock):
    clock["set_by"] = 30 * DAY
    for n in range(kr.NEW_SCREENS_PER_ADDRESS):
        await kr.record_kiosk(f"room-{n}", hostname="pi", peer_ip="192.0.2.1")
    clock["set_by"] = 0
    clock["now"] += kr.NEW_SCREENS_WINDOW_S
    await kr.record_kiosk("later", hostname="pi", peer_ip="192.0.2.1")
    assert "later" in await _ids()


async def test_never_paired_screens_are_limited_in_total(test_db, clock):
    await _fill(kr.NEVER_PAIRED_MAX - 1)
    await kr.record_kiosk("last", hostname="pi", peer_ip="192.0.2.1")
    await kr.record_kiosk("over", hostname="pi", peer_ip="192.0.2.2")
    ids = await _ids()
    assert "last" in ids and "over" not in ids


async def test_the_total_holds_for_screens_that_arrive_together(test_db, clock):
    await _fill(kr.NEVER_PAIRED_MAX - 1)
    await asyncio.gather(
        *(kr.record_kiosk(f"new-{n}", hostname="pi", peer_ip=f"192.0.2.{n}") for n in range(5))
    )
    assert len(await _ids()) == kr.NEVER_PAIRED_MAX


async def test_known_screens_keep_reporting_at_the_limit(test_db, clock):
    await _fill(kr.NEVER_PAIRED_MAX)
    await kr.record_kiosk("old-3", hostname="pi", agent_version="v2", peer_ip="192.0.2.1")
    assert (await KioskDB.objects.get(id="old-3")).agent_version == "v2"


async def test_paired_and_once_paired_screens_do_not_use_up_the_limit(test_db, clock):
    await _fill(kr.NEVER_PAIRED_MAX - 1)
    await kr.set_credential("paired", HASH)
    await kr.set_credential("once-paired", HASH)
    await kr.clear_credential("once-paired")
    await kr.record_kiosk("new", hostname="pi", peer_ip="192.0.2.1")
    assert "new" in await _ids()


async def test_a_screen_can_be_paired_at_the_limit(test_db, clock):
    await _fill(kr.NEVER_PAIRED_MAX)
    await kr.set_credential("by-code", HASH)
    assert await kr.create_paired_kiosk("by-install-code", HASH) is True
    assert {"by-code", "by-install-code"} <= await _ids()


async def test_removing_a_screen_makes_room_for_a_new_one(test_db, clock):
    await _fill(kr.NEVER_PAIRED_MAX)
    await kr.remove_kiosk("old-0")
    await kr.record_kiosk("new", hostname="pi", peer_ip="192.0.2.1")
    assert "new" in await _ids()


# -- how long ---------------------------------------------------------------


async def _old(kiosk_id: str, days: float = 31, **columns) -> None:
    await KioskDB.objects.create(
        id=kiosk_id, hostname="pi", last_seen=utcnow() - timedelta(days=days), **columns
    )


async def _poll_after_an_hour(clock) -> set[str]:
    clock["now"] += kr.UNSEEN_CHECK_INTERVAL_S
    await kr.record_kiosk("live", hostname="live-pi", peer_ip="192.0.2.1")
    return await _ids()


async def test_a_never_paired_screen_not_seen_for_30_days_is_dropped(test_db, clock):
    await _old("gone")
    await _old("away", days=29)
    assert await _poll_after_an_hour(clock) == {"away", "live"}


@pytest.mark.parametrize(
    "columns",
    [
        {"credential_hash": HASH, "paired_at": utcnow()},
        {"paired_at": utcnow()},
        {"overrides": {"displayName": "Kitchen"}},
        {"overrides": {"orientation": "portrait"}},
        {"overrides": {"showUI": False, "orientation": "portrait"}},
        {"overrides": {"tapAnywhereReveal": False}},
        {"display_check": {"runId": "r"}},
        {"display_check_findings": {"writes": "yes"}},
        {"power_hold": {"power": "off"}},
    ],
    ids=[
        "paired",
        "once-paired",
        "named",
        "configured",
        "both",
        "control",
        "checked",
        "findings",
        "power",
    ],
)
async def test_a_screen_someone_set_up_is_never_dropped(test_db, clock, columns):
    await _old("kept", days=400, **columns)
    assert "kept" in await _poll_after_an_hour(clock)


@pytest.mark.parametrize("key", ["showUI", "show_ui"])
async def test_hide_controls_alone_does_not_keep_a_screen(test_db, clock, key):
    await _old("gone", overrides={key: False})
    assert await _poll_after_an_hour(clock) == {"live"}


async def test_a_control_copied_from_the_household_does_not_keep_a_screen(test_db, clock):
    await config_service.set_value("tap_anywhere_reveal", False)
    await config_service.set_value("photo_frame_timeout", 120)
    await _old("gone", overrides={"tapAnywhereReveal": False, "photoFrameTimeout": 120})
    await _old("own", overrides={"tapAnywhereReveal": True})
    assert await _poll_after_an_hour(clock) == {"own", "live"}


async def test_a_removed_screen_that_came_back_is_dropped_like_any_other(test_db, clock):
    await kr.note_kiosk_removed("gone")
    await _old("gone")
    assert await _poll_after_an_hour(clock) == {"live"}
    assert await kr.removed_kiosk_ids() == ["gone"]


async def test_a_corrected_clock_drops_no_live_screen(test_db, clock):
    async def poll(*ids: str) -> None:
        for kiosk_id in ids:
            await kr.record_kiosk(kiosk_id, hostname=kiosk_id, peer_ip="192.0.2.1")

    await poll("one", "two", "three")
    clock["now"] += kr.UNSEEN_CHECK_INTERVAL_S
    clock["set_by"] = 35 * DAY
    await poll("one")
    assert await _ids() == {"one", "two", "three"}
    await poll("two")  # "three" is switched off
    clock["now"] += kr.UNSEEN_CHECK_INTERVAL_S
    await poll("one")
    assert await _ids() == {"one", "two"}


async def test_a_screen_with_no_last_seen_time_is_never_dropped(test_db, clock):
    await KioskDB.objects.create(id="restored", hostname="pi", last_seen=None)
    assert "restored" in await _poll_after_an_hour(clock)


async def test_nothing_is_dropped_in_the_first_hour_after_a_start(test_db, clock):
    await _old("back-soon", days=40)
    clock["now"] += kr.UNSEEN_CHECK_INTERVAL_S - 1
    await kr.record_kiosk("live", hostname="pi", peer_ip="192.0.2.1")
    assert "back-soon" in await _ids()


async def test_a_screen_that_comes_back_after_30_days_is_kept(test_db, clock):
    await _old("back", viewport={"w": 800, "h": 480})
    clock["now"] += kr.UNSEEN_CHECK_INTERVAL_S
    await kr.record_kiosk("back", hostname="pi", peer_ip="192.0.2.1")
    assert (await KioskDB.objects.get(id="back")).viewport == {"w": 800, "h": 480}


# -- who reports for an unpaired screen --------------------------------------


async def _wall(peer_ip: str | None = "192.0.2.10") -> None:
    await kr.record_kiosk("wall", hostname="wall-pi", agent_version="v1", peer_ip=peer_ip)


async def _row() -> KioskDB:
    return await KioskDB.objects.get(id="wall")


async def test_another_computer_does_not_report_for_a_live_screen(test_db, clock):
    await _wall()
    before = (await _row()).model_dump()
    await kr.record_kiosk(
        "wall",
        hostname="laptop",
        agent_version="v9",
        agent_status="error",
        agent_message="rolled back",
        server_key="ab" * 32,
        failed_version="v8",
        viewport={"w": 1, "h": 1},
        peer_ip="192.0.2.77",
    )
    assert (await _row()).model_dump() == before
    assert await kr.kiosk_has_peer("wall", "192.0.2.77") is False
    assert await kr.kiosk_has_peer("wall", "192.0.2.10") is True


async def test_an_update_request_ends_only_with_the_screens_own_report(test_db, clock):
    await _wall()
    await kr.request_agent_update("wall")

    async def report(hostname: str, peer_ip: str) -> bool:
        await kr.record_kiosk(
            "wall",
            hostname=hostname,
            agent_version="v2",
            available_version="v2",
            peer_ip=peer_ip,
        )
        return kr.agent_update_requested((await _row()).overrides)

    assert await report("laptop", "192.0.2.77") is True
    assert await report("wall-pi", "192.0.2.10") is False


async def test_a_failed_update_ends_the_request_only_in_the_screens_own_report(test_db, clock):
    await _wall()
    await kr.request_agent_update("wall")

    async def report(hostname: str, peer_ip: str) -> bool:
        await kr.record_kiosk(
            "wall",
            hostname=hostname,
            agent_version="v1",
            agent_status="error",
            agent_message="rolled back to previous version",
            available_version="v2",
            peer_ip=peer_ip,
        )
        return kr.agent_update_requested((await _row()).overrides)

    # The screen's first poll after the request still carries its old report.
    await kr.record_kiosk("wall", hostname="wall-pi", agent_version="v1", peer_ip="192.0.2.10")
    assert await report("laptop", "192.0.2.77") is True
    assert await report("wall-pi", "192.0.2.10") is False


@pytest.mark.parametrize("name", [None, ""])
async def test_a_caller_without_a_name_does_not_join_a_live_screen(test_db, clock, name):
    await _wall()
    await kr.record_kiosk("wall", hostname=name, agent_version="v9", peer_ip="192.0.2.77")
    assert (await _row()).agent_version == "v1"


@pytest.mark.parametrize(
    "new_address",
    ["192.0.2.55", "2001:db8:0:1:a8bb:ccff:fe00:1", None],
    ids=["dhcp", "ipv6-privacy", "proxy"],
)
async def test_a_screen_with_a_new_address_keeps_reporting(test_db, clock, new_address):
    await _wall()
    clock["now"] += 30
    await kr.record_kiosk("wall", hostname="WALL-PI", agent_version="v2", peer_ip=new_address)
    assert (await _row()).agent_version == "v2"
    if new_address:
        assert await kr.kiosk_has_peer("wall", new_address) is True


async def test_a_renamed_screen_at_its_own_address_keeps_reporting(test_db, clock):
    await _wall()
    await kr.record_kiosk("wall", hostname="hall-pi", peer_ip="192.0.2.10")
    assert (await _row()).hostname == "hall-pi"


async def _poll_for(clock, seconds: int, **poll) -> None:
    for _ in range(seconds // 60):
        clock["now"] += 60
        await kr.record_kiosk("wall", **poll)


async def test_a_new_name_and_address_count_after_five_minutes_of_polling(test_db, clock):
    await _wall()
    new = {"hostname": "new-pi", "peer_ip": "192.0.2.55"}
    await _poll_for(clock, kr.PEER_HOLD_S, **new)
    assert (await _row()).hostname == "wall-pi"
    # A computer that still polls with the first name does not hold it up.
    await _wall()
    await _poll_for(clock, 60, **new)
    assert (await _row()).hostname == "new-pi"
    assert await kr.kiosk_has_peer("wall", "192.0.2.55") is True


async def test_a_busy_database_does_not_restart_the_five_minutes(test_db, clock, monkeypatch):
    await _wall()
    new = {"hostname": "new-pi", "peer_ip": "192.0.2.55"}
    await _poll_for(clock, kr.PEER_HOLD_S, **new)
    write = KioskDB.update
    failures = [OperationalError("database is locked")]

    async def busy_once(self, *args, **kwargs):
        if failures:
            raise failures.pop()
        return await write(self, *args, **kwargs)

    monkeypatch.setattr(KioskDB, "update", busy_once)
    await _poll_for(clock, 60, **new)
    assert not failures
    assert (await _row()).hostname == "new-pi"


async def test_five_minutes_do_not_depend_on_the_system_time(test_db, clock):
    clock["set_by"] = DAY
    await _wall()
    clock["set_by"] = 0
    await _poll_for(clock, kr.PEER_HOLD_S + 60, hostname="new-pi", peer_ip="192.0.2.55")
    assert (await _row()).hostname == "new-pi"


async def test_single_polls_hours_apart_do_not_add_up(test_db, clock):
    await _wall()
    for _ in range(4):
        await kr.record_kiosk("wall", hostname="laptop", peer_ip="192.0.2.77")
        clock["now"] += kr.PEER_IP_TTL_S + 1
    assert (await _row()).hostname == "wall-pi"


async def _screen_is_back(address: str) -> None:
    await kr.record_kiosk("wall", hostname="wall-pi", agent_version="v3", peer_ip=address)
    row = await _row()
    assert (row.hostname, row.agent_version) == ("wall-pi", "v3")
    assert await kr.kiosk_has_peer("wall", address) is True


@pytest.mark.parametrize("address", ["192.0.2.10", "192.0.2.11"], ids=["same", "new-lease"])
async def test_a_screen_reports_whatever_addresses_polled_for_it(test_db, clock, address):
    await _wall()
    for n in range(kr._MAX_PEER_IPS):
        clock["now"] += 1
        await kr.record_kiosk("wall", hostname="wall-pi", peer_ip=f"192.0.2.{70 + n}")
    await kr.record_kiosk("wall", hostname="laptop", agent_version="v9", peer_ip="192.0.2.70")
    clock["now"] += 1
    await _screen_is_back(address)


@pytest.mark.parametrize("hours", [0, 3, 12])
async def test_a_screen_reports_at_once_after_a_quiet_time(test_db, clock, hours):
    await _wall()
    clock["now"] += hours * 3600
    for n in range(20):  # others polled under many names meanwhile
        other = {"hostname": f"laptop-{n}", "peer_ip": f"192.0.2.{100 + n}"}
        await _poll_for(clock, kr.PEER_HOLD_S + 60, **other)
    await _screen_is_back("192.0.2.11")


async def test_a_screen_without_a_name_reports_whatever_named_it(test_db, clock):
    await kr.record_kiosk("wall", agent_version="v1", peer_ip="192.0.2.10")
    for n in range(kr._MAX_PEER_IPS):
        clock["now"] += 1
        await kr.record_kiosk("wall", hostname="laptop", peer_ip=f"192.0.2.{70 + n}")
    await kr.record_kiosk("wall", agent_version="v3", peer_ip="192.0.2.10")
    assert (await _row()).agent_version == "v3"


async def test_a_screen_reports_after_pairing_and_unpairing(test_db, clock):
    await _wall()
    await kr.record_kiosk("wall", hostname="laptop", peer_ip="192.0.2.10")
    await kr.set_credential("wall", HASH)
    await kr.clear_credential("wall")
    await _screen_is_back("192.0.2.11")


async def test_screens_that_share_one_address_all_keep_reporting(test_db, clock):
    for n in range(10):
        await kr.record_kiosk(f"room-{n}", hostname=f"pi-{n}", peer_ip="172.17.0.1")
    clock["now"] += 60
    for n in range(10):
        await kr.record_kiosk(
            f"room-{n}", hostname=f"pi-{n}", agent_version="v2", peer_ip="172.17.0.1"
        )
    assert {row.agent_version for row in await KioskDB.objects.all()} == {"v2"}


async def test_a_screen_behind_a_proxy_is_not_joined_from_another_address(test_db, clock):
    await _wall(peer_ip=None)
    await kr.record_kiosk("wall", hostname="laptop", peer_ip="192.0.2.77")
    assert (await _row()).hostname == "wall-pi"
    assert await kr.kiosk_has_peer("wall", "192.0.2.77") is False
    await kr.record_kiosk("wall", hostname="wall-pi", agent_version="v2", peer_ip=None)
    assert (await _row()).agent_version == "v2"


async def test_a_screen_set_up_in_settings_first_takes_its_first_caller(test_db, clock):
    await kr.set_overrides("wall", {"displayName": "Wall"})
    await _wall()
    assert (await _row()).hostname == "wall-pi"


async def test_a_poll_that_proves_the_screen_always_counts(test_db, clock):
    await kr.set_credential("wall", HASH)
    await kr.record_kiosk("wall", hostname="wall-pi", peer_ip="192.0.2.10", authenticated=True)
    await kr.record_kiosk("wall", hostname="renamed", peer_ip="192.0.2.55", authenticated=True)
    assert (await _row()).hostname == "renamed"
