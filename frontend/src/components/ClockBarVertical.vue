<template>
  <div
    v-if="shouldShow"
    ref="barEl"
    class="clock-bar-vertical"
    :class="[`position-${position}`]"
    :style="{ padding: barPaddingStyle }"
    role="region"
    aria-label="Clock bar"
  >
    <div
      v-for="zoneKey in zoneKeys"
      :key="zoneKey"
      class="clock-bar-zone"
      :class="[
        `clock-bar-${zoneKey}`,
        {
          'clock-bar-content': zoneKey === 'middle',
          'has-tiles': zoneItems[zoneKey].some(item => item.kind === 'tiles'),
        },
      ]"
      :data-drop-zone="zoneKey"
    >
      <template v-for="item in zoneItems[zoneKey]" :key="itemKey(item)">
        <div v-if="item.kind === 'pair'" class="clock-bar-time-stack">
          <ClockBarPart
            part-id="time"
            :part="partFor('time')"
            :orientation="'vertical'"
            :sample="sample"
            :editable="editable"
            :selected="selectedPart === 'time'"
            :zone="zoneKey"
            :index="zoneMeta(zoneKey, 'time').index"
            :count="zoneMeta(zoneKey, 'time').count"
            :label="partAria('time', zoneKey)"
            :time-data="timeData"
            :compact-date="compactDate"
            @select="$emit('select-part', $event)"
            @move="$emit('move-part', $event)"
          />
          <ClockBarPart
            part-id="date"
            :part="partFor('date')"
            :orientation="'vertical'"
            :sample="sample"
            :editable="editable"
            :selected="selectedPart === 'date'"
            :zone="zoneKey"
            :index="zoneMeta(zoneKey, 'date').index"
            :count="zoneMeta(zoneKey, 'date').count"
            :label="partAria('date', zoneKey)"
            :time-data="timeData"
            :compact-date="compactDate"
            @select="$emit('select-part', $event)"
            @move="$emit('move-part', $event)"
          />
        </div>
        <ClockBarTileList v-else-if="item.kind === 'tiles'" :editable="editable">
          <template v-if="editable">
            <ClockBarPart
              v-for="partId in item.partIds"
              :key="partId"
              :part-id="partId"
              :part="partFor(partId)"
              :orientation="'vertical'"
              :sample="sample"
              editable
              :selected="selectedPart === partId"
              :zone="zoneKey"
              :index="zoneMeta(zoneKey, partId).index"
              :count="zoneMeta(zoneKey, partId).count"
              :label="partAria(partId, zoneKey)"
              @select="$emit('select-part', $event)"
              @move="$emit('move-part', $event)"
            />
          </template>
          <ClockBarPart
            v-else
            part-id="tiles"
            :part="partFor('tiles')"
            :tile-ids="item.ids"
            :orientation="'vertical'"
            :sample="sample"
          />
        </ClockBarTileList>
        <ClockBarPart
          v-else
          :part-id="item.id"
          :part="partFor(item.id)"
          :orientation="'vertical'"
          :sample="sample"
          :editable="editable"
          :selected="selectedPart === item.id"
          :zone="zoneKey"
          :index="zoneMeta(zoneKey, item.id).index"
          :count="zoneMeta(zoneKey, item.id).count"
          :label="partAria(item.id, zoneKey)"
          :time-data="timeData"
          :compact-date="compactDate"
          :room-label="roomLabel"
          :screens="screens"
          :active-screen-id="activeScreenId"
          @select="$emit('select-part', $event)"
          @move="$emit('move-part', $event)"
          @select-screen="activateScreen"
        />
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from "vue";
import { useClockBar } from "../composables/useClockBar";
import { useBarServices } from "../composables/useBarServices";
import { useClockBarFit } from "../composables/useClockBarFit";
import { useConfigStore } from "../stores/config";
import { useWebServicesStore } from "../stores/webServices";
import { useKeyboardActions } from "../composables/useKeyboardActions";
import { getActiveDashboardScreen } from "../utils/layout";
import {
  CLOCK_BAR_TILES,
  CLOCK_BAR_ZONE_LABELS,
  isTilePart,
  partLabel,
  resolveClockBarDesign,
  tileInstanceId,
} from "../utils/clockBarDesign";
import ClockBarPart from "./ClockBarPart.vue";
import ClockBarTileList from "./ClockBarTileList.vue";

