import { describe, expect, it } from "vitest";
import {
  buildClockBarDesign,
  defaultClockBarDesign,
  resolveClockBarDesign,
  hideTileInDesign,
  showTileInDesign,
  tileShownInDesign,
} from "@/utils/clockBarDesign";

const tile = (id, config = {}) => ({
  id,
  name: `Tile ${id}`,
  statusbar_schema: { kind: "status" },
  config,
});

const config = patch => ({ ...patch });

const shape = (result, name = "horizontal") => result[name];

describe("resolveClockBarDesign — legacy migration", () => {
  it("renders today's default bar when no key is stored", () => {
    const design = shape(resolveClockBarDesign(config({}), []));

    expect(design.zones).toEqual({
      left: ["logo", "room", "pageDots"],
      center: ["time"],
      right: ["status"],
    });
    expect(design.hidden).toEqual(["date"]);
    expect(design.parts.time.seconds).toBe(false);
    expect(design.parts.time.size).toBe("m");
    expect(design.parts.date.underTime).toBe(false);
    expect(design.barHeight).toBe("normal");
    expect(design.paddingPx).toBe(8);
    expect(design.tileSize).toBe("m");
    expect(design.tileSizePx).toBe(16);
  });

  it("shows the date where it sits today when clockShowDate is on", () => {
    const design = shape(resolveClockBarDesign(config({ clockShowDate: true }), []));

    expect(design.zones.center).toEqual(["time", "date"]);
    expect(design.hidden).not.toContain("date");
    expect(design.parts.date.visible).toBe(true);
  });

  it("maps clockShowSeconds to Time › Show seconds", () => {
    const design = shape(resolveClockBarDesign(config({ clockShowSeconds: true }), []));
    expect(design.parts.time.seconds).toBe(true);
  });

  it("maps clockBarShowLogo false to the logo on the Not shown shelf", () => {
    const design = shape(resolveClockBarDesign(config({ clockBarShowLogo: false }), []));

    expect(design.zones.left).not.toContain("logo");
    expect(design.hidden).toContain("logo");
  });

  it("maps clockBarLayout two-lines to Date › Under the time", () => {
    const design = shape(
      resolveClockBarDesign(config({ clockShowDate: true, clockBarLayout: "two-lines" }), [])
    );

    expect(design.parts.date.underTime).toBe(true);
    expect(design.parts.date.adjacentToTime).toBe(true);
  });

  it.each([
    ["upright", "upright", "line"],
    ["single-line", "upright", "line"],
    ["two-lines", "upright", "line"],
    ["compact-time", "stacked", "line"],
    ["compact-time-date", "stacked", "stacked"],
    ["vertical-compact", "stacked", "line"],
  ])(
    "maps clockBarVerticalLayout %s to time %s and date %s",
    (legacyLayout, timeStyle, dateStyle) => {
      const main = shape(
        resolveClockBarDesign(
          config({ clockShowDate: true, clockBarVerticalLayout: legacyLayout }),
          []
        ),
        "vertical"
      );

      expect(main.parts.time.style).toBe(timeStyle);
      expect(main.parts.date.style).toBe(dateStyle);
      // The side bar always puts the date under the time.
      expect(main.parts.date.underTime).toBe(true);
    }
  );

  it("reads the older vertical-compact clockBarLayout when the vertical key is unset", () => {
    const main = shape(
      resolveClockBarDesign(config({ clockBarLayout: "vertical-compact" }), []),
      "vertical"
    );
    expect(main.parts.time.style).toBe("stacked");
  });

  it("keeps the side bar's room name off by default, as today", () => {
    const main = shape(resolveClockBarDesign(config({}), []), "vertical");
    expect(main.zones).toEqual({
      top: ["logo", "pageDots"],
      middle: ["time"],
      bottom: ["status"],
    });
    expect(main.hidden).toContain("room");
    expect(main.hidden).toContain("date");
  });

  it.each([
    ["clockBarFontSize", 16, "m"],
    ["clockBarFontSize", 24, "l"],
    ["clockBarFontSize", 14, "s"],
    ["clockBarFontSize", 32, "xl"],
    ["clockBarFontSize", 22, 22],
  ])("maps horizontal %s %s to step %s", (key, value, expected) => {
    const design = shape(resolveClockBarDesign(config({ [key]: value }), []));
    expect(design.parts.time.size).toBe(expected);
    expect(design.parts.time.sizePx).toBe(value);
  });

  it.each([
    ["clockBarDateFontSize", 14, "m"],
    ["clockBarDateFontSize", 12, "s"],
    ["clockBarDateFontSize", 18, "l"],
  ])("maps horizontal %s %s to step %s", (key, value, expected) => {
    const design = shape(resolveClockBarDesign(config({ [key]: value }), []));
    expect(design.parts.date.size).toBe(expected);
    expect(design.parts.date.sizePx).toBe(value);
  });

  it.each([
    ["clockBarPadding", 4, "slim", 4],
    ["clockBarPadding", 8, "normal", 8],
    ["clockBarPadding", 12, "roomy", 12],
    ["clockBarPadding", 0, 0, 0],
    ["clockBarPadding", 10, 10, 10],
  ])("maps horizontal %s %s to bar height %s", (key, value, step, px) => {
    const design = shape(resolveClockBarDesign(config({ [key]: value }), []));
    expect(design.barHeight).toBe(step);
    expect(design.paddingPx).toBe(px);
  });

  it.each([
    ["clockBarPluginItemSize", 14, "s", 14],
    ["clockBarPluginItemSize", 16, "m", 16],
    ["clockBarPluginItemSize", 20, "l", 20],
  ])("maps horizontal %s %s to tile size %s", (key, value, step, px) => {
    const design = shape(resolveClockBarDesign(config({ [key]: value }), []));
    expect(design.tileSize).toBe(step);
    expect(design.tileSizePx).toBe(px);
  });

  it.each([
    ["clockBarVerticalFontSize", 18, "m", 18],
    ["clockBarVerticalFontSize", 28, "l", 28],
    ["clockBarVerticalFontSize", 36, "xl", 36],
    ["clockBarVerticalFontSize", 14, "s", 14],
  ])("maps vertical %s %s to step %s", (key, value, step, px) => {
    const main = shape(resolveClockBarDesign(config({ [key]: value }), []), "vertical");
    expect(main.parts.time.size).toBe(step);
    expect(main.parts.time.sizePx).toBe(px);
  });

  it.each([
    ["clockBarVerticalDateFontSize", 11, "m", 11],
    ["clockBarVerticalDateFontSize", 10, "s", 10],
    ["clockBarVerticalDateFontSize", 14, "l", 14],
    ["clockBarVerticalPadding", 4, "slim", 4],
    ["clockBarVerticalPadding", 12, "roomy", 12],
    ["clockBarVerticalPluginItemSize", 20, "l", 20],
  ])("maps vertical %s %s on the side bar", (key, value, step, px) => {
    const main = shape(resolveClockBarDesign(config({ [key]: value }), []), "vertical");
    const design = main;
    if (key.includes("Padding")) {
      expect(design.barHeight).toBe(step);
      expect(design.paddingPx).toBe(px);
    } else if (key.includes("Plugin")) {
      expect(design.tileSize).toBe(step);
      expect(design.tileSizePx).toBe(px);
    } else {
      expect(design.parts.date.size).toBe(step);
      expect(design.parts.date.sizePx).toBe(px);
    }
  });

  it("hides an instance whose show_in_statusbar is false", () => {
    const services = [tile("weather"), tile("recipes", { show_in_statusbar: false })];
    const design = shape(resolveClockBarDesign(config({}), services));

    expect(design.zones.right).toContain("tile:weather");
    expect(design.hidden).toContain("tile:recipes");
    expect(design.zones.right).not.toContain("tile:recipes");
  });

  it("keeps a shown instance when the flag is absent", () => {
    const design = shape(resolveClockBarDesign(config({}), [tile("weather")]));
    expect(design.zones.right).toContain("tile:weather");
  });
});

