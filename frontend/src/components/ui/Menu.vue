<template>
  <ul class="menu" role="menu" :aria-label="label || undefined" @keydown="onKeydown">
    <li v-for="item in orderedItems" :key="item.key" role="none">
      <button
        :ref="el => setItemRef(el, item.key)"
        type="button"
        role="menuitem"
        class="menu__item"
        :class="{
          'menu__item--danger': item.danger,
          'menu__item--active': markActive && item.key === inHand,
        }"
        :data-test="item.testId || undefined"
        :disabled="item.disabled"
        tabindex="-1"
        @click="choose(item)"
        @focus="hold(item)"
        @pointerenter="!item.disabled && point(item.key)"
        @pointerleave="!item.disabled && take(focusedKey())"
      >
        <span class="menu__label" :class="{ 'menu__label--icon': item.icon }">
          <svg v-if="item.icon" class="menu__icon" viewBox="0 0 24 24" aria-hidden="true">
            <path :d="item.icon" fill="currentColor" />
          </svg>
          {{ item.label }}
        </span>
        <span v-if="item.meta" class="menu__meta">{{ item.meta }}</span>
      </button>
    </li>
  </ul>
</template>

<script setup>
import { computed, nextTick, onMounted, ref } from "vue";

// An action list inside a Popover (docs/design/frontend-doctrine.md §3). Items
// are at least --touch-target tall, and a destructive item always sorts last
// so "Remove" is never the first thing a thumb lands on. Arrow keys, Home and
// End move focus; Escape and Tab close the owning popover.
const props = defineProps({
  // [{ key, label, meta?, icon? (an mdi path), danger?, disabled?, testId? }]
  items: { type: Array, default: () => [] },
  label: { type: String, default: "" },
  // A picker puts a search field above the list; it owns focus first, so the
  // menu must not steal it on mount (the field can call focusFirst()).
  autofocus: { type: Boolean, default: true },
  // Tint the row in hand, for a menu whose `active` changes something elsewhere.
  markActive: { type: Boolean, default: false },
});

// `active` names the item in hand: the one last pointed at or focused. When the
// pointer leaves, the focused one, else null.
const emit = defineEmits(["select", "close", "active"]);

const activeKey = ref(null);
const inHand = ref(null);
const itemEls = new Map();

// Stable partition: danger items last, everything else in authored order.
const orderedItems = computed(() => [
  ...props.items.filter(item => !item.danger),
  ...props.items.filter(item => item.danger),
]);

const enabledItems = () => orderedItems.value.filter(item => !item.disabled);

const setItemRef = (el, key) => {
  if (el) itemEls.set(key, el);
  else itemEls.delete(key);
};

// The row's mark and the `active` event are one state.
function take(key) {
  inHand.value = key;
  emit("active", key);
}

// In a marking menu focus follows the pointer, so that one row carries focus,
// mark and `active`, and Enter takes the row that looks taken.
function point(key) {
  take(key);
  if (props.markActive) focusItem(key);
}

const focusedKey = () => [...itemEls].find(([, el]) => el === document.activeElement)?.[0] ?? null;

function hold(item) {
  activeKey.value = item.key;
  take(item.key);
}

function focusItem(key) {
  const el = itemEls.get(key);
  if (!el) return;
  activeKey.value = key;
  // The popover panel may not be placed yet; a plain focus() would scroll the
  // page to wherever the unplaced panel sits.
  el.focus({ preventScroll: true });
}

function move(delta) {
  const items = enabledItems();
  if (!items.length) return;
  const current = items.findIndex(item => item.key === activeKey.value);
  const next = current === -1 ? (delta > 0 ? 0 : items.length - 1) : current + delta;
  const wrapped = (next + items.length) % items.length;
  focusItem(items[wrapped].key);
}

function onKeydown(event) {
  const items = enabledItems();
  if (!items.length) return;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    move(1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    move(-1);
  } else if (event.key === "Home") {
    event.preventDefault();
    focusItem(items[0].key);
  } else if (event.key === "End") {
    event.preventDefault();
    focusItem(items[items.length - 1].key);
  } else if (event.key === "Escape") {
    event.preventDefault();
    emit("close", "escape");
  } else if (event.key === "Tab") {
    emit("close", "tab");
  }
}

function choose(item) {
  if (item.disabled) return;
  emit("select", item.key);
}

// Exposed so a search field above the list can hand focus down on ArrowDown.
function focusFirst() {
  const first = enabledItems()[0];
  if (first) focusItem(first.key);
}

onMounted(() => {
  if (!props.autofocus) return;
  nextTick(() => focusFirst());
});

defineExpose({ focusFirst });
</script>

<style scoped>
.menu {
  min-width: 9rem;
  margin: 0;
  padding: var(--gap-1);
  list-style: none;
}

.menu__item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: var(--gap-tight);
  width: 100%;
  min-height: var(--touch-target);
  padding: var(--gap-1) var(--gap-3);
  font-family: var(--font-ui);
  font-size: var(--text-body);
  font-weight: var(--weight-body);
  color: var(--ink);
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: var(--radius-control);
  cursor: pointer;
}

.menu__label {
  display: block;
}

.menu__label--icon {
  display: flex;
  align-items: flex-start;
  gap: var(--gap-2);
  /* A host and path with no spaces breaks instead of widening the panel. */
  overflow-wrap: anywhere;
}

.menu__icon {
  flex: none;
  width: 1.1em;
  height: 1.1em;
  /* Sits on the first line's middle. */
  margin-top: 0.15em;
  color: var(--ink-2);
}

.menu__meta {
  display: block;
  font-size: var(--text-caption);
  font-weight: var(--weight-body);
  line-height: 1.3;
  color: var(--ink-3);
}

.menu__item:hover:not(:disabled),
.menu__item:focus-visible {
  background: color-mix(in srgb, var(--ink) 6%, transparent);
}

/* A tap or click draws no focus ring, so the row in hand has its own mark:
   SelectPill's for the keyboard's row. As specific as the hover rule and after
   it, so it holds under the pointer too. */
.menu__item.menu__item--active:not(:disabled) {
  background: var(--row-tint);
  box-shadow: inset 0 0 0 2px var(--focus-ring);
}

.menu__item:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

.menu__item:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.menu__item--danger {
  color: var(--err-text);
}

.menu__item--danger:hover:not(:disabled),
.menu__item--danger:focus-visible {
  background: color-mix(in srgb, var(--err) 10%, transparent);
}

/* Forced colours drops the tint and the ring. */
@media (forced-colors: active) {
  .menu__item--active:not(:focus-visible) {
    outline: 2px dashed CanvasText;
    outline-offset: -2px;
  }
}
</style>
