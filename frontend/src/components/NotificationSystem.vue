<template>
  <Transition name="hud">
    <div v-if="visible" class="hud" :class="[sizeClass, positionClass]">
      <span class="hud__lamp" aria-hidden="true" />
      <span v-if="notificationType === 'mode'" class="hud__glyph" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="100%" height="100%">
          <path :d="iconPath" fill="currentColor" />
        </svg>
      </span>
      <span v-else class="hud__keycap">{{ keycap }}</span>
      <span class="hud__label">{{ message }}</span>
    </div>
  </Transition>
</template>

<script setup>
import { ref, computed, watch } from "vue";
import { mdiCalendarBlankOutline, mdiImageOutline, mdiWeb, mdiViewDashboardOutline } from "@mdi/js";
import { useConfigStore } from "../stores/config";
import { useModeStore } from "../stores/mode";
import { useImagesStore } from "@/stores/images";

/**
 * Input-echo HUD.
 *
 * Confirms a physical keyboard/remote press and echoes mode changes while the
 * UI is hidden. Ephemeral and non-interactive by design — you're holding a
 * remote, not touching the glass. System-event toasts live on the StatusRail
 * (see stores/notifications.js); they do not pass through here.
 */

const configStore = useConfigStore();
const modeStore = useModeStore();
const imagesStore = useImagesStore();

const visible = ref(false);
const notificationType = ref("keyboard"); // 'keyboard' | 'mode'
const keycap = ref("");
const iconPath = ref("");
const message = ref("");

// Map key codes to user-friendly labels
const keyLabels = {
  KEY_1: "1",
  KEY_2: "2",
  KEY_3: "3",
  KEY_4: "4",
  KEY_5: "5",
  KEY_6: "6",
  KEY_7: "7",
  KEY_RIGHT: "→",
  KEY_LEFT: "←",
  KEY_UP: "↑",
  KEY_DOWN: "↓",
  KEY_SPACE: "Space",
  KEY_ENTER: "Enter",
  KEY_ESCAPE: "Esc",
  KEY_HOME: "Home",
  KEY_END: "End",
  KEY_PAGEUP: "PgUp",
  KEY_PAGEDOWN: "PgDn",
  KEY_S: "S",
};

// Map actions to user-friendly labels
const actionLabels = {
  // Screen jump
  screen_jump_calendar: "Calendar Screen",
  screen_jump_photos: "Photos Screen",
  screen_jump_services: "Services Screen",
  mode_settings: "Settings",

  // Screens and regions
  screen_next: "Next Screen",
  screen_prev: "Previous Screen",
  screen_1: "Screen 1",
  screen_2: "Screen 2",
  screen_3: "Screen 3",
  screen_4: "Screen 4",
  screen_5: "Screen 5",
  screen_6: "Screen 6",
  screen_7: "Screen 7",
  region_next: "Next Region",
  region_prev: "Previous Region",

  // Generic actions
  generic_next: "Next",
  generic_prev: "Previous",
  generic_expand_close: "Expand/Close",
  generic_refresh: "Refresh",

  // Refresh actions (context-aware)
  calendar_refresh: "Refresh",
  service_refresh: "Refresh",

  // Calendar actions
  calendar_next: "Next",
  calendar_prev: "Previous",
  calendar_next_month: "Next Month",
  calendar_prev_month: "Previous Month",
  calendar_next_day: "Next Day",
  calendar_prev_day: "Previous Day",
  calendar_expand: "Expand",
  calendar_expand_today: "Expand Today",
  calendar_collapse: "Collapse",
  calendar_next_event: "Next Event",
  calendar_prev_event: "Previous Event",

  // Image actions
  images_next: "Next Image",
  images_prev: "Previous Image",

  // Web service actions
  web_service_1: "Web Service 1",
  web_service_2: "Web Service 2",
  web_service_next: "Next web page",
  web_service_prev: "Previous web page",

  // Other
  none: "No Action",
};

const getModeIconPath = () => {
  if (modeStore.isFullscreen) {
    if (modeStore.fullscreenMode === modeStore.MODES.PHOTOS) return mdiImageOutline;
    if (modeStore.fullscreenMode === modeStore.MODES.WEB_SERVICES) return mdiWeb;
  } else {
    if (modeStore.currentMode === modeStore.MODES.CALENDAR) return mdiCalendarBlankOutline;
    if (modeStore.currentMode === modeStore.MODES.PHOTOS) return mdiImageOutline;
    if (modeStore.currentMode === modeStore.MODES.WEB_SERVICES) return mdiWeb;
  }
  return mdiViewDashboardOutline;
};

const getModeMessage = () => {
  if (modeStore.isFullscreen) {
    if (modeStore.fullscreenMode === modeStore.MODES.PHOTOS) return "Fullscreen Photos";
    if (modeStore.fullscreenMode === modeStore.MODES.WEB_SERVICES) return "Fullscreen Web Services";
  } else {
    if (modeStore.currentMode === modeStore.MODES.CALENDAR) return "Calendar Mode";
    if (modeStore.currentMode === modeStore.MODES.PHOTOS) return "Photos Mode";
    if (modeStore.currentMode === modeStore.MODES.WEB_SERVICES) return "Web Services Mode";
  }
  return "Dashboard";
};

const sizeClass = computed(() => `hud--${configStore.keyboardFeedbackMode || "normal"}`);

const positionClass = computed(() => {
  // "small" tucks bottom-centre (clear of the status rail); "normal" centres.
  return (configStore.keyboardFeedbackMode || "normal") === "small" ? "hud--bottom" : "hud--center";
});

