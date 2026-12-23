import { computed, ref, onMounted, onUnmounted, watch } from "vue";
import { useConfigStore } from "../stores/config";
import { useImagesStore } from "../stores/images";
import { useModeStore } from "../stores/mode";
import { useScreenSetting } from "./useScreenSetting";
import { useRouter } from "vue-router";

/**
 * Composable for managing photo frame mode (auto full-screen after inactivity).
 * Uses singleton pattern to ensure only one instance exists across the app.
 *
 * Photo frame is per screen (calvin-3xz9): Off/On, the idle wait and the photo
 * sources come from `useScreenSetting`, so a kiosk's override applies on top of
 * the household config and a plain browser follows the household config. These
 * keys have no browser localStorage layer (settings-scope §4), so a value left
 * by an older version cannot beat the household choice.
 */
let photoFrameInstance = null;
let globalInitialized = false; // Track initialization at module level

// One tap fires pointerdown, touchstart, mousedown, click (and pointerup). The
// whole gesture must be swallowed, not just its first event, or the later ones
// reach the dashboard that just appeared. The window is short and ends on the
// gesture's release, so the next real tap is never eaten.
const WAKE_SUPPRESS_MS = 400;
const WAKE_EVENTS = new Set(["pointerdown", "mousedown", "touchstart", "keydown"]);
const RELEASE_EVENTS = new Set(["pointerup", "mouseup", "touchend"]);
const SUPPRESSED_EVENTS = new Set([...WAKE_EVENTS, ...RELEASE_EVENTS, "click"]);
const ACTIVITY_EVENTS = [
  "mousedown",
  "mousemove",
  "keydown",
  "touchstart",
  "pointerdown",
  "click",
  "pointerup",
  "mouseup",
  "touchend",
];

// Helper function to log only in development mode
const devLog = (...args) => {
  if (import.meta.env.DEV) {
    console.log(...args);
  }
};

const asBool = value => value === true || value === "true" || value === 1 || value === "1";

const normalizeSourceIds = ids =>
  Array.isArray(ids)
    ? [
        ...new Set(ids.filter(id => typeof id === "string" && id.trim()).map(id => id.trim())),
      ].sort()
    : [];

// Export reset function for testing
export function resetPhotoFrameInstance() {
  if (photoFrameInstance) {
    // Clean up any timers
    if (photoFrameInstance.inactivityTimer?.value) {
      clearTimeout(photoFrameInstance.inactivityTimer.value);
    }
    if (photoFrameInstance.resetTimerThrottle?.value) {
      clearTimeout(photoFrameInstance.resetTimerThrottle.value);
    }
    photoFrameInstance.removeEventListeners?.();
  }
  photoFrameInstance = null;
  globalInitialized = false;
}

