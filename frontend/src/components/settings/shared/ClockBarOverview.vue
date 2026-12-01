<template>
  <div class="clock-bar-overview">
    <div class="clock-bar-overview__preview" data-test="clock-bar-mini-preview">
      <ClockBarHorizontal
        position="top"
        :enabled="true"
        :always-show="true"
        :design="resolved.horizontal"
        :sample="true"
        @fit-change="onFitChange"
      />
    </div>
    <p v-if="leftOut" class="clock-bar-overview__note" data-test="clock-bar-mini-note">
      This small preview has no room for all of: {{ leftOut }}. The editor shows each screen size.
    </p>
    <SettingRow
      label="Clock bar"
      description="The parts, their order and their sizes. One look for both bar shapes."
    >
      <Button variant="primary" data-test="edit-clock-bar" @click="$emit('edit')">
        Edit clock bar
      </Button>
    </SettingRow>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from "vue";
import { useWebServicesStore } from "@/stores/webServices";
import { partLabel, resolveClockBarDesign } from "@/utils/clockBarDesign";
import Button from "@/components/ui/Button.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";
import ClockBarHorizontal from "@/components/ClockBarHorizontal.vue";

// Dashboard › Clock bar: a live mini preview of the design the dashboard is
// drawing, plus the one way into the editor (docs/design/2026-11-04-clock-bar-editor.md §5).
defineOptions({ name: "ClockBarOverview" });
const props = defineProps({
  config: { type: Object, required: true },
});
defineEmits(["edit"]);

const webServicesStore = useWebServicesStore();
const resolved = computed(() =>
  resolveClockBarDesign(props.config, webServicesStore.services, {
    servicesLoaded: webServicesStore.loaded,
  })
);

// The preview is narrower than most screens, so it may leave out a tile that a
// screen shows; say so rather than let it vanish (CLV-514).
const fitTiles = ref([]);
const onFitChange = tiles => {
  fitTiles.value = tiles;
};
const leftOut = computed(() =>
  fitTiles.value.map(tile => partLabel(`tile:${tile.id}`, webServicesStore.services)).join(", ")
);

onMounted(() => {
  if (webServicesStore.services.length === 0 && !webServicesStore.loading) {
    webServicesStore.fetchServices();
  }
});
</script>

<style scoped>
.clock-bar-overview {
  display: flex;
  flex-direction: column;
}

.clock-bar-overview__preview {
  display: flex;
  flex-direction: column;
  padding: var(--panel-pad-y) var(--panel-pad-x) 0;
  overflow: hidden;
  border-radius: var(--radius-control);
}

.clock-bar-overview__note {
  margin: var(--gap-2) var(--panel-pad-x) 0;
  color: var(--ink-3);
  font-size: var(--text-meta);
}
</style>
