<template>
  <div class="pill-wrap" ref="rootEl">
    <button
      :id="id"
      type="button"
      class="pill"
      :aria-label="ariaLabel ? `${ariaLabel}: ${currentLabel}` : undefined"
      :aria-expanded="open ? 'true' : 'false'"
      aria-haspopup="listbox"
      :aria-controls="listboxId"
      ref="triggerEl"
      @click="toggleOpen"
      @keydown="onTriggerKey"
    >
      <span
        v-if="swatch"
        class="pill__swatch"
        :style="{ background: `var(${swatch})` }"
        aria-hidden="true"
      />
      <span class="pill__label">{{ currentLabel }}</span>
      <span class="pill__cv" aria-hidden="true">▾</span>
    </button>
    <Teleport to="body">
      <div v-if="open" ref="menuEl" class="pill__panel" data-floating-layer :style="panelStyle">
        <div v-if="searchable" class="pill__search">
          <input
            ref="searchEl"
            v-model="query"
            class="pill__search-input"
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            :aria-label="searchLabel"
            :placeholder="searchLabel"
            :aria-controls="listboxId"
            :aria-activedescendant="activeOptionId"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            @keydown="onSearchKey"
          />
        </div>
        <ul
          ref="listEl"
          class="pill__menu"
          role="listbox"
          :id="listboxId"
          :aria-activedescendant="activeOptionId"
          @keydown="onListKey"
        >
          <li
            v-for="(o, i) in visibleOptions"
            :key="o.value"
            :id="`${listboxId}-opt-${i}`"
            role="option"
            class="pill__opt"
            :class="{ 'pill__opt--active': i === activeIndex }"
            :aria-selected="o.value === modelValue ? 'true' : 'false'"
            tabindex="-1"
            :ref="el => setOptRef(el, i)"
            @click="choose(o.value)"
          >
            {{ o.label }}
          </li>
          <li v-if="searchable && !visibleOptions.length" class="pill__empty" role="presentation">
            No matches
          </li>
        </ul>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { ref, computed, watch, onUnmounted, nextTick } from "vue";
import { oskHeight, usePopoverPlacement, watchOskHeight } from "@/composables/usePopoverPlacement";

let _counter = 0;
const listboxId = `selectpill-lb-${++_counter}-${Math.random().toString(36).slice(2, 7)}`;

const props = defineProps({
  // Lands on the trigger button, so a <label for> outside the pill targets it.
  id: { type: String, default: undefined },
  modelValue: { type: [String, Number], default: null },
  options: { type: Array, required: true },
  swatch: { type: String, default: null },
  ariaLabel: { type: String, default: "" },
  // Replaces the selected option's label, e.g. "Svenska (suggested)" while
  // the value is only the device's guess.
  displayLabel: { type: String, default: "" },
  // Long lists (the IANA timezone picker) get a text field at the top of the
  // menu. It is a real <input>, so the on-screen keyboard opens for it.
  searchable: { type: Boolean, default: false },
  searchLabel: { type: String, default: "Search" },
});
const emit = defineEmits(["update:modelValue"]);

const open = ref(false);
const activeIndex = ref(0);
const query = ref("");
const rootEl = ref(null);
const triggerEl = ref(null);
const menuEl = ref(null);
const searchEl = ref(null);
const listEl = ref(null);
const optRefs = ref([]);
// The menu teleports to <body> to escape ancestor `overflow: hidden` (the rounded
// settings panel), so it's placed with fixed viewport coords and pinned to the pill width.
const { openUp, popoverStyle, place, reposition } = usePopoverPlacement({
  matchTriggerWidth: true,
  bottomInset: oskHeight,
});
let stopWatchingOsk = null;

// An upward list hangs from its bottom edge, so shrinking as you type would move
// the search field. It keeps the unfiltered list's height; max-height caps it.
const fullHeight = ref(0);
const panelStyle = computed(() =>
  openUp.value && fullHeight.value
    ? { ...popoverStyle.value, height: `${fullHeight.value}px` }
    : popoverStyle.value
);
const measureFullHeight = () => {
  const panel = menuEl.value;
  const list = listEl.value;
  if (!props.searchable || !panel || !list) return 0;
  return panel.offsetHeight - list.clientHeight + list.scrollHeight;
};

const currentLabel = computed(
  () => props.displayLabel || props.options.find(o => o.value === props.modelValue)?.label || ""
);

// Filter on both the visible label and the raw value: "new york" and
// "new_york" both find "America/New_York".
const normalize = value =>
  String(value ?? "")
    .toLowerCase()
    .replace(/_/g, " ")
    .trim();

const visibleOptions = computed(() => {
  const needle = normalize(query.value);
  if (!props.searchable || !needle) return props.options;
  return props.options.filter(o => normalize(`${o.label} ${o.value}`).includes(needle));
});

