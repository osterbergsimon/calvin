<!-- Dev-only: /ui-gallery.html?section=place-source. "Put it on a page" in the
     real pages editor: two pages from the same preset, so both have a region-1
     and a region-2, with Kitchen in view (calvin-twpa). `?state=replace` opens
     "Replace X?" for Kitchen's region-1, which must name Kitchen's app, not
     Home's. Taps work; nothing is saved. Fixed data. -->
<template>
  <div class="place-source-gallery" data-test="place-source-gallery">
    <h1 class="place-source-gallery__title">Calvin: put a source on a page</h1>
    <ScreenRegionEditor
      open
      :config="config"
      :place-source="placeSource"
      @update:config="patch => (config = { ...config, ...patch })"
      @placed="placeSource = null"
      @place-cancel="placeSource = null"
    />
  </div>
</template>

<script setup>
import { nextTick, onMounted, ref } from "vue";
import api from "@/services/api";
import ScreenRegionEditor from "@/components/settings/shared/ScreenRegionEditor.vue";
import { useWebServicesStore } from "@/stores/webServices";
import { galleryTheme } from "./galleryThemes.js";

// The editor asks for plugins, calendars and screens; answer here so nothing leaves.
api.defaults.adapter = async config => ({
  data: { plugins: [], sources: [], kiosks: [] },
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
  { id: "recipes", name: "Recipes", enabled: true },
  { id: "shopping", name: "Shopping list", enabled: true },
  { id: "buses", name: "Bus times", enabled: true },
];

const service = (id, size, serviceId) => ({
  id,
  size,
  kind: "service",
  serviceId,
  instanceIds: [serviceId],
});
// The clock bar stand-in shows the real time, so these pages have none.
const page = (id, name, regions) => ({
  id,
  name,
  clockBar: { enabled: false },
  activeRegionId: "region-1",
  layout: { version: 1, preset: "split_two", direction: "row", regions },
});
const config = ref({
  orientation: "landscape",
  dashboardScreens: {
    version: 2,
    activeScreenId: "kitchen",
    screens: [
      page("home", "Home", [
        service("region-1", 65, "recipes"),
        { id: "region-2", size: 35, kind: "calendar", instanceIds: [] },
      ]),
      page("kitchen", "Kitchen", [
        service("region-1", 65, "shopping"),
        { id: "region-2", size: 35, kind: "photos", instanceIds: [] },
      ]),
    ],
  },
});
const placeSource = ref({ id: "buses", name: "Bus times", kind: "service" });

onMounted(async () => {
  if (params.get("state") !== "replace") return;
  await nextTick();
  document.querySelector('[data-region-id="region-1"]').click();
});
</script>

<style scoped>
.place-source-gallery {
  min-height: 100vh;
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.place-source-gallery__title {
  margin: 0;
  padding: var(--gap-4);
  font-family: var(--font-display);
  font-size: var(--text-display);
}
</style>
