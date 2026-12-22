<template>
  <Dialog
    :model-value="open"
    size="full"
    :bleed="sizeClass !== 'wide'"
    label="Clock bar"
    close-label="Close clock bar editor"
    scrim-blur
    @close="$emit('close')"
  >
    <template #title>Clock bar</template>
    <template v-if="sizeClass === 'wide'" #subtitle>
      Drag the parts, or use the inspector · every change saves live
    </template>

    <div
      ref="modalEl"
      class="cbe-root"
      :class="[`size-${sizeClass}`, { 'is-coarse': coarsePointer }]"
    >
      <div class="cbe-context">
        <SegmentedControl
          :model-value="shape"
          :options="[
            { value: 'horizontal', label: 'Top / bottom bar' },
            { value: 'vertical', label: 'Side bar' },
          ]"
          aria-label="Bar shape"
          @update:model-value="setShape"
        />
        <div class="cbe-preview-as">
          <span class="cbe-preview-label">Previewing on</span>
          <SelectPill
            :model-value="previewScreenId"
            :options="screenOptions"
            aria-label="Preview on screen"
            @update:model-value="setPreviewScreen"
          />
          <SegmentedControl
            v-if="previewScreenId === ANY_BROWSER"
            :model-value="anyBrowserOrientation"
            :options="[
              { value: 'landscape', label: 'Landscape' },
              { value: 'portrait', label: 'Portrait' },
            ]"
            aria-label="Preview orientation"
            @update:model-value="value => (anyBrowserOrientation = value)"
          />
          <Tag v-else>{{ orientationBadge }}</Tag>
        </div>
        <div class="cbe-context-actions">
          <Button size="sm" data-test="clock-bar-reset" @click="confirmReset = true">
            Reset to default
          </Button>
          <Button variant="primary" size="sm" data-test="clock-bar-done" @click="$emit('close')">
            Done
          </Button>
        </div>
      </div>

      <div class="cbe-body" :class="{ 'is-sheet-open': isPhone && sheetOpen }">
        <div
          ref="stageEl"
          class="cbe-stage"
          :class="[
            dragState?.dragging ? 'is-dragging' : '',
            dropTarget?.zone ? `drop-${dropTarget.zone}` : '',
          ]"
          :style="sheetCover ? { paddingBottom: `${sheetCover}px` } : null"
          @pointerdown="startDrag"
        >
          <!-- What the previewed bar leaves out, or on a side bar what its list
               has to be scrolled to, named next to the bar so it is in view
               without scrolling (CLV-514, calvin-p2g5). -->
          <div v-if="leftOut.length" class="cbe-unfit" data-test="clock-bar-unfit">
            <span class="cbe-unfit-title">{{
              shape === "vertical" ? "Out of view until you scroll:" : "Left out of this bar:"
            }}</span>
            <button
              v-for="entry in leftOut"
              :key="entry.partId"
              type="button"
              class="cbe-unfit-chip"
              :class="{ 'is-selected': selectedPart === entry.partId }"
              :data-part-id="entry.partId"
              :aria-label="`${labelFor(entry.partId)}. ${entry.why}`"
              :aria-pressed="selectedPart === entry.partId ? 'true' : 'false'"
              @click.stop="selectPart(entry.partId)"
              @keydown.left.prevent="onMovePart({ partId: entry.partId, direction: 'left' })"
              @keydown.right.prevent="onMovePart({ partId: entry.partId, direction: 'right' })"
              @keydown.up.prevent="onMovePart({ partId: entry.partId, direction: 'up' })"
              @keydown.down.prevent="onMovePart({ partId: entry.partId, direction: 'down' })"
            >
              <span class="cbe-unfit-name">{{ labelFor(entry.partId) }}</span>
              <span class="cbe-unfit-why">{{ entry.why }}</span>
            </button>
          </div>

          <div class="cbe-legend" aria-hidden="true">
            <span v-for="zoneKey in zoneKeys" :key="zoneKey" class="cbe-legend-item">
              {{ zoneLabels[zoneKey] }}
            </span>
          </div>

          <div class="cbe-frame" :style="frameStyle">
            <div
              ref="deviceEl"
              class="cbe-device"
              :class="`is-${orientation}`"
              :style="deviceStyle"
            >
              <div class="cbe-page">
                <ClockBarHorizontal
                  v-if="shape === 'horizontal'"
                  position="top"
                  :enabled="true"
                  :always-show="true"
                  :design="resolved.horizontal"
                  :sample="true"
                  :editable="true"
                  :selected-part="selectedPart"
                  :phone-preview="phonePreview"
                  @select-part="selectPart"
                  @move-part="onMovePart"
                  @fit-change="onFitChange"
                />
                <ClockBarVertical
                  v-else
                  position="left"
                  :enabled="true"
                  :always-show="true"
                  :design="resolved.vertical"
                  :sample="true"
                  :editable="true"
                  :selected-part="selectedPart"
                  @select-part="selectPart"
                  @move-part="onMovePart"
                  @fit-change="onFitChange"
                />
                <div class="cbe-page-body" aria-hidden="true" />
              </div>
            </div>
          </div>

          <div
            class="cbe-shelf"
            :class="{ 'is-drop-target': dropTarget?.zone === 'hidden' }"
            data-drop-zone="hidden"
          >
            <span class="cbe-shelf-title"> Not shown: drag here to hide, or drag up to show </span>
            <div class="cbe-shelf-chips">
              <button
                v-for="partId in hiddenParts"
                :key="partId"
                type="button"
                class="cbe-shelf-chip"
                :class="{ 'is-selected': selectedPart === partId }"
                :data-part-id="partId"
                data-zone="hidden"
                @click.stop="selectPart(partId)"
              >
                {{ labelFor(partId) }}
              </button>
              <span v-if="!hiddenParts.length" class="cbe-shelf-empty">
                Every part is on the bar.
              </span>
            </div>
            <span
              v-if="dropTarget?.zone === 'hidden' && selectedPart === 'status'"
              class="cbe-shelf-why"
            >
              Status &amp; menu is always shown, so Settings stays reachable.
            </span>
          </div>

          <div
            v-if="dropLine"
            class="cbe-drop-line"
            :class="{ vertical: dropLine.vertical }"
            :style="dropLineStyle"
          />

          <p class="cbe-sr-only" data-test="clock-bar-announcer" aria-live="polite">
            {{ announcement }}
          </p>

          <div v-if="undoState" class="cbe-toast" role="status" aria-live="polite">
            <span>Reset to the default clock bar.</span>
            <Button variant="link" size="sm" data-test="clock-bar-undo" @click="undoReset">
              Undo
            </Button>
          </div>
        </div>

        <aside
          ref="railEl"
          class="cbe-rail"
          :class="{
            'is-sheet': isPhone,
            'is-open': isPhone && sheetOpen,
            'no-motion': isPhone && reduceMotion,
          }"
          :role="isPhone ? 'region' : null"
          :aria-label="isPhone ? 'Clock bar inspector' : null"
        >
          <div
            v-if="isPhone"
            class="cbe-sheet-peek"
            data-test="clock-bar-sheet-peek"
            @click="sheetOpen = !sheetOpen"
          >
            <span class="cbe-sheet-handle" aria-hidden="true" />
            <span class="cbe-sheet-label">{{ selectedLabel || "Whole bar" }}</span>
            <span class="cbe-sheet-chevron" aria-hidden="true">{{ sheetOpen ? "⌄" : "⌃" }}</span>
          </div>

          <div class="cbe-rail-scroll">
            <template v-if="selectedPart">
              <h3 class="cbe-rail-title">{{ selectedLabel }}</h3>

              <SettingRow
                v-if="selectedPart !== 'status'"
                label="Show"
                description="The same as dragging it on or off the bar."
              >
                <ToggleSwitch
                  :model-value="selectedVisible"
                  :aria-label="`Show ${selectedLabel}`"
                  @update:model-value="setShown"
                />
              </SettingRow>

              <SettingRow label="Zone">
                <SelectPill
                  :model-value="selectedZone"
                  :options="zoneOptions"
                  aria-label="Zone"
                  @update:model-value="setZone"
                />
              </SettingRow>

              <SettingRow label="Order">
                <div class="cbe-order">
                  <Button
                    size="sm"
                    :aria-disabled="!canMoveEarlier ? 'true' : undefined"
                    :aria-label="`Move ${selectedLabel} earlier`"
                    @click="moveEarlier"
                  >
                    Move earlier
                  </Button>
                  <Button
                    size="sm"
                    :aria-disabled="!canMoveLater ? 'true' : undefined"
                    :aria-label="`Move ${selectedLabel} later`"
                    @click="moveLater"
                  >
                    Move later
                  </Button>
                </div>
              </SettingRow>

              <SettingRow v-if="partHasSize" :label="`Size${sizeCustomLabel}`" stacked>
                <template #description v-if="sizeCustom">
                  <InlineNote>
                    This size was set before the editor. Pick a step to leave Custom.
                  </InlineNote>
                </template>
                <div class="cbe-size-row">
                  <SegmentedControl
                    :model-value="sizeCustom ? '' : selectedPartData.size"
                    :options="sizeOptions"
                    :aria-label="`${selectedLabel} size`"
                    @update:model-value="setPartSize"
                  />
                  <Button v-if="sizeCustom" size="sm" @click="resetPartSize">
                    Use {{ nearestStepLabel }}
                  </Button>
                </div>
              </SettingRow>

              <template v-if="selectedPart === 'logo'">
                <InlineNote class="cbe-note">M matches today's wordmark.</InlineNote>
              </template>

              <template v-else-if="selectedPart === 'room'">
                <InlineNote class="cbe-note">
                  Shows this screen's Name; nothing on a browser that isn't a screen.
                </InlineNote>
              </template>

              <template v-else-if="selectedPart === 'pageDots'">
                <InlineNote class="cbe-note">
                  Only shows when the screen has more than one page.
                </InlineNote>
                <InlineNote class="cbe-note">Hidden on phones.</InlineNote>
              </template>

              <template v-else-if="selectedPart === 'time'">
                <SettingRow label="Show seconds" description="Costs a redraw every second.">
                  <ToggleSwitch
                    :model-value="!!selectedPartData.seconds"
                    aria-label="Show seconds"
                    @update:model-value="value => setPartOption('seconds', value)"
                  />
                </SettingRow>
                <SettingRow v-if="shape === 'vertical'" label="Style">
                  <SegmentedControl
                    :model-value="selectedPartData.style || 'upright'"
                    :options="[
                      { value: 'upright', label: 'Upright' },
                      { value: 'stacked', label: 'Stacked digits' },
                    ]"
                    aria-label="Time style"
                    @update:model-value="value => setPartOption('style', value)"
                  />
                </SettingRow>
              </template>

              <template v-else-if="selectedPart === 'date'">
                <SettingRow
                  v-if="shape === 'horizontal'"
                  label="Under the time"
                  description="Was “Two lines”. Only while Date directly follows Time."
                >
                  <ToggleSwitch
                    :model-value="!!selectedPartData.underTime"
                    :disabled="!dateAdjacent"
                    aria-label="Under the time"
                    @update:model-value="value => setPartOption('underTime', value)"
                  />
                </SettingRow>
                <SettingRow v-else label="Style">
                  <SegmentedControl
                    :model-value="selectedPartData.style || 'line'"
                    :options="[
                      { value: 'line', label: 'Line' },
                      { value: 'stacked', label: 'Stacked' },
                    ]"
                    aria-label="Date style"
                    @update:model-value="value => setPartOption('style', value)"
                  />
                </SettingRow>
                <InlineNote v-if="shape === 'horizontal' && !dateAdjacent" class="cbe-note">
                  Put Date right after Time to use Under the time.
                </InlineNote>
                <InlineNote class="cbe-note">Fixed size between regions.</InlineNote>
              </template>

              <template v-else-if="isTile(selectedPart)">
                <SettingRow
                  label="Source settings"
                  description="What this tile shows is set by its plugin."
                >
                  <Button size="sm" @click="openTileSource">Open source settings</Button>
                </SettingRow>
              </template>

              <template v-else-if="selectedPart === 'status'">
                <InlineNote class="cbe-note">
                  Always shown, so Settings stays reachable. Uses the compact cluster on the side
                  bar, wherever it is placed.
                </InlineNote>
              </template>
            </template>

            <h3 class="cbe-rail-title">{{ selectedPart ? "Whole bar" : "Clock bar" }}</h3>

            <SettingRow :label="`Bar height${barHeightCustomLabel}`" stacked>
              <template #description v-if="barHeightCustom">
                <InlineNote>
                  This padding was set before the editor. Pick a step to leave Custom.
                </InlineNote>
              </template>
              <div class="cbe-size-row">
                <SegmentedControl
                  :model-value="barHeightCustom ? '' : shapeDesign.barHeight"
                  :options="[
                    { value: 'slim', label: 'Slim' },
                    { value: 'normal', label: 'Normal' },
                    { value: 'roomy', label: 'Roomy' },
                  ]"
                  aria-label="Bar height"
                  @update:model-value="v => setBarOption('barHeight', v)"
                />
                <Button v-if="barHeightCustom" size="sm" @click="resetBarHeight">
                  Use {{ nearestBarHeightLabel }}
                </Button>
              </div>
            </SettingRow>

            <SettingRow :label="`Tile size${tileSizeCustomLabel}`" stacked>
              <div class="cbe-size-row">
                <SegmentedControl
                  :model-value="tileSizeCustom ? '' : shapeDesign.tileSize"
                  :options="[
                    { value: 's', label: 'S' },
                    { value: 'm', label: 'M' },
                    { value: 'l', label: 'L' },
                  ]"
                  aria-label="Tile size"
                  @update:model-value="v => setBarOption('tileSize', v)"
                />
                <Button v-if="tileSizeCustom" size="sm" @click="resetTileSize">
                  Use {{ nearestTileSizeLabel }}
                </Button>
              </div>
            </SettingRow>

            <InlineNote class="cbe-note">
              Where the bar sits on each page is set in Pages &amp; regions.
              <template #action>
                <Button variant="link" size="sm" @click="openPagesRegions">
                  Open Pages &amp; regions
                </Button>
              </template>
            </InlineNote>
          </div>
        </aside>
      </div>

      <ConfirmModal
        :show="confirmReset"
        title="Reset the clock bar?"
        message="Both bar shapes go back to the default design. Your saved setup can be undone right after."
        confirm-text="Reset"
        danger
        @confirm="resetToDefault"
        @cancel="confirmReset = false"
      />
    </div>
  </Dialog>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useKiosksStore } from "@/stores/kiosks";
