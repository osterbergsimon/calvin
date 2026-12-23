<!-- frontend/src/components/settings/categories/screens/ScreenList.vue -->
<template>
  <SettingsSection id="screens-list" title="Screens" :title-hidden="phoneNavOn">
    <template #action>
      <Button
        data-test="add-screen-btn"
        :aria-expanded="addOpen ? 'true' : 'false'"
        @click="emit('update:addOpen', !addOpen)"
      >
        {{ addOpen ? "Hide instructions" : "+ Add a screen" }}
      </Button>
    </template>
    <!-- The section's own intro strip: padded like a row inside the panel. -->
    <template v-if="removedScreenNote || countLine" #description>
      <InlineNote v-if="removedScreenNote" tone="warn" data-test="screen-removed-note">
        That screen was removed.
      </InlineNote>
      <InlineNote v-if="countLine" :tone="countLine.tone" data-test="screens-count-line">
        {{ countLine.text }}
      </InlineNote>
    </template>
    <EmptyState
      v-if="kiosks.length === 0"
      compact
      class="screens-empty"
      data-test="screens-empty"
      :icon="mdiMonitorDashboard"
      title="No screens have connected yet"
      help="A screen shows up here once it is set up as a kiosk: a Raspberry Pi installed with the command under “Add a screen”, or any browser that opens the dashboard with ?kiosk=<name> in its address."
    />
    <AddKioskPanel
      v-if="addOpen"
      :time-format="config.timeFormat || '24h'"
      :timezone="config.timezone || null"
    />
    <SettingRow
      v-if="agentKiosks.length > 0"
      class="kiosk-software"
      label="Kiosk software"
      data-test="kiosk-software-summary"
    >
      <template #description>
        <InlineNote data-test="kiosk-software-state">
          <template v-if="manifestChecking">Checking for updates…</template>
          <template v-else-if="availableVersion == null">
            Couldn't check for kiosk updates. The kiosks keep working.
          </template>
          <template v-else-if="updatingKiosks.length > 0">{{ updatingCopy }}</template>
          <template v-else-if="behind.length > 0">
            {{ behindCopy }} {{ shortVersion(availableVersion) }}. {{ heldBackCopy }}
          </template>
          <template v-else-if="blocked.length > 0 || heldBackCopy">
            {{ noneCopy }}
          </template>
          <template v-else>
            All kiosks are up to date ({{ shortVersion(availableVersion) }}).
          </template>
        </InlineNote>
      </template>
      <Button
        v-if="manifestChecking === false && availableVersion == null"
        data-test="kiosk-software-retry"
        @click="emit('check-manifest')"
      >
        Try again
      </Button>
      <Button
        v-else-if="behind.length > 0"
        data-test="kiosk-software-update-all"
        variant="primary"
        :disabled="updatingKiosks.length > 0"
        @click="updateAll"
      >
        {{ updatingKiosks.length > 0 ? "Updating…" : "Update all" }}
      </Button>
    </SettingRow>

    <div class="screens-list-items">
      <!-- The Default is a screen too, edited on its own page (§2). -->
      <ListRow
        class="screen-card screen-card--default"
        :name="'Default'"
        :selected="defaultOpen"
        :chevron="phoneNavOn"
        data-test="screen-default-card"
        role="button"
        tabindex="0"
        @click="emit('open-default')"
        @keydown.enter="emit('open-default')"
        @keydown.space.prevent="emit('open-default')"
      >
        <template #lead>
          <PageThumbnail
            :page="startPage(null)"
            :orientation="orientationFor(null)"
            data-test="all-screens-thumbnail"
          />
        </template>
        <template #meta>
          <InlineNote>
            Used by new screens and by browsers that aren't set up as a screen
          </InlineNote>
          <InlineNote data-test="default-summary">{{ defaultSummary }}</InlineNote>
        </template>
      </ListRow>

      <ListRow
        v-for="k in kiosks"
        :key="k.id"
        class="screen-card"
        :name="screenLabel(k)"
        :selected="k.id === selectedId"
        :chevron="phoneNavOn"
        data-test="screen-card"
        role="button"
        tabindex="0"
        @click="emit('select', k.id)"
        @keydown.enter="emit('select', k.id)"
        @keydown.space.prevent="emit('select', k.id)"
      >
        <template #lead>
          <PageThumbnail
            :page="startPage(k)"
            :orientation="orientationFor(k)"
            :aria-label="`${screenLabel(k)} start page`"
          />
        </template>
        <template #meta>
          <InlineNote data-test="screen-id">{{ k.id }}</InlineNote>
          <InlineNote data-test="screen-summary">{{ summaryFor(k) }}</InlineNote>
          <InlineNote data-test="screen-last-seen">
            {{ k.lastSeen ? `Last seen ${relativeTime(k.lastSeen, nowTick)}` : "Never seen" }}
          </InlineNote>
          <InlineNote v-if="changedSettingCount(k.overrides) > 0" data-test="screen-changed-count">
            {{ changedSettingCount(k.overrides) }}
            {{ changedSettingCount(k.overrides) === 1 ? "setting" : "settings" }} changed
          </InlineNote>
          <InlineNote
            v-if="softwareLine(k, availableVersion)"
            :tone="softwareTone(k)"
            data-test="kiosk-version-line"
          >
            {{ softwareLine(k, availableVersion) }}
          </InlineNote>
          <InlineNote
            v-if="pairingLine(k)"
            :tone="pairingLine(k).tone"
            data-test="screen-pairing-line"
          >
            {{ pairingLine(k).text }}
          </InlineNote>
        </template>
        <template #actions>
          <Tag data-test="screen-status" :tone="isOnline(k) ? 'ok' : 'neutral'">
            {{ isOnline(k) ? "Online" : "Offline" }}
          </Tag>
          <Tag
            v-if="isPending(k)"
            tone="warn"
            data-test="kiosk-pending-badge"
            role="img"
            :aria-label="`${screenLabel(k)}: offline, display settings waiting`"
            title="Offline. It will apply the new display settings when it's back."
            :icon="mdiAlert"
          />
        </template>
      </ListRow>

      <!-- Waiting to be paired (§3.3): a live pending pairing for an id
           that has no row yet. Not a button: there is no page to open. -->
      <ListRow
        v-for="entry in waitingPairings"
        :key="`waiting-${entry.kioskId}`"
        class="screen-card screen-card--waiting"
        :name="entry.hostname || entry.kioskId"
        data-test="screen-waiting-row"
      >
        <template #lead>
          <PageThumbnail placeholder data-test="waiting-thumbnail" />
        </template>
        <template #meta>
          <InlineNote> Waiting to be paired. Type the code it shows in Pair a screen. </InlineNote>
        </template>
      </ListRow>

      <!-- Only on a browser that is not itself a set-up screen (§2). -->
      <ListRow
        v-if="!kioskId"
        class="screen-card screen-card--browser"
        name="This browser"
        :selected="browserOpen"
        :chevron="phoneNavOn"
        data-test="screen-browser-card"
        role="button"
        tabindex="0"
        @click="emit('open-browser')"
        @keydown.enter="emit('open-browser')"
        @keydown.space.prevent="emit('open-browser')"
      >
        <template #meta>
          <InlineNote data-test="browser-summary">{{ browserSummary }}</InlineNote>
        </template>
      </ListRow>
    </div>
  </SettingsSection>
