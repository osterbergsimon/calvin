<!-- Dev-only: /ui-gallery.html?section=theme-picker[&size=wall]. The real
     settings top bar over a Look row holding the real ThemePicker, open (calvin-qecq).
     The picker lists the built-in sample themes from a fixed answer, no backend.
     `size=wall` frames the page at the 800x480 wall panel, as its own viewport,
     so the short-screen layout applies as it does on the device. -->
<template>
  <!-- For --wait-for: the picker is open (in the frame, for the wall). -->
  <span v-if="ready" class="theme-picker-gallery__ready" data-gallery-ready />
  <iframe
    v-if="wall"
    class="theme-picker-gallery__wall"
    title="The 800x480 wall panel"
    :src="wallSrc"
  />
  <div v-else class="theme-picker-gallery" data-test="theme-picker-gallery">
    <SettingsTopBar category-label="Screens" section-label="Look" save-state="saved" />
    <div ref="row" class="theme-picker-gallery__row">
      <span>Theme</span>
      <ThemePicker :selected-theme-id="many ? 'summer' : 'ocean'" />
    </div>
  </div>
</template>

<script setup>
import { nextTick, onMounted, ref } from "vue";
import api from "@/services/api";
import SettingsTopBar from "@/components/settings/shell/SettingsTopBar.vue";
import ThemePicker from "@/components/settings/shell/ThemePicker.vue";
import builtin from "../../../backend/data/themes/builtin.json";
import { KIOSK_ROOT_CLASS } from "../styles/breakpoints";
import { setupOskGalleryStage, waitFor } from "./oskGalleryStage.js";

const params = new URLSearchParams(window.location.search);
const wall = params.get("size") === "wall" && window.self === window.top;
const wallSrc = (() => {
  const next = new URLSearchParams(params);
  next.set("size", "wall-inner");
  return `?${next}`;
})();

const SHIPPED = Object.values(builtin).map(theme => ({
  ...theme,
  type: "theme",
  selectable: true,
  is_builtin: true,
}));
// ?themes=many: the states that broke on the wall. A long name, a theme made
// here (Change), an installed theme (Make a copy), one that needs an update and
// one with a status-colour warning.
const MANY = [
  { id: "summer", name: "Grandmother's summer house", made_here: true },
  {
    id: "evening",
    name: "Family evening colours by Anna",
    made_here: true,
    validation_warnings: ["Status colours close"],
  },
  { id: "installed", name: "Nordic Dusk", installed: true },
  { id: "old", name: "Retro terminal with a very long name that runs on", selectable: false },
].map(theme => ({ ...SHIPPED[1], type: "theme", selectable: true, is_builtin: false, ...theme }));
const many = params.get("themes") === "many";
const THEMES = many ? [...MANY, ...SHIPPED] : SHIPPED;
const reply = data =>
  Promise.resolve({ data, status: 200, statusText: "OK", headers: {}, config: {} });
// A fixed answer, so the page is the same every time and never reaches a server.
api.defaults.adapter = config => {
  const url = String(config.url || "");
  const one = THEMES.find(theme => url === `/plugins/${theme.id}`);
  return reply(one ?? { plugins: THEMES });
};

setupOskGalleryStage(params);
if (params.get("size") === "wall-inner") document.documentElement.classList.add(KIOSK_ROOT_CLASS);

const row = ref(null);
const ready = ref(false);
onMounted(async () => {
  if (wall) return;
  await nextTick();
  const trigger = await waitFor(() => row.value?.querySelector("button"), "picker trigger");
  trigger.focus();
  trigger.click();
  await waitFor(() => document.querySelector(".theme-selection-item"), "theme list");
  window.parent.postMessage("theme-picker-open", window.location.origin);
  ready.value = true;
});
window.addEventListener("message", event => {
  if (event.data === "theme-picker-open") ready.value = true;
});
</script>

<style>
.theme-picker-gallery__ready {
  position: fixed;
  left: 0;
  bottom: 0;
  width: 2px;
  height: 2px;
  pointer-events: none;
}
/* No entrance animation, so a shot cannot catch the panel half way in. */
.popover__panel {
  animation: none !important;
}
</style>

<style scoped>
.theme-picker-gallery {
  height: 100vh;
  overflow: hidden;
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}
.theme-picker-gallery__row {
  position: fixed;
  left: var(--gap-4);
  right: var(--gap-4);
  bottom: 22vh;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--gap-3) var(--gap-4);
  background: var(--bg-1);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
}
.theme-picker-gallery__wall {
  display: block;
  width: 800px;
  height: 480px;
  border: 1px solid var(--line);
}
</style>
