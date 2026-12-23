"""The retired Light and Dark themes are moved to Calvin on the server (calvin-r1zq)."""

import json

import pytest
from sqlalchemy.exc import OperationalError

from app.models.db_models import ConfigDB, KioskDB, PluginTypeDB
from app.services.theme_installer import theme_installer

pytestmark = [pytest.mark.unit, pytest.mark.asyncio]

SPELLINGS = ("selected_theme", "selectedTheme")


@pytest.fixture(autouse=True)
def themes_dir(tmp_path, monkeypatch):
    path = tmp_path / "installed-themes"
    path.mkdir()
    monkeypatch.setattr(theme_installer, "themes_dir", path)
    return path


@pytest.fixture(autouse=True)
def no_retry_delay(monkeypatch):
    async def at_once(_seconds):
        return None

    monkeypatch.setattr("app.utils.db_retry.asyncio.sleep", at_once)


def install(themes_dir, theme_id):
    (themes_dir / theme_id).mkdir()
    (themes_dir / theme_id / "theme.json").write_text(json.dumps({"id": theme_id}))


async def migrate():
    from app.services.legacy_mode_themes import migrate_legacy_mode_themes

    return await migrate_legacy_mode_themes()


async def listed(theme_id):
    """The row every install writes, and only an uninstall removes."""
    await PluginTypeDB.objects.create(type_id=theme_id, plugin_type="theme", name=theme_id)


async def household(**rows):
    for key, value in rows.items():
        await ConfigDB.objects.create(key=key, value=value, value_type="string")


async def screen(kiosk_id, layer):
    await KioskDB.objects.create(id=kiosk_id, overrides=layer)


async def snapshot():
    """Every stored config row and every layer, exactly as stored."""
    config = {r.key: (r.value, r.value_type) for r in await ConfigDB.objects.all()}
    layers = {r.id: json.dumps(r.overrides) for r in await KioskDB.objects.all()}
    return config, layers


async def layer_of(kiosk_id):
    return (await KioskDB.objects.get(id=kiosk_id)).overrides


async def seen_by(kiosk_id=None):
    """(theme, mode) as a browser gets them: the household's, or one screen's."""
    from app.api.routes.config import build_global_config
    from app.services import kiosk_registry as kr

    config = await build_global_config()
    if kiosk_id:
        config = kr.merge_overrides(config, await kr.get_overrides(kiosk_id))
    return config["selectedTheme"], config["themeMode"]


# --- the household -----------------------------------------------------------


@pytest.mark.parametrize("key", SPELLINGS)
@pytest.mark.parametrize(("theme", "mode_after"), [("light", "time"), ("dark", "dark")])
async def test_household_choice_becomes_calvin(test_db, key, theme, mode_after):
    await household(**{key: theme, "theme_mode": "time", "type_theme": "marquee"})

    assert await migrate() == []

    assert await seen_by() == (None, mode_after)
    config, _ = await snapshot()
    assert config == {
        key: (None, "string"),
        "theme_mode": (mode_after, "string"),
        "type_theme": ("marquee", "string"),
    }


async def test_a_household_mode_in_the_other_spelling_still_turns_dark(test_db):
    await household(selectedTheme="dark", themeMode="light")
    await migrate()
    assert await seen_by() == (None, "dark")


async def test_a_shadowed_household_spelling_does_not_come_back(test_db):
    """The page reads selected_theme first: clearing it must not reveal the other one."""
    await household(selected_theme="light", selectedTheme="ocean", theme_mode="auto")
    await migrate()
    assert await seen_by() == (None, "auto")


async def test_a_shadowed_retired_household_choice_does_not_turn_the_house_dark(test_db):
    await household(selected_theme="ocean", selectedTheme="dark", theme_mode="light")
    await migrate()
    assert await seen_by() == ("ocean", "light")


# --- one screen --------------------------------------------------------------


async def test_a_screens_light_becomes_an_explicit_calvin(test_db):
    await household(selected_theme="ocean", theme_mode="time")
    for key in SPELLINGS:
        await screen(key, {"orientation": "portrait", key: "light", "_flag": True})
    before, _ = await snapshot()

    assert await migrate() == []

    for key in SPELLINGS:
        assert await layer_of(key) == {"orientation": "portrait", key: None, "_flag": True}
        # Not the household's Ocean: an absent value would show it.
        assert await seen_by(key) == (None, "time")
    assert (await snapshot())[0] == before


