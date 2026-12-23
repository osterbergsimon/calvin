<template>
  <button
    type="button"
    class="icon-btn"
    :class="[
      `icon-btn--${variant}`,
      `icon-btn--${size}`,
      `icon-btn--${shape}`,
      { 'icon-btn--active': active },
    ]"
    :disabled="disabled"
    :aria-label="active && activeSuffix ? `${label} ${activeSuffix}` : label"
  >
    <svg v-if="icon" class="icon-btn__glyph" viewBox="0 0 24 24" aria-hidden="true">
      <path :d="icon" fill="currentColor" />
    </svg>
    <slot v-else />
  </button>
</template>

<script setup>
defineProps({
  label: { type: String, required: true },
  variant: {
    type: String,
    default: "default",
    validator: v => ["default", "primary", "ghost", "danger"].includes(v),
  },
  size: {
    type: String,
    default: "sm",
    // "custom" is an escape-hatch: the consumer drives the box/font via the
    // --icon-size / --icon-font CSS vars (e.g. the touchControlSize cluster).
    validator: v => ["sm", "md", "lg", "custom"].includes(v),
  },
  shape: {
    type: String,
    default: "square",
    validator: v => ["square", "circle"].includes(v),
  },
  active: { type: Boolean, default: false },
  // Added to the accessible name while active; empty adds nothing, for a button
  // whose label already says its state.
  activeSuffix: { type: String, default: "(changed)" },
  disabled: { type: Boolean, default: false },
  // An @mdi/js path drawn at the button's font size (1em), so the glyph follows
  // every size variant, including the region-chrome scale. Omit it and use the
  // default slot for a custom multi-path glyph.
  icon: { type: String, default: null },
});
</script>

<style scoped>
.icon-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-ui);
  border: 1px solid transparent;
  cursor: pointer;
  transition:
    background var(--dur),
    border-color var(--dur),
    color var(--dur);
}
/* The `sm` box is 28px, below the --touch-target. A transparent ::before
   widens the tappable area to 44x44 without changing the visible button; it
   is centred, so two sm buttons --gap-inline (8px) apart only just meet. */
.icon-btn::before {
  content: "";
  position: absolute;
  top: 50%;
  left: 50%;
  width: max(100%, var(--touch-target));
  height: max(100%, var(--touch-target));
  transform: translate(-50%, -50%);
}
.icon-btn__glyph {
  width: 1em;
  height: 1em;
  fill: currentColor;
}

.icon-btn:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.icon-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  pointer-events: none;
}

/* sizes */
.icon-btn--sm {
  min-width: 1.75rem;
  height: 1.75rem;
  font-size: var(--fs-lg);
}
.icon-btn--md {
  min-width: var(--touch-target);
  height: var(--touch-target);
  font-size: var(--fs-xl);
}
.icon-btn--lg {
  min-width: var(--control-height);
  height: var(--control-height);
  font-size: var(--fs-2xl);
}
/* Escape-hatch size: consumer supplies --icon-size / --icon-font (set on the
   button or any ancestor, inherited through the cascade). Used by the
   touchControlSize-driven region cluster, whose 36/42/50px don't map to sm/md/lg.
   The fallbacks match the `sm` box/glyph so a size="custom" button still renders
   correctly where the vars aren't set — e.g. the fullscreen mode subtree, which
   is outside the .dashboard-view root that carries the region-chrome scale. */
.icon-btn--custom {
  min-width: var(--icon-size, 1.75rem);
  height: var(--icon-size, 1.75rem);
  font-size: var(--icon-font, var(--fs-lg));
}

/* shapes */
.icon-btn--square {
  border-radius: var(--radius-control);
}
.icon-btn--circle {
  border-radius: 50%;
}

/* variants */
.icon-btn--default {
  background: var(--bg-2);
  border-color: var(--line);
  color: var(--ink);
}
.icon-btn--default:hover {
  border-color: var(--focus-edge);
}
.icon-btn--primary {
  background: var(--focus);
  border-color: var(--focus);
  color: var(--focus-ink);
}
.icon-btn--primary:hover {
  filter: brightness(1.08);
}
.icon-btn--ghost {
  background: transparent;
  border-color: transparent;
  color: var(--ink-2);
}
.icon-btn--ghost:hover {
  background: var(--bg-2);
  color: var(--ink);
}
.icon-btn--danger {
  background: var(--bg-2);
  border-color: var(--line);
  color: var(--err-text);
}
.icon-btn--danger:hover {
  border-color: var(--err);
}

/* lit/toggled modifier — intended for default & ghost toggles */
.icon-btn--active {
  color: var(--focus-text);
  border-color: var(--focus-edge);
}

@media (prefers-reduced-motion: reduce) {
  .icon-btn {
    transition: none;
  }
}
</style>
