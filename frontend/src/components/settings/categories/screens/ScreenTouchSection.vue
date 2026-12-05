<!-- frontend/src/components/settings/categories/screens/ScreenTouchSection.vue -->
<template>
  <SettingsSection id="screen-touch" title="Touch & keyboard">
    <SettingRow label="Touchscreen" :id="rowAnchorId('touchControls')">
      <template #description>
        <ScopeLine
          :overridden="touchOverridden"
          reset-test="reset-touchscreen"
          @reset="resetTouch"
        />
      </template>
      <SegmentedControl
        :model-value="effTouch"
        aria-label="Touchscreen"
        :options="[
          { value: 'auto', label: 'Auto' },
          { value: 'on', label: 'On' },
          { value: 'off', label: 'Off' },
        ]"
        @update:model-value="setTouch"
      />
    </SettingRow>
    <SettingRow label="On-screen keyboard" :id="rowAnchorId('onScreenKeyboard')">
      <template #description>
        <ScopeLine :overridden="oskOverridden" reset-test="osk-use-shared" @reset="resetOsk" />
      </template>
      <SegmentedControl
        :model-value="effOsk"
        aria-label="On-screen keyboard"
        :options="[
          { value: 'auto', label: 'Auto' },
          { value: 'on', label: 'Always' },
          { value: 'off', label: 'Never' },
        ]"
        @update:model-value="setOsk"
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
import { computed } from "vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import ScopeLine from "@/components/ui/ScopeLine.vue";
import SegmentedControl from "@/components/ui/SegmentedControl.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import { rowAnchorId } from "@/utils/screenOverrides";

const props = defineProps({
  config: { type: Object, required: true },
  overrides: { type: Object, required: true },
  // The page owns the message, so leaving a screen clears every section at once.
  note: { type: Object, required: true },
  save: { type: Function, required: true },
});

const touchOverridden = computed(() => "touchControls" in props.overrides);
const effTouch = computed(() =>
  touchOverridden.value ? props.overrides.touchControls : (props.config.touchControls ?? "auto")
);
const oskOverridden = computed(() => "onScreenKeyboard" in props.overrides);
const effOsk = computed(() =>
  oskOverridden.value ? props.overrides.onScreenKeyboard : (props.config.onScreenKeyboard ?? "auto")
);

function setTouch(value) {
  props.save({ ...props.overrides, touchControls: value });
}
function resetTouch() {
  const next = { ...props.overrides };
  delete next.touchControls;
  props.save(next);
}
function setOsk(value) {
  props.save({ ...props.overrides, onScreenKeyboard: value });
}
function resetOsk() {
  const next = { ...props.overrides };
  delete next.onScreenKeyboard;
  props.save(next);
}
</script>
