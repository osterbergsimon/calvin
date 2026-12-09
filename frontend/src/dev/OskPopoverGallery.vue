<!-- Dev-only: /ui-gallery.html?section=osk-popover. A Popover holding a text
     field (a list row's ColourField), open with the real on-screen keyboard up.
     Fixed data, no backend. -->
<template>
  <div class="osk-popover-gallery" data-test="osk-popover-gallery">
    <h1 class="osk-popover-gallery__title">Popover with a text field and the keyboard up</h1>
    <div ref="row" class="osk-popover-gallery__row">
      <span>Family calendar</span>
      <ColourField v-model="colour" label="Colour for Family calendar" compact />
    </div>
    <OnScreenKeyboard />
  </div>
</template>

<script setup>
import { nextTick, onMounted, ref } from "vue";
import ColourField from "@/components/ui/ColourField.vue";
import OnScreenKeyboard from "@/components/ui/OnScreenKeyboard.vue";
import { setupOskGalleryStage } from "./oskGalleryStage.js";

setupOskGalleryStage(new URLSearchParams(window.location.search));

const colour = ref("#4caf50");
const row = ref(null);

// Open the picker, then Custom…, and focus its code field.
const settle = () => new Promise(resolve => setTimeout(resolve, 50));
onMounted(async () => {
  await nextTick();
  row.value.querySelector("button").click();
  await settle();
  [...document.querySelectorAll(".popover__panel button")]
    .find(button => button.textContent.includes("Custom"))
    ?.click();
  await settle();
  document.querySelector(".popover__panel input:not([type='radio'])")?.focus();
});
</script>

<style scoped>
.osk-popover-gallery {
  height: 100vh;
  overflow: hidden;
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.osk-popover-gallery__title {
  margin: 0;
  padding: var(--gap-3);
  font-size: var(--fs-2xs);
  color: var(--ink-3);
}

.osk-popover-gallery__row {
  position: fixed;
  top: 48px;
  left: var(--gap-3);
  right: var(--gap-3);
  display: flex;
  justify-content: space-between;
  align-items: center;
}
</style>
