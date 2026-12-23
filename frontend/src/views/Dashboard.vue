<template>
  <LayoutManager>
    <div class="dashboard">
      <!-- Horizontal Clock Bar at Top -->
      <ClockBarHorizontal
        v-if="showHorizontalBarTop"
        position="top"
        :show-in-non-kiosk="true"
        :show-in-kiosk="configStore.effectiveClockBarShowInKiosk"
        :enabled="true"
      />

      <!-- Minimal UI overlay (shown when UI is hidden) -->
      <MinimalUIOverlay v-if="!configStore.shouldShowUI" />

      <!-- A phone with no clock bar on screen still needs a way into Settings. -->
      <PhoneSettingsButton v-if="phone && !clockBarActive" floating />

      <!--
        Dashboard stage wraps the side perimeter bars and the body so that
        vertical left/right bars sit at the dashboard edge regardless of the
        active screen's layout direction (row vs column).
      -->
      <div class="dashboard-stage">
        <!-- App-frame loading light: the whole perimeter, riding a clock bar's
             seam where one exists. Region loads light their own frame. CLV-115. -->
        <LoadingLight />

        <ClockBarVertical
          v-if="showVerticalBarLeft"
          position="left"
          :show-in-non-kiosk="true"
          :show-in-kiosk="configStore.effectiveClockBarShowInKiosk"
          :enabled="true"
        />

        <div :class="['dashboard-main', mainLayoutClass]">
          <!-- One cell holds the screens and a fullscreen view, so the
               fullscreen view can overlay the screens without changing their
               box: the bottom clock bar stays a sibling of the cell, outside
               it, and the stack keeps its exact size while fullscreen is open.
               (Opening fullscreen used to resize the stack by the clock bar's
               height, which re-laid out every screen.) -->
          <div class="dashboard-view-cell">
            <!-- Fullscreen Mode (Calendar, Photos or Web Services) -->
            <div
              v-if="modeStore.isFullscreen"
              :class="[
                'mode-content',
                'fullscreen-mode',
                { 'fullscreen-mode--over-bar-gap': photosOverBarGap },
              ]"
            >
              <!-- Fullscreen Calendar -->
              <CalendarView
                v-if="modeStore.fullscreenMode === modeStore.MODES.CALENDAR"
                :is-fullscreen="true"
                :source-ids="modeStore.fullscreenContext?.sourceIds || []"
                :view="modeStore.fullscreenContext?.view || null"
              />
              <!-- Fullscreen Photos -->
              <PhotoSlideshow
                v-else-if="modeStore.fullscreenMode === modeStore.MODES.PHOTOS"
                :is-fullscreen="true"
                :auto-rotate="true"
                :rotation-interval="configStore.photoRotationInterval * 1000"
                :source-ids="modeStore.fullscreenContext?.sourceIds || []"
              />
              <!-- Fullscreen Web Services -->
              <WebServiceViewer
                v-else-if="modeStore.fullscreenMode === modeStore.MODES.WEB_SERVICES"
                :is-fullscreen="true"
                :service-id="modeStore.fullscreenContext?.serviceId || null"
                :view="modeStore.fullscreenContext?.view || null"
              />
            </div>

            <!-- Dashboard View (Home) - Renders configured dashboard regions.
                 With the screen stack on (utils/screenStack.js, the Faster page switching setting) every screen stays
                 mounted and only the active one is shown; otherwise only the active
                 screen is rendered, as before. With the stack on it stays mounted
                 under a fullscreen view too, so entering and leaving fullscreen
                 (photo frame idle/wake, maximize) does not remount every screen. -->
            <div
              v-if="isStacked || !modeStore.isFullscreen"
              :class="[
                'screen-stack',
                { 'screen-stack--stacked': isStacked },
                { 'screen-stack--under-fullscreen': isStacked && modeStore.isFullscreen },
              ]"
            >
              <ScreenScope
                v-for="screen in renderedScreens"
                :key="isStacked ? screen.id : 'active'"
                :visible="isActiveScreen(screen) && !modeStore.isFullscreen"
              >
                <div
                  :ref="el => setDashboardViewEl(screen, el)"
                  :class="[
                    'mode-content',
                    'dashboard-view',
                    mainLayoutClassFor(screen),
                    {
                      'dashboard-view--unlocked': !configStore.regionsLocked,
                      'is-active-screen': isActiveScreen(screen),
                    },
                  ]"
                  :style="
                    regionChromeVars(
                      configStore.touchControlSize,
                      themesStore.activeShape.textScale ?? 1
                    )
                  "
                  :inert="!isScreenInteractive(screen) || undefined"
                  :aria-hidden="!isScreenInteractive(screen) || undefined"
                >
                  <template v-for="elementType in layoutOrderFor(screen)" :key="elementType">
                    <!-- Dashboard Region -->
                    <div
                      v-if="isRegionElement(elementType)"
                      class="dashboard-region-section"
                      :class="{
                        'dashboard-region-section--lit': isLitSection(screen, elementType),
                      }"
                      :style="getRegionStyle(screen, elementType)"
                    >
                      <DashboardRegion
                        :region="getRegionForElement(screen, elementType)"
                        :path="regionPath(screen, elementType)"
                        :photo-rotation-interval="configStore.photoRotationInterval"
                        :parent-direction="layoutDirectionFor(screen)"
                        :active-region-id="activeRegionStore.getActiveRegionId(screen)"
                        :light-active="lightActive && isActiveScreen(screen)"
                        :controls-visible="configStore.shouldShowUI"
                        :dim-others="configStore.focusLightDimOthers && configStore.regionsLocked"
                        @focus-region="onFocusRegion"
                      />
                    </div>

                    <!-- Horizontal between bar (regions stacked vertically) -->
                    <ClockBarHorizontal
                      v-else-if="elementType === 'horizontalBarBetween'"
                      position="between"
                      :show-in-non-kiosk="true"
                      :show-in-kiosk="configStore.effectiveClockBarShowInKiosk"
                      :enabled="true"
                    />

                    <!-- Vertical between bar (regions side by side) -->
                    <ClockBarVertical
                      v-else-if="elementType === 'verticalBarBetween'"
                      position="between"
                      :show-in-non-kiosk="true"
                      :show-in-kiosk="configStore.effectiveClockBarShowInKiosk"
                      :enabled="true"
                    />
                  </template>

                  <template v-if="isActiveScreen(screen)">
                    <!-- CLV-20: one welcome card while every content region is empty -->
                    <SetupWelcomeCard />

                    <!-- Drag-to-resize handles (only when the layout is unlocked) -->
                    <div
                      v-for="handle in resizeHandles"
                      :key="`resizer-${handle.firstIndex}`"
                      class="region-resizer"
                      :class="`region-resizer--${layoutDirection}`"
                      :style="resizerStyle(handle)"
                      role="separator"
                      aria-orientation="vertical"
                      :aria-label="`Drag to resize regions ${handle.firstIndex + 1} and ${handle.firstIndex + 2}`"
                      @pointerdown="startRegionResize(handle.firstIndex, $event)"
                    >
                      <span class="region-resizer__grip" aria-hidden="true" />
                    </div>
                  </template>
                </div>
              </ScreenScope>
            </div>
          </div>

          <!-- Unlocked-layout banner: clear status + one-tap re-lock -->
          <div v-if="!configStore.regionsLocked" class="layout-unlock-banner" role="status">
            <span class="layout-unlock-banner__text"
              >Layout unlocked — drag the dividers to resize</span
            >
            <Button
              class="layout-unlock-banner__lock"
              variant="primary"
              size="sm"
              @click="lockLayout"
            >
              Lock
            </Button>
          </div>

          <!-- Horizontal Clock Bar at Bottom -->
          <ClockBarHorizontal
            v-if="showHorizontalBarBottom"
            position="bottom"
            :show-in-non-kiosk="true"
            :show-in-kiosk="configStore.effectiveClockBarShowInKiosk"
            :enabled="true"
          />
        </div>

        <ClockBarVertical
          v-if="showVerticalBarRight"
          position="right"
          :show-in-non-kiosk="true"
          :show-in-kiosk="configStore.effectiveClockBarShowInKiosk"
          :enabled="true"
        />
      </div>
    </div>
  </LayoutManager>
