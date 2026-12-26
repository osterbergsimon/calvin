<template>
  <Dialog
    :model-value="open"
    size="full"
    :bleed="sizeClass !== 'wide'"
    label="Pages and regions"
    close-label="Close editor"
    scrim-blur
    @close="$emit('close')"
  >
    <template #title>Pages &amp; regions</template>
    <template v-if="sizeClass === 'wide'" #subtitle>
      Pages are shared by your screens · changes apply live everywhere they show
    </template>

    <div
      ref="modalEl"
      class="sre-root"
      :class="[`size-${sizeClass}`, { 'is-coarse': coarsePointer }]"
    >
      <!-- Context strip: page tabs + preview-on -->
      <div class="sre-context">
        <Tabs
          class="sre-tabs"
          :model-value="activeScreenId"
          :items="pageTabItems"
          aria-label="Pages"
          :hide-meta="isPhone"
          @update:model-value="selectScreen"
        >
          <template #action>
            <Button
              class="sre-tab-add"
              variant="ghost"
              size="sm"
              label="Add page"
              title="Add page"
              :icon="mdiPlus"
              @click="addScreen"
            >
              Page
            </Button>
          </template>
        </Tabs>
        <div class="sre-preview-as">
          <span class="sre-preview-label">Preview on</span>
          <SelectPill
            :model-value="previewScreenId"
            :options="screenOptions"
            aria-label="Preview on screen"
            @update:model-value="setPreviewScreen"
          />
          <SegmentedControl
            v-if="previewScreenId === ANY_BROWSER"
            class="sre-orient-toggle"
            :model-value="anyBrowserOrientation"
            :options="[
              { value: 'landscape', label: 'Landscape' },
              { value: 'portrait', label: 'Portrait' },
            ]"
            aria-label="Preview orientation"
            @update:model-value="setAnyBrowserOrientation"
          />
          <Tag
            v-if="previewScreenId !== ANY_BROWSER"
            class="sre-orient-badge"
            data-test="orientation-badge"
          >
            {{ orientationBadge }}
          </Tag>
        </div>
      </div>

      <!-- Body: stage + rail -->
      <div v-if="placeSource" class="sre-place" data-test="place-banner">
        <InlineNote class="sre-place__text">
          Choose a region for <strong>{{ placeSource.name }}</strong>
        </InlineNote>
        <Button
          class="sre-place__cancel"
          variant="secondary"
          size="sm"
          data-test="place-cancel"
          @click="$emit('place-cancel')"
        >
          Cancel
        </Button>
      </div>

      <div class="sre-body" :class="{ 'is-sheet-open': isPhone && sheetOpen }">
        <!-- STAGE -->
        <div ref="stageEl" class="sre-stage" @click="onStageClick">
          <div class="sre-stage-tag"><span class="dot" /> {{ stageTag }}</div>

          <div v-if="mismatch" class="sre-mismatch" data-test="mismatch">
            <InlineNote class="sre-mismatch__text" tone="warn">
              <strong>{{ previewScreenName }}</strong> doesn’t show “{{ activeScreen.name }}”.
            </InlineNote>
            <Button
              class="sre-mismatch__btn"
              size="sm"
              :disabled="showItBusy"
              @click="showItOnScreen"
            >
              Show it on {{ previewScreenName }}
            </Button>
            <InlineNote v-if="showItError" class="sre-mismatch__error" tone="err" role="alert">
              {{ showItError }}
            </InlineNote>
          </div>

          <div class="sre-stage-focus">
            <div class="sre-device-wrap" :class="{ dimmed: mismatch }">
              <div
                class="sre-device"
                :class="[orientation, { 'is-narrow': deviceNarrow }]"
                :style="deviceSize"
              >
                <div
                  :ref="el => (screenEl = el)"
                  class="sre-screen"
                  :class="`dir-${layoutDir}`"
                  :style="clockAxisStyle"
                >
                  <!-- perimeter drop zones (only while dragging the clock bar) -->
                  <template v-if="clock.enabled && clockDrag && clockDraggable">
                    <div
                      v-if="clock.position !== 'top'"
                      class="sre-drop perim top"
                      @dragenter.prevent
                      @dragover.prevent
                      @drop.prevent="dropClock('top')"
                    >
                      <span>Top</span>
                    </div>
                    <div
                      v-if="clock.position !== 'bottom'"
                      class="sre-drop perim bottom"
                      @dragenter.prevent
                      @dragover.prevent
                      @drop.prevent="dropClock('bottom')"
                    >
                      <span>Bottom</span>
                    </div>
                    <div
                      v-if="clock.position !== 'left'"
                      class="sre-drop perim left"
                      @dragenter.prevent
                      @dragover.prevent
                      @drop.prevent="dropClock('left')"
                    >
                      <span>Left</span>
                    </div>
                    <div
                      v-if="clock.position !== 'right'"
                      class="sre-drop perim right"
                      @dragenter.prevent
                      @dragover.prevent
                      @drop.prevent="dropClock('right')"
                    >
                      <span>Right</span>
                    </div>
                  </template>

                  <!-- clock bar: top/left (leading perimeter) -->
                  <div
                    v-if="clock.enabled && clock.position === leadingPerimeter"
                    class="sre-clockbar drag"
                    :class="clock.mode === 'vertical' ? 'v' : 'h'"
                    :draggable="clockDraggable"
                    role="button"
                    tabindex="0"
                    :title="clockTitle"
                    :aria-label="clockAria"
                    @dragstart="beginClockDrag"
                    @dragend="endClockDrag"
                    @click.stop="selectClockBar"
                    @keydown.enter.prevent="selectClockBar"
                    @keydown.space.prevent="selectClockBar"
                  >
                    <span v-if="clockDraggable" class="sre-clock-grip" aria-hidden="true">⠿</span>
                    {{ previewClock }}
                  </div>

                  <div
                    :ref="el => (regionsEl = el)"
                    class="sre-regions"
                    :class="`dir-${layoutDir}`"
                  >
                    <template v-for="(region, i) in activeScreen.layout.regions" :key="region.id">
                      <!-- clock drop zone at the gap before region i -->
                      <div
                        v-if="
                          clock.enabled &&
                          clockDrag &&
                          clockDraggable &&
                          i > 0 &&
                          betweenIndex !== i - 1
                        "
                        class="sre-drop gap"
                        :class="layoutDir === 'row' ? 'v' : 'h'"
                        @dragenter.prevent
                        @dragover.prevent
                        @drop.prevent="dropClock(i - 1 === 0 ? 'between' : `between:${i - 1}`)"
                      >
                        <span class="sre-drop-plus">+</span>
                      </div>

                      <!-- clock bar between region i-1 and i -->
                      <div
                        v-if="clock.enabled && betweenIndex === i - 1"
                        class="sre-clockbar between drag"
                        :class="layoutDir === 'row' ? 'v' : 'h'"
                        :draggable="clockDraggable"
                        role="button"
                        tabindex="0"
                        :title="clockTitle"
                        :aria-label="clockAria"
                        @dragstart="beginClockDrag"
                        @dragend="endClockDrag"
                        @click.stop="selectClockBar"
                        @keydown.enter.prevent="selectClockBar"
                        @keydown.space.prevent="selectClockBar"
                      >
                        <span v-if="clockDraggable" class="sre-clock-grip" aria-hidden="true"
                          >⠿</span
                        >
                        {{ previewTime }}
                      </div>

                      <RegionNode
                        :region="region"
                        :path="[i]"
                        :parent-direction="layoutDir"
                        :selected-id="selectedRegionId"
                        :highlight-id="swapHighlightId"
                        :names="regionNames"
                        :layout-dir="layoutDir"
                        :coarse="coarsePointer"
                        :narrow="deviceNarrow"
                        @select="selectRegion"
                        @resize="onNodeResize"
                      />

                      <button
                        v-if="i < activeScreen.layout.regions.length - 1"
                        type="button"
                        class="sre-resizer"
                        :class="layoutDir === 'row' ? 'col' : 'row'"
                        :style="coarseResizerStyle"
                        aria-label="Resize regions"
                        @pointerdown="startResize(i, $event)"
                      >
                        <span class="grip" />
                        <span class="pill"
                          >{{ region.size }} / {{ activeScreen.layout.regions[i + 1].size }}</span
                        >
                      </button>
                    </template>
                  </div>

                  <!-- clock bar: bottom/right (trailing perimeter) -->
                  <div
                    v-if="clock.enabled && clock.position === trailingPerimeter"
                    class="sre-clockbar drag"
                    :class="clock.mode === 'vertical' ? 'v' : 'h'"
                    :draggable="clockDraggable"
                    role="button"
                    tabindex="0"
                    :title="clockTitle"
                    :aria-label="clockAria"
                    @dragstart="beginClockDrag"
                    @dragend="endClockDrag"
                    @click.stop="selectClockBar"
                    @keydown.enter.prevent="selectClockBar"
                    @keydown.space.prevent="selectClockBar"
                  >
                    <span v-if="clockDraggable" class="sre-clock-grip" aria-hidden="true">⠿</span>
                    {{ previewClock }}
                  </div>
                </div>
              </div>
            </div>

            <Tag
              v-if="sizeClass === 'compact'"
              class="sre-orient-caption"
              data-test="orientation-caption"
            >
              {{ orientationBadge }}
            </Tag>
            <p v-if="sizeClass === 'wide'" class="sre-stage-caption" data-test="stage-caption">
              Drag dividers to resize, the clock bar to reposition
            </p>
          </div>

          <Tag v-if="!mismatch && previewScreenId !== ANY_BROWSER" class="sre-preview-note">
            Previewing on {{ previewScreenName }} · edits change the shared “{{
              activeScreen.name
            }}” page
          </Tag>
        </div>

        <!-- RAIL (a bottom sheet on phones) -->
        <aside
          class="sre-rail"
          :class="{
            'is-sheet': isPhone,
            'is-open': isPhone && sheetOpen,
            'no-motion': isPhone && reduceMotion,
          }"
          :role="isPhone ? 'region' : null"
          :aria-label="isPhone ? 'Inspector' : null"
        >
          <div v-if="isPhone" class="sre-sheet-peek" data-test="sheet-peek" @click="toggleSheet">
            <span
              class="sre-sheet-handle"
              data-test="sheet-handle"
              @pointerdown.stop="startSheetDrag"
            />
            <span class="sre-sheet-label" data-test="sheet-selection">{{
              sheetSelectionLabel
            }}</span>
            <IconButton
              class="sre-sheet-chevron"
              data-test="sheet-chevron"
              variant="ghost"
              size="md"
              :label="sheetOpen ? 'Hide settings' : 'Show settings'"
              :aria-expanded="sheetOpen"
              @click.stop="toggleSheet"
            >
              {{ sheetOpen ? "⌄" : "⌃" }}
            </IconButton>
          </div>
          <div class="sre-rail-scroll">
            <RegionInspector
              v-if="selectedRegion"
              :region="selectedRegion"
              :screen="activeScreen"
              :layout-dir="layoutDir"
              :component-options="componentOptions"
              :source-options="sourceOptionsFor(selectedRegion.kind)"
              :context="selectionContext"
              :hide-heading="isPhone"
              :swap-targets="swapTargets"
              :undo-note="showsNote"
              @undo="undoShows"
              @swap-with="id => swapRegions(selectedRegionId, id)"
              @swap-highlight="id => (swapHighlightId = id)"
              @patch-view="patchSelectedView"
              @set-component="setSelectedComponent"
              @enable-plugin="enableServicePlugin"
              @toggle-source="toggleSelectedSource"
              @clear-sources="clearSelectedSources"
              @toggle-split="toggleSplitSelected"
              @toggle-sub-direction="toggleSubDirSelected"
              @add-sub="addSubToSelected"
              @remove="removeSelected"
              @deselect="selectedRegionId = null"
            />
            <ScreenInspector
              v-else
              :screen="activeScreen"
              :layout-dir="layoutDir"
              :clock="clock"
              :clock-selected="clockSelected"
              :can-delete="screens.screens.length > 1"
              :hide-heading="isPhone"
              :shown-on="shownOn"
              :shown-on-notice="shownOnNotice"
              :shown-on-error="shownOnError"
              :hide-label="hideLabel"
              @rename="renameScreen"
              @preset="applyPreset"
              @add-region="addRegion"
              @toggle-direction="toggleLayoutDir"
              @clock-enabled="setClockEnabled"
              @clock-position="setClockPosition"
              @clock-design="clockDesignOpen = true"
              @clock-inherit="clearClock"
              @duplicate="duplicateScreen"
              @delete="requestDeleteActiveScreen"
              @hide="hideActivePage"
              @toggle-target="toggleShownOn"
            />
          </div>
        </aside>
      </div>

      <ConfirmModal
        :show="!!replaceTarget"
        title="Replace what's in this region?"
        :message="replaceMessage"
        confirm-text="Replace"
        @confirm="confirmReplace"
        @cancel="replaceTarget = null"
      />

      <ConfirmModal
        :show="!!deleteConfirm"
        :title="deleteConfirm?.title || ''"
        :message="deleteConfirm?.message || ''"
        confirm-text="Delete page"
        danger
        :alternative-text="deleteConfirm?.alternativeText || ''"
        @confirm="deletePage(deleteConfirm.pageId)"
        @alternative="hideActivePage"
        @cancel="deleteConfirm = null"
      />

      <!-- The clock bar design editor opens on top of this one (§5). -->
      <ClockBarEditor
        :config="config"
        :open="clockDesignOpen"
        :initial-shape="clock.mode"
        :initial-preview-kiosk="previewScreenId === ANY_BROWSER ? null : previewScreenId"
        @update:config="patch => emit('update:config', patch)"
        @close="clockDesignOpen = false"
      />
      <p class="sre-swap-status" role="status" data-test="swap-status">{{ swapStatus }}</p>
    </div>
  </Dialog>
