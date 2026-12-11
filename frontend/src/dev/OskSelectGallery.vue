<!-- Dev-only: /ui-gallery.html?section=osk-select&at=top|middle|bottom[&hidden=1][&others=1]. A
     searchable SelectPill opened with the real on-screen keyboard up, with the
     trigger at three heights. `hidden=1` then taps Hide, leaving the list open
     with the floating Keyboard button. `others=1` adds other rows' controls where
     that button would land: day chips above a bottom row, a segmented control
     under a middle one. Fixed data, no backend. -->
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
    <div v-if="others && at === 'bottom'" class="osk-select-gallery__other-above">
      <ChipMultiSelect v-model="days" :options="DAYS" aria-label="Weekend days" />
    </div>
    <div v-if="others && at === 'middle'" class="osk-select-gallery__other-below">
      <SegmentedControl v-model="format" :options="FORMATS" aria-label="Time format" />
    </div>
    <OnScreenKeyboard ref="keyboard" />
  </div>
</template>

<script setup>
import { nextTick, onMounted, ref } from "vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import ChipMultiSelect from "@/components/ui/ChipMultiSelect.vue";
import SegmentedControl from "@/components/ui/SegmentedControl.vue";
import OnScreenKeyboard from "@/components/ui/OnScreenKeyboard.vue";
import { setupOskGalleryStage, waitFor } from "./oskGalleryStage.js";

const params = new URLSearchParams(window.location.search);
const at = ["top", "middle", "bottom"].includes(params.get("at")) ? params.get("at") : "middle";
const hidden = params.get("hidden") === "1";
const others = params.get("others") === "1";
setupOskGalleryStage(params);
// The Keyboard button shows on touch screens only, which a shot's browser is not.
if (hidden) window.localStorage.setItem("calvin-touch-controls", "on");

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
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => ({ value: d, label: d }));
const days = ref(["Sat", "Sun"]);
const FORMATS = ["24h", "12h"].map(f => ({ value: f, label: f }));
const format = ref("24h");
const row = ref(null);
const keyboard = ref(null);

onMounted(async () => {
  await nextTick();
  row.value.querySelector("button").click();
  if (!hidden) return;
  await waitFor(() => document.querySelector(".osk.osk--shown"), "keyboard");
  keyboard.value.handleKeyPress("{hide}");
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

.osk-select-gallery__other-above,
.osk-select-gallery__other-below {
  position: fixed;
  right: var(--gap-3);
}

.osk-select-gallery__other-above {
  bottom: 88px;
}

.osk-select-gallery__other-below {
  bottom: 16px;
}
</style>
