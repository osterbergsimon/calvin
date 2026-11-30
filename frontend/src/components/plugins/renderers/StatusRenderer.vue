<template>
  <!-- list: the quiet table — label left, value right, hairline rows -->
  <ul
    v-if="layout === 'list'"
    ref="listEl"
    class="status status--list calvin-plugin-list"
    :class="shadeClass"
    :style="clampStyle"
  >
    <li
      v-for="(item, i) in items"
      :key="i"
      class="status__line calvin-plugin-row"
      :class="readoutClass(item)"
    >
      <span class="status__line-label calvin-plugin-readout__label">
        <span v-if="isAlert(item)" class="calvin-plugin-lamp" />
        <span v-if="iconFor(item)" class="status__icon" aria-hidden="true">{{
          iconFor(item)
        }}</span>
        {{ labelFor(item) }}
      </span>
      <span class="status__line-value calvin-plugin-readout__value">
        {{ valueFor(item)
        }}<span v-if="unitFor(item)" class="status__line-unit">{{ unitFor(item) }}</span>
      </span>
    </li>
  </ul>

  <!-- row: inline instrument strip with hairline dividers (statusbar default) -->
  <span
    v-else-if="layout === 'row'"
    ref="rowEl"
    class="status status--row"
    :style="allDropped ? { display: 'none' } : null"
  >
    <template v-for="(item, i) in items" :key="i">
      <span
        v-if="!droppedSet.has(i)"
        class="status__cell"
        :class="readoutClass(item)"
        :data-status-index="i"
      >
        <span v-if="isAlert(item)" class="calvin-plugin-lamp" />
        <span v-if="iconFor(item)" class="status__icon" aria-hidden="true">{{
          iconFor(item)
        }}</span>
        <span v-if="labelFor(item)" class="status__cell-label calvin-plugin-readout__label">
          <span class="status__cell-text">{{ labelFor(item) }}</span>
        </span>
        <span v-if="hasValue(item)" class="status__cell-value calvin-plugin-readout__value">
          {{ valueFor(item)
          }}<span v-if="unitFor(item)" class="status__cell-unit">{{ unitFor(item) }}</span>
        </span>
      </span>
    </template>
  </span>

  <!-- tile: full readouts, side by side -->
  <div v-else class="status status--tile">
    <div
      v-for="(item, i) in items"
      :key="i"
      class="calvin-plugin-readout"
      :class="readoutClass(item)"
    >
      <span class="calvin-plugin-readout__label">
        <span v-if="isAlert(item)" class="calvin-plugin-lamp" />
        <span v-if="iconFor(item)" class="status__icon" aria-hidden="true">{{
          iconFor(item)
        }}</span>
        {{ labelFor(item) }}
      </span>
      <span v-if="hasValue(item)" class="calvin-plugin-readout__value">
        {{ valueFor(item)
        }}<span v-if="unitFor(item)" class="calvin-plugin-readout__unit">{{ unitFor(item) }}</span>
      </span>
    </div>
  </div>
</template>

<script setup>
// The consolidated `status` kind — one renderer, three layouts.
//
// Schema:
//   kind: "status"
//   layout: "tile" | "row" | "list"   (default: "tile" in panels, "row" in the statusbar)
//   data_path: JSON path scoping the payload; an array yields one item per
//              element, anything else yields a single item
//   item: { icon, label, value, unit, status } — each key also accepts a
//         `<key>_path` variant resolved against the item, plus `value_format`.
//         status values: "ok" (renders monochrome) | "warn" | "error"
import { computed, nextTick, onBeforeUnmount, onMounted, onUpdated, ref, watch } from "vue";
import { resolvePath } from "../../../utils/jsonPath";
import { applyFormat } from "../../../utils/formatters";
import { useFitScroll } from "../../../composables/useFitScroll.js";
import { CLOCK_BAR_MIN_VALUE_CHARS, isClockBarValueUnreadable } from "../../../utils/clockBarFit";

const props = defineProps({
  schema: { type: Object, required: true },
  data: { type: [Object, Array, null], default: null },
  context: { type: String, default: "panel" },
});
const emit = defineEmits(["fit-change"]);

const layout = computed(() => {
  const declared = props.schema.layout;
  if (declared === "tile" || declared === "row" || declared === "list") return declared;
  return props.context === "statusbar" ? "row" : "tile";
});

