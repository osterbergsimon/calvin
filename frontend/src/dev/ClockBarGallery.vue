<template>
  <div
    v-if="ready"
    class="clock-gallery"
    :class="`is-${position}`"
    :style="wall ? { height: '480px' } : null"
  >
    <component
      :is="side ? ClockBarVertical : ClockBarHorizontal"
      :position="position"
      :design="design"
      :always-show="true"
      :editable="editable"
      :selected-part="editable ? ids[1] : null"
    />
    <p class="clock-gallery__body">
      Dashboard area. Clock bar: {{ position }}, {{ count }} tiles, text scale {{ scale }}.
    </p>
  </div>
</template>

<script setup>
// The real clock bars over fixed data, one bar per page (calvin-p2g5, n12y):
// ?section=clock-bar&bar=left|right|between|top|bottom&tiles=4&time=32&date=18
// &scale=1.15&font=marquee&theme=light|dark
// &wall=1 is the 800x480 wall panel's height, where tiles=6 do not all fit a
// side bar; &state=scrolled|focus shows its list scrolled to the end, or focused.
// &empty=first|last adds a tile whose plugin has no data; &editable=1 draws the
// bar as the editor does; &with=center|right puts the date and the tiles of a top
// or bottom bar in that zone.
import { onMounted, ref } from "vue";
import ClockBarHorizontal from "../components/ClockBarHorizontal.vue";
import ClockBarVertical from "../components/ClockBarVertical.vue";
import { useConfigStore } from "../stores/config";
import { useWebServicesStore } from "../stores/webServices";
import { TYPE_THEMES, DEFAULT_TYPE_THEME, isTypeTheme } from "../styles/typeThemes";
import api from "../services/api";

const params = new URLSearchParams(window.location.search);
const position = params.get("bar") || "left";
const side = !["top", "bottom"].includes(position);
const wall = params.get("wall") === "1";
const state = params.get("state");
const empty = params.get("empty");
const editable = params.get("editable") === "1";
const together = params.get("with");
const count = Number(params.get("tiles") ?? 4);
const scale = Number(params.get("scale") ?? 1);
const theme =
  params.get("theme") ??
  (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light");

// A still page: the clock always reads the same.
const NOW = new Date(2026, 11, 22, 15, 31, 0).getTime();
window.Date = class extends Date {
  constructor(...args) {
    super(...(args.length ? args : [NOW]));
  }
  static now() {
    return NOW;
  }
};

const row = (label, value, unit) => ({ label, value, unit });
const TILES = [
  { id: "sl", items: [row("Tappström", "176·5' · 176·9'")] },
  { id: "yr", items: [row("Yr", "2", "°")] },
  {
    id: "trafik",
    items: [row("Stockholms central", "Pendeltåg 41 · 3 min"), row("Slussen", "Buss 53 · 7 min")],
  },
  {
    id: "energy",
    items: [row("Elpris just nu", "148,2 öre/kWh"), row("Solceller idag", "12,4 kWh")],
  },
  // More than a side bar holds on the wall panel (tiles=6).
  { id: "climate", items: [row("Ute", "-4", "°"), row("Inne", "21", "°")] },
  { id: "waste", items: [row("Sophämtning", "tors 24 dec")] },
].slice(0, count);
if (empty === "first") TILES.unshift({ id: "offline", items: [] });
if (empty === "last") TILES.push({ id: "offline", items: [] });

const respond = config => ({ data: { items: [] }, status: 200, headers: {}, config });
api.defaults.adapter = async config => {
  const tile = TILES.find(t => config.url === `/plugins/${t.id}/data`);
  return { ...respond(config), data: tile ? { items: tile.items } : {} };
};

const ids = TILES.map(tile => `tile:${tile.id}`);
const ROW_ZONES = {
  center: { left: ["logo"], center: ["time", "date", ...ids], right: ["status"] },
  right: { left: ["logo"], center: ["time"], right: ["date", ...ids, "status"] },
};
const part = (sizePx, extra = {}) => ({ visible: true, size: "m", sizePx, ...extra });
const design = {
  paddingPx: 8,
  tileSizePx: 16,
  zones: side
    ? { top: ["logo"], middle: ["time", "date"], bottom: [...ids, "status"] }
    : (ROW_ZONES[together] ?? {
        left: ["logo"],
        center: ["time", "date"],
        right: [...ids, "status"],
      }),
  parts: {
    time: part(Number(params.get("time") ?? (side ? 18 : 16))),
    date: part(Number(params.get("date") ?? (side ? 11 : 14)), { underTime: side }),
  },
};

const root = document.documentElement;
root.classList.add(theme === "dark" ? "dark" : "light");
root.style.setProperty("--theme-text-scale", String(scale));
const font = isTypeTheme(params.get("font")) ? params.get("font") : DEFAULT_TYPE_THEME;
for (const [role, family] of Object.entries(TYPE_THEMES[font])) {
  root.style.setProperty(`--font-${role}`, family);
}

useConfigStore().$patch({ timezone: null, timeFormat: "24h" });
const services = useWebServicesStore();
services.services = TILES.map(tile => ({
  id: tile.id,
  name: tile.id,
  enabled: true,
  config: {},
  statusbar_schema: {
    kind: "status",
    layout: "row",
    data_path: "items",
    item: { label_path: "label", value_path: "value", unit_path: "unit" },
  },
}));

const ready = ref(false);
const CELLS = TILES.reduce((sum, tile) => sum + tile.items.length, 0);
// The tiles fetch after the bar mounts: a shot taken before they are drawn
// would show an empty bar (design-shots --wait-for "[data-gallery-ready]").
const markWhenDrawn = () => {
  if (document.querySelectorAll(".status__cell").length < CELLS) {
    setTimeout(markWhenDrawn, 50);
    return;
  }
  const list = document.querySelector("[data-tile-scroll]");
  if (state === "scrolled") list?.scrollTo(0, list.scrollHeight);
  if (state === "focus") list?.focus({ focusVisible: true });
  setTimeout(() => document.body.setAttribute("data-gallery-ready", ""), 300);
};
onMounted(async () => {
  await document.fonts?.ready;
  ready.value = true;
  markWhenDrawn();
});
</script>

<style scoped>
.clock-gallery {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
  background: var(--bg-0);
}

.clock-gallery.is-left,
.clock-gallery.is-between,
.clock-gallery.is-right {
  flex-direction: row;
}

.clock-gallery.is-right,
.clock-gallery.is-bottom {
  flex-direction: column-reverse;
}

.clock-gallery.is-right {
  flex-direction: row-reverse;
}

.clock-gallery__body {
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  margin: 0;
  padding: var(--gap-3);
  color: var(--ink-2);
  font-family: var(--font-ui);
  font-size: var(--text-meta);
}
</style>
