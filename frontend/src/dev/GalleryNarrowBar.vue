<template>
  <div ref="barEl" class="gallery__bar gallery__bar--narrow">
    <slot />
  </div>
</template>

<script setup>
// A short clock bar for the gallery, fitted by the pass the real bars use.
import { ref } from "vue";
import { useClockBarFit } from "../composables/useClockBarFit.js";

const barEl = ref(null);
useClockBarFit(barEl);
</script>