async def test_a_screens_dark_turns_only_that_screen_dark(test_db):
    await household(selected_theme="ocean", theme_mode="light")
    cases = {
        f"{key}-{mode_key}": (key, mode_key)
        for key in SPELLINGS
        for mode_key in ("themeMode", "theme_mode", None)
    }
    for kiosk_id, (key, mode_key) in cases.items():
        mode = {mode_key: "auto"} if mode_key else {}
        await screen(kiosk_id, {key: "dark", "displayName": "Kitchen", **mode})
    await screen("hallway", {"displayName": "Hallway"})
    before, _ = await snapshot()

    assert await migrate() == []

    for kiosk_id, (key, mode_key) in cases.items():
        assert await layer_of(kiosk_id) == {
            key: None,
            "displayName": "Kitchen",
            mode_key or "themeMode": "dark",
        }
        assert await seen_by(kiosk_id) == (None, "dark")
    assert await layer_of("hallway") == {"displayName": "Hallway"}
    assert await seen_by("hallway") == ("ocean", "light")
    assert (await snapshot())[0] == before


async def test_a_screen_with_both_spellings_keeps_the_one_it_shows(test_db):
    await household(theme_mode="light")
    cases = [
        # merge_overrides lets the last spelling win, unlike the household.
        ({"selectedTheme": "dark", "selected_theme": "ocean"}, ("ocean", "light")),
        ({"selectedTheme": "ocean", "selected_theme": "dark"}, (None, "dark")),
        ({"selectedTheme": "dark", "selected_theme": "light"}, (None, "light")),
        # A value the layer's schema drops never counted.
        ({"selectedTheme": "dark", "selected_theme": 5}, (None, "dark")),
        ({"selectedTheme": "dark", "themeMode": "sepia"}, (None, "dark")),
    ]
    for number, (layer, _) in enumerate(cases):
        await screen(f"screen-{number}", layer)
    await migrate()
    for number, (layer, expected) in enumerate(cases):
        assert await seen_by(f"screen-{number}") == expected, layer


@pytest.mark.parametrize("mode", ["light", "auto", "time", None])
async def test_a_screen_with_its_own_theme_keeps_its_mode_when_the_house_turns_dark(test_db, mode):
    await household(selected_theme="dark", **({"theme_mode": mode} if mode else {}))
    own = {
        "light": ({"selectedTheme": "light"}, None),
        "ocean": ({"selectedTheme": "ocean"}, "ocean"),
        "calvin": ({"selected_theme": None}, None),
        "bad-mode": ({"selectedTheme": "ocean", "theme_mode": "sepia"}, "ocean"),
    }
    for kiosk_id, (layer, _) in own.items():
        await screen(kiosk_id, layer)
    await screen("with-mode", {"selectedTheme": "ocean", "theme_mode": "time"})
    # These show the household's Dark, so they turn dark with it.
    await screen("follows", {"displayName": "Hall"})
    await screen("dark", {"selectedTheme": "dark"})

    assert await migrate() == []

    assert await seen_by() == (None, "dark")
    for kiosk_id, (_, theme) in own.items():
        assert await seen_by(kiosk_id) == (theme, mode or "auto"), kiosk_id
    assert await layer_of("with-mode") == {"selectedTheme": "ocean", "theme_mode": "time"}
    assert await layer_of("follows") == {"displayName": "Hall"}
    assert await seen_by("follows") == (None, "dark")
    assert await seen_by("dark") == (None, "dark")

    after = await snapshot()
    await migrate()
    assert await snapshot() == after


async def test_a_heartbeat_or_a_newer_save_is_not_overwritten(test_db, monkeypatch):
    """Both land between the migration's read and its write."""
    from app.services import kiosk_registry as kr

    await screen("kitchen", {"selectedTheme": "dark"})
    await screen("office", {"selectedTheme": "dark"})
    real = test_db.execute
    landed = []

    async def after_the_others(query, *args, **kwargs):
        if str(query).startswith("UPDATE kiosks SET overrides = :new") and not landed:
            landed.append(True)
            await kr.record_kiosk("kitchen", agent_version="2.0")
            await kr.set_overrides("office", {"selectedTheme": "ocean"})
        return await real(query, *args, **kwargs)

    monkeypatch.setattr(test_db, "execute", after_the_others)
    await migrate()

    assert landed
    kitchen = await KioskDB.objects.get(id="kitchen")
    assert kitchen.agent_version == "2.0"
    assert kitchen.overrides == {"selectedTheme": None, "themeMode": "dark"}
    assert await layer_of("office") == {"selectedTheme": "ocean"}


# --- what it leaves alone ----------------------------------------------------