</template>

<script setup>
import {
  onMounted,
  onUnmounted,
  onBeforeUnmount,
  computed,
  ref,
  watch,
  defineAsyncComponent,
  provide,
} from "vue";
import LayoutManager from "../components/LayoutManager.vue";
import DashboardRegion from "../components/DashboardRegion.vue";
import SetupWelcomeCard from "../components/dashboard/SetupWelcomeCard.vue";
import MinimalUIOverlay from "../components/MinimalUIOverlay.vue";
import ClockBarHorizontal from "../components/ClockBarHorizontal.vue";
import ClockBarVertical from "../components/ClockBarVertical.vue";
import LoadingLight from "../components/LoadingLight.vue";
import Button from "../components/ui/Button.vue";
import ScreenScope from "../components/ScreenScope.vue";
import { readScreenStackOverride, wantsScreenStack } from "../utils/screenStack";
import { getKioskId } from "../utils/kioskId";
import PhoneSettingsButton from "../components/dashboard/PhoneSettingsButton.vue";
import { usePhoneViewport } from "../composables/usePhoneViewport";

const PhotoSlideshow = defineAsyncComponent(() => import("../components/PhotoSlideshow.vue"));
const WebServiceViewer = defineAsyncComponent(() => import("../components/WebServiceViewer.vue"));
const CalendarView = defineAsyncComponent(() => import("../components/CalendarView.vue"));
import { regionChromeVars } from "@/styles/regionChromeScale";
import { useConfigStore } from "../stores/config";
import { useThemesStore } from "../stores/themes";
import { useModeStore } from "../stores/mode";
import { useActiveRegionStore } from "../stores/activeRegion";
import { useFirstLoadLight } from "../composables/useFirstLoadLight";
import { useRoute } from "vue-router";
import { useKeyboardActions } from "../composables/useKeyboardActions";
import { useFocusLight } from "../composables/useFocusLight";
import { useHotCornerReveal } from "../composables/useHotCornerReveal";
import { useSetupPrompt } from "../composables/useSetupPrompt";
import {
  getActiveDashboardScreen,
  getClockBarPlacementGap,
  getGlobalClockBarSettings,
  getLayoutDirection,
  getNodeAtPath,
  getRegionAxisStyle,
  getLeafRegions,
  normalizeDashboardScreens,
  applyDragSizesById,
  resizeAdjacentRegions,
  resolveClockBarForScreen,
} from "../utils/layout";

