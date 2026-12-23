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
  <span v-else-if="layout === 'row'" class="status status--row">
    <span v-for="(item, i) in items" :key="i" class="status__cell" :class="readoutClass(item)">
      <span v-if="isAlert(item)" class="calvin-plugin-lamp" />
      <span v-if="iconFor(item)" class="status__icon" aria-hidden="true">{{ iconFor(item) }}</span>
      <span v-if="labelFor(item)" class="status__cell-label calvin-plugin-readout__label">
        <span class="status__cell-text">{{ labelFor(item) }}</span>
      </span>
      <span v-if="hasValue(item)" class="status__cell-value calvin-plugin-readout__value">
        <template v-for="(part, p) in valueParts(item)" :key="p"
          >{{ p ? " " : ""
          }}<span class="status__cell-part"
            >{{ part.text }}<span v-if="part.unit" class="status__cell-unit">{{ part.unit }}</span>
          </span></template
        >
      </span>
    </span>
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
//              "row" is the statusbar's strip. Its names-before-values weights
//              come from the clock bar's fit pass, so a row drawn anywhere else
//              shrinks its cells equally.
//   data_path: JSON path scoping the payload; an array yields one item per
//              element, anything else yields a single item
//   item: { icon, label, value, unit, status } — each key also accepts a
//         `<key>_path` variant resolved against the item, plus `value_format`.
//         status values: "ok" (renders monochrome) | "warn" | "error"
import { computed, ref, toDisplayString } from "vue";
import { resolvePath } from "../../../utils/jsonPath";
import { applyFormat } from "../../../utils/formatters";
import { useFitScroll } from "../../../composables/useFitScroll.js";

const props = defineProps({
  schema: { type: Object, required: true },
  data: { type: [Object, Array, null], default: null },
  context: { type: String, default: "panel" },
});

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

// "Buss 53 · 7 min" is two parts, so a side bar can wrap between them, after the
// dot, before it breaks one. The unit belongs to the last.
function valueParts(item) {
  const texts = toDisplayString(valueFor(item)).split(" · ");
  const last = texts.length - 1;
  return texts.map((text, i) => (i < last ? { text: `${text} ·` } : { text, unit: unitFor(item) }));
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

/* Nothing to show takes no slot and no gap. */
.status--row:empty {
  display: none;
}

/* A row in a bar gives way before it overlaps its neighbour: every cell can
   shrink, the name (label) truncates with an ellipsis first and the value only
   after that (calvin-r7lb). The bar's fit pass sets the shrink weights and
   marks what it leaves out (utils/clockBarFitDom.js). */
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

.status__cell-text[data-fit-sliver] {
  visibility: hidden;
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

/* CLV-514: the first and last cells still drawn take the edge spacing, so a
   dropped cell leaves no divider or gap behind. */
.status__cell[data-fit-lead] {
  padding-left: 0;
  border-left: 0;
}

.status__cell[data-fit-tail] {
  padding-right: 0;
}

/* While the fit pass measures, every cell has an inner cell's spacing and its
   natural size. */
.status__cell.status__cell[data-fit-measure] {
  flex: none;
  padding: 0 0.65rem;
  border-left: 1px solid var(--line-soft);
}

.status__cell[data-fit-measure] > * {
  flex: none;
}

.status--row[data-fit-dropped],
.status__cell[data-fit-dropped] {
  display: none;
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
