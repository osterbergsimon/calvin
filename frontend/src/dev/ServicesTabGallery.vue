<!-- Dev-only: /ui-gallery.html?section=services-tab. The Web pages & apps list as
     Settings draws it, one row per placement line: on a page, on two, on a page and
     in the clock bar, on no page, on no page and in the clock bar, on a page with a
     long name, on five pages. `?state=saved` shows the "Garden forecast" row as just
     saved (tinted, with its primary button). Fixed data and no backend: the plugin list is set directly, so
     ServicesTab never loads it. -->
<template>
  <div
    class="services-gallery"
    :class="{ dark: preset.dark }"
    :style="preset.vars"
    data-theme="calvin"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="services-tab-gallery"
  >
    <h1 class="services-gallery__title">Calvin web pages &amp; apps</h1>
    <ServicesTab ref="tab" :config="config" />
  </div>
</template>

<script setup>
import { onMounted, ref } from "vue";
import ServicesTab from "@/components/settings/tabs/content/ServicesTab.vue";
import { usePlugins } from "@/composables";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);

const saved = params.get("state") === "saved";
const tab = ref(null);
onMounted(() => {
  if (saved) tab.value.markSaved("weather-2");
});

const plugin = (id, name, over = {}) => ({
  id,
  name,
  type: "service",
  enabled: true,
  display_schema: { kind: "iframe" },
  ...over,
});
const instance = (id, name, order, over = {}) => ({
  id,
  name,
  enabled: true,
  running: true,
  display_order: order,
  config: {},
  ...over,
});
const region = (id, serviceId) => ({
  id,
  kind: "service",
  size: 100,
  serviceId,
  instanceIds: [serviceId],
});
const screen = (id, name, regions) => ({
  id,
  name,
  layout: { regions },
  activeRegionId: regions[0].id,
});

const { plugins, pluginInstances } = usePlugins();
plugins.value = [
  plugin("mealie", "Mealie"),
  plugin("weather", "Weather", { statusbar_schema: { kind: "status" } }),
  plugin("grafana", "Grafana"),
];
pluginInstances.value = {
  mealie: [
    instance("mealie-1", "Recipes", 0),
    instance("mealie-2", "Meal plan", 1),
    instance("mealie-3", "Shopping list", 2),
  ],
  weather: [
    instance("weather-1", "Hallway forecast", 3),
    instance("weather-2", "Garden forecast", 4),
  ],
  grafana: [
    instance("grafana-1", "Energy", 5),
    instance("grafana-2", "Family overview", 6),
    instance("grafana-3", "Wall clock", 7),
  ],
};

const config = {
  dashboardScreens: {
    version: 2,
    activeScreenId: "home",
    screens: [
      screen("home", "Home", [
        region("r1", "mealie-1"),
        region("r2", "weather-1"),
        region("r5", "grafana-3"),
      ]),
      screen("week", "Week", [region("r3", "mealie-1"), region("r4", "grafana-1")]),
      screen("long", "Kitchen and living room overview for the whole family", [
        region("r6", "grafana-2"),
      ]),
      ...["Kitchen", "Living room", "Kids room", "Office"].map((name, i) =>
        screen(`many-${i}`, name, [region(`r7-${i}`, "grafana-3")])
      ),
    ],
  },
};
</script>

<style scoped>
.services-gallery {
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

.services-gallery__title {
  font-family: var(--font-display);
  font-size: var(--text-display);
}
</style>
