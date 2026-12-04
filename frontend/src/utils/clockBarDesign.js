// The clock bar design (docs/design/2026-11-04-clock-bar-editor.md §4).
//
// One household key, `clockBarDesign`, describes which parts of the bar show,
// in which zone and order, and each part's own options. Both bar shapes carry
// their own design.
//
// This module is the only reader. With no stored design it derives one from the
// old keys so an existing setup renders exactly what it rendered before. The
// editor writes `clockBarDesign` only; the old keys stay as the fallback.

export const CLOCK_BAR_DESIGN_VERSION = 1;

export const CLOCK_BAR_SHAPES = ["horizontal", "vertical"];

export const CLOCK_BAR_ZONE_KEYS = {
  horizontal: ["left", "center", "right"],
  vertical: ["top", "middle", "bottom"],
};

export const CLOCK_BAR_DEFAULT_ZONE = {
  horizontal: "right",
  vertical: "bottom",
};

export const CLOCK_BAR_MIDDLE_ZONE = {
  horizontal: "center",
  vertical: "middle",
};

export const CLOCK_BAR_SHAPE_LABELS = {
  horizontal: "Top / bottom bar",
  vertical: "Side bar",
};

export const CLOCK_BAR_ZONE_LABELS = {
  horizontal: { left: "Left", center: "Centre", right: "Right" },
  vertical: { top: "Top", middle: "Middle", bottom: "Bottom" },
};

export const CLOCK_BAR_FIXED_PARTS = ["logo", "room", "pageDots", "time", "date", "status"];

export const CLOCK_BAR_PART_LABELS = {
  logo: "Calvin logo",
  room: "Room name",
  pageDots: "Page dots",
  time: "Time",
  date: "Date",
  status: "Status & menu",
};

// The token that stands for "every tile not listed elsewhere", so a new plugin
// instance appears where the old tiles sat.
export const CLOCK_BAR_TILES = "tiles";

// Builder-chosen px steps (§8). "m"/"normal" equal today's defaults so a
// default setup renders pixel-identical.
export const CLOCK_BAR_SIZE_TABLES = {
  horizontal: {
    time: { s: 14, m: 16, l: 24, xl: 32 },
    date: { s: 12, m: 14, l: 18 },
    logo: { s: 13, m: 16, l: 20 },
    room: { s: 13, m: 16, l: 20 },
    padding: { slim: 4, normal: 8, roomy: 12 },
    tile: { s: 14, m: 16, l: 20 },
  },
  vertical: {
    time: { s: 14, m: 18, l: 28, xl: 36 },
    date: { s: 10, m: 11, l: 14 },
    logo: { s: 13, m: 16, l: 20 },
    room: { s: 13, m: 16, l: 20 },
    padding: { slim: 4, normal: 8, roomy: 12 },
    tile: { s: 14, m: 16, l: 20 },
  },
};

export const CLOCK_BAR_PART_SIZE_STEPS = {
  time: ["s", "m", "l", "xl"],
  date: ["s", "m", "l"],
  logo: ["s", "m", "l"],
  room: ["s", "m", "l"],
};

export const CLOCK_BAR_PART_SIZE_LABELS = {
  s: "S",
  m: "M",
  l: "L",
  xl: "XL",
};

const MAX_CUSTOM_SIZE = 200;

export const isTilePart = partId =>
  typeof partId === "string" && partId.startsWith("tile:") && partId.length > 5;

export const tilePartId = instanceId => `tile:${instanceId}`;

export const tileInstanceId = partId => (isTilePart(partId) ? partId.slice(5) : null);

export function asBoolean(value) {
  if (typeof value === "string") {
    return ["true", "1", "yes", "on"].includes(value.trim().toLowerCase());
  }
  return value === true || value === 1;
}

const tileInstances = services =>
  (Array.isArray(services) ? services : []).filter(
    service => service?.id && service.statusbar_schema?.kind
  );

const serviceById = services => {
  const map = {};
  for (const service of tileInstances(services)) map[service.id] = service;
  return map;
};

