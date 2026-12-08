// "Keep this look?" (calvin-dugi.2): a theme shown on this screen only, for 15
// seconds. Nothing is written until Keep, so a reload, a power cut or no answer
// all leave the screen as it was.
import { defineStore } from "pinia";
import { ref, shallowRef } from "vue";

export const TRIAL_SECONDS = 15;

export const useLookTrialStore = defineStore("lookTrial", () => {
  const theme = shallowRef(null);
  const secondsLeft = ref(0);
  // What Keep will do, in words.
  const note = ref("");
  const saving = ref(false);
  let timer = null;
  let handlers = {};

  const stopClock = () => {
    clearInterval(timer);
    timer = null;
  };

  const end = () => {
    stopClock();
    theme.value = null;
    saving.value = false;
    handlers = {};
  };

  const revert = () => {
    if (!theme.value || saving.value) return;
    const { onRevert } = handlers;
    end();
    onRevert?.();
  };

  const start = (next, { onKeep, onRevert, note: words = "" } = {}) => {
    end();
    theme.value = next;
    note.value = words;
    handlers = { onKeep, onRevert };
    secondsLeft.value = TRIAL_SECONDS;
    timer = setInterval(() => {
      secondsLeft.value -= 1;
      if (secondsLeft.value <= 0) revert();
    }, 1000);
  };

  // The look stays on screen while it is saved, so it does not flash back.
  const keep = async () => {
    if (!theme.value || saving.value) return;
    stopClock();
    saving.value = true;
    const { onKeep } = handlers;
    try {
      await onKeep?.();
    } finally {
      end();
    }
  };

  return { theme, secondsLeft, note, saving, start, keep, revert };
});