const items = computed(() => {
  const scoped = props.schema.data_path
    ? resolvePath(props.data, props.schema.data_path)
    : props.data;
  if (Array.isArray(scoped)) return scoped;
  return scoped === null || scoped === undefined ? [] : [scoped];
});

// Only the list layout is taller than its region; the shared fit-scroll gives it
// the same scroll (pointer) or whole-row clamp (keyboard-only) the other list
// renderers have, instead of cutting a row in half.
const listEl = ref(null);
const { clampStyle, shadeClass } = useFitScroll(listEl, {
  axis: "block",
  itemSelector: ".status__line",
  data: () => props.data,
});

const itemSpec = computed(() => props.schema.item || {});

function pick(item, pathKey, literalKey, formatKey) {
  const spec = itemSpec.value;
  const raw = spec[pathKey] ? resolvePath(item, spec[pathKey]) : spec[literalKey];
  return formatKey ? applyFormat(raw, spec[formatKey]) : raw;
}

const iconFor = item => pick(item, "icon_path", "icon");
const labelFor = item => pick(item, "label_path", "label");
const valueFor = item => pick(item, "value_path", "value", "value_format");
const unitFor = item => pick(item, "unit_path", "unit");

function hasValue(item) {
  const v = valueFor(item);
  return v !== undefined && v !== null && v !== "";
}

function statusFor(item) {
  const spec = itemSpec.value;
  return spec.status_path ? resolvePath(item, spec.status_path) : spec.status;
}

// Color appears only when something needs attention: "ok" stays monochrome.
// The tint itself lives in the plugin readout vocabulary (main.css), so no
// layout draws its own warning or error colours.
function isAlert(item) {
  const s = statusFor(item);
  return s === "warn" || s === "error";
}

// Names before values, across every tile on a bar (calvin-r7lb). Flex shrinks
// each item in proportion to its shrink factor times its width, so a tile whose
// factor is (width of its names / width of the tile) gives up exactly its names'
// worth first. Measured from the natural (unclipped) content, so it does not
// move while the tile is being squeezed.
//
// A tile that is short and whole ("Yr 2°") must not give way at all (CLV-514):
// its factor is zero, so the longer tiles absorb the shrink and, once they are
// unreadable, drop. That is what keeps the short tile while the crowded bar
// gives up the tiles that cannot show a readable value.
const rowEl = ref(null);
const dropped = ref(new Set());
const droppedSet = computed(() => dropped.value);
const allDropped = computed(
  () => items.value.length > 0 && dropped.value.size >= items.value.length
);
let frameEl = null;
let frameObserver = null;
let itemsEl = null;
let itemsObserver = null;
let lastFrameWidth = 0;
let fitting = false;

function naturalWidth(el) {
  return el ? el.scrollWidth : 0;
}

// The value's whole width in on-screen pixels. `scrollWidth` is in unscaled
// layout pixels, while the editor scales the preview with CSS `zoom`; multiply
// by every ancestor's zoom so the floor and the painted width share a space.
function layoutScale(el) {
  let scale = 1;
  for (let a = el; a; a = a.parentElement) {
    const zoom = parseFloat(getComputedStyle(a).zoom);
    if (Number.isFinite(zoom) && zoom > 0 && zoom !== 1) scale *= zoom;
  }
  return scale;
}

function textWidth(el) {
  return naturalWidth(el) * layoutScale(el);
}

// What the bar actually paints: a value clipped by its cell, its chip or the
// bar draws only the part inside every clipping ancestor.
function visibleWidth(el) {
  const box = el.getBoundingClientRect();
  let left = box.left;
  let right = box.right;
  for (let a = el.parentElement; a; a = a.parentElement) {
    const style = getComputedStyle(a);
    if (!["hidden", "clip", "auto", "scroll"].includes(style.overflowX)) continue;
    const clip = a.getBoundingClientRect();
    left = Math.max(left, clip.left);
    right = Math.min(right, clip.right);
  }
  return Math.max(0, right - left);
}

// A short value that shows whole is the one tile the bar must not squeeze away.
// Only a single-cell row is protected: a long name beside a short value is not
// a short tile.
function isShortWholeRow(cells) {
  if (props.context !== "statusbar" || cells.length !== 1) return false;
  const cell = cells[0];
  const value = cell.querySelector(".status__cell-value");
  const label = cell.querySelector(".status__cell-text");
  const text = value?.textContent?.trim() || "";
  if (!value || !text || text.length > CLOCK_BAR_MIN_VALUE_CHARS) return false;
  const valueWidth = naturalWidth(value);
  if (!(valueWidth > 0)) return false;
  const style = getComputedStyle(cell);
  const gap = label ? parseFloat(style.columnGap) || 0 : 0;
  const chrome =
    parseFloat(style.paddingLeft) +
    parseFloat(style.paddingRight) +
    parseFloat(style.borderLeftWidth);
  return chrome + naturalWidth(label) + gap + valueWidth <= 120;
}

