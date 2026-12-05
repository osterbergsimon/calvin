<!-- frontend/src/components/settings/categories/screens/ScreenPairingSection.vue -->
<template>
  <SettingsSection id="screen-pairing" title="Pairing">
    <SettingRow :label="screenPairing.label">
      <template #description>
        <InlineNote data-test="screen-pairing-state">
          {{ screenPairing.description }}
        </InlineNote>
        <InlineNote
          v-if="!pairingState.paired && pairingRequired"
          tone="warn"
          data-test="screen-pairing-required"
        >
          Only paired screens is on, so until it is paired this screen can't report in or follow
          home automation.
        </InlineNote>
      </template>
      <Button
        v-if="pairingState.paired"
        data-test="unpair-screen-btn"
        :loading="busy"
        loading-label="Unpairing…"
        @click="emit('unpair')"
      >
        Unpair
      </Button>
      <Button
        v-else-if="pairingState.kind === 'can-pair'"
        ref="pairScreenButton"
        data-test="pair-screen-link"
        @click="emit('pair')"
      >
        Pair a screen
      </Button>
      <Button
        v-else
        data-test="pairing-update-btn"
        :loading="kiosk.agentUpdateRequested"
        loading-label="Updating…"
        @click="onUpdate"
      >
        <template v-if="kiosk.agentUpdateRequested">Updating…</template>
        <template v-else-if="hasUpdateError(kiosk)">Try again</template>
        <template v-else>Update</template>
      </Button>
    </SettingRow>
    <InlineNote
      v-if="note.text"
      class="screens-saved"
      :tone="note.tone"
      data-test="unpair-result"
      role="status"
      aria-live="polite"
    >
      {{ note.text }}
    </InlineNote>
  </SettingsSection>
</template>

<script setup>
import { computed, ref } from "vue";
import Button from "@/components/ui/Button.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import { useKiosksStore } from "@/stores/kiosks";
import { formatKeyDate } from "@/utils/apiKeyFormat";
import { hasUpdateError } from "@/utils/kioskSoftware";
import { isToday } from "./screenStatus";

const props = defineProps({
  config: { type: Object, required: true },
  kiosk: { type: Object, required: true },
  nowTick: { type: Number, required: true },
  // An unpair is running; the page runs it once its confirm is answered.
  busy: { type: Boolean, default: false },
  // The unpair's answer.
  note: { type: Object, required: true },
});
const emit = defineEmits(["unpair", "pair"]);
const store = useKiosksStore();

const pairingRequired = computed(() => props.config.kioskPairing === "required");

const pairingState = computed(() => {
  const k = props.kiosk;
  if (k.paired) return { kind: "paired", paired: true };
  if (k.agentVersion != null && k.agentPairs !== true) {
    return { kind: "needs-update", paired: false };
  }
  return { kind: "can-pair", paired: false };
});

const screenPairing = computed(() => {
  const k = props.kiosk;
  if (pairingState.value.paired) {
    const since = k.pairedAt
      ? isToday(k.pairedAt, props.nowTick)
        ? "Today."
        : `Since ${formatKeyDate(k.pairedAt)}.`
      : "";
    return {
      label: "Paired",
      description: `${since ? `${since} ` : ""}Only this screen can report in for itself.`,
    };
  }
  if (pairingState.value.kind === "needs-update") {
    return {
      label: "Not paired",
      description: "Needs a software update before it can be paired.",
    };
  }
  return {
    label: "Not paired",
    description: "This screen shows a code at the bottom. Type it in Pair a screen.",
  };
});

async function onUpdate() {
  await store.triggerUpdate(props.kiosk.id);
}

const pairScreenButton = ref(null);
// After an unpair, focus moves to the next step.
defineExpose({ focusPairButton: () => pairScreenButton.value?.$el?.focus?.() });
</script>
