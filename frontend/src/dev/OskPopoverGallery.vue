<!-- Dev-only: /ui-gallery.html?section=osk-popover&at=top|low. A Popover
     holding a text field (a list row's ColourField), open with the real
     on-screen keyboard up. `at=low` puts the row where the panel flips above it.
     Fixed data, no backend. -->
<template>
  <div class="osk-popover-gallery" data-test="osk-popover-gallery">
    <h1 class="osk-popover-gallery__title">
      Popover with a text field and the keyboard up: {{ ROW_PLACES[at] }}
    </h1>
    <div ref="row" class="osk-popover-gallery__row" :class="`osk-popover-gallery__row--${at}`">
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

const params = new URLSearchParams(window.location.search);
const at = params.get("at") === "low" ? "low" : "top";
const ROW_PLACES = { top: "row at the top", low: "row low on the screen" };
setupOskGalleryStage(params);

const colour = ref("#4caf50");
const row = ref(null);

// Waits for what the next step needs to be on the page, however slow the
// runner, and fails loudly if it never comes.
const waitFor = (find, what) =>
  new Promise((resolve, reject) => {
    const deadline = performance.now() + 5000;
    const look = () => {
      const found = find();
      if (found) resolve(found);
      else if (performance.now() > deadline) reject(new Error(`osk-popover: no ${what}`));
      else requestAnimationFrame(look);
    };
    look();
  });

// Open the picker, then Custom…, and focus its code field.
onMounted(async () => {
  await nextTick();
  // click() alone focuses nothing, so Escape would have no opener to return to.
  const trigger = row.value.querySelector("button");
  trigger.focus();
  trigger.click();
  const custom = await waitFor(
    () =>
      [...document.querySelectorAll(".popover__panel button")].find(button =>
        button.textContent.includes("Custom")
      ),
    "Custom button"
  );
  // The popover takes focus as it opens; moving it earlier would be undone.
  await waitFor(() => document.activeElement?.closest(".popover__panel"), "focus in the popover");
  custom.click();
  const field = await waitFor(
    () => document.querySelector(".popover__panel input:not([type='radio'])"),
    "colour code field"
  );
  field.focus();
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
  left: var(--gap-3);
  right: var(--gap-3);
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.osk-popover-gallery__row--top {
  top: 48px;
}

/* Below the middle of 800x480: the panel opens upward, capped at the top. */
.osk-popover-gallery__row--low {
  top: 208px;
}
</style>
