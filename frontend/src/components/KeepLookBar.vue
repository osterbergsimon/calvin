<template>
  <div
    v-if="trial.theme"
    ref="barEl"
    class="keep-look"
    role="alertdialog"
    aria-labelledby="keep-look-title"
    aria-describedby="keep-look-left"
    data-dialog-live
    data-test="keep-look-bar"
  >
    <div class="keep-look__words">
      <strong id="keep-look-title">Keep this look?</strong>
      <span id="keep-look-left" class="keep-look__left">
        <template v-if="trial.note">{{ trial.note }} </template>
        Going back in <span class="keep-look__seconds">{{ trial.secondsLeft }}</span> s.
      </span>
    </div>
    <div class="keep-look__actions">
      <Button :disabled="trial.saving" data-test="keep-look-revert" @click="trial.revert()">
        Go back
      </Button>
      <Button
        variant="primary"
        :loading="trial.saving"
        loading-label="Saving…"
        data-test="keep-look-keep"
        @click="trial.keep()"
      >
        Keep this look
      </Button>
    </div>
  </div>
</template>

<script setup>
import { nextTick, onBeforeUnmount, ref, watch } from "vue";
import Button from "@/components/ui/Button.vue";
import { useLookTrialStore } from "@/stores/lookTrial";

const trial = useLookTrialStore();
const barEl = ref(null);

// OK (Enter or Space) presses the focused button and Tab moves between the two;
// any other key goes back, so a remote can never be stuck in a look it cannot
// read. Captured first so the dashboard's key actions do not also run.
const PASS = new Set(["Enter", " ", "Tab", "Shift"]);
const onKeydown = event => {
  event.stopImmediatePropagation();
  if (PASS.has(event.key)) return;
  event.preventDefault();
  trial.revert();
};

watch(
  () => Boolean(trial.theme),
  async open => {
    if (!open) {
      window.removeEventListener("keydown", onKeydown, true);
      return;
    }
    window.addEventListener("keydown", onKeydown, true);
    await nextTick();
    // After the closing editor has given focus back to its opener.
    setTimeout(() => barEl.value?.querySelector('[data-test="keep-look-keep"]')?.focus());
  },
  { immediate: true }
);

onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown, true));
</script>

<style scoped>
.keep-look {
  position: fixed;
  z-index: var(--z-toast);
  inset-inline: var(--gap-3);
  bottom: var(--gap-3);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--gap-3);
  max-width: 40rem;
  margin-inline: auto;
  padding: var(--gap-3) var(--gap-4);
  font-family: var(--font-ui);
  color: var(--ink);
  background: var(--bg-1);
  border: 2px solid var(--focus-ring);
  border-radius: var(--radius-panel);
  box-shadow: var(--elev-2);
}

.keep-look__words {
  display: flex;
  flex-direction: column;
  gap: var(--gap-1);
  font-size: var(--text-body);
}

.keep-look__left {
  font-size: var(--text-meta);
  color: var(--ink-2);
}

.keep-look__seconds {
  font-family: var(--font-data);
  font-variant-numeric: tabular-nums;
}

.keep-look__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--gap-inline);
}
</style>
