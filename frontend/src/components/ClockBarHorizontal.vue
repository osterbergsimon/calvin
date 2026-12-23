<template>
  <div
    v-if="shouldShow"
    ref="barEl"
    class="clock-bar-horizontal"
    :class="[`position-${position}`, { 'is-live': !editable, 'is-phone-preview': phonePreview }]"
    :style="{ padding: barPaddingStyle }"
    role="region"
    aria-label="Clock bar"
  >
    <div class="clock-bar-outer">
      <div
        v-for="zoneKey in zoneKeys"
        :key="zoneKey"
        class="clock-bar-zone"
        :class="[
          `clock-bar-${zoneKey}`,
          { 'clock-bar-content': zoneKey === 'center', 'clock-bar-side': zoneKey !== 'center' },
        ]"
        :data-drop-zone="zoneKey"
      >
        <template v-for="item in zoneItems[zoneKey]" :key="itemKey(item)">
          <div v-if="item.kind === 'pair'" class="clock-bar-time-stack">
            <ClockBarPart
              part-id="time"
              :part="partFor('time')"
              :orientation="'horizontal'"
              :sample="sample"
              :editable="editable"
              :selected="selectedPart === 'time'"
              :zone="zoneKey"
              :index="zoneMeta(zoneKey, 'time').index"
              :count="zoneMeta(zoneKey, 'time').count"
              :label="partAria('time', zoneKey)"
              :time-data="timeData"
              @select="$emit('select-part', $event)"
              @move="$emit('move-part', $event)"
            />
            <ClockBarPart
              part-id="date"
              :part="partFor('date')"
              :orientation="'horizontal'"
              :sample="sample"
              :editable="editable"
              :selected="selectedPart === 'date'"
              :zone="zoneKey"
              :index="zoneMeta(zoneKey, 'date').index"
              :count="zoneMeta(zoneKey, 'date').count"
              :label="partAria('date', zoneKey)"
              :time-data="timeData"
              @select="$emit('select-part', $event)"
              @move="$emit('move-part', $event)"
            />
          </div>
          <ClockBarPart
            v-else
            :part-id="item.id"
            :part="partFor(item.id)"
            :tile-ids="item.ids || []"
            :orientation="'horizontal'"
            :sample="sample"
            :editable="editable"
            :selected="selectedPart === item.id"
            :zone="zoneKey"
            :index="zoneMeta(zoneKey, item.id).index"
            :count="zoneMeta(zoneKey, item.id).count"
            :label="partAria(item.id, zoneKey)"
            :time-data="timeData"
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
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from "vue";
import { useConfigStore } from "../stores/config";
import { useKiosksStore } from "../stores/kiosks";
import { useWebServicesStore } from "../stores/webServices";
import { useClockBar } from "../composables/useClockBar";
import { useBarServices } from "../composables/useBarServices";
import { useClockBarFit } from "../composables/useClockBarFit";
import { useKeyboardActions } from "../composables/useKeyboardActions";
import { getActiveDashboardScreen } from "../utils/layout";
import { getKioskId } from "../utils/kioskId";
import {
  CLOCK_BAR_TILES,
  CLOCK_BAR_ZONE_LABELS,
  isTilePart,
  partLabel,
  resolveClockBarDesign,
  tileInstanceId,
} from "../utils/clockBarDesign";
import ClockBarPart from "./ClockBarPart.vue";

defineOptions({
  name: "ClockBarHorizontal",
});

