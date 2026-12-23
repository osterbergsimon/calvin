<template>
  <div class="card-grid">
    <!-- Outside the grid: an item spanning every column would stop auto-fit from
         collapsing the empty ones. -->
    <p v-if="view === 'stale'" class="card-grid__stale" role="status" data-test="card-grid-stale">
      <span class="calvin-plugin-lamp card-grid__lamp" aria-hidden="true" />
      {{ staleText }}
    </p>
    <!-- The fit-clamp measures the grid against this box. -->
    <div class="card-grid__viewport">
      <div
        ref="gridEl"
        class="card-grid__grid calvin-plugin-grid"
        :class="[shadeClass, { 'card-grid__grid--state': view === 'error' || view === 'empty' }]"
        :style="[gridStyle, clampStyle]"
      >
        <!-- A failure or an empty range is one statement, never a stand-in card. The
         plugin's own error message is not drawn: it belongs in Settings. -->
        <div
          v-if="view === 'error'"
          class="card-grid__state card-grid__state--error"
          role="status"
          data-test="card-grid-error"
        >
          <p class="card-grid__state-title">
            <span class="calvin-plugin-lamp card-grid__lamp" aria-hidden="true" />
            {{ errorText }}
          </p>
          <p class="card-grid__state-help">{{ retryHelp }}</p>
        </div>
        <div v-else-if="view === 'empty'" class="card-grid__state" data-test="card-grid-empty">
          <p v-if="schema.empty_text" class="card-grid__state-title">{{ schema.empty_text }}</p>
          <p v-if="schema.empty_help" class="card-grid__state-help">{{ schema.empty_help }}</p>
        </div>
        <template v-else>
          <Card
            v-for="(card, idx) in cards"
            :key="cardKey(card, idx)"
            class="card-grid__card"
            :class="{
              'card-grid__card--today': idx === todayIndex,
              'card-grid__card--empty': !cardItems(card).length,
            }"
            :style="cardPadStyle"
          >
            <header v-if="cardTitle(card) || cardDate(card)" class="card-grid__title">
              <span v-if="cardTitle(card)" class="card-grid__name">{{ cardTitle(card) }}</span>
              <span v-if="cardDate(card)" class="card-grid__date">{{ cardDate(card) }}</span>
            </header>
            <ul v-if="cardItems(card).length" class="card-grid__items calvin-plugin-list">
              <li
                v-for="(item, j) in cardItems(card)"
                :key="itemKey(item, j)"
                class="card-grid__item"
                :class="{
                  'card-grid__item--clickable': isClickable(itemUrl(item), itemLinkAction),
                }"
              >
                <component
                  :is="isClickable(itemUrl(item), itemLinkAction) ? 'button' : 'div'"
                  class="card-grid__row"
                  v-bind="rowAttrs(item)"
                >
                  <span v-if="itemLabel(item)" class="card-grid__item-label">{{
                    itemLabel(item)
                  }}</span>
                  <span v-if="itemValue(item)" class="card-grid__item-value">{{
                    itemValue(item)
                  }}</span>
                </component>
              </li>
            </ul>
            <p v-else class="card-grid__none">{{ noneText }}</p>
          </Card>
        </template>
      </div>
    </div>
    <HandoffOverlay
      v-if="overlay?.kind === 'handoff'"
      :url="overlay.url"
      :embed-refused="Boolean(overlay.embedRefused)"
      :blocked="Boolean(overlay.blocked)"
      @close="closeOverlay"
      @embed="openEmbedded"
    />
    <EmbedOverlay
      v-else-if="overlay?.kind === 'embed'"
      :url="overlay.url"
      @close="closeOverlay"
      @fallback="fallbackToHandoff"
    />
  </div>
</template>

<script setup>
import { ref, computed } from "vue";
import { getActivePinia } from "pinia";
import { useConfigStore } from "../../../stores/config";
import { resolvePath } from "../../../utils/jsonPath";
import { applyFormat } from "../../../utils/formatters";
import { useLinkOpen } from "../../../composables/useLinkOpen";
import { useFitScroll } from "../../../composables/useFitScroll.js";
import Card from "../../ui/Card.vue";
import HandoffOverlay from "../overlays/HandoffOverlay.vue";
import EmbedOverlay from "../overlays/EmbedOverlay.vue";