defineOptions({
  name: "ClockBarVertical",
});

const props = defineProps({
  position: {
    type: String,
    required: true,
    validator: value => ["left", "right", "between"].includes(value),
  },
  showInNonKiosk: {
    type: Boolean,
    default: false,
  },
  showInKiosk: {
    type: Boolean,
    default: false,
  },
  enabled: {
    type: Boolean,
    default: true,
  },
  alwaysShow: {
    type: Boolean,
    default: false,
  },
  design: {
    type: Object,
    default: null,
  },
  sample: {
    type: Boolean,
    default: false,
  },
  editable: {
    type: Boolean,
    default: false,
  },
  selectedPart: {
    type: String,
    default: null,
  },
});

const emit = defineEmits(["select-part", "move-part", "fit-change"]);

const barEl = ref(null);
useClockBarFit(barEl, tiles => emit("fit-change", tiles));

const configStore = useConfigStore();
const webServicesStore = useWebServicesStore();
const zoneKeys = ["top", "middle", "bottom"];

const bar = computed(
  () =>
    props.design ||
    resolveClockBarDesign(configStore.$state, webServicesStore.services, {
      servicesLoaded: webServicesStore.loaded,
    }).vertical
);

const {
  shouldShow,
  formattedTime,
  compactTimeParts,
  formattedDate,
  compactDateParts,
  barPaddingStyle,
} = useClockBar({
  enabled: () => props.enabled,
  showInKiosk: () => props.showInKiosk,
  showInNonKiosk: () => props.showInNonKiosk,
  alwaysShow: () => props.alwaysShow,
  orientation: () => "vertical",
  design: () => bar.value,
});

useBarServices();

const timeData = computed(() => ({
  formattedTime: formattedTime.value,
  compactTimeParts: compactTimeParts.value,
  formattedDate: formattedDate.value,
  compactDateParts: compactDateParts.value,
}));

const { activateScreen } = useKeyboardActions();
const screensConfig = computed(() => configStore.effectiveDashboardScreens);
const screens = computed(() =>
  props.sample
    ? [
        { id: "sample-kitchen", name: "Kitchen" },
        { id: "sample-patio", name: "Patio" },
      ]
    : screensConfig.value.screens
);
// The dot follows the tap at once (pending target), not the finished patch.
const activeScreenId = computed(
  () => configStore.displayedScreenId ?? getActiveDashboardScreen(screensConfig.value)?.id ?? null
);
const roomLabel = computed(() => (props.sample ? "Kitchen" : ""));
// The side bar draws a non-stacked date vertically when the time is stacked.
const compactDate = computed(() => bar.value.parts?.time?.style === "stacked");

const visiblePartIds = zoneKey =>
  (bar.value.zones?.[zoneKey] || []).filter(
    // "tiles" is the stored placeholder, kept only while services load.
    partId => partId !== CLOCK_BAR_TILES && (partId !== "room" || roomLabel.value)
  );

const zoneItems = computed(() => {
  const result = {};
  for (const zoneKey of zoneKeys) {
    const items = [];
    let tileRun = [];
    let runs = 0;
    const flushTiles = () => {
      if (!tileRun.length) return;
      items.push({
        kind: "tiles",
        id: `tiles:${runs}`,
        partIds: tileRun,
        ids: tileRun.map(tileInstanceId),
      });
      runs += 1;
      tileRun = [];
    };
    for (const partId of visiblePartIds(zoneKey)) {
      if (isTilePart(partId)) {
        tileRun.push(partId);
        continue;
      }
      flushTiles();
      if (partId === "date" && bar.value.parts?.date?.underTime) {
        const previous = items[items.length - 1];
        if (previous?.kind === "part" && previous.id === "time") {
          previous.kind = "pair";
          continue;
        }
      }
      items.push({ kind: "part", id: partId });
    }
    flushTiles();
    result[zoneKey] = items;
  }
  return result;
});

