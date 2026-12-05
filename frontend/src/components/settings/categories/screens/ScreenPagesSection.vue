<!-- frontend/src/components/settings/categories/screens/ScreenPagesSection.vue -->
<template>
  <SettingsSection id="screen-pages" title="Pages">
    <SettingRow label="Pages shown" :id="rowAnchorId('availableScreens')">
      <template #description>
        <span>Pages are shared by all screens. Choose which ones this screen shows.</span>
        <InlineNote v-if="pages.length === 1" data-test="only-one-page">
          Only one page so far.
        </InlineNote>
        <ScopeLine
          :overridden="availableOverridden"
          reset-test="reset-screens-shown"
          @reset="resetAvailable"
        />
      </template>
      <Button data-test="edit-pages-btn" @click="emit('edit-pages')">Edit pages</Button>
    </SettingRow>
    <ListRow
      v-for="page in pages"
      :key="page.id"
      :name="page.name"
      :disabled="!showsPage(page.id)"
      data-test="screen-page-row"
      class="screen-page"
    >
      <template #lead>
        <PageThumbnail
          :page="page"
          :orientation="orientation"
          size="page"
          data-test="screen-page-thumbnail"
        />
      </template>
      <template #meta>
        <InlineNote v-if="!showsPage(page.id)">Not shown here</InlineNote>
        <InlineNote v-else>{{ alsoOnLabel(page.id) }}</InlineNote>
      </template>
      <template #actions>
        <ToggleSwitch
          :model-value="showsPage(page.id)"
          :aria-label="`Show ${page.name} on this screen`"
          @update:model-value="value => togglePage(page.id, value)"
        />
        <Button
          size="sm"
          :variant="effDefault === page.id ? 'primary' : 'secondary'"
          :aria-pressed="effDefault === page.id ? 'true' : 'false'"
          :icon="effDefault === page.id ? mdiCheck : undefined"
          :disabled="!showsPage(page.id)"
          :aria-label="`Start here: ${page.name}`"
          @click="setDefault(page.id)"
        >
          Start here
        </Button>
      </template>
    </ListRow>
    <SettingRow label="Start page" :id="rowAnchorId('defaultScreenId')">
      <template #description>
        <ScopeLine
          :overridden="defaultOverridden"
          reset-test="reset-default-screen"
          @reset="resetDefaultScreen"
        />
      </template>
    </SettingRow>
    <InlineNote
      v-if="note.text"
      class="screens-saved"
      :tone="note.tone"
      role="status"
      aria-live="polite"
    >
      {{ note.text }}
    </InlineNote>
  </SettingsSection>
</template>

<script setup>
import { computed } from "vue";
import { mdiCheck } from "@mdi/js";
import Button from "@/components/ui/Button.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import ListRow from "@/components/ui/ListRow.vue";
import ScopeLine from "@/components/ui/ScopeLine.vue";
import ToggleSwitch from "@/components/ui/ToggleSwitch.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import PageThumbnail from "@/components/settings/shared/PageThumbnail.vue";
import { effectiveAvailablePages } from "@/utils/availablePages";
import { normalizeDashboardScreens } from "@/utils/layout";
import { screenLabel } from "@/utils/screenLabel";
import { joinNames, rowAnchorId } from "@/utils/screenOverrides";
import { startPageIdFor } from "./screenPages";

const props = defineProps({
  config: { type: Object, required: true },
  kiosk: { type: Object, required: true },
  // Every screen: a page row names the others that show it.
  kiosks: { type: Array, required: true },
  overrides: { type: Object, required: true },
  // The orientation in effect, for the page thumbnails.
  orientation: { type: String, required: true },
  // The page owns the message, so leaving a screen clears every section at once.
  note: { type: Object, required: true },
  save: { type: Function, required: true },
});
// `reject` carries why a tap was refused; the page puts it in the message.
const emit = defineEmits(["edit-pages", "reject"]);

const catalog = computed(() => normalizeDashboardScreens(props.config.dashboardScreens));
const pages = computed(() => catalog.value.screens);

function showsPage(pageId) {
  return effAvailable.value.includes(pageId);
}
// "Also on Hallway" / "Only here" for a page this screen shows. Browsers count
// as another target, but the Shown on row in the editor names each screen.
function alsoOnLabel(pageId) {
  const others = props.kiosks
    .filter(
      other =>
        other.id !== props.kiosk.id &&
        effectiveAvailablePages(other.overrides, props.config, pages.value).includes(pageId)
    )
    .map(other => screenLabel(other));
  if (others.length) return `Also on ${joinNames(others)}`;
  if (effectiveAvailablePages(null, props.config, pages.value).includes(pageId)) {
    return "Also on browsers";
  }
  return "Only here";
}

const availableOverridden = computed(() => "availableScreens" in props.overrides);
const effAvailable = computed(() =>
  effectiveAvailablePages(props.overrides, props.config, pages.value)
);
const defaultOverridden = computed(() => "defaultScreenId" in props.overrides);
const effDefault = computed(() => startPageIdFor(props.overrides, props.config, catalog.value));

function togglePage(pageId, checked) {
  const ids = new Set(effAvailable.value);
  if (checked) ids.add(pageId);
  else ids.delete(pageId);
  if (ids.size === 0) {
    emit("reject", "Pick at least one page.");
    return;
  }
  const next = { ...props.overrides };
  const allIds = pages.value.map(page => page.id);
  const defaultIds = effectiveAvailablePages(null, props.config, pages.value);
  const followsDefault = ids.size === defaultIds.length && defaultIds.every(id => ids.has(id));
  if (followsDefault) delete next.availableScreens;
  else next.availableScreens = allIds.filter(id => ids.has(id));
  const effective = followsDefault ? defaultIds : next.availableScreens;
  if ("defaultScreenId" in next && !effective.includes(next.defaultScreenId)) {
    delete next.defaultScreenId;
  }
  props.save(next);
}

function setDefault(pageId) {
  props.save({ ...props.overrides, defaultScreenId: pageId });
}
function resetAvailable() {
  const next = { ...props.overrides };
  delete next.availableScreens;
  if ("defaultScreenId" in next && !pages.value.some(page => page.id === next.defaultScreenId)) {
    delete next.defaultScreenId;
  }
  props.save(next);
}
function resetDefaultScreen() {
  const next = { ...props.overrides };
  delete next.defaultScreenId;
  props.save(next);
}
</script>