const props = defineProps({
  position: {
    type: String,
    required: true,
    validator: value => ["top", "bottom", "between"].includes(value),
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
  // The editor draws the same component with its own resolved shape, sample
  // values and selectable chips.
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
  // The editor previews a screen narrow enough for the live bar's phone rule.
  phonePreview: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(["select-part", "move-part", "fit-change"]);

const barEl = ref(null);
useClockBarFit(barEl, tiles => emit("fit-change", tiles));

const configStore = useConfigStore();
const webServicesStore = useWebServicesStore();
const zoneKeys = ["left", "center", "right"];

const bar = computed(
  () =>
    props.design ||
    resolveClockBarDesign(configStore.$state, webServicesStore.services, {
      servicesLoaded: webServicesStore.loaded,
    }).horizontal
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
  orientation: () => "horizontal",
  design: () => bar.value,
});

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

// The room name is a screen's own Name (its displayName override), never a
// global value: a browser that is not a known screen shows nothing, and an
// unnamed screen shows nothing here too (CLV-84). The editor's sample fills it.
const kioskId = getKioskId();
const kiosksStore = useKiosksStore();
const roomLabel = computed(() => {
  if (props.sample) return "Kitchen";
  if (!kioskId) return "";
  const self = kiosksStore.kiosks.find(kiosk => kiosk.id === kioskId);
  return self?.overrides?.displayName || "";
});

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
    const flushTiles = () => {
      if (!tileRun.length) return;
      items.push({ kind: props.editable ? "part" : "tiles", id: "tiles", ids: [...tileRun] });
      tileRun = [];
    };
    for (const partId of visiblePartIds(zoneKey)) {
      if (isTilePart(partId)) {
        if (props.editable) {
          flushTiles();
          items.push({ kind: "part", id: partId });
        } else {
          tileRun.push(tileInstanceId(partId));
        }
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
// (a remount drops keyboard focus). A run of tiles is keyed by its first tile.
const itemKey = item => (item.kind === "tiles" ? `tiles:${item.ids[0]}` : item.id);

const zoneMeta = (zoneKey, partId) => {
  const ids = visiblePartIds(zoneKey);
  const index = ids.indexOf(partId);
  return { index: index < 0 ? 0 : index, count: ids.length };
};

const partAria = (partId, zoneKey) => {
  const zoneName = CLOCK_BAR_ZONE_LABELS.horizontal[zoneKey] || zoneKey;
  const { index, count } = zoneMeta(zoneKey, partId);
  return `${partLabel(partId, webServicesStore.services)}, in ${zoneName}, ${index + 1} of ${count}`;
};

const partFor = partId => {
  if (partId === "tiles" || isTilePart(partId)) return { sizePx: bar.value.tileSizePx };
  return bar.value.parts?.[partId] || {};
};

useBarServices();

onMounted(() => {
  if (kioskId) kiosksStore.loadKiosks();
});
</script>

<style scoped>
.clock-bar-horizontal {
  width: 100%;
  background: var(--bg-1);
  border-bottom: 1px solid var(--line);
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  /* Above the dashboard stage (--z-raised) so the bar never sits under a
     region's focus glow. */
  z-index: var(--z-sticky);
  user-select: none;
  flex: 0 0 auto;
  box-sizing: border-box;
  min-width: 0;
}

.clock-bar-horizontal.position-bottom {
  border-top: 1px solid var(--line);
  border-bottom: none;
}

.clock-bar-horizontal.position-between {
  z-index: var(--z-sticky);
  border: none;
  background: color-mix(in srgb, var(--ink) 5%, transparent);
  border-radius: var(--radius-control);
}

.clock-bar-time-stack {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--gap-1);
}

/* On a phone the bar cannot hold the wordmark, the room, the clock, the
   connection pill and the ⋯ menu on one line: the row ran past the screen and
   scrolled sideways, cutting the clock (CLV-66). The room name is the least
   load-bearing piece there and still shows in Settings. The editor applies the
   same rule when it previews a screen that narrow (.is-phone-preview), so its
   tiles have the room they will have (CLV-514). */
@media (--bp-phone) {
  .clock-bar-horizontal.is-live :deep(.clock-bar-room) {
    display: none;
  }
  /* Screen dots are 44px touch targets each and cannot shrink; at 390px they
     ran under the centred time ("●15:31"). Below the phone breakpoint the dots
     give way so the clock keeps its own room. */
  .clock-bar-horizontal.is-live :deep(.screen-dots) {
    display: none;
  }
  .clock-bar-horizontal.is-live .clock-bar-outer {
    gap: var(--gap-2);
  }
}

.clock-bar-horizontal.is-phone-preview :deep(.clock-bar-chip[data-part-id="room"]),
.clock-bar-horizontal.is-phone-preview :deep(.clock-bar-chip[data-part-id="pageDots"]) {
  display: none;
}

.clock-bar-horizontal.is-phone-preview .clock-bar-outer {
  gap: var(--gap-2);
}

.clock-bar-horizontal.position-between :deep(.clock-time) {
  font-size: var(--text-body);
}

.clock-bar-horizontal.position-between :deep(.clock-date) {
  font-size: var(--text-caption);
}

.clock-bar-outer {
  display: flex;
  align-items: center;
  width: 100%;
  gap: var(--gap-4);
  min-width: 0;
}

.clock-bar-zone {
  display: flex;
  align-items: center;
  /* One spacing token for both sides: the wordmark, room name and screen dots
     (left) and the plugin tiles and actions (right) never touch. */
  gap: var(--gap-inline);
  min-width: 0;
}

/* A side zone never shrinks below its fixed parts (logo, room, page dots, the
   menu). The tiles add nothing to that floor (see PluginStatusbarItems), so
   they are what gives way and a zone's box never slides under its neighbour. */
.clock-bar-side {
  gap: var(--gap-inline);
  min-width: min-content;
}

.clock-bar-left {
  flex: 1;
  justify-content: flex-start;
}

.clock-bar-right {
  flex: 1;
  justify-content: flex-end;
}

/* What gives way when a bar is crowded, in one rule (calvin-r7lb): the plugin
   tiles truncate their names first, then their values (StatusRenderer); the room
   name ends in an ellipsis; the logo, page dots, time, date and the menu never
   shrink. The side zones may be narrower than their content (min-width: 0) only
   because everything in them that can be wide can also truncate. */

/* The centred clock keeps its full width: the side groups yield instead of
   the time being squeezed under the screen dots (CLV-91). Plugin tiles placed
   here give way like those in the side zones, down to the time and date. */
.clock-bar-content {
  flex: 0 1 auto;
  justify-content: center;
  gap: var(--gap-4);
  min-width: min-content;
}

/* A large clock on a phone: when the parts are too wide even with every tile
   left out, the fit pass lets the date drop under the time and wrap, rather than
   push the menu off the screen (calvin-n12y). */
.clock-bar-horizontal[data-fit-wrap] .clock-bar-zone {
  flex-wrap: wrap;
  row-gap: 0;
}

/* A side zone takes the width the others leave, and its date starts at its
   narrowest and grows into what is free: the menu stays beside it. */
.clock-bar-horizontal[data-fit-wrap] .clock-bar-side {
  flex: 1 1 auto;
}

.clock-bar-horizontal[data-fit-wrap]
  .clock-bar-side
  > :deep(:is(.clock-date, .clock-bar-chip[data-part-id="date"])) {
  flex: 1 1 min-content;
  max-width: max-content;
}

.clock-bar-horizontal[data-fit-wrap] :deep(.clock-date) {
  white-space: normal;
  text-align: center;
  text-wrap: balance;
}
</style>
