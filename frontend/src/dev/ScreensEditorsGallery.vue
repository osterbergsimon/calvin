<!-- Dev-only: /ui-gallery.html?section=screens. Every editor of the Screens
     category (components/settings/categories/screens/) in its states, with
     fixed data and no backend. -->
<template>
  <div
    class="screens-gallery"
    :class="{ dark: preset.dark }"
    :style="preset.vars"
    :data-theme="'calvin'"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="screens-editors-gallery"
  >
    <h1 class="screens-gallery__title">Calvin Screens editors</h1>
    <section
      v-for="item in ENTRIES"
      :key="item.label"
      class="screens-gallery__entry"
      :data-test="`gallery-screens-${item.id}`"
    >
      <h2 class="screens-gallery__label">{{ item.label }}</h2>
      <ScreensLayout :detail="!item.list" :narrow="!item.list">
        <template #list>
          <component :is="item.component" v-if="item.list" v-bind="item.props" />
        </template>
        <component :is="item.component" v-if="!item.list" v-bind="item.props" />
      </ScreensLayout>
    </section>
  </div>
</template>

<script setup>
import { markRaw, onMounted } from "vue";
import api from "@/services/api";
import ScreensLayout from "@/components/settings/shared/ScreensLayout.vue";
import ScreenBehaviourSection from "@/components/settings/categories/screens/ScreenBehaviourSection.vue";
import ScreenControlsSection from "@/components/settings/categories/screens/ScreenControlsSection.vue";
import ScreenDisplaySection from "@/components/settings/categories/screens/ScreenDisplaySection.vue";
import ScreenEffectsSection from "@/components/settings/categories/screens/ScreenEffectsSection.vue";
import ScreenList from "@/components/settings/categories/screens/ScreenList.vue";
import { isOnline } from "@/components/settings/categories/screens/screenStatus";
import ScreenLookSection from "@/components/settings/categories/screens/ScreenLookSection.vue";
import ScreenNameSection from "@/components/settings/categories/screens/ScreenNameSection.vue";
import ScreenOverrideFooter from "@/components/settings/categories/screens/ScreenOverrideFooter.vue";
import ScreenPagesSection from "@/components/settings/categories/screens/ScreenPagesSection.vue";
import ScreenPairingForm from "@/components/settings/categories/screens/ScreenPairingForm.vue";
import ScreenPairingSection from "@/components/settings/categories/screens/ScreenPairingSection.vue";
import ScreenPowerSection from "@/components/settings/categories/screens/ScreenPowerSection.vue";
import ScreenRemoteSection from "@/components/settings/categories/screens/ScreenRemoteSection.vue";
import ScreenRemoveSection from "@/components/settings/categories/screens/ScreenRemoveSection.vue";
import ScreenSoftwareSection from "@/components/settings/categories/screens/ScreenSoftwareSection.vue";
import ScreenTouchSection from "@/components/settings/categories/screens/ScreenTouchSection.vue";
import { galleryTheme } from "./galleryThemes.js";

// The theme picker asks for installed themes; answer here so nothing leaves.
api.defaults.adapter = async config => ({
  data: { plugins: [] },
  status: 200,
  statusText: "OK",
  headers: {},
  config,
});

