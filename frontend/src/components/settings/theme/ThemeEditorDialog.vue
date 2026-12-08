<template>
  <Dialog
    :model-value="modelValue"
    size="full"
    :bleed="narrow"
    :title="draft?.id ? 'Change theme' : 'Make a theme'"
    close-label="Close without saving"
    @update:model-value="value => emit('update:modelValue', value)"
  >
    <div v-if="draft" class="theme-editor" data-test="theme-editor">
      <div class="theme-editor__rail">
        <TextField
          v-model="draft.name"
          label="Name"
          maxlength="60"
          input-test="theme-name"
          placeholder="Plum"
        />

        <div v-if="!draft.id && startOptions.length" class="theme-editor__row">
          <span>Start from</span>
          <SelectPill
            :model-value="startId"
            :options="startOptions"
            aria-label="Start from"
            @update:model-value="id => emit('start-from', id)"
          />
        </div>

        <div class="theme-editor__row">
          <span>Font</span>
          <SelectPill
            :model-value="draft.font ?? ''"
            :options="FONT_OPTIONS"
            aria-label="Font"
            @update:model-value="value => (draft.font = value || null)"
          />
        </div>
        <div class="theme-editor__row">
          <span>Text size</span>
          <NumberStepper
            v-model="draft.textPercent"
            :min="TEXT_PERCENT_MIN"
            :max="TEXT_PERCENT_MAX"
            :step="5"
            unit="%"
            aria-label="Text size"
          />
        </div>
        <div class="theme-editor__row">
          <span>Corners</span>
          <SegmentedControl
            v-model="draft.corners"
            :options="CORNER_OPTIONS"
            aria-label="Corners"
          />
        </div>

        <section
          v-for="group in ROLE_GROUPS"
          :key="group.label"
          class="theme-editor__group"
          :aria-label="group.label"
        >
          <h3 class="theme-editor__heading">
            <span>{{ group.label }}</span>
            <span class="theme-editor__column">Light</span>
            <span class="theme-editor__column">Dark</span>
          </h3>
          <div
            v-for="[key, name] in group.roles"
            :key="key"
            class="theme-editor__role"
            :data-role="key"
          >
            <span>{{ name }}</span>
            <div v-for="mode in MODES" :key="mode" class="theme-editor__cell" :data-mode="mode">
              <ColourField
                v-model="draft[mode][key]"
                compact
                :label="`${name}, ${mode}`"
                :swatches="swatches[mode]"
                :trigger-text="draft[mode][key]"
              />
              <span v-if="faint[mode].has(key)" class="theme-editor__faint">Too faint</span>
            </div>
          </div>
        </section>
      </div>

      <div class="theme-editor__stage" role="group" aria-label="Preview" tabindex="0">
        <p class="theme-editor__forced" data-test="theme-forced-note">
          Your system colours are on, so this preview uses them.
        </p>
        <ThemePreview v-for="mode in MODES" :key="mode" :draft="draft" :mode="mode" />
      </div>
    </div>

    <template #actions>
      <div class="theme-editor__verdict" aria-live="polite">
        <template v-if="failures.length">
          <InlineNote tone="err">
            Too faint: {{ failureNames }}. Change the colour, or let Calvin fix it.
          </InlineNote>
          <Button size="sm" data-test="theme-make-readable" @click="makeReadable">
            Make it readable
          </Button>
        </template>
        <InlineNote v-else-if="clash" tone="warn">
          Status colours may be hard to tell apart in this theme.
        </InlineNote>
        <InlineNote v-else tone="ok">Easy to read</InlineNote>
        <InlineNote v-if="!draft?.name.trim()">Give it a name to save it.</InlineNote>
        <InlineNote v-if="error" tone="err">{{ error }}</InlineNote>
      </div>
      <Button
        v-if="!inUse"
        class="theme-editor__action"
        variant="secondary"
        :disabled="!canSave"
        :loading="saving"
        loading-label="Saving…"
        data-test="theme-save"
        @click="emit('save')"
      >
        Save
      </Button>
      <Button
        v-if="here"
        class="theme-editor__action"
        variant="primary"
        :disabled="!canSave"
        data-test="theme-try"
        @click="emit('try')"
      >
        Save and try here
      </Button>
      <Button
        v-else-if="!inUse"
        class="theme-editor__action"
        variant="primary"
        :disabled="!canSave"
        data-test="theme-use"
        @click="emit('use')"
      >
        Use on {{ screenName }}
      </Button>
      <Button
        v-else
        class="theme-editor__action"
        variant="primary"
        :disabled="!canSave"
        :loading="saving"
        loading-label="Saving…"
        data-test="theme-save"
        @click="emit('save')"
      >
        Save
      </Button>
    </template>
  </Dialog>
</template>

<script setup>
import { computed } from "vue";
import Button from "@/components/ui/Button.vue";
import ColourField from "@/components/ui/ColourField.vue";
import Dialog from "@/components/ui/Dialog.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import NumberStepper from "@/components/ui/NumberStepper.vue";
import SegmentedControl from "@/components/ui/SegmentedControl.vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import TextField from "@/components/ui/TextField.vue";
import ThemePreview from "./ThemePreview.vue";
import { usePhoneViewport } from "@/composables/usePhoneViewport";
import { checkPalette, hueClashes, readableInks, readableShade } from "@/utils/themeContrast";
import {
  MODES,
  ROLE_GROUPS,
  ROLE_NAMES,
  TEXT_PERCENT_MAX,
  TEXT_PERCENT_MIN,
} from "@/utils/themeDraft";

