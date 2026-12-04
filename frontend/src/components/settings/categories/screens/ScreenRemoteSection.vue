<!-- frontend/src/components/settings/categories/screens/ScreenRemoteSection.vue -->
<template>
  <SettingsSection id="screen-remote" title="Remote & keys">
    <template v-for="descriptor in visible" :key="descriptor.key">
      <ScreenSettingRow
        :id="rowAnchorId(descriptor.key)"
        :descriptor="descriptor"
        :value="values[descriptor.key]"
        :overridden="Boolean(overridden[descriptor.key])"
        @set="value => set(descriptor.key, value)"
        @reset="() => reset(descriptor.key)"
      />
    </template>
    <SettingRow
      label="Shared by every screen"
      description="Hide label after, button bindings and the reboot keys."
      data-test="screen-remote-shared"
    >
      <Button data-test="open-default-remote" @click="emit('open-default')">Open Default</Button>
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
// The button-press label is this screen's; the shared rows (Hide label after,
// bindings, reboot keys) are on Default only and this section points there.
import InlineNote from "@/components/ui/InlineNote.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import ScreenSettingRow from "@/components/settings/shared/ScreenSettingRow.vue";
import Button from "@/components/ui/Button.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import { descriptorsForSection, rowAnchorId } from "@/utils/screenOverrides";
import { useDescriptorRows } from "./useDescriptorRows";

const props = defineProps({
  config: { type: Object, required: true },
  overrides: { type: Object, required: true },
  // The page owns the message, so leaving a screen clears every section at once.
  note: { type: Object, required: true },
  save: { type: Function, required: true },
});
const emit = defineEmits(["open-default"]);

const { overridden, values, visible, set, reset } = useDescriptorRows(
  descriptorsForSection("remote"),
  props
);
</script>