</template>

<script setup>
import { computed } from "vue";
import { mdiAlert, mdiMonitorDashboard } from "@mdi/js";
import Button from "@/components/ui/Button.vue";
import EmptyState from "@/components/ui/EmptyState.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import ListRow from "@/components/ui/ListRow.vue";
import Tag from "@/components/ui/Tag.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import AddKioskPanel from "@/components/settings/shared/AddKioskPanel.vue";
import PageThumbnail from "@/components/settings/shared/PageThumbnail.vue";
import { useKiosksStore } from "@/stores/kiosks";
import { useNotificationsStore } from "@/stores/notifications";
import { formatKeyDate } from "@/utils/apiKeyFormat";
import { effectiveAvailablePages } from "@/utils/availablePages";
import {
  kiosksBehind,
  kiosksBlocked,
  kiosksRefused,
  kiosksSkipping,
  kiosksTrustingOther,
  shortVersion,
} from "@/utils/kioskSoftware";
import { normalizeDashboardScreens } from "@/utils/layout";
import { screenLabel } from "@/utils/screenLabel";
import { changedSettingCount, hasOwnSettings } from "@/utils/screenOverrides";
import { effectiveScreenMode } from "@/utils/screenPower";
import { pageOrFirst, startPageIdFor } from "./screenPages";
import { softwareLine, softwareTone } from "./screenSoftware";
import { isToday, recentKiosks, relativeTime } from "./screenStatus";