const configStore = useConfigStore();
const themesStore = useThemesStore();
const activeRegionStore = useActiveRegionStore();
const phone = usePhoneViewport();

// Press-and-hold in the reveal corner shows the UI while it's hidden. Runs at
// the window level so the corner visual stays pointer-events:none and content
// taps pass straight through. See calvin-arv.
useHotCornerReveal(configStore);
const modeStore = useModeStore();
const route = useRoute();

// First load after a page load lights the app frame until the dashboard has
// content. Region and plugin fetches report themselves (CLV-115).
const firstLoadLight = useFirstLoadLight();
const { focusRegion } = useKeyboardActions();

let configPollInterval = null;

const layoutDirectionFor = screen => getLayoutDirection(screen?.layout, configStore.orientation);
const layoutDirection = computed(() => layoutDirectionFor(activeScreen.value));

const mainLayoutClassFor = screen =>
  `layout-${configStore.orientation} layout-direction-${layoutDirectionFor(screen)}`;
const mainLayoutClass = computed(() => mainLayoutClassFor(activeScreen.value));

const barVisible = computed(
  () => configStore.shouldShowUI || configStore.effectiveClockBarShowInKiosk
);

const dashboardScreens = computed(() => configStore.effectiveDashboardScreens);
const activeScreen = computed(() => getActiveDashboardScreen(dashboardScreens.value));

// Screen stack (utils/screenStack.js): on when this kiosk's "Faster page
// switching" setting is on. Editing the layout always works on the single active
// screen, so the stack is off while unlocked.
const screenStackOverride = readScreenStackOverride();
const isStacked = computed(
  () =>
    wantsScreenStack({
      kioskId: getKioskId(),
      keepScreensReady: configStore.keepScreensReady,
      override: screenStackOverride,
    }) && configStore.regionsLocked
);
const renderedScreens = computed(() => {
  if (!isStacked.value) return activeScreen.value ? [activeScreen.value] : [];
  return normalizeDashboardScreens(dashboardScreens.value).screens;
});
const isActiveScreen = screen => screen?.id === activeScreen.value?.id;
// A screen only takes input while it is the active one and no fullscreen view
// covers the stack.
const isScreenInteractive = screen => isActiveScreen(screen) && !modeStore.isFullscreen;
// Focus/tap moves the session bookmark only; the persisted screen config is
// written by the editor, not by every interaction.
const activeRegionId = computed(() => activeRegionStore.getActiveRegionId(activeScreen.value));