function applyShrink() {
  const row = rowEl.value;
  if (!row) return;
  const cells = [...row.querySelectorAll(".status__cell")];
  const protect = isShortWholeRow(cells);
  let names = 0;
  let total = 0;
  for (const cell of cells) {
    const style = getComputedStyle(cell);
    const chrome =
      parseFloat(style.paddingLeft) +
      parseFloat(style.paddingRight) +
      parseFloat(style.borderLeftWidth);
    const label = cell.querySelector(".status__cell-label");
    const text = cell.querySelector(".status__cell-text");
    const value = cell.querySelector(".status__cell-value");
    const labelWidth = text ? naturalWidth(text) + (label.clientWidth - text.clientWidth) : 0;
    const gap = label && value ? parseFloat(style.columnGap) || 0 : 0;
    const cellWidth = chrome + labelWidth + gap + naturalWidth(value);
    names += labelWidth;
    total += cellWidth;
    // The same weighting between the cells of one tile, so a name in any cell
    // goes before a value in any other.
    const cellFactor = cellWidth > 0 ? Math.max((labelWidth / cellWidth) * 100, 1).toFixed(2) : "1";
    if (cell.style.getPropertyValue("--cell-shrink") !== cellFactor) {
      cell.style.setProperty("--cell-shrink", cellFactor);
    }
  }
  // Scaled to 1-100: only the ratio between tiles matters, but flex-shrink
  // factors that sum to less than 1 make the browser squeeze only part of the
  // overflow.
  const factor = protect ? "0" : total > 0 ? Math.max((names / total) * 100, 1).toFixed(2) : "1";
  if (row.style.getPropertyValue("--tile-shrink") !== factor) {
    row.style.setProperty("--tile-shrink", factor);
  }
  // A protected short tile must keep its whole natural width. In the live bar
  // the row is the flex item; in the editor the chip is, so both are pinned.
  // `--tile-shrink: 0` alone still let the row shrink inside a max-content
  // chip.
  row.style.flexBasis = protect ? "max-content" : "";
  row.style.width = protect ? "max-content" : "";
  row.style.maxWidth = protect ? "none" : "";
  const chip = row.closest(".clock-bar-chip");
  if (chip) {
    chip.style.setProperty("--tile-shrink", factor);
    chip.style.flexShrink = protect ? "0" : "";
    chip.style.maxWidth = protect ? "none" : "";
    chip.style.width = protect ? "max-content" : "";
  }
}

// Drop the widest unreadable cell first, then measure again: that order frees
// the most room and lets a short value that was merely clipped show whole
// before it is ever considered for dropping.
async function measureFit() {
  if (fitting || props.context !== "statusbar") return;
  fitting = true;
  try {
    for (let pass = 0; pass < 50; pass += 1) {
      const row = rowEl.value;
      if (!row) break;
      // A chip hidden because its whole tile is dropped is measured only after
      // it is shown again; measuring at no box would drop it for ever. A row
      // squeezed to zero width while its cells still overflow is measured.
      if (row.getClientRects().length === 0) break;
      const cells = [...row.querySelectorAll(".status__cell")];
      if (!cells.length || isShortWholeRow(cells)) break;
      let worst = null;
      for (const cell of cells) {
        const index = Number(cell.dataset.statusIndex);
        const value = cell.querySelector(".status__cell-value");
        const text = value?.textContent?.trim() || "";
        if (!Number.isInteger(index) || !value || !text) continue;
        const natural = textWidth(value);
        const unreadable = isClockBarValueUnreadable({
          naturalWidth: natural,
          visibleWidth: visibleWidth(value),
          charCount: text.length,
        });
        if (!unreadable) continue;
        if (!worst || natural > worst.naturalWidth) worst = { index, naturalWidth: natural };
      }
      if (!worst) break;
      const next = new Set(dropped.value);
      next.add(worst.index);
      dropped.value = next;
      await nextTick();
    }
  } finally {
    fitting = false;
  }
}

function scheduleMeasure() {
  applyShrink();
  nextTick(measureFit);
}