const props = defineProps({
  config: { type: Object, required: true },
  kiosks: { type: Array, required: true },
  // This browser's own screen id, if it is one (getKioskId()).
  kioskId: { type: String, default: null },
  // Which page is open beside the list.
  selectedId: { type: String, default: null },
  defaultOpen: { type: Boolean, default: false },
  browserOpen: { type: Boolean, default: false },
  phoneNavOn: { type: Boolean, default: false },
  nowTick: { type: Number, required: true },
  // Whether a screen counts as online right now; the page owns the window.
  isOnline: { type: Function, required: true },
  // The display config version each screen should have applied, by id.
  desiredVersions: { type: Object, required: true },
  addOpen: { type: Boolean, default: false },
  removedScreenNote: { type: Boolean, default: false },
  availableVersion: { type: String, default: null },
  manifestChecking: { type: Boolean, default: false },
  browserSummary: { type: String, required: true },
});
const emit = defineEmits([
  "update:addOpen",
  "check-manifest",
  "open-default",
  "open-browser",
  "select",
]);

const store = useKiosksStore();
const notifications = useNotificationsStore();

// Browser-only kiosks have no agent; the software rows ignore them entirely.
const agentKiosks = computed(() => props.kiosks.filter(k => k.agentVersion != null));
const behind = computed(() => kiosksBehind(agentKiosks.value, props.availableVersion));
const blocked = computed(() => kiosksBlocked(agentKiosks.value, props.availableVersion));
const refused = computed(() => kiosksRefused(agentKiosks.value, props.availableVersion));
// Screens an update does not reach, each with why; its own page says what to do.
const heldBackCopy = computed(() => {
  const them = list => (list.length === 1 ? "it" : "them");
  const other = kiosksTrustingOther(agentKiosks.value);
  const skipping = kiosksSkipping(agentKiosks.value, props.availableVersion);
  const parts = [];
  if (refused.value.length > 0) {
    parts.push(
      `${refused.value.length} refused this server's update: open ${them(refused.value)} to see why.`
    );
  }
  if (other.length > 0) {
    parts.push(
      `${other.length} ${other.length === 1 ? "trusts" : "trust"} another server's key: open ${them(other)} to see what to do.`
    );
  }
  if (skipping.length > 0) {
    parts.push(
      `${skipping.length} ${skipping.length === 1 ? "skips" : "skip"} this version because it failed there: open ${them(skipping)} to see why.`
    );
  }
  return parts.join(" ");
});
const noneCopy = computed(() => {
  const n = blocked.value.length;
  const os = n > 0 ? `${n} ${n === 1 ? "needs" : "need"} a newer OS first.` : "";
  return ["No kiosk can be updated right now.", os, heldBackCopy.value].filter(Boolean).join(" ");
});
const updatingKiosks = computed(() => agentKiosks.value.filter(k => k.agentUpdateRequested));

const behindCopy = computed(() =>
  behind.value.length === 1
    ? "1 kiosk can be updated to"
    : `${behind.value.length} of ${agentKiosks.value.length} kiosks can be updated to`
);
const updatingCopy = computed(() =>
  updatingKiosks.value.length === 1
    ? "Updating 1 kiosk… It restarts its screen when done."
    : `Updating ${updatingKiosks.value.length} kiosks… They restart their screen when done.`
);

async function updateAll() {
  // Offline kiosks get the request too: the flag waits for their next poll.
  const targets = behind.value;
  const results = await Promise.allSettled(targets.map(k => store.triggerUpdate(k.id)));
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      notifications.notify({
        severity: "error",
        eyebrow: "Screens",
        // The name on the card, never the internal id (CLV-63).
        message: `Couldn't start the update on ${screenLabel(targets[index])}.`,
      });
    }
  });
  await store.loadKiosks();
}

// --- per-screen facts on the cards ----------------------------------------
const catalog = computed(() => normalizeDashboardScreens(props.config.dashboardScreens));
const pages = computed(() => catalog.value.screens);

