<template>
  <Popover
    ref="popover"
    v-model="open"
    label="Choose theme"
    role="dialog"
    clear-of=".settings-topbar"
    initial-focus="[role=radio][tabindex='0']"
    @open="loadDark"
  >
    <template #trigger="{ attrs }">
      <Button
        ref="triggerButton"
        v-bind="attrs"
        class="theme-picker__trigger"
        variant="secondary"
        data-test="theme-picker-trigger"
      >
        <template #icon>
          <span class="theme-picker__swatch" aria-hidden="true" />
        </template>
        <span class="theme-picker__label">{{ selectedThemeName }}</span>
        <span class="theme-picker__chevron" aria-hidden="true">▾</span>
      </Button>
    </template>

    <div class="theme-picker__panel">
      <ThemeSelector
        :themes="themesWithCalvin"
        :selected-theme-id="selectedThemeId || CALVIN_ID"
        :loading="loading"
        :dark="dark"
        :show-both-modes="true"
        :show-help="false"
        @select="onSelect"
      >
        <template #actions="{ theme }">
          <ThemeCardActions
            v-if="!theme.is_builtin"
            :theme="theme"
            @change="act(() => studio.change(theme))"
            @copy="act(() => studio.copy(theme))"
          />
        </template>
      </ThemeSelector>
      <ThemeActions
        @make="act(() => studio.make(selectedThemeId))"
        @add-file="file => act(() => studio.addFile(file))"
      />
    </div>
  </Popover>
  <ThemeStudio
    ref="studio"
    :themes="themes"
    :screen="screen"
    :selected-theme-id="selectedThemeId"
    @changed="loadThemes"
    @select="id => emit('select', id)"
    @focus-picker="focusTrigger"
  />
</template>

<script setup>
import { ref, computed, inject, nextTick, onMounted, unref, watch } from "vue";
import ThemeSelector from "@/components/settings/specialized/ThemeSelector.vue";
import Button from "@/components/ui/Button.vue";
import Popover from "@/components/ui/Popover.vue";
import ThemeActions from "@/components/settings/theme/ThemeActions.vue";
import ThemeCardActions from "@/components/settings/theme/ThemeCardActions.vue";
import ThemeStudio from "@/components/settings/theme/ThemeStudio.vue";
import * as pluginsApi from "@/services/pluginsApi";

// The theme picker is an anchored floating surface, so it uses the shared
// Popover: Escape, outside tap, focus return and the popover layer above a
// dialog are Popover's (docs/design/frontend-doctrine.md §3). This component
// only loads the theme list and renders ThemeSelector.
const props = defineProps({
  selectedThemeId: { type: String, default: null },
});

const emit = defineEmits(["select"]);

// Which screen the open Look is for, and whether this device shows it.
const themeScreen = inject("themeScreen", { here: true, name: "" });
const screen = computed(() => unref(themeScreen));

const open = ref(false);
const popover = ref(null);
const triggerButton = ref(null);
const studio = ref(null);
const themes = ref([]);
const loading = ref(false);
// The mini previews show the palette in the mode the screen is in right now.
const dark = ref(false);

// No selected theme means Calvin's own palette (light/dark per the Mode below).
// D1: a theme is a palette family, so the picker lists Calvin (the default)
// plus installed plugin themes; Light/Dark are modes, not themes.
const CALVIN_ID = "calvin";
const CALVIN_OPTION = {
  id: CALVIN_ID,
  name: "Calvin",
  is_builtin: true,
  selectable: true,
};
// Themes made here come first, as "yours".
const themesWithCalvin = computed(() => [
  ...themes.value.filter(t => t.made_here),
  CALVIN_OPTION,
  ...themes.value.filter(t => !t.made_here),
]);
const selectedThemeName = computed(() => {
  if (!props.selectedThemeId) return CALVIN_OPTION.name;
  if (loading.value && themes.value.length === 0) return "Loading themes…";
  return themes.value.find(t => t.id === props.selectedThemeId)?.name ?? CALVIN_OPTION.name;
});

