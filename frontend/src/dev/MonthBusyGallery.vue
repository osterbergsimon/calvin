<!-- Dev-only: /ui-gallery.html?section=month-busy. A busy day's month cell
     (calvin-jua6): the number's line carries "+N more", the list keeps one
     readable title, and a holiday's name stays under the number. The cells are
     stand-ins near the measured sizes of real month cells, and a wide one; the
     rows, the count and the name are the real components. Fixed data.
     800x480: the real cell is 69.5 x 57.5px with a list of 28px and a 24px row,
     holidays included. The stand-in is 76 x 58px: an ordinary day's list is
     26.4px, "wall-holiday" and "wall-holiday-long" have the real 27.8px.
     1280x800: the stand-in is 114 x 110px (a real five-week month: 114 x 121px). -->
<template>
  <div
    class="month-busy-gallery"
    :class="{ dark: preset.dark }"
    :style="preset.vars"
    data-theme="calvin"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="month-busy-gallery"
  >
    <h1 class="month-busy-gallery__title">Calvin month day cell</h1>

    <section
      v-for="item in CELLS"
      :key="item.id"
      class="month-busy-gallery__item"
      :data-test="`gallery-month-busy-${item.id}`"
    >
      <h2 class="month-busy-gallery__label">{{ item.label }}</h2>
      <div
        class="month-busy-gallery__cell"
        :class="{
          'is-wide': item.wide,
          'is-1280': item.w1280,
          'is-narrow': item.narrow,
          'is-today': item.today,
          'is-holiday': item.holiday,
          'is-count-focus': item.focusCount,
        }"
        :style="item.wide ? undefined : { '--holiday-lines': 1 }"
      >
        <div class="month-busy-gallery__header" :title="item.holiday || undefined">
          <div class="month-busy-gallery__number">{{ item.day }}</div>
          <MonthMoreCount
            v-if="item.hidden"
            :count="item.hidden"
            :date="new Date(2026, 11, item.day)"
          />
          <HolidayName v-if="item.holiday" :name="item.holiday" />
        </div>
        <div class="month-busy-gallery__timed">
          <CalendarTimedEvent
            v-for="ev in item.events"
            :key="ev.id"
            :event="ev"
            :date="DATE"
            :is-focused="item.focused === ev.id"
          />
        </div>
      </div>
    </section>
  </div>
</template>

<script setup>
import HolidayName from "@/components/HolidayName.vue";
import MonthMoreCount from "@/components/MonthMoreCount.vue";
import CalendarTimedEvent from "@/components/CalendarTimedEvent.vue";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);

const DATE = new Date(2026, 11, 25);
const ev = (id, title, hour) => ({
  id,
  title,
  start: new Date(2026, 11, 25, hour).toISOString(),
  end: new Date(2026, 11, 25, hour + 1).toISOString(),
  all_day: false,
  color: "#275f86",
});
const THREE = [
  ev("a", "Lunch with Maria", 9),
  ev("b", "Dentist", 13),
  ev("c", "Choir practice", 18),
];
const ONE = [ev("a", "Lunch with Maria", 9)];

const cell = (id, label, rest) => ({ id, label, day: 23, events: THREE.slice(0, 1), ...rest });
const CELLS = [
  cell("wall", "Wall cell, busy day: one title, +2 more", { hidden: 2 }),
  cell(
    "wall-count-focus",
    "Wall cell, the count focused (calvin-5f30: a button, the shared ring)",
    {
      hidden: 2,
      focusCount: true,
    }
  ),
  cell("wall-quiet", "Wall cell, one event: no count", { events: ONE }),
  cell("wall-many", "Wall cell, two-digit count (the word drops)", { hidden: 12 }),
  cell("wall-today", "Wall cell, today", { hidden: 2, today: true }),
  cell("wall-focus", "Wall cell, row focused", { hidden: 2, focused: "a" }),
  cell("wall-holiday", "Wall cell, holiday: name under the number", {
    day: 25,
    hidden: 2,
    holiday: "Christmas Day",
  }),
  cell("wall-holiday-long", "Wall cell, holiday with a long name", {
    day: 26,
    hidden: 2,
    holiday: "Second Day of Christmas",
  }),
  cell(
    "wall-narrow",
    "Narrow wall cell (header wraps, list 14.5px): the row squeezes, title whole",
    {
      narrow: true,
      hidden: 2,
    }
  ),
  cell("wall-narrow-focus", "Narrow wall cell, row focused (1px ring, clear of the title)", {
    narrow: true,
    hidden: 2,
    focused: "a",
  }),
  cell("wall-narrow-today", "Narrow wall cell, today (list 14.5px)", {
    narrow: true,
    hidden: 2,
    today: true,
  }),
  cell("wall-narrow-today-focus", "Narrow wall cell, today, row focused", {
    narrow: true,
    hidden: 2,
    today: true,
    focused: "a",
  }),
  cell("w1280", "1280 cell, busy ordinary day", { w1280: true, hidden: 2 }),
  cell("w1280-holiday", "1280 cell, busy holiday: name in full under the number", {
    w1280: true,
    day: 25,
    hidden: 2,
    holiday: "Christmas Day",
  }),
  cell("w1280-holiday-long", "1280 cell, busy holiday, long name", {
    w1280: true,
    day: 26,
    hidden: 24,
    holiday: "Second Day of Christmas",
  }),
  cell("wide", "Wide cell, busy day: time, title, +2 more", {
    wide: true,
    hidden: 2,
    events: THREE.slice(0, 2),
  }),
  cell("wide-holiday", "Wide cell, holiday: name beside the number", {
    wide: true,
    day: 25,
    hidden: 2,
    holiday: "Christmas Day",
    events: THREE.slice(0, 2),
  }),
];
</script>

