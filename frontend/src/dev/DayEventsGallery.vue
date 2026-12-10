<!-- Dev-only: /ui-gallery.html?section=day-sheet. What a month day's "+N more"
     opens (calvin-5f30): the day's full list in the shared Dialog, open, with
     five events and an all-day one. `?state=long` adds the longest title
     the list has to clip; `?state=many` a 12-event day, whose
     list scrolls under the fixed header; `?state=scrolled` that day part-way
     down. Fixed data. -->
<template>
  <div
    class="day-sheet-gallery"
    :class="{ dark: preset.dark }"
    :style="preset.vars"
    data-theme="calvin"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="day-sheet-gallery"
  >
    <h1 class="day-sheet-gallery__title">Calvin day list</h1>
    <DayEventsSheet :model-value="true" :date="DATE" :events="events" />
  </div>
</template>

<script setup>
import { nextTick, onMounted } from "vue";
import DayEventsSheet from "@/components/DayEventsSheet.vue";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);

const DATE = new Date(2026, 11, 26);
const ev = (id, title, hour, extra = {}) => ({
  id,
  title,
  start: new Date(2026, 11, 26, hour).toISOString(),
  end: new Date(2026, 11, 26, hour + 1).toISOString(),
  all_day: false,
  color: "#275f86",
  ...extra,
});
const events = [
  ev("z", "Boxing Day open house", 0, { all_day: true, color: "#8a3a2b" }),
  ev("a", "Lunch with Maria", 9),
  ev("b", "Dentist", 13, { color: "#2f7d4f" }),
  ev("c", "Choir practice", 15),
  ev("d", "Dinner", 18, { color: "#8a3a2b" }),
  ...(params.get("state") === "long"
    ? [ev("e", "A very long title that has to be clipped by the list rather than wrap", 20)]
    : []),
  ...(["many", "scrolled"].includes(params.get("state"))
    ? Array.from({ length: 7 }, (_, i) =>
        ev(`m${i}`, `Errand ${i + 1}`, 19 + Math.floor((i * 5) / 7))
      )
    : []),
  // Enough rows that a phone's taller sheet scrolls too.
  ...(params.get("state") === "scrolled"
    ? Array.from({ length: 8 }, (_, i) => ev(`s${i}`, `Visit ${i + 1}`, 23))
    : []),
];

// `?state=scrolled`: the 12-event day part-way down, the header's edge showing.
onMounted(async () => {
  if (params.get("state") !== "scrolled") return;
  await nextTick();
  await document.fonts?.ready;
  const body = document.querySelector(".dialog__body");
  if (body) body.scrollTop = 120;
});
</script>

<style scoped>
.day-sheet-gallery {
  min-height: 100vh;
  padding: var(--gap-4);
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.day-sheet-gallery__title {
  font-family: var(--font-display);
  font-size: var(--text-display);
}
</style>
