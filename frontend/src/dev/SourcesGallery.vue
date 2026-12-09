<!-- Dev-only: /ui-gallery.html?section=sources. The Content source rows in their
     states, with fixed data and no backend. -->
<template>
  <div
    class="sources-gallery"
    :class="{ dark: preset.dark }"
    :style="preset.vars"
    data-theme="calvin"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="sources-gallery"
  >
    <h1 class="sources-gallery__title">Calvin sources</h1>

    <section v-for="item in STATES" :key="item.id" :data-test="`gallery-source-${item.id}`">
      <h2 class="sources-gallery__label">{{ item.label }}</h2>
      <SourceList :rows="item.rows" />
    </section>
  </div>
</template>

<script setup>
import { onMounted } from "vue";
import SourceList from "@/components/settings/specialized/SourceList.vue";
import { buildSourceRow } from "@/utils/instanceSummary";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);

const state = (id, label, { error, enabled = true, name = "Living room" } = {}) => ({
  id,
  label,
  rows: [
    buildSourceRow(
      { id: "homey", name: "Homey", error_message: error },
      { id: `homey-${id}`, name, enabled, running: !error && enabled }
    ),
  ],
});

const STATES = [
  state("on", "On"),
  state("off", "Off", { enabled: false }),
  state("cant-start", "Can't start (saved as on)", {
    error: "ModuleNotFoundError: No module named 'homey'",
  }),
  state("cant-start-open", "Can't start, reason open, long name and reason", {
    name: "The upstairs hallway and landing sensors",
    error:
      "ImportError: cannot import name 'AsyncHomeyClient' from 'homey_client' (/data/plugins/homey/vendor/homey_client/__init__.py)",
  }),
  state("sealed", "Left off by sealed mode", {
    error:
      "Not turned on: it declares browser_origins and sealed mode is on. Turn sealed mode off (Settings → Security) to enable it.",
  }),
];

onMounted(() => {
  document
    .querySelector('[data-test="gallery-source-cant-start-open"] details')
    ?.setAttribute("open", "");
});
</script>

<style scoped>
.sources-gallery {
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

.sources-gallery__title {
  font-family: var(--font-display);
  font-size: var(--text-display);
}

.sources-gallery__label {
  font-size: var(--text-meta);
  color: var(--ink-2);
}
</style>
