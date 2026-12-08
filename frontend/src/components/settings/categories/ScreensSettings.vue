<!-- frontend/src/components/settings/categories/ScreensSettings.vue -->
<template>
  <ScreensLayout :detail="Boolean(selection)" :narrow="narrow" data-test="screens-category">
    <template #list>
      <div data-test="screens-list">
        <ScreenList
          :is-online="isOnline"
          v-model:add-open="addOpen"
          :config="config"
          :kiosks="kiosks"
          :kiosk-id="kioskId"
          :selected-id="selectedId"
          :default-open="defaultOpen"
          :browser-open="browserOpen"
          :phone-nav-on="phoneNavOn"
          :now-tick="nowTick"
          :desired-versions="desiredVersions"
          :removed-screen-note="removedScreenNote"
          :available-version="availableVersion"
          :manifest-checking="manifestChecking"
          :browser-summary="browserSummary"
          @check-manifest="checkManifest"
          @open-default="openDefault"
          @open-browser="openBrowser"
          @select="select"
        />
        <ScreenPairingForm
          ref="pairingForm"
          :config="config"
          :kiosks="kiosks"
          :now-tick="nowTick"
          @update:config="patch => emit('update:config', patch)"
          @open-screen="select"
          @confirm="askConfirm"
        />
      </div>
    </template>

    <Button
      v-if="!phoneNavOn"
      variant="link"
      size="sm"
      data-test="screens-back"
      @click="closeDetail"
    >
      ‹ Screens
    </Button>

    <DefaultScreenSettings
      v-if="defaultOpen"
      :config="config"
      @update:config="patch => emit('update:config', patch)"
      @open-screen="select"
    />
    <ThisBrowserSettings v-else-if="browserOpen" :config="config" @changed="refreshBrowserCount" />

    <template v-else-if="selectedKiosk">
      <KioskStatusHeader
        v-if="!phoneSectionOpen"
        :kiosk-id="screenLabel(selectedKiosk)"
        :online="isOnline(selectedKiosk)"
        :last-seen-label="relativeTime(selectedKiosk.lastSeen)"
        :applied-version="selectedKiosk.lastAppliedVersion ?? null"
        :desired-version="desiredVersions[selectedId] ?? null"
        :display-stack="selectedKiosk.displayStack ?? null"
        :agent-version="selectedKiosk.agentVersion ?? null"
        :wifi-power-save="selectedKiosk.wifiPowerSave ?? null"
      />

      <ChangedHereLine v-if="!phoneSectionOpen" :items="changedHereItems" />
      <ScreenSectionIndex :sections="sectionIndex" :trailing="phoneTrailingSections" />

      <ScreenNameSection
        :kiosk="selectedKiosk"
        :overrides="overrides"
        :note="nameMsg"
        :save="saveName"
      />
      <ScreenPagesSection
        :config="config"
        :kiosk="selectedKiosk"
        :kiosks="kiosks"
        :overrides="overrides"
        :orientation="effOrientation"
        :note="pagesMsg"
        :save="savePages"
        @edit-pages="editorOpen = true"
        @reject="refusePages"
      />
      <ScreenLookSection
        :config="config"
        :kiosk="selectedKiosk"
        :overrides="overrides"
        :note="lookMsg"
        :row-note="lookNote"
        :save="saveLook"
      />
      <ScreenDisplaySection
        :config="config"
        :kiosk="selectedKiosk"
        :overrides="overrides"
        :orientation="effOrientation"
        :note="displayMsg"
        :save="saveDisplay"
      />
      <ScreenEffectsSection
        :config="config"
        :overrides="overrides"
        :note="effectsMsg"
        :save="saveEffects"
      />
      <ScreenControlsSection
        :config="config"
        :overrides="overrides"
        :note="controlsMsg"
        :save="saveControls"
      />
      <ScreenPowerSection
        :is-online="isOnline"
        v-model:check-open="checkOpen"
        :config="config"
        :kiosk="selectedKiosk"
        :kiosk-id="kioskId"
        :screen-name="selectedName"
        :overrides="overrides"
        :note="powerMsg"
        :save="savePower"
        :power="power"
        :now-tick="nowTick"
        @pair="goToPairField"
      />
      <ScreenTouchSection
        :config="config"
        :overrides="overrides"
        :note="touchMsg"
        :save="saveTouch"
      />

      <!-- The button-press label is this screen's; how long it stays, the
           bindings and the reboot keys are the same on every screen. -->
      <ScreenRemoteSection
        :config="config"
        :overrides="overrides"
        :note="remoteMsg"
        :save="saveRemote"
        @open-default="openDefaultRemote"
      />
      <ScreenBehaviourSection
        :config="config"
        :overrides="overrides"
        :note="behaviourMsg"
        :save="saveBehaviour"
      />
      <ScreenPairingSection
        ref="pairingSection"
        :config="config"
        :kiosk="selectedKiosk"
        :now-tick="nowTick"
        :busy="unpairBusy"
        :note="unpairResult"
        @unpair="askUnpair"
        @pair="goToPairField"
      />
      <ScreenSoftwareSection
        :kiosk="selectedKiosk"
        :available-version="availableVersion"
        :show-stack="phoneSectionOpen"
      />
      <ScreenRemoveSection
        :blocked-reason="removeBlockedReason"
        :note="removeMsg"
        @remove="askRemove"
      />

      <!-- Page footer: only when this screen differs from Default (§4). -->
      <ScreenOverrideFooter
        v-if="selectedChangedCount > 0"
        :count="selectedChangedCount"
        :note="footerMsg"
        @reset-everything="askResetEverything"
        @use-as-default="askUseAsDefault"
      />

      <ScreenRegionEditor
        :config="config"
        :open="editorOpen"
        :initial-preview-kiosk="selectedId"
        @update:config="patch => emit('update:config', patch)"
        @close="editorOpen = false"
      />
    </template>
  </ScreensLayout>

  <ConfirmModal
    :show="confirm.show"
    :title="confirm.title"
    :message="confirm.message"
    :confirm-text="confirm.confirmText"
    :danger="confirm.danger !== false"
    @confirm="onConfirm"
    @cancel="confirm.show = false"
  />
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, provide, reactive, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { SECTION_FOCUS_INDEX, useSettingsPhoneNav } from "@/composables/useSettingsPhoneNav";
import { useKiosksStore } from "@/stores/kiosks";
import { useAuthStore } from "@/stores/auth";
import { useNotificationsStore } from "@/stores/notifications";
import { useIntervalWhenVisible } from "@/composables/useIntervalWhenVisible";
import { getKioskId } from "@/utils/kioskId";
import { screenLabel } from "@/utils/screenLabel";
import {
  changedSettingCount,
  changedSettingRows,
  formatSettingList,
  useAsDefaultPatch,
  withoutAllOverrides,
  withoutPromotedSettings,
} from "@/utils/screenOverrides";
import Button from "@/components/ui/Button.vue";
import ConfirmModal from "@/components/ui/ConfirmModal.vue";
import KioskStatusHeader from "@/components/settings/shared/KioskStatusHeader.vue";
import ScreenRegionEditor from "@/components/settings/shared/ScreenRegionEditor.vue";
import ScreenSectionIndex from "@/components/settings/shared/ScreenSectionIndex.vue";
import ScreensLayout from "@/components/settings/shared/ScreensLayout.vue";
import ChangedHereLine from "@/components/settings/shared/ChangedHereLine.vue";
import DefaultScreenSettings from "@/components/settings/categories/DefaultScreenSettings.vue";
import ThisBrowserSettings from "@/components/settings/categories/ThisBrowserSettings.vue";
import ScreenBehaviourSection from "./screens/ScreenBehaviourSection.vue";
import ScreenControlsSection from "./screens/ScreenControlsSection.vue";
import ScreenDisplaySection from "./screens/ScreenDisplaySection.vue";
import ScreenEffectsSection from "./screens/ScreenEffectsSection.vue";
import ScreenList from "./screens/ScreenList.vue";
import ScreenLookSection from "./screens/ScreenLookSection.vue";
import ScreenNameSection from "./screens/ScreenNameSection.vue";
import ScreenOverrideFooter from "./screens/ScreenOverrideFooter.vue";
import ScreenPagesSection from "./screens/ScreenPagesSection.vue";
import ScreenPairingForm from "./screens/ScreenPairingForm.vue";
import ScreenPairingSection from "./screens/ScreenPairingSection.vue";
import ScreenPowerSection from "./screens/ScreenPowerSection.vue";
import ScreenRemoteSection from "./screens/ScreenRemoteSection.vue";
import ScreenRemoveSection from "./screens/ScreenRemoveSection.vue";
import ScreenSoftwareSection from "./screens/ScreenSoftwareSection.vue";
import ScreenTouchSection from "./screens/ScreenTouchSection.vue";
import { APPLIED_BY_AGENT, APPLIED_BY_PAGE, OFFLINE_COPY } from "./screens/saveCopy";
import { isOnline as seenWithin, relativeTime as relativeTimeAt } from "./screens/screenStatus";
import { useLookNote } from "./screens/useLookNote";
import { useScreenPower } from "./screens/useScreenPower";
import { scrollBehavior } from "@/utils/scrollIntoViewMotion";
import { flushKioskOverridesQueues, kioskOverridesQueue } from "@/utils/kioskOverridesQueue";
import { friendlyError } from "@/utils/friendlyError";