</template>

<script setup>
import { computed, inject, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useNotificationsStore } from "@/stores/notifications";
import { useWebServicesStore } from "@/stores/webServices";
import { useCalendarStore } from "@/stores/calendar";
import { useKiosksStore } from "@/stores/kiosks";
import { useConfigStore } from "@/stores/config";
import { useEditorLayout } from "@/composables/useEditorLayout";
import { usePlugins } from "@/composables";
import { buildComponentOptions } from "@/utils/componentPicker";
import Button from "@/components/ui/Button.vue";
import Dialog from "@/components/ui/Dialog.vue";
import IconButton from "@/components/ui/IconButton.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import SegmentedControl from "@/components/ui/SegmentedControl.vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import Tabs from "@/components/ui/Tabs.vue";
import Tag from "@/components/ui/Tag.vue";
import { mdiCalendarBlankOutline, mdiImageOutline, mdiPlus, mdiWeb } from "@mdi/js";
import { getKioskId } from "@/utils/kioskId";
import { screenLabel } from "@/utils/screenLabel";
import ConfirmModal from "@/components/ui/ConfirmModal.vue";
import { findPlaceableRegion, placeKindInRegion, placeServiceInRegion } from "@/utils/placement";
import ScreenInspector from "./regions/ScreenInspector.vue";
import RegionInspector from "./regions/RegionInspector.vue";
import RegionNode from "./regions/RegionNode.vue";
import ClockBarEditor from "./ClockBarEditor.vue";
import { logError } from "@/utils/logger";
import {
  MAX_PAGES,
  MAX_TOP_REGIONS,
  addTopRegion,
  canSplitAtPath,
  computeClockBarPositionUpdate,
  createDashboardScreenFromPreset,
  createDashboardLayoutFromPreset,
  describeLeafPositions,
  getClockBarBetweenIndex,
  getGlobalClockBarSettings,
  getLayoutDirection,
  getLeafRegions,
  getNodeAtPath,
  getPathById,
  getSplitDirection,
  normalizeDashboardScreens,
  removeRegionAtPath,
  resizePairAtPath,
  resolveClockBarForScreen,
  setLayoutDirection,
  setRegionContentAtPath,
  setRegionView,
  setSplitDirectionAtPath,
  splitRegionAtPath,
  swapLeavesAtPaths,
  unsplitRegionAtPath,
  addSubRegionAtPath,
} from "@/utils/layout";
import { effectiveAvailablePages } from "@/utils/availablePages";
import {
  addPagePlan,
  pageDeletePlan,
  pageTogglePlan,
  removePageFromOverrides,
} from "@/utils/sharedPages";
import { useParkedRegionContent } from "@/composables/useParkedRegionContent";
import { joinNames } from "@/utils/screenOverrides";

const props = defineProps({
  config: { type: Object, required: true, default: () => ({}) },
  open: { type: Boolean, default: false },
  // A screen to preview when the editor opens ("Edit pages" on a screen). A
  // kiosk preselects itself; otherwise the editor starts on Any browser.
  initialPreviewKiosk: { type: String, default: null },
  // A source to place (§3.6): the stage becomes a chooser and choosing a region
  // sets its content to this service instead of selecting the region.
  placeSource: { type: Object, default: null },
  // Open on this page (a placement link names the page it lives on).
  initialPageId: { type: String, default: null },
  // Open with this region selected ("Where it shows" lines from Content).
  initialRegionId: { type: String, default: null },
});
const emit = defineEmits(["update:config", "close", "placed", "place-cancel"]);

const ANY_BROWSER = "__global";
// Settings.vue provides the awaitable config save so adding a page can save
// the catalog before the per-screen list that points at it.
const saveConfig = inject("saveConfig", null);
const webServicesStore = useWebServicesStore();
const calendarStore = useCalendarStore();
const kiosksStore = useKiosksStore();
const { plugins, pluginInstances, loadingPlugins, loadPlugins, togglePlugin } = usePlugins();

const selectedRegionId = ref(null);
const previewScreenId = ref(ANY_BROWSER);
const anyBrowserOrientation = ref("landscape");
const showItBusy = ref(false);
const showItError = ref("");
const screenEl = ref(null);
const regionsEl = ref(null);
const dragState = ref(null);

/* --- size class + touch capability --------------------------------------- */
// Shared with the clock bar editor so both full-size editors use one layout.
const {
  modalEl,
  stageEl,
  stageSize,
  sizeClass,
  isPhone,
  coarsePointer,
  reduceMotion,
  startObserving,
  stopObserving,
  resetLayout,
} = useEditorLayout();

/* --- model --- */
const configValue = computed(() => props.config || {});
const orientationConfig = computed(() => configValue.value.orientation ?? "landscape");
const screens = computed(() => normalizeDashboardScreens(configValue.value.dashboardScreens));
const activeScreenId = computed(
  () =>
    screens.value.screens.find(s => s.id === screens.value.activeScreenId)?.id ||
    screens.value.screens[0]?.id
);
const activeScreen = computed(
  () => screens.value.screens.find(s => s.id === activeScreenId.value) || screens.value.screens[0]
);
const activeIndex = computed(() =>
  screens.value.screens.findIndex(s => s.id === activeScreenId.value)
);

