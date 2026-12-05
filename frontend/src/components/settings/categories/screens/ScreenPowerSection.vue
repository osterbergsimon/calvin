<!-- frontend/src/components/settings/categories/screens/ScreenPowerSection.vue -->
<template>
  <SettingsSection id="screen-power" title="Power">
    <SettingRow stacked label="Screen power" :id="rowAnchorId('screenPower')">
      <template #description>
        <span data-test="screen-power-hint">{{ screenPowerHint }}</span>
        <template v-if="power.effScreenPower === 'external'">
          <InlineNote data-test="screen-power-keys-note">
            It needs an API key that can turn screens on and off.
            <template #action>
              <Button variant="link" size="sm" data-test="screen-power-keys" @click="openApiKeys">
                Open API keys
              </Button>
            </template>
          </InlineNote>
          <InlineNote v-if="!onKiosk" data-test="screen-power-guide-note">
            The home automation guide shows the steps for Homey and Home Assistant.
            <template #action>
              <Button variant="link" size="sm" data-test="screen-power-guide" @click="openGuide">
                Open the guide
              </Button>
            </template>
          </InlineNote>
        </template>
        <ScopeLine
          :overridden="screenPowerOverridden"
          reset-test="reset-screen-power"
          @reset="resetScreenPower"
        />
      </template>
      <SegmentedControl
        :model-value="power.effScreenPower"
        aria-label="Screen power"
        :options="SCREEN_POWER_OPTIONS"
        @update:model-value="setScreenPowerMode"
      />
    </SettingRow>
    <DisplayScheduleGrid
      v-if="power.effScreenPower === 'schedule'"
      :id="rowAnchorId('displaySchedule')"
      :model-value="power.effSchedule || []"
      :week-start="config.weekStartDay ?? 1"
      :time-format="config.timeFormat || '24h'"
      show-scope
      :overridden="power.scheduleOverridden"
      reset-test="reset-daily-schedule"
      @update:model-value="setSchedule"
      @reset="resetDailySchedule"
    />
    <SettingRow v-if="power.effScreenPower !== 'always_on'" label="Screen now">
      <template #description>
        <InlineNote v-if="power.presenceHidden" data-test="screen-now-hidden">
          Sign in as admin to see whether this screen is on or off, and who set it.
        </InlineNote>
        <template v-else>
          <InlineNote data-test="screen-now-state">
            {{ powerStateCopy }}
          </InlineNote>
          <InlineNote v-if="untilCopy" data-test="screen-now-until">
            {{ untilCopy }}
          </InlineNote>
        </template>
        <InlineNote v-if="unpairedPowerNote" tone="warn" data-test="screen-now-unpaired">
          {{ unpairedPowerNote }}
          <template v-if="power.effScreenPower === 'external'" #action>
            <Button variant="link" size="sm" data-test="screen-now-pair" @click="emit('pair')">
              Pair a screen
            </Button>
          </template>
        </InlineNote>
        <InlineNote v-if="offlineCopy" data-test="screen-now-offline">
          {{ offlineCopy }}
        </InlineNote>
        <InlineNote v-if="dimmingSeconds !== null" data-test="screen-now-dimming">
          Dimming… then off · about {{ dimmingSeconds }} s
        </InlineNote>
      </template>
      <Button
        ref="powerOnButton"
        data-test="screen-now-on"
        :loading="power.busy && power.direction === 'on'"
        loading-label="Turning on…"
        :aria-disabled="
          power.busy || (!power.presenceHidden && power.desiredOnNow) ? 'true' : undefined
        "
        @click="setScreenNow('on')"
      >
        {{ powerOnLabel }}
      </Button>
      <Button
        ref="powerOffButton"
        data-test="screen-now-off"
        :loading="power.busy && power.direction === 'off'"
        loading-label="Turning off…"
        :aria-disabled="
          power.busy || (!power.presenceHidden && !power.desiredOnNow) ? 'true' : undefined
        "
        @click="setScreenNow('off')"
      >
        {{ powerOffLabel }}
      </Button>
      <Button
        v-if="showBackToSchedule"
        variant="link"
        data-test="screen-now-follow"
        @click="followSchedule"
      >
        Back to schedule
      </Button>
    </SettingRow>
    <SettingRow label="Turn off when idle" :id="rowAnchorId('displayTimeout')">
      <template #description>
        <ScopeLine
          :overridden="idleOverridden"
          reset-test="reset-idle-timeout"
          @reset="resetIdle"
        />
      </template>
      <SelectPill
        :model-value="idleValue"
        :options="idleOptions"
        aria-label="Turn off when idle"
        @update:model-value="setIdle"
      />
    </SettingRow>
    <BrightnessGroup
      :kiosk="kiosk"
      :overrides="overrides"
      :screen-name="screenName"
      :asleep="!power.presenceHidden && !power.desiredOnNow"
      :online="isOnline(kiosk)"
      @patch="patchBrightness"
      @open-check="openCheck"
    />
    <DisplayCheckDialog
      :model-value="checkOpen"
      @update:model-value="value => emit('update:checkOpen', value)"
      :kiosk-id="kiosk.id"
      :screen-name="screenName"
      :asleep="!power.presenceHidden && !power.desiredOnNow"
      :on-panel="Boolean(kioskId) && kioskId === kiosk.id"
      :overrides="overrides"
      :save-patch="patchBrightness"
      @patch="patchBrightness"
      @turn-on="setScreenNow('on')"
    />
    <InlineNote
      v-if="note.text"
      class="screens-saved"
      data-test="screen-now-message"
      :tone="note.tone"
      role="status"
      aria-live="polite"
    >
      {{ note.text }}
    </InlineNote>
  </SettingsSection>