const defaultParts = shape => ({
  logo: { size: "m" },
  room: { size: "m" },
  pageDots: {},
  time: { size: "m", seconds: false, style: "upright" },
  date: { size: "m", underTime: shape === "vertical", style: "line" },
});

function defaultZones(shape) {
  return shape === "horizontal"
    ? {
        left: ["logo", "room", "pageDots"],
        center: ["time", "date"],
        right: [CLOCK_BAR_TILES, "status"],
      }
    : { top: ["logo", "pageDots"], middle: ["time", "date"], bottom: [CLOCK_BAR_TILES, "status"] };
}

export function defaultClockBarShape(shape) {
  return {
    zones: defaultZones(shape),
    hidden: shape === "vertical" ? ["room"] : [],
    parts: defaultParts(shape),
    barHeight: "normal",
    tileSize: "m",
  };
}

const removeToken = (zones, token) => {
  for (const key of Object.keys(zones)) {
    zones[key] = zones[key].filter(entry => entry !== token);
  }
};

const normalizeSizeValue = (value, table, allowed) => {
  if (typeof value === "number" && Number.isFinite(value)) {
    // Custom px keeps its decimals: the editor's number field allows them.
    const match = Object.entries(table).find(
      ([step, px]) => px === value && allowed.includes(step)
    );
    return match ? match[0] : Math.max(0, Math.min(MAX_CUSTOM_SIZE, value));
  }
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (allowed.includes(lower)) return lower;
  }
  return "m";
};

const sizePx = (size, table) => {
  if (typeof size === "number") return size;
  return table[size] ?? table.m ?? 0;
};

const stepFor = (shape, kind, value, allowed) =>
  normalizeSizeValue(value, CLOCK_BAR_SIZE_TABLES[shape][kind], allowed);

const paddingStepFor = (shape, value) =>
  normalizeSizeValue(value, CLOCK_BAR_SIZE_TABLES[shape].padding, ["slim", "normal", "roomy"]);

export function clockBarSizePx(shape, kind, size) {
  const table = CLOCK_BAR_SIZE_TABLES[shape]?.[kind];
  return table ? sizePx(size, table) : 0;
}

/** The selectable steps for a part, with Custom shown by the rail when needed. */
export function clockBarPartSizeOptions(partId) {
  const steps = CLOCK_BAR_PART_SIZE_STEPS[partId] || [];
  return steps.map(step => ({ value: step, label: CLOCK_BAR_PART_SIZE_LABELS[step] }));
}

function deriveLegacyShape(shape, config, services) {
  const source = config || {};
  const zones = defaultZones(shape);
  const hidden = shape === "vertical" ? ["room"] : [];
  const parts = defaultParts(shape);

  if (!source.clockShowDate) {
    removeToken(zones, "date");
    if (!hidden.includes("date")) hidden.push("date");
  }

  if (source.clockBarShowLogo === false) {
    removeToken(zones, "logo");
    if (!hidden.includes("logo")) hidden.push("logo");
  }

  parts.time.seconds = Boolean(source.clockShowSeconds);

  if (shape === "horizontal") {
    parts.date.underTime = source.clockBarLayout === "two-lines";
    parts.time.style = "upright";
    parts.date.style = "line";
  } else {
    const layout =
      source.clockBarVerticalLayout ||
      (source.clockBarLayout === "vertical-compact" ? "compact-time" : "upright");
    const stackedTime = ["compact-time", "compact-time-date", "vertical-compact"].includes(layout);
    parts.time.style = stackedTime ? "stacked" : "upright";
    parts.date.style = layout === "compact-time-date" ? "stacked" : "line";
    // On the side bar the date always sits under the time (§7.3).
    parts.date.underTime = true;
  }

  if (shape === "horizontal") {
    parts.time.size = stepFor(shape, "time", source.clockBarFontSize || 16, ["s", "m", "l", "xl"]);
    parts.date.size = stepFor(shape, "date", source.clockBarDateFontSize || 14, ["s", "m", "l"]);
    parts.logo.size = "m";
    parts.room.size = "m";
  } else {
    parts.time.size = stepFor(shape, "time", source.clockBarVerticalFontSize || 18, [
      "s",
      "m",
      "l",
      "xl",
    ]);
    parts.date.size = stepFor(shape, "date", source.clockBarVerticalDateFontSize || 11, [
      "s",
      "m",
      "l",
    ]);
  }

  const padding = shape === "horizontal" ? source.clockBarPadding : source.clockBarVerticalPadding;
  const tileSize =
    shape === "horizontal" ? source.clockBarPluginItemSize : source.clockBarVerticalPluginItemSize;

  for (const service of tileInstances(services)) {
    if (Object.prototype.hasOwnProperty.call(service.config || {}, "show_in_statusbar")) {
      if (!asBoolean(service.config.show_in_statusbar)) {
        const token = tilePartId(service.id);
        if (!hidden.includes(token)) hidden.push(token);
      }
    }
  }

  return {
    zones,
    hidden,
    parts,
    barHeight: paddingStepFor(shape, padding ?? 8),
    tileSize: stepFor(shape, "tile", tileSize ?? 16, ["s", "m", "l"]),
  };
}

