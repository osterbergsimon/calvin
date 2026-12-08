<template>
  <figure
    class="theme-preview"
    :style="style"
    :data-mode="mode"
    :data-test="`theme-preview-${mode}`"
  >
    <figcaption class="theme-preview__mode">{{ mode === "dark" ? "Dark" : "Light" }}</figcaption>
    <p class="theme-preview__time">12:34</p>
    <div class="theme-preview__card">
      <p class="theme-preview__title">Family calendar</p>
      <p class="theme-preview__second">Today, two things</p>
      <ul class="theme-preview__events">
        <li v-for="event in EVENTS" :key="event.n" :style="{ '--chip': `var(--event-${event.n})` }">
          {{ event.title }}
        </li>
      </ul>
      <p class="theme-preview__quiet">Updated a minute ago</p>
      <p class="theme-preview__status">
        <span class="theme-preview__tone" data-tone="ok">Online</span>
        <span class="theme-preview__tone" data-tone="warn">Low</span>
        <span class="theme-preview__tone" data-tone="err">Failed</span>
      </p>
      <span class="theme-preview__accent">Add</span>
    </div>
  </figure>
</template>

<script setup>
import { computed } from "vue";
import { TYPE_THEMES } from "@/styles/typeThemes";
import { scopedThemeVars } from "@/utils/themeDraft";

// A picture of a screen in a draft's colours: not controls, so nothing in it
// takes focus. Forced colours replace its colours as they do everywhere.
const props = defineProps({
  draft: { type: Object, required: true },
  mode: { type: String, required: true },
});

const EVENTS = [1, 2, 3, 4, 5, 6, 7, 8].map(n => ({
  n,
  title: ["Swim", "Dentist", "Bins", "Dinner", "Piano", "Match", "Shop", "Call"][n - 1],
}));

const style = computed(() => {
  const font = TYPE_THEMES[props.draft.font];
  return {
    ...scopedThemeVars(props.draft[props.mode], props.draft.corners),
    ...(font && { "--font-display": font.display, "--font-ui": font.ui, "--font-data": font.data }),
    "--preview-scale": props.draft.textPercent / 100,
  };
});
</script>

<style scoped>
.theme-preview {
  display: flex;
  flex-direction: column;
  gap: var(--gap-2);
  min-width: 0;
  margin: 0;
  padding: var(--gap-3);
  font-family: var(--font-ui);
  /* The tokens already carry the screen's theme scale: take it out, so the
     draft's applies once. */
  font-size: calc(var(--text-meta) / var(--theme-text-scale, 1) * var(--preview-scale));
  color: var(--ink);
  background: var(--bg-0);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.theme-preview p,
.theme-preview ul {
  margin: 0;
}

.theme-preview__mode {
  font-size: var(--text-caption);
  color: var(--ink-2);
}

.theme-preview__time {
  font-family: var(--font-data);
  font-size: calc(var(--text-title) / var(--theme-text-scale, 1) * var(--preview-scale) * 1.4);
  font-variant-numeric: tabular-nums;
}

.theme-preview__card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--gap-2);
  padding: var(--gap-3);
  background: var(--bg-1);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}

.theme-preview__title {
  font-family: var(--font-display);
  font-weight: var(--weight-title);
}

.theme-preview__second {
  color: var(--ink-2);
}

.theme-preview__quiet {
  color: var(--ink-3);
}

.theme-preview__events {
  display: flex;
  flex-wrap: wrap;
  gap: var(--gap-1);
  padding: 0;
  list-style: none;
}

.theme-preview__events li {
  padding: 0 var(--gap-2);
  background: var(--bg-2);
  border: 1px solid var(--line-soft);
  border-inline-start: var(--gap-1) solid var(--chip);
  border-radius: var(--radius-control);
}

.theme-preview__status {
  display: flex;
  flex-wrap: wrap;
  gap: var(--gap-2);
}

.theme-preview__tone[data-tone="ok"] {
  color: var(--ok-text);
}

.theme-preview__tone[data-tone="warn"] {
  color: var(--warn-text);
}

.theme-preview__tone[data-tone="err"] {
  color: var(--err-text);
}

.theme-preview__accent {
  padding: var(--gap-1) var(--gap-4);
  font-weight: var(--weight-strong);
  color: var(--focus-ink);
  background: var(--focus);
  border-radius: var(--radius-control);
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
</style>