// The draft is the host's object, edited in place: it outlives the dialog, so
// "Go back" after a trial reopens the editor with the work still there.
const props = defineProps({
  modelValue: { type: Boolean, default: false },
  startId: { type: String, default: "calvin" },
  startOptions: { type: Array, default: () => [] },
  // The screen already shows the theme: a plain Save would change it.
  inUse: { type: Boolean, default: false },
  // Whether this device shows the screen being edited, and that screen's name.
  here: { type: Boolean, default: true },
  screenName: { type: String, default: "" },
  saving: { type: Boolean, default: false },
  error: { type: String, default: "" },
});
const emit = defineEmits(["update:modelValue", "start-from", "save", "try", "use"]);
const draft = defineModel("draft", { type: Object, default: null });

const FONT_OPTIONS = [
  { value: "", label: "Screen's own" },
  { value: "instrument", label: "Instrument" },
  { value: "marquee", label: "Marquee" },
  { value: "station", label: "Station" },
];
const CORNER_OPTIONS = [
  { value: "sharp", label: "Sharp" },
  { value: "soft", label: "Soft" },
  { value: "round", label: "Round" },
];

// A phone, and the 800×480 wall: the sheet runs edge to edge.
const phone = usePhoneViewport();
const narrow = computed(() => phone.value || window.innerHeight < 600);

const checks = computed(() => ({
  light: draft.value ? checkPalette(readableInks(draft.value.light)) : [],
  dark: draft.value ? checkPalette(readableInks(draft.value.dark)) : [],
}));
const faint = computed(() => ({
  light: new Set(checks.value.light.map(f => f.key)),
  dark: new Set(checks.value.dark.map(f => f.key)),
}));
const failures = computed(() =>
  MODES.flatMap(mode => [...faint.value[mode]].map(key => ({ mode, key })))
);
const failureNames = computed(() =>
  failures.value.map(f => `${ROLE_NAMES[f.key].toLowerCase()} (${f.mode})`).join(", ")
);
const clash = computed(
  () => Boolean(draft.value) && MODES.some(mode => hueClashes(draft.value[mode]).length > 0)
);
const canSave = computed(
  () => Boolean(draft.value?.name.trim()) && !failures.value.length && !props.saving
);

// Each control offers the colours the draft already uses in that mode.
const swatches = computed(() =>
  Object.fromEntries(
    MODES.map(mode => {
      const seen = new Map();
      for (const [key, name] of Object.entries(ROLE_NAMES)) {
        const hex = draft.value?.[mode][key];
        if (hex && !key.startsWith("event-") && !seen.has(hex)) seen.set(hex, { hex, name });
      }
      return [mode, [...seen.values()]];
    })
  )
);

// Text first: a changed text colour also changes what the accent must clear.
const makeReadable = () => {
  const order = Object.keys(ROLE_NAMES);
  for (const mode of MODES) {
    // A second pass: fixed text can still be faint on Controls.
    for (let pass = 0; pass < 2; pass += 1) {
      const keys = [...faint.value[mode]].sort((a, b) => order.indexOf(a) - order.indexOf(b));
      for (const key of keys) {
        const shade = readableShade(draft.value[mode], key);
        if (shade) draft.value[mode][key] = shade;
      }
    }
  }
};
</script>

<style scoped>
.theme-editor {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 27rem) minmax(0, 1fr);
  font-family: var(--font-ui);
}

.theme-editor__rail,
.theme-editor__stage {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: var(--gap-4);
}

.theme-editor__rail {
  display: flex;
  flex-direction: column;
  gap: var(--gap-3);
  border-inline-end: 1px solid var(--line);
}

.theme-editor__stage {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  align-content: start;
  gap: var(--gap-3);
  background: var(--bg-0);
}

.theme-editor__stage:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

.theme-editor__forced {
  display: none;
  grid-column: 1 / -1;
  margin: 0;
  font-size: var(--text-meta);
}

@media (forced-colors: active) {
  .theme-editor__forced {
    display: block;
  }
}

.theme-editor__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--gap-inline);
  min-height: var(--touch-target);
}

.theme-editor__group {
  display: flex;
  flex-direction: column;
  gap: var(--gap-2);
}

.theme-editor__heading,
.theme-editor__role {
  display: grid;
  grid-template-columns: minmax(0, 1fr) repeat(2, 8.25rem);
  align-items: center;
  gap: var(--gap-2);
  margin: 0;
}

.theme-editor__heading {
  padding-top: var(--gap-2);
  font-size: var(--text-label);
  border-top: 1px solid var(--line);
}

.theme-editor__column {
  font-size: var(--text-meta);
  font-weight: var(--weight-strong);
  color: var(--ink-2);
}

.theme-editor__cell {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.theme-editor__cell :deep(.colour-field__trigger) {
  font-family: var(--font-data);
  font-size: var(--text-meta);
}

.theme-editor__faint {
  font-size: var(--text-caption);
  color: var(--err-text);
}

/* The verdict can run to three lines; the buttons keep their own height. */
.theme-editor__action {
  align-self: center;
}

.theme-editor__verdict {
  display: flex;
  flex: 1 1 14rem;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--gap-inline);
  min-width: 0;
}

@media (--bp-phone) {
  /* One column that scrolls as a whole, with the picture first. */
  .theme-editor {
    display: flex;
    flex-direction: column;
    overflow: auto;
  }

  .theme-editor__rail,
  .theme-editor__stage {
    flex: 0 0 auto;
    overflow: visible;
  }

  .theme-editor__stage {
    order: -1;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: var(--gap-3);
  }

  .theme-editor__rail {
    border: 0;
  }

  /* A role's name on its own line, so each colour code shows whole. */
  .theme-editor__heading,
  .theme-editor__role {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .theme-editor__heading > :first-child,
  .theme-editor__role > :first-child {
    grid-column: 1 / -1;
  }
}
</style>