/* --- preview on a screen --- */
const screenOptions = computed(() => {
  const options = [
    { value: ANY_BROWSER, label: "Browsers & new screens" },
    ...kiosksStore.kiosks.map(k => ({ value: k.id, label: screenLabel(k) })),
  ];
  // A kiosk preselected before the list loaded (or one that is not registered
  // yet) still needs a label, or the pill would read blank.
  if (
    previewScreenId.value !== ANY_BROWSER &&
    !options.some(o => o.value === previewScreenId.value)
  ) {
    options.push({ value: previewScreenId.value, label: previewScreenId.value });
  }
  return options;
});
const previewKiosk = computed(
  () => kiosksStore.kiosks.find(k => k.id === previewScreenId.value) || null
);
// GET /kiosks already carries each kiosk's override layer, so previewing one
// needs no extra request (CLV-36). A preselected id that is not in the list yet
// still gets an option so the picker shows its id.
const previewOverrides = computed(() => previewKiosk.value?.overrides || {});
const previewScreenName = computed(() => screenLabel(previewKiosk.value) || previewScreenId.value);
// The Preview on target is also the editor's scope: the screen (or Default)
// that new pages are added to and that Hide acts on.
const scopeIsDefault = computed(() => previewScreenId.value === ANY_BROWSER);
const scopeLabel = computed(() =>
  scopeIsDefault.value ? "browsers & new screens" : previewScreenName.value
);
const pageList = computed(() => screens.value.screens);
const catalogPageIds = computed(() => pageList.value.map(page => page.id));
const defaultPageIds = computed(() =>
  effectiveAvailablePages(null, configValue.value, pageList.value)
);
const scopePageIds = computed(() => {
  const ids = scopeIsDefault.value
    ? defaultPageIds.value
    : effectiveAvailablePages(previewOverrides.value, configValue.value, pageList.value);
  // Ignore ghost ids left by an older delete: only real catalog pages count
  // when deciding whether this is the last page a target can hide.
  return ids.filter(id => catalogPageIds.value.includes(id));
});
const hideLabel = computed(() => {
  if (!scopePageIds.value.includes(activeScreenId.value)) return "";
  if (scopePageIds.value.length < 2) return "";
  return scopeIsDefault.value ? "Hide from browsers & new screens" : `Hide on ${scopeLabel.value}`;
});
const shownOnError = ref("");
const addedNotice = ref(null);
const shownOnForPage = pageId => {
  const defaultShows = defaultPageIds.value.includes(pageId);
  const kiosks = kiosksStore.kiosks.map(kiosk => ({
    id: kiosk.id,
    label: screenLabel(kiosk),
    shows: effectiveAvailablePages(kiosk.overrides, configValue.value, pageList.value).includes(
      pageId
    ),
    meta: Object.prototype.hasOwnProperty.call(kiosk.overrides || {}, "availableScreens")
      ? "Changed here"
      : "Same as Default",
  }));
  const showing = kiosks.filter(kiosk => kiosk.shows);
  const everyKioskShows = kiosks.every(kiosk => kiosk.shows);
  const noKioskShows = kiosks.every(kiosk => !kiosk.shows);
  const names = showing.map(kiosk => kiosk.label);
  const summary = defaultShows
    ? everyKioskShows
      ? "All screens"
      : names.length
        ? `${names.join(", ")} · browsers`
        : "browsers"
    : noKioskShows
      ? "Not shown anywhere"
      : names.join(", ");
  return {
    summary,
    tone: !defaultShows && noKioskShows ? "warn" : "neutral",
    moreThanOne: (defaultShows ? 1 : 0) + showing.length > 1,
    targets: [
      { id: ANY_BROWSER, label: "Browsers & new screens", shows: defaultShows, meta: "" },
      ...kiosks,
    ],
  };
};
const shownOn = computed(() => shownOnForPage(activeScreenId.value));
const shownOnNotice = computed(() =>
  addedNotice.value?.pageId === activeScreenId.value
    ? `Shown on ${addedNotice.value.label} only.`
    : ""
);
watch(activeScreenId, pageId => {
  if (addedNotice.value?.pageId !== pageId) addedNotice.value = null;
});
const orientation = computed(() =>
  previewScreenId.value === ANY_BROWSER
    ? anyBrowserOrientation.value
    : previewOverrides.value.orientation || orientationConfig.value
);
const previewFlipped = computed(
  () => previewOverrides.value.orientationFlipped ?? configValue.value.orientationFlipped ?? false
);
const previewViewport = computed(() => {
  if (previewScreenId.value === ANY_BROWSER) return null;
  const vp = previewKiosk.value?.viewport;
  return vp && vp.w > 0 && vp.h > 0 ? vp : null;
});
const orientationBadge = computed(() =>
  [
    orientation.value === "portrait" ? "Portrait" : "Landscape",
    previewViewport.value ? `${previewViewport.value.w}×${previewViewport.value.h}` : "",
    previewFlipped.value ? "mounted upside down" : "",
  ]
    .filter(Boolean)
    .join(" · ")
);
// A kiosk follows Default's allowlist unless it has its own; an empty list
// means it shows none.
const kioskShowsPage = (kiosk, pageId) =>
  effectiveAvailablePages(kiosk?.overrides, configValue.value, screens.value.screens).includes(
    pageId
  );
const NOT_SHOWN = "Not shown anywhere";
const screensLine = pageId => shownOnForPage(pageId).summary;
// The title carries the full screens text (the meta line is truncated visually
// at 16ch but its DOM text stays complete for screen readers too).
const pageTabTitle = page => `${page.name} · ${screensLine(page.id)}`;
const isPageDimmed = pageId =>
  previewScreenId.value !== ANY_BROWSER && !kioskShowsPage(previewKiosk.value, pageId);
// The tabs are navigation between the shared pages (§3); each one reads as a
// single sentence for screen readers, including the screens line that is
// truncated visually at 16ch.
const pageTabItems = computed(() =>
  screens.value.screens.map(page => {
    const screensText = screensLine(page.id);
    return {
      value: page.id,
      label: page.name,
      meta: screensText,
      metaTone: screensText === NOT_SHOWN ? "warn" : "neutral",
      title: pageTabTitle(page),
      dimmed: isPageDimmed(page.id),
    };
  })
);
const mismatch = computed(
  () =>
    previewScreenId.value !== ANY_BROWSER &&
    !kioskShowsPage(previewKiosk.value, activeScreenId.value)
);
const stageTag = computed(() =>
  previewScreenId.value === ANY_BROWSER
    ? `Live preview · “${activeScreen.value.name}”`
    : `Preview on ${previewScreenName.value} · “${activeScreen.value.name}”`
);
const setAnyBrowserOrientation = next => {
  // Preview-only: never emitted, never saved.
  anyBrowserOrientation.value = next;
};
// The shared orientation can hydrate after the editor mounts. `immediate` also
// seeds the Any-browser preview from a config that is already loaded, so the
// first render is in the configured orientation rather than landscape.
watch(
  orientationConfig,
  next => {
    if (previewScreenId.value === ANY_BROWSER) anyBrowserOrientation.value = next;
  },
  { immediate: true }
);

/* --- layout direction + clock bar --- */
const layoutDir = computed(() => getLayoutDirection(activeScreen.value.layout, orientation.value));
const globalClock = computed(() => getGlobalClockBarSettings(configValue.value));
const clock = computed(() => resolveClockBarForScreen(activeScreen.value, globalClock.value));
const betweenIndex = computed(() => getClockBarBetweenIndex(clock.value.position));
const leadingPerimeter = computed(() => (clock.value.mode === "vertical" ? "left" : "top"));
const trailingPerimeter = computed(() => (clock.value.mode === "vertical" ? "right" : "bottom"));
const clockAxisStyle = computed(() => {
  // The screen shell stacks perimeter bars opposite the region axis.
  const perimeterVertical = clock.value.mode === "vertical";
  return { flexDirection: perimeterVertical ? "row" : "column" };
});

/* --- device sizing --- */
// The device box follows the screen's real aspect ratio when it has reported
// one; otherwise a 16:9 / 9:16 stand-in for its orientation. Its size is the
// largest box of that ratio that fits the stage (§2), never the old fixed 560.
const DEVICE_FALLBACK_MAX = 560;
const DEVICE_MIN_LONG_SIDE = 200;
const STAGE_PADDING = 16;
const STAGE_CHROME_HEIGHT = 72; // the stage tag above + the caption/note below

const sheetOpen = ref(false);
const clockSelected = ref(false);
const clockDesignOpen = ref(false);

const deviceBox = computed(() => {
  const vp = previewViewport.value;
  const portrait = orientation.value === "portrait";
  // A kiosk reports the raw browser viewport, which can disagree with the
  // orientation it is configured for (a rotated display still reports a
  // landscape window). Trust the orientation in that case and swap the aspect.
  let aspect;
  if (vp) {
    const reported = vp.w / vp.h;
    const agrees = portrait ? vp.w <= vp.h : vp.h <= vp.w;
    aspect = agrees ? reported : vp.h / vp.w;
  } else {
    aspect = portrait ? 9 / 16 : 16 / 9;
  }
  const stageW = stageSize.value.width;
  const stageH = stageSize.value.height;
  let width;
  let height;
  if (!stageW || !stageH) {
    // Before the stage is measured (or in a host without ResizeObserver).
    width = aspect >= 1 ? DEVICE_FALLBACK_MAX : DEVICE_FALLBACK_MAX * aspect;
    height = aspect >= 1 ? DEVICE_FALLBACK_MAX / aspect : DEVICE_FALLBACK_MAX;
  } else {
    const availW = Math.max(0, stageW - STAGE_PADDING * 2);
    const availH = Math.max(0, stageH - STAGE_PADDING * 2 - STAGE_CHROME_HEIGHT);
    if (aspect >= 1) {
      width = Math.min(availW, availH * aspect);
      height = width / aspect;
    } else {
      height = Math.min(availH, availW / aspect);
      width = height * aspect;
    }
  }
  const longSide = Math.max(width, height);
  if (longSide <= 0) {
    // A stage too small even for the minimum: still show the minimum box.
    width = aspect >= 1 ? DEVICE_MIN_LONG_SIDE : DEVICE_MIN_LONG_SIDE * aspect;
    height = aspect >= 1 ? DEVICE_MIN_LONG_SIDE / aspect : DEVICE_MIN_LONG_SIDE;
  } else if (longSide < DEVICE_MIN_LONG_SIDE) {
    const scale = DEVICE_MIN_LONG_SIDE / longSide;
    width *= scale;
    height *= scale;
  }
  return { width: Math.round(width), height: Math.round(height) };
});
const deviceSize = computed(() => ({
  width: `${deviceBox.value.width}px`,
  height: `${deviceBox.value.height}px`,
}));
// Under 320px the region labels step down to --fs-xs so they still fit.
const deviceNarrow = computed(() => Math.max(deviceBox.value.width, deviceBox.value.height) < 320);
const coarseResizerStyle = computed(() => (coarsePointer.value ? { flex: "0 0 28px" } : null));