import { useWebServicesStore } from "@/stores/webServices";
import { getKioskId } from "@/utils/kioskId";
import { PHONE_MAX_WIDTH } from "@/styles/breakpoints.js";
import { screenLabel } from "@/utils/screenLabel";
import { useEditorLayout } from "@/composables/useEditorLayout";
import Button from "@/components/ui/Button.vue";
import ConfirmModal from "@/components/ui/ConfirmModal.vue";
import Dialog from "@/components/ui/Dialog.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import SegmentedControl from "@/components/ui/SegmentedControl.vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import Tag from "@/components/ui/Tag.vue";
import ToggleSwitch from "@/components/ui/ToggleSwitch.vue";
import ClockBarHorizontal from "@/components/ClockBarHorizontal.vue";
import ClockBarVertical from "@/components/ClockBarVertical.vue";
import {
  CLOCK_BAR_DEFAULT_ZONE,
  CLOCK_BAR_SIZE_TABLES,
  CLOCK_BAR_ZONE_KEYS,
  CLOCK_BAR_ZONE_LABELS,
  buildClockBarDesign,
  clockBarPartSizeOptions,
  defaultClockBarDesign,
  isTilePart,
  partLabel,
  resolveClockBarDesign,
  tileInstanceId,
} from "@/utils/clockBarDesign";