// A screen heard from within this window shows as online.
const ONLINE_WINDOW_MS = 120000; // 2 minutes

const props = defineProps({
  config: { type: Object, required: true },
  // A ?setting= deep link that lands inside the Default page (§8). The old
  // All-screens destinations keep working: they open Default at that section.
  initialSection: { type: String, default: null },
  // The destination id of that deep link. Section ids alone cannot say which
  // page to open: Default and a screen's own page share them, and the remote's
  // per-screen row (screen-remote) and its shared rows (device-notifications,
  // device-reboot) are all in "device-remote". The destination distinguishes
  // them.
  initialSetting: { type: String, default: null },
});
const emit = defineEmits(["update:config"]);

const store = useKiosksStore();
const auth = useAuthStore();
const notifications = useNotificationsStore();
const kiosks = computed(() => store.kiosks);
// A browser that is itself a set-up screen has no "This browser" card: its
// settings are that screen's.
const kioskId = getKioskId();
const addOpen = ref(false);
const availableVersion = ref(null);
const manifestChecking = ref(true);
const desiredVersions = ref({});
const editorOpen = ref(false);

// --- which page is open ----------------------------------------------------
// null (the list) · "default" · "browser" · a screen id on a kiosk selection.
// A deep link opens a page depending on where its destination lives: the
// per-screen Look, Effects and Controls sections, and the screen's own remote
// row (screen-remote), open the kiosk's own page; everything else opens
// Default, including the remote's shared rows (device-notifications,
// device-reboot), which are the same on every screen and live on Default. On a
// plain browser every destination opens Default. Default calls the remote
// section device-remote while a screen's own page calls it screen-remote, so
// the per-screen row maps to that id on a kiosk.
const INITIAL_PER_SCREEN_SECTIONS = new Set(["screen-look", "screen-effects", "screen-controls"]);
const PER_SCREEN_DESTINATIONS = new Set(["screen-remote"]);
const PER_SCREEN_SECTION_IDS = { "device-remote": "screen-remote" };
const DEFAULT_SECTION_IDS = new Set([
  "layout",
  "device-power",
  "device-keyboard",
  "device-remote",
  "device-behaviour",
  "screen-look",
  "screen-effects",
  "screen-controls",
]);