function normalizePart(shape, partId, raw) {
  const defaults = defaultParts(shape)[partId] || {};
  const source = raw && typeof raw === "object" ? raw : {};
  const next = { ...defaults };
  if ("size" in defaults) {
    const allowed = CLOCK_BAR_PART_SIZE_STEPS[partId] || ["s", "m", "l"];
    next.size = normalizeSizeValue(
      source.size ?? defaults.size,
      CLOCK_BAR_SIZE_TABLES[shape][partId],
      allowed
    );
  }
  if ("seconds" in defaults) next.seconds = Boolean(source.seconds);
  if ("underTime" in defaults) next.underTime = Boolean(source.underTime);
  if ("style" in defaults) {
    const allowed =
      partId === "date"
        ? shape === "vertical"
          ? ["line", "stacked"]
          : ["line"]
        : shape === "vertical"
          ? ["upright", "stacked"]
          : ["upright"];
    next.style = allowed.includes(source.style) ? source.style : defaults.style;
  }
  return next;
}

function normalizeStoredShape(shape, raw) {
  if (!raw || typeof raw !== "object") return null;
  const defaults = defaultClockBarShape(shape);
  const zones = {};
  for (const key of CLOCK_BAR_ZONE_KEYS[shape]) {
    const list = raw.zones?.[key];
    zones[key] = Array.isArray(list)
      ? list.filter(entry => typeof entry === "string" && entry.length > 0 && entry.length <= 120)
      : [...defaults.zones[key]];
  }
  const hidden = Array.isArray(raw.hidden)
    ? raw.hidden.filter(
        entry => typeof entry === "string" && entry.length > 0 && entry.length <= 120
      )
    : [...defaults.hidden];
  const parts = {};
  for (const partId of ["logo", "room", "pageDots", "time", "date"]) {
    parts[partId] = normalizePart(shape, partId, raw.parts?.[partId]);
  }
  return {
    zones,
    hidden,
    parts,
    barHeight: paddingStepFor(shape, raw.barHeight ?? "normal"),
    tileSize: normalizeSizeValue(raw.tileSize ?? "m", CLOCK_BAR_SIZE_TABLES[shape].tile, [
      "s",
      "m",
      "l",
    ]),
  };
}

function resolvedParts(shape, stored) {
  const table = CLOCK_BAR_SIZE_TABLES[shape];
  const parts = {};
  for (const partId of ["logo", "room", "pageDots", "time", "date"]) {
    const part = stored.parts[partId] || {};
    const next = { ...part };
    if (partId === "logo" || partId === "room" || partId === "time" || partId === "date") {
      next.sizePx = sizePx(next.size, table[partId]);
    }
    parts[partId] = next;
  }
  parts.status = {};
  return parts;
}

/**
 * Resolve one shape from the stored design (or the old keys when absent).
 *
 * The returned zones hold concrete part ids: the `tiles` placeholder has been
 * expanded, unknown ids have been dropped, a deleted instance is gone and
 * Status & menu is always present somewhere.
 */