describe("resolveClockBarDesign — stored design", () => {
  const stored = patch => ({
    version: 1,
    horizontal: {
      zones: { left: ["logo"], center: ["time", "date"], right: ["tiles", "status"] },
      hidden: [],
      parts: { date: { underTime: true } },
      barHeight: "normal",
      tileSize: "m",
      ...patch,
    },
  });

  it("ignores the old keys once a design is stored", () => {
    const design = shape(
      resolveClockBarDesign(
        config({ clockBarDesign: stored(), clockShowDate: false, clockBarShowLogo: false }),
        []
      )
    );

    expect(design.zones.center).toContain("date");
    expect(design.zones.left).toContain("logo");
  });

  it("never hides Status & menu", () => {
    const design = shape(
      resolveClockBarDesign(config({ clockBarDesign: stored({ hidden: ["status"] }) }), [])
    );

    expect(design.zones.right).toContain("status");
    expect(design.hidden).not.toContain("status");
  });

  it("puts a fixed part missing from both zones and the shelf on the Not shown shelf", () => {
    const design = shape(
      resolveClockBarDesign(
        config({
          clockBarDesign: stored({
            zones: {
              left: ["logo", "room", "pageDots"],
              center: ["time"],
              right: ["tiles", "status"],
            },
            hidden: [],
          }),
        }),
        []
      )
    );

    expect(design.zones.center).not.toContain("date");
    expect(design.hidden).toEqual(["date"]);
  });

  it("drops unknown ids, including a deleted instance", () => {
    const design = shape(
      resolveClockBarDesign(
        config({
          clockBarDesign: stored({
            zones: { left: ["bogus", "tile:gone"], center: ["time"], right: ["status"] },
          }),
        }),
        [tile("weather")]
      )
    );

    expect(design.zones.left).toEqual([]);
    expect(design.zones.center).toEqual(["time"]);
    // No placeholder to inherit: a new instance joins the default zone.
    expect(design.zones.right).toContain("tile:weather");
  });

  it("puts a new instance where the tiles placeholder is", () => {
    const design = shape(
      resolveClockBarDesign(
        config({
          clockBarDesign: stored({
            zones: { left: ["logo"], center: ["time"], right: ["tiles", "status"] },
          }),
        }),
        [tile("weather"), tile("recipes")]
      )
    );

    expect(design.zones.right).toEqual(["tile:weather", "tile:recipes", "status"]);
  });

  it("keeps Under the time only while Date directly follows Time", () => {
    const adjacent = shape(
      resolveClockBarDesign(
        config({
          clockBarDesign: stored({
            zones: { left: ["logo"], center: ["time", "date"], right: ["tiles", "status"] },
            parts: { date: { underTime: true } },
          }),
        }),
        []
      )
    );
    expect(adjacent.parts.date.underTime).toBe(true);

    const separated = shape(
      resolveClockBarDesign(
        config({
          clockBarDesign: stored({
            zones: { left: ["logo", "date"], center: ["time"], right: ["tiles", "status"] },
            parts: { date: { underTime: true } },
          }),
        }),
        []
      )
    );
    expect(separated.parts.date.underTime).toBe(false);
    expect(separated.parts.date.adjacentToTime).toBe(false);
  });

  it("hides an unlisted tile whose own flag is false", () => {
    const design = shape(
      resolveClockBarDesign(
        config({
          clockBarDesign: stored({
            zones: { left: ["logo"], center: ["time"], right: ["tiles", "status"] },
          }),
        }),
        [tile("weather"), tile("recipes", { show_in_statusbar: false })]
      )
    );

    expect(design.zones.right).toContain("tile:weather");
    expect(design.hidden).toContain("tile:recipes");
  });

  it("resolves a custom size to its px value", () => {
    const design = shape(
      resolveClockBarDesign(
        config({
          clockBarDesign: stored({ parts: { time: { size: 21 } } }),
        }),
        []
      )
    );
    expect(design.parts.time.size).toBe(21);
    expect(design.parts.time.sizePx).toBe(21);
  });
});