// A screen shows Default's pages unless it has an explicit allowlist.
function availableIds(k) {
  return effectiveAvailablePages(k?.overrides, props.config, pages.value);
}
function startPage(k) {
  return pageOrFirst(pages.value, startPageIdFor(k?.overrides, props.config, catalog.value));
}
function orientationFor(k) {
  return (k ? k.overrides?.orientation : null) ?? props.config.orientation ?? "landscape";
}
function flippedFor(k) {
  return (k ? k.overrides?.orientationFlipped : null) ?? props.config.orientationFlipped ?? false;
}
function scheduleFor(k) {
  return (k ? k.overrides?.displaySchedule : null) ?? props.config.displaySchedule;
}
function scheduleLabel(k) {
  if (effectiveScreenMode(k?.overrides, props.config) !== "schedule") return "";
  const days = Array.isArray(scheduleFor(k)) ? scheduleFor(k) : [];
  const day = days.find(entry => entry?.enabled && entry.offTime && entry.onTime);
  return day ? `off ${day.offTime}–${day.onTime}` : "";
}
// The summary names what the mode adds (UI spec §4.3): Schedule keeps its off
// hours, External says "External on/off", Always on adds nothing.
function modeSummary(k) {
  const mode = effectiveScreenMode(k?.overrides, props.config);
  if (mode === "external") return "External on/off";
  if (mode === "schedule") return scheduleLabel(k);
  return "";
}
function oskLabel(value) {
  if (value === "on") return "Always";
  if (value === "off") return "Never";
  return "Auto";
}
function summaryFor(k) {
  const count = availableIds(k).length;
  const parts = [`${count} page${count === 1 ? "" : "s"}`, orientationFor(k)];
  if (flippedFor(k)) parts.push("upside down");
  const mode = modeSummary(k);
  if (mode) parts.push(mode);
  return parts.join(" · ");
}

// --- the Default card -----------------------------------------------------
const defaultSummary = computed(() => {
  const parts = [props.config.orientation || "landscape"];
  if (props.config.orientationFlipped) parts.push("upside down");
  const mode = modeSummary(null);
  if (mode) parts.push(mode);
  parts.push(`keyboard ${oskLabel(props.config.onScreenKeyboard)}`);
  const own = props.kiosks.filter(k => hasOwnSettings(k.overrides)).length;
  if (own === 1) parts.push("1 screen has its own settings");
  else if (own > 1) parts.push(`${own} screens have their own settings`);
  return parts.join(" · ");
});

// --- pairing (calvin-0xns) ------------------------------------------------
const pairingRequired = computed(() => props.config.kioskPairing === "required");
const waitingPairings = computed(() => {
  const ids = new Set(props.kiosks.map(k => k.id));
  return store.pairings.filter(entry => !ids.has(entry.kioskId));
});

function pairedDateCopy(k) {
  if (!k?.pairedAt) return "Paired";
  return isToday(k.pairedAt, props.nowTick)
    ? "Paired today"
    : `Paired since ${formatKeyDate(k.pairedAt)}`;
}

// §3.2: one meta line on each row. Paired wins; an old agent that cannot pair
// needs its Update first; every other unpaired row can pair.
function pairingLine(k) {
  if (!k) return null;
  if (k.paired) return { text: pairedDateCopy(k), tone: "neutral" };
  const required = pairingRequired.value;
  if (k.agentVersion != null && k.agentPairs !== true) {
    return {
      text: required
        ? "Needs a software update before it can be paired. Until then it can't report in or follow home automation."
        : "Needs a software update before it can be paired.",
      tone: required ? "warn" : "neutral",
    };
  }
  return {
    text: required
      ? "Not paired, so it can't report in or follow home automation. It shows a code to type in Pair a screen."
      : "Not paired. It shows a code to type in Pair a screen.",
    tone: required ? "warn" : "neutral",
  };
}

// §3.1: the count line counts registry rows seen this week, never waiting
// entries, and changes its warning with the household mode.
const countLine = computed(() => {
  const seen = recentKiosks(props.kiosks, props.nowTick);
  const n = seen.length;
  if (n === 0) return null;
  const p = seen.filter(k => k.paired).length;
  if (p === n) {
    return {
      tone: "neutral",
      text:
        n === 1
          ? "The screen seen this week is paired."
          : `All ${n} screens seen this week are paired.`,
    };
  }
  if (pairingRequired.value) {
    return {
      tone: "warn",
      text: `${p} of ${n} screens seen this week are paired. Only paired screens is on, so the others show the dashboard but can't report in or follow home automation.`,
    };
  }
  if (p === 0) {
    return {
      tone: "warn",
      text:
        n === 1
          ? "The screen seen this week isn't paired. Another device on your home network could pretend to be it."
          : `None of the ${n} screens seen this week are paired. Another device on your home network could pretend to be any of them.`,
    };
  }
  return {
    tone: "warn",
    text: `${p} of ${n} screens seen this week are paired. Another device on your home network could pretend to be an unpaired screen.`,
  };
});

function isPending(k) {
  const desired = props.desiredVersions[k.id];
  return !props.isOnline(k) && !!desired && k.lastAppliedVersion !== desired;
}
</script>