function resolveShape(shape, stored, config, services, hasDesign, servicesLoaded) {
  const tileIds = tileInstances(services).map(service => service.id);
  const knownTiles = new Set(tileIds.map(tilePartId));
  const map = serviceById(services);

  const validFixed = new Set(CLOCK_BAR_FIXED_PARTS);
  // Until the services list has loaded an unknown tile id is not "deleted", it
  // is just not known yet: keep it so a save does not drop it.
  const isKnownTile = token => isTilePart(token) && (knownTiles.has(token) || !servicesLoaded);
  const isValidToken = token =>
    validFixed.has(token) || token === CLOCK_BAR_TILES || isKnownTile(token);

  const hiddenTokens = [...new Set(stored.hidden.filter(isValidToken))];
  const hiddenSet = new Set(hiddenTokens.filter(token => token !== "status"));
  const pinnedTiles = new Set();
  for (const key of CLOCK_BAR_ZONE_KEYS[shape]) {
    for (const token of stored.zones[key] || []) {
      if (isTilePart(token)) pinnedTiles.add(token);
    }
  }
  for (const token of hiddenTokens) {
    if (isTilePart(token)) pinnedTiles.add(token);
  }

  const zones = {};
  const seen = new Set();
  const push = (zoneKey, token) => {
    if (seen.has(token)) return;
    seen.add(token);
    zones[zoneKey].push(token);
  };

  for (const zoneKey of CLOCK_BAR_ZONE_KEYS[shape]) {
    zones[zoneKey] = [];
    const list = stored.zones[zoneKey] || [];
    for (const token of list) {
      if (!isValidToken(token)) continue;
      if (token === CLOCK_BAR_TILES) {
        for (const id of tileIds) {
          const tokenId = tilePartId(id);
          if (pinnedTiles.has(tokenId) || hiddenSet.has(tokenId)) continue;
          // The placeholder is not an explicit listing: a tile whose own flag
          // is off stays hidden, as it would have before the design existed.
          const flag = map[id]?.config?.show_in_statusbar;
          if (flag !== undefined && !asBoolean(flag)) {
            hiddenSet.add(tokenId);
            continue;
          }
          push(zoneKey, tokenId);
        }
        // Not loaded yet: keep the placeholder so a save still has it. The bars
        // do not draw it.
        if (!servicesLoaded) push(zoneKey, CLOCK_BAR_TILES);
        continue;
      }
      if (token === "status" && hiddenSet.has(token)) continue;
      push(zoneKey, token);
    }
  }

  // A tile the design does not mention: a new instance goes where the `tiles`
  // placeholder is (or the default zone), unless the plugin itself hides it.
  const placeholderZone = CLOCK_BAR_ZONE_KEYS[shape].find(key =>
    (stored.zones[key] || []).includes(CLOCK_BAR_TILES)
  );
  const fallbackZone = placeholderZone || CLOCK_BAR_DEFAULT_ZONE[shape];
  for (const id of tileIds) {
    const token = tilePartId(id);
    if (seen.has(token) || hiddenSet.has(token)) continue;
    const service = map[id];
    const flag = service?.config?.show_in_statusbar;
    if (hasDesign && flag !== undefined && !asBoolean(flag)) {
      hiddenSet.add(token);
      continue;
    }
    push(fallbackZone, token);
  }

  // A fixed part the design lists in neither a zone nor hidden would vanish
  // from the editor: keep it on the Not shown shelf so it can be shown again.
  for (const token of CLOCK_BAR_FIXED_PARTS) {
    if (token !== "status" && !seen.has(token) && !hiddenSet.has(token)) hiddenSet.add(token);
  }

  const hidden = [...hiddenSet].filter(
    token => !seen.has(token) && (validFixed.has(token) || isKnownTile(token))
  );

  // Settings stays reachable: Status & menu is never hidden.
  if (!seen.has("status")) {
    zones[CLOCK_BAR_DEFAULT_ZONE[shape]].push("status");
  }

  // A deleted instance's id is dropped: hidden already only holds known tiles.
  const parts = resolvedParts(shape, stored);
  const dateZone = CLOCK_BAR_ZONE_KEYS[shape].find(key => zones[key].includes("date"));
  const timeZone = CLOCK_BAR_ZONE_KEYS[shape].find(key => zones[key].includes("time"));
  if (dateZone && dateZone === timeZone) {
    const list = zones[dateZone];
    const timeIndex = list.indexOf("time");
    const dateIndex = list.indexOf("date");
    const adjacent = dateIndex === timeIndex + 1;
    parts.date.underTime = shape === "vertical" ? true : Boolean(parts.date.underTime) && adjacent;
    parts.date.adjacentToTime = adjacent;
  } else {
    parts.date.underTime = shape === "vertical";
    parts.date.adjacentToTime = false;
  }
  parts.date.visible = Boolean(dateZone);
  parts.time.visible = Boolean(timeZone);

  return {
    shape,
    zones,
    hidden,
    parts,
    barHeight: stored.barHeight,
    paddingPx: sizePx(stored.barHeight, CLOCK_BAR_SIZE_TABLES[shape].padding),
    tileSize: stored.tileSize,
    tileSizePx: sizePx(stored.tileSize, CLOCK_BAR_SIZE_TABLES[shape].tile),
    tiles: tileIds.map(tilePartId),
    services: map,
    tileIds,
  };
}