// The section index under a screen's header uses the same `section-<id>`
// anchors the deep links scroll to (settings-scope §5).
const sectionIndex = [
  { id: "screen-name", label: "Name" },
  { id: "screen-pages", label: "Pages" },
  { id: "screen-look", label: "Look" },
  { id: "screen-display", label: "Display" },
  { id: "screen-effects", label: "Effects & focus" },
  { id: "screen-controls", label: "Controls" },
  { id: "screen-power", label: "Power" },
  { id: "screen-touch", label: "Touch & keyboard" },
  { id: "screen-remote", label: "Remote & keys" },
  { id: "screen-behaviour", label: "Behaviour" },
  { id: "screen-pairing", label: "Pairing" },
  { id: "screen-software", label: "Software" },
];
const initialOwnScreenId =
  kioskId &&
  (INITIAL_PER_SCREEN_SECTIONS.has(props.initialSection) ||
    PER_SCREEN_DESTINATIONS.has(props.initialSetting))
    ? kioskId
    : null;
// On a kiosk the remote rows live under the screen page's own section id.
const initialSectionId =
  (initialOwnScreenId && PER_SCREEN_SECTION_IDS[props.initialSection]) || props.initialSection;
const selection = ref(
  initialOwnScreenId
    ? { kind: "screen", id: initialOwnScreenId }
    : props.initialSection && DEFAULT_SECTION_IDS.has(props.initialSection)
      ? { kind: "default" }
      : null
);
const defaultOpen = computed(() => selection.value?.kind === "default");
const browserOpen = computed(() => selection.value?.kind === "browser");
const selectedId = computed(() => (selection.value?.kind === "screen" ? selection.value.id : null));