</template>

<script setup>
import { computed, nextTick, ref } from "vue";
import { useRouter } from "vue-router";
import Button from "@/components/ui/Button.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import ScopeLine from "@/components/ui/ScopeLine.vue";
import SegmentedControl from "@/components/ui/SegmentedControl.vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import BrightnessGroup from "@/components/settings/shared/BrightnessGroup.vue";
import DisplayCheckDialog from "@/components/settings/shared/DisplayCheckDialog.vue";
import DisplayScheduleGrid from "@/components/settings/shared/DisplayScheduleGrid.vue";
import { clampBrightness, dimSeconds, firstBrightness } from "@/utils/brightness";
import { rowAnchorId } from "@/utils/screenOverrides";
import {
  HOME_AUTOMATION_GUIDE_URL,
  SCREEN_POWER_HINTS,
  SCREEN_POWER_OPTIONS,
  formatUntil,
  formatWhen,
  keyNameLabel,
  nextScheduleBoundary,
} from "@/utils/screenPower";

const props = defineProps({
  config: { type: Object, required: true },
  kiosk: { type: Object, required: true },
  // This browser's own screen id, if it is one (getKioskId()).
  kioskId: { type: String, default: null },
  screenName: { type: String, required: true },
  overrides: { type: Object, required: true },
  // The page owns the message, so leaving a screen clears every section at once.
  note: { type: Object, required: true },
  // Writes the whole override layer; resolves to true once it is saved.
  save: { type: Function, required: true },
  // useScreenPower(): the power state, its re-read and the two commands.
  power: { type: Object, required: true },
  nowTick: { type: Number, required: true },
  // Whether a screen counts as online right now; the page owns the window.
  isOnline: { type: Function, required: true },
  checkOpen: { type: Boolean, default: false },
});
const emit = defineEmits(["pair", "update:checkOpen"]);
const router = useRouter();

const now = () => new Date(props.nowTick);
const screenPowerOverridden = computed(
  () => "screenPower" in props.overrides || "displayScheduleEnabled" in props.overrides
);
const screenPowerHint = computed(() => SCREEN_POWER_HINTS[props.power.effScreenPower] || "");
// A new tab on a wall panel is a dead end, so the guide note is not shown there.
const onKiosk = computed(
  () =>
    Boolean(props.kioskId) ||
    (typeof document !== "undefined" && document.documentElement.classList.contains("calvin-kiosk"))
);