/* --- selection --- */
const selectedPath = computed(() =>
  selectedRegionId.value ? getPathById(activeScreen.value.layout, selectedRegionId.value) : null
);
const selectedRegion = computed(() => {
  const path = selectedPath.value;
  return path ? getNodeAtPath(activeScreen.value.layout, path) : null;
});
const selectionContext = computed(() => {
  const path = selectedPath.value;
  if (!path) return null;
  const node = getNodeAtPath(activeScreen.value.layout, path);
  const parent =
    path.length > 1 ? getNodeAtPath(activeScreen.value.layout, path.slice(0, -1)) : null;
  const owner = node?.split ? node : parent;
  return {
    depth: path.length,
    isSub: path.length > 1,
    canSplit: canSplitAtPath(path) && !node?.split,
    canAddSub: Boolean(owner?.split) && owner.split.regions.length < MAX_TOP_REGIONS,
    splitDir: owner?.split ? getSplitDirection(owner.split, layoutDir.value) : layoutDir.value,
  };
});
const regionLabel = region =>
  region?.kind === "calendar" ? "Calendar" : region?.kind === "photos" ? "Photos" : "Service";
const selectRegion = id => {
  // Place mode turns the stage into a chooser: a tap fills the region rather
  // than opening the inspector.
  if (props.placeSource) {
    handlePlaceTap(id);
    return;
  }
  const next = selectedRegionId.value === id ? null : id;
  selectedRegionId.value = next;
  if (next) {
    clockSelected.value = false;
    if (isPhone.value) sheetOpen.value = true;
  }
};
// Tapping the clock bar (touch or compact/phone, where it does not drag) shows
// its settings; Position in ScreenInspector is the way to move it (§4).
const selectClockBar = () => {
  selectedRegionId.value = null;
  clockSelected.value = true;
  if (isPhone.value) sheetOpen.value = true;
};
const toggleSheet = () => {
  sheetOpen.value = !sheetOpen.value;
};
const sheetSelectionLabel = computed(() => {
  if (selectedRegion.value) return `Region · ${regionLabel(selectedRegion.value)}`;
  if (clockSelected.value) return "Clock bar";
  return `Page · ${activeScreen.value.name}`;
});
// Tapping the stage's empty area closes the sheet to its peek (§3).
const onStageClick = event => {
  if (!isPhone.value || !sheetOpen.value) return;
  const target = event?.target;
  if (target?.closest?.(".sre-region, .sre-resizer, .sre-clockbar, .sre-drop, .sre-mismatch")) {
    return;
  }
  sheetOpen.value = false;
};
// Dragging the sheet handle down past a threshold closes it (§3).
let sheetDrag = null;
const stopSheetDrag = () => {
  sheetDrag = null;
  window.removeEventListener("pointermove", onSheetDragMove);
};
const onSheetDragMove = event => {
  if (!sheetDrag) return;
  if ((event.clientY ?? 0) - sheetDrag.startY > 40) {
    sheetOpen.value = false;
    stopSheetDrag();
  }
};
const startSheetDrag = event => {
  if (!event) return;
  sheetDrag = { startY: event.clientY ?? 0 };
  window.addEventListener("pointermove", onSheetDragMove);
  window.addEventListener("pointerup", stopSheetDrag, { once: true });
};
const selectScreen = id => {
  selectedRegionId.value = null;
  clockSelected.value = false;
  sheetOpen.value = false;
  shownOnError.value = "";
  emitScreens({ ...screens.value, activeScreenId: id });
};

/* --- data sources --- */
const services = computed(() => webServicesStore.services);
const componentOptions = computed(() =>
  buildComponentOptions(services.value, webServicesStore.disabledPlugins)
);
const calendarSources = computed(() =>
  (calendarStore.sources || [])
    .filter(s => s.enabled !== false)
    .map(s => ({ id: s.id, name: s.name }))
);
const imageInstances = computed(() =>
  plugins.value
    .filter(p => p.type === "image" && p.enabled)
    .flatMap(p => pluginInstances.value[p.id] || [])
    .filter(i => i.enabled !== false)
    .map(i => ({ id: i.id, name: i.name }))
);
const sourceOptionsFor = kind => {
  if (kind === "calendar") return calendarSources.value;
  if (kind === "photos") return imageInstances.value;
  return [];
};

/* --- emit helpers --- */
// What each region showed before, while the editor is open. It follows the
// editor's own edits and forgets a region that anything else rewrote.
const parked = useParkedRegionContent();
watch(screens, parked.check);
const emitScreens = next => {
  const normalized = normalizeDashboardScreens(next);
  parked.follow(normalized);
  emit("update:config", { dashboardScreens: normalized });
};
// The host provides an awaitable save (Settings.vue). A bare mount in a unit
// test falls back to the event, which is what every other edit uses.
const applyConfigPatch = async patch => {
  if (typeof saveConfig === "function") return saveConfig(patch);
  emit("update:config", patch);
};
const sameList = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const cloneLayout = () => JSON.parse(JSON.stringify(activeScreen.value.layout));
const updateActiveLayout = layout => {
  const next = JSON.parse(JSON.stringify(screens.value));
  next.screens[activeIndex.value].layout = layout;
  emitScreens(next);
};
const patchActiveScreen = patch => {
  const next = JSON.parse(JSON.stringify(screens.value));
  next.screens[activeIndex.value] = { ...next.screens[activeIndex.value], ...patch };
  emitScreens(next);
};

/* --- place a service source (§3.6) --- */
const replaceTarget = ref(null);

const replaceMessage = computed(() => {
  const target = replaceTarget.value;
  const name = props.placeSource?.name || "this source";
  return target ? `Replace ${target.current} with ${name}?` : "";
});

const describeRegion = region => {
  if (region?.kind === "service") {
    return webServicesStore.getServiceById(region.serviceId)?.name || "another app";
  }
  if (region?.kind === "photos") return "Photos";
  return "Calendar";
};

const commitPlacement = (pageId, regionId) => {
  if (!props.placeSource) return;
  const kind = props.placeSource.kind;
  const next =
    kind && kind !== "service"
      ? placeKindInRegion(configValue.value.dashboardScreens, kind, pageId, regionId)
      : placeServiceInRegion(
          configValue.value.dashboardScreens,
          props.placeSource.id,
          pageId,
          regionId
        );
  emit("update:config", { dashboardScreens: next });
  replaceTarget.value = null;
  emit("placed", props.placeSource.id);
};

// Declared as a function so selectRegion (defined above) can call it.
function handlePlaceTap(regionId) {
  // The page in view at the tap: the confirm answers for this page even if a
  // save elsewhere switches the page under it.
  const pageId = activeScreenId.value;
  const found = findPlaceableRegion(configValue.value, pageId, regionId);
  if (!found) return;
  const region = found.region;
  const hasContent =
    region.kind === "service" ? !!region.serviceId : (region.instanceIds || []).length > 0;
  if (hasContent) {
    replaceTarget.value = { pageId, regionId, current: describeRegion(region) };
    return;
  }
  commitPlacement(pageId, regionId);
}

const confirmReplace = () => {
  const target = replaceTarget.value;
  if (target) commitPlacement(target.pageId, target.regionId);
};

// A deep link ("Where it shows") may switch pages; remember the region until
// the page switch settles, because the activeScreenId watcher clears selection.
const pendingRegionId = ref(null);
const selectDeepLinkedRegion = id => {
  if (!id) return;
  if (getPathById(activeScreen.value.layout, id)) {
    selectedRegionId.value = id;
    if (isPhone.value) sheetOpen.value = true;
  }
};
const applyInitialSelection = async () => {
  if (props.initialPageId) {
    const pageChanges = props.initialPageId !== activeScreenId.value;
    if (pageChanges) pendingRegionId.value = props.initialRegionId;
    selectScreen(props.initialPageId);
    await nextTick();
  }
  if (!pendingRegionId.value) selectDeepLinkedRegion(props.initialRegionId);
};

// A placement link names the page the source is on: open the editor there. A
// "Where it shows" line also names the region, so open its inspector too.
watch(
  () => props.open,
  async open => {
    if (open) await applyInitialSelection();
    if (!open) {
      pendingRegionId.value = null;
      replaceTarget.value = null;
    }
  },
  { immediate: true }
);

