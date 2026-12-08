<template>
  <div class="seg" role="radiogroup" :aria-label="ariaLabel" @keydown="onKey">
    <button
      v-for="(o, i) in options"
      :key="o.value"
      :ref="el => setRef(el, i)"
      type="button"
      role="radio"
      class="seg__btn"
      :class="{ on: o.value === modelValue }"
      :aria-checked="o.value === modelValue ? 'true' : 'false'"
      :tabindex="o.value === modelValue ? 0 : -1"
      @click="select(o.value)"
    >
      <span v-if="o.icon" class="seg__ic" aria-hidden="true">{{ o.icon }}</span>
      {{ o.label }}
    </button>
  </div>
</template>

<script setup>
import { ref } from "vue";

const props = defineProps({
  // A segment can carry a boolean (e.g. Photo frame Off/On).
  modelValue: { type: [String, Number, Boolean], default: null },
  options: { type: Array, required: true },
  ariaLabel: { type: String, default: null },
});
const emit = defineEmits(["update:modelValue"]);

const refs = ref([]);
const setRef = (el, i) => {
  if (el) refs.value[i] = el;
};

const select = v => {
  if (v !== props.modelValue) emit("update:modelValue", v);
};

const onKey = e => {
  const idx = props.options.findIndex(o => o.value === props.modelValue);
  if (idx < 0) return;
  let n = idx;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") n = (idx + 1) % props.options.length;
  else if (e.key === "ArrowLeft" || e.key === "ArrowUp")
    n = (idx - 1 + props.options.length) % props.options.length;
  else return;
  e.preventDefault();
  emit("update:modelValue", props.options[n].value);
  refs.value[n]?.focus();
};
</script>

<style scoped>
/* The track's geometry is overridable so a dense header can put it on the same
   control height/radius as the buttons beside it. The defaults keep the
   gallery's padded track, whose segments stay at the touch-target height. */
.seg {
  display: inline-flex;
  box-sizing: border-box;
  height: var(--seg-height, auto);
  background: var(--bg-0);
  border: 1px solid var(--line);
  border-radius: var(--seg-radius, var(--radius-field));
  padding: var(--seg-padding, var(--space-3xs));
}
.seg__btn {
  font-family: var(--font-ui);
  font-size: var(--seg-font, var(--fs-control));
  font-weight: var(--weight-strong);
  color: var(--ink-2);
  background: transparent;
  border: 0;
  border-radius: var(--seg-btn-radius, var(--radius-control));
  padding: var(--seg-btn-padding, 0.625rem 1.125rem);
  min-width: var(--touch-target);
  min-height: var(--seg-btn-min-height, var(--touch-target));
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 0.4375rem; /* 7px */
}
.seg__btn.on {
  background: var(--focus);
  color: var(--focus-ink);
}
.seg__btn:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
/* High Contrast flattens the selected fill; system colours keep the chosen
   segment readable. Left to the browser's adjustment, Chromium lays a plate in
   the page's Canvas colour behind text on any fill that is not Canvas (and its
   `Highlight` is the translucent selection colour), so a label painted in the
   fill's own text colour sits on a plate the same colour as itself and vanishes
   (calvin-6apt). Opting this one segment out of the adjustment draws the pair
   as written: `SelectedItem`/`SelectedItemText` are opaque and paired, and
   Highlight is the fallback for an engine without them. Opting out frees the
   focus outline from the adjustment too, so it names its system colour. */
@media (forced-colors: active) {
  .seg__btn.on {
    forced-color-adjust: none;
    background: Highlight;
    color: HighlightText;
    background: SelectedItem;
    color: SelectedItemText;
  }
  .seg__btn.on:focus-visible {
    outline-color: Highlight;
  }
}
</style>