const props = defineProps({
  schema: { type: Object, required: true },
  data: { type: [Object, Array, null], default: null },
  linkAction: { type: String, default: null },
});

const { overlay, isClickable, openLink, closeOverlay, fallbackToHandoff, openEmbedded } =
  useLinkOpen(() => props.linkAction);

const gridEl = ref(null);
const { clampStyle, shadeClass } = useFitScroll(gridEl, {
  axis: "block",
  itemSelector: ".card-grid__card",
  data: () => props.data,
});

// A region's card-size control sets --card-pad and --card-fs (styles/cardSizeScale.js);
// the card block owns its inset and text size otherwise. This is the one geometry a
// plugin panel may override, so it stays an inline var rather than a local card style.
// --card-grid-trim gives back the width the today mark's thicker border takes.
const cardPadStyle = {
  padding: "calc(var(--card-pad, var(--gap-4)) - var(--card-grid-trim, 0px))",
  fontSize: "var(--card-fs, 1em)",
};

const itemLinkAction = computed(() => itemSpec().link_action);

const cards = computed(() => {
  const slice = props.schema.data_path
    ? resolvePath(props.data, props.schema.data_path)
    : props.data;
  return Array.isArray(slice) ? slice : [];
});

// The 24h/12h setting; absent where the renderer is mounted without the app.
const configStore = getActivePinia() ? useConfigStore() : null;

const failed = computed(() =>
  Boolean(props.schema.error_path && resolvePath(props.data, props.schema.error_path))
);

// When the cards that came with a failure were fetched (payload `as_of`).
const asOf = computed(() => {
  const raw = props.data?.as_of;
  const date = raw ? new Date(raw) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
});

const view = computed(() => {
  if (failed.value) return cards.value.length && asOf.value ? "stale" : "error";
  const { empty_text: text, empty_help: help } = props.schema;
  if (!cards.value.length) return text || help ? "empty" : "cards";
  // `empty_help` opts in to one statement for a range with nothing in it.
  if (help && cards.value.every(card => !cardItems(card).length)) return "empty";
  return "cards";
});

const errorText = computed(() => props.schema.error_text || "Couldn't get this");

const retryHelp = computed(() => {
  const minutes = Math.round((props.schema.poll_interval_ms || 0) / 60000);
  const when =
    minutes > 1 ? `every ${minutes} minutes` : minutes === 1 ? "every minute" : "on its own";
  return `Calvin tries again ${when}. Settings › Plugins shows what went wrong.`;
});

const staleText = computed(() => {
  if (!asOf.value) return "";
  const time = asOf.value.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: configStore?.timeFormat === "12h",
  });
  const sameDay = asOf.value.toDateString() === new Date().toDateString();
  const day = sameDay
    ? ""
    : `${asOf.value.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}, `;
  const headline = props.schema.stale_text || "Couldn't update this";
  return `${headline.replace(/[.!]$/, "")}. This is from ${day}${time}.`;
});

// With `empty_help`, `empty_text` words the whole range, so a single empty card
// says the short default instead.
const noneText = computed(() =>
  props.schema.empty_help ? "Nothing planned" : props.schema.empty_text || "Nothing planned."
);

// One card at most carries the today mark.
const todayIndex = computed(() => {
  const path = props.schema.card?.highlight_path;
  return path ? cards.value.findIndex(card => resolvePath(card, path)) : -1;
});