/* --- screen ops --- */
// Save the catalog first, then the scope's page list that points at the new
// page. If the list write fails the page still exists and Shown on tells the
// truth (docs/design/2026-11-02-shared-pages.md §6).
const saveScopePage = async (pageId, pagesBefore) => {
  if (scopeIsDefault.value) {
    addedNotice.value = { pageId, label: "browsers & new screens" };
    shownOnError.value = "";
    return;
  }
  const kioskId = previewScreenId.value;
  try {
    const fresh = await kiosksStore.fetchOverrides(kioskId);
    const list = [...effectiveAvailablePages(fresh, configValue.value, pagesBefore), pageId];
    const next = { ...fresh, availableScreens: list };
    await kiosksStore.saveOverrides(kioskId, next);
    kiosksStore.setKioskOverrides(kioskId, next);
    addedNotice.value = { pageId, label: previewScreenName.value };
    shownOnError.value = "";
  } catch (err) {
    logError("[ScreenRegionEditor]", "Failed to add the page to this screen:", err);
    shownOnError.value = `Couldn't update ${previewScreenName.value}. Try again.`;
    addedNotice.value = null;
  }
};

const addPageFromScope = async screen => {
  const pagesBefore = screens.value.screens;
  const plan = addPagePlan({
    scopeId: scopeIsDefault.value ? null : previewScreenId.value,
    defaultList: configValue.value.availableScreens,
    pages: pagesBefore,
    screenOverrides: previewOverrides.value,
    pageId: screen.id,
  });
  const next = JSON.parse(JSON.stringify(screens.value));
  next.screens.push(screen);
  next.activeScreenId = screen.id;
  selectedRegionId.value = null;
  addedNotice.value = null;
  shownOnError.value = "";
  const patch = { dashboardScreens: normalizeDashboardScreens(next) };
  if (!sameList(plan.defaultList, configValue.value.availableScreens)) {
    patch.availableScreens = plan.defaultList;
  }
  try {
    await applyConfigPatch(patch);
  } catch (err) {
    logError("[ScreenRegionEditor]", "Failed to save the new page:", err);
    shownOnError.value = "Couldn't create the page. Try again.";
    return;
  }
  await saveScopePage(screen.id, pagesBefore);
};

// The server refuses more pages too; say why before anything is sent.
const pagesAreFull = () => {
  if (screens.value.screens.length < MAX_PAGES) return false;
  selectedRegionId.value = null; // the page's own panel shows the reason
  addedNotice.value = null;
  shownOnError.value = `You can have up to ${MAX_PAGES} pages. Delete pages until there are fewer than ${MAX_PAGES} to add another.`;
  if (isPhone.value) sheetOpen.value = true; // that panel is in the sheet
  return true;
};

const addScreen = async () => {
  if (pagesAreFull()) return;
  const screen = createDashboardScreenFromPreset("split_two", {
    name: `Page ${screens.value.screens.length + 1}`,
  });
  await addPageFromScope(screen);
};

const duplicateScreen = async () => {
  if (pagesAreFull()) return;
  const copy = JSON.parse(JSON.stringify(activeScreen.value));
  copy.id = `screen-${Math.random().toString(36).slice(2, 8)}`;
  copy.name = `${activeScreen.value.name} copy`;
  const pagesBefore = screens.value.screens;
  const plan = addPagePlan({
    scopeId: scopeIsDefault.value ? null : previewScreenId.value,
    defaultList: configValue.value.availableScreens,
    pages: pagesBefore,
    screenOverrides: previewOverrides.value,
    pageId: copy.id,
  });
  const next = JSON.parse(JSON.stringify(screens.value));
  next.screens.splice(activeIndex.value + 1, 0, copy);
  next.activeScreenId = copy.id;
  selectedRegionId.value = null;
  addedNotice.value = null;
  shownOnError.value = "";
  const patch = { dashboardScreens: normalizeDashboardScreens(next) };
  if (!sameList(plan.defaultList, configValue.value.availableScreens)) {
    patch.availableScreens = plan.defaultList;
  }
  try {
    await applyConfigPatch(patch);
  } catch (err) {
    logError("[ScreenRegionEditor]", "Failed to save the duplicated page:", err);
    shownOnError.value = "Couldn't create the page. Try again.";
    return;
  }
  await saveScopePage(copy.id, pagesBefore);
};

const deleteConfirm = ref(null);
const deletePage = async pageId => {
  const plan = pageDeletePlan({
    pageId,
    defaultList: configValue.value.availableScreens,
  });
  const next = JSON.parse(JSON.stringify(screens.value));
  const idx = next.screens.findIndex(screen => screen.id === pageId);
  if (idx < 0) return;
  next.screens.splice(idx, 1);
  if (next.activeScreenId === pageId) {
    next.activeScreenId = next.screens[Math.min(idx, next.screens.length - 1)].id;
  }
  const patch = { dashboardScreens: normalizeDashboardScreens(next) };
  if (!sameList(plan.defaultList, configValue.value.availableScreens)) {
    patch.availableScreens = plan.defaultList;
  }
  if (configValue.value.defaultScreenId === pageId) patch.defaultScreenId = null;
  selectedRegionId.value = null;
  addedNotice.value = null;
  deleteConfirm.value = null;
  shownOnError.value = "";
  try {
    await applyConfigPatch(patch);
  } catch {
    return;
  }
  const failures = [];
  for (const kiosk of kiosksStore.kiosks) {
    try {
      // Read the layer from the server, not the cached list: an offline screen
      // may have changed since this page was loaded.
      const fresh = await kiosksStore.fetchOverrides(kiosk.id);
      const cleaned = removePageFromOverrides(fresh, pageId);
      if (!cleaned.changed) continue;
      await kiosksStore.saveOverrides(kiosk.id, cleaned.overrides);
      kiosksStore.setKioskOverrides(kiosk.id, cleaned.overrides);
    } catch (err) {
      logError("[ScreenRegionEditor]", "Failed to clean up a screen's page list:", err);
      failures.push(screenLabel(kiosk));
    }
  }
  if (failures.length) {
    shownOnError.value = `Couldn't update ${joinNames(failures)}. Try again.`;
  }
};

const requestDeleteActiveScreen = () => {
  const page = activeScreen.value;
  if (screens.value.screens.length <= 1) return;
  const pageId = page.id;
  const affected = [];
  for (const kiosk of kiosksStore.kiosks) {
    if (!scopeIsDefault.value && kiosk.id === previewScreenId.value) continue;
    if (
      effectiveAvailablePages(kiosk.overrides, configValue.value, screens.value.screens).includes(
        pageId
      )
    ) {
      affected.push(screenLabel(kiosk));
    }
  }
  if (!scopeIsDefault.value && defaultPageIds.value.includes(pageId)) affected.push("browsers");
  if (affected.length === 0) {
    deletePage(pageId);
    return;
  }
  const also = `${joinNames(affected)} ${affected.length === 1 ? "also shows" : "also show"} it.`;
  const message = hideLabel.value
    ? `${also} To take it off ${scopeLabel.value} only, use ${hideLabel.value}.`
    : also;
  deleteConfirm.value = {
    pageId,
    title: `Delete "${page.name}" everywhere?`,
    message,
    alternativeText: hideLabel.value,
  };
};

// A screen that follows Default now hides the page too, so its own start page
// must stop pointing at it. Re-read each layer first: the cached list can be
// stale, and the override is replaced wholesale on save.
const clearFollowingStartPage = async pageId => {
  const failures = [];
  for (const kiosk of kiosksStore.kiosks) {
    try {
      const fresh = await kiosksStore.fetchOverrides(kiosk.id);
      const followsDefault = fresh.availableScreens == null;
      if (!followsDefault || fresh.defaultScreenId !== pageId) continue;
      const cleaned = removePageFromOverrides(fresh, pageId);
      await kiosksStore.saveOverrides(kiosk.id, cleaned.overrides);
      kiosksStore.setKioskOverrides(kiosk.id, cleaned.overrides);
    } catch (err) {
      logError("[ScreenRegionEditor]", "Failed to clear a screen's start page:", err);
      failures.push(screenLabel(kiosk));
    }
  }
  if (failures.length) {
    shownOnError.value = `Couldn't update ${joinNames(failures)}. Try again.`;
  }
};

const hideActivePage = async () => {
  const pageId = activeScreenId.value;
  if (!hideLabel.value) return;
  shownOnError.value = "";
  if (scopeIsDefault.value) {
    const plan = pageTogglePlan({
      pageId,
      checked: false,
      targetIsDefault: true,
      defaultList: configValue.value.availableScreens,
      pages: screens.value.screens,
    });
    if (plan.error) {
      shownOnError.value = plan.error;
      return;
    }
    const patch = { availableScreens: plan.availableScreens };
    if (configValue.value.defaultScreenId === pageId) patch.defaultScreenId = null;
    deleteConfirm.value = null;
    try {
      await applyConfigPatch(patch);
    } catch {
      /* the host shows the save error */
      return;
    }
    await clearFollowingStartPage(pageId);
    return;
  }
  try {
    const fresh = await kiosksStore.fetchOverrides(previewScreenId.value);
    const plan = pageTogglePlan({
      pageId,
      checked: false,
      targetOverrides: fresh,
      defaultList: configValue.value.availableScreens,
      pages: screens.value.screens,
    });
    if (plan.error) {
      shownOnError.value = plan.error;
      return;
    }
    await kiosksStore.saveOverrides(previewScreenId.value, plan.overrides);
    kiosksStore.setKioskOverrides(previewScreenId.value, plan.overrides);
    deleteConfirm.value = null;
  } catch (err) {
    logError("[ScreenRegionEditor]", "Failed to hide the page on this screen:", err);
    shownOnError.value = `Couldn't update ${previewScreenName.value}. Try again.`;
  }
};

