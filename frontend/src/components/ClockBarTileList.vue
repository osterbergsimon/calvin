<template>
  <div
    class="clock-bar-tiles"
    :class="{ 'is-scrolled': above, 'is-overflowing': overflowing, 'is-editable': editable }"
  >
    <!-- In the editor the chips inside take the focus and scroll it themselves. -->
    <div
      ref="viewEl"
      class="clock-bar-tiles__view calvin-plugin-scroll-shade"
      :class="{ 'calvin-plugin-scroll-shade--block': below > 0 }"
      data-tile-scroll
      v-bind="focusProps"
      @scroll.passive="read"
      @mousedown="keepFocus"
      @keydown="onKeydown"
    >
      <slot />
    </div>
    <span class="clock-bar-tiles__more" :class="{ 'is-empty': !below }" aria-hidden="true"
      >+{{ below }} more</span
    >
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { SIDE_BAR_FIT_EVENT, sideBarRows } from "../utils/clockBarFitDom";

// The tiles of a side bar (calvin-p2g5). All of them are kept: when the bar is
// too short they scroll. The bar's fit pass decides whether they overflow and
// ends the list on a whole row; this component says so, with "+N more" under
// the list, a shade on its lower edge and a line on its upper edge once
// scrolled, and lets a keyboard or a remote walk it.
defineOptions({ name: "ClockBarTileList" });
const props = defineProps({
  editable: { type: Boolean, default: false },
});

const viewEl = ref(null);
const overflowing = ref(false);
const above = ref(false);
const below = ref(0);

const read = () => {
  const view = viewEl.value;
  if (!view) return;
  overflowing.value = view.hasAttribute("data-fit-overflow");
  above.value = overflowing.value && view.scrollTop > 1;
  const bottom = view.getBoundingClientRect().bottom + 1;
  below.value = overflowing.value
    ? sideBarRows(view).filter(row => row.getBoundingClientRect().bottom > bottom).length
    : 0;
};

const label = computed(
  () =>
    `Clock bar tiles, ${below.value ? `${below.value} more ${below.value === 1 ? "row" : "rows"} below` : "end of the list"}`
);
const focusProps = computed(() =>
  overflowing.value && !props.editable
    ? { tabindex: 0, role: "group", "aria-label": label.value, "data-scroll-keys": "" }
    : {}
);

// Only a keyboard or a remote focuses the list: it takes Up and Down, which a tap
// or a click must leave to their dashboard action (calvin-hgfd).
const keepFocus = event => {
  if (focusProps.value.tabindex === 0) event.preventDefault();
};

// One row at a time, so no row is ever skipped; the browser's own arrow step
// is a fixed distance.
const step = direction => {
  const view = viewEl.value;
  const pad = parseFloat(getComputedStyle(view).scrollPaddingTop) || 0;
  const origin = view.getBoundingClientRect().top - view.scrollTop + pad;
  const stops = sideBarRows(view).map(row => row.getBoundingClientRect().top - origin);
  const next =
    direction > 0
      ? stops.find(stop => stop > view.scrollTop + 1)
      : stops.reverse().find(stop => stop < view.scrollTop - 1);
  view.scrollTop = next ?? (direction > 0 ? view.scrollHeight : 0);
};

const onKeydown = event => {
  if (props.editable || !overflowing.value) return;
  const direction = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!direction || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  step(direction);
};

onMounted(() => {
  viewEl.value.addEventListener(SIDE_BAR_FIT_EVENT, read);
  read();
});
onBeforeUnmount(() => viewEl.value?.removeEventListener(SIDE_BAR_FIT_EVENT, read));
</script>

<style scoped>
.clock-bar-tiles {
  --tile-edge: var(--gap-2);
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  flex: 0 1 auto;
  min-width: 0;
  min-height: 0;
  max-width: 100%;
}

/* The shade is no taller than the gap a list ends in, so it fades what is
   passing, never the last whole row. */
.clock-bar-tiles__view {
  --shade: var(--tile-edge);
  /* The list scrolls instead of squeezing a tile, an editor's chip included. */
  --tile-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--gap-3);
  box-sizing: border-box;
  min-height: 0;
  max-width: 100%;
  overflow: hidden;
  /* The fit pass sets this box's padding and measures it in one go. Reduced motion
     (base.css) gives every property a very short transition, and WebKit reports the
     old value until it has run (calvin-2dzd). */
  transition-property: none;
  /* Letters stand a little taller than their line box. */
  padding-block: var(--gap-1);
}

.clock-bar-tiles__view > :deep(*) {
  flex-shrink: 0;
  max-width: 100%;
}

/* A stop is a row's start, the list's own top padding above it, so the first
   stop is the unscrolled list. The fit pass adds what the last stop needs under
   the last row. */
.clock-bar-tiles__view[data-fit-overflow] {
  overflow-y: auto;
  overscroll-behavior: contain;
  scroll-padding-block: var(--gap-1) var(--tile-edge);
  padding-bottom: var(--tile-edge);
  /* "+N more" says there is more; a bar this narrow has no room for a track. */
  scrollbar-width: none;
}

/* Only a list that has been scrolled snaps. The browser keeps a snapped row in
   place, so at the start a first tile whose data comes late would open above it,
   out of view (calvin-55o2). */
.clock-bar-tiles.is-scrolled .clock-bar-tiles__view {
  scroll-snap-type: y proximity;
}

.clock-bar-tiles__view[data-fit-overflow] :deep(:is(.status__cell, [data-fit-tile])) {
  scroll-snap-align: start;
}

.clock-bar-tiles__view:focus {
  outline: none;
}

/* On the box around the list: the shade would fade a ring on the list itself. */
.clock-bar-tiles:has(> .clock-bar-tiles__view:focus-visible) {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
  border-radius: var(--radius-inset);
}

/* Rows are above: the edge the list slides under. */
.clock-bar-tiles.is-scrolled::before {
  content: "";
  position: absolute;
  z-index: var(--z-raised);
  inset: 0 0 auto;
  height: 1px;
  background: var(--ink-3);
}

/* The month's "+N more" (MonthMoreCount), under the list it counts for. */
.clock-bar-tiles__more {
  display: none;
  flex: none;
  font-family: var(--font-data);
  font-size: var(--text-caption);
  line-height: 1.25;
  color: var(--ink-2);
  white-space: nowrap;
}

/* Its line is kept at the end of the list, so nothing moves while scrolling. */
.clock-bar-tiles__view[data-fit-overflow] + .clock-bar-tiles__more {
  display: block;
}

.clock-bar-tiles__more.is-empty {
  visibility: hidden;
}

/* A chip's outline is 2px wide, 2px outside its box, and the list clips. */
.clock-bar-tiles.is-editable .clock-bar-tiles__view {
  padding-inline: var(--gap-1);
  margin-inline: calc(-1 * var(--gap-1));
  max-width: calc(100% + 2 * var(--gap-1));
}
</style>
