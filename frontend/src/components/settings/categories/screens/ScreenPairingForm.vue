<!-- frontend/src/components/settings/categories/screens/ScreenPairingForm.vue -->
<template>
  <!-- §4. One place to type a code, and the household choice. Shown
       whenever the list is, even before the first screen exists. -->
  <SettingsSection id="screens-pairing" title="Pairing">
    <SettingRow
      stacked
      label="Pair a screen"
      description="Type the code shown at the bottom of the screen."
    >
      <form class="screens-pair-form" data-test="pair-form" @submit.prevent="submitPair">
        <TextField
          ref="pairField"
          v-model="pairCode"
          label="Code"
          input-test="pair-code-input"
          autocapitalize="characters"
          autocomplete="off"
          enterkeyhint="go"
          maxlength="12"
          :readonly="pairingBusy"
          :invalid="pairCodeInvalid"
          @update:model-value="onPairCodeInput"
        />
        <Button
          variant="primary"
          type="submit"
          data-test="pair-screen-btn"
          :loading="pairingBusy"
          loading-label="Pairing…"
          :aria-disabled="pairCooldown ? 'true' : undefined"
        >
          Pair
        </Button>
      </form>
      <InlineNote
        v-if="pairResult.text"
        :tone="pairResult.tone"
        class="screens-pair-result"
        data-test="pair-result"
        role="status"
        aria-live="polite"
      >
        {{ pairResult.text }}
        <template v-if="pairResult.target" #action>
          <Button variant="link" size="sm" data-test="open-paired-screen" @click="openPaired">
            Open {{ pairResult.target.displayName }}
          </Button>
        </template>
      </InlineNote>
    </SettingRow>
    <SettingRow
      label="Only paired screens"
      description="Unpaired screens still show the dashboard, but can't report in or follow home automation."
    >
      <ToggleSwitch
        :model-value="pairingRequired"
        :disabled="pairingModeSaving"
        aria-label="Only paired screens"
        data-test="only-paired-toggle"
        @update:model-value="onPairingModeToggle"
      />
    </SettingRow>
    <InlineNote
      v-if="pairingModeError"
      class="screens-saved"
      tone="err"
      data-test="pairing-mode-error"
      role="status"
    >
      {{ pairingModeError }}
    </InlineNote>
  </SettingsSection>
</template>

<script setup>
import { computed, inject, nextTick, onUnmounted, reactive, ref } from "vue";
import Button from "@/components/ui/Button.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import TextField from "@/components/ui/TextField.vue";
import ToggleSwitch from "@/components/ui/ToggleSwitch.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import { useKiosksStore } from "@/stores/kiosks";
import { friendlyError } from "@/utils/friendlyError";
import { screenLabel } from "@/utils/screenLabel";
import { formatWait, retryAfterSeconds } from "./rateLimit";
import { recentKiosks } from "./screenStatus";

const props = defineProps({
  config: { type: Object, required: true },
  kiosks: { type: Array, required: true },
  nowTick: { type: Number, required: true },
});
// `confirm` asks the page's one confirm dialog; the page calls savePairingMode
// when it is answered yes.
const emit = defineEmits(["update:config", "open-screen", "confirm"]);
const store = useKiosksStore();

// The household choice saves through Settings' own config form, so the toggle
// shows the same saving state and rollback as every other config row.
const saveConfig = inject("saveConfig", null);
const pairingRequired = computed(() => props.config.kioskPairing === "required");

// --- Pair a screen ---------------------------------------------------------
const pairCode = ref("");
const pairField = ref(null);
const pairCodeInvalid = ref(false);
const pairingBusy = ref(false);
const pairCooldown = ref(false);
let pairCooldownTimer = null;
const pairResult = reactive({ text: "", tone: "ok", target: null });

function clearPairResult() {
  pairResult.text = "";
  pairResult.tone = "ok";
  pairResult.target = null;
}

function normalizePairCode(value) {
  return String(value ?? "")
    .replace(/[\s-]/g, "")
    .toUpperCase();
}

