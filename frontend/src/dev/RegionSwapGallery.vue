<!-- Dev-only: /ui-gallery.html?section=region-swap. Swap with… in the real pages
     editor: a calendar limited to one source, a service with a long name, a
     service with none, and photos. A region is selected; `?state=menu` opens the
     menu (icons, position labels, the region in hand marked in the preview) and
     `?state=swapped` picks its first entry. Nothing is saved. Fixed data. -->
<template>
  <div class="region-swap-gallery" data-test="region-swap-gallery">
    <h1 class="region-swap-gallery__title">Calvin: swap two regions</h1>
    <ScreenRegionEditor
      open
      :config="config"
      @update:config="patch => (config = { ...config, ...patch })"
    />
  </div>
</template>

<script setup>
import { onMounted, ref } from "vue";
import api from "@/services/api";
import ScreenRegionEditor from "@/components/settings/shared/ScreenRegionEditor.vue";
import { useWebServicesStore } from "@/stores/webServices";
import { galleryTheme } from "./galleryThemes.js";

// The editor asks for plugins, calendars and screens; answer here so nothing leaves.
api.defaults.adapter = async config => ({
  data: { plugins: [], sources: [{ id: "family", name: "Family", enabled: true }], kiosks: [] },
  status: 200,
  statusText: "OK",
  headers: {},
  config,
});

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);
// The dialog teleports, so the theme goes on the root.
for (const [key, value] of Object.entries(preset.vars)) {
  document.documentElement.style.setProperty(key, value);
}
document.documentElement.classList.toggle("dark", preset.dark);

useWebServicesStore().services = [
  { id: "recipes", name: "Recipes and the weekly shopping list", enabled: true },
];

const config = ref({
  orientation: "landscape",
  dashboardScreens: {
    version: 2,
    activeScreenId: "home",
    screens: [
      {
        id: "home",
        name: "Home",
        // The clock bar stand-in shows the real time, so this page has none.
        clockBar: { enabled: false },
        activeRegionId: "region-1",
        layout: {
          version: 1,
          preset: "split_two",
          direction: "row",
          regions: [
            { id: "region-1", size: 40, kind: "calendar", instanceIds: ["family"] },
            {
              id: "region-2",
              size: 30,
              kind: "service",
              split: {
                direction: "column",
                regions: [
                  { id: "region-2-a", size: 50, kind: "service", instanceIds: ["recipes"] },
                  { id: "region-2-b", size: 50, kind: "service", instanceIds: [] },
                ],
              },
            },
            { id: "region-3", size: 30, kind: "photos", instanceIds: [] },
          ],
        },
      },
    ],
  },
});

const click = async selector => {
  // The editor draws in a dialog a few ticks after mounting.
  for (let i = 0; i < 100 && !document.querySelector(selector); i += 1) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  document.querySelector(selector)?.click();
};

onMounted(async () => {
  await click('[data-region-id="region-1"]');
  const state = params.get("state");
  if (!state) return;
  await click('.sre-rail [aria-haspopup="menu"]');
  if (state === "swapped") await click('[role="menuitem"]');
});
</script>

<style scoped>
.region-swap-gallery {
  min-height: 100vh;
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.region-swap-gallery__title {
  margin: 0;
  padding: var(--gap-4);
  font-family: var(--font-display);
  font-size: var(--text-display);
}
</style>