const toggleShownOn = async (targetId, checked) => {
  const pageId = activeScreenId.value;
  shownOnError.value = "";
  if (targetId === ANY_BROWSER) {
    const plan = pageTogglePlan({
      pageId,
      checked,
      targetIsDefault: true,
      defaultList: configValue.value.availableScreens,
      pages: screens.value.screens,
    });
    if (plan.error) {
      shownOnError.value = plan.error;
      return;
    }
    const patch = { availableScreens: plan.availableScreens };
    if (!checked && configValue.value.defaultScreenId === pageId) patch.defaultScreenId = null;
    try {
      await applyConfigPatch(patch);
    } catch {
      /* the host shows the save error */
      return;
    }
    if (!checked) await clearFollowingStartPage(pageId);
    return;
  }
  const kiosk = kiosksStore.kiosks.find(item => item.id === targetId);
  try {
    const fresh = await kiosksStore.fetchOverrides(targetId);
    const plan = pageTogglePlan({
      pageId,
      checked,
      targetOverrides: fresh,
      defaultList: configValue.value.availableScreens,
      pages: screens.value.screens,
    });
    if (plan.error) {
      shownOnError.value = plan.error;
      return;
    }
    await kiosksStore.saveOverrides(targetId, plan.overrides);
    kiosksStore.setKioskOverrides(targetId, plan.overrides);
  } catch (err) {
    logError("[ScreenRegionEditor]", "Failed to update a screen's page list:", err);
    shownOnError.value = `Couldn't update ${screenLabel(kiosk)}. Try again.`;
  }
};

const renameScreen = name => patchActiveScreen({ name: name || "Screen" });
const applyPreset = preset => {
  const layout = createDashboardLayoutFromPreset(preset, activeScreen.value.layout);
  selectedRegionId.value = null;
  // A preset deals the old content out by position under its own ids.
  for (const { id } of getLeafRegions(activeScreen.value.layout)) {
    parked.drop(activeScreenId.value, id);
  }
  updateActiveLayout(layout);
};
const toggleLayoutDir = () => {
  const next = layoutDir.value === "column" ? "row" : "column";
  updateActiveLayout(setLayoutDirection(cloneLayout(), next));
};

/* --- region ops --- */
const addRegion = () => {
  if (activeScreen.value.layout.regions.length >= MAX_TOP_REGIONS) return;
  updateActiveLayout(addTopRegion(cloneLayout()));
};
const removeSelected = () => {
  parked.clearUndo();
  const p = selectedPath.value;
  if (!p) return;
  updateActiveLayout(removeRegionAtPath(cloneLayout(), p));
  selectedRegionId.value = null;
};
const toggleSplitSelected = () => {
  parked.clearUndo();
  const p = selectedPath.value;
  if (!p) return;
  const node = getNodeAtPath(activeScreen.value.layout, p);
  if (!node) return;
  updateActiveLayout(
    node.split ? unsplitRegionAtPath(cloneLayout(), p) : splitRegionAtPath(cloneLayout(), p)
  );
};
const toggleSubDirSelected = () => {
  parked.clearUndo();
  const p = selectedPath.value;
  if (!p) return;
  const node = getNodeAtPath(activeScreen.value.layout, p);
  if (!node) return;
  // Owner is the node itself if split, otherwise its parent.
  const ownerPath = node.split ? p : p.slice(0, -1);
  const owner = getNodeAtPath(activeScreen.value.layout, ownerPath);
  if (!owner?.split) return;
  const cur = getSplitDirection(owner.split, layoutDir.value);
  updateActiveLayout(
    setSplitDirectionAtPath(cloneLayout(), ownerPath, cur === "column" ? "row" : "column")
  );
};
const addSubToSelected = () => {
  parked.clearUndo();
  const p = selectedPath.value;
  if (!p) return;
  const node = getNodeAtPath(activeScreen.value.layout, p);
  if (!node) return;
  const ownerPath = node.split ? p : p.slice(0, -1);
  updateActiveLayout(addSubRegionAtPath(cloneLayout(), ownerPath));
};
// "Turn on" for a plugin the picker listed as turned off: switch it on, then
// reload services so its instances become pickable.
const enableServicePlugin = async pluginId => {
  const outcome = await webServicesStore.turnOnPlugin(pluginId, togglePlugin);
  if (!outcome.ok) {
    useNotificationsStore().notify({
      severity: "error",
      eyebrow: "Turn on",
      message: outcome.message,
    });
  }
};
/* --- Shows: a region keeps its settings per kind, with Undo --- */
// Whether the latest change of kind brought remembered settings back.
const restoredSettings = ref(false);
const showsNote = computed(() => {
  const region = selectedRegion.value;
  const before = region && parked.undoFor(activeScreenId.value, region.id);
  if (!before) return "";
  return restoredSettings.value
    ? `${regionName(region)} settings are back.`
    : `${regionName(before)} settings were reset.`;
});
// Another selection or page ends the offer to undo; so does any other edit.
watch([selectedRegionId, activeScreenId], () => parked.clearUndo());

const setSelectedContent = content => {
  const p = selectedPath.value;
  if (p) updateActiveLayout(setRegionContentAtPath(cloneLayout(), p, content));
};
const setSelectedComponent = option => {
  const region = selectedRegion.value;
  if (!region) return;
  const { kind } = option;
  const picked = option.instanceIds || [];
  const sameKind = kind === region.kind;
  // Picking what the region already shows changes nothing.
  if (sameKind && (kind !== "service" || picked[0] === region.instanceIds?.[0])) return;
  parked.clearUndo();
  let remembered = null;
  if (!sameKind) {
    remembered = parked.take(activeScreenId.value, region.id, kind);
    parked.park(activeScreenId.value, region);
    restoredSettings.value = !!remembered;
  }
  // An app is the one just picked; a calendar or photos comes back with its sources.
  const instanceIds = kind !== "service" && remembered ? remembered.instanceIds : picked;
  setSelectedContent({
    kind,
    serviceId: kind === "service" ? instanceIds[0] || null : null,
    instanceIds,
    view: remembered?.view,
  });
};
const undoShows = () => {
  const region = selectedRegion.value;
  const before = region && parked.undoFor(activeScreenId.value, region.id);
  if (!before) return;
  parked.park(activeScreenId.value, region);
  parked.clearUndo();
  setSelectedContent(before);
};
const toggleSelectedSource = (sourceId, checked) => {
  parked.clearUndo();
  const p = selectedPath.value;
  if (!p) return;
  const node = getNodeAtPath(activeScreen.value.layout, p);
  if (!node || node.kind === "service") return;
  const cur = new Set(node.instanceIds || []);
  if (checked) cur.add(sourceId);
  else cur.delete(sourceId);
  updateActiveLayout(
    setRegionContentAtPath(cloneLayout(), p, { kind: node.kind, instanceIds: [...cur] })
  );
};
const clearSelectedSources = () => {
  parked.clearUndo();
  const p = selectedPath.value;
  if (!p) return;
  const node = getNodeAtPath(activeScreen.value.layout, p);
  if (!node) return;
  updateActiveLayout(
    setRegionContentAtPath(cloneLayout(), p, { kind: node.kind, instanceIds: [] })
  );
};
const patchSelectedView = patch => {
  parked.clearUndo();
  const region = selectedRegion.value;
  if (!region) return;
  emitScreens(
    setRegionView(JSON.parse(JSON.stringify(screens.value)), region.id, patch, activeScreenId.value)
  );
};

/* --- swap --- */
const swapHighlightId = ref(null);
const swapStatus = ref("");

// getServiceById answers a missing id with the current service, so ask only with one.
const regionName = region =>
  (region.kind === "service" &&
    region.serviceId &&
    webServicesStore.getServiceById(region.serviceId)?.name) ||
  regionLabel(region);
const regionIcon = kind =>
  kind === "calendar" ? mdiCalendarBlankOutline : kind === "photos" ? mdiImageOutline : mdiWeb;

// What each face in the preview is called.
const regionNames = computed(() =>
  Object.fromEntries(
    getLeafRegions(activeScreen.value.layout).map(leaf => [leaf.id, regionName(leaf)])
  )
);

// "Calendar · Family · top left". Labels are numbered over the whole page, so a
// region keeps its name whichever one is selected.
const leafLabels = computed(() => {
  const layout = activeScreen.value.layout;
  const positions = describeLeafPositions(layout, orientation.value);
  const leaves = getLeafRegions(layout).map(leaf => {
    const ids = leaf.instanceIds || [];
    const source =
      leaf.kind !== "service" && ids.length === 1
        ? sourceOptionsFor(leaf.kind).find(option => option.id === ids[0])?.name
        : "";
    // The place is what finds the row in the preview: it wraps as one.
    const place = positions.get(leaf.id)?.replaceAll(" ", "\u00a0");
    const label = [regionName(leaf), source, place].filter(Boolean).join(" · ");
    return { id: leaf.id, label, icon: regionIcon(leaf.kind) };
  });
  return leaves.map(leaf => {
    const same = leaves.filter(other => other.label === leaf.label);
    return same.length > 1
      ? { ...leaf, label: `${leaf.label} (${same.indexOf(leaf) + 1} of ${same.length})` }
      : leaf;
  });
});
const swapTargets = computed(() =>
  leafLabels.value.filter(leaf => leaf.id !== selectedRegionId.value)
);

