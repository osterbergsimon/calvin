<!-- Dev-only mock-up (calvin-yh02): /ui-gallery.html?section=mock-today&option=ring|number.
     Today's look beside one option, on the real month view, with the region
     unfocused and focused (the amber keyboard ring). Each panel is its own
     iframe, so it has the true 800x480 or 1280x800 viewport. The date is fixed
     at Thu 15 Oct 2026; fixed data, no network. No token or component changes:
     the option is a style override in this file. -->
<template>
  <div
    v-if="!frame"
    class="today-mock today-mock--compare"
    :class="{ dark }"
    data-theme="calvin"
    :data-mode="dark ? 'dark' : 'light'"
  >
    <h1 class="today-mock__title">calvin-yh02: {{ LABELS[option] }}</h1>
    <p class="today-mock__note">{{ numbers }}</p>
    <template v-for="focus in [false, true]" :key="String(focus)">
      <h2 class="today-mock__label">
        {{ focus ? "Calendar region has keyboard focus" : "Calendar region not focused" }}
      </h2>
      <div class="today-mock__row">
        <figure v-for="variant in ['today', option]" :key="variant" class="today-mock__figure">
          <figcaption class="today-mock__label">
            {{ variant === "today" ? "Today's look" : LABELS[variant] }}
          </figcaption>
          <iframe
            class="today-mock__frame"
            :width="size.width"
            :height="size.height"
            :src="frameSrc(variant, focus)"
            :title="`${variant} ${focus ? 'focused' : 'unfocused'}`"
          ></iframe>
        </figure>
      </div>
    </template>
  </div>
  <div
    v-else
    class="today-mock today-mock--frame"
    :class="[{ dark }, `is-${frame}`]"
    data-theme="calvin"
    :data-mode="dark ? 'dark' : 'light'"
  >
    <CalendarView
      :source-ids="[]"
      region-id="gallery"
      :view="VIEW"
      :focused="focused"
      :controls-visible="false"
    />
  </div>
</template>

<script setup>
import { onMounted, onUnmounted, ref } from "vue";
import CalendarView from "@/components/CalendarView.vue";
import { useCalendarStore } from "@/stores/calendar";
import { mockIsWall, mockMode, mockParams, mockReady } from "./mockMode.js";

const LABELS = { ring: "Option A: ink ring", number: "Option B: filled date number" };
const option = mockParams.get("option") === "number" ? "number" : "ring";
const frame = mockParams.get("frame");
const focused = mockParams.get("focus") === "1";
const dark = mockMode === "dark";
const size = mockIsWall ? { width: 800, height: 480 } : { width: 1280, height: 800 };
const VIEW = { mode: "month", rolling: false };

const AMBER = dark
  ? "Today's amber edge 9.13:1, the same colour as the focus ring."
  : "Today's amber edge 2.68:1, the focus ring 4.05:1.";
const INK = dark ? "14.97:1" : "15.74:1";
const numbers =
  option === "ring"
    ? `Against the cell: ink ring ${INK}. ${AMBER} No amber left in the cell.`
    : `Number on its ink fill ${INK}. ${AMBER} No ring and no tint on the cell.`;

const frameSrc = (variant, focus) =>
  `?section=mock-today&frame=${variant}&focus=${focus ? 1 : 0}&mode=${mockMode}`;

if (frame) {
  // CalendarView reads the clock for "today": pin it inside this frame only.
  const RealDate = window.Date;
  const NOW = new RealDate(2026, 9, 15, 12).getTime();
  window.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [NOW]));
    }
    static now() {
      return NOW;
    }
  };

  const timed = (id, title, day, hour) => ({
    id,
    title,
    start: new RealDate(2026, 9, day, hour).toISOString(),
    end: new RealDate(2026, 9, day, hour + 1).toISOString(),
    all_day: false,
    color: "#275f86",
    source: "gallery",
  });
  const EVENTS = [
    timed("a", "Dentist", 13, 10),
    timed("b", "Choir", 15, 18),
    timed("c", "Football", 20, 17),
    timed("d", "Dinner", 23, 19),
  ];
  const store = useCalendarStore();
  const SOURCES = [{ id: "gallery", type: "ical", name: "Family", enabled: true }];
  store.fetchSources = async () => {
    store.sources = SOURCES;
    return { sources: SOURCES };
  };
  store.fetchEvents = async () => ({ events: EVENTS });
  store.events = EVENTS;
  store.eventsBySourceKey["__all__"] = EVENTS;
  store.sources = SOURCES;
  store.loading = false;
  store.setCurrentDate(new RealDate(2026, 9, 15));
}

// The compare page is ready when every frame has said so.
const waiting = ref(4);
const onMessage = event => {
  if (event.origin !== window.location.origin || event.data !== "mock-frame-ready") return;
  waiting.value -= 1;
  if (waiting.value === 0) mockReady();
};

onMounted(async () => {
  if (!frame) {
    window.addEventListener("message", onMessage);
    return;
  }
  await mockReady();
  window.parent.postMessage("mock-frame-ready", window.location.origin);
});
onUnmounted(() => window.removeEventListener("message", onMessage));
</script>

<style scoped>
.today-mock {
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}
.today-mock--compare {
  width: max-content;
  min-width: 100vw;
  min-height: 100vh;
  padding: var(--gap-4);
}
.today-mock__title {
  font-family: var(--font-display);
  font-size: var(--text-title);
}
.today-mock__note,
.today-mock__label {
  margin: var(--gap-2) 0;
  font-size: var(--text-meta);
}
.today-mock__row {
  display: flex;
  gap: var(--gap-4);
}
.today-mock__figure {
  margin: 0;
}
.today-mock__frame {
  display: block;
  border: 0;
}
.today-mock--frame {
  display: flex;
  box-sizing: border-box;
  width: 100vw;
  height: 100vh;
  padding: var(--gap-2);
  overflow: hidden;
}
.today-mock--frame > :deep(*) {
  flex: 1;
  min-width: 0;
}

/* Option A: an ink ring, no accent in the cell. */
.is-ring :deep(.calendar-weeks .calendar-day.today) {
  border: 2px solid var(--ink) !important;
  background: var(--bg-1) !important;
}
.is-ring :deep(.calendar-weeks .calendar-day.today .day-number) {
  color: var(--ink);
}

/* Option B: the date number filled with ink, the cell like any other. */
.is-number :deep(.calendar-weeks .calendar-day.today) {
  border: 0 !important;
  border-right: 1px solid var(--line-soft) !important;
  border-radius: 0;
  background: var(--bg-1) !important;
}
.is-number :deep(.calendar-weeks .calendar-day.today .day-number) {
  min-width: 1.5em;
  padding: 0 0.3em;
  border-radius: var(--radius-pill);
  background: var(--ink);
  color: var(--bg-1);
  text-align: center;
}
</style>
