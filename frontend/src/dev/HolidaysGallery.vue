<!-- Dev-only: /ui-gallery.html?section=holidays. The holiday name mark and the
     Holidays settings rows in their states, with fixed data and no backend. -->
<template>
  <div
    class="holidays-gallery"
    :class="{ dark: preset.dark }"
    :style="preset.vars"
    data-theme="calvin"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="holidays-gallery"
  >
    <h1 class="holidays-gallery__title">Calvin holidays</h1>

    <section v-for="item in NAMES" :key="item.label" :data-test="`gallery-holiday-name-${item.id}`">
      <h2 class="holidays-gallery__label">{{ item.label }}</h2>
      <div
        class="holidays-gallery__cell"
        :class="[
          `holidays-gallery__cell--${item.layout}`,
          { 'is-today': item.today, 'is-narrow': item.narrow, 'has-events': item.events },
        ]"
        :title="item.name"
      >
        <span class="holidays-gallery__number">25</span>
        <HolidayName :name="item.name" :layout="item.layout" />
        <span v-if="item.events" class="holidays-gallery__event">18:00 Dinner</span>
      </div>
    </section>

    <section v-for="item in SETTINGS" :key="item.label" :data-test="`gallery-holiday-${item.id}`">
      <h2 class="holidays-gallery__label">{{ item.label }}</h2>
      <SettingsSection :id="`gallery-holidays-${item.id}`" title="Calendar basics">
        <HolidaySettings v-bind="item.props" />
      </SettingsSection>
    </section>
  </div>
</template>

<script setup>
import { onMounted } from "vue";
import HolidayName from "@/components/HolidayName.vue";
import HolidaySettings from "@/components/settings/shared/HolidaySettings.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);

const name = (id, label, text, layout = "month", today = false) => ({
  id,
  label,
  name: text,
  layout,
  today,
});
const NAMES = [
  name("month", "Month cell (the name hides at phone width)", "Christmas Day"),
  name("long", "Month cell, long name", "Second Day of Christmas"),
  name("two", "Month cell, two holidays", "National Foundation Day · Chuseok"),
  name("today", "Month cell, today", "Christmas Day", "month", true),
  {
    ...name("narrow", "Narrow month cell, name under the number", "Christmas Day"),
    narrow: true,
  },
  {
    ...name("narrow-long", "Narrow month cell, long name", "Day following Christmas Day"),
    narrow: true,
  },
  {
    ...name("narrow-events", "Narrow month cell on a day with events", "New Year's Eve"),
    narrow: true,
    events: true,
  },
  name("week", "Week column", "Christmas Day", "week"),
  name("week-long", "Week column, long name", "Day following the Second Day of Christmas", "week"),
  name("day", "Day column header (every width)", "Second Day of Christmas", "day"),
  name(
    "day-long",
    "Day column header, long name",
    "National Foundation Day · Chuseok · Day following the Second Day of Christmas",
    "day"
  ),
  name("day-today", "Day column header, today", "Christmas Day", "day", true),
];

const countries = [
  { code: "DE", name: "Germany", regions: [{ code: "BY", name: "Bayern" }] },
  { code: "SE", name: "Sweden", regions: [] },
];
const settings = (id, label, props) => ({
  id,
  label,
  props: { countries, timezone: "Europe/Stockholm", ...props },
});
const SETTINGS = [
  settings("off", "Settings, off", {}),
  settings("country", "Settings, a country without regions", { country: "SE" }),
  settings("region", "Settings, a country with regions", { country: "DE", region: "BY" }),
  settings("failed", "Settings, the countries can't be listed (no rows)", { countries: null }),
];

// &open=1 opens the first country list, with the time zone's suggestion. Its
// panel teleports to <body>, so the mode goes on the root as well.
onMounted(() => {
  if (!params.has("open")) return;
  document.documentElement.classList.toggle("dark", preset.dark);
  document.querySelector('[data-test="gallery-holiday-off"] button')?.click();
});
</script>

<style scoped>
.holidays-gallery {
  display: grid;
  grid-template-columns: minmax(0, 43rem);
  justify-content: center;
  align-content: start;
  gap: var(--gap-section);
  min-height: 100vh;
  padding: var(--gap-4);
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.holidays-gallery__title {
  font-family: var(--font-display);
  font-size: var(--text-display);
}

.holidays-gallery__label {
  font-size: var(--text-meta);
  color: var(--ink-2);
}

/* A stand-in day cell at the wall panel's width. */
.holidays-gallery__cell {
  display: flex;
  align-items: baseline;
  width: 7rem;
  min-height: 4rem;
  align-content: flex-start;
  padding: var(--gap-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  background: var(--bg-1);
}

/* Month cells are the name's container, as the calendar's day header is. */
.holidays-gallery__cell--month {
  flex-wrap: wrap;
  width: 11rem;
  container: holiday-cell / inline-size;
}

.holidays-gallery__cell--month.is-narrow {
  width: 4.375rem;
  padding: var(--gap-1);
}

.holidays-gallery__cell.has-events {
  --holiday-lines: 1;
}

.holidays-gallery__event {
  flex: 0 0 100%;
  overflow: hidden;
  font-size: var(--text-dense);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.holidays-gallery__cell--day {
  width: 100%;
}

.holidays-gallery__cell--week {
  flex-wrap: wrap;
  width: 5rem;
}

.holidays-gallery__number {
  font-weight: var(--weight-title);
  color: var(--holiday-ink);
}

.holidays-gallery__cell.is-today {
  border-color: var(--today-edge);
  background: var(--today-tint);
}

.is-today .holidays-gallery__number {
  color: var(--focus-text);
}
</style>
