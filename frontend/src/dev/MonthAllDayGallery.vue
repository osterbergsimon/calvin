<!-- Dev-only: /ui-gallery.html?section=month-all-day. The real month view with
     all-day events exactly as the API sends them: an all-day day is a UTC
     midnight start and an end inside the last day (calvin-w3v5). Shot in a
     UTC-negative zone (TZ=Pacific/Honolulu) it shows whether an all-day event
     lands on its own date. `?size=wall` is the 800x480 wall panel, the default
     a 1280x800 screen, `?size=panel` the calendar region of the 800x480
     pi-panel kiosk (504x399, beside its photo panel; shoot it at 800 wide),
     `?size=half` a half-width region of it (388x399); `?state=detail` opens a one-day event's detail;
     `?state=many` puts six all-day events and two timed ones on 21 October,
     a day the ribbon band must not let push the week's rows out;
     `?state=weekly` is a weekly all-day event (bins out) in every week with a
     few timed rows; `?state=family` an ordinary family month, an all-day event
     and football in every week; `?state=six` a six-week month (August) with
     both; `?state=december` a family December with Sweden's holidays. `&today=2026-10-14` draws that date as today (none otherwise: the
     page must look the same every day). October
     2026 holds the EU clock change (25 Oct) inside the four-day break. Fixed
     data, no network. -->
<template>
  <div
    class="month-all-day-gallery"
    :class="{
      dark: preset.dark,
      'is-wall': size === 'wall',
      'is-panel': size === 'panel',
      'is-half': size === 'half',
    }"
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
import { useConfigStore } from "@/stores/config";
import { useHolidaysStore } from "@/stores/holidays";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);
const size = params.get("size");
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
// One all-day event in every week of the month, and a timed row in three of
// them: on the wall even one ribbon lane per week leaves no room for a row.
const WEEKLY = [
  ...["01", "06", "13", "20", "27"].map(d =>
    allDay(`bins-${d}`, "Bins out", `2026-10-${d}`, `2026-10-${d}`, "#26844e")
  ),
  timed("dentist", "Dentist", 14, 10),
  timed("piano", "Piano", 20, 16),
  timed("swim", "Swimming", 8, 17),
];
// An ordinary family month: an all-day event in every week, football on eight
// days, two appointments and a second event on the 14th (calvin-0wme).
const FAMILY = [
  allDay("bday", "Grandma's birthday", "2026-10-01", "2026-10-01", "#8a3a2b"),
  allDay("fair", "Fair", "2026-10-06", "2026-10-06", "#8a5a12"),
  allDay("inset", "Teacher training day", "2026-10-09", "2026-10-09", "#26844e"),
  allDay("conf", "Conference", "2026-10-13", "2026-10-15", "#5b4a8a"),
  allDay("break", "Autumn break", "2026-10-23", "2026-10-26", "#26844e"),
  ...[1, 5, 8, 12, 19, 22, 26, 29].map(d => timed(`football-${d}`, "Football", d, 17)),
  timed("dentist", "Dentist", 14, 10),
  timed("school", "School run", 14, 15),
  timed("piano", "Piano", 20, 16),
];
// August 2026 takes six week rows: bins every Wednesday, swimming on Thursdays.
const inAugust = (id, title, day, hour) => ({
  ...timed(id, title, 1, hour),
  start: new Date(2026, 7, day, hour).toISOString(),
  end: new Date(2026, 7, day, hour + 1).toISOString(),
});
const SIX = [
  ...["07-29", "08-05", "08-12", "08-19", "08-26", "09-02"].map(d =>
    allDay(`bins-${d}`, "Bins out", `2026-${d}`, `2026-${d}`, "#26844e")
  ),
  allDay("camp", "Camp", "2026-08-15", "2026-08-17", "#5b4a8a"),
  ...[6, 13, 20, 27].map(d => inAugust(`swim-${d}`, "Swimming", d, 17)),
  inAugust("lesson", "Lesson", 12, 10),
  inAugust("party", "Party", 12, 13),
];
// December 2026 with an event on each holiday and an all-day event in three weeks.
const inDecember = (id, title, day, hour) => ({
  ...timed(id, title, 1, hour),
  start: new Date(2026, 11, day, hour).toISOString(),
  end: new Date(2026, 11, day, hour + 1).toISOString(),
});
const DECEMBER = [
  allDay("lucia", "Lucia", "2026-12-13", "2026-12-13", "#8a5a12"),
  allDay("fair", "Christmas fair", "2026-12-05", "2026-12-05", "#26844e"),
  allDay("guests", "Grandparents visiting", "2026-12-23", "2026-12-26", "#5b4a8a"),
  ...[2, 9, 16, 23, 30].map(d => inDecember(`choir-${d}`, "Choir", d, 18)),
  ...[24, 25, 26, 31].map(d => inDecember(`dinner-${d}`, "Dinner", d, 16)),
];
const HOLIDAYS = {
  "2026-12-24": ["Christmas Eve"],
  "2026-12-25": ["Christmas Day"],
  "2026-12-26": ["Second Day of Christmas"],
  "2026-12-31": ["New Year's Eve"],
  "2027-01-01": ["New Year's Day"],
};
const STATE_EVENTS = {
  many: [...BASE, ...MANY],
  weekly: WEEKLY,
  family: FAMILY,
  six: SIX,
  december: DECEMBER,
};
const EVENTS = STATE_EVENTS[params.get("state")] ?? BASE;

if (params.get("state") === "december") {
  useConfigStore().holidaysCountry = "SE";
  useHolidaysStore().fetchRange = async () => HOLIDAYS;
}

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
const MONTHS = { six: 7, december: 11 };
calendarStore.setCurrentDate(new Date(2026, MONTHS[params.get("state")] ?? 9, 15));

// The view asks the clock which day is today: a fixed one, so a shot does not
// change from day to day.
const today = params.get("today");
if (today) {
  const RealDate = Date;
  const now = new RealDate(`${today}T09:00:00`).getTime();
  window.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  };
}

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

/* The pi-panel kiosk's calendar region on the 800x480 wall. */
.is-panel .month-all-day-gallery__frame {
  max-width: 504px;
  height: 399px;
}

/* Half of the wall's width beside another region. */
.is-half .month-all-day-gallery__frame {
  max-width: 388px;
  height: 399px;
}

.month-all-day-gallery__frame > :deep(*) {
  flex: 1;
  min-width: 0;
}
</style>