// --- phone Settings: the list, a screen and a section are pages ------------
// On a phone the open screen and section live in the URL
// (?screen=default|browser|<kiosk id>&section=<id>, useSettingsPhoneNav.js) so
// the phone's back gesture steps back through them. Elsewhere nothing changes.
const route = useRoute();
const router = useRouter();
const phoneNav = useSettingsPhoneNav();
const phoneNavOn = computed(() => Boolean(phoneNav?.active.value));
const selectionKey = computed(() =>
  !selection.value
    ? null
    : selection.value.kind === "screen"
      ? selection.value.id
      : selection.value.kind
);
const phoneSection = computed(() =>
  phoneNavOn.value && typeof route.query.section === "string" ? route.query.section : null
);
const phoneSectionOpen = computed(() => Boolean(phoneSection.value));
// "This browser" is one short section: it is shown whole.
provide(
  "settingsSectionFocus",
  computed(() => {
    if (!phoneNavOn.value || !selection.value || selection.value.kind === "browser") return null;
    return phoneSection.value || SECTION_FOCUS_INDEX;
  })
);
const phoneTrailingSections = [{ id: "screen-remove", label: "Remove screen", tone: "danger" }];

// The phone top bar names the open page: the screen, then the section.
const PHONE_SECTION_TITLES = {
  "default-pages": "Pages",
  layout: "Display",
  "device-power": "Power",
  "device-keyboard": "Touch & keyboard",
  "device-remote": "Remote & keys",
  "device-behaviour": "Behaviour",
  "screen-remove": "Remove screen",
};
watch(
  [phoneNavOn, selection, phoneSection, () => kiosks.value],
  () => {
    if (!phoneNavOn.value) return;
    const sel = selection.value;
    let screenTitle = "";
    if (sel?.kind === "default") screenTitle = "Default";
    else if (sel?.kind === "browser") screenTitle = "This browser";
    else if (sel?.kind === "screen") {
      const kiosk = kiosks.value.find(k => k.id === sel.id);
      screenTitle = kiosk ? screenLabel(kiosk) : sel.id;
    }
    phoneNav.setTitle("screen", screenTitle);
    const id = phoneSection.value;
    const label = id
      ? (sectionIndex.find(section => section.id === id)?.label ?? PHONE_SECTION_TITLES[id] ?? "")
      : "";
    phoneNav.setTitle("section", label);
  },
  { immediate: true }
);

// Push the page when the person opens one; the route watcher below applies a
// back gesture. `fromRoute` breaks the loop.
function syncScreenToRoute(key, { replace = false } = {}) {
  if (!phoneNavOn.value) return;
  if ((route.query.screen ?? null) === key) return;
  return phoneNav.open({ screen: key }, { replace });
}
// A ?screen= that names no screen (removed, or an old link): once the list has
// loaded, step up to it and say so, instead of a blank page titled with the id.
// `kiosksFresh` means a list arrived that is fresh enough to call a screen
// removed. A cached list may predate the screen, so it can open a known id
// but not deny one, and a failed load says nothing about the id either.
const kiosksFresh = ref(false);
const removedScreenNote = ref(false);
function applyRouteScreen(key) {
  if (key === undefined || key === selectionKey.value) return;
  if (!key) closeDetail({ fromRoute: true });
  else if (key === "default") openDefault({ fromRoute: true });
  else if (key === "browser") openBrowser({ fromRoute: true });
  else if (kiosks.value.some(k => k.id === key)) select(key, { fromRoute: true });
  else if (!kiosksFresh.value)
    return; // wait for a load that can be trusted to know the screen is gone
  else {
    closeDetail({ fromRoute: true });
    removedScreenNote.value = true;
    const query = { ...route.query };
    delete query.screen;
    delete query.section;
    router.replace({ query });
  }
}
// Not immediate: the page state it resets is declared further down. The first
// sync runs in onMounted.
watch(() => (phoneNavOn.value ? (route.query.screen ?? null) : undefined), applyRouteScreen);
watch(
  () => (phoneNavOn.value ? route.query.screen : null),
  screen => {
    if (screen) removedScreenNote.value = false;
  }
);
async function syncInitialPhoneRoute() {
  if (!phoneNavOn.value) return;
  if (route.query.screen) applyRouteScreen(route.query.screen);
  // A ?setting= deep link (search, the phone hand-off) opened a page before the
  // route knew about it: make it a page, at its section when it names one.
  else if (selectionKey.value) {
    // `category` too: a deep link arrives as ?setting= alone, and without a
    // category the page would read as the phone's category list.
    await phoneNav.open(
      { category: "screens", screen: selectionKey.value, section: initialSectionId || null },
      { replace: true }
    );
  }
}