const loadThemes = async () => {
  loading.value = true;
  try {
    const response = await pluginsApi.getPlugins({ plugin_type: "theme" });
    const allItems = response.plugins || [];
    const themePlugins = allItems.filter(p => p.type === "theme");

    const enriched = [];
    for (const tp of themePlugins) {
      try {
        const detail = await pluginsApi.getPlugin(tp.id);
        enriched.push({ ...tp, ...detail });
      } catch {
        enriched.push(tp);
      }
    }
    themes.value = enriched;
  } catch {
    themes.value = [];
  } finally {
    loading.value = false;
  }
};

// Opened during "Loading themes…", the picker has no theme to focus yet.
watch(loading, async now => {
  if (now) return;
  await nextTick();
  popover.value?.contentChanged();
});

const loadDark = () => {
  dark.value =
    typeof document !== "undefined" && document.documentElement.classList.contains("dark");
};

const focusTrigger = () => triggerButton.value?.$el.focus({ preventScroll: true });

// The editor is a dialog of its own: the picker closes under it. The tick lets
// focus reach the trigger first, which is where the dialog gives it back.
const act = async run => {
  open.value = false;
  await nextTick();
  run();
};

const onSelect = id => {
  open.value = false;
  // Calvin is "no theme overrides": the CSS defaults take over.
  const next = id === CALVIN_ID ? null : id;
  if (!screen.value.here || next === (props.selectedThemeId || null)) emit("select", next);
  else studio.value.tryTheme(next);
};

onMounted(() => {
  loadThemes();
});
</script>

<style scoped>
.theme-picker__panel {
  min-width: 17.5rem;
  /* The popover caps itself at the screen; 100% is what is left inside its border. */
  max-width: 100%;
  padding: var(--gap-3);
}
/* The wall's popover is short: one theme must still show whole. */
.theme-picker__panel :deep(.theme-selection-item) {
  padding: var(--gap-3);
}
/* On a short screen (the 800x480 wall, a phone on its side) a theme is one
   compact row: a small preview, the name, and (for an installed or custom
   theme) its own actions at the row's end. A row measures 55px (preview 5.5rem
   x 2.2rem, padding and border; the actions are 44px targets inside it), and a
   row with a warning or error is taller, so at 800x480 usually two to three
   whole themes show, one where rows with a warning meet, and the rest scroll.
   One column, whatever the names: a name wraps to two lines and only then
   shortens with an ellipsis (its full text stays in the radio's accessible
   name), while a warning or error wraps inside its own tile. */
