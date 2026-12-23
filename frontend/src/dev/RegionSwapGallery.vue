<!-- Dev-only: /ui-gallery.html?section=region-swap. Swap with… in the real pages
     editor: a calendar limited to one source, a service with a long name, a
     service with none, and photos. A region is selected and the Swap with… button
     is in view; `?state=menu` opens the menu (icons, position labels, the row in
     hand and its region in the preview), `?state=swapped` picks its first entry
     and `?state=equal` opens it on four regions with the same name. `?state=reset`
     turns the calendar into photos (the Undo note under Shows) and `?state=back`
     turns it into the calendar again. `?theme=` picks the theme, `?mode=` light or
     dark. Nothing is saved. Fixed data. -->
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
// `theme=light|dark` is the mode, as design-shots' callers write it.
const theme = params.get("theme");
const isMode = theme === "light" || theme === "dark";
const preset = galleryTheme(
  isMode ? "calvin" : (theme ?? "calvin"),
  params.get("mode") ??
    (isMode ? theme : null) ??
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

const state = params.get("state");
const equalRegions = [1, 2, 3, 4].map(n => ({
  id: `region-${n}`,
  size: 25,
  kind: "service",
  instanceIds: [],
}));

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

if (state === "equal") config.value.dashboardScreens.screens[0].layout.regions = equalRegions;

const pause = () => new Promise(resolve => setTimeout(resolve, 20));
// The editor draws in a dialog a few ticks after mounting.
const until = async done => {
  for (let i = 0; i < 100 && !done(); i += 1) await pause();
};
const find = async selector => {
  await until(() => document.querySelector(selector));
  return document.querySelector(selector);
};

// Picks an entry of the Shows list, as a person would.
const show = async name => {
  (await find(".sre-rail .picker-trigger"))?.click();
  await find('[role="menuitem"]');
  [...document.querySelectorAll('[role="menuitem"]')]
    .find(item => item.textContent.trim() === name)
    ?.click();
  await until(() => !document.querySelector('[role="menuitem"]'));
};

const arrange = async () => {
  (await find('[data-region-id="region-1"]'))?.click();
  if (state === "reset" || state === "back") {
    await show("Photos");
    if (state === "back") await show("Calendar");
    (await find('[data-test="shows-undo"]'))?.scrollIntoView({ block: "nearest" });
    return;
  }
  const button = await find('.sre-rail [aria-haspopup="menu"]');
  if (!button) return;
  button.scrollIntoView({ block: "nearest" });
  if (!state) return;
  // Focus first, as a press would: it is where focus returns after a choice.
  button.focus({ preventScroll: true });
  button.click();
  if (state === "swapped") (await find('[role="menuitem"]'))?.click();
};

// For design-shots (`--wait-for "body[data-gallery-ready]"`): the dialog and the
// sheet move in, and the preview is sized after them.
const settled = async () => {
  const size = () => {
    const box = document.querySelector(".sre-regions")?.getBoundingClientRect();
    return box ? `${box.width}x${box.height}` : "";
  };
  let last = "";
  let same = 0;
  for (let i = 0; i < 200 && same < 25; i += 1) {
    await pause();
    const now = size();
    same = now === last ? same + 1 : 0;
    last = now;
  }
  document.body.dataset.galleryReady = "true";
};

onMounted(async () => {
  await arrange();
  await settled();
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
