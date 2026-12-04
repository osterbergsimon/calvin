import { computed, reactive, ref, watch } from "vue";
import { effectiveScreenMode, effectiveTimeZone, scheduleDesiredOn } from "@/utils/screenPower";
import { friendlyError } from "@/utils/friendlyError";
import { APPLIED_BY_AGENT, OFFLINE_COPY } from "./saveCopy";
import { formatWait, retryAfterSeconds } from "./rateLimit";
import { isOnline } from "./screenStatus";

// The open screen's power state, its reads and the "Screen now" commands. The
// page owns it, not the Power section: the answer is re-read on the page's
// interval, and a command in flight outlives a closed page.
export function useScreenPower({
  props,
  store,
  auth,
  selectedId,
  selectedKiosk,
  selectedName,
  overrides,
  nowTick,
  powerMsg,
  say,
  clear,
}) {
  const scheduleOverridden = computed(() => "displaySchedule" in overrides.value);
  const effSchedule = computed(() =>
    scheduleOverridden.value ? overrides.value.displaySchedule : props.config.displaySchedule
  );
  const effScreenPower = computed(() => effectiveScreenMode(overrides.value, props.config));
  // The server's power answer holds the command in force, who and when it was
  // set, and (admin sessions only) the API key's name.
  const screenPowerView = computed(() => selectedKiosk.value?.screenPowerView ?? null);
  const powerTimeZone = computed(() => effectiveTimeZone(props.config));
  const powerTimeFormat = computed(() => props.config.timeFormat || "24h");
  const now = () => new Date(nowTick.value);
  // A hidden presence row carries no command fields at all, so the page must not
  // read their absence as "no command" (pairing spec §3.4).
  const presenceHidden = computed(() => Boolean(selectedKiosk.value?.presenceHidden));
  const unpairedPower = computed(
    () => selectedKiosk.value?.paired === false && props.config.kioskPairing === "required"
  );
  // A Schedule command ends at the boundary the server names in `until`; the
  // tick hides it as soon as it passes, before the next read.
  const commandNow = computed(() => {
    const view = screenPowerView.value;
    if (!view || (view.power !== "on" && view.power !== "off")) return null;
    // A command belongs to the mode it was given in; a mode changed here hides
    // the old one until the fresh read lands.
    if (view.mode && view.mode !== effScreenPower.value) return null;
    if (effScreenPower.value === "schedule" && view.until) {
      const until = Date.parse(view.until);
      if (Number.isFinite(until) && nowTick.value >= until) return null;
    }
    return view;
  });
  const powerBusy = ref(false);
  const powerDirection = ref(null);

  const desiredOnNow = computed(() => {
    if (effScreenPower.value === "always_on") return true;
    const view = screenPowerView.value;
    const answeredOn = view && typeof view.desiredOn === "boolean" ? view.desiredOn : null;
    // An unpaired screen receives no command: the answer's desiredOn is the only
    // truth, never the stored command (server design §6).
    if (unpairedPower.value && answeredOn !== null) return answeredOn;
    if (commandNow.value) return commandNow.value.power === "on";
    // With no command in force, the answer already accounts for the screen's
    // zone and gating. A command that expired locally is the exception: the
    // schedule takes over in the browser until the next read.
    const hadCommand = view && (view.power === "on" || view.power === "off");
    if (answeredOn !== null && !hadCommand) return answeredOn;
    // External with no command yet is on.
    if (effScreenPower.value === "external") return true;
    return scheduleDesiredOn({
      enabled: true,
      schedule: effSchedule.value,
      now: now(),
      timeZone: powerTimeZone.value,
    });
  });

  function serverMessage(err) {
    const detail = err?.response?.data?.detail;
    if (detail && typeof detail === "object" && typeof detail.message === "string") {
      return detail.message;
    }
    return "";
  }

  // The two 409s (UI spec §3.4): the server's own sentence, then a fresh read,
  // because the mode changed on another device. 429 names the wait.
  function showPowerFailure(err, action) {
    const status = err?.response?.status;
    if (status === 409) {
      const message = serverMessage(err);
      if (message) {
        say(powerMsg, message, "err");
        refreshScreenPower(selectedId.value, { force: true });
        return;
      }
    }
    if (status === 429) {
      say(
        powerMsg,
        `Too many changes in a minute. Try again in ${formatWait(retryAfterSeconds(err))}.`,
        "err"
      );
      return;
    }
    say(powerMsg, friendlyError(err, action), "err");
  }

  // The last 401/403 for this screen, and the read in flight. A signed-out
  // viewer of a gated screen must not make the interval ask again every 30 s:
  // each answer reopens the sign-in dialog after the person dismissed it. A
  // reselect or a new sign-in tries once more.
  let powerReadDeniedId = null;
  let powerReadInFlight = false;
  let powerReadQueuedFor = null;

  async function refreshScreenPower(id = selectedId.value, { force = false } = {}) {
    if (!id) return;
    if (powerReadInFlight) {
      // A tick is skipped, but a reselect or sign-in must not be swallowed:
      // remember it and run once the current read lands.
      if (force) powerReadQueuedFor = id;
      return;
    }
    if (!force && (powerReadDeniedId === id || !auth.authenticated)) return;
    powerReadInFlight = true;
    try {
      await store.fetchScreenPower(id);
      if (powerReadDeniedId === id) powerReadDeniedId = null;
    } catch (err) {
      const status = err?.response?.status;
      // The admin-only view (and its key name) is no longer ours to show; drop
      // it rather than keep the last copy. Offline keeps the last copy.
      if (status === 401 || status === 403) {
        powerReadDeniedId = id;
        store.clearScreenPower(id);
      }
    } finally {
      powerReadInFlight = false;
      const queuedId = powerReadQueuedFor;
      powerReadQueuedFor = null;
      if (queuedId && queuedId === selectedId.value) {
        void refreshScreenPower(queuedId, { force: true });
      }
    }
  }

  // A new admin session makes the withheld answer readable again.
  watch(
    () => auth.authenticated,
    authenticated => {
      if (!authenticated) return;
      powerReadDeniedId = null;
      refreshScreenPower(selectedId.value, { force: true });
    }
  );

  async function setScreenNow(power) {
    // aria-disabled keeps the button in the keyboard order, so the tap still
    // arrives: do nothing while a call runs, or when it is already so. A hidden
    // presence row cannot know what is already so.
    if (powerBusy.value || (!presenceHidden.value && (power === "on") === desiredOnNow.value)) {
      return false;
    }
    const id = selectedId.value;
    if (!id) return false;
    powerBusy.value = true;
    powerDirection.value = power;
    clear(powerMsg);
    try {
      // One press is one call: the server owns what a command means in the mode.
      await store.setScreenPower(id, power);
      const online = selectedKiosk.value ? isOnline(selectedKiosk.value, nowTick.value) : false;
      say(powerMsg, online ? APPLIED_BY_AGENT : OFFLINE_COPY);
    } catch (err) {
      showPowerFailure(err, `turn ${selectedName.value} ${power}`);
    } finally {
      powerBusy.value = false;
      powerDirection.value = null;
    }
    return true;
  }

  async function followSchedule() {
    const id = selectedId.value;
    if (!id || powerBusy.value) return false;
    powerBusy.value = true;
    clear(powerMsg);
    let cleared = false;
    try {
      await store.setScreenPower(id, "schedule");
      cleared = true;
      const online = selectedKiosk.value ? isOnline(selectedKiosk.value, nowTick.value) : false;
      say(powerMsg, online ? APPLIED_BY_AGENT : OFFLINE_COPY);
    } catch (err) {
      showPowerFailure(err, "change this screen");
    } finally {
      powerBusy.value = false;
    }
    return cleared;
  }

  return reactive({
    scheduleOverridden,
    effSchedule,
    effScreenPower,
    powerTimeZone,
    powerTimeFormat,
    presenceHidden,
    unpairedPower,
    commandNow,
    desiredOnNow,
    busy: powerBusy,
    direction: powerDirection,
    refresh: refreshScreenPower,
    setScreenNow,
    followSchedule,
  });
}
