<!-- frontend/src/components/settings/categories/screens/ScreenRemoveSection.vue -->
<template>
  <SettingsSection id="screen-remove" title="Remove screen">
    <SettingRow label="Remove this screen">
      <template #description>
        <InlineNote>
          For a screen that has been taken away. Its own settings and calibration are deleted.
        </InlineNote>
        <InlineNote v-if="blockedReason" data-test="remove-screen-reason">
          {{ blockedReason }}
        </InlineNote>
      </template>
      <Button
        variant="danger"
        data-test="remove-screen-btn"
        :disabled="Boolean(blockedReason)"
        @click="emit('remove')"
      >
        Remove screen
      </Button>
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
import Button from "@/components/ui/Button.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";

defineProps({
  // Why the screen cannot be removed right now; empty when it can.
  blockedReason: { type: String, default: "" },
  note: { type: Object, required: true },
});
const emit = defineEmits(["remove"]);
</script>