const powerStateCopy = computed(() => {
  const power = props.power;
  if (power.presenceHidden) return "";
  const state = power.desiredOnNow ? "On" : "Off";
  // Home automation's command is not reaching an unpaired screen, so its name
  // and time would mislead: keep the state and drop them.
  if (power.unpairedPower) return state;
  const view = power.commandNow;
  if (!view) {
    if (power.effScreenPower === "external") return "On · no command yet";
    return `${state} · by the schedule`;
  }
  const when = formatWhen(view.setAt, {
    timeFormat: power.powerTimeFormat,
    timezone: power.powerTimeZone,
    now: now(),
  });
  const who = view.by === "settings" ? "set here" : `set by ${keyNameLabel(view.keyName)}`;
  return `${state} · ${who}${when ? ` ${when}` : ""}`;
});
const untilCopy = computed(() => {
  const power = props.power;
  if (power.effScreenPower !== "schedule") return "";
  // An unpaired screen receives no command, so the stored until says nothing
  // about when this screen will change.
  if (power.unpairedPower) return "";
  const view = power.commandNow;
  if (view) {
    if (!view.until) return "";
    return `Until the next scheduled change at ${formatUntil(
      view.until,
      power.powerTimeZone,
      power.powerTimeFormat
    )}`;
  }
  const boundary = nextScheduleBoundary({
    enabled: true,
    schedule: power.effSchedule,
    now: now(),
    timeZone: power.powerTimeZone,
  });
  if (!boundary) return "";
  const at = formatUntil(boundary, power.powerTimeZone, power.powerTimeFormat);
  return power.desiredOnNow ? `Turns off at ${at}` : `Turns on at ${at}`;
});
const unpairedPowerNote = computed(() => {
  if (!props.power.unpairedPower) return "";
  return props.power.effScreenPower === "external"
    ? "Not paired, so home automation can't switch it. Pair it to use External."
    : "Not paired, so home automation can't switch it. Its schedule still works.";
});
const offlineCopy = computed(() => {
  if (props.isOnline(props.kiosk)) return "";
  // A hidden row has no answer to say which way it will go; never guess.
  if (props.power.presenceHidden) return "Offline.";
  return props.power.desiredOnNow
    ? "Offline. It turns on when it's back."
    : "Offline. It turns off when it's back.";
});
const powerOnLabel = computed(() =>
  props.power.effScreenPower === "external" ? "Turn on" : "Turn on now"
);
const powerOffLabel = computed(() =>
  props.power.effScreenPower === "external" ? "Turn off" : "Turn off now"
);
const showBackToSchedule = computed(
  () =>
    props.power.effScreenPower === "schedule" &&
    (props.power.presenceHidden || Boolean(props.power.commandNow))
);

const powerOnButton = ref(null);
const powerOffButton = ref(null);

async function setScreenNow(value) {
  if (!(await props.power.setScreenNow(value))) return;
  // Button's loading state disables it, which blurs it; put focus back on the
  // choice that was pressed so the person keeps their place (UI spec §3.4).
  await nextTick();
  const target = value === "on" ? powerOnButton.value : powerOffButton.value;
  target?.$el?.focus?.();
}

async function followSchedule() {
  if (!(await props.power.followSchedule())) return;
  // Back to schedule leaves the DOM with the command; put focus on the
  // Screen now choice that is still available (UI spec §3.4).
  await nextTick();
  const target = props.power.desiredOnNow ? powerOffButton.value : powerOnButton.value;
  target?.$el?.focus?.();
}

// "Dimming… then off" (calvin-29ws): with the ramp on, "Turn off" first steps
// the brightness down. The agent picks the change up within its 60 s poll.
const AGENT_POLL_S = 60;
const dimmingSeconds = computed(() => {
  const command = props.power.commandNow;
  const values = props.overrides;
  if (!command || command.power !== "off" || !command.setAt) return null;
  if (values.brightnessRampEnabled !== true && values.sleepMode !== "dim") return null;
  const level = values.brightness ?? firstBrightness(values.brightnessLimit ?? null);
  const seconds = dimSeconds(
    level,
    values.brightnessStep ?? 2,
    values.brightnessStepSeconds ?? 1.5
  );
  const elapsed = (props.nowTick - Date.parse(command.setAt)) / 1000;
  return elapsed < seconds + AGENT_POLL_S ? seconds : null;
});