defineOptions({ name: "ClockBarEditor" });

const props = defineProps({
  config: { type: Object, required: true },
  open: { type: Boolean, default: false },
  // The bar shape the caller was looking at (the region editor's panel).
  initialShape: {
    type: String,
    default: null,
    validator: value => value === null || ["horizontal", "vertical"].includes(value),
  },
  initialPreviewKiosk: { type: String, default: null },
});

const emit = defineEmits(["update:config", "close"]);

const ANY_BROWSER = "__global";
const router = useRouter();
const kiosksStore = useKiosksStore();
const webServicesStore = useWebServicesStore();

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

const shape = ref("horizontal");
const selectedPart = ref(null);
const sheetOpen = ref(false);
const confirmReset = ref(false);
const undoState = ref(null);
const previewScreenId = ref(ANY_BROWSER);
const anyBrowserOrientation = ref("landscape");

const zoneKeys = computed(() => CLOCK_BAR_ZONE_KEYS[shape.value]);
const zoneLabels = computed(() => CLOCK_BAR_ZONE_LABELS[shape.value]);

const services = computed(() => webServicesStore.services);
const resolveOptions = () => ({ servicesLoaded: webServicesStore.loaded });
// `services` keeps the flags the draft opened with, so an explicitly shown
// flag-off tile stays explicit at save even when the live list is briefly empty
// or lacks it; live records override them by id (CLV-525). A re-clone keeps the
// previous draft's records for ids the source no longer has.
const clonedShape = (source, previous) => ({
  zones: Object.fromEntries(
    CLOCK_BAR_ZONE_KEYS[source.shape].map(key => [key, [...(source.zones[key] || [])]])
  ),
  hidden: [...(source.hidden || [])],
  parts: JSON.parse(JSON.stringify(source.parts || {})),
  barHeight: source.barHeight,
  tileSize: source.tileSize,
  tiles: [...(source.tiles || [])],
  tileIds: [...(source.tileIds || [])],
  services: { ...(previous?.services || {}), ...(source.services || {}) },
});
const cloneDesign = design => ({
  horizontal: clonedShape(design.horizontal, designState.value?.horizontal),
  vertical: clonedShape(design.vertical, designState.value?.vertical),
});

const designState = ref(null);
// A flag can change while the editor is open: build with the live list, which
// overrides the draft's own records by id, so an explicitly shown flag-off tile
// keeps its id instead of being swallowed by the tiles placeholder (CLV-525).
const buildDraft = () => buildClockBarDesign(designState.value, services.value);
const resolved = computed(() => {
  const design = designState.value ? buildDraft() : null;
  return resolveClockBarDesign(
    { ...props.config, clockBarDesign: design },
    services.value,
    resolveOptions()
  );
});
const shapeDesign = computed(() => resolved.value[shape.value]);
const hiddenParts = computed(() => shapeDesign.value.hidden || []);
const resetDraft = () => {
  hiddenFrom.clear();
  designState.value = cloneDesign(
    resolveClockBarDesign(props.config, services.value, resolveOptions())
  );
  selectedPart.value = null;
  undoState.value = null;
  sheetOpen.value = false;
};

// A draft taken before the plugins had loaded holds the stored `tiles`
// placeholder, which names no tile to move: take it again once they are here.
watch(
  () => webServicesStore.loaded,
  loaded => {
    if (loaded && designState.value) designState.value = cloneDesign(resolved.value);
  }
);

const persist = () => {
  if (!designState.value) return;
  emit("update:config", { clockBarDesign: buildDraft() });
};

const labelFor = partId => partLabel(partId, services.value);
const isTile = partId => isTilePart(partId);