// CLV-20: the ordered content regions of the active screen drive the single
// setup prompt. EmptyState instances report which of them are setup-empty.
const setupPrompt = useSetupPrompt();
const setupContentRegions = computed(() =>
  getLeafRegions(activeScreen.value?.layout)
    .filter(region => ["calendar", "photos", "service"].includes(region.kind))
    .map(region => ({ key: region.id, kind: region.kind }))
);

// A screen change resets the prompt; give the async region components time to
// mount and report before treating an empty report list as "all configured".
let settleTimer = null;
const settleSetupPrompt = () => {
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => setupPrompt.markSettled(), 600);
};
watch(
  setupContentRegions,
  regions => {
    setupPrompt.setContentRegions(regions);
    settleSetupPrompt();
  },
  { immediate: true }
);

// Fullscreen swaps the dashboard view out (v-if in the template), so its
// regions stop reporting for a while. Do not mistake that for configuration.
watch(
  () => modeStore.isFullscreen,
  isFullscreen => {
    if (isFullscreen) {
      setupPrompt.detach();
      if (settleTimer) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
    } else {
      settleSetupPrompt();
    }
  }
);

const clockBarFor = screen =>
  resolveClockBarForScreen(
    screen,
    getGlobalClockBarSettings({
      clockBarMode: configStore.clockBarMode,
      clockBarPosition: configStore.clockBarPosition,
    })
  );
const effectiveClockBar = computed(() => clockBarFor(activeScreen.value));

const clockBarActive = computed(() => effectiveClockBar.value.enabled && barVisible.value);
const isHorizontalMode = computed(() => effectiveClockBar.value.mode === "horizontal");
const isVerticalMode = computed(() => effectiveClockBar.value.mode === "vertical");
const clockBarPosition = computed(() => effectiveClockBar.value.position);
const clockBarPlacementGapFor = screen =>
  getClockBarPlacementGap(clockBarFor(screen).position, screen?.layout?.regions?.length || 0);
const clockBarPlacementGap = computed(() => clockBarPlacementGapFor(activeScreen.value));

const showHorizontalBarTop = computed(
  () => clockBarActive.value && isHorizontalMode.value && clockBarPosition.value === "top"
);

const showHorizontalBarBottom = computed(
  () => clockBarActive.value && isHorizontalMode.value && clockBarPosition.value === "bottom"
);

// A bottom bar sits one flex gap below the view cell, which would show as a
// strip under a fullscreen photo (and the photo frame).
const photosOverBarGap = computed(
  () => showHorizontalBarBottom.value && modeStore.fullscreenMode === modeStore.MODES.PHOTOS
);

// Between-bar orientation follows the layout direction (perpendicular to the
// region flow), not the user-selected mode. So a 'between' position renders as
// a horizontal strip when regions stack and a vertical strip when they sit
// side by side, regardless of whether the user picked horizontal or vertical
// mode for the perimeter case.
const betweenClockBarElementFor = screen =>
  clockBarFor(screen).enabled && barVisible.value && clockBarPlacementGapFor(screen) !== null
    ? layoutDirectionFor(screen) === "row"
      ? "verticalBarBetween"
      : "horizontalBarBetween"
    : null;

const showVerticalBarLeft = computed(
  () => clockBarActive.value && isVerticalMode.value && clockBarPosition.value === "left"
);

const showVerticalBarRight = computed(
  () => clockBarActive.value && isVerticalMode.value && clockBarPosition.value === "right"
);

// Computed layout order - determines the order elements should be rendered
const layoutOrderFor = screen => {
  const regionElements = screen.layout.regions.map(region => `region:${region.id}`);
  if (regionElements.length <= 1) return regionElements;

  const placedBetween = clockBarPlacementGapFor(screen);
  const betweenElement = betweenClockBarElementFor(screen);
  const elements = [];
  regionElements.forEach((regionElement, index) => {
    if (index > 0 && index - 1 === placedBetween) {
      if (betweenElement) elements.push(betweenElement);
    }
    elements.push(regionElement);
  });
  return elements;
};