// The category is two-pane only where there is room for it (kiosk width):
// list 320px beside the detail. On a phone the list hides while a page is open,
// and ‹ Screens brings it back. Kept in JS (not only a media query) so the
// layout mode is testable without a real viewport.
const NARROW_QUERY = "(max-width: 900px)";
const narrow = ref(false);
let narrowMql = null;
const onNarrowChange = event => {
  narrow.value = event.matches;
};
if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
  narrowMql = window.matchMedia(NARROW_QUERY);
  narrow.value = narrowMql.matches;
  if (typeof narrowMql.addEventListener === "function") {
    narrowMql.addEventListener("change", onNarrowChange);
  } else if (typeof narrowMql.addListener === "function") {
    narrowMql.addListener(onNarrowChange);
  }
}

// A note carries its tone beside its words, so changing the copy can never
// change the colour (a "Couldn't…" that no longer starts that way stays red).
const noteRef = () => ref({ text: "", tone: "ok" });
const say = (target, text, tone = "ok") => {
  target.value = { text, tone };
};
const clear = target => {
  target.value = { text: "", tone: "ok" };
};

const nameMsg = noteRef();
const pagesMsg = noteRef();
const lookMsg = noteRef();
const displayMsg = noteRef();
const effectsMsg = noteRef();
const controlsMsg = noteRef();
const powerMsg = noteRef();
const touchMsg = noteRef();
const remoteMsg = noteRef();
const behaviourMsg = noteRef();
const footerMsg = noteRef();
const removeMsg = noteRef();
const unpairResult = noteRef();
const overridesQueue = computed(() =>
  selectedId.value ? kioskOverridesQueue(selectedId.value) : null
);
// Confirmed overrides with this screen's still-pending taps on top.
const overrides = computed(() => overridesQueue.value?.display.value ?? {});

// Browser-only choices that make up "{n} settings just for this browser".
const BROWSER_STORAGE_KEYS = ["calvin-touch-controls", "calvin-osk-mode", "calvin-ui-size"];
const browserOverrideCount = ref(0);
function refreshBrowserCount() {
  try {
    browserOverrideCount.value = BROWSER_STORAGE_KEYS.filter(key => {
      const raw = window.localStorage.getItem(key);
      return raw !== null && raw !== "";
    }).length;
  } catch {
    browserOverrideCount.value = 0;
  }
}
const browserSummary = computed(() => {
  const count = browserOverrideCount.value;
  if (!count) return "Same as Default";
  return `${count} setting${count === 1 ? "" : "s"} just for this browser`;
});

// --- list / detail -------------------------------------------------------
const selectedKiosk = computed(() => kiosks.value.find(k => k.id === selectedId.value) || null);
const selectedChangedCount = computed(() => changedSettingCount(overrides.value));
const changedHereItems = computed(() => changedSettingRows(overrides.value));
const selectedName = computed(() => (selectedKiosk.value ? screenLabel(selectedKiosk.value) : ""));
// The Pages and Display sections draw their thumbnails in the orientation in force.
const effOrientation = computed(() =>
  "orientation" in overrides.value
    ? overrides.value.orientation
    : (props.config.orientation ?? "landscape")
);

// --- presence ------------------------------------------------------------
const nowTick = ref(Date.now());
useIntervalWhenVisible(() => {
  nowTick.value = Date.now();
}, 15000);
const relativeTime = iso => relativeTimeAt(iso, nowTick.value);
const isOnline = k => seenWithin(k, nowTick.value, ONLINE_WINDOW_MS);