/**
 * The only reader of `clockBarDesign`.
 *
 * @param {Object} config the household config (camelCase keys)
 * @param {Array} services plugin instances; those with a `statusbar_schema`
 *   become tile parts.
 * @param {{servicesLoaded?: boolean}} [options] with `servicesLoaded: false` a
 *   tile id that is not in `services` is kept (not yet known), not dropped.
 */
export function resolveClockBarDesign(config, services, options = {}) {
  const servicesLoaded = options.servicesLoaded !== false;
  const source = config || {};
  const rawDesign = source.clockBarDesign;
  const hasDesign = Boolean(rawDesign && typeof rawDesign === "object");
  const result = { version: CLOCK_BAR_DESIGN_VERSION };

  for (const shape of CLOCK_BAR_SHAPES) {
    const stored = hasDesign
      ? normalizeStoredShape(shape, rawDesign?.[shape]) ||
        deriveLegacyShape(shape, source, services)
      : deriveLegacyShape(shape, source, services);
    result[shape] = resolveShape(shape, stored, source, services, hasDesign, servicesLoaded);
  }
  return result;
}

/**
 * Serialize the editor's concrete state back to the stored shape.
 *
 * Consecutive tiles in instance order are compressed back to the `tiles`
 * placeholder, so a new plugin instance still lands where the old tiles sat.
 *
 * At most one placeholder is written, normally in the shape's default zone. It
 * stands for every tile that is neither pinned in another zone nor on the hidden
 * shelf, so a zone's run is compressed only when it is exactly that remainder in
 * instance order. Compressing a partial run (a tile moved to another zone) would make
 * the placeholder claim the tiles that now live elsewhere and drag them back
 * (calvin-hn5i).
 *
 * With no tile in the default zone the placeholder must still be written, or a
 * new instance would land after Status & menu: see `keepPlaceholder`.
 *
 * `keepExplicit` holds tiles the design shows even though their own flag is off.
 * The placeholder is not an explicit listing, so folding one of those into it
 * would hide the tile on the next resolve (CLV-518): a run that contains one is
 * left explicit.
 */
function compressZone(zone, tileOrder, keepExplicit = new Set()) {
  const unchanged = { zone: [...zone], compressed: false, explicit: false };
  const tokens = zone.filter(token => isTilePart(token));
  if (!tokens.length) return unchanged;
  const first = zone.indexOf(tokens[0]);
  const last = zone.indexOf(tokens[tokens.length - 1]);
  const slice = zone.slice(first, last + 1);
  if (!slice.every(token => isTilePart(token))) return unchanged;
  if (slice.some(token => keepExplicit.has(token))) return { ...unchanged, explicit: true };
  const indexes = tokens.map(token => tileOrder.get(token));
  if (indexes.some(index => index === undefined)) return unchanged;
  const sorted = indexes.every((value, i) => i === 0 || indexes[i - 1] < value);
  if (!sorted) return unchanged;
  return {
    zone: [...zone.slice(0, first), CLOCK_BAR_TILES, ...zone.slice(last + 1)],
    compressed: true,
    explicit: false,
  };
}