async def test_everything_else_is_left_exactly_as_it_was(test_db):
    await household(selected_theme="None", theme_mode="light", odd="dark", theme="light")
    await screen("a", {"selectedTheme": "ocean", "themeMode": "dark"})
    await screen("b", {"selectedTheme": None, "note": "dark"})
    await screen("c", {})
    await screen("d", None)
    await screen("e", {"selectedTheme": "Dark"})
    before = await snapshot()

    assert await migrate() == []
    assert await snapshot() == before


@pytest.mark.parametrize("theme", ["light", "dark"])
async def test_an_installed_theme_with_that_id_is_never_touched(test_db, themes_dir, theme):
    other = {"light": "dark", "dark": "light"}[theme]
    install(themes_dir, theme)
    await household(selected_theme=theme, theme_mode="auto")
    await screen("mine", {"selectedTheme": theme})
    await screen("retired", {"selectedTheme": other})
    before = await snapshot()

    assert await migrate() == []

    after = await snapshot()
    assert after[0] == before[0]
    assert after[1]["mine"] == before[1]["mine"]
    # The other id is still the retired theme.
    assert (await layer_of("retired"))["selectedTheme"] is None


async def test_an_installed_theme_with_a_damaged_file_is_never_touched(test_db, themes_dir):
    install(themes_dir, "dark")
    (themes_dir / "dark" / "theme.json").write_text("{not json")
    await household(selected_theme="dark", theme_mode="auto")
    before = await snapshot()
    await migrate()
    assert await snapshot() == before


@pytest.mark.parametrize("theme", ["light", "dark"])
async def test_a_listed_theme_whose_files_are_gone_is_left_alone(test_db, theme):
    """An unmounted drive leaves an empty themes folder; the database still lists the theme."""
    await listed(theme)
    await household(selected_theme=theme, theme_mode="light")
    await screen("mine", {"selectedTheme": theme})
    before = await snapshot()

    warnings = await migrate()

    assert await snapshot() == before
    assert len(warnings) == 1 and repr(theme) in warnings[0]


async def test_a_plugin_that_is_no_theme_does_not_keep_the_choice(test_db):
    await PluginTypeDB.objects.create(type_id="light", plugin_type="service", name="Lamps")
    await household(selected_theme="light", theme_mode="time")
    assert await migrate() == []
    assert await seen_by() == (None, "time")


async def test_a_second_run_changes_nothing(test_db):
    await household(selected_theme="dark", theme_mode="auto")
    await screen("a", {"selectedTheme": "dark"})
    await screen("b", {"selected_theme": "light"})
    await migrate()
    after_first = await snapshot()

    # A choice made after the first run is kept too.
    assert await migrate() == []
    assert await snapshot() == after_first
    await ConfigDB.objects.filter(key="theme_mode").update(value="light")
    await migrate()
    assert await seen_by() == (None, "light")


# --- trouble -----------------------------------------------------------------


def locked():
    return OperationalError("stmt", {}, Exception("database is locked"))


async def _lock_each_statement(monkeypatch, database, times):
    """Every statement fails ``times`` times before it runs, reads and writes alike."""
    seen: dict[str, int] = {}
    for name in ("execute", "fetch_all", "fetch_one"):
        real = getattr(database, name)

        def wrap(real):
            async def flaky(query, *args, **kwargs):
                count = seen.get(str(query), 0)
                seen[str(query)] = count + 1
                if count < times:
                    raise locked()
                return await real(query, *args, **kwargs)

            return flaky

        monkeypatch.setattr(database, name, wrap(real))
    return seen


async def test_a_locked_database_is_waited_out(test_db, monkeypatch):
    await household(selected_theme="dark", theme_mode="auto", type_theme="marquee")
    await screen("kitchen", {"selectedTheme": "dark", "displayName": "Kitchen"})
    with monkeypatch.context() as patch:
        seen = await _lock_each_statement(patch, test_db, times=1)
        assert await migrate() == []
    assert seen, "the lock was never met"

    assert await seen_by() == (None, "dark")
    assert await layer_of("kitchen") == {
        "selectedTheme": None,
        "displayName": "Kitchen",
        "themeMode": "dark",
    }


async def test_a_database_that_stays_locked_changes_nothing_and_does_not_raise(
    test_db, monkeypatch
):
    await household(selected_theme="dark", theme_mode="auto")
    await screen("kitchen", {"selectedTheme": "dark"})
    before = await snapshot()
    with monkeypatch.context() as patch:
        await _lock_each_statement(patch, test_db, times=10_000)
        warnings = await migrate()
    assert warnings and all("next restart" in w for w in warnings)
    assert await snapshot() == before

    # The next start finishes it.
    assert await migrate() == []
    assert await seen_by() == (None, "dark")