const isRegionElement = elementType => elementType.startsWith("region:");

const getRegionForElement = (screen, elementType) => {
  const regionId = elementType.replace("region:", "");
  return screen.layout.regions.find(region => region.id === regionId);
};

const regionPath = (screen, elementType) => {
  const regionId = elementType.replace("region:", "");
  const idx = screen.layout.regions.findIndex(r => r.id === regionId);
  return idx >= 0 ? [idx] : [];
};

const getRegionStyle = (screen, elementType) => {
  const region = getRegionForElement(screen, elementType);
  // During a live drag, override sizes from dragSizes for instant feedback
  // without persisting on every pointer move.
  const override = region && dragSizes.value ? dragSizes.value[region.id] : undefined;
  const sized = override != null ? { ...region, size: override } : region;
  return getRegionAxisStyle(sized, layoutDirectionFor(screen));
};

// ── Drag-to-resize regions (top-level and nested) (calvin-fou) ──────────────
const dashboardViewEl = ref(null);
const setDashboardViewEl = (screen, el) => {
  if (isActiveScreen(screen)) dashboardViewEl.value = el;
};
const dragSizes = ref(null); // { [regionId]: size } live override while dragging
let resizeState = null; // { containerPath, firstIndex, rect, direction }

// Provide the resize context so nested DashboardRegion components can
// render their own handles and report drag-start events.
provide("dashboardResize", {
  dragSizes,
  regionsLocked: computed(() => configStore.regionsLocked),
  start: startNestedResize,
});

// One handle per divider between adjacent top-level regions, skipping the
// divider occupied by a between-clock-bar. Positioned by cumulative size %.
const resizeHandles = computed(() => {
  if (configStore.regionsLocked) return [];
  const regions = activeScreen.value?.layout?.regions || [];
  if (regions.length < 2) return [];
  const betweenGap = clockBarPlacementGap.value;
  const sizeOf = region => (dragSizes.value?.[region.id] ?? region.size) || 0;
  const handles = [];
  let cumulative = 0;
  for (let i = 0; i < regions.length - 1; i++) {
    cumulative += sizeOf(regions[i]);
    if (betweenGap !== null && i === betweenGap) continue; // a bar sits here
    handles.push({ firstIndex: i, position: cumulative });
  }
  return handles;
});

const resizerStyle = handle =>
  layoutDirection.value === "column"
    ? { top: `${handle.position}%` }
    : { left: `${handle.position}%` };

// Generalised drag handler: works for any container in the layout tree.
// containerPath=[] → top-level regions; else → split.regions of the node at that path.
// containerEl is the DOM element whose bounding rect defines the drag coordinate space.
function startNestedResize(containerPath, firstIndex, containerEl, direction) {
  if (configStore.regionsLocked || !containerEl) return;
  resizeState = {
    containerPath,
    firstIndex,
    rect: containerEl.getBoundingClientRect(),
    direction,
  };
  window.addEventListener("pointermove", onNestedResizeMove);
  window.addEventListener("pointerup", stopNestedResize, { once: true });
}

const onNestedResizeMove = event => {
  if (!resizeState) return;
  const { containerPath, firstIndex, rect, direction } = resizeState;
  const isColumn = direction === "column";
  const offset = isColumn ? event.clientY - rect.top : event.clientX - rect.left;
  const axis = isColumn ? rect.height : rect.width;
  if (axis <= 0) return;
  const layout = activeScreen.value.layout;
  const container =
    containerPath.length === 0
      ? layout.regions
      : (getNodeAtPath(layout, containerPath)?.split?.regions ?? []);
  const before = container
    .slice(0, firstIndex)
    .reduce((s, r) => s + (Number(dragSizes.value?.[r.id] ?? r.size) || 0), 0);
  const nextFirstSize = (offset / axis) * 100 - before;
  const resized = resizeAdjacentRegions(container, firstIndex, nextFirstSize);
  const map = { ...(dragSizes.value || {}) };
  resized.forEach(r => {
    map[r.id] = r.size;
  });
  dragSizes.value = map;
};