/* --- preview on ---------------------------------------------------------- */
const screenOptions = computed(() => {
  const options = [
    { value: ANY_BROWSER, label: "Browsers & new screens" },
    ...kiosksStore.kiosks.map(kiosk => ({ value: kiosk.id, label: screenLabel(kiosk) })),
  ];
  if (
    previewScreenId.value !== ANY_BROWSER &&
    !options.some(option => option.value === previewScreenId.value)
  ) {
    options.push({ value: previewScreenId.value, label: previewScreenId.value });
  }
  return options;
});
const previewKiosk = computed(
  () => kiosksStore.kiosks.find(kiosk => kiosk.id === previewScreenId.value) || null
);
const orientation = computed(() => {
  if (previewScreenId.value === ANY_BROWSER) return anyBrowserOrientation.value;
  return previewKiosk.value?.overrides?.orientation || props.config.orientation || "landscape";
});
const orientationBadge = computed(() =>
  orientation.value === "portrait" ? "Portrait" : "Landscape"
);

// The bar is drawn at the previewed screen's own width and scaled down to fit
// the stage, so the zones lay out as they do on the screen (spec section 8).
const PREVIEW_WIDTH = { landscape: 800, portrait: 480 };
// A side bar is as tall as its screen: the preview's is held to the wall
// panel's height, so its tiles overflow where the live bar's do (calvin-p2g5).
const PREVIEW_HEIGHT = { landscape: 480, portrait: 800 };
const previewWidth = computed(() => PREVIEW_WIDTH[orientation.value] || PREVIEW_WIDTH.landscape);
// A top or bottom bar this narrow follows the live bar's phone rule.
const phonePreview = computed(
  () => shape.value === "horizontal" && previewWidth.value <= PHONE_MAX_WIDTH
);
// Scaled with a transform, which leaves the layout alone: the bar is laid out
// and fitted at the screen's own size, whatever the editor is shown on (a CSS
// zoom re-lays out the text, and fitted differently). The frame takes the
// scaled box's place, since a transform keeps the unscaled one.
const previewScale = computed(() => {
  const available = stageSize.value.width;
  return available > 0 ? Math.min(1, available / previewWidth.value) : 1;
});
const deviceEl = ref(null);
const deviceHeight = ref(0);
let deviceObserver = null;
watch(deviceEl, element => {
  deviceObserver?.disconnect();
  deviceObserver = null;
  if (!element || typeof ResizeObserver === "undefined") return;
  deviceObserver = new ResizeObserver(() => {
    deviceHeight.value = element.offsetHeight;
  });
  deviceObserver.observe(element);
});
onBeforeUnmount(() => deviceObserver?.disconnect());
const deviceStyle = computed(() => ({
  width: `${previewWidth.value}px`,
  "--cbe-screen-height": `${PREVIEW_HEIGHT[orientation.value] || PREVIEW_HEIGHT.landscape}px`,
  ...(previewScale.value < 1
    ? { transform: `scale(${previewScale.value})`, transformOrigin: "top left" }
    : {}),
}));
const frameStyle = computed(() =>
  previewScale.value < 1 && deviceHeight.value
    ? {
        width: `${previewWidth.value * previewScale.value}px`,
        height: `${deviceHeight.value * previewScale.value}px`,
      }
    : {}
);

const setPreviewScreen = value => {
  previewScreenId.value = value;
};
const setShape = value => {
  shape.value = value;
  selectedPart.value = null;
  sheetOpen.value = false;
};

/* --- left out ------------------------------------------------------------- */
// The preview is the real bar, so it leaves out what the live bar leaves out.
// Its fit pass reports the tiles not drawn whole; each report replaces the last.
const fitTiles = ref([]);
const onFitChange = tiles => {
  fitTiles.value = tiles;
};
// The other shape is another bar, with a report of its own.
watch(shape, () => {
  fitTiles.value = [];
});
const PHONE_HIDDEN_PARTS = ["room", "pageDots"];
const leftOut = computed(() => {
  const byPart = new Map(
    fitTiles.value.map(tile => [
      `tile:${tile.id}`,
      tile.shown
        ? `Shows ${tile.shown} of ${tile.total} at this size`
        : shape.value === "vertical"
          ? "Below the edge at this size"
          : "Doesn't fit at this size",
    ])
  );
  const onBar = zoneKeys.value.flatMap(key => shapeDesign.value.zones[key] || []);
  const unfit = onBar
    .filter(partId => byPart.has(partId))
    .map(partId => ({ partId, why: byPart.get(partId) }));
  const narrow = onBar
    .filter(partId => phonePreview.value && PHONE_HIDDEN_PARTS.includes(partId))
    .map(partId => ({ partId, why: "Hidden on screens this narrow" }));
  return [...unfit, ...narrow];
});

/* --- state edits --------------------------------------------------------- */
const currentShapeState = () => designState.value?.[shape.value];

const DATE = "date";
const TIME = "time";
const DEFAULT_ZONE = computed(() => CLOCK_BAR_DEFAULT_ZONE[shape.value]);

const removeEverywhere = (state, partId) => {
  for (const key of CLOCK_BAR_ZONE_KEYS[shape.value]) {
    state.zones[key] = state.zones[key].filter(entry => entry !== partId);
  }
  state.hidden = state.hidden.filter(entry => entry !== partId);
};

/* Moves are announced (spec section 6): the position is read after the move. */
const announcement = ref("");
const announceMove = partId => {
  const state = currentShapeState();
  if (!state) return;
  const label = labelFor(partId);
  if (state.hidden.includes(partId)) {
    announcement.value = `${label} moved to Not shown.`;
    return;
  }
  const zone = zoneKeys.value.find(key => state.zones[key].includes(partId));
  if (!zone) return;
  const list = state.zones[zone];
  announcement.value = `${label} moved to ${zoneLabels.value[zone]}, ${list.indexOf(partId) + 1} of ${list.length}.`;
};

// Where each hidden part sat: its zone and the parts before it. Showing it again
// puts it back there; at the end of a zone it would be the first to be dropped
// from a crowded bar.
const hiddenFrom = new Map();
const rememberPlace = (state, partId) => {
  const zone = zoneKeys.value.find(key => state.zones[key].includes(partId));
  if (!zone) return;
  const list = state.zones[zone];
  hiddenFrom.set(`${shape.value}:${partId}`, { zone, before: list.slice(0, list.indexOf(partId)) });
};
const rememberedPlace = partId => {
  const place = hiddenFrom.get(`${shape.value}:${partId}`);
  const list = place && currentShapeState()?.zones[place.zone];
  if (!list) return null;
  // After the nearest of its old predecessors still there.
  const previous = [...place.before].reverse().find(id => list.includes(id));
  return { zone: place.zone, index: previous ? list.indexOf(previous) + 1 : 0 };
};