describe("buildClockBarDesign", () => {
  it("compresses consecutive tiles in instance order back to the placeholder", () => {
    const resolved = resolveClockBarDesign(config({}), [tile("weather"), tile("recipes")]);
    const design = buildClockBarDesign(resolved);

    expect(design.horizontal.zones.right).toEqual(["tiles", "status"]);
  });

  it("does not drag the other tiles when one moves to another zone (calvin-hn5i)", () => {
    const services = [tile("a"), tile("b"), tile("c")];
    const resolved = resolveClockBarDesign(config({}), services);
    resolved.horizontal.zones.center = ["tile:a", "time"];
    resolved.horizontal.zones.right = ["tile:b", "tile:c", "status"];

    const design = buildClockBarDesign(resolved);

    expect(design.horizontal.zones.center).toEqual(["tile:a", "time"]);
    expect(design.horizontal.zones.right).toEqual(["tiles", "status"]);

    const again = resolveClockBarDesign(config({ clockBarDesign: design }), services);
    expect(again.horizontal.zones.center).toEqual(["tile:a", "time"]);
    expect(again.horizontal.zones.right).toEqual(["tile:b", "tile:c", "status"]);
  });

  describe.each([
    ["horizontal", "left", "center", "right"],
    ["vertical", "top", "middle", "bottom"],
  ])("with no tile left in the %s default zone", (name, first, middle, last) => {
    const services = [tile("a"), tile("b"), tile("c")];
    const tokens = ["tile:a", "tile:b", "tile:c"];
    const reload = (design, list) =>
      shape(resolveClockBarDesign(config({ clockBarDesign: design }), list), name);

    it("moves the placeholder along when one other zone holds all the shown tiles", () => {
      const resolved = resolveClockBarDesign(config({}), services);
      resolved[name].zones[middle] = ["time", ...tokens];
      resolved[name].zones[last] = ["status"];

      const design = buildClockBarDesign(resolved);

      expect(design[name].zones[middle]).toEqual(["time", "tiles"]);
      expect(design[name].zones[last]).toEqual(["status"]);
      const again = reload(design, [...services, tile("new")]);
      expect(again.zones[middle]).toEqual(["time", ...tokens, "tile:new"]);
      expect(again.zones[last]).toEqual(["status"]);
    });

    it("keeps a stored placeholder through an unrelated edit", () => {
      const stored = defaultClockBarDesign();
      stored[name].zones[first] = ["tiles"];
      stored[name].zones[last] = ["status"];
      const resolved = resolveClockBarDesign(config({ clockBarDesign: stored }), services);
      resolved[name].tileSize = "l";

      const design = buildClockBarDesign(resolved);

      expect(design[name].zones[first]).toEqual(["tiles"]);
      const again = reload(design, [...services, tile("new")]);
      expect(again.zones[first]).toEqual([...tokens, "tile:new"]);
      expect(again.zones[last]).toEqual(["status"]);
    });

    it("keeps the placeholder before Status & menu when the tiles are split", () => {
      const resolved = resolveClockBarDesign(config({}), services);
      resolved[name].zones[first].push("tile:a");
      resolved[name].zones[middle] = ["time", "tile:b", "tile:c"];
      resolved[name].zones[last] = ["status"];

      const design = buildClockBarDesign(resolved);

      expect(design[name].zones[last]).toEqual(["tiles", "status"]);
      const same = reload(design, services);
      expect(same.zones[first]).toEqual(resolved[name].zones[first]);
      expect(same.zones[middle]).toEqual(["time", "tile:b", "tile:c"]);
      expect(same.zones[last]).toEqual(["status"]);
      expect(reload(design, [...services, tile("new")]).zones[last]).toEqual([
        "tile:new",
        "status",
      ]);
      expect(
        buildClockBarDesign(resolveClockBarDesign({ clockBarDesign: design }, services))
      ).toEqual(design);
    });

    it("keeps the placeholder before Status & menu when the other zone cannot be compressed", () => {
      const resolved = resolveClockBarDesign(config({}), services);
      resolved[name].zones[middle] = ["tile:c", "tile:a", "tile:b"];
      resolved[name].zones[last] = ["status"];

      const design = buildClockBarDesign(resolved);

      expect(design[name].zones[middle]).toEqual(["tile:c", "tile:a", "tile:b"]);
      expect(design[name].zones[last]).toEqual(["tiles", "status"]);
    });

    it("leaves an explicitly shown flag-off tile explicit instead of compressing it (CLV-518)", () => {
      const list = [tile("a"), tile("b"), tile("c", { show_in_statusbar: false })];
      const stored = defaultClockBarDesign();
      stored[name].zones[middle] = ["time", ...tokens];
      stored[name].zones[last] = ["tiles", "status"];

      // The design lists tile:c, so it is shown even though its own flag is off.
      const resolved = reload(stored, list);
      expect(resolved.hidden).not.toContain("tile:c");

      const design = buildClockBarDesign({ [name]: resolved });

      expect(design[name].zones[middle]).toEqual(["time", ...tokens]);
      expect(design[name].zones[last]).toEqual(["tiles", "status"]);

      // Reopening or saving must not hide the tile: the round trip stays stable.
      const again = reload(design, list);
      expect(again.zones[middle]).toEqual(["time", ...tokens]);
      expect(again.hidden).not.toContain("tile:c");

      // A new instance still lands in the default zone, as before.
      expect(reload(design, [...list, tile("new")]).zones[last]).toEqual(["tile:new", "status"]);
    });
  });

  describe.each([
    ["horizontal", "right"],
    ["vertical", "bottom"],
  ])("with the tiles in the %s default zone", (name, last) => {
    const services = [tile("a"), tile("b"), tile("c", { show_in_statusbar: false })];
    const tokens = ["tile:a", "tile:b", "tile:c"];

    it("keeps the placeholder through an unrelated edit and puts a new instance before Status & menu (CLV-518)", () => {
      const stored = defaultClockBarDesign();
      stored[name].zones[last] = [...tokens, "tiles", "status"];

      // The design lists tile:c, so it shows even though its own flag is off;
      // a new instance already lands before Status & menu.
      const resolved = shape(
        resolveClockBarDesign(config({ clockBarDesign: stored }), services),
        name
      );
      expect(resolved.zones[last]).toEqual([...tokens, "status"]);
      expect(resolved.hidden).not.toContain("tile:c");
      expect(
        shape(
          resolveClockBarDesign(config({ clockBarDesign: stored }), [...services, tile("new")]),
          name
        ).zones[last]
      ).toEqual([...tokens, "tile:new", "status"]);

      // An unrelated edit keeps the ids explicit and the placeholder before
      // Status & menu instead of dropping it.
      resolved.tileSize = "l";
      const design = buildClockBarDesign({ [name]: resolved });
      expect(design[name].zones[last]).toEqual([...tokens, "tiles", "status"]);

      // Reopening keeps the flag-off tile and the next instance still lands
      // before Status & menu.
      const fresh = shape(
        resolveClockBarDesign(config({ clockBarDesign: design }), [...services, tile("new")]),
        name
      );
      expect(fresh.zones[last]).toEqual([...tokens, "tile:new", "status"]);
      expect(fresh.hidden).not.toContain("tile:c");
    });
  });

  it("does not add a second placeholder while the plugins are still loading", () => {
    const stored = defaultClockBarDesign();
    stored.horizontal.zones.left = ["tiles"];
    stored.horizontal.zones.right = ["status"];
    const resolved = resolveClockBarDesign(config({ clockBarDesign: stored }), [], {
      servicesLoaded: false,
    });

    const design = buildClockBarDesign(resolved);

    expect(design.horizontal.zones.left).toEqual(["tiles"]);
    expect(design.horizontal.zones.right).toEqual(["status"]);
  });

  it("keeps a pinned tile explicit when its order no longer matches the instance order", () => {
    const resolved = resolveClockBarDesign(config({}), [tile("weather"), tile("recipes")]);
    resolved.horizontal.zones.right = ["tile:recipes", "tile:weather", "status"];
    const design = buildClockBarDesign(resolved);

    expect(design.horizontal.zones.right).toEqual(["tile:recipes", "tile:weather", "status"]);
  });

  it("round-trips the default design", () => {
    const design = defaultClockBarDesign();
    const resolved = resolveClockBarDesign(config({ clockBarDesign: design }), []);
    expect(buildClockBarDesign(resolved)).toEqual(design);
  });

  it("removes an instance from the hidden shelf when Content adds it", () => {
    const design = defaultClockBarDesign();
    design.horizontal.hidden.push("tile:weather");
    const next = showTileInDesign(design, "weather");

    expect(next.horizontal.hidden).not.toContain("tile:weather");
    expect(design.horizontal.hidden).toContain("tile:weather");
  });
});

