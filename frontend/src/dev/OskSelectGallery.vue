<!-- Dev-only: /ui-gallery.html?section=osk-select&at=top|middle|bottom. A
     searchable SelectPill opened with the real on-screen keyboard up, with the
     trigger at three heights. Fixed data, no backend. -->
<template>
  <div class="osk-select-gallery" data-test="osk-select-gallery">
    <h1 class="osk-select-gallery__title">List with the keyboard up: trigger at the {{ at }}</h1>
    <div ref="row" class="osk-select-gallery__row" :class="`osk-select-gallery__row--${at}`">
      <span>Holidays</span>
      <SelectPill
        v-model="country"
        :options="COUNTRIES"
        searchable
        search-label="Search countries"
        aria-label="Holidays"
      />
    </div>
    <OnScreenKeyboard />
  </div>
</template>

<script setup>
import { nextTick, onMounted, ref } from "vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import OnScreenKeyboard from "@/components/ui/OnScreenKeyboard.vue";
import { OSK_MODE_STORAGE_KEY } from "@/composables/useOnScreenKeyboard";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const at = ["top", "middle", "bottom"].includes(params.get("at")) ? params.get("at") : "middle";
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);
// The list and the keyboard teleport to <body>, so the theme goes on the root.
for (const [key, value] of Object.entries(preset.vars)) {
  document.documentElement.style.setProperty(key, value);
}
document.documentElement.classList.toggle("dark", preset.dark);
window.localStorage.setItem(OSK_MODE_STORAGE_KEY, "on");
// No slide-in, so a shot cannot catch the keyboard half way up.
document.documentElement.classList.add("osk-gallery-still");

const COUNTRIES = [
  "Argentina",
  "Australia",
  "Austria",
  "Belgium",
  "Brazil",
  "Canada",
  "Denmark",
  "Finland",
  "France",
  "Germany",
  "Iceland",
  "Ireland",
  "Norway",
  "Sweden",
].map(name => ({ value: name, label: name }));
const country = ref("Sweden");
const row = ref(null);
// ?state=hidden: the keyboard was put away with its Hide key, so the list is
// still open and the floating Keyboard button is up.
const hidden = params.get("state") === "hidden";

const pressHide = async () => {
  for (let tries = 0; tries < 50; tries++) {
    const key = document.querySelector('.calvin-osk [data-skbtn="{hide}"]');
    if (key) {
      key.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
      key.click();
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
};

onMounted(async () => {
  await nextTick();
  row.value.querySelector("button").click();
  if (hidden) await pressHide();
});
</script>

<style scoped>
:global(.osk-gallery-still .calvin-osk) {
  transition: none;
}

.osk-select-gallery {
  height: 100vh;
  overflow: hidden;
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.osk-select-gallery__title {
  margin: 0;
  padding: var(--gap-3);
  font-size: var(--fs-2xs);
  color: var(--ink-3);
}

.osk-select-gallery__row {
  position: fixed;
  left: var(--gap-3);
  right: var(--gap-3);
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.osk-select-gallery__row--top {
  top: 48px;
}

.osk-select-gallery__row--middle {
  top: 38%;
}

.osk-select-gallery__row--bottom {
  bottom: 16px;
}
</style>