const movePart = (partId, zone, index = null) => {
  const state = currentShapeState();
  if (!state) return;
  if (partId === "status" && zone === "hidden") return;
  if (zone === "hidden") rememberPlace(state, partId);
  removeEverywhere(state, partId);
  if (zone === "hidden") {
    state.hidden.push(partId);
  } else if (state.zones[zone]) {
    const list = state.zones[zone];
    const at = index == null ? list.length : Math.max(0, Math.min(index, list.length));
    list.splice(at, 0, partId);
  }
  persist();
  announceMove(partId);
};

// A side bar's tile picked from the row above may be out of view in its list. A
// finger cannot scroll there (the chips take the drag), so bring it in. Only the
// list moves, never the stage.
const showInSideBar = partId => {
  const chip = stageEl.value?.querySelector(
    `.clock-bar-chip[data-part-id="${CSS.escape(partId)}"]`
  );
  const view = chip?.closest("[data-tile-scroll]");
  if (!view) return;
  const scale = previewScale.value || 1;
  const box = chip.getBoundingClientRect();
  const frame = view.getBoundingClientRect();
  const edge = parseFloat(getComputedStyle(view).scrollPaddingBottom) || 0;
  const past = (box.bottom - frame.bottom) / scale + edge;
  const before = (frame.top - box.top) / scale + edge;
  if (past > 0) view.scrollTop += Math.ceil(past);
  else if (before > 0) view.scrollTop -= Math.ceil(before);
};

const selectPart = partId => {
  selectedPart.value = partId;
  showInSideBar(partId);
  if (isPhone.value) sheetOpen.value = true;
};

// The open sheet covers the bottom of the stage. Give the stage that much more
// to scroll, and scroll until the bar (on the side bar, which is tall, the
// selected part) is above it.
const railEl = ref(null);
const sheetCover = ref(0);
const clearOfSheet = async () => {
  await nextTick();
  sheetCover.value = isPhone.value && sheetOpen.value ? railEl.value?.offsetHeight || 0 : 0;
  if (!sheetCover.value) return;
  await nextTick();
  const stage = stageEl.value;
  const target =
    shape.value === "horizontal"
      ? stage?.querySelector(".clock-bar-horizontal")
      : stage?.querySelector(`.clock-bar-chip[data-part-id="${selectedPart.value}"]`);
  if (!target) return;
  const bottom = stage.getBoundingClientRect().bottom - sheetCover.value;
  const past = target.getBoundingClientRect().bottom - bottom;
  if (past > 0) stage.scrollTop += Math.ceil(past) + 4;
};
watch([sheetOpen, selectedPart, isPhone, () => leftOut.value.length], clearOfSheet, {
  flush: "post",
});

const selectedZone = computed(() => {
  const state = currentShapeState();
  if (!state || !selectedPart.value) return null;
  if (state.hidden.includes(selectedPart.value)) return "hidden";
  return zoneKeys.value.find(key => state.zones[key].includes(selectedPart.value)) || null;
});
const selectedVisible = computed(
  () => selectedZone.value !== "hidden" && selectedZone.value !== null
);
const selectedLabel = computed(() => (selectedPart.value ? labelFor(selectedPart.value) : ""));

const selectedPartData = computed(() => {
  if (!selectedPart.value) return {};
  return shapeDesign.value.parts?.[selectedPart.value] || {};
});
const partHasSize = computed(() => ["logo", "room", "time", "date"].includes(selectedPart.value));
const sizeOptions = computed(() => clockBarPartSizeOptions(selectedPart.value));
const sizeCustom = computed(
  () => partHasSize.value && typeof selectedPartData.value.size === "number"
);
const sizeCustomLabel = computed(() =>
  sizeCustom.value ? ` · Custom (${selectedPartData.value.size} px)` : ""
);
const nearestStep = computed(() => {
  const kind = selectedPart.value;
  const table = CLOCK_BAR_SIZE_TABLES[shape.value]?.[kind];
  if (!table) return "m";
  const px = Number(selectedPartData.value.size) || 0;
  return Object.entries(table).reduce(
    (best, [step, value]) => (Math.abs(value - px) < Math.abs(table[best] - px) ? step : best),
    "m"
  );
});
const nearestStepLabel = computed(
  () => ({ s: "S", m: "M", l: "L", xl: "XL" })[nearestStep.value] || "M"
);

const dateAdjacent = computed(() => {
  const state = currentShapeState();
  if (!state) return false;
  for (const key of zoneKeys.value) {
    const list = state.zones[key];
    const timeIndex = list.indexOf(TIME);
    if (timeIndex >= 0 && list[timeIndex + 1] === DATE) return true;
  }
  return false;
});

const canMoveEarlier = computed(() => {
  if (selectedZone.value === "hidden") return false;
  const state = currentShapeState();
  if (!state) return false;
  const list = state.zones[selectedZone.value] || [];
  const index = list.indexOf(selectedPart.value);
  if (index > 0) return true;
  const zoneIndex = zoneKeys.value.indexOf(selectedZone.value);
  return zoneIndex > 0;
});
const canMoveLater = computed(() => {
  if (selectedZone.value === "hidden") return false;
  const state = currentShapeState();
  if (!state) return false;
  const list = state.zones[selectedZone.value] || [];
  const index = list.indexOf(selectedPart.value);
  if (index >= 0 && index < list.length - 1) return true;
  const zoneIndex = zoneKeys.value.indexOf(selectedZone.value);
  return zoneIndex >= 0 && zoneIndex < zoneKeys.value.length - 1;
});

const zoneOptions = computed(() => {
  const options = zoneKeys.value.map(key => ({ value: key, label: zoneLabels.value[key] }));
  if (selectedPart.value !== "status") options.push({ value: "hidden", label: "Not shown" });
  return options;
});

const setShown = shown => {
  if (!selectedPart.value) return;
  if (shown) showPart(selectedPart.value);
  else movePart(selectedPart.value, "hidden");
};

const showPart = partId => {
  const state = currentShapeState();
  if (!state) return;
  const place = rememberedPlace(partId);
  if (place) {
    movePart(partId, place.zone, place.index);
    return;
  }
  const timeZone = zoneKeys.value.find(key => state.zones[key].includes(TIME));
  const zone = partId === DATE && timeZone ? timeZone : DEFAULT_ZONE.value;
  const list = state.zones[zone];
  const index = partId === DATE && timeZone ? list.indexOf(TIME) + 1 : null;
  movePart(partId, zone, index > 0 ? index : null);
};

const setZone = zone => {
  if (!selectedPart.value) return;
  if (zone === "hidden") {
    if (selectedPart.value !== "status") movePart(selectedPart.value, "hidden");
    return;
  }
  movePart(selectedPart.value, zone);
};

