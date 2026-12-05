<!-- frontend/src/components/settings/categories/screens/ScreenControlsSection.vue -->
<template>
  <SettingsSection id="screen-controls" title="Controls">
    <template v-for="descriptor in visible" :key="descriptor.key">
      <ScreenSettingRow
        :descriptor="descriptor"
        :id="rowAnchorId(descriptor.key)"
        :value="values[descriptor.key]"
        :overridden="Boolean(overridden[descriptor.key])"
        @set="value => set(descriptor.key, value)"
        @reset="() => reset(descriptor.key)"
      />
    </template>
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
// On a kiosk these used to edit only the device you were on (the bug behind
// H1/G1); a screen page writes that screen's overrides from any browser.
import InlineNote from "@/components/ui/InlineNote.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import ScreenSettingRow from "@/components/settings/shared/ScreenSettingRow.vue";
import { descriptorsForSection, rowAnchorId } from "@/utils/screenOverrides";
import { useDescriptorRows } from "./useDescriptorRows";

const props = defineProps({
  config: { type: Object, required: true },
  overrides: { type: Object, required: true },
  // The page owns the message, so leaving a screen clears every section at once.
  note: { type: Object, required: true },
  save: { type: Function, required: true },
});

const { overridden, values, visible, set, reset } = useDescriptorRows(
  descriptorsForSection("controls"),
  props
);
</script>