// --- screen power --------------------------------------------------------
const power = useScreenPower({
  isOnline,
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
});
const checkOpen = ref(false);
const { lookNote, showLookNote, clearLookNote } = useLookNote(selectedName);

// --- the sections that live on the list ----------------------------------
const pairingForm = ref(null);
const pairingSection = ref(null);
const unpairBusy = ref(false);

function askUnpair() {
  const k = selectedKiosk.value;
  if (!k) return;
  const name = screenLabel(k);
  askConfirm({
    mode: "unpair",
    danger: true,
    title: `Unpair ${name}?`,
    message: `${name} will show a new code and stop reporting in until you pair it again.`,
    confirmText: "Unpair",
  });
}

async function unpairSelected() {
  const id = selectedId.value;
  const name = selectedName.value;
  if (!id) return;
  unpairBusy.value = true;
  clear(unpairResult);
  try {
    const answer = await store.unpairScreen(id);
    // Re-read the list from the server: it also rewrites the localStorage
    // cache, so an offline reload cannot show the old paired state.
    await store.loadKiosks();
    say(
      unpairResult,
      answer?.changed === false
        ? `${name} wasn't paired.`
        : `${name} is unpaired. It shows a new code within a minute.`,
      "neutral"
    );
    await nextTick();
    pairingSection.value?.focusPairButton();
  } catch (err) {
    say(unpairResult, friendlyError(err, `unpair ${name}`), "err");
  } finally {
    unpairBusy.value = false;
  }
}

// The link on a screen's page lands on the one code field (§1.2). The two-pane
// layout already shows the list, so only a phone goes back to it.
async function goToPairField() {
  if (narrow.value) closeDetail();
  await nextTick();
  scrollSectionToTop(document.getElementById("screens-pairing"));
  pairingForm.value?.focus();
}

function clearMessages() {
  clear(remoteMsg);
  clear(nameMsg);
  clear(pagesMsg);
  clear(lookMsg);
  clearLookNote();
  clear(displayMsg);
  clear(effectsMsg);
  clear(controlsMsg);
  clear(powerMsg);
  clear(touchMsg);
  clear(behaviourMsg);
  clear(footerMsg);
  clear(removeMsg);
  clear(unpairResult);
  pairingForm.value?.clearPairResult();
}

function openDefault({ fromRoute = false } = {}) {
  if (!fromRoute) syncScreenToRoute("default");
  selection.value = { kind: "default" };
  editorOpen.value = false;
  clearMessages();
}

function openBrowser({ fromRoute = false } = {}) {
  if (!fromRoute) syncScreenToRoute("browser");
  selection.value = { kind: "browser" };
  editorOpen.value = false;
  clearMessages();
  refreshBrowserCount();
}

async function select(id, { fromRoute = false } = {}) {
  if (!fromRoute) syncScreenToRoute(id);
  selection.value = { kind: "screen", id };
  clearMessages();
  const fetched = await store.fetchOverrides(id);
  // Guard the stale-selection race: clicking screen A then B before A's fetch
  // resolves must not land A's overrides under B's selection (calvin-vk3).
  if (selectedId.value !== id) return;
  kioskOverridesQueue(id).confirm(fetched);
  await refreshDesiredVersion(id);
  // The power row reads the server's answer: the command in force, who and
  // when it was set, and when it ends. A reselect always tries again.
  await power.refresh(id, { force: true });
}

// The open screen vanished from the list (removed on another device): leave its
// page for the list and drop any confirm that was about it.
watch(selectedKiosk, kiosk => {
  if (kiosk || !selectedId.value) return;
  confirm.show = false;
  closeDetail();
});

function closeDetail({ fromRoute = false } = {}) {
  if (!fromRoute && phoneNavOn.value && route.query.screen) phoneNav.up();
  selection.value = null;
  editorOpen.value = false;
  clearMessages();
  refreshBrowserCount();
}

