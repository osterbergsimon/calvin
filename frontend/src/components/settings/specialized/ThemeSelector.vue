<template>
  <div class="theme-selector">
    <div v-if="loading" class="loading-state">
      <p>Loading themes…</p>
    </div>
    <div v-else class="theme-selection-grid" role="radiogroup" aria-label="Theme" @keydown="onKey">
      <div v-for="(theme, index) in themes" :key="theme.id" class="theme-selection-cell">
        <div
          :ref="el => setCardRef(el, index)"
          class="theme-selection-item"
          :class="{
            active: selectedThemeId === theme.id,
            builtin: theme.is_builtin,
            disabled: theme.selectable === false,
          }"
          role="radio"
          :aria-checked="selectedThemeId === theme.id ? 'true' : 'false'"
          :aria-disabled="theme.selectable === false ? 'true' : undefined"
          :tabindex="cardTabIndex(index)"
          :data-theme-id="theme.id"
          @click="handleThemeSelect(theme)"
          @keydown.enter.prevent="handleThemeSelect(theme)"
          @keydown.space.prevent="handleThemeSelect(theme)"
        >
          <div
            class="theme-selection-preview"
            :class="{ 'theme-selection-preview--pair': showBothModes }"
          >
            <div
              v-for="mode in previewModes"
              :key="mode.label || 'single'"
              class="theme-preview-mode"
            >
              <img
                v-if="theme.preview_image && !showBothModes"
                class="theme-preview-image"
                :src="`/api/plugins/${theme.id}/preview`"
                alt=""
              />
              <div v-else class="theme-preview-mini" :style="pageStyle(theme, mode.dark)">
                <div class="mini-panel" :style="panelStyle(theme, mode.dark)">
                  <span
                    class="mini-heading"
                    :style="{ background: paletteFor(theme, mode.dark).ink }"
                  />
                  <span
                    class="mini-line"
                    :style="{ background: paletteFor(theme, mode.dark)['ink-3'] }"
                  />
                  <span class="mini-actions">
                    <span class="mini-primary" :style="buttonStyle(theme, mode.dark)">Aa</span>
                    <span class="mini-tag" :style="tagStyle(theme, mode.dark)">Tag</span>
                  </span>
                </div>
              </div>
              <span v-if="mode.label" class="theme-preview-caption">{{ mode.label }}</span>
            </div>
            <span v-if="selectedThemeId === theme.id" class="theme-selected-badge">
              <svg class="theme-selected-badge__glyph" viewBox="0 0 24 24" aria-hidden="true">
                <path :d="mdiCheck" fill="currentColor" />
              </svg>
            </span>
          </div>
          <div class="theme-selection-info">
            <strong>{{ theme.name }}</strong>
            <span class="theme-selection-mode">Light and dark</span>
            <Tag v-if="theme.is_builtin" class="theme-badge-small">Built-in</Tag>
            <span v-if="theme.selectable === false" class="theme-selection-error">
              Needs an update to work with this Calvin.
            </span>
            <span v-else-if="hasHueWarning(theme)" class="theme-selection-warning">
              Status colours may be hard to tell apart in this theme.
            </span>
          </div>
        </div>
        <slot name="actions" :theme="theme" />
      </div>
    </div>
    <span v-if="showHelp" class="help-text" style="display: block; margin-top: 0.5rem"
      >Select a theme to customize the appearance</span
    >
  </div>
</template>

<script setup>
import { computed, nextTick, ref } from "vue";
import { mdiCheck } from "@mdi/js";
import Tag from "@/components/ui/Tag.vue";
import { themePalette } from "@/utils/themePalettes";