describe("hideTileInDesign (calvin-shsj)", () => {
  it("puts an instance on the hidden shelf of both shapes without touching the input", () => {
    const design = defaultClockBarDesign();
    const next = hideTileInDesign(design, "weather");

    expect(next.horizontal.hidden).toContain("tile:weather");
    expect(next.vertical.hidden).toContain("tile:weather");
    expect(design.horizontal.hidden).not.toContain("tile:weather");
    expect(hideTileInDesign(next, "weather").horizontal.hidden).toEqual(next.horizontal.hidden);
  });

  // A real pin: the stored design lists the tile in a zone (build would collapse
  // a default-position tile back into the `tiles` placeholder).
  const pinned = () => ({
    version: 1,
    horizontal: {
      zones: { left: ["tile:weather"], center: ["time"], right: ["tiles", "status"] },
      hidden: [],
      parts: {},
      barHeight: "normal",
      tileSize: "m",
    },
  });

  it("takes a tile pinned in a zone out of the zones as well as hiding it", () => {
    const before = resolveClockBarDesign(config({ clockBarDesign: pinned() }), [tile("weather")]);
    expect(before.horizontal.zones.left).toContain("tile:weather");

    const design = hideTileInDesign(pinned(), "weather");
    const after = resolveClockBarDesign(config({ clockBarDesign: design }), [tile("weather")]);

    expect(JSON.stringify(after.horizontal.zones)).not.toContain("tile:weather");
    expect(after.horizontal.hidden).toContain("tile:weather");
  });

  it("reads a tile's state from the design first, then from its own flag", () => {
    const design = pinned();
    expect(tileShownInDesign(design, "weather", false)).toBe(true);
    expect(tileShownInDesign(hideTileInDesign(design, "weather"), "weather", true)).toBe(false);
    expect(tileShownInDesign(design, "other", false)).toBe(false);
    expect(tileShownInDesign(null, "other", true)).toBe(true);
  });
});

