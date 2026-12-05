<!-- frontend/src/components/settings/categories/screens/ScreenEffectsSection.vue -->
<template>
  <SettingsSection id="screen-effects" title="Effects & focus">
    <template v-for="descriptor in visible" :key="descriptor.key">
      <ScreenSettingRow
        :descriptor="descriptor"
        :id="rowAnchorId(descriptor.key)"
        :value="values[descriptor.key]"
        :overridden="Boolean(overridden[descriptor.key])"
        :auto-note="descriptor.key === 'effectsLevel' ? effectsAutoCopy : ''"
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
// Effects decides how expensive the look is; Focus light and Dim other regions
// decide whether it shows at all (calvin-uudb).
import InlineNote from "@/components/ui/InlineNote.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import ScreenSettingRow from "@/components/settings/shared/ScreenSettingRow.vue";
import { effectsLevelLabel, resolveEffectsLevel } from "@/utils/effectsLevel";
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
  descriptorsForSection("effects"),
  props
);
const effectsAutoCopy = `Auto (${effectsLevelLabel(
  resolveEffectsLevel({ level: "auto", kiosk: true })
)} on this screen)`;
</script>