const gridStyle = computed(() => {
  if (view.value === "error" || view.value === "empty") return { gridTemplateColumns: "1fr" };
  const cols = props.schema.layout?.columns;
  let gridTemplateColumns = "1fr";
  if (typeof cols === "number") {
    gridTemplateColumns = `repeat(${cols}, 1fr)`;
  } else if (cols === "auto-square") {
    const n = Math.max(cards.value.length, 1);
    const c = Math.max(Math.ceil(Math.sqrt(n)), 1);
    gridTemplateColumns = `repeat(${c}, 1fr)`;
  } else if (typeof cols === "string" && cols.startsWith("auto-fit-")) {
    const min = cols.slice("auto-fit-".length);
    // A region's card-size control can override the min via --card-min; the
    // schema's own min stays the fallback so plugins that don't opt in are
    // unchanged.
    gridTemplateColumns = `repeat(auto-fit, minmax(var(--card-min, ${min}px), 1fr))`;
  }
  // Each row of cards is as tall as its tallest card. Nothing stretches to fill
  // the region; a grid taller than it overflows, which the fit-clamp handles.
  return { gridTemplateColumns, gridAutoRows: "max-content" };
});

function cardTitle(card) {
  const cs = props.schema.card || {};
  const raw = cs.title_path ? resolvePath(card, cs.title_path) : cs.title;
  return applyFormat(raw, cs.title_format);
}

function cardDate(card) {
  const cs = props.schema.card || {};
  return cs.date_path ? applyFormat(resolvePath(card, cs.date_path), cs.date_format) : "";
}

function cardItems(card) {
  const cs = props.schema.card || {};
  const slice = cs.items_path ? resolvePath(card, cs.items_path) : [];
  return Array.isArray(slice) ? slice : [];
}

function itemSpec() {
  return props.schema.card?.item || {};
}

function itemLabel(item) {
  const spec = itemSpec();
  const raw = spec.label_path ? resolvePath(item, spec.label_path) : spec.label;
  return applyFormat(raw, spec.label_format);
}

function itemValue(item) {
  const spec = itemSpec();
  const raw = spec.value_path ? resolvePath(item, spec.value_path) : spec.value;
  return applyFormat(raw, spec.value_format);
}

function itemUrl(item) {
  const spec = itemSpec();
  return spec.click_url_path ? resolvePath(item, spec.click_url_path) : null;
}

function rowAttrs(item) {
  const url = itemUrl(item);
  if (!isClickable(url, itemLinkAction.value)) return {};
  return {
    type: "button",
    class: "calvin-plugin-clickable calvin-plugin-clickable--quiet",
    onClick: () => openLink(url, itemLinkAction.value),
  };
}

// Stable content keys so keyed diffs don't misplay transitions when cards or
// their items reorder on refresh. Fall back to index when nothing identifying exists.
function cardKey(card, idx) {
  return cardTitle(card) || idx;
}

function itemKey(item, idx) {
  const sig = [itemLabel(item), itemValue(item)].filter(v => v != null && v !== "").join("|");
  return sig || idx;
}
</script>

<style scoped>
.card-grid {
  display: flex;
  flex-direction: column;
  gap: var(--gap-3);
  height: 100%;
  min-width: 0;
}

/* The statements outside a row: without this they inherit the region's system face. */
.card-grid__none,
.card-grid__state-title,
.card-grid__state-help,
.card-grid__stale {
  font-family: var(--font-ui);
}

.card-grid__viewport {
  flex: 1 1 auto;
  min-height: 0;
}

.card-grid__grid {
  overflow: hidden;
  gap: var(--gap-3);
}

/* The block owns the surface; the card only lays its own children out and
   stays the fit-clamp's measuring unit. */
.card-grid__card {
  display: flex;
  flex-direction: column;
  gap: var(--gap-1);
  min-width: 0;
  overflow: hidden;
  scroll-snap-align: start;
}

/* Today: the calendar's own today mark, and nothing else is marked. */
.card-grid__card.card-grid__card--today {
  --card-grid-trim: 1px;
  border: 2px solid var(--today-edge);
  background: var(--today-tint);
}

/* A day with nothing in it keeps its place and steps back. */
.card-grid__card.card-grid__card--empty:not(.card-grid__card--today) {
  background: transparent;
  border-style: dashed;
}

/* The day is the headline; the date sits at the far end, or wraps below. */
.card-grid__title {
  container-type: inline-size;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  column-gap: var(--gap-2);
  padding: 0 var(--gap-2) var(--gap-2);
  border-bottom: 1px solid var(--line-soft);
  font-family: var(--font-ui);
}