const commitRegionSizes = sizes => {
  // WRITE must be based on the RAW full catalog (configStore.dashboardScreens), not
  // the filtered effective set (dashboardScreens.value). In kiosk mode the effective
  // set only contains the screens this kiosk can see; posting it to /api/config would
  // silently delete every other screen from the global catalog (data loss).
  const fullCatalog = normalizeDashboardScreens(configStore.dashboardScreens);
  const activeId = activeScreen.value?.id;
  const next = {
    ...fullCatalog,
    screens: fullCatalog.screens.map(screen =>
      screen.id !== activeId
        ? screen
        : {
            ...screen,
            // applyDragSizesById walks the entire layout tree and patches any node
            // whose id appears in `sizes`, so it works for both top-level and nested
            // regions without separate code paths.
            layout: applyDragSizesById(screen.layout, sizes),
          }
    ),
  };
  return configStore.updateConfig({ dashboardScreens: normalizeDashboardScreens(next) });
};

const stopNestedResize = () => {
  window.removeEventListener("pointermove", onNestedResizeMove);
  const sizes = dragSizes.value;
  resizeState = null;
  if (!sizes) {
    dragSizes.value = null;
    return;
  }
  // Keep the live override applied until the persisted config reflects the new
  // sizes, then clear it. Clearing first would render one frame at the old
  // committed size before the update lands — a visible snap-back on drop.
  commitRegionSizes(sizes)
    .catch(() => {}) // updateConfig already logs; keep the override-clear unconditional
    .finally(() => {
      dragSizes.value = null;
    });
};

// Backward-compat aliases so the template's @pointerdown still works.
const startRegionResize = (firstIndex, event) => {
  if (configStore.regionsLocked) return;
  event.preventDefault();
  event.stopPropagation();
  const el = dashboardViewEl.value;
  if (!el) return;
  startNestedResize([], firstIndex, el, layoutDirection.value);
};

const lockLayout = () => {
  configStore.updateConfig({ regionsLocked: true });
};

// 'interaction' follows touch/key/remote input and fades after a short idle,
// independent of hide controls (calvin-3xz9). 'always' and 'off' are unchanged.
const { lightActive } = useFocusLight(configStore);

const onFocusRegion = regionId => {
  // Focusing a region (for the focus-light / touch nav) must not bring the
  // chrome back while the UI is hidden — the hot corner is the deliberate
  // reveal. Only tap-anywhere opt-in re-shows the UI on a content tap.
  if (
    configStore.effectiveTapAnywhereReveal &&
    typeof configStore.showUITemporarily === "function"
  ) {
    configStore.showUITemporarily(60);
  }
  focusRegion(regionId);
};

// A region (section) is "lit" when the focus-light is active and it contains
// the active leaf. The lit section is raised above its siblings so its glow
// isn't clipped by a later-painted neighbour.
const regionContainsLeaf = (region, leafId) => {
  if (!region || !leafId) return false;
  if (!region.split) return region.id === leafId;
  return region.split.regions.some(sub => regionContainsLeaf(sub, leafId));
};
const isLitSection = (screen, elementType) => {
  if (!lightActive.value || !isActiveScreen(screen)) return false;
  return regionContainsLeaf(getRegionForElement(screen, elementType), activeRegionId.value);
};

const startConfigPolling = () => {
  // Clear existing interval if any
  if (configPollInterval) {
    clearInterval(configPollInterval);
    configPollInterval = null;
  }

  // Get polling interval from config (convert seconds to milliseconds)
  const intervalMs = configStore.configPollInterval * 1000;

  // Set up polling for config updates
  // This allows changes made from another device to appear on the Pi's display
  configPollInterval = setInterval(async () => {
    try {
      await configStore.fetchConfig();
    } catch (error) {
      console.error("Failed to fetch config updates:", error);
    }
  }, intervalMs);
};

// Watch for changes to configPollInterval and restart polling
watch(
  () => configStore.configPollInterval,
  () => {
    startConfigPolling();
  }
);

// Watch for route changes to reload config when returning from settings
watch(
  () => route.path,
  async newPath => {
    if (newPath === "/") {
      // Reload config when returning to dashboard
      await configStore.fetchConfig();
      // Restore previous mode if returning from settings
      modeStore.returnFromSettings();
    }
  }
);

onMounted(async () => {
  await configStore.fetchConfig();
  firstLoadLight.contentReady();
  startConfigPolling();
  settleSetupPrompt();
});

onBeforeUnmount(() => {
  // Children clear their setup reports while unmounting; do not read that as
  // "everything got configured" and drop the per-device dismissal.
  setupPrompt.detach();
});