const moveSelected = delta => {
  if (!selectedPart.value || selectedZone.value === "hidden") return;
  const state = currentShapeState();
  const zone = selectedZone.value;
  const list = state.zones[zone];
  const index = list.indexOf(selectedPart.value);
  const target = index + delta;
  if (target >= 0 && target < list.length) {
    list.splice(index, 1);
    list.splice(target, 0, selectedPart.value);
    persist();
    announceMove(selectedPart.value);
    return;
  }
  const zoneIndex = zoneKeys.value.indexOf(zone);
  const nextZone = zoneKeys.value[zoneIndex + delta];
  if (!nextZone) return;
  movePart(selectedPart.value, nextZone, delta < 0 ? 0 : null);
};

// A move the bar cannot make stays focusable (aria-disabled, not disabled), so
// a keyboard user is not thrown off the Order row; the early return makes the
// click a no-op at the end of the bar.
const moveEarlier = () => {
  if (!canMoveEarlier.value) return;
  moveSelected(-1);
};

const moveLater = () => {
  if (!canMoveLater.value) return;
  moveSelected(1);
};

// A keyboard move re-renders the bar; keep the keyboard on the chip it moved
// so the next arrow key still lands on it.
// A tile the bar leaves out has no box there, only its chip above the bar, and
// which of the two it is settles a tick after the move.
const focusChip = async partId => {
  await nextTick();
  await nextTick();
  const chips = [
    ...(stageEl.value?.querySelectorAll(`[data-part-id="${CSS.escape(partId)}"]`) || []),
  ];
  (chips.find(chip => chip.getClientRects().length) || chips[0])?.focus();
};

const onMovePart = ({ partId, direction }) => {
  const earlier = shape.value === "horizontal" ? direction === "left" : direction === "up";
  const later = shape.value === "horizontal" ? direction === "right" : direction === "down";
  if (selectedPart.value !== partId) selectedPart.value = partId;
  if (!earlier && !later) return;
  moveSelected(earlier ? -1 : 1);
  focusChip(partId);
};

const setPartOption = (key, value) => {
  const state = currentShapeState();
  if (!state || !selectedPart.value) return;
  const part = state.parts[selectedPart.value] || {};
  state.parts[selectedPart.value] = { ...part, [key]: value };
  persist();
};

const setPartSize = value => {
  if (!value) return;
  setPartOption("size", value);
};
const resetPartSize = () => setPartOption("size", nearestStep.value);

const setBarOption = (key, value) => {
  const state = currentShapeState();
  if (!state || !value) return;
  state[key] = value;
  persist();
};

const barHeightCustom = computed(() => typeof shapeDesign.value.barHeight === "number");
const barHeightCustomLabel = computed(() =>
  barHeightCustom.value ? ` · Custom (${shapeDesign.value.barHeight} px)` : ""
);
const nearestBarHeightLabel = computed(() => {
  const table = CLOCK_BAR_SIZE_TABLES[shape.value].padding;
  const px = Number(shapeDesign.value.barHeight) || 0;
  const step = Object.entries(table).reduce(
    (best, [name, value]) => (Math.abs(value - px) < Math.abs(table[best] - px) ? name : best),
    "normal"
  );
  return step.charAt(0).toUpperCase() + step.slice(1);
});
const resetBarHeight = () => {
  const table = CLOCK_BAR_SIZE_TABLES[shape.value].padding;
  const px = Number(shapeDesign.value.barHeight) || 0;
  const step = Object.entries(table).reduce(
    (best, [name, value]) => (Math.abs(value - px) < Math.abs(table[best] - px) ? name : best),
    "normal"
  );
  setBarOption("barHeight", step);
};

const tileSizeCustom = computed(() => typeof shapeDesign.value.tileSize === "number");
const tileSizeCustomLabel = computed(() =>
  tileSizeCustom.value ? ` · Custom (${shapeDesign.value.tileSize} px)` : ""
);
const nearestTileSizeLabel = computed(() => {
  const table = CLOCK_BAR_SIZE_TABLES[shape.value].tile;
  const px = Number(shapeDesign.value.tileSize) || 0;
  const step = Object.entries(table).reduce(
    (best, [name, value]) => (Math.abs(value - px) < Math.abs(table[best] - px) ? name : best),
    "m"
  );
  return step.toUpperCase();
});
const resetTileSize = () => {
  const table = CLOCK_BAR_SIZE_TABLES[shape.value].tile;
  const px = Number(shapeDesign.value.tileSize) || 0;
  const step = Object.entries(table).reduce(
    (best, [name, value]) => (Math.abs(value - px) < Math.abs(table[best] - px) ? name : best),
    "m"
  );
  setBarOption("tileSize", step);
};

/* --- reset / undo -------------------------------------------------------- */
let undoTimer = null;
const resetToDefault = () => {
  const previous = designState.value ? buildDraft() : null;
  designState.value = cloneDesign(
    resolveClockBarDesign(
      { clockBarDesign: defaultClockBarDesign() },
      services.value,
      resolveOptions()
    )
  );
  selectedPart.value = null;
  confirmReset.value = false;
  persist();
  undoState.value = { previous };
  if (undoTimer) clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    undoState.value = null;
    undoTimer = null;
  }, 8000);
};
const undoReset = () => {
  if (!undoState.value?.previous) return;
  designState.value = cloneDesign(
    resolveClockBarDesign(
      { ...props.config, clockBarDesign: undoState.value.previous },
      services.value,
      resolveOptions()
    )
  );
  undoState.value = null;
  if (undoTimer) clearTimeout(undoTimer);
  persist();
};

/* --- pointer drag (touch and fine pointers) ----------------------------- */
const dragState = ref(null);
const dropTarget = ref(null);
const dropLine = ref(null);

const dropLineStyle = computed(() =>
  dropLine.value
    ? {
        left: `${dropLine.value.left}px`,
        top: `${dropLine.value.top}px`,
        width: dropLine.value.vertical ? "2px" : `${dropLine.value.width}px`,
        height: dropLine.value.vertical ? `${dropLine.value.height}px` : "2px",
      }
    : null
);

const startDrag = event => {
  if (event.button != null && event.button !== 0) return;
  const element = event.target?.closest?.("[data-part-id]");
  if (!element) return;
  dragState.value = {
    partId: element.dataset.partId,
    startX: event.clientX,
    startY: event.clientY,
    dragging: false,
  };
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", stopDrag);
  window.addEventListener("pointercancel", cancelDrag);
};