/** Put the placeholder just before Status & menu (or at the end when absent). */
function withPlaceholder(zone) {
  const status = zone.indexOf("status");
  const next = [...zone];
  next.splice(status < 0 ? next.length : status, 0, CLOCK_BAR_TILES);
  return next;
}

/**
 * For a default zone without tiles: if one other zone holds all the shown tiles
 * and can be compressed, the placeholder goes there. Otherwise it stays in the
 * default zone before Status & menu, where it expands to nothing today (every
 * tile is listed or hidden) and still catches a new instance. Resolve removes an
 * expanded placeholder, so it has to be added back on every build.
 *
 * A run holding an explicitly shown flag-off tile is not compressible (CLV-518):
 * the placeholder there would hide it, so the placeholder goes to the default
 * zone instead and the tile keeps its id.
 */
function keepPlaceholder(zones, defaultZone, tileOrder, keepExplicit) {
  const lists = Object.values(zones);
  // Still there while the plugins are loading.
  if (lists.some(zone => zone.includes(CLOCK_BAR_TILES))) return;
  const holders = Object.keys(zones).filter(key => zones[key].some(isTilePart));
  if (holders.length === 1) {
    const compressed = compressZone(zones[holders[0]], tileOrder, keepExplicit);
    if (compressed.compressed) {
      zones[holders[0]] = compressed.zone;
      return;
    }
  }
  zones[defaultZone] = withPlaceholder(zones[defaultZone]);
}

/**
 * Turn a resolved design (or the editor's draft of one) back into the stored form.
 *
 * @param {object} resolved shapes as `resolveClockBarDesign` returns them
 * @param {Array} [services] plugin instances whose `show_in_statusbar` flags
 *   decide which listed tiles must stay explicit. They override each shape's
 *   own `services` map by id; a tile missing from them (the live list is empty
 *   or incomplete) falls back to that map (CLV-525).
 */
export function buildClockBarDesign(resolved, services) {
  const design = { version: CLOCK_BAR_DESIGN_VERSION };
  const liveServices = services === undefined ? null : serviceById(services);
  for (const shape of CLOCK_BAR_SHAPES) {
    const source = resolved?.[shape];
    if (!source) continue;
    const tileOrder = new Map((source.tileIds || []).map((id, index) => [tilePartId(id), index]));
    const defaultZone = CLOCK_BAR_DEFAULT_ZONE[shape];
    const hiddenTiles = new Set((source.hidden || []).filter(isTilePart));
    // Tiles the design shows explicitly even though their own flag is off; a
    // placeholder must not swallow them (CLV-518).
    const keepExplicit = new Set();
    for (const id of source.tileIds || []) {
      const flag = (liveServices?.[id] || source.services?.[id])?.config?.show_in_statusbar;
      if (flag !== undefined && !asBoolean(flag)) keepExplicit.add(tilePartId(id));
    }
    const pinnedElsewhere = new Set();
    for (const key of CLOCK_BAR_ZONE_KEYS[shape]) {
      if (key === defaultZone) continue;
      for (const token of source.zones?.[key] || []) {
        if (isTilePart(token)) pinnedElsewhere.add(token);
      }
    }
    // What the placeholder expands to: every tile not pinned or hidden.
    const remainder = new Set(
      (source.tileIds || [])
        .map(tilePartId)
        .filter(token => !hiddenTiles.has(token) && !pinnedElsewhere.has(token))
    );
    const defaultRun = (source.zones?.[defaultZone] || []).filter(isTilePart);
    const defaultHoldsRemainder =
      defaultRun.length === remainder.size && defaultRun.every(token => remainder.has(token));
    const zones = {};
    for (const key of CLOCK_BAR_ZONE_KEYS[shape]) {
      const zone = source.zones?.[key] || [];
      if (key === defaultZone && defaultHoldsRemainder && !zone.includes(CLOCK_BAR_TILES)) {
        const compressed = compressZone(zone, tileOrder, keepExplicit);
        if (compressed.compressed) {
          zones[key] = compressed.zone;
        } else if (compressed.explicit) {
          // The explicit flag-off tile keeps its id, so the run cannot be
          // compressed. Write the placeholder anyway, before Status & menu:
          // otherwise an unrelated edit would drop it and the next visible
          // instance would fall back after Status & menu (CLV-518).
          zones[key] = withPlaceholder(zone);
        } else {
          zones[key] = [...zone];
        }
      } else {
        zones[key] = [...zone];
      }
    }
    if (!defaultRun.length) keepPlaceholder(zones, defaultZone, tileOrder, keepExplicit);
    const parts = {};
    for (const partId of ["logo", "room", "time", "date"]) {
      const part = source.parts?.[partId] || {};
      const next = { size: part.size ?? "m" };
      if (partId === "time") {
        next.seconds = Boolean(part.seconds);
        if (shape === "vertical") next.style = part.style === "stacked" ? "stacked" : "upright";
      }
      if (partId === "date") {
        next.underTime = Boolean(part.underTime);
        if (shape === "vertical") next.style = part.style === "stacked" ? "stacked" : "line";
      }
      parts[partId] = next;
    }
    design[shape] = {
      zones,
      hidden: [...(source.hidden || [])],
      parts,
      barHeight: source.barHeight ?? "normal",
      tileSize: source.tileSize ?? "m",
    };
  }
  return design;
}

