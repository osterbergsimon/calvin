<!-- Dev-only: /ui-gallery.html?section=field-borders[&theme=ocean|forest|sunset][&mode=dark].
     Every field and switch in every state, on a card (--bg-1) and on the page
     (--bg-0). Hover and focus are held still with each control's own declarations
     for that state; one button of the stepper and one chip stand for the group.
     Fixed data, no backend. -->
<template>
  <div class="fields-gallery" data-test="field-borders-gallery">
    <h1 class="fields-gallery__title">Field borders and switches</h1>
    <section v-for="surface in ['card', 'page']" :key="surface" :class="`is-${surface}`">
      <h2 class="fields-gallery__label">On the {{ surface }}</h2>
      <div class="fields-gallery__grid">
        <div v-for="state in STATES" :key="state.id" :class="`state-${state.id}`">
          <h3 class="fields-gallery__label">{{ state.label }}</h3>
          <TextField
            :input-id="`${surface}-${state.id}-text`"
            label="Text field"
            :model-value="state.id === 'error' ? 'not an address' : ''"
            placeholder="Family calendar"
            :disabled="state.id === 'disabled'"
            :error="state.id === 'error' ? 'Enter a web address.' : ''"
          />
          <PasswordField
            :input-id="`${surface}-${state.id}-password`"
            label="Password field"
            :model-value="''"
            :disabled="state.id === 'disabled'"
            :error="state.id === 'error' ? 'Wrong password.' : ''"
          />
          <template v-if="!['error', 'disabled'].includes(state.id)">
            <PluginFieldRenderer
              plugin-id="gallery"
              :field-key="`${surface}-${state.id}-address`"
              :schema="{ label: 'Plugin field', ui: { component: 'input' } }"
              value="192.168.0.0"
            />
            <PluginFieldRenderer
              plugin-id="gallery"
              :field-key="`${surface}-${state.id}-notes`"
              :schema="{ label: 'Plugin text area', ui: { component: 'textarea' } }"
              value=""
            />
            <SelectPill model-value="week" :options="VIEWS" aria-label="Select" />
            <NumberStepper :model-value="30" unit="s" aria-label="Number" />
            <ColourField model-value="#275f86" label="Colour" compact />
            <ChipMultiSelect :model-value="['on']" :options="CHIPS" aria-label="Checkbox chips" />
          </template>
        </div>
      </div>
      <div class="fields-gallery__switches">
        <span>Off <ToggleSwitch :model-value="false" aria-label="Off" /></span>
        <span>On <ToggleSwitch :model-value="true" aria-label="On" /></span>
        <span>Off, disabled <ToggleSwitch :model-value="false" disabled aria-label="Off" /></span>
        <span>On, disabled <ToggleSwitch :model-value="true" disabled aria-label="On" /></span>
        <label><input type="checkbox" /> Browser checkbox</label>
        <label><input type="checkbox" checked /> Ticked</label>
      </div>
    </section>
  </div>
</template>

<script setup>
import { nextTick, onMounted } from "vue";
import TextField from "@/components/ui/TextField.vue";
import PasswordField from "@/components/ui/PasswordField.vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import NumberStepper from "@/components/ui/NumberStepper.vue";
import ColourField from "@/components/ui/ColourField.vue";
import ChipMultiSelect from "@/components/ui/ChipMultiSelect.vue";
import ToggleSwitch from "@/components/ui/ToggleSwitch.vue";
import PluginFieldRenderer from "@/components/PluginFieldRenderer.vue";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  params.get("theme") ?? "calvin",
  params.get("mode") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);
for (const [key, value] of Object.entries(preset.vars)) {
  document.documentElement.style.setProperty(key, value);
}
document.documentElement.classList.toggle("dark", preset.dark);

const STATES = [
  { id: "rest", label: "Rest" },
  { id: "hover", label: "Hover" },
  { id: "focus", label: "Focus" },
  { id: "error", label: "Error" },
  { id: "disabled", label: "Disabled" },
];
const VIEWS = [{ value: "week", label: "Week" }];
const CHIPS = [
  { value: "on", label: "Chosen" },
  { value: "off", label: "Not chosen" },
];

onMounted(async () => {
  await nextTick();
  document.body.dataset.galleryReady = "";
});
</script>

<style scoped>
.fields-gallery {
  min-height: 100vh;
  padding: var(--gap-3);
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}
.fields-gallery__title {
  margin: 0;
  font-size: var(--text-title);
}
.fields-gallery__label {
  font-size: var(--text-meta);
}
.is-card,
.is-page {
  margin-top: var(--gap-3);
  padding: var(--gap-3);
}
.is-card {
  background: var(--bg-1);
  border-radius: var(--radius-card);
}
.fields-gallery__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
  gap: var(--gap-4);
}
.fields-gallery__grid > div {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--gap-stack);
  min-width: 0;
}
/* Each control holds only what it draws for that state: the same declarations as
   its own rules (fieldBorder.spec.js compares them). Select, number, chip and
   plugin fields do not change their border on hover. */
.state-hover :deep(.text-field__input),
.state-hover :deep(.password-field__input),
.state-hover :deep(.colour-field__trigger) {
  border-color: var(--field-border-hover);
}
.state-focus :deep(.text-field__input) {
  border-color: var(--field-border-focus);
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.state-focus :deep(.password-field__input) {
  outline: none;
  border-color: var(--field-border-focus);
  box-shadow: 0 0 0 2px var(--field-halo, color-mix(in srgb, var(--focus) 20%, transparent));
}
.state-focus :deep(.form-input) {
  outline: none;
  border-color: var(--field-border-focus);
  box-shadow: 0 0 0 2px var(--field-halo, color-mix(in srgb, var(--focus) 22%, transparent));
}
.state-focus :deep(.pill),
.state-focus :deep(.colour-field__trigger),
.state-focus :deep(.chip:first-of-type) {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.state-focus :deep(.stepper__btn:first-of-type) {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
.fields-gallery__switches {
  display: flex;
  flex-wrap: wrap;
  gap: var(--gap-group);
  margin-top: var(--gap-4);
  font-size: var(--text-body);
}
.fields-gallery__switches > * {
  display: inline-flex;
  align-items: center;
  gap: var(--gap-2);
}
</style>