// --- writes --------------------------------------------------------------
// Every control on a screen writes the same overrides target. The shared queue
// shows the change at once, coalesces quick taps, and on failure reverts only
// the keys whose value has not been tapped again since.
async function persist(next, messageRef, onlineCopy, offlineCopy) {
  const kioskId = selectedId.value;
  if (!kioskId) return false;
  if (messageRef) clear(messageRef);
  try {
    await kioskOverridesQueue(kioskId).replaceAll(next);
    const online = selectedKiosk.value ? isOnline(selectedKiosk.value) : false;
    if (messageRef) say(messageRef, online ? onlineCopy : offlineCopy);
    await refreshDesiredVersion(kioskId);
    return true;
  } catch (err) {
    if (messageRef) say(messageRef, friendlyError(err, "change this screen"), "err");
    return false;
  }
}

const saver = (note, onlineCopy) => next => persist(next, note, onlineCopy, OFFLINE_COPY);
const saveName = saver(nameMsg, APPLIED_BY_PAGE);
const savePages = saver(pagesMsg, APPLIED_BY_PAGE);
const refusePages = text => say(pagesMsg, text, "err");
const saveDisplay = saver(displayMsg, APPLIED_BY_AGENT);
const saveEffects = saver(effectsMsg, APPLIED_BY_PAGE);
const saveControls = saver(controlsMsg, APPLIED_BY_PAGE);
const savePower = saver(powerMsg, APPLIED_BY_AGENT);
const saveTouch = saver(touchMsg, APPLIED_BY_PAGE);
const saveRemote = saver(remoteMsg, APPLIED_BY_PAGE);
const saveBehaviour = saver(
  behaviourMsg,
  "Saved. This screen picks up the change at its next check-in (~30s)."
);
const saveLookRows = saver(lookMsg, APPLIED_BY_AGENT);
function saveLook(next, key) {
  return saveLookRows(next).then(ok => {
    if (ok) showLookNote(key);
    return ok;
  });
}

async function openDefaultRemote() {
  if (phoneNavOn.value) {
    await phoneNav.open({ screen: "default", section: "device-remote" });
    return;
  }
  openDefault();
  await nextTick();
  scrollSectionToTop(document.getElementById("section-device-remote"));
}

// A deep link brings its section into view. The shared helper hands someone
// who asked for less motion the jump, not the scroll.
function scrollSectionToTop(section) {
  if (!section || typeof section.scrollIntoView !== "function") return;
  section.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
}

// --- the one confirm dialog ----------------------------------------------
const confirm = reactive({
  show: false,
  mode: null,
  title: "",
  message: "",
  confirmText: "",
  danger: true,
});
function askConfirm(spec) {
  Object.assign(confirm, spec, { show: true });
}

function askResetEverything() {
  const count = selectedChangedCount.value;
  askConfirm({
    mode: "reset",
    danger: true,
    title: `Reset ${selectedName.value} to the default?`,
    message: `Its ${count} changed ${count === 1 ? "setting goes" : "settings go"} back to the default. Its name stays.`,
    confirmText: "Reset",
  });
}

function askUseAsDefault() {
  const patch = useAsDefaultPatch(overrides.value);
  const list = formatSettingList(Object.keys(patch));
  if (!list) return;
  askConfirm({
    mode: "use-default",
    danger: false,
    title: `Make ${selectedName.value}'s settings the default?`,
    message: `Default and every screen that follows it will use ${selectedName.value}'s ${list}.`,
    confirmText: "Make default",
  });
}

const removeBlockedReason = computed(() =>
  selectedKiosk.value?.displayCheckActive
    ? "A display check is running on this screen. Stop it first."
    : ""
);

function askRemove() {
  askConfirm({
    mode: "remove",
    danger: true,
    title: `Remove ${selectedName.value}?`,
    message:
      "Its own settings and calibration are deleted. If this screen is still running, it will show up again the next time it checks in.",
    confirmText: "Remove",
  });
}

async function removeSelected() {
  const id = selectedId.value;
  if (!id) return;
  const name = selectedName.value;
  try {
    await store.removeKiosk(id);
  } catch (err) {
    say(
      removeMsg,
      err?.response?.status === 409
        ? "Couldn't remove it: a display check is running on this screen."
        : `Couldn't remove ${name}. Try again.`,
      "err"
    );
    return;
  }
  // Land on the list, which has the next screen to pick.
  closeDetail();
  notifications.notify({ severity: "success", eyebrow: "Screens", message: `Removed ${name}.` });
}