function onPairCodeInput(value) {
  pairCode.value = String(value ?? "").toUpperCase();
  // A keystroke clears the last answer, except the wait the server named.
  if (pairCooldown.value) return;
  pairCodeInvalid.value = false;
  if (pairResult.text) clearPairResult();
}

function focusPairField() {
  nextTick(() => pairField.value?.focus?.());
}

function startPairCooldown(seconds) {
  pairCooldown.value = true;
  pairResult.tone = "err";
  pairResult.text = `Too many wrong codes. Try again in ${formatWait(seconds)}.`;
  if (pairCooldownTimer !== null) clearTimeout(pairCooldownTimer);
  pairCooldownTimer = setTimeout(
    () => {
      pairCooldownTimer = null;
      pairCooldown.value = false;
      clearPairResult();
    },
    (seconds ?? 60) * 1000
  );
}

async function submitPair() {
  if (pairingBusy.value || pairCooldown.value) return;
  pairCodeInvalid.value = false;
  clearPairResult();
  const code = normalizePairCode(pairCode.value);
  if (!code) {
    pairCodeInvalid.value = true;
    pairResult.tone = "err";
    pairResult.text = "Type the code shown on the screen.";
    focusPairField();
    return;
  }
  if (code.length !== 6) {
    pairCodeInvalid.value = true;
    pairResult.tone = "err";
    pairResult.text = "A code has 6 letters and numbers, like K7Q-4MD.";
    focusPairField();
    return;
  }
  pairingBusy.value = true;
  try {
    const answer = await store.pairScreen(code);
    const name = answer?.displayName || answer?.id || "";
    pairResult.tone = "ok";
    pairResult.text = answer?.replaced
      ? `${name} is paired again. Its old pairing no longer works.`
      : `${name} is paired.`;
    pairResult.target = answer;
    pairCode.value = "";
    await Promise.all([store.loadKiosks(), store.loadPairings()]);
  } catch (err) {
    const status = err?.response?.status;
    if (status === 404) {
      pairCodeInvalid.value = true;
      pairResult.tone = "err";
      pairResult.text =
        "No screen is showing that code. Check the screen and type the code it shows now.";
    } else if (status === 429) {
      startPairCooldown(retryAfterSeconds(err));
    } else {
      pairResult.tone = "err";
      pairResult.text = friendlyError(err, "pair a screen");
    }
  } finally {
    pairingBusy.value = false;
    focusPairField();
  }
}

function openPaired() {
  const id = pairResult.target?.id;
  if (id) emit("open-screen", id);
}

// --- Only paired screens --------------------------------------------------
const pairingModeSaving = ref(false);
const pairingModeError = ref("");

function listNames(names) {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}

async function savePairingMode(mode) {
  pairingModeSaving.value = true;
  pairingModeError.value = "";
  try {
    if (typeof saveConfig === "function") await saveConfig({ kioskPairing: mode });
    else emit("update:config", { kioskPairing: mode });
  } catch (err) {
    pairingModeError.value = friendlyError(err, "change Only paired screens");
  } finally {
    pairingModeSaving.value = false;
  }
}

function onPairingModeToggle(next) {
  if (pairingModeSaving.value) return;
  if (!next) return savePairingMode("optional");
  const unpaired = recentKiosks(props.kiosks, props.nowTick).filter(k => !k.paired);
  if (unpaired.length === 0) return savePairingMode("required");
  const names = listNames(unpaired.map(screenLabel));
  emit("confirm", {
    mode: "pairing-mode",
    danger: false,
    title: "Turn on Only paired screens?",
    message:
      unpaired.length === 1
        ? `${names} isn't paired. It'll keep showing the dashboard, but stop reporting in and following home automation.`
        : `${names} aren't paired. They'll keep showing the dashboard, but stop reporting in and following home automation.`,
    confirmText: "Turn on",
  });
}

onUnmounted(() => {
  if (pairCooldownTimer !== null) {
    clearTimeout(pairCooldownTimer);
    pairCooldownTimer = null;
  }
});

defineExpose({ clearPairResult, focus: focusPairField, savePairingMode });
</script>