const params = new URLSearchParams(window.location.search);
const mode =
  params.get("mode") ??
  params.get("theme") ??
  (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light");
const preset = galleryTheme("calvin", mode);

// A fixed clock: the same page every time.
const NOW = Date.parse("2026-11-04T12:00:00Z");
const AVAILABLE = "e4f5a6b7c8d9e0f1";
const page = (id, name) => ({
  id,
  name,
  layout: { version: 1, direction: "row", regions: [{ id: "r1", kind: "calendar", size: 100 }] },
});
const config = {
  orientation: "landscape",
  timezone: "UTC",
  dashboardScreens: {
    version: 2,
    activeScreenId: "home",
    screens: [page("home", "Home"), page("photos", "Photos from the summer house and the garden")],
  },
};
const kiosk = (over = {}) => ({
  id: "hallway",
  hostname: "hallway-pi",
  lastSeen: new Date(NOW - 20000).toISOString(),
  lastAppliedVersion: "1",
  agentVersion: "a1b2c3d4e5f6a7b8",
  agentPairs: true,
  paired: true,
  pairedAt: new Date(NOW - 10 * 86400000).toISOString(),
  agentUpdateStatus: "ok",
  agentUpdateRequested: false,
  displayStack: "labwc",
  overrides: {},
  viewport: { w: 800, h: 480 },
  ...over,
});
const longName = "The screen above the kitchen counter next to the fridge";
const offline = kiosk({
  id: "workshop",
  hostname: "workshop-pi",
  lastSeen: new Date(NOW - 3 * 86400000).toISOString(),
  paired: false,
  pairedAt: null,
});
const note = (text = "", tone = "ok") => ({ text, tone });
const saved = note("Saved. This screen updates within a minute.");
const failed = note("Couldn't change this screen. Try again.", "err");
const noop = async () => true;
const section = props => ({ config, overrides: {}, note: note(), save: noop, ...props });
const power = (over = {}) => ({
  effScreenPower: "schedule",
  effSchedule: [],
  scheduleOverridden: false,
  powerTimeZone: "UTC",
  powerTimeFormat: "24h",
  presenceHidden: false,
  unpairedPower: false,
  commandNow: null,
  desiredOnNow: true,
  busy: false,
  direction: null,
  refresh: noop,
  setScreenNow: noop,
  followSchedule: noop,
  ...over,
});
// The page owns the online window; the gallery reads it against its fixed clock.
const onlineNow = k => isOnline(k, NOW, 120000);
const powerProps = (over = {}) =>
  section({
    kiosk: kiosk(),
    screenName: "Hallway",
    power: power(),
    nowTick: NOW,
    isOnline: onlineNow,
    ...over,
  });
const listProps = over => ({
  config,
  kiosks: [kiosk(), offline],
  selectedId: "hallway",
  nowTick: NOW,
  isOnline: onlineNow,
  desiredVersions: { workshop: "2" },
  availableVersion: AVAILABLE,
  browserSummary: "Same as Default",
  ...over,
});

const entry = (id, state, component, props, list = false) => ({
  id,
  label: `${component.__name} · ${state}`,
  component: markRaw(component),
  props,
  list,
});

const ENTRIES = [
  entry("list", "screens", ScreenList, listProps(), true),
  entry("list", "empty", ScreenList, listProps({ kiosks: [], availableVersion: null }), true),
  entry(
    "list",
    "long name, removed note",
    ScreenList,
    listProps({
      kiosks: [kiosk({ overrides: { displayName: longName } })],
      removedScreenNote: true,
    }),
    true
  ),
  entry("pairing-form", "default", ScreenPairingForm, { config, kiosks: [], nowTick: NOW }, true),
  entry(
    "pairing-form",
    "only paired screens",
    ScreenPairingForm,
    { config: { ...config, kioskPairing: "required" }, kiosks: [], nowTick: NOW },
    true
  ),
  entry("name", "default", ScreenNameSection, section({ kiosk: kiosk() })),
  entry(
    "name",
    "long, error",
    ScreenNameSection,
    section({ kiosk: kiosk(), overrides: { displayName: longName }, note: failed })
  ),
  entry(
    "pages",
    "default",
    ScreenPagesSection,
    section({
      kiosk: kiosk(),
      kiosks: [kiosk()],
      orientation: "landscape",
    })
  ),
  entry(
    "pages",
    "changed, refused",
    ScreenPagesSection,
    section({
      kiosk: kiosk(),
      kiosks: [kiosk()],
      orientation: "portrait",
      overrides: { availableScreens: ["home"] },
      note: note("Pick at least one page.", "err"),
    })
  ),
  entry("look", "default", ScreenLookSection, section({ rowNote: { key: "", text: "" } })),
  entry(
    "look",
    "changed",
    ScreenLookSection,
    section({
      overrides: { themeMode: "dark" },
      rowNote: { key: "themeMode", text: "Hallway will switch on its next check (about 30 s)" },
      note: saved,
    })
  ),
  entry(
    "display",
    "default",
    ScreenDisplaySection,
    section({
      kiosk: kiosk(),
      orientation: "landscape",
    })
  ),
  entry(
    "display",
    "changed",
    ScreenDisplaySection,
    section({
      kiosk: kiosk(),
      orientation: "portrait",
      overrides: { orientation: "portrait", orientationFlipped: true },
      note: saved,
    })
  ),
  entry("effects", "default", ScreenEffectsSection, section()),
  entry(
    "effects",
    "changed",
    ScreenEffectsSection,
    section({
      overrides: { effectsLevel: "full" },
      note: saved,
    })
  ),
  entry("controls", "default", ScreenControlsSection, section()),
  entry(
    "controls",
    "changed, error",
    ScreenControlsSection,
    section({
      overrides: { showUI: false },
      note: failed,
    })
  ),
  entry("power", "schedule", ScreenPowerSection, powerProps()),
  entry(
    "power",
    "external, unpaired, offline",
    ScreenPowerSection,
    powerProps({
      kiosk: offline,
      power: power({ effScreenPower: "external", unpairedPower: true }),
    })
  ),
  entry(
    "power",
    "turning off",
    ScreenPowerSection,
    powerProps({
      power: power({ busy: true, direction: "off" }),
      note: saved,
    })
  ),
  entry(
    "power",
    "always on, sign-in needed",
    ScreenPowerSection,
    powerProps({
      power: power({ effScreenPower: "always_on", presenceHidden: true }),
      note: failed,
    })
  ),
  entry("touch", "default", ScreenTouchSection, section()),
  entry(
    "touch",
    "changed",
    ScreenTouchSection,
    section({
      overrides: { touchControls: "on", onScreenKeyboard: "off" },
      note: saved,
    })
  ),
  entry("remote", "default", ScreenRemoteSection, section()),
  entry("remote", "saved", ScreenRemoteSection, section({ note: saved })),
  entry("behaviour", "default", ScreenBehaviourSection, section()),
  entry(
    "behaviour",
    "changed",
    ScreenBehaviourSection,
    section({
      overrides: { photoFrameEnabled: true },
      note: saved,
    })
  ),
  entry("pairing", "paired", ScreenPairingSection, {
    config,
    kiosk: kiosk(),
    nowTick: NOW,
    note: note(),
  }),
  entry("pairing", "unpairing", ScreenPairingSection, {
    config,
    kiosk: kiosk(),
    nowTick: NOW,
    busy: true,
    note: note(),
  }),
  entry("pairing", "not paired, required", ScreenPairingSection, {
    config: { ...config, kioskPairing: "required" },
    kiosk: offline,
    nowTick: NOW,
    note: note("Workshop is unpaired. It shows a new code within a minute.", "neutral"),
  }),
  entry("pairing", "needs update", ScreenPairingSection, {
    config,
    kiosk: kiosk({ paired: false, agentPairs: false, agentUpdateRequested: true }),
    nowTick: NOW,
    note: note(),
  }),
  entry("software", "update available", ScreenSoftwareSection, {
    kiosk: kiosk(),
    availableVersion: AVAILABLE,
    showStack: true,
  }),
  entry("software", "update failed", ScreenSoftwareSection, {
    kiosk: kiosk({ agentUpdateStatus: "error" }),
    availableVersion: AVAILABLE,
  }),
  entry("software", "skips the version on offer", ScreenSoftwareSection, {
    kiosk: kiosk({
      agentUpdateStatus: "error",
      agentUpdateMessage: "rolled back to previous version",
      agentFailedVersion: AVAILABLE,
    }),
    availableVersion: AVAILABLE,
  }),
  entry("software", "trusts another server's key", ScreenSoftwareSection, {
    kiosk: kiosk({ serverKey: "other" }),
    availableVersion: AVAILABLE,
  }),
  entry("software", "browser only", ScreenSoftwareSection, {
    kiosk: kiosk({ agentVersion: null }),
  }),
  entry("remove", "default", ScreenRemoveSection, { note: note() }),
  entry("remove", "blocked, failed", ScreenRemoveSection, {
    blockedReason: "A display check is running on this screen. Stop it first.",
    note: note("Couldn't remove Hallway. Try again.", "err"),
  }),
  entry("footer", "differs", ScreenOverrideFooter, { count: 3, note: note() }),
  entry("footer", "saved", ScreenOverrideFooter, {
    count: 1,
    note: note("Saved. This screen follows the default again."),
  }),
];

onMounted(() => {
  document.body.setAttribute("data-gallery-ready", "");
});
</script>

<style scoped>
.screens-gallery {
  display: grid;
  /* The root spans the window so dark theme paints the margins too. */
  grid-template-columns: minmax(0, 43rem);
  justify-content: center;
  align-content: start;
  gap: var(--gap-section);
  min-height: 100vh;
  padding: var(--gap-4);
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.screens-gallery__title {
  font-family: var(--font-display);
  font-size: var(--text-display);
}

.screens-gallery__label {
  font-size: var(--text-meta);
  color: var(--ink-2);
}
</style>