// Both ids are looked up now: a save from elsewhere may have removed either.
const swapRegions = async (idA, idB) => {
  const layout = activeScreen.value.layout;
  const pathA = getPathById(layout, idA);
  const pathB = getPathById(layout, idB);
  const next = swapLeavesAtPaths(layout, pathA, pathB);
  if (next === layout) return;
  parked.clearUndo();
  const nameA = regionName(getNodeAtPath(layout, pathA));
  const nameB = regionName(getNodeAtPath(layout, pathB));
  updateActiveLayout(next);
  // Set directly: selectRegion would toggle it off.
  selectedRegionId.value = idA;
  // Emptied first, so the same sentence is read again.
  swapStatus.value = "";
  await nextTick();
  swapStatus.value =
    nameA === nameB ? `Swapped the two ${nameA} regions.` : `Swapped ${nameA} and ${nameB}.`;
};

/* --- clock bar --- */
const setClockEnabled = enabled => {
  const cur = activeScreen.value.clockBar || {};
  patchActiveScreen({ clockBar: { ...cur, enabled } });
};
const setClockPosition = position => {
  const update = computeClockBarPositionUpdate(activeScreen.value, position, globalClock.value);
  if (!update) return;
  if (update.clear) return clearClock();
  const cur = activeScreen.value.clockBar || {};
  const merged = { ...cur, ...update.patch };
  Object.keys(merged).forEach(k => merged[k] == null && delete merged[k]);
  patchActiveScreen({ clockBar: Object.keys(merged).length ? merged : null });
};
const clearClock = () => patchActiveScreen({ clockBar: null });

/* --- clock bar drag-to-reposition (HTML5 DnD; keyboard users use the rail's
   Position picker, which enumerates every gap) --- */
const clockDrag = ref(false);
// HTML5 drag is not available to touch, and the compact/phone stage has no
// room for drop zones. Everywhere else Position in the inspector moves it.
const clockDraggable = computed(() => !coarsePointer.value && sizeClass.value === "wide");
const clockTitle = computed(() =>
  clockDraggable.value ? "Drag to reposition the clock bar" : "Tap to change the clock bar"
);
const clockAria = computed(() =>
  clockDraggable.value
    ? `${previewClock.value} — clock bar, drag to reposition`
    : `${previewClock.value} — clock bar, tap to change its position`
);
const beginClockDrag = event => {
  if (!clockDraggable.value) return;
  clockDrag.value = true;
  if (event?.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    // Firefox refuses to start a drag unless data is set.
    event.dataTransfer.setData("text/plain", "clock-bar");
  }
};
const endClockDrag = () => {
  clockDrag.value = false;
};
const dropClock = position => {
  setClockPosition(position);
  clockDrag.value = false;
};

/* --- resize --- */
// Unified handler for both top-level and nested resizers.
// Top-level resizers call this with containerId = null and el = the .sre-regions element.
// Nested resizers (from RegionNode) call via the @resize event with containerId = the
// split node's id and el = the RegionNode's containerEl (the .sre-subsplit div).
const onNodeResize = ({ containerId, firstIndex, event, direction, el }) => {
  if (event) event.preventDefault();
  const rect = el?.getBoundingClientRect();
  if (!rect) return;
  const containerPath = containerId ? getPathById(activeScreen.value.layout, containerId) : [];
  dragState.value = { containerPath, firstIndex, direction, rect };
  window.addEventListener("pointermove", onResizeMove);
  window.addEventListener("pointerup", stopResize, { once: true });
};
const startResize = (firstIndex, event) => {
  event.preventDefault();
  const el = regionsEl.value;
  if (!el) return;
  onNodeResize({ containerId: null, firstIndex, event: null, direction: layoutDir.value, el });
};
const onResizeMove = event => {
  const s = dragState.value;
  if (!s) return;
  const isColumn = s.direction === "column";
  const offset = isColumn ? event.clientY - s.rect.top : event.clientX - s.rect.left;
  const axis = isColumn ? s.rect.height : s.rect.width;
  // Compute the cumulative size of regions before firstIndex in the container.
  const containerRegions =
    s.containerPath.length === 0
      ? activeScreen.value.layout.regions
      : (getNodeAtPath(activeScreen.value.layout, s.containerPath)?.split?.regions ?? []);
  const prev = containerRegions.slice(0, s.firstIndex).reduce((a, r) => a + r.size, 0);
  const nextSize = (offset / axis) * 100 - prev;
  updateActiveLayout(resizePairAtPath(cloneLayout(), s.containerPath, s.firstIndex, nextSize));
};
const stopResize = () => {
  dragState.value = null;
  window.removeEventListener("pointermove", onResizeMove);
};

const setPreviewScreen = id => {
  previewScreenId.value = id;
  showItError.value = "";
  shownOnError.value = "";
  addedNotice.value = null;
  if (id === ANY_BROWSER) anyBrowserOrientation.value = orientationConfig.value;
};
// Add the active page to the previewed screen's allowlist (GET, merge, PUT).
// No allowlist means it already shows every page, so there is nothing to save.
const showItOnScreen = async () => {
  const kiosk = previewKiosk.value;
  if (!kiosk) return;
  showItBusy.value = true;
  showItError.value = "";
  try {
    const fresh = await kiosksStore.fetchOverrides(kiosk.id);
    const next = { ...fresh };
    const available = effectiveAvailablePages(fresh, configValue.value, screens.value.screens);
    if (available.includes(activeScreenId.value)) {
      // It already shows this page: only the local copy was stale.
      kiosksStore.setKioskOverrides(kiosk.id, next);
      return;
    }
    next.availableScreens = [...available, activeScreenId.value];
    await kiosksStore.saveOverrides(kiosk.id, next);
    kiosksStore.setKioskOverrides(kiosk.id, next);
  } catch (err) {
    logError("[ScreenRegionEditor]", "Failed to assign page to screen:", err);
    showItError.value = `Couldn't update ${previewScreenName.value}. Try again.`;
  } finally {
    showItBusy.value = false;
  }
};

/* --- opening: on a kiosk → that screen; from Edit pages → that screen --- */
const applyInitialPreview = () => {
  setPreviewScreen(props.initialPreviewKiosk || getKioskId() || ANY_BROWSER);
};
watch(
  () => props.open,
  async open => {
    if (open) {
      applyInitialPreview();
      await nextTick();
      startObserving();
    } else {
      stopObserving();
      resetLayout();
      sheetOpen.value = false;
      clockDesignOpen.value = false;
      swapStatus.value = "";
      parked.clearAll();
    }
  }
);

/* keep selection valid when screen changes */
watch(activeScreenId, () => {
  swapStatus.value = "";
  if (pendingRegionId.value) {
    const id = pendingRegionId.value;
    pendingRegionId.value = null;
    selectDeepLinkedRegion(id);
    return;
  }
  selectedRegionId.value = null;
  clockSelected.value = false;
});
// Leaving the phone layout closes the sheet; it only exists there.
watch(isPhone, phone => {
  if (!phone) sheetOpen.value = false;
  else if (selectedRegionId.value) sheetOpen.value = true;
});

// The clock-bar stand-in shows the real time in the dashboard's format, not a
// frozen sample (F8). Minute resolution is plenty for a preview.
const configStore = useConfigStore();
const now = ref(new Date());
let clockTimer = null;
const previewTime = computed(() =>
  now.value.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: configStore.timeFormat === "12h",
  })
);
const previewClock = computed(
  () => `${previewTime.value} · ${now.value.toLocaleDateString([], { weekday: "short" })}`
);

onMounted(async () => {
  if (props.open) {
    applyInitialPreview();
    startObserving();
  }
  clockTimer = setInterval(() => (now.value = new Date()), 30000);
  if (webServicesStore.services.length === 0 && !webServicesStore.loading)
    webServicesStore.fetchServices();
  void webServicesStore.loadDisabledPlugins();
  if (calendarStore.sources.length === 0 && !calendarStore.loading) calendarStore.fetchSources();
  if (plugins.value.length === 0 && !loadingPlugins.value) loadPlugins();
  if (kiosksStore.kiosks.length === 0) kiosksStore.loadKiosks();
});
onUnmounted(() => {
  window.removeEventListener("pointermove", onResizeMove);
  window.removeEventListener("pointermove", onSheetDragMove);
  stopObserving();
  clearInterval(clockTimer);
});
</script>

<style scoped>
/* The shell (surface, border, radius, elevation, header, Escape, focus trap and
   the OSK layer) comes from ui/Dialog size="full"; the editor fills its body. */
.sre-swap-status {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.sre-root {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.sre-context {
  display: flex;
  align-items: center;
  gap: var(--gap-3);
  padding: 0 var(--gap-3);
  border-bottom: 1px solid var(--line);
  background: var(--bg-1);
}
/* ui/Tabs owns the row's one-line look, underline, scrolling and edge fades;
   the editor only gives it the width left beside Preview on. */
.sre-tabs {
  flex: 1 1 auto;
  min-width: 0;
}
.sre-preview-as {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: var(--gap-2);
  font-size: var(--text-meta);
  color: var(--ink-2);
}
.sre-preview-label {
  color: var(--ink-3);
}
.sre-body {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: 1fr 340px;
  min-height: 0;
}

/* Place mode banner: the stage is a chooser while this is up. */
.sre-place {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--gap-4);
  padding: var(--gap-3) var(--gap-5);
  background: color-mix(in srgb, var(--focus) 14%, var(--bg-1));
  border-top: 1px solid var(--focus-edge, var(--line));
  border-bottom: 1px solid var(--focus-edge, var(--line));
}
.sre-place__text {
  flex: 1 1 auto;
  color: var(--ink);
}
.sre-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--gap-5);
  overflow: hidden;
  background: radial-gradient(
    120% 120% at 50% 8%,
    var(--bg-0),
    color-mix(in srgb, var(--bg-0) 60%, var(--device-shade) 6%)
  );
}
.sre-stage-tag {
  position: absolute;
  top: var(--gap-4);
  left: var(--gap-5);
  display: flex;
  align-items: center;
  gap: var(--gap-1);
  font-size: var(--text-caption);
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--ink-3);
}
.sre-stage-tag .dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-round);
  background: var(--ok);
}
.sre-mismatch {
  position: absolute;
  top: var(--gap-4);
  left: 50%;
  transform: translateX(-50%);
  z-index: var(--z-raised);
  max-width: 78%;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--gap-2);
  background: color-mix(in srgb, var(--warn) 16%, var(--bg-1));
  border: 1px solid color-mix(in srgb, var(--warn) 50%, transparent);
  padding: var(--gap-2) var(--gap-3);
  border-radius: var(--radius-card);
}
.sre-mismatch__text {
  flex: 0 1 auto;
  min-width: 0;
  color: var(--ink);
}
.sre-mismatch__btn {
  flex: 0 0 auto;
}
.sre-mismatch__error {
  width: 100%;
  justify-content: center;
  text-align: center;
}
.sre-preview-note {
  position: absolute;
  bottom: var(--gap-4);
  left: 50%;
  transform: translateX(-50%);
  max-width: 90%;
}