let hideTimeout = null;

/**
 * @param {"keyboard"|"mode"} type
 * @param {string} iconValue  keycap text (keyboard) or MDI path (mode)
 * @param {string} messageValue
 * @param {number|null} duration
 */
const show = (type, iconValue, messageValue, duration = null) => {
  if (!configStore.keyboardFeedbackEnabled) return;

  notificationType.value = type;
  if (type === "mode") {
    iconPath.value = iconValue;
  } else {
    keycap.value = iconValue;
  }
  message.value = messageValue;
  visible.value = true;

  if (hideTimeout) {
    clearTimeout(hideTimeout);
    hideTimeout = null;
  }

  let timeoutDuration;
  if (duration !== null) {
    timeoutDuration = duration;
  } else if (type === "mode") {
    const timeout = configStore.modeIndicatorTimeout || 0;
    timeoutDuration = timeout > 0 ? timeout * 1000 : 1500;
  } else {
    timeoutDuration = 1500;
  }

  hideTimeout = setTimeout(() => {
    visible.value = false;
  }, timeoutDuration);
};

const showKeyboardFeedback = (key, actionName) => {
  const keyLabel = keyLabels[key] || key.replace("KEY_", "");
  // No action name at all: a neutral label, never "Unknown".
  let actionLabel = actionLabels[actionName] || actionName || "Button pressed";
  // A toggle is called after it has run, so it can say what happened.
  if (actionName === "photos_toggle_pause") {
    actionLabel = imagesStore.paused ? "Photos paused" : "Photos playing";
  }
  show("keyboard", keyLabel, actionLabel);
};

const showModeChange = () => {
  // Ignore the boot-time hydration settle: on reload the stores flip from their
  // defaults to the persisted config (e.g. showUI true->false in kiosk setups),
  // which would otherwise flash a stale "Calendar Mode" HUD (calvin-2ck).
  if (!configStore.hydrated) return;
  // Only surface the mode HUD when the UI chrome is hidden.
  if (configStore.shouldShowUI) return;
  show("mode", getModeIconPath(), getModeMessage());
};

watch(
  () => [modeStore.currentMode, modeStore.isFullscreen, modeStore.fullscreenMode],
  () => {
    showModeChange();
  },
  { immediate: false }
);

watch(
  () => configStore.keyboardFeedbackEnabled,
  enabled => {
    if (!enabled && visible.value) {
      visible.value = false;
      if (hideTimeout) {
        clearTimeout(hideTimeout);
        hideTimeout = null;
      }
    }
  }
);

watch(
  () => configStore.shouldShowUI,
  showUI => {
    if (!showUI) {
      showModeChange();
    } else if (notificationType.value === "mode" && visible.value) {
      visible.value = false;
      if (hideTimeout) {
        clearTimeout(hideTimeout);
        hideTimeout = null;
      }
    }
  }
);

defineExpose({
  show,
  showKeyboardFeedback,
  showModeChange,
});
</script>

<style scoped>
.hud {
  position: fixed;
  z-index: var(--z-toast);
  display: inline-flex;
  align-items: center;
  gap: var(--gap-3);
  padding: var(--gap-2) var(--gap-3);
  background: var(--bg-1);
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  box-shadow: var(--elev-1);
  pointer-events: none;
  user-select: none;
  max-width: min(90vw, 22rem);
}

/* Positions */
.hud--center {
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
}

.hud--bottom {
  bottom: calc(1rem + var(--pairing-strip-h, 0px));
  left: 50%;
  transform: translateX(-50%);
}

/* Amber "power" lamp — the same instrument-panel motif, held quiet here. */
.hud__lamp {
  flex: none;
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 2px;
  background: var(--focus);
  box-shadow:
    0 0 6px 0 var(--focus),
    0 0 14px 1px var(--focus-glow);
}

/* Keycap — mono, tabular, boxed like a real key. */
.hud__keycap {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.9rem;
  height: 1.9rem;
  padding: 0 0.4rem;
  font-family: var(--font-data);
  font-variant-numeric: tabular-nums;
  font-size: var(--text-body);
  font-weight: var(--weight-title);
  color: var(--ink);
  background: var(--bg-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
}

.hud__glyph {
  flex: none;
  width: 1.5rem;
  height: 1.5rem;
  color: var(--focus-text);
}

.hud__label {
  font-family: var(--font-ui);
  font-size: var(--text-body);
  font-weight: var(--weight-strong);
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Larger, calmer variant when the mode HUD holds centre-screen. */
.hud--normal {
  padding: var(--gap-3) var(--gap-4);
  gap: var(--gap-3);
}
.hud--normal .hud__keycap {
  min-width: 2.4rem;
  height: 2.4rem;
  font-size: var(--text-title);
}
.hud--normal .hud__glyph {
  width: 2rem;
  height: 2rem;
}
.hud--normal .hud__label {
  font-size: var(--text-title);
}

/* Motion */
.hud-enter-active {
  transition:
    opacity var(--dur) var(--ease),
    transform var(--dur) var(--ease);
}
.hud-leave-active {
  transition:
    opacity var(--dur-fast) var(--ease),
    transform var(--dur-fast) var(--ease);
}
.hud--center.hud-enter-from,
.hud--center.hud-leave-to {
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.92);
}
.hud--bottom.hud-enter-from,
.hud--bottom.hud-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}

@media (prefers-reduced-motion: reduce) {
  .hud-enter-active,
  .hud-leave-active {
    transition: none;
  }
}
</style>