// A new filter starts its highlight at the first match.
watch(visibleOptions, () => {
  activeIndex.value = 0;
  optRefs.value = [];
});

const activeOptionId = computed(() =>
  open.value && visibleOptions.value[activeIndex.value]
    ? `${listboxId}-opt-${activeIndex.value}`
    : undefined
);

const setOptRef = (el, i) => {
  if (el) optRefs.value[i] = el;
};

const scrollActiveIntoView = () => {
  listEl.value?.children?.[activeIndex.value]?.scrollIntoView?.({ block: "nearest" });
};

// The path is fixed at dispatch, so it holds even if the key is redrawn by its
// own tap.
// The floating Keyboard button counts as the keyboard: it brings the keyboard
// back for the search field, so the list stays open.
const onKeyboard = e =>
  e
    .composedPath()
    .some(el => el.classList?.contains("calvin-osk") || el.classList?.contains("osk-open"));
let pressedKeyboard = false;
const onPointerDown = e => {
  pressedKeyboard = onKeyboard(e);
};
// The Hide key removes the keyboard before its tap's click, which then lands on
// the page, an option or the trigger. Swallow it before any of them sees it.
const onClickCapture = e => {
  if (pressedKeyboard && !onKeyboard(e)) {
    e.stopPropagation();
    e.preventDefault();
  }
  pressedKeyboard = false;
};

const handleClickOutside = e => {
  // Typing on the on-screen keyboard is typing in the search field.
  if (onKeyboard(e)) return;
  // The menu lives in <body> (teleported), so "inside" means either the pill root
  // or the teleported menu itself.
  const inside = rootEl.value?.contains(e.target) || menuEl.value?.contains(e.target);
  if (!inside) close();
};

// Keep the fixed-position menu glued to its trigger as the settings panel scrolls.
const onReposition = () => reposition();

// The keyboard can shrink the list after it first scrolled to the highlight.
const onKeyboardChange = () => {
  reposition();
  nextTick(scrollActiveIntoView);
};

const removeListeners = () => {
  stopWatchingOsk?.();
  pressedKeyboard = false;
  document.removeEventListener("pointerdown", onPointerDown, true);
  document.removeEventListener("click", onClickCapture, true);
  document.removeEventListener("click", handleClickOutside);
  window.removeEventListener("scroll", onReposition, true);
  window.removeEventListener("resize", onReposition);
};

const close = () => {
  if (!open.value) return;
  open.value = false;
  removeListeners();
  nextTick(() => triggerEl.value?.focus());
};

const openList = () => {
  const idx = props.options.findIndex(o => o.value === props.modelValue);
  activeIndex.value = idx >= 0 ? idx : 0;
  query.value = "";
  fullHeight.value = 0;
  place(triggerEl);
  open.value = true;
  nextTick(() => {
    // Now the panel has a width, so a trigger near the left edge is clamped.
    place(triggerEl, menuEl);
    if (props.searchable) {
      searchEl.value?.focus();
      scrollActiveIntoView();
    } else {
      optRefs.value[activeIndex.value]?.focus();
    }
    fullHeight.value = measureFullHeight();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClickCapture, true);
    document.addEventListener("click", handleClickOutside);
    window.addEventListener("scroll", onReposition, true);
    window.addEventListener("resize", onReposition);
    stopWatchingOsk = watchOskHeight(onKeyboardChange);
    // The keyboard may have come up for the search field before the watch began.
    onKeyboardChange();
  });
};

const toggleOpen = () => {
  if (open.value) {
    close();
  } else {
    openList();
  }
};

const choose = v => {
  emit("update:modelValue", v);
  close();
};

const onTriggerKey = e => {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    if (!open.value) {
      openList();
    } else {
      moveActive(1);
    }
  }
};

const onListKey = e => {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    moveActive(1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    moveActive(-1);
  } else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    const option = visibleOptions.value[activeIndex.value];
    if (option) choose(option.value);
  } else if (e.key === "Escape") {
    e.preventDefault();
    // Closes the menu only: an enclosing popover or dialog stays open.
    e.stopPropagation();
    close();
  }
};

// With search enabled the caret stays in the text field; the highlight moves
// inside the list, so typing never loses focus (or closes the keyboard).
const moveActive = delta => {
  if (!visibleOptions.value.length) return;
  activeIndex.value = Math.min(
    Math.max(activeIndex.value + delta, 0),
    visibleOptions.value.length - 1
  );
  if (props.searchable) {
    nextTick(scrollActiveIntoView);
  } else {
    nextTick(() => optRefs.value[activeIndex.value]?.focus());
  }
};

