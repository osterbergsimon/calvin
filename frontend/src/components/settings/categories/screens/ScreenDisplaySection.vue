<!-- frontend/src/components/settings/categories/screens/ScreenDisplaySection.vue -->
<template>
  <SettingsSection id="screen-display" title="Display">
    <SettingRow label="Orientation" :id="rowAnchorId('orientation')">
      <template #description>
        <ScopeLine
          :overridden="orientationOverridden"
          reset-test="reset-orientation-row"
          @reset="resetOrientationRow"
        />
      </template>
      <SegmentedControl
        :model-value="orientation"
        aria-label="Orientation"
        :options="[
          { value: 'landscape', label: 'Landscape' },
          { value: 'portrait', label: 'Portrait' },
        ]"
        @update:model-value="setOrientation"
      />
    </SettingRow>
    <SettingRow label="Upside down" :id="rowAnchorId('orientationFlipped')">
      <template #description>
        <ScopeLine :overridden="flipOverridden" reset-test="reset-flip" @reset="resetFlip" />
      </template>
      <ToggleSwitch
        :model-value="effFlipped"
        aria-label="Upside down"
        @update:model-value="setFlipped"
      />
    </SettingRow>
    <SettingRow label="Rotate the screen output" :id="rowAnchorId('applyDisplayRotation')">
      <template #description>
        <ScopeLine
          :overridden="applyOverridden"
          reset-test="reset-apply-rotation"
          @reset="resetApply"
        />
      </template>
      <ToggleSwitch
        :model-value="effApply"
        aria-label="Rotate the screen output"
        @update:model-value="setApply"
      />
    </SettingRow>
    <template v-for="descriptor in displayRows" :key="descriptor.key">
      <ScreenSettingRow
        :descriptor="descriptor"
        :id="rowAnchorId(descriptor.key)"
        :value="rowValues[descriptor.key]"
        :overridden="Boolean(rowsOverridden[descriptor.key])"
        @set="value => setRow(descriptor.key, value)"
        @reset="() => resetRow(descriptor.key)"
      />
    </template>
    <Card data-test="screen-live-preview">
      <PageThumbnail
        :page="selectedStartPage"
        :orientation="orientation"
        size="live"
        data-test="screen-live-thumbnail"
      />
      <InlineNote>{{ previewCaption }}</InlineNote>
    </Card>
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
import Card from "@/components/ui/Card.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import ScopeLine from "@/components/ui/ScopeLine.vue";
import SegmentedControl from "@/components/ui/SegmentedControl.vue";
import ToggleSwitch from "@/components/ui/ToggleSwitch.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import PageThumbnail from "@/components/settings/shared/PageThumbnail.vue";
import ScreenSettingRow from "@/components/settings/shared/ScreenSettingRow.vue";
import { normalizeDashboardScreens } from "@/utils/layout";
import { descriptorsForSection, rowAnchorId } from "@/utils/screenOverrides";
import { pageOrFirst, startPageIdFor } from "./screenPages";
import { useDescriptorRows } from "./useDescriptorRows";

const props = defineProps({
  config: { type: Object, required: true },
  kiosk: { type: Object, required: true },
  overrides: { type: Object, required: true },
  // The orientation in effect: the page reads it for the page thumbnails too.
  orientation: { type: String, required: true },
  // The page owns the message, so leaving a screen clears every section at once.
  note: { type: Object, required: true },
  save: { type: Function, required: true },
});

const catalog = computed(() => normalizeDashboardScreens(props.config.dashboardScreens));
const selectedStartPage = computed(() =>
  pageOrFirst(catalog.value.screens, startPageIdFor(props.overrides, props.config, catalog.value))
);

const orientationOverridden = computed(() => "orientation" in props.overrides);
const flipOverridden = computed(() => "orientationFlipped" in props.overrides);
const applyOverridden = computed(() => "applyDisplayRotation" in props.overrides);

const effFlipped = computed(() =>
  flipOverridden.value ? props.overrides.orientationFlipped : props.config.orientationFlipped
);
const effApply = computed(() =>
  applyOverridden.value
    ? props.overrides.applyDisplayRotation
    : (props.config.applyDisplayRotation ?? true)
);
const previewCaption = computed(() => {
  const vp = props.kiosk.viewport;
  const size = vp && vp.w > 0 && vp.h > 0 ? `${vp.w}×${vp.h}` : "";
  return [selectedStartPage.value?.name || "", size].filter(Boolean).join(" · ");
});

// The display rows that moved in from Dashboard (§7 item 6).
const DISPLAY_ROW_KEYS = ["touchControlSize", "keepScreensReady", "uiSize"];
const displayRows = descriptorsForSection("display").filter(descriptor =>
  DISPLAY_ROW_KEYS.includes(descriptor.key)
);
const {
  overridden: rowsOverridden,
  values: rowValues,
  set: setRow,
  reset: resetRow,
} = useDescriptorRows(displayRows, props);

function setOrientation(value) {
  props.save({ ...props.overrides, orientation: value });
}
function setFlipped(value) {
  props.save({ ...props.overrides, orientationFlipped: value });
}
function setApply(value) {
  props.save({ ...props.overrides, applyDisplayRotation: value });
}
function without(key) {
  const next = { ...props.overrides };
  delete next[key];
  props.save(next);
}
const resetOrientationRow = () => without("orientation");
const resetFlip = () => without("orientationFlipped");
const resetApply = () => without("applyDisplayRotation");
</script>