async def test_a_failure_between_the_two_household_writes_is_finished_next_time(
    test_db, monkeypatch
):
    """The mode is written first: the theme still says dark, so nothing is lost."""
    await household(selected_theme="dark", theme_mode="light")
    real = test_db.execute

    async def no_theme_write(query, *args, **kwargs):
        if str(query).startswith("UPDATE config"):
            raise RuntimeError("power cut")
        return await real(query, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(test_db, "execute", no_theme_write)
        assert await migrate()
    assert await seen_by() == ("dark", "dark")
    assert await migrate() == []
    assert await seen_by() == (None, "dark")


async def test_a_broken_layer_is_kept_and_the_others_still_move(test_db):
    await household(selected_theme="light", theme_mode="auto")
    broken = ['"dark"', "[1, 2]", "5", "{not json", '{"selectedTheme": ["dark"]}', ""]
    for number, raw in enumerate(broken):
        await screen(f"a-{number}", {})
        await test_db.execute(
            "UPDATE kiosks SET overrides = :raw WHERE id = :id", {"raw": raw, "id": f"a-{number}"}
        )
    await screen("kitchen", {"selectedTheme": "dark"})

    await migrate()

    rows = await test_db.fetch_all("SELECT overrides FROM kiosks WHERE id != 'kitchen' ORDER BY id")
    # SQLite keeps a bare number in this column as one.
    assert [str(row[0]) for row in rows] == broken
    assert await seen_by() == (None, "auto")
    kitchen = await test_db.fetch_one("SELECT overrides FROM kiosks WHERE id = 'kitchen'")
    assert json.loads(kitchen[0]) == {"selectedTheme": None, "themeMode": "dark"}


async def test_a_broken_household_row_does_not_stop_it(test_db):
    await ConfigDB.objects.create(key="display_schedule", value="{oops", value_type="json")
    await ConfigDB.objects.create(key="selectedTheme", value=None, value_type="string")
    await household(selected_theme="dark", theme_mode="auto")
    await migrate()
    config, _ = await snapshot()
    assert config["selected_theme"] == (None, "string")
    assert config["theme_mode"] == ("dark", "string")
    assert config["display_schedule"] == ("{oops", "json")


async def test_a_missing_themes_folder_leaves_the_choices_alone(test_db, monkeypatch, tmp_path):
    """Not knowing whether the theme is installed is a reason to wait."""
    await household(selected_theme="dark", theme_mode="auto")
    await screen("kitchen", {"selectedTheme": "light"})
    before = await snapshot()
    monkeypatch.setattr(theme_installer, "themes_dir", tmp_path / "not-mounted")
    assert await migrate()
    assert await snapshot() == before


async def test_an_unreadable_theme_list_leaves_the_choices_alone(test_db, monkeypatch):
    await household(selected_theme="dark", theme_mode="auto")
    before = await snapshot()
    real = test_db.fetch_all

    async def no_list(query, *args, **kwargs):
        if "plugin_types" in str(query):
            raise RuntimeError("damaged")
        return await real(query, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(test_db, "fetch_all", no_list)
        assert await migrate()
    assert await snapshot() == before


# --- startup -----------------------------------------------------------------


async def _start(monkeypatch):
    from app import main

    async def noop(*_args, **_kwargs):
        return None

    for step in (
        "_initialize_database",
        "_initialize_plugins",
        "_restore_on_start",
        "_start_schedulers",
        "_sync_display_orientation",
        "_shutdown_services",
    ):
        monkeypatch.setattr(main, step, noop)
    monkeypatch.setattr(main, "_ensure_kiosk_signing_key", lambda: None)
    monkeypatch.setattr(main, "_start_warmup_tasks", lambda: [])
    monkeypatch.setattr("app.database.connect_db", noop)
    monkeypatch.setattr("app.database.disconnect_db", noop)
    monkeypatch.setattr("app.utils.legacy_data.migrate_legacy_data", lambda _settings: None)
    async with main.lifespan(main.app):
        return True


async def test_startup_moves_the_household_and_each_screen(test_db, monkeypatch):
    await household(selected_theme="light", theme_mode="time")
    await screen("kitchen", {"selectedTheme": "dark"})
    assert await _start(monkeypatch)
    assert await seen_by() == (None, "time")
    assert await seen_by("kitchen") == (None, "dark")


async def test_a_failure_never_stops_startup(test_db, monkeypatch, tmp_path):
    await household(selected_theme="dark", theme_mode="auto")
    monkeypatch.setattr(theme_installer, "themes_dir", tmp_path / "not-mounted")
    assert await _start(monkeypatch)
    assert await seen_by() == ("dark", "auto")