async function onConfirm() {
  const mode = confirm.mode;
  confirm.show = false;
  if (mode === "remove") return removeSelected();
  if (mode === "unpair") return unpairSelected();
  if (mode === "pairing-mode") return pairingForm.value?.savePairingMode("required");
  if (mode === "reset") {
    await persist(
      withoutAllOverrides(overrides.value),
      footerMsg,
      "Saved. This screen follows the default again.",
      OFFLINE_COPY
    );
  } else if (mode === "use-default") {
    const patch = useAsDefaultPatch(overrides.value);
    if (Object.keys(patch).length === 0) return;
    emit("update:config", patch);
    await persist(
      withoutPromotedSettings(overrides.value),
      footerMsg,
      "Saved. New screens and screens that follow the default use these settings.",
      OFFLINE_COPY
    );
  }
}

// --- software ------------------------------------------------------------
async function checkManifest() {
  manifestChecking.value = true;
  try {
    availableVersion.value = await store.fetchAvailableAgentVersion();
  } finally {
    manifestChecking.value = false;
  }
}

// --- presence + versions ------------------------------------------------
useIntervalWhenVisible(async () => {
  const refreshed = await store.refreshKiosks();
  store.loadPairings();
  // The list carries no command; re-read the open screen's power answer so a
  // command from home automation (or its end) shows within one interval.
  await power.refresh();
  // A failed first load left a ?screen= link unresolved. When the backend
  // comes back, this fresh list can open the screen or finally say it is gone.
  if (refreshed?.ok && !refreshed.stale) {
    kiosksFresh.value = true;
    if (phoneNavOn.value && route.query.screen) applyRouteScreen(route.query.screen);
  }
}, 30000);

async function refreshDesiredVersion(id) {
  const v = await store.fetchDeviceConfigVersion(id);
  if (v) desiredVersions.value = { ...desiredVersions.value, [id]: v };
}

// Never lose a queued override save on navigation or a page close.
const flushQueuedOverrides = () => {
  void flushKioskOverridesQueues();
};
// On a page close the request must outlive the page (fetch keepalive).
const flushQueuedOverridesOnPageClose = () => {
  void flushKioskOverridesQueues({ keepalive: true });
};
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", flushQueuedOverridesOnPageClose);
  window.addEventListener("pagehide", flushQueuedOverridesOnPageClose);
}

onMounted(async () => {
  refreshBrowserCount();
  await syncInitialPhoneRoute();
  const kiosksLoad = await store.loadKiosks();
  // Only a list that arrived can open a linked screen; only a fresh one can
  // say it is gone. An unreachable backend with no cache leaves the link alone.
  kiosksFresh.value = Boolean(kiosksLoad?.ok) && !kiosksLoad?.stale;
  if (kiosksLoad?.ok && phoneNavOn.value && route.query.screen)
    applyRouteScreen(route.query.screen);
  // Pairings are a hint; they must not delay the linked page above.
  await store.loadPairings();
  if (initialOwnScreenId) {
    await select(initialOwnScreenId);
    // The remote's anchor has a different id on a screen's own page; Settings.vue
    // could only scroll to Default's, so open the screen's section here.
    if (initialSectionId !== props.initialSection) {
      await nextTick();
      scrollSectionToTop(document.getElementById(`section-${initialSectionId}`));
    }
  }
  if (kiosks.value.length === 0) addOpen.value = true;
  // Fetch all versions concurrently, then commit ONCE — writing the map inside
  // each concurrent callback races (each spreads a stale base, last write wins,
  // dropping entries).
  const [entries] = await Promise.all([
    Promise.all(kiosks.value.map(async k => [k.id, await store.fetchDeviceConfigVersion(k.id)])),
    checkManifest(),
  ]);
  const next = { ...desiredVersions.value };
  for (const [id, v] of entries) if (v) next[id] = v;
  desiredVersions.value = next;
});

onUnmounted(() => {
  phoneNav?.setTitle("screen", "");
  phoneNav?.setTitle("section", "");
  clearLookNote();
  window.removeEventListener("beforeunload", flushQueuedOverridesOnPageClose);
  window.removeEventListener("pagehide", flushQueuedOverridesOnPageClose);
  flushQueuedOverrides();
  if (!narrowMql) return;
  if (typeof narrowMql.removeEventListener === "function") {
    narrowMql.removeEventListener("change", onNarrowChange);
  } else if (typeof narrowMql.removeListener === "function") {
    narrowMql.removeListener(onNarrowChange);
  }
});
</script>