const updateDropTarget = event => {
  const element = document.elementFromPoint(event.clientX, event.clientY);
  const zoneEl = element?.closest?.("[data-drop-zone]");
  if (!zoneEl) {
    dropTarget.value = null;
    dropLine.value = null;
    return;
  }
  const zone = zoneEl.dataset.dropZone;
  if (zone === "hidden") {
    dropTarget.value = { zone, index: null };
    dropLine.value = null;
    return;
  }
  const horizontal = shape.value === "horizontal";
  const chips = [...zoneEl.querySelectorAll("[data-part-id]")].filter(
    chip => chip.dataset.partId !== dragState.value?.partId
  );
  const point = horizontal ? event.clientX : event.clientY;
  // A part the bar leaves out has no box: it keeps its place in the order but
  // takes no part in where the pointer is.
  const drawn = chips.filter(chip => chip.getClientRects().length);
  const after = drawn.find(chip => {
    const rect = chip.getBoundingClientRect();
    return point <= (horizontal ? rect.left + rect.width / 2 : rect.top + rect.height / 2);
  });
  const index = after ? chips.indexOf(after) : chips.length;
  dropTarget.value = { zone, index };

  const stageRect = stageEl.value?.getBoundingClientRect() || { left: 0, top: 0 };
  const rootRect = {
    left: stageRect.left - (stageEl.value?.scrollLeft || 0),
    top: stageRect.top - (stageEl.value?.scrollTop || 0),
  };
  const before = after;
  if (before) {
    const rect = before.getBoundingClientRect();
    dropLine.value = horizontal
      ? {
          left: rect.left - rootRect.left - 3,
          top: rect.top - rootRect.top,
          height: rect.height,
          vertical: true,
        }
      : {
          left: rect.left - rootRect.left,
          top: rect.top - rootRect.top - 3,
          width: rect.width,
          vertical: false,
        };
    return;
  }
  const last = drawn[drawn.length - 1];
  if (last) {
    const rect = last.getBoundingClientRect();
    dropLine.value = horizontal
      ? {
          left: rect.right - rootRect.left + 3,
          top: rect.top - rootRect.top,
          height: rect.height,
          vertical: true,
        }
      : {
          left: rect.left - rootRect.left,
          top: rect.bottom - rootRect.top + 3,
          width: rect.width,
          vertical: false,
        };
    return;
  }
  const rect = zoneEl.getBoundingClientRect();
  dropLine.value = horizontal
    ? {
        left: rect.left - rootRect.left + 8,
        top: rect.top - rootRect.top,
        height: rect.height,
        vertical: true,
      }
    : {
        left: rect.left - rootRect.left,
        top: rect.top - rootRect.top + 8,
        width: rect.width,
        vertical: false,
      };
};

const onPointerMove = event => {
  if (!dragState.value) return;
  const dx = event.clientX - dragState.value.startX;
  const dy = event.clientY - dragState.value.startY;
  if (!dragState.value.dragging && Math.hypot(dx, dy) < 6) return;
  dragState.value.dragging = true;
  event.preventDefault();
  updateDropTarget(event);
};

const endDrag = () => {
  window.removeEventListener("pointermove", onPointerMove);
  window.removeEventListener("pointerup", stopDrag);
  window.removeEventListener("pointercancel", cancelDrag);
  dragState.value = null;
  dropTarget.value = null;
  dropLine.value = null;
};

const stopDrag = () => {
  const state = dragState.value;
  const target = dropTarget.value;
  endDrag();
  if (state?.dragging && target) movePart(state.partId, target.zone, target.index);
};

// The system took the pointer (a scroll, a call): that is no drop.
const cancelDrag = () => endDrag();

/* --- links --------------------------------------------------------------- */
const openTileSource = () => {
  const id = tileInstanceId(selectedPart.value);
  emit("close");
  router.push({ path: "/settings", query: { setting: "content-clock-bar", source: id } });
};
const openPagesRegions = () => {
  emit("close");
  router.push({ path: "/settings", query: { setting: "dashboard-regions" } });
};

/* --- open ---------------------------------------------------------------- */
const applyInitialPreview = () => {
  previewScreenId.value = props.initialPreviewKiosk || getKioskId() || ANY_BROWSER;
};
const initialShape = () =>
  props.initialShape || (props.config.clockBarMode === "vertical" ? "vertical" : "horizontal");

watch(
  () => props.open,
  async open => {
    if (open) {
      shape.value = initialShape();
      applyInitialPreview();
      anyBrowserOrientation.value = props.config.orientation || "landscape";
      resetDraft();
      await nextTick();
      startObserving();
    } else {
      stopObserving();
      resetLayout();
      selectedPart.value = null;
      sheetOpen.value = false;
      undoState.value = null;
    }
  },
  { immediate: true }
);

watch(isPhone, phone => {
  if (!phone) sheetOpen.value = false;
});

onMounted(() => {
  if (webServicesStore.services.length === 0 && !webServicesStore.loading) {
    webServicesStore.fetchServices();
  }
  if (kiosksStore.kiosks.length === 0) kiosksStore.loadKiosks();
});
</script>

<style scoped>
.cbe-root {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.cbe-context {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--gap-3);
  padding: var(--panel-pad-y) var(--panel-pad-x);
  border-bottom: 1px solid var(--line);
  background: var(--bg-1);
}

.cbe-preview-as {
  display: flex;
  align-items: center;
  gap: var(--gap-2);
  min-width: 0;
}

.cbe-preview-label {
  color: var(--ink-3);
  font-size: var(--text-meta);
}

.cbe-context-actions {
  display: flex;
  align-items: center;
  gap: var(--gap-2);
  margin-left: auto;
}

.cbe-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
}

.cbe-stage {
  position: relative;
  /* The bar inside is sticky-layered, as on the dashboard; keep that to the
     stage so the phone's inspector sheet stays on top of it (CLV-514). */
  isolation: isolate;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--gap-3);
  min-width: 0;
  min-height: 0;
  padding: var(--panel-pad-y) var(--panel-pad-x);
  overflow: auto;
  background: var(--bg-2);
}

.cbe-legend {
  display: flex;
  gap: var(--gap-3);
  color: var(--ink-3);
  font-size: var(--text-meta);
}

.cbe-legend-item {
  flex: 1;
}

.cbe-frame {
  flex: 0 0 auto;
  margin: 0 auto;
}

.cbe-device {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  min-height: 0;
  margin: 0 auto;
}

.cbe-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-height: 14rem;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--bg-1);
}

.cbe-page :deep(.clock-bar-vertical) {
  max-height: var(--cbe-screen-height);
}

.cbe-device.is-portrait .cbe-page {
  min-height: 28rem;
}

