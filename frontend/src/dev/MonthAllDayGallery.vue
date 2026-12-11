<!-- Dev-only: /ui-gallery.html?section=month-all-day. The real month view with
     all-day events exactly as the API sends them: an all-day day is a UTC
     midnight start and an end inside the last day (calvin-w3v5). Shot in a
     UTC-negative zone (TZ=Pacific/Honolulu) it shows whether an all-day event
     lands on its own date. `?size=wall` is the 800x480 wall panel, the default
     a 1280x800 screen; `?state=detail` opens a one-day event's detail;
     `?state=many` puts six all-day events and two timed ones on 21 October,
     a day the ribbon band must not let push the week's rows out. October
     2026 holds the EU clock change (25 Oct) inside the four-day break. Fixed
     data, no network. -->
<template>
  <div
    class="month-all-day-gallery"
    :class="{ dark: preset.dark, 'is-wall': wall }"
    :style="preset.vars"
    data-theme="calvin"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="month-all-day-gallery"
  >
    <div class="month-all-day-gallery__frame">
      <CalendarView :source-ids="[]" region-id="gallery" :view="VIEW" />
    </div>
  </div>
</template>

<script setup>
import { onMounted } from "vue";
import CalendarView from "@/components/CalendarView.vue";
import { useCalendarStore } from "@/stores/calendar";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);
const wall = params.get("size") === "wall";
const VIEW = { mode: "month", rolling: false };

// The wire shape of an all-day event (backend/app/utils/ical_parser.py): the
// first day at 00:00 UTC, the last day at 23:59:59.999999 UTC.
const allDay = (id, title, first, last, color) => ({
  id,
  title,
  start: `${first}T00:00:00Z`,
  end: `${last}T23:59:59.999999Z`,
  all_day: true,
  color,
  source: "gallery",
});
const timed = (id, title, day, hour) => ({
  id,
  title,
  start: new Date(2026, 9, day, hour).toISOString(),
  end: new Date(2026, 9, day, hour + 1).toISOString(),
  all_day: false,
  color: "#275f86",
  source: "gallery",
});
const BASE = [
  allDay("bday", "Grandma's birthday", "2026-10-01", "2026-10-01", "#8a3a2b"),
  allDay("inset", "Teacher training day", "2026-10-09", "2026-10-09", "#26844e"),
  timed("dentist", "Dentist", 14, 10),
  allDay("break", "Autumn break", "2026-10-23", "2026-10-26", "#26844e"),
  allDay("halloween", "Halloween party", "2026-10-31", "2026-10-31", "#8a3a2b"),
];
// A crowded day: six all-day events on Wednesday 21 October (one of them runs
// on to the 22nd) and two timed ones, with timed rows elsewhere in the week.
const MANY = [
  allDay("trip", "Class trip", "2026-10-21", "2026-10-22", "#275f86"),
  allDay("photo", "School photo day", "2026-10-21", "2026-10-21", "#8a5a12"),
  allDay("bins", "Bins out", "2026-10-21", "2026-10-21", "#26844e"),
  allDay("nameday", "Ursula's name day", "2026-10-21", "2026-10-21", "#8a3a2b"),
  allDay("wfh", "Working from home", "2026-10-21", "2026-10-21", "#5b4a8a"),
  allDay("library", "Library books due", "2026-10-21", "2026-10-21", "#275f86"),
  timed("swim", "Swimming", 21, 17),
  timed("parents", "Parents' evening", 21, 19),
  timed("piano", "Piano", 20, 16),
  timed("football", "Football", 22, 18),
];
const EVENTS = params.get("state") === "many" ? [...BASE, ...MANY] : BASE;

const calendarStore = useCalendarStore();
const SOURCES = [{ id: "gallery", type: "ical", name: "Family", enabled: true, color: "#275f86" }];
calendarStore.fetchSources = async () => {
  calendarStore.sources = SOURCES;
  return { sources: SOURCES };
};
calendarStore.fetchEvents = async () => ({ events: EVENTS });
calendarStore.events = EVENTS;
calendarStore.eventsBySourceKey["__all__"] = EVENTS;
calendarStore.sources = SOURCES;
calendarStore.loading = false;
calendarStore.setCurrentDate(new Date(2026, 9, 15));

onMounted(() => {
  if (params.get("state") === "detail") {
    calendarStore.selectEvent(
      EVENTS.find(e => e.id === "inset"),
      new Date(2026, 9, 9)
    );
  }
});
</script>

<style scoped>
.month-all-day-gallery {
  min-height: 100vh;
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

/* A 1280x800 screen, or the 800x480 wall panel with ?size=wall. */
.month-all-day-gallery__frame {
  position: relative;
  display: flex;
  box-sizing: border-box;
  width: 100%;
  max-width: 1280px;
  height: 800px;
  overflow: hidden;
}

.is-wall .month-all-day-gallery__frame {
  max-width: 800px;
  height: 480px;
}

.month-all-day-gallery__frame > :deep(*) {
  flex: 1;
  min-width: 0;
}
</style>
