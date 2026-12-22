<!-- Dev-only mock-up (calvin-ut6x): /ui-gallery.html?section=mock-borders.
     Field borders and the off switch track: today beside 60% ink over --bg-1,
     in Calvin, Forest and Sunset. Real TextField and ToggleSwitch; the option is
     a style override in this file. The ratios are computed from each theme's
     own tokens. ?mode=dark shows the dark palettes. -->
<template>
  <div
    class="borders-mock"
    :class="{ dark }"
    data-theme="calvin"
    :data-mode="dark ? 'dark' : 'light'"
  >
    <h1 class="borders-mock__title">calvin-ut6x: field borders and off switch track</h1>
    <section
      v-for="theme in THEMES"
      :key="theme.id"
      :ref="el => (themeEls[theme.id] = el)"
      class="borders-mock__theme"
      :class="{ dark }"
      :style="{ ...SWITCH_TOKENS, ...theme.preset.vars }"
    >
      <h2 class="borders-mock__label">{{ theme.name }} {{ mockMode }}</h2>
      <div class="borders-mock__row">
        <div
          v-for="col in COLUMNS"
          :key="col.id"
          class="borders-mock__column"
          :class="`is-${col.id}`"
        >
          <h3 class="borders-mock__label">{{ col.label }}</h3>
          <p class="borders-mock__ratios">{{ ratios[theme.id]?.[col.id] }}</p>
          <!-- The card is --bg-1; the block under it sits on the page, --bg-0. -->
          <div v-for="surface in ['card', 'page']" :key="surface" :class="`is-${surface}`">
            <TextField
              :id="`${theme.id}-${col.id}-${surface}-name`"
              :label="surface === 'card' ? 'Name (on a card)' : 'Name (on the page)'"
              model-value=""
              placeholder="Family calendar"
            />
            <div class="borders-mock__switches">
              <span>Off <ToggleSwitch :model-value="false" aria-label="Off" /></span>
              <span>On <ToggleSwitch :model-value="true" aria-label="On" /></span>
            </div>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup>
import { onMounted, reactive } from "vue";
import TextField from "@/components/ui/TextField.vue";
import ToggleSwitch from "@/components/ui/ToggleSwitch.vue";
import { galleryTheme } from "../galleryThemes.js";
import { mockMode, mockReady } from "./mockMode.js";

const dark = mockMode === "dark";
// theme.css computes these on :root, so a dark wrapper would keep the light
// values; the app puts .dark on <html>. Declare them again on each section.
const SWITCH_TOKENS = {
  "--switch-track-off": "color-mix(in srgb, var(--ink) 28%, var(--bg-1))",
  "--switch-knob": "var(--bg-1)",
  "--switch-knob-on": "var(--bg-1)",
};
const THEMES = ["Calvin", "Forest", "Sunset"].map(name => ({
  id: name.toLowerCase(),
  name,
  preset: galleryTheme(name.toLowerCase(), mockMode),
}));
const COLUMNS = [
  { id: "today", label: "Today's look" },
  { id: "ink60", label: "Option: 60% ink" },
];

const themeEls = reactive({});
const ratios = reactive({});

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.trim().slice(i, i + 2), 16));
const mix = (a, b, share) => a.map((v, i) => v * share + b[i] * (1 - share));
const luminance = colour => {
  const [r, g, b] = colour.map(v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return `${((hi + 0.05) / (lo + 0.05)).toFixed(2)}:1`;
};

onMounted(async () => {
  for (const theme of THEMES) {
    const style = getComputedStyle(themeEls[theme.id]);
    const token = name => rgb(style.getPropertyValue(`--${name}`));
    const [ink, card, page] = [token("ink"), token("bg-1"), token("bg-0")];
    const heavy = mix(ink, card, 0.6);
    const line = token("line");
    const off = mix(ink, card, 0.28);
    ratios[theme.id] = {
      today: `Border ${contrast(line, card)} card, ${contrast(line, page)} page. Off track ${contrast(off, card)} card, ${contrast(off, page)} page.`,
      ink60: `Border ${contrast(heavy, card)} card, ${contrast(heavy, page)} page. Off track ${contrast(heavy, card)} card, ${contrast(heavy, page)} page.`,
    };
  }
  await mockReady();
});
</script>

<style scoped>
.borders-mock {
  min-height: 100vh;
  padding: var(--gap-4);
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}
.borders-mock__title {
  font-family: var(--font-display);
  font-size: var(--text-title);
}
.borders-mock__theme {
  margin-top: var(--gap-4);
  padding: var(--gap-3);
  background: var(--bg-0);
  color: var(--ink);
}
.borders-mock__label,
.borders-mock__ratios {
  margin: var(--gap-2) 0;
  font-size: var(--text-meta);
}
.borders-mock__row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--gap-4);
}
.borders-mock__column {
  min-width: 0;
}
.borders-mock__ratios {
  min-height: 3em;
}
.is-card {
  padding: var(--gap-3);
  background: var(--bg-1);
  border-radius: var(--radius-inset);
}
.is-page {
  padding: var(--gap-3);
}
.borders-mock__switches {
  display: flex;
  gap: var(--gap-section);
  margin-top: var(--gap-3);
  font-size: var(--text-body);
}
.borders-mock__switches span {
  display: inline-flex;
  align-items: center;
  gap: var(--gap-2);
}
.is-ink60 :deep(.text-field__input) {
  border-color: color-mix(in srgb, var(--ink) 60%, var(--bg-1));
}
.is-ink60 :deep(.tog:not(.on)) {
  background: color-mix(in srgb, var(--ink) 60%, var(--bg-1));
}
</style>
