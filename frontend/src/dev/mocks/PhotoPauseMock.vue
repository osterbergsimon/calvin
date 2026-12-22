<!-- Dev-only mock-up (calvin-b9vq): /ui-gallery.html?section=mock-pause&option=a|b.
     The photo region's header today beside a pause control, playing, paused,
     and paused with the header hidden (the wall with no pointer). Real
     DashboardPanel, RegionHeaderControls and IconButton; the photo is a drawing
     made for this mock. Nothing rotates. -->
<template>
  <div
    class="pause-mock"
    :class="{ dark }"
    data-theme="calvin"
    :data-mode="dark ? 'dark' : 'light'"
  >
    <h1 class="pause-mock__title">calvin-b9vq: {{ LABELS[option] }}</h1>
    <p class="pause-mock__note">
      Keyboard: Space (KEY_SPACE, a new “Photos: Pause / Play” action; unused by the default map).
      <template v-if="option === 'b'">
        Paused chip: white on a 70% black scrim, at least 8.5:1 over any photo.
      </template>
    </p>
    <template v-for="row in ROWS" :key="row.id">
      <h2 class="pause-mock__label">{{ row.label }}</h2>
      <div class="pause-mock__row">
        <figure v-for="col in ['today', option]" :key="col" class="pause-mock__figure">
          <figcaption class="pause-mock__label">
            {{ col === "today" ? "Today's look" : LABELS[col] }}
          </figcaption>
          <div class="pause-mock__stage" :class="{ 'is-wall': wall }">
            <DashboardPanel
              title="Photos"
              variant="media"
              :show-title="false"
              :header-visible="row.header"
            >
              <template #actions>
                <RegionHeaderControls>
                  <IconButton size="custom" :icon="mdiChevronLeft" label="Previous photo" />
                  <IconButton
                    v-if="col !== 'today'"
                    size="custom"
                    :icon="row.paused ? mdiPlay : mdiPause"
                    :active="row.paused"
                    :label="row.paused ? 'Play slideshow' : 'Pause slideshow'"
                  />
                  <IconButton size="custom" :icon="mdiChevronRight" label="Next photo" />
                  <IconButton size="custom" :icon="mdiFullscreen" label="Fullscreen photos" />
                </RegionHeaderControls>
              </template>
              <div class="pause-mock__photo">
                <img :src="PHOTO" alt="" />
                <span v-if="col === 'b' && row.paused" class="pause-mock__chip">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path :d="mdiPause" fill="currentColor" />
                  </svg>
                  Paused
                </span>
              </div>
            </DashboardPanel>
          </div>
        </figure>
      </div>
    </template>
  </div>
</template>

<script setup>
import { onMounted } from "vue";
import { mdiChevronLeft, mdiChevronRight, mdiFullscreen, mdiPause, mdiPlay } from "@mdi/js";
import DashboardPanel from "@/components/DashboardPanel.vue";
import RegionHeaderControls from "@/components/dashboard/RegionHeaderControls.vue";
import IconButton from "@/components/ui/IconButton.vue";
import { mockIsWall as wall, mockMode, mockParams, mockReady } from "./mockMode.js";

const option = mockParams.get("option") === "b" ? "b" : "a";
const dark = mockMode === "dark";
const LABELS = {
  a: "Option A: the button shows the state",
  b: "Option B: button, and a Paused chip on the photo",
};
const ROWS = [
  { id: "playing", label: "Playing, pointer present", header: true, paused: false },
  { id: "paused", label: "Paused, pointer present", header: true, paused: true },
  {
    id: "hidden",
    label: "Paused, controls hidden (keyboard, no pointer)",
    header: false,
    paused: true,
  },
];

// A pale sky behind the header and a dark foreground behind the chip.
const PHOTO = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500" preserveAspectRatio="xMidYMid slice">' +
    '<rect width="400" height="500" fill="#cfe3f1"/><circle cx="300" cy="110" r="46" fill="#fbe7a6"/>' +
    '<path d="M0 330 110 190 210 300 290 230 400 340V500H0Z" fill="#6f8f8a"/>' +
    '<path d="M0 380Q120 330 230 390T400 370V500H0Z" fill="#34584a"/></svg>'
)}`;

onMounted(mockReady);
</script>

<style scoped>
.pause-mock {
  min-height: 100vh;
  padding: var(--gap-4);
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}
.pause-mock__title {
  font-family: var(--font-display);
  font-size: var(--text-title);
}
.pause-mock__note,
.pause-mock__label {
  margin: var(--gap-2) 0;
  font-size: var(--text-meta);
}
.pause-mock__row {
  display: flex;
  gap: var(--gap-4);
}
.pause-mock__figure {
  margin: 0;
}
/* A photo region beside a calendar: on a 1280 screen, or the 800x480 wall. */
.pause-mock__stage {
  width: 480px;
  height: 600px;
}
.pause-mock__stage.is-wall {
  width: 320px;
  height: 360px;
}
.pause-mock__photo {
  position: relative;
  flex: 1;
  min-height: 0;
}
.pause-mock__photo img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.pause-mock__chip {
  position: absolute;
  left: var(--gap-3);
  bottom: var(--gap-3);
  display: inline-flex;
  align-items: center;
  gap: var(--gap-1);
  padding: var(--gap-1) var(--gap-3);
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--scrim-solid) 70%, transparent);
  color: var(--on-scrim);
  font-size: var(--text-body);
  font-weight: var(--weight-strong);
}
.pause-mock__chip svg {
  width: 1em;
  height: 1em;
}
</style>