export function usePhotoFrameMode() {
  // Return existing instance if already created
  if (photoFrameInstance) {
    devLog("[PhotoFrame] Returning existing singleton instance");
    return photoFrameInstance;
  }

  devLog("[PhotoFrame] Creating new singleton instance");

  const configStore = useConfigStore();
  const imagesStore = useImagesStore();
  const modeStore = useModeStore();
  const router = useRouter();

  // Per-screen settings. The descriptors mark these keys without a browser
  // layer, so a plain browser follows the household config and a kiosk uses its
  // merged config; the helpers keep booleans, numbers and lists intact.
  const enabledSetting = useScreenSetting("photoFrameEnabled", {
    serverValue: () => configStore.photoFrameEnabled,
  });
  const timeoutSetting = useScreenSetting("photoFrameTimeout", {
    serverValue: () => configStore.photoFrameTimeout,
  });
  const sourceIdsSetting = useScreenSetting("photoFrameSourceIds", {
    serverValue: () => configStore.photoFrameSourceIds,
  });

  const photoFrameEnabled = computed(() => asBool(enabledSetting.value.value));
  const photoFrameTimeout = computed(() => {
    const seconds = Number(timeoutSetting.value.value);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 300;
  });
  const photoFrameSourceIds = computed(() => normalizeSourceIds(sourceIdsSetting.value.value));

  const isPhotoFrameActive = ref(false);
  const inactivityTimer = ref(null);
  const lastActivityTime = ref(Date.now());
  const savedSideViewMode = ref(null); // Store side view mode before entering photo frame
  const resetTimerThrottle = ref(null); // Throttle for resetInactivityTimer calls
  const isResettingTimer = ref(false); // Flag to prevent concurrent timer resets

  // Invalidates an in-flight "does this source have photos?" check when the
  // user acts or the settings change before it resolves.
  let enterToken = 0;

  const resetInactivityTimer = () => {
    // Prevent concurrent execution
    if (isResettingTimer.value) {
      return;
    }

    isResettingTimer.value = true;
    lastActivityTime.value = Date.now();
    enterToken += 1;

    // Clear throttle if it exists
    if (resetTimerThrottle.value) {
      clearTimeout(resetTimerThrottle.value);
      resetTimerThrottle.value = null;
    }

    // Check if we had an existing timer (for logging purposes)
    const hadExistingTimer = !!inactivityTimer.value;

    // Clear existing timer
    if (inactivityTimer.value) {
      clearTimeout(inactivityTimer.value);
      inactivityTimer.value = null;
    }

    // If photo frame is active, exit it. The idle wait is still armed below:
    // this path is activity the wake listeners do not own (a mouse move, or a
    // settings change that restarted the wait), and a frame dismissed that way
    // must come back on its own like one dismissed by a wake gesture
    // (calvin-agnx). exitPhotoFrameMode's own reset is a no-op here: the guard
    // above is still set.
    if (isPhotoFrameActive.value) {
      exitPhotoFrameMode();
    }

    // Don't start timer if user is on settings page
    const currentPath = router.currentRoute.value.path;
    if (currentPath === "/settings") {
      isResettingTimer.value = false;
      return;
    }

    // Start new timer if photo frame mode is enabled
    if (photoFrameEnabled.value && !isPhotoFrameActive.value) {
      const timeout = photoFrameTimeout.value * 1000; // Convert to milliseconds

      // Only log when actually starting a new timer, not when resetting an existing one
      if (!hadExistingTimer) {
        devLog("[PhotoFrame] Starting inactivity timer:", timeout, "ms");
      }
      // Don't log resets to reduce noise - timer is silently reset on user activity

      inactivityTimer.value = setTimeout(() => {
        devLog("[PhotoFrame] Timer expired, entering photo frame mode");
        inactivityTimer.value = null; // Clear reference before entering
        enterPhotoFrameMode().catch(error => {
          devLog("[PhotoFrame] Could not enter photo frame mode:", error);
        });
      }, timeout);
    }

    isResettingTimer.value = false;
  };

  const enterPhotoFrameMode = async () => {
    if (!photoFrameEnabled.value) {
      devLog("[PhotoFrame] Cannot enter photo frame mode: disabled in config");
      return false;
    }

    // Don't enter if user is on settings page
    const currentPath = router.currentRoute.value.path;
    if (currentPath === "/settings") {
      devLog("[PhotoFrame] Cannot enter photo frame mode: user is on settings page");
      return false;
    }

    // A screen whose chosen sources have no photos stays on the dashboard
    // instead of opening an empty fullscreen slideshow (calvin-3xz9).
    // The store keys its lists by source set, so loading the frame's sources
    // does not replace what a dashboard photo region with other sources shows.
    // A failure/empty result re-arms the idle wait (calvin-agnx), so an
    // untouched wall kiosk tries again instead of staying on the dashboard
    // until someone touches it.
    const sourceIds = photoFrameSourceIds.value;
    const token = ++enterToken;
    const retryLater = () => {
      // Only when nothing newer took over (input or a settings change already
      // armed its own timer and bumped the token).
      if (token === enterToken && !inactivityTimer.value && !isPhotoFrameActive.value) {
        resetInactivityTimer();
      }
    };
    try {
      await imagesStore.fetchImages(sourceIds);
    } catch (error) {
      devLog("[PhotoFrame] Could not load photos, staying on the dashboard:", error);
      retryLater();
      return false;
    }
    if (token !== enterToken || isPhotoFrameActive.value) {
      // The user acted (or the settings changed) while we checked.
      return false;
    }
    if (!imagesStore.getImagesForSource(sourceIds).length) {
      devLog("[PhotoFrame] No photos in the chosen sources, staying on the dashboard");
      retryLater();
      return false;
    }

    devLog("[PhotoFrame] Entering photo frame mode");

    // Save current side view mode before entering photo frame
    savedSideViewMode.value = configStore.lastSideViewMode;
    devLog("[PhotoFrame] Saved side view mode:", savedSideViewMode.value);

    // Enter fullscreen photos mode, scoped to this screen's chosen sources
    // (an empty list means all sources).
    modeStore.enterFullscreen(modeStore.MODES.PHOTOS, { sourceIds, photoFrame: true });
    isPhotoFrameActive.value = true;
    armWakeListeners();
    router.push("/");
    return true;
  };

  const exitPhotoFrameMode = () => {
    if (!isPhotoFrameActive.value) return;

    devLog("[PhotoFrame] Exiting photo frame mode");

    enterToken += 1;
    // Exit fullscreen - return to dashboard
    modeStore.exitFullscreen();
    isPhotoFrameActive.value = false;
    // A pointer wake keeps the listeners for its short suppression window;
    // every other exit drops them right away.
    if (!suppressionOpen()) disarmWakeListeners();
    router.push("/");

    // Restore saved side view mode
    if (savedSideViewMode.value !== null) {
      devLog("[PhotoFrame] Restoring side view mode:", savedSideViewMode.value);
      configStore.setLastSideViewMode(savedSideViewMode.value);
      savedSideViewMode.value = null;
    }

    // Reset inactivity timer
    resetInactivityTimer();
  };

  const handleActivity = () => {
    // Throttle activity handling to prevent excessive timer resets
    // Only process activity every 500ms to avoid creating hundreds of timers
    if (resetTimerThrottle.value) {
      return; // Already scheduled, skip this call
    }

    resetTimerThrottle.value = setTimeout(() => {
      resetInactivityTimer();
      resetTimerThrottle.value = null;
    }, 500); // Throttle to max once per 500ms
  };

  let suppressUntil = 0;
  let suppressTimer = null;
  let wakeListenersSetup = false;

  const suppressionOpen = () => suppressUntil > 0 && Date.now() < suppressUntil;

  const swallow = event => {
    event.preventDefault?.();
    event.stopImmediatePropagation?.();
  };

  // Modifier-only keys and browser chords wake the frame but must still reach
  // the browser (Shift alone, Ctrl+R, Alt+Tab, F5/F11/F12).
  const letKeyThrough = event => {
    const key = event.key || "";
    if (["Shift", "Control", "Alt", "Meta", "CapsLock", "OS", "AltGraph"].includes(key)) {
      return true;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return true;
    return ["F5", "F11", "F12"].includes(key);
  };

  const disarmWakeListeners = () => {
    if (!wakeListenersSetup) return;
    SUPPRESSED_EVENTS.forEach(event => {
      window.removeEventListener(event, handleWakeEvent, { capture: true });
    });
    wakeListenersSetup = false;
  };

  const armWakeListeners = () => {
    if (wakeListenersSetup) return;
    // Non-passive only while the frame is up (or a wake gesture is finishing),
    // never for the whole session.
    SUPPRESSED_EVENTS.forEach(event => {
      window.addEventListener(event, handleWakeEvent, { capture: true, passive: false });
    });
    wakeListenersSetup = true;
  };

  const clearSuppression = () => {
    suppressUntil = 0;
    if (suppressTimer) {
      clearTimeout(suppressTimer);
      suppressTimer = null;
    }
    disarmWakeListeners();
  };

  const armSuppressionTimer = () => {
    suppressUntil = Date.now() + WAKE_SUPPRESS_MS;
    if (suppressTimer) clearTimeout(suppressTimer);
    suppressTimer = setTimeout(clearSuppression, WAKE_SUPPRESS_MS);
  };

  const openSuppressionWindow = () => {
    armSuppressionTimer();
    armWakeListeners();
  };

  // A mouse/pen release ends the gesture now; only a click that belongs to it
  // may still arrive in the same task. Touch is different: WPE WebKit fires
  // compat mousedown/mouseup/click in later tasks, so keep the window until
  // that click arrives (or the 400 ms fallback ends after the release).
  const clearSuppressionSoon = () => {
    if (suppressTimer) clearTimeout(suppressTimer);
    suppressTimer = setTimeout(clearSuppression, 0);
  };

  // While the frame is up (or its wake gesture is finishing): swallow every
  // event of that gesture, so nothing acts on the slideshow or the dashboard
  // underneath.
  const handleWakeEvent = event => {
    if (suppressionOpen() && SUPPRESSED_EVENTS.has(event.type)) {
      swallow(event);
      if (event.type === "click") {
        // The gesture's trailing click has arrived: the window is done.
        clearSuppression();
      } else if (RELEASE_EVENTS.has(event.type)) {
        const touchRelease =
          event.type === "touchend" ||
          (event.type === "pointerup" && event.pointerType === "touch");
        if (touchRelease) armSuppressionTimer();
        else clearSuppressionSoon();
      }
      return;
    }
    if (!isPhotoFrameActive.value) {
      disarmWakeListeners();
      return;
    }
    if (!WAKE_EVENTS.has(event.type)) return;

    const isKey = event.type === "keydown";
    const passThrough = isKey && letKeyThrough(event);
    if (!passThrough) swallow(event);
    if (isKey) {
      // A key wake has no trailing tap/click to suppress.
      exitPhotoFrameMode();
      disarmWakeListeners();
    } else {
      openSuppressionWindow();
      exitPhotoFrameMode();
    }
  };

  // Passive, always-on activity tracking. It steps aside for the wake gesture,
  // whose non-passive listener owns those events.
  const handleActivityEvent = event => {
    if (isPhotoFrameActive.value && WAKE_EVENTS.has(event.type)) return;
    if (suppressionOpen() && SUPPRESSED_EVENTS.has(event.type)) return;
    if (RELEASE_EVENTS.has(event.type)) return;
    handleActivity();
  };

  // Track if listeners are set up
  let listenersSetup = false;

  const setupEventListeners = () => {
    if (listenersSetup) {
      devLog("[PhotoFrame] Event listeners already set up, skipping");
      return;
    }

    ACTIVITY_EVENTS.forEach(event => {
      window.addEventListener(event, handleActivityEvent, { capture: true, passive: true });
    });

    listenersSetup = true;
    devLog("[PhotoFrame] Event listeners registered:", ACTIVITY_EVENTS);
  };

  const removeEventListeners = () => {
    // Wake listeners can be armed without the activity set being installed
    // (a test/entry that never called setupEventListeners), so always clear
    // them; otherwise a stale instance keeps swallowing the next gesture.
    clearSuppression();
    if (!listenersSetup) return;

    ACTIVITY_EVENTS.forEach(event => {
      window.removeEventListener(event, handleActivityEvent, { capture: true });
    });

    listenersSetup = false;
    devLog("[PhotoFrame] Event listeners removed");
  };

  // Watch for per-screen setting changes
  watch(
    photoFrameEnabled,
    enabled => {
      if (enabled) {
        resetInactivityTimer();
      } else {
        // Disable photo frame mode
        if (inactivityTimer.value) {
          clearTimeout(inactivityTimer.value);
          inactivityTimer.value = null;
        }
        if (isPhotoFrameActive.value) {
          exitPhotoFrameMode();
        }
      }
    },
    { immediate: false } // Don't run on initial setup, we handle that in onMounted
  );

  watch(
    photoFrameTimeout,
    () => {
      if (photoFrameEnabled.value) {
        resetInactivityTimer();
      }
    },
    { immediate: false } // Don't run on initial setup, we handle that in onMounted
  );

  // Watch the contents, not the array: every config apply hands back a new
  // array, and restarting the idle wait on each one kept a kiosk whose payload
  // changes between polls from ever reaching its timeout (calvin-agnx).
  watch(
    () => photoFrameSourceIds.value.join("\u0000"),
    () => {
      if (photoFrameEnabled.value) {
        resetInactivityTimer();
      }
    },
    { immediate: false }
  );

  // Watch for route changes to prevent activation on settings page
  watch(
    () => router.currentRoute.value.path,
    (newPath, oldPath) => {
      // Clear timer if navigating to settings
      if (newPath === "/settings") {
        devLog("[PhotoFrame] User navigated to settings, clearing timer");
        if (inactivityTimer.value) {
          clearTimeout(inactivityTimer.value);
          inactivityTimer.value = null;
        }
      } else if (
        oldPath === "/settings" &&
        newPath === "/" &&
        photoFrameEnabled.value &&
        !isPhotoFrameActive.value
      ) {
        // Restart timer if navigating away from settings to dashboard and photo frame is enabled
        devLog("[PhotoFrame] User navigated away from settings to dashboard, restarting timer");
        // Only restart if we don't already have a timer
        if (!inactivityTimer.value) {
          resetInactivityTimer();
        }
      }
    }
  );

  // Initialize on first call (not tied to component lifecycle)
  const initialize = async () => {
    if (globalInitialized) {
      devLog("[PhotoFrame] Already initialized globally, skipping");
      return;
    }

    devLog("[PhotoFrame] Initializing photo frame mode...");
    globalInitialized = true;

    // Load config first to get photo frame settings from server
    await configStore.fetchConfig();

    devLog("[PhotoFrame] Config loaded:", {
      photoFrameEnabled: photoFrameEnabled.value,
      photoFrameTimeout: photoFrameTimeout.value,
      photoFrameSourceIds: photoFrameSourceIds.value,
    });

    // Set up activity listeners
    setupEventListeners();

    // Initialize timer if photo frame mode is enabled (loaded from server)
    // This ensures the setting from the server is properly applied
    if (photoFrameEnabled.value) {
      devLog("[PhotoFrame] Initializing timer with timeout:", photoFrameTimeout.value);
      resetInactivityTimer();
    } else {
      devLog("[PhotoFrame] Photo frame mode is disabled, not starting timer");
    }
  };

  // Only initialize once, on the first component that mounts
  // Subsequent components will get the singleton instance but won't re-initialize
  onMounted(async () => {
    // Only initialize if this is the first component mounting
    if (!globalInitialized) {
      await initialize();
    }
  });

  onUnmounted(() => {
    // Clean up
    if (inactivityTimer.value) {
      clearTimeout(inactivityTimer.value);
      inactivityTimer.value = null;
    }

    if (resetTimerThrottle.value) {
      clearTimeout(resetTimerThrottle.value);
      resetTimerThrottle.value = null;
    }

    removeEventListeners();
  });

  const instance = {
    isPhotoFrameActive,
    enterPhotoFrameMode,
    exitPhotoFrameMode,
    resetInactivityTimer,
    // Per-screen values, exposed for the settings row and tests.
    photoFrameEnabled,
    photoFrameTimeout,
    photoFrameSourceIds,
    // Expose internal refs for testing cleanup
    inactivityTimer,
    resetTimerThrottle,
    setupEventListeners,
    removeEventListeners,
  };

  // Store instance for singleton pattern
  photoFrameInstance = instance;

  return instance;
}