// The Brightness group and the display check write typed per-screen overrides.
// A key set to null is cleared.
function patchBrightness(change) {
  const next = { ...props.overrides };
  for (const [key, value] of Object.entries(change)) {
    if (value === null || value === undefined) delete next[key];
    else next[key] = value;
  }
  // A brightness above the limit is never stored.
  return props.save(clampBrightness(next));
}

// The first check turns the ramp on with Save itself: Save writes the levels and the
// ramp in one patch (the dialog's wake option), so the page makes no second write.
function openCheck() {
  emit("update:checkOpen", true);
}

const idleOverridden = computed(
  () => "displayTimeoutEnabled" in props.overrides || "displayTimeout" in props.overrides
);
const idleValue = computed(() => {
  const enabled =
    "displayTimeoutEnabled" in props.overrides
      ? props.overrides.displayTimeoutEnabled
      : props.config.displayTimeoutEnabled;
  if (!enabled) return 0;
  const seconds =
    "displayTimeout" in props.overrides
      ? props.overrides.displayTimeout
      : props.config.displayTimeout;
  return Number(seconds) || 0;
});
const IDLE_OPTIONS = [
  { value: 0, label: "Never" },
  { value: 300, label: "5 min" },
  { value: 900, label: "15 min" },
  { value: 1800, label: "30 min" },
  { value: 3600, label: "1 hour" },
  { value: 7200, label: "2 hours" },
];
function idleLabelFor(seconds) {
  if (!seconds) return "Never";
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600;
    return `${hours} hour${hours === 1 ? "" : "s"}`;
  }
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}
const idleOptions = computed(() => {
  const current = idleValue.value;
  if (IDLE_OPTIONS.some(option => option.value === current)) return IDLE_OPTIONS;
  return [...IDLE_OPTIONS, { value: current, label: idleLabelFor(current) }].sort(
    (a, b) => a.value - b.value
  );
});

async function setScreenPowerMode(mode) {
  if (mode === props.power.effScreenPower) return;
  // The schedule itself is never touched. The legacy switch travels with the
  // mode so an older backend, or a restore onto one, still reads it right.
  const next = {
    ...props.overrides,
    screenPower: mode,
    displayScheduleEnabled: mode === "schedule",
  };
  const saved = await props.save(next);
  // Changing the mode ends the command on the server (design decision 5).
  if (saved) await props.power.refresh(props.kiosk.id, { force: true });
}
async function resetScreenPower() {
  const next = { ...props.overrides };
  delete next.screenPower;
  delete next.displayScheduleEnabled;
  const saved = await props.save(next);
  if (saved) await props.power.refresh(props.kiosk.id, { force: true });
}
// External's key notes (UI spec §5). The keys page is a Settings destination;
// the guide opens in a new tab, except on the kiosk itself.
function openApiKeys() {
  router.push({ path: "/settings", query: { setting: "security-api-keys" } });
}
function openGuide() {
  window.open(HOME_AUTOMATION_GUIDE_URL, "_blank", "noopener");
}
function setSchedule(value) {
  props.save({ ...props.overrides, displaySchedule: value });
}
function resetDailySchedule() {
  const next = { ...props.overrides };
  delete next.displaySchedule;
  props.save(next);
}
function setIdle(seconds) {
  const next = { ...props.overrides };
  if (!seconds) {
    next.displayTimeoutEnabled = false;
    delete next.displayTimeout;
  } else {
    next.displayTimeoutEnabled = true;
    next.displayTimeout = seconds;
  }
  props.save(next);
}
function resetIdle() {
  const next = { ...props.overrides };
  delete next.displayTimeoutEnabled;
  delete next.displayTimeout;
  props.save(next);
}
</script>
