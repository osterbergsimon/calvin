<!-- frontend/src/components/settings/categories/screens/ScreenBehaviourSection.vue -->
<template>
  <SettingsSection id="screen-behaviour" title="Behaviour">
    <ScreenSettingRow
      v-for="descriptor in visible"
      :key="descriptor.key"
      :descriptor="descriptor"
      :id="rowAnchorId(descriptor.key)"
      :value="values[descriptor.key]"
      :overridden="Boolean(overridden[descriptor.key])"
      @set="value => set(descriptor.key, value)"
      @reset="() => reset(descriptor.key)"
    />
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
// Photo frame, loading light and layout (§4). These rows moved here from
// Dashboard › Focus & remote; the keys stay the same.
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
  descriptorsForSection("behaviour"),
  props,
  descriptor =>
    descriptor.key === "layoutMode"
      ? (props.config.layoutMode ?? "auto")
      : props.config[descriptor.key]
);
</script>