@media (max-height: 520px) {
  .theme-picker__panel {
    /* Room for a name on two lines beside the actions, in the widest engine
       (WebKit) at 115% text; the popover still caps it at the screen. */
    width: 38rem;
    container: theme-picker / inline-size;
  }
  .theme-picker__panel :deep(.theme-selection-grid) {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--gap-2);
  }
  .theme-picker__panel :deep(.theme-selection-cell) {
    flex-direction: row;
    align-items: stretch;
    gap: var(--gap-2);
  }
  .theme-picker__panel :deep(.theme-selection-item) {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    flex-direction: row;
    align-items: center;
    gap: var(--gap-3);
    min-height: 44px;
    padding: var(--gap-2) var(--gap-3);
  }
  .theme-picker__panel :deep(.theme-selection-item:hover) {
    transform: none;
  }
  .theme-picker__panel :deep(.theme-selection-preview) {
    position: relative;
    flex: none;
    width: 5.5rem;
    aspect-ratio: 5 / 2;
    margin-bottom: 0;
  }
  .theme-picker__panel :deep(.theme-preview-caption),
  .theme-picker__panel :deep(.theme-selection-mode) {
    display: none;
  }
  /* The preview is too small for words: the button is a plain accent block and
     the tag a status dot, so two themes that differ only there still differ. */
  .theme-picker__panel :deep(.theme-selection-preview--pair) {
    gap: 1px;
    padding: 1px;
  }
  .theme-picker__panel :deep(.theme-preview-mini) {
    padding: 2px;
  }
  .theme-picker__panel :deep(.mini-panel) {
    gap: 2px;
    padding: 2px;
  }
  .theme-picker__panel :deep(.mini-heading),
  .theme-picker__panel :deep(.mini-line) {
    flex: none;
    height: 2px;
  }
  .theme-picker__panel :deep(.mini-actions) {
    gap: 3px;
  }
  .theme-picker__panel :deep(.mini-primary) {
    min-width: 0;
    width: 12px;
    height: 7px;
    border-radius: 2px;
    font-size: 0;
  }
  .theme-picker__panel :deep(.mini-tag) {
    width: 5px;
    height: 5px;
    padding: 0;
    border: 0;
    background: var(--mini-ok);
    font-size: 0;
  }
  /* The selected mark sits on the preview's corner: the name has the row's width. */
  .theme-picker__panel :deep(.theme-selected-badge) {
    top: auto;
    right: 0;
    bottom: 0;
    width: var(--gap-4);
    height: var(--gap-4);
    font-size: var(--text-caption);
  }
  .theme-picker__panel :deep(.theme-selection-info) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    flex: 1 1 0;
    min-width: 0;
    padding-right: 0;
    text-align: left;
  }
  .theme-picker__panel :deep(.theme-selection-info strong) {
    min-width: 0;
    margin-bottom: 0;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    line-height: 1.2;
  }
  .theme-picker__panel :deep(.theme-badge-small) {
    margin-left: var(--gap-2);
  }
  .theme-picker__panel :deep(.theme-selection-error),
  .theme-picker__panel :deep(.theme-selection-warning) {
    grid-column: 1 / -1;
    min-width: 0;
    overflow-wrap: anywhere;
    /* Tight under a two-line name, so the row beside it still shows whole. */
    margin-top: 0;
    line-height: 1.2;
  }
  /* With room, the actions stay on the row, one line. */
  .theme-picker__panel :deep(.theme-card-actions) {
    flex: none;
    flex-wrap: nowrap;
    justify-content: flex-end;
    gap: var(--gap-2);
  }
  .theme-picker__panel :deep(.theme-card-actions > *) {
    flex: none;
    white-space: nowrap;
  }
  /* About 615px of screen and below, the actions would leave the name too
     narrow: they go under the theme, and the preview narrows. */
  @container theme-picker (width < 35rem) {
    /* Actions sit nearer their own theme than the next one. */
    .theme-picker__panel :deep(.theme-selection-grid) {
      gap: var(--gap-4);
    }
    .theme-picker__panel :deep(.theme-selection-cell) {
      flex-direction: column;
      gap: var(--gap-1);
    }
    .theme-picker__panel :deep(.theme-selection-item) {
      flex: none;
    }
    .theme-picker__panel :deep(.theme-selection-preview) {
      width: 3.5rem;
    }
    /* Only the page, the card and the two colours fit. */
    .theme-picker__panel :deep(.mini-heading),
    .theme-picker__panel :deep(.mini-line) {
      display: none;
    }
    .theme-picker__panel :deep(.theme-card-actions) {
      flex-wrap: wrap;
      justify-content: flex-start;
      column-gap: var(--gap-3);
    }
  }
  /* About 375px of screen and below, a name beside its preview needs a third
     line: the preview goes above it. */
  @container theme-picker (width < 20rem) {
    .theme-picker__panel :deep(.theme-selection-item) {
      flex-direction: column;
      align-items: flex-start;
      gap: var(--gap-2);
    }
    .theme-picker__panel :deep(.theme-selection-info) {
      flex: none;
      width: 100%;
    }
  }
}
.theme-picker__panel :deep(.theme-selection-grid) {
  margin-top: 0;
}
.theme-picker__swatch {
  width: 1rem;
  height: 1rem;
  border-radius: var(--radius-control);
  background: var(--focus);
}
.theme-picker__trigger :deep(.btn__label) {
  display: flex;
  align-items: center;
  gap: var(--gap-1);
  min-width: 0;
}
/* A long name wraps to two lines on a narrow screen instead of leaving the button. */
.theme-picker__label {
  min-width: 0;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
  white-space: normal;
  line-height: 1.2;
  text-align: left;
}
.theme-picker__chevron {
  color: var(--ink-3);
  font-size: var(--text-caption);
}
</style>