<style scoped>
/* The count's keyboard focus, forced for a still shot: the same ring the button
   draws on :focus-visible. */
.is-count-focus :deep(.month-more-count) {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
  border-radius: var(--radius-control);
}

.month-busy-gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
  justify-items: start;
  align-content: start;
  gap: var(--gap-section);
  min-height: 100vh;
  padding: var(--gap-4);
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.month-busy-gallery__title {
  grid-column: 1 / -1;
  font-family: var(--font-display);
  font-size: var(--text-display);
}

.month-busy-gallery__label {
  margin-bottom: var(--gap-2);
  font-size: var(--text-meta);
  color: var(--ink-2);
}

/* The stand-in for an 800x480 month cell: 76 x 58px with a 64.4px header, a
   little wider than the real one (header 59.9px), with the padding of
   `.calendar-weeks .calendar-day`. */
.month-busy-gallery__cell {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  box-sizing: border-box;
  width: 76px;
  height: 58px;
  padding: 0.2rem 0.3rem 0.3rem;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-1);
}
/* A 1280x800 month cell. */
.month-busy-gallery__cell.is-1280 {
  width: 114px;
  height: 110px;
}
/* A real 760x480 month cell: 66 x 58px, the header wraps under 56px of content. */
.month-busy-gallery__cell.is-narrow {
  width: 66px;
  height: 58px;
  padding-bottom: 0.3rem;
}
/* The wall's holiday cell, as the real one: no bottom padding, and 1.5px taller
   to make up the border a real week cell has no top or bottom of. */
.month-busy-gallery__cell.is-holiday:not(.is-wide, .is-1280) {
  height: 59.5px;
  padding-bottom: 0;
}
.month-busy-gallery__cell.is-wide {
  width: 11rem;
  height: 5.5rem;
  padding-bottom: 0.3rem;
}
.month-busy-gallery__cell.is-today {
  border-color: var(--today-edge);
  background: var(--today-tint);
}

.month-busy-gallery__header {
  display: flex;
  flex-wrap: wrap;
  flex-shrink: 0;
  justify-content: space-between;
  align-items: baseline;
  width: 100%;
  min-height: 1.2em;
  min-width: 0;
  container: holiday-cell / inline-size;
}
.month-busy-gallery__number {
  flex-shrink: 0;
  font-family: var(--font-data);
  font-size: var(--text-caption);
  font-weight: var(--weight-strong);
  color: var(--ink-2);
}
.is-holiday:not(.is-today) .month-busy-gallery__number {
  color: var(--holiday-ink);
  font-weight: var(--weight-title);
}
.is-today .month-busy-gallery__number {
  color: var(--focus-text);
  font-weight: var(--weight-title);
}

.month-busy-gallery__timed {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  container: mv-timed / size;
}

/* HolidayName drops its name at phone width by the viewport. The wall's cells
   are fixed-size stand-ins for the 800x480 wall, which shows it, so they keep
   it however narrow the gallery is viewed. */
@media (--bp-phone) {
  .month-busy-gallery__cell:not(.is-wide, .is-1280) :deep(.holiday-name--month) {
    display: -webkit-box;
  }
}
</style>