const onSearchKey = e => {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    moveActive(1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    moveActive(-1);
  } else if (e.key === "Enter") {
    e.preventDefault();
    const option = visibleOptions.value[activeIndex.value];
    if (option) choose(option.value);
  } else if (e.key === "Escape") {
    e.preventDefault();
    // Closes the menu only: an enclosing popover or dialog stays open.
    e.stopPropagation();
    close();
  }
};

onUnmounted(removeListeners);
</script>

<style scoped>
.pill-wrap {
  position: relative;
  display: inline-flex;
  min-width: 0;
  /* No inline line box: the wrapper then matches the pill's rail height instead
     of sitting ~1.6px taller and floating above its sibling controls. */
  line-height: 0;
}
.pill {
  display: inline-flex;
  align-items: center;
  gap: 0.75rem; /* 12px */
  min-width: 0;
  height: var(--pill-height, var(--control-height));
  padding: 0 1rem; /* 16px */
  background: var(--bg-2);
  border: 1px solid var(--line);
  border-radius: var(--pill-radius, var(--radius-field));
  font-family: var(--font-ui);
  font-size: var(--pill-font, var(--fs-control-lg));
  /* The wrapper drops the line box; the trigger restores one inside its fixed
     height so its label is centred normally. */
  line-height: 1;
  color: var(--ink);
  cursor: pointer;
  max-width: 100%;
}
.pill__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pill:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.pill__swatch {
  width: 1rem; /* 16px */
  height: 1rem;
  border-radius: var(--radius-inset);
}
.pill__cv {
  color: var(--ink-3);
  font-size: var(--fs-2xs); /* 12px */
}
.pill__panel {
  /* position/coords come from :style (fixed, teleported to <body> to escape the
     rounded settings panel's overflow:hidden). */
  z-index: var(--z-popover);
  display: flex;
  box-sizing: border-box;
  /* Clamped to the left margin, it keeps the same margin on the right. */
  max-width: calc(100vw - 2rem);
  flex-direction: column;
  background: var(--bg-1);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  box-shadow: 0 12px 32px var(--focus-glow);
  overflow: hidden;
}
.pill__search {
  padding: 0.375rem; /* 6px */
  border-bottom: 1px solid var(--line);
}
.pill__search-input {
  width: 100%;
  height: var(--control-height);
  padding: 0 0.75rem; /* 12px */
  background: var(--bg-2);
  border: 1px solid var(--line);
  border-radius: var(--pill-radius, var(--radius-field));
  font-family: var(--font-ui);
  font-size: var(--fs-control-lg);
  color: var(--ink);
}
.pill__search-input::placeholder {
  color: var(--ink-3);
}
.pill__search-input:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
.pill__menu {
  flex: 1 1 auto;
  min-height: 0;
  list-style: none;
  margin: 0;
  padding: 0.375rem; /* 6px */
  /* Long option lists scroll inside the menu (max-height set inline from the
     viewport space) instead of running off a short screen. */
  overflow-y: auto;
  overscroll-behavior: contain;
}
.pill__empty {
  padding: 0.75rem 0.875rem; /* 12px 14px */
  color: var(--ink-3);
}
.pill__opt {
  padding: 0.75rem 0.875rem; /* 12px 14px */
  min-height: var(--touch-target);
  display: flex;
  align-items: center;
  border-radius: var(--radius-control);
  color: var(--ink);
  cursor: pointer;
}
/* --bg-2 is the panel's own white in the light Calvin theme, so the rows take the
   accent wash instead. A wash alone stays under 3:1 against a light panel, so
   each state also has a mark: a ring on the keyboard's row, a bar on the chosen
   row (both on one row: ring and bar). */
.pill__opt:hover,
.pill__opt[aria-selected="true"],
.pill__opt--active {
  background: var(--row-tint);
}
.pill__opt--active {
  box-shadow: inset 0 0 0 2px var(--focus-ring);
}
.pill__opt[aria-selected="true"] {
  box-shadow: inset 4px 0 0 var(--focus-ring);
}
.pill__opt--active[aria-selected="true"] {
  box-shadow:
    inset 0 0 0 2px var(--focus-ring),
    inset 4px 0 0 var(--focus-ring);
}
.pill__opt:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

/* Forced colours drops backgrounds and shadows: the chosen row is a Highlight
   fill, the keyboard's row an inset outline (in the fill's own text colour when
   it is also the chosen row). The chosen row opts out of the browser's
   adjustment, which would lay a Canvas plate behind its label, so it also drops
   the theme-coloured bar and ring itself. */
@media (forced-colors: active) {
  .pill__opt[aria-selected="true"] {
    forced-color-adjust: none;
    background: Highlight;
    color: HighlightText;
    box-shadow: none;
  }
  .pill__opt--active {
    outline: 2px solid CanvasText;
    outline-offset: -2px;
  }
  .pill__opt--active[aria-selected="true"] {
    outline-color: HighlightText;
    box-shadow: none;
  }
}
</style>