onUnmounted(() => {
  if (configPollInterval) {
    clearInterval(configPollInterval);
    configPollInterval = null;
  }
  if (settleTimer) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
  // Drop any in-flight drag listeners and re-lock the layout on the way out so
  // it never stays editable behind the user's back.
  window.removeEventListener("pointermove", onNestedResizeMove);
  if (!configStore.regionsLocked) {
    configStore.updateConfig({ regionsLocked: true });
  }
});
</script>

<style scoped>
.dashboard {
  width: 100%;
  height: calc(100vh - var(--pairing-strip-h, 0px));
  display: flex;
  flex-direction: column;
  padding: 0;
  gap: 0;
  background: var(--bg-0);
}

.dashboard-stage {
  flex: 1;
  display: flex;
  flex-direction: row;
  min-height: 0;
  min-width: 0;
  /* Its own layer (--z-raised) under the perimeter clock bars (--z-sticky), so
     a focused region's glow stays inside the stage and the bars stay on top. */
  position: relative;
  z-index: var(--z-raised);
}

.dashboard-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--gap-4);
  min-height: 0;
  min-width: 0;
  /* Same rationale one level down: under the vertical (left/right) bars. */
  position: relative;
  z-index: var(--z-raised);
}

.mode-content {
  width: 100%;
  flex: 1 1 auto;
  display: flex;
  gap: var(--gap-2);
  min-height: 0;
  min-width: 0;
}

/* One cell holds the screens and, over them, a fullscreen view. It takes the
   space the bottom clock bar leaves, so opening a fullscreen view never
   resizes the screens: before, the fullscreen view was a sibling of the stack
   in `.dashboard-main` and the stack moved to `position: absolute; inset: 0`
   over the clock bar, which made it taller and re-laid out every screen. */
.dashboard-view-cell {
  flex: 1 1 auto;
  display: flex;
  min-height: 0;
  min-width: 0;
  position: relative;
}

/* The fullscreen view is an absolute overlay on the cell. The stack is
   positioned as well and comes later in the DOM, so the overlay needs a layer
   of its own (`--z-raised`, local to `.dashboard-main`) to paint, and take
   input, above it. */
.fullscreen-mode {
  position: absolute;
  inset: 0;
  z-index: var(--z-raised);
}

/* Reaches down over `.dashboard-main`'s gap to the bottom clock bar. Only the
   overlay grows: the cell, and the screens in it, keep their size. */
.fullscreen-mode--over-bar-gap {
  bottom: calc(-1 * var(--gap-4));
}

/* Holds the dashboard view(s). With the screen stack off it holds one view and
   lays out exactly like the view did on its own. */
.screen-stack {
  flex: 1 1 auto;
  display: flex;
  min-height: 0;
  min-width: 0;
  position: relative;
}

/* Stacked: every screen fills the same box. Three classes on purpose:
   `.mode-content.dashboard-view` below also sets position, so 0,2,0 here would
   lose to it and leave both screens in normal flow side by side. */
.screen-stack--stacked > .mode-content.dashboard-view {
  position: absolute;
  inset: 0;
}

/* Containment is only for hidden screens, where it keeps their updates from
   invalidating the visible one. On the active screen it would make the screen
   the containing block for `position: fixed` descendants and clip them, so a
   region dialog (EventDetailPanel, DialogScrim) would centre on and be cut off
   by the dashboard box instead of covering the viewport. */
.screen-stack--stacked > .mode-content.dashboard-view:not(.is-active-screen) {
  contain: layout paint;
}

/* While a fullscreen view is open, the stack stays mounted and laid out under
   it: same box (it keeps its place in the cell's flow), no paint, no input.
   `display: none` would drop every screen's boxes, so a kiosk wake (photo
   frame -> dashboard) would have to restyle and lay out all N screens again.
   The fullscreen view covers the stack because `.fullscreen-mode` overlays the
   cell with a z-index above it, not because it is opaque. */
.screen-stack--under-fullscreen {
  pointer-events: none;
}
.screen-stack--under-fullscreen > .dashboard-view {
  pointer-events: none;
}
/* Every screen is unpainted, the active one included. */
.screen-stack--under-fullscreen.screen-stack--stacked > .dashboard-view {
  visibility: hidden;
}