describe("clock bar design — review fixes", () => {
  const stored = patch => ({
    version: 1,
    horizontal: {
      zones: { left: ["tile:a"], center: ["time"], right: ["tiles", "status"] },
      hidden: ["tile:z"],
      parts: {},
      barHeight: "normal",
      tileSize: "m",
      ...patch,
    },
  });

  it("keeps a side-bar stacked date through build and re-resolve (item 4)", () => {
    const legacy = config({ clockShowDate: true, clockBarVerticalLayout: "compact-time-date" });
    const first = resolveClockBarDesign(legacy, []);
    expect(first.vertical.parts.date.style).toBe("stacked");

    const saved = buildClockBarDesign(first);
    expect(saved.vertical.parts.date.style).toBe("stacked");

    const again = resolveClockBarDesign(config({ clockBarDesign: saved }), []);
    expect(again.vertical.parts.date.style).toBe("stacked");
    expect(again.vertical.parts.time.style).toBe("stacked");
  });

  it("still defaults a horizontal date to the line style (item 4)", () => {
    const design = resolveClockBarDesign(
      config({
        clockBarDesign: { version: 1, horizontal: { parts: { date: { style: "stacked" } } } },
      }),
      []
    );
    expect(design.horizontal.parts.date.style).toBe("line");
  });

  it("keeps pinned and hidden tiles through a save before services load (item 6)", () => {
    const resolved = resolveClockBarDesign(config({ clockBarDesign: stored() }), [], {
      servicesLoaded: false,
    });
    const saved = buildClockBarDesign(resolved);

    expect(saved.horizontal.zones.left).toEqual(["tile:a"]);
    expect(saved.horizontal.zones.right).toEqual(["tiles", "status"]);
    expect(saved.horizontal.hidden).toEqual(["tile:z", "logo", "room", "pageDots", "date"]);

    const again = resolveClockBarDesign(config({ clockBarDesign: saved }), [], {
      servicesLoaded: false,
    });
    expect(buildClockBarDesign(again)).toEqual(saved);
  });

  it("drops a deleted instance once the services list is loaded (item 6)", () => {
    const resolved = resolveClockBarDesign(config({ clockBarDesign: stored() }), [tile("b")], {
      servicesLoaded: true,
    });
    const saved = buildClockBarDesign(resolved);
    expect(saved.horizontal.zones.left).toEqual([]);
    expect(saved.horizontal.hidden).toEqual(["logo", "room", "pageDots", "date"]);
  });

  it("falls back to the default font size for a legacy 0, as before (item 11)", () => {
    const resolved = resolveClockBarDesign(
      config({
        clockBarFontSize: 0,
        clockBarDateFontSize: 0,
        clockBarVerticalFontSize: 0,
        clockBarVerticalDateFontSize: 0,
        clockShowDate: true,
      }),
      []
    );
    expect(resolved.horizontal.parts.time.sizePx).toBe(16);
    expect(resolved.horizontal.parts.date.sizePx).toBe(14);
    expect(resolved.vertical.parts.time.sizePx).toBe(18);
    expect(resolved.vertical.parts.date.sizePx).toBe(11);
  });

  it("keeps a fractional custom px size (item 12)", () => {
    const resolved = resolveClockBarDesign(
      config({
        clockBarDesign: { version: 1, horizontal: { parts: { time: { size: 10.5 } } } },
      }),
      []
    );
    expect(resolved.horizontal.parts.time.size).toBe(10.5);
    expect(resolved.horizontal.parts.time.sizePx).toBe(10.5);
  });
});