function frameWidth() {
  return frameEl?.getBoundingClientRect().width ?? 0;
}

// A wider bar may let a dropped tile show again; a narrower one drops more.
// The frame (the bar) outlives a row that is entirely dropped, so the observer
// survives the empty state.
function onFrameResize() {
  const width = frameWidth();
  const grew = width > lastFrameWidth + 1;
  lastFrameWidth = width;
  if (grew && dropped.value.size) {
    dropped.value = new Set();
    nextTick(measureFit);
  } else {
    nextTick(measureFit);
  }
}

watch(
  () => props.data,
  () => {
    if (!dropped.value.size) return;
    dropped.value = new Set();
    nextTick(measureFit);
  }
);

// A tile that vanished says so once, and one that comes back says it is back.
watch(allDropped, value => emit("fit-change", { allDropped: value }), { immediate: true });

onMounted(() => {
  frameEl =
    rowEl.value?.closest(".clock-bar-horizontal, .clock-bar-vertical") ||
    rowEl.value?.parentElement ||
    null;
  itemsEl = rowEl.value?.closest(".plugin-statusbar-items") || null;
  lastFrameWidth = frameWidth();
  if (typeof ResizeObserver !== "undefined") {
    if (frameEl) {
      frameObserver = new ResizeObserver(onFrameResize);
      frameObserver.observe(frameEl);
    }
    // A sibling tile dropping changes this tile's own width without changing
    // the bar's: measure again so the next squeezed tile is caught too.
    if (itemsEl) {
      itemsObserver = new ResizeObserver(() => nextTick(measureFit));
      itemsObserver.observe(itemsEl);
    }
  }
  scheduleMeasure();
  document.fonts?.ready?.then(scheduleMeasure);
});
onUpdated(() => nextTick(scheduleMeasure));
onBeforeUnmount(() => {
  frameObserver?.disconnect();
  itemsObserver?.disconnect();
  emit("fit-change", { allDropped: false });
});

function readoutClass(item) {
  const s = statusFor(item);
  if (s === "warn") return "calvin-plugin-readout--warn";
  if (s === "error") return "calvin-plugin-readout--error";
  return null;
}
</script>

<style scoped>
/* tile: readouts side by side */
.status--tile {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--gap-4) var(--gap-8);
}

/* row: inline strip, hairline dividers between cells */
.status--row {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
  flex-shrink: var(--tile-shrink, 1);
}

/* A row whose whole tile is dropped is taken out of the bar; the editor shows
   its reason below the bar (CLV-514). */

/* The row's cells keep the bar's inline strip; nothing here draws a divider
   for a cell that is gone. */

/* A row in a bar gives way before it overlaps its neighbour: every cell can
   shrink, the name (label) truncates with an ellipsis first and the value only
   after that (calvin-r7lb). */
.status__cell {
  display: inline-flex;
  align-items: baseline;
  gap: 0.35rem;
  padding: 0 0.65rem;
  white-space: nowrap;
  min-width: 0;
  flex: 0 var(--cell-shrink, 1) auto;
}

.status__cell-label {
  min-width: 0;
  flex: 0 9999 auto;
  overflow: hidden;
}

.status__cell-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.status__cell-value {
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
}

.status__cell:first-child {
  padding-left: 0;
}

.status__cell:last-child {
  padding-right: 0;
}

.status__cell + .status__cell {
  border-left: 1px solid var(--line-soft);
}

/* Scale the microlabel with content only in a scaled panel — StatusRenderer also
   renders in the statusbar (non-scaled), where the label must keep its fixed rem. */
.schema-renderer__body--scaled .status__cell-label {
  font-size: 0.7em;
}

/* The readout vocabulary owns the type and colour; these rules only set the
   small variant the compact layouts use. */
.status__cell-value,
.status__line-value {
  font-size: var(--plugin-value-size-sm);
}

.status__cell-unit,
.status__line-unit {
  font-size: 0.75em;
  font-weight: var(--weight-strong);
  color: var(--ink-3);
  margin-left: 0.1em;
}

/* list rows */
.status--list {
  width: 100%;
  height: 100%;
}

/* Rows keep their natural height and share any spare region height, so a short
   list in a tall region fills it; the readout sits centred in its row. */
.status__line {
  flex: 1 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--gap-4);
  min-width: 0;
}

.status__icon {
  font-size: 1.1em;
  line-height: 1;
}

/* the lamp sits on the baseline row of whatever it's in */
.calvin-plugin-lamp {
  align-self: center;
}
</style>