.card-grid__name {
  /* Steps down in a narrow card so a day name stays on one line; a longer word
     hyphenates before it is cut anywhere. */
  font-size: max(var(--text-caption), min(1em, 17cqi));
  font-weight: var(--weight-title);
  color: var(--ink);
  min-width: 0;
  hyphens: auto;
  overflow-wrap: break-word;
}

.card-grid__date {
  font-size: max(0.8em, var(--text-caption));
  color: var(--ink-3);
  white-space: nowrap;
}

.card-grid__card--today .card-grid__date {
  color: var(--ink-2);
}

/* --ink-3 does not reach 4.5:1 on the today tint. */
.card-grid__card--today .card-grid__none {
  color: var(--ink-2);
}

/* One subgrid per card, so every value in a card starts at the same x. Each list
   picks its row layout from its own width (the container query below). The
   container is the list, never the card: on the snapping card WebKit opens the
   grid at a random day. */
.card-grid__items {
  container-type: inline-size;
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  column-gap: var(--gap-3);
  align-content: start;
}

.card-grid__item {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
}

/* A row is one target, end to end, never under the touch size. */
.card-grid__row {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  align-items: baseline;
  align-content: center;
  min-block-size: var(--touch-target);
  padding: var(--gap-2);
  border-radius: var(--radius-control);
}

/* Inset: the card clips its overflow, so an outset ring would be cut. */
button.card-grid__row:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

.card-grid__item-label {
  grid-column: 1;
  font-family: var(--font-ui);
  font-size: max(0.8em, var(--text-caption));
  font-weight: var(--weight-strong);
  color: var(--ink-2);
}

/* Sentence case, whatever the payload sends. */
.card-grid__item-label::first-letter {
  text-transform: uppercase;
}

.card-grid__item-value {
  grid-column: 2;
  font-family: var(--font-ui);
  font-size: 1em;
  line-height: 1.3;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.card-grid__item-value:first-child {
  grid-column: 1 / -1;
}

/* A narrow card (a week strip, a side region) puts the label over the value.
   Written as max-width: range syntax needs a newer WebKit than the kiosk's
   oldest. */
@container (max-width: 14.99rem) {
  .card-grid__item-label,
  .card-grid__item-value {
    grid-column: 1 / -1;
  }
}

.card-grid__none {
  margin: 0;
  padding: var(--gap-2);
  font-size: max(0.9em, var(--text-caption));
  color: var(--ink-3);
}

/* Whole-panel states, sized to their text. */
.card-grid__grid--state {
  align-content: center;
}

.card-grid__state {
  display: flex;
  flex-direction: column;
  gap: var(--gap-2);
  padding: var(--gap-4);
}

.card-grid__state-title,
.card-grid__state-help,
.card-grid__stale {
  margin: 0;
}

.card-grid__state-title {
  display: flex;
  align-items: center;
  gap: var(--gap-2);
  font-size: var(--text-title);
  font-weight: var(--weight-title);
  color: var(--ink);
}

.card-grid__state-help {
  max-width: 34rem;
  font-size: var(--text-body);
  color: var(--ink-2);
}

.card-grid__state--error .card-grid__state-title {
  color: var(--err-text);
}

.card-grid__state--error .card-grid__lamp {
  background: var(--err);
}

/* The last good cards stay, with one line above them saying how old they are. */
.card-grid__stale {
  display: flex;
  align-items: flex-start;
  gap: var(--gap-2);
  font-size: var(--text-body);
  line-height: 1.4;
  color: var(--ink-2);
}

/* Centred on the first line, however many the message takes. */
.card-grid__stale .card-grid__lamp {
  margin-top: calc((1.4em - var(--plugin-lamp-size)) / 2);
  background: var(--warn);
}

/* A phone gets one card per row; the column count is an inline style. */
@media (--bp-phone) {
  .card-grid__grid {
    grid-template-columns: minmax(0, 1fr) !important;
  }
}

@media (forced-colors: active) {
  .card-grid__card.card-grid__card--today {
    --card-grid-trim: 3px;
    border-width: 4px;
  }
  .card-grid .card-grid__lamp {
    forced-color-adjust: none;
    background: CanvasText;
  }
}
</style>