/** The design a fresh setup gets: date hidden, logo shown, tiles where they are. */
export function defaultClockBarDesign() {
  const resolved = resolveClockBarDesign({}, []);
  return buildClockBarDesign(resolved);
}

/** Remove one instance from a design's hidden shelf (Content › Clock bar info). */
export function showTileInDesign(design, instanceId) {
  if (!design || typeof design !== "object") return design;
  const token = tilePartId(instanceId);
  const next = JSON.parse(JSON.stringify(design));
  for (const shape of CLOCK_BAR_SHAPES) {
    const shapeDesign = next[shape];
    if (!shapeDesign?.hidden) continue;
    shapeDesign.hidden = shapeDesign.hidden.filter(entry => entry !== token);
  }
  return next;
}

/** Put one instance on a design's hidden shelf (Content › Clock bar info › Remove). */
export function hideTileInDesign(design, instanceId) {
  if (!design || typeof design !== "object") return design;
  const token = tilePartId(instanceId);
  const next = JSON.parse(JSON.stringify(design));
  for (const shape of CLOCK_BAR_SHAPES) {
    const shapeDesign = next[shape];
    if (!shapeDesign) continue;
    const hidden = Array.isArray(shapeDesign.hidden) ? shapeDesign.hidden : [];
    if (!hidden.includes(token)) hidden.push(token);
    shapeDesign.hidden = hidden;
    // A zone beats the hidden shelf, so a pinned tile has to leave its zone too.
    for (const key of Object.keys(shapeDesign.zones || {})) {
      if (Array.isArray(shapeDesign.zones[key])) {
        shapeDesign.zones[key] = shapeDesign.zones[key].filter(entry => entry !== token);
      }
    }
  }
  return next;
}

/**
 * Whether a tile is in the clock bar. A saved design decides (a zone pins it, the
 * hidden shelf hides it), whichever of Content or the clock bar editor changed it;
 * only a tile the design does not mention follows its own `show_in_statusbar`.
 */
export function tileShownInDesign(design, instanceId, flagShown) {
  if (!design || typeof design !== "object") return flagShown;
  const token = tilePartId(instanceId);
  const shapes = CLOCK_BAR_SHAPES.map(shape => design[shape]).filter(Boolean);
  const inZone = shapeDesign =>
    Object.values(shapeDesign.zones || {}).some(
      list => Array.isArray(list) && list.includes(token)
    );
  if (shapes.some(inZone)) return true;
  if (shapes.some(shapeDesign => (shapeDesign.hidden || []).includes(token))) return false;
  return flagShown;
}

export function partLabel(partId, services = []) {
  if (isTilePart(partId)) {
    const id = tileInstanceId(partId);
    const service = (services || []).find(item => item?.id === id);
    return service?.name || "Plugin tile";
  }
  return CLOCK_BAR_PART_LABELS[partId] || "Part";
}