const props = defineProps({
  themes: {
    type: Array,
    required: true,
    default: () => [],
  },
  selectedThemeId: {
    type: String,
    default: null,
  },
  loading: {
    type: Boolean,
    default: false,
  },
  showHelp: {
    type: Boolean,
    default: true,
  },
  // Which mode the preview shows: the picker follows the current light/dark.
  dark: {
    type: Boolean,
    default: false,
  },
  // Show each theme as a light thumbnail and a dark one side by side, so a
  // remote screen's preview is readable whichever mode the viewer is in.
  showBothModes: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(["select"]);

const previewModes = computed(() =>
  props.showBothModes
    ? [
        { label: "Light", dark: false },
        { label: "Dark", dark: true },
      ]
    : [{ label: null, dark: props.dark }]
);

const handleThemeSelect = theme => {
  // A theme that fails the load check stays visible but cannot be selected.
  if (theme.selectable === false) return;
  emit("select", theme.id);
};

// The grid is one radiogroup: the checked card holds the tab stop, and the
// arrows move the selection the way SegmentedControl does. A theme that needs
// an update is skipped, because it cannot take the selection.
const cardRefs = ref([]);
const setCardRef = (el, index) => {
  if (el) cardRefs.value[index] = el;
};

const selectedIndex = computed(() =>
  props.themes.findIndex(theme => theme.id === props.selectedThemeId)
);

const tabbableIndex = computed(() => {
  if (selectedIndex.value >= 0 && props.themes[selectedIndex.value].selectable !== false) {
    return selectedIndex.value;
  }
  return props.themes.findIndex(theme => theme.selectable !== false);
});

const cardTabIndex = index => (index === tabbableIndex.value ? 0 : -1);

const nextSelectable = (from, delta) => {
  const count = props.themes.length;
  let index = from;
  for (let step = 0; step < count; step += 1) {
    index = (index + delta + count) % count;
    if (props.themes[index].selectable !== false) return index;
  }
  return -1;
};

const onKey = event => {
  // The buttons under a card keep their own arrow keys.
  if (event.target.closest("a, button")) return;
  const horizontal = event.key === "ArrowRight" || event.key === "ArrowLeft";
  const vertical = event.key === "ArrowDown" || event.key === "ArrowUp";
  if (!horizontal && !vertical) return;
  const from = tabbableIndex.value;
  if (from < 0) return;
  const delta = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
  const next = nextSelectable(from, delta);
  if (next < 0) return;
  event.preventDefault();
  emit("select", props.themes[next].id);
  nextTick(() => cardRefs.value[next]?.focus());
};

const paletteFor = (theme, dark) => themePalette(theme, dark);

const pageStyle = (theme, dark) => {
  const palette = paletteFor(theme, dark);
  return { background: palette["bg-0"], borderColor: palette.line };
};

const panelStyle = (theme, dark) => {
  const palette = paletteFor(theme, dark);
  return { background: palette["bg-1"], borderColor: palette.line };
};

const buttonStyle = (theme, dark) => {
  const palette = paletteFor(theme, dark);
  return { background: palette.focus, color: palette["focus-ink"] };
};

const tagStyle = (theme, dark) => {
  const palette = paletteFor(theme, dark);
  return {
    "--mini-ok": palette.ok,
    "--mini-ok-text": palette["ok-text"],
    "--mini-card": palette["bg-1"],
  };
};

const hasHueWarning = theme =>
  (theme.validation_warnings || []).some(warning => warning.startsWith("Status colours"));
</script>

<style scoped>
.theme-selector {
  width: 100%;
}

.loading-state {
  padding: var(--space-3xl);
  text-align: center;
  color: var(--ink-2);
}

.theme-selection-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
  gap: var(--space-xl);
  margin-top: var(--space-sm);
}

.theme-selection-cell {
  display: flex;
  flex-direction: column;
  gap: var(--gap-1);
  min-width: 0;
}

.theme-selection-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: var(--space-xl);
  min-height: var(--touch-target);
  background: var(--bg-2);
  border: 2px solid var(--line);
  border-radius: var(--radius-control);
  cursor: pointer;
  transition: all var(--dur) ease;
}

/* The accent border is the theme in use. A touch screen keeps :hover after a tap,
   so only a real pointer gets the hover look. */
@media (hover: hover) {
  .theme-selection-item:hover {
    border-color: var(--ink-3);
    box-shadow: 0 2px 8px var(--shadow);
    transform: translateY(-2px);
  }
}

.theme-selection-item:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.theme-selection-item.active {
  border-color: var(--focus);
  background: var(--bg-2);
  box-shadow: 0 4px 12px var(--shadow-hover);
}

