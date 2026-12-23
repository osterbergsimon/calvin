<!-- Dev-only: /ui-gallery.html?section=week-chips. The real week view with timed
     chips, all-day chips and holiday names in Swedish and English, to check
     that words break only between words (calvin-b898). It fills the window, so
     the screenshot width is the screen width; `?size=wall` is the 800x480 wall
     panel, `?size=half` a half-width region of it (388x399); shoot both 800
     wide. `&days=14` shows more days, `&busy=1`
     adds a busy Wednesday (today with a fixed clock) and a second busy week. `?focus=1` puts keyboard focus on the first chip. Fixed data, no
     network. -->
<template>
  <div
    class="week-chips-gallery"
    :class="{ dark: preset.dark, 'is-wall': size === 'wall', 'is-half': size === 'half' }"
    :style="preset.vars"
    data-theme="calvin"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="week-chips-gallery"
  >
    <div class="week-chips-gallery__frame">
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
const VIEW = { mode: "week", rolling: false, days: Number(params.get("days")) || 7 };

// Week 52 of 2026: Monday 21 to Sunday 27 December.
const day = offset => new Date(2026, 11, 21 + offset);
const iso = offset => `2026-12-${21 + offset}`;
const allDay = (offset, title, color) => ({
  id: `all-${offset}-${title}`,
  title,
  start: `${iso(offset)}T00:00:00Z`,
  end: `${iso(offset)}T23:59:59.999999Z`,
  all_day: true,
  color,
  source: "gallery",
});
const timed = (offset, title, hour) => ({
  id: `timed-${offset}-${title}`,
  title,
  start: new Date(day(offset).setHours(hour)).toISOString(),
  end: new Date(day(offset).setHours(hour + 1)).toISOString(),
  all_day: false,
  color: "#275f86",
  source: "gallery",
});
const EVENTS = [
  // Three days: a first, a middle and a last chip; the last two are continuations.
  { ...allDay(1, "Sportlov holiday", "#8a3a2b"), end: `${iso(3)}T23:59:59.999999Z` },
  allDay(0, "School holiday", "#26844e"),
  timed(0, "Dentist appointment", 9),
  allDay(1, "Skollov", "#26844e"),
  timed(1, "Tandläkarbesök", 14),
  allDay(2, "Föräldraledig", "#8a3a2b"),
  timed(2, "Swimming lesson", 17),
  allDay(3, "Christmas Eve dinner", "#8a3a2b"),
  timed(3, "Julklappsutdelning", 15),
  allDay(4, "Grandparents visiting", "#26844e"),
  timed(4, "Middag hos mormor", 18),
  timed(5, "Football practice", 10),
  allDay(5, "Sophämtning", "#8a3a2b"),
  timed(6, "Recycling", 11),
  timed(6, "Städdag", 12),
];
// A continued trip and more events than a row of a wrapped strip can hold.
if (params.get("busy")) {
  EVENTS.push(
    timed(2, "Choir", 18),
    timed(2, "Dinner", 19),
    timed(2, "Parents' evening at school", 20),
    timed(9, "Skidresa till Sälen med kusinerna", 8),
    timed(9, "Dentist", 13),
    timed(9, "Football", 17)
  );
}
// The week's holiday names, in each language a country's list comes in.
const HOLIDAYS = {
  [iso(3)]: ["Julafton"],
  [iso(4)]: ["Christmas Day"],
  [iso(5)]: ["Annandag jul"],
};

useConfigStore().holidaysCountry = "SE";
useHolidaysStore().fetchRange = async () => HOLIDAYS;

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
calendarStore.setCurrentDate(day(2));

// The chips arrive after the first render, so wait for them.
onMounted(() => {
  if (!params.get("focus")) return;
  const focusFirst = () => {
    const chip = document.querySelector(".event-item");
    if (chip) chip.focus();
    else requestAnimationFrame(focusFirst);
  };
  focusFirst();
});
</script>

<style scoped>
.week-chips-gallery {
  /* The wall frame is shorter than the window; the page behind never shows. */
  min-height: 100vh;
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.week-chips-gallery__frame {
  position: relative;
  display: flex;
  box-sizing: border-box;
  width: 100%;
  height: 100vh;
  overflow: hidden;
}

.is-wall .week-chips-gallery__frame {
  max-width: 800px;
  height: 480px;
}

.is-half .week-chips-gallery__frame {
  max-width: 388px;
  height: 399px;
}

.week-chips-gallery__frame > :deep(*) {
  flex: 1;
  min-width: 0;
}
</style>