.sre-device-wrap {
  transition: transform var(--dur) var(--ease);
}
.sre-stage-focus {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--gap-3);
  min-width: 0;
}
.sre-device-wrap.dimmed {
  opacity: 0.45;
  filter: saturate(0.6);
}
.sre-device {
  position: relative;
  padding: 12px;
  border-radius: var(--radius-panel);
  background: linear-gradient(160deg, var(--device-bezel-a), var(--device-bezel-b));
  box-shadow:
    var(--elev-2),
    inset 0 1px 0 var(--device-highlight);
  transition:
    width var(--dur) var(--ease),
    height var(--dur) var(--ease);
}
.sre-screen {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  gap: 2px;
  padding: 3px;
  border-radius: var(--radius-control);
  background: var(--device-screen);
  box-shadow:
    inset 0 0 0 1px var(--device-highlight-soft),
    inset 0 0 22px var(--device-inset);
}
.sre-regions {
  display: flex;
  flex: 1 1 auto;
  gap: 2px;
  min-width: 0;
  min-height: 0;
}
.sre-regions.dir-row {
  flex-direction: row;
}
.sre-regions.dir-column {
  flex-direction: column;
}

.sre-resizer {
  position: relative;
  flex: 0 0 6px;
  align-self: stretch;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  background: transparent;
  padding: 0;
  touch-action: none;
}
.sre-resizer.col {
  cursor: col-resize;
}
.sre-resizer.row {
  cursor: row-resize;
  width: 100%;
  flex-basis: 6px;
}
.sre-resizer .grip {
  width: 4px;
  height: 34px;
  border-radius: var(--radius-round);
  background: color-mix(in srgb, var(--focus) 55%, transparent);
}
.sre-resizer.row .grip {
  width: 34px;
  height: 4px;
}
.sre-resizer:hover .grip,
.sre-resizer:focus-visible .grip {
  background: var(--focus);
}
.sre-resizer .pill {
  position: absolute;
  top: -26px;
  left: 50%;
  transform: translateX(-50%);
  font-size: var(--text-caption);
  font-family: var(--font-data);
  font-variant-numeric: tabular-nums;
  color: var(--bg-1);
  background: var(--ink);
  padding: 0.12rem 0.4rem;
  border-radius: var(--radius-round);
  opacity: 0;
  white-space: nowrap;
  pointer-events: none;
}
.sre-resizer:hover .pill {
  opacity: 1;
}

.sre-clockbar {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  background: color-mix(in srgb, var(--focus) 14%, var(--bg-1));
  color: var(--focus-text);
  border: 1px solid color-mix(in srgb, var(--focus) 30%, transparent);
  border-radius: var(--radius-control);
  font-size: var(--text-caption);
  font-variant-numeric: tabular-nums;
}
.sre-clockbar.h {
  width: 100%;
  height: 22px;
}
.sre-clockbar.v {
  width: 26px;
  align-self: stretch;
  writing-mode: vertical-rl;
}
.sre-clockbar.drag {
  cursor: grab;
  gap: 3px;
}
.sre-clockbar.drag:active {
  cursor: grabbing;
}
.sre-clock-grip {
  opacity: 0.55;
  letter-spacing: -1px;
}

/* --- clock bar drop zones (visible only while dragging) --- */
.sre-drop {
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-control);
  background: color-mix(in srgb, var(--focus) 9%, transparent);
  border: 1px dashed color-mix(in srgb, var(--focus) 50%, transparent);
  color: var(--focus-text);
  font-size: var(--text-caption);
  font-weight: var(--weight-title);
  transition:
    background var(--dur-fast) var(--ease),
    border-color var(--dur-fast) var(--ease);
}
.sre-drop > span {
  pointer-events: none;
  opacity: 0.8;
}
.sre-drop:hover {
  background: color-mix(in srgb, var(--focus) 28%, transparent);
  border-style: solid;
  border-color: var(--focus);
}
.sre-drop.perim {
  position: absolute;
  z-index: var(--z-raised);
}
.sre-drop.perim.top {
  top: 3px;
  left: 3px;
  right: 3px;
  height: 24px;
}
.sre-drop.perim.bottom {
  bottom: 3px;
  left: 3px;
  right: 3px;
  height: 24px;
}
.sre-drop.perim.left {
  top: 3px;
  bottom: 3px;
  left: 3px;
  width: 26px;
}
.sre-drop.perim.right {
  top: 3px;
  bottom: 3px;
  right: 3px;
  width: 26px;
}
.sre-drop.perim.left > span,
.sre-drop.perim.right > span {
  writing-mode: vertical-rl;
}
.sre-drop.gap {
  flex: 0 0 24px;
  align-self: stretch;
  z-index: var(--z-raised);
}
.sre-drop-plus {
  font-size: var(--text-caption);
  font-weight: var(--weight-title);
}

.sre-rail {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--line);
  background: var(--bg-0);
  overflow: hidden;
}
.sre-rail-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}

/* --- size classes (§1) ----------------------------------------------------
   The class comes from the measured modal, never a viewport media query, so a
   kiosk whose on-screen keyboard shrinks the dialog re-evaluates it too. */
.sre-root.size-compact .sre-body {
  grid-template-columns: 1fr 280px;
}
/* The orientation badge moves under the device as a caption in Compact. */
.sre-root.size-compact .sre-orient-badge,
.sre-root.size-phone .sre-orient-badge {
  display: none;
}
.sre-orient-caption {
  margin-top: var(--gap-3);
  font-variant-numeric: tabular-nums;
}
.sre-stage-caption {
  margin: var(--gap-2) 0 0;
  max-width: 44rem;
  font-size: var(--text-caption);
  color: var(--ink-3);
  text-align: center;
}

/* Phone: one column, the inspector becomes a bottom sheet (§3). */
.sre-root.size-phone .sre-context {
  flex-direction: column;
  align-items: stretch;
  gap: var(--gap-2);
  padding: var(--gap-2) var(--gap-3);
}
.sre-root.size-phone .sre-preview-as {
  margin-left: 0;
  width: 100%;
  flex-wrap: wrap;
}
.sre-root.size-phone .sre-preview-label {
  white-space: nowrap;
}
.sre-root.size-phone .sre-body {
  position: relative;
  display: block;
  flex: 1 1 auto;
  min-height: 0;
  --sre-sheet-height: 64px;
}
.sre-root.size-phone .sre-body.is-sheet-open {
  --sre-sheet-height: 65%;
}
.sre-root.size-phone .sre-stage {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: var(--sre-sheet-height);
  padding: var(--gap-3);
}
.sre-root.size-phone .sre-stage-tag {
  top: var(--gap-3);
  left: var(--gap-3);
}
.sre-root.size-phone .sre-preview-note {
  display: none;
}
/* The mismatch banner stacks its button under the text. */
.sre-root.size-phone .sre-mismatch {
  flex-direction: column;
  max-width: 92%;
  top: var(--gap-2);
}
.sre-root.size-phone .sre-mismatch__btn {
  width: 100%;
}

/* The rail turns into the sheet: peek 64px, open 65% of the stage height. */
.sre-rail.is-sheet {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: var(--z-raised);
  height: 64px;
  border-left: 0;
  border-top: 1px solid var(--line);
  border-radius: var(--radius-panel) var(--radius-panel) 0 0;
  background: var(--bg-1);
  box-shadow: var(--elev-2);
  transition: height var(--dur) var(--ease);
}
.sre-rail.is-sheet.is-open {
  height: 65%;
}
.sre-rail.is-sheet.no-motion {
  transition: none;
}
.sre-sheet-peek {
  flex: 0 0 64px;
  height: 64px;
  display: flex;
  align-items: center;
  gap: var(--gap-3);
  padding: 0 var(--gap-3);
  cursor: pointer;
  touch-action: none;
}
.sre-sheet-handle {
  width: 40px;
  height: 4px;
  flex: 0 0 auto;
  border-radius: var(--radius-round);
  background: var(--line);
  cursor: grab;
}
.sre-sheet-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-label);
  font-weight: var(--weight-title);
  color: var(--ink);
}
.sre-rail.is-sheet .sre-rail-scroll {
  min-height: 0;
}

/* Region labels shrink under 320px (§2). */
.sre-device.is-narrow :deep(.sre-region-name) {
  font-size: var(--text-meta);
}

/* Coarse pointer: bigger divider hit areas with the same 4x34 grip (§4). */
.sre-root.is-coarse .sre-resizer {
  flex: 0 0 28px;
}

.sre-sheet-peek:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.sre-resizer:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
</style>
