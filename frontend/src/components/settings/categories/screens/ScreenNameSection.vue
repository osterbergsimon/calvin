<!-- frontend/src/components/settings/categories/screens/ScreenNameSection.vue -->
<template>
  <SettingsSection id="screen-name" title="Name">
    <SettingRow label="Name" description="Shown in this screen's clock bar.">
      <TextField
        input-test="screen-name-input"
        hide-label
        label="Name"
        :model-value="nameDraft"
        :placeholder="namePlaceholder"
        @update:model-value="v => (nameDraft = v)"
        @blur="setName(nameDraft)"
      />
    </SettingRow>
    <InlineNote
      v-if="note.text"
      class="screens-saved"
      :tone="note.tone"
      role="status"
      aria-live="polite"
    >
      {{ note.text }}
    </InlineNote>
  </SettingsSection>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import TextField from "@/components/ui/TextField.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import { screenLabelFallback } from "@/utils/screenLabel";

const props = defineProps({
  kiosk: { type: Object, required: true },
  // This screen's override layer, pending taps included.
  overrides: { type: Object, required: true },
  // The page owns the message, so leaving a screen clears every section at once.
  note: { type: Object, required: true },
  // Writes the whole override layer; the page owns the queue and the message.
  save: { type: Function, required: true },
});

const nameValue = computed(() => props.overrides.displayName || "");
const nameDraft = ref("");
watch(nameValue, value => (nameDraft.value = value), { immediate: true });
const namePlaceholder = computed(() => screenLabelFallback(props.kiosk));

function setName(value) {
  const trimmed = value.trim();
  const next = { ...props.overrides };
  if (trimmed) next.displayName = trimmed;
  else delete next.displayName;
  props.save(next);
}
</script>
