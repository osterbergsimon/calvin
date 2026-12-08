<!-- frontend/src/components/settings/categories/screens/ScreenLookSection.vue -->
<template>
  <SettingsSection id="screen-look" title="Look">
    <template v-for="descriptor in visible" :key="descriptor.key">
      <ScreenSettingRow
        :descriptor="descriptor"
        :id="rowAnchorId(descriptor.key)"
        :value="values[descriptor.key]"
        :overridden="Boolean(overridden[descriptor.key])"
        :note="noteFor(descriptor.key)"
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
// Theme, light or dark and font (§7 item 6). These rows write this screen's
// overrides from any browser, so editing the kitchen's theme from a desktop
// never changes the desktop's own look.
import InlineNote from "@/components/ui/InlineNote.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import ScreenSettingRow from "@/components/settings/shared/ScreenSettingRow.vue";
import { descriptorsForSection, rowAnchorId } from "@/utils/screenOverrides";
import { useDescriptorRows } from "./useDescriptorRows";
import { computed, provide } from "vue";
import { getKioskId } from "@/utils/kioskId";
import { useThemeFontNote } from "@/composables/useThemeFontNote";

const props = defineProps({
  config: { type: Object, required: true },
  // The screen these rows are for.
  kiosk: { type: Object, default: null },
  overrides: { type: Object, required: true },
  // The page owns the message, so leaving a screen clears every section at once.
  note: { type: Object, required: true },
  // The short note under the row just changed: { key, text }.
  rowNote: { type: Object, required: true },
  // Called as save(next, changedKey).
  save: { type: Function, required: true },
});

const { overridden, values, visible, set, reset } = useDescriptorRows(
  descriptorsForSection("look"),
  props
);

// A theme with a font wins over the household Font but not over this screen's
// own, so the Font row says so when it is not what the screen shows.
const fontNote = useThemeFontNote(
  computed(() => values.value.selectedTheme),
  { scope: "screen", overridden: computed(() => Boolean(overridden.value.typeTheme)) }
);

// A theme chosen here is tried first when this device is that screen.
provide(
  "themeScreen",
  computed(() => ({
    here: Boolean(props.kiosk) && getKioskId() === props.kiosk.id,
    name: props.kiosk?.name || props.kiosk?.hostname || "this screen",
  }))
);

const noteFor = key => {
  if (props.rowNote.key === key) return props.rowNote.text;
  return key === "typeTheme" ? fontNote.value : "";
};
</script>