// Keyed by the part so a reorder moves the element instead of remounting it
// (a remount drops keyboard focus). A run of tiles is keyed by its place among
// the zone's runs, so reordering inside it keeps the list and its scroll.
const itemKey = item => item.id;

const zoneMeta = (zoneKey, partId) => {
  const ids = visiblePartIds(zoneKey);
  const index = ids.indexOf(partId);
  return { index: index < 0 ? 0 : index, count: ids.length };
};

const partAria = (partId, zoneKey) => {
  const zoneName = CLOCK_BAR_ZONE_LABELS.vertical[zoneKey] || zoneKey;
  const { index, count } = zoneMeta(zoneKey, partId);
  return `${partLabel(partId, webServicesStore.services)}, in ${zoneName}, ${index + 1} of ${count}`;
};

const partFor = partId => {
  if (partId === "tiles" || isTilePart(partId)) return { sizePx: bar.value.tileSizePx };
  return bar.value.parts?.[partId] || {};
};
</script>

<style scoped>
.clock-bar-vertical {
  height: 100%;
  width: auto;
  /* As wide as its widest part, up to 40% of the screen and never past 18rem:
     the dashboard keeps the larger share on a phone, and a wide screen does not
     spend width on long tile text. Past that the tiles wrap (calvin-p2g5). */
  min-width: 0;
  max-width: min(40%, 18rem);
  background: var(--bg-1);
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--gap-3);
  position: relative;
  /* Above the dashboard stage (--z-raised) so the bar never sits under a
     region's focus glow. */
  z-index: var(--z-sticky);
  user-select: none;
  flex-shrink: 0;
  box-sizing: border-box;
  min-height: 0;
}

.clock-bar-vertical.position-right {
  border-left: 1px solid var(--line);
  border-right: none;
}

.clock-bar-vertical.position-between {
  z-index: var(--z-sticky);
  border: none;
  background: color-mix(in srgb, var(--ink) 5%, transparent);
  border-radius: var(--radius-control);
}

.clock-bar-zone {
  min-width: 0;
}

/* The zones centre their parts, which would let a wide tile run out both sides. */
.clock-bar-zone > :deep(*),
.clock-bar-vertical :deep(.plugin-statusbar-items__row),
.clock-bar-vertical :deep(.status--row) {
  max-width: 100%;
}

.clock-bar-top {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--gap-2);
  flex: 0 0 auto;
}

.clock-bar-middle {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--gap-3);
  min-height: 0;
}

.clock-bar-bottom {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: var(--gap-3);
  min-height: 0;
}

.clock-bar-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--gap-1);
  text-align: center;
}

/* A capped bar wraps a long time or date rather than cutting it. */
.clock-bar-vertical :deep(.clock-time),
.clock-bar-vertical :deep(.clock-date:not(.compact-date)) {
  max-width: 100%;
  white-space: normal;
  text-align: center;
}

/* A zone with tiles gives way to the bar's height, and in it only the tiles do:
   they scroll (ClockBarTileList), the time, date and menu stay where they are
   (calvin-p2g5). The zone itself never clips, so no focus ring is cut. */
.clock-bar-zone.has-tiles {
  flex-shrink: 1;
  min-height: 0;
}

.clock-bar-middle:not(.has-tiles) {
  flex-shrink: 0;
}

.clock-bar-zone > :deep(*:not(.clock-bar-tiles)) {
  flex-shrink: 0;
}

/* An editor chip is as tall as what it holds, so the preview fits the tiles the
   live bar fits; the rest of its touch height hangs over the gaps. */
.clock-bar-vertical :deep(.clock-bar-chip) {
  position: relative;
  min-height: 0;
  padding: 0;
}

.clock-bar-vertical :deep(.clock-bar-chip)::after {
  content: "";
  position: absolute;
  inset: calc(-1 * var(--gap-1)) 0;
}

.clock-bar-time-stack {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--gap-1);
}

.clock-bar-vertical.position-between :deep(.clock-time) {
  font-size: var(--text-body);
}

.clock-bar-vertical.position-between :deep(.clock-date) {
  font-size: var(--text-caption);
}
</style>