/* A short wall panel keeps the shelf in view: the page placeholder is scenery,
   not a full page preview. */
.size-compact .cbe-page {
  min-height: 0;
}

.size-compact .cbe-page-body {
  min-height: 1.5rem;
}

.size-phone .cbe-page {
  min-height: 10rem;
}

.cbe-page-body {
  flex: 1 1 auto;
  min-height: 8rem;
  background:
    linear-gradient(var(--line-soft), var(--line-soft)) padding-box,
    var(--bg-2);
  opacity: 0.5;
}

.cbe-unfit {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--gap-2);
}

.cbe-unfit-title {
  color: var(--ink-2);
  font-size: var(--text-meta);
}

.cbe-unfit-chip {
  display: flex;
  min-height: var(--touch-target);
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  padding: var(--gap-1) var(--gap-3);
  border: 1px dashed var(--ink-3);
  border-radius: var(--radius-control);
  background: var(--bg-1);
  color: var(--ink-2);
  font-family: var(--font-ui);
  text-align: left;
  cursor: grab;
  touch-action: none;
}

.cbe-unfit-name {
  color: var(--ink);
  font-size: var(--text-body);
}

.cbe-unfit-why {
  font-size: var(--text-meta);
}

.cbe-unfit-chip.is-selected {
  border-color: var(--focus);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--focus) 30%, transparent);
}

.cbe-unfit-chip:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.cbe-shelf {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: var(--gap-2);
  padding: var(--gap-3);
  border: 1px dashed var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-1);
}

.cbe-shelf.is-drop-target {
  border-color: var(--focus);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--focus) 25%, transparent);
}

.cbe-shelf-title {
  color: var(--ink-3);
  font-size: var(--text-meta);
}

.cbe-shelf-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--gap-2);
}

.cbe-shelf-chip {
  min-height: var(--touch-target);
  padding: 0 var(--gap-3);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-2);
  color: var(--ink);
  font-family: var(--font-ui);
  font-size: var(--text-body);
  cursor: grab;
  touch-action: none;
}

.cbe-shelf-chip.is-selected {
  border-color: var(--focus);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--focus) 30%, transparent);
}

.cbe-shelf-empty {
  color: var(--ink-3);
  font-size: var(--text-meta);
}

.cbe-shelf-why {
  color: var(--ink-2);
  font-size: var(--text-meta);
}

.cbe-drop-line {
  position: absolute;
  z-index: var(--z-toast);
  background: var(--focus);
  border-radius: var(--radius-round);
  pointer-events: none;
}

.cbe-stage :deep([data-drop-zone]) {
  transition: background var(--dur);
}

.cbe-stage.is-dragging :deep([data-drop-zone]) {
  background: color-mix(in srgb, var(--focus) 7%, transparent);
}

.cbe-stage.drop-left :deep([data-drop-zone="left"]),
.cbe-stage.drop-center :deep([data-drop-zone="center"]),
.cbe-stage.drop-right :deep([data-drop-zone="right"]),
.cbe-stage.drop-top :deep([data-drop-zone="top"]),
.cbe-stage.drop-middle :deep([data-drop-zone="middle"]),
.cbe-stage.drop-bottom :deep([data-drop-zone="bottom"]) {
  background: color-mix(in srgb, var(--focus) 15%, transparent);
  outline: 1px dashed var(--focus);
}

.cbe-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.cbe-toast {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  gap: var(--gap-3);
  align-self: flex-start;
  padding: var(--gap-2) var(--gap-3);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-1);
  box-shadow: var(--elev-2);
}

.cbe-rail {
  display: flex;
  flex: 0 0 20rem;
  flex-direction: column;
  min-height: 0;
  border-left: 1px solid var(--line);
  background: var(--bg-1);
}

.cbe-rail-scroll {
  overflow: auto;
  padding-bottom: var(--panel-pad-y);
}

.cbe-rail-title {
  margin: 0;
  padding: var(--panel-pad-y) var(--panel-pad-x) var(--gap-2);
  color: var(--ink);
  font-family: var(--font-ui);
  font-size: var(--text-label);
  font-weight: var(--weight-title);
}

.cbe-order,
.cbe-size-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--gap-2);
}

.cbe-note {
  padding: 0 var(--panel-pad-x) var(--gap-3);
}

.cbe-sheet-peek {
  display: flex;
  align-items: center;
  gap: var(--gap-2);
  min-height: var(--touch-target);
  padding: var(--gap-1) var(--panel-pad-x);
  border-bottom: 1px solid var(--line);
  cursor: pointer;
}

.cbe-sheet-handle {
  width: 2.5rem;
  height: 4px;
  border-radius: var(--radius-round);
  background: var(--line);
}

.cbe-sheet-label {
  flex: 1;
  color: var(--ink);
  font-family: var(--font-ui);
  font-size: var(--text-body);
}

.cbe-sheet-chevron {
  color: var(--ink-3);
}

/* Phone: the rail becomes a bottom sheet, like Pages & regions. */
.size-phone .cbe-body {
  position: relative;
}

.size-phone .cbe-rail.is-sheet {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: var(--z-raised);
  max-height: 60%;
  flex: 0 0 auto;
  border-top: 1px solid var(--line);
  border-left: none;
  border-radius: var(--radius-card) var(--radius-card) 0 0;
  box-shadow: var(--elev-2);
  transform: translateY(calc(100% - var(--touch-target) - 4px));
  transition: transform var(--dur) var(--ease);
}

.size-phone .cbe-rail.is-sheet.is-open {
  transform: translateY(0);
}

.size-phone .cbe-rail.is-sheet.no-motion {
  transition: none;
}

/* The left-out list is one line on a phone, so the bar stays above the sheet;
   it scrolls sideways, and the tiles that do not fit come first. */
.size-phone .cbe-unfit {
  flex-wrap: nowrap;
  overflow-x: auto;
  padding: var(--gap-1);
  margin: calc(-1 * var(--gap-1));
}

.size-phone .cbe-unfit > * {
  flex: 0 0 auto;
  white-space: nowrap;
}

.size-phone .cbe-unfit-chip {
  touch-action: pan-x;
}

/* Compact (a short wall panel): stage and inspector side by side, like Pages &
   regions. */
.size-compact .cbe-rail {
  flex: 0 0 280px;
  max-height: none;
  border-top: none;
  border-left: 1px solid var(--line);
}

.size-phone .cbe-stage,
.size-phone .cbe-context {
  padding-right: var(--gap-3);
  padding-left: var(--gap-3);
}

@media (prefers-reduced-motion: reduce) {
  .cbe-rail.is-sheet {
    transition: none;
  }
}
</style>