/* Hidden screens stay mounted but are not painted. */
.screen-stack--stacked > .dashboard-view:not(.is-active-screen) {
  visibility: hidden;
  pointer-events: none;
}

/* Inset the region grid from the screen edges so each panel "floats" with
   equal clearance on all sides (edge padding ≈ half the inter-panel gap),
   giving the focus-light room to glow uniformly around the whole region. */
.mode-content.dashboard-view {
  padding: var(--gap-2);
  position: relative; /* anchor the absolute drag-resize handles */
}

/* When unlocked, reserve room at the bottom so the fixed .layout-unlock-banner
   (a centered pill at bottom: 1rem) doesn't occlude the bottom region's label. */
.mode-content.dashboard-view.dashboard-view--unlocked {
  padding-bottom: calc(var(--gap-8) * 2 + var(--gap-2));
}

.mode-content.dashboard-view.layout-portrait {
  flex-direction: column; /* Portrait: stack calendar and secondary vertically */
}

.mode-content.dashboard-view.layout-landscape {
  flex-direction: row; /* Landscape: side by side */
}

/* Direction overrides — when the user explicitly picks a direction,
 * it takes precedence over the orientation default. */
.mode-content.dashboard-view.layout-direction-row {
  flex-direction: row;
}

.mode-content.dashboard-view.layout-direction-column {
  flex-direction: column;
}

/* Clock bar positioning is now handled via inline styles using computed order values */
/* This makes the layout more maintainable and less dependent on CSS specificity */

.mode-content.photos-mode,
.mode-content.web-services-mode {
  gap: 0;
}

/* ── Drag-to-resize handles (calvin-fou) ─────────────────────────────────── */
.region-resizer {
  position: absolute;
  z-index: var(--z-raised); /* above lit regions so the grip is always grabbable */
  display: flex;
  align-items: center;
  justify-content: center;
  touch-action: none; /* let pointer events drive the drag on touch screens */
}
.region-resizer--row {
  top: 0;
  bottom: 0;
  width: 28px;
  transform: translateX(-50%);
  cursor: col-resize;
}
.region-resizer--column {
  left: 0;
  right: 0;
  height: 28px;
  transform: translateY(-50%);
  cursor: row-resize;
}
.region-resizer__grip {
  background: var(--focus);
  border: 1px solid var(--focus-edge);
  border-radius: var(--radius-round);
  box-shadow: 0 0 0 3px var(--focus-glow);
}
.region-resizer--row .region-resizer__grip {
  width: 6px;
  height: 54px;
  max-height: 60%;
}
.region-resizer--column .region-resizer__grip {
  height: 6px;
  width: 54px;
  max-width: 60%;
}
.region-resizer:hover .region-resizer__grip,
.region-resizer:active .region-resizer__grip {
  background: var(--focus);
  box-shadow: 0 0 0 5px var(--focus-glow);
}

/* Unlocked-layout banner */
.layout-unlock-banner {
  position: fixed;
  left: 50%;
  bottom: calc(var(--gap-4) + var(--pairing-strip-h, 0px));
  transform: translateX(-50%);
  z-index: var(--z-dialog);
  display: flex;
  align-items: center;
  gap: var(--gap-3);
  padding: var(--gap-2) var(--gap-2) var(--gap-2) var(--gap-4);
  background: var(--bg-1);
  border: 1px solid var(--focus-edge);
  border-radius: var(--radius-round);
  box-shadow: var(--elev-1);
  font-family: var(--font-ui);
}
.layout-unlock-banner__text {
  font-size: var(--text-meta);
  color: var(--ink);
  white-space: nowrap;
}

.photos-mode,
.web-services-mode {
  width: 100%;
  height: 100%;
}

.dashboard-region-section {
  min-width: 0;
  min-height: 0;
  width: 100%;
  max-width: 100%;
  /* shrink to fit the padded container so both panels keep their margin
     (flex-shrink:0 caused the trailing panel to overflow past the edge) */
  flex-shrink: 1;
  border-radius: 0;
  /* visible so the focused panel's neon box-shadow can bloom into the gap.
     Panel content is still clipped by the panel's own overflow:hidden. */
  overflow: visible;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  position: relative;
  isolation: isolate;
}
/* Raise the focused region so its glow paints over the neighbouring panels
   instead of being clipped by a later-painted sibling. */
.dashboard-region-section--lit {
  z-index: var(--z-raised);
}
</style>