@media (forced-colors: active) {
  .theme-selection-item.active {
    border-color: Highlight;
  }
}

/* The message says why, so it keeps its full strength. */
.theme-selection-item.disabled {
  cursor: not-allowed;
}

.theme-selection-item.disabled .theme-selection-preview {
  opacity: 0.6;
}

.theme-selection-item.disabled strong {
  color: var(--ink-2);
}

.theme-selection-item.disabled:hover {
  border-color: var(--line);
  box-shadow: none;
  transform: none;
}

.theme-selection-preview {
  position: relative;
  display: grid;
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: var(--radius-inset);
  overflow: hidden;
  margin-bottom: var(--space-sm);
  background: var(--bg-1);
  border: 1px solid var(--line);
}

.theme-selection-preview--pair {
  grid-template-columns: 1fr 1fr;
  gap: var(--gap-1);
  padding: var(--gap-1);
  box-sizing: border-box;
}

.theme-preview-mode {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.theme-preview-caption {
  font-size: var(--fs-2xs);
  line-height: 1.1;
  text-align: center;
  color: var(--ink-3);
}

.theme-preview-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
  flex: 1;
  min-height: 0;
}

.theme-preview-mini {
  width: 100%;
  height: 100%;
  flex: 1;
  min-height: 0;
  padding: 8%;
  border: 1px solid transparent;
  box-sizing: border-box;
}

.mini-panel {
  display: flex;
  flex-direction: column;
  gap: 6%;
  height: 100%;
  padding: 8%;
  border: 1px solid transparent;
  border-radius: var(--radius-inset);
  box-sizing: border-box;
}

.mini-heading {
  display: block;
  width: 45%;
  height: 8%;
  border-radius: var(--radius-pill);
}

.mini-line {
  display: block;
  width: 70%;
  height: 5%;
  border-radius: var(--radius-pill);
  opacity: 0.7;
}

.mini-actions {
  display: flex;
  align-items: center;
  gap: 6%;
  margin-top: auto;
}

.mini-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 30%;
  height: 1rem;
  border-radius: var(--radius-inset);
  font-size: var(--fs-3xs);
  font-weight: var(--weight-title);
}

.mini-tag {
  display: inline-flex;
  align-items: center;
  padding: 0 0.3rem;
  height: 0.85rem;
  /* A tinted status tag, the same recipe Tag.vue uses. */
  color: var(--mini-ok-text);
  background: color-mix(in srgb, var(--mini-ok) 15%, var(--mini-card));
  border: 1px solid color-mix(in srgb, var(--mini-ok) 35%, transparent);
  border-radius: var(--radius-pill);
  font-size: var(--fs-3xs);
  font-weight: var(--weight-strong);
}

.theme-selected-badge {
  position: absolute;
  top: 0.25rem;
  right: 0.25rem;
  width: var(--space-3xl);
  height: var(--space-3xl);
  background: var(--focus);
  color: var(--focus-ink);
  border-radius: var(--radius-pill);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--fs-control);
  font-weight: var(--weight-title);
  box-shadow: 0 2px 4px var(--shadow);
}

.theme-selected-badge__glyph {
  width: 1em;
  height: 1em;
}

.theme-selection-info {
  text-align: center;
  width: 100%;
}

.theme-selection-info strong {
  display: block;
  font-size: var(--fs-control);
  color: var(--ink);
  margin-bottom: var(--space-3xs);
}

.theme-selection-mode {
  display: block;
  font-size: var(--fs-2xs);
  color: var(--ink-3);
}

.theme-badge-small {
  margin-left: var(--space-3xs);
}

.theme-selection-error,
.theme-selection-warning {
  display: block;
  margin-top: var(--space-2xs);
  font-size: var(--fs-2xs);
  line-height: 1.3;
}

.theme-selection-error {
  color: var(--err-text);
}

.theme-selection-warning {
  color: var(--warn-text);
}

.help-text {
  font-size: var(--fs-control);
  color: var(--ink-2);
  line-height: 1.4;
}
</style>
