<!-- frontend/src/components/settings/categories/screens/ScreenSoftwareSection.vue -->
<template>
  <SettingsSection id="screen-software" title="Software">
    <SettingRow
      v-if="kiosk.agentVersion != null"
      label="Kiosk software"
      data-test="screen-software-row"
    >
      <template #description>
        <InlineNote data-test="screen-software-state">
          {{ softwareLine(kiosk, availableVersion, { stack: showStack }) }}
        </InlineNote>
        <InlineNote v-if="isUpdateBlocked(kiosk)">
          Reinstall this kiosk with a current Raspberry Pi OS, then update.
        </InlineNote>
        <InlineNote
          v-if="problem"
          class="software-problem"
          :tone="problem.tone"
          data-test="screen-software-problem"
        >
          {{ problem.text }}
          <template v-if="problem.command">
            <code class="software-command" data-test="screen-software-command">{{
              problem.command
            }}</code>
            {{ problem.after }}
          </template>
        </InlineNote>
      </template>
      <Button
        v-if="showUpdateButton(kiosk, availableVersion) || kiosk.agentUpdateRequested"
        data-test="kiosk-update-btn"
        :loading="kiosk.agentUpdateRequested"
        loading-label="Updating…"
        @click="onUpdate"
      >
        <template v-if="kiosk.agentUpdateRequested">Updating…</template>
        <template v-else-if="canTryAgain"> Try again </template>
        <template v-else>Update</template>
      </Button>
    </SettingRow>
    <SettingRow v-else label="Kiosk software" data-test="screen-software-empty">
      <template #description>
        <InlineNote>
          This screen runs in a browser, so there is no kiosk software to update.
        </InlineNote>
      </template>
    </SettingRow>
  </SettingsSection>
</template>

<script setup>
import { computed } from "vue";
import Button from "@/components/ui/Button.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import { useKiosksStore } from "@/stores/kiosks";
import {
  failedForOneVersion,
  hasUpdateError,
  isUpdateBlocked,
  updateProblem,
} from "@/utils/kioskSoftware";
import { showUpdateButton, softwareLine } from "./screenSoftware";

const props = defineProps({
  kiosk: { type: Object, required: true },
  // The agent version on offer; null while unknown.
  availableVersion: { type: String, default: null },
  // Name the display stack in the row: only where the page header is hidden.
  showStack: { type: Boolean, default: false },
});
const store = useKiosksStore();
const problem = computed(() => updateProblem(props.kiosk, props.availableVersion));
// The same version can be tried again; after a version that failed it is the next one.
const canTryAgain = computed(
  () => hasUpdateError(props.kiosk) && !failedForOneVersion(props.kiosk)
);

async function onUpdate() {
  await store.triggerUpdate(props.kiosk.id);
}
</script>

<style scoped>
.inline-note.software-problem {
  margin-top: var(--gap-tight);
}

.software-command {
  /* On its own line, so it is easy to tell from the words around it. */
  display: block;
  margin: var(--gap-tight) 0;
  font-family: var(--font-data);
  color: var(--ink);
  overflow-wrap: anywhere;
  user-select: all;
}
</style>
