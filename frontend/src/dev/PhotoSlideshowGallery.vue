<!-- Dev-only: /ui-gallery.html?section=photo-slideshow&state=playing|paused|focus|hidden|
     fullscreen|frame|dimmed|corner. The real slideshow on a drawn photo, with no backend and no
     rotation. One state per page: pause is one flag for the whole screen. -->
<template>
  <div
    class="photo-gallery"
    :class="{ dark: preset.dark }"
    :style="preset.vars"
    data-theme="calvin"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="photo-slideshow-gallery"
  >
    <h1 class="photo-gallery__title">{{ STATES[state].label }}</h1>
    <div
      class="photo-gallery__stage"
      :class="{ 'photo-gallery__stage--full': FULL_STAGE.includes(state) }"
    >
      <PhotoSlideshow
        :focused="!['hidden', 'dimmed', 'corner'].includes(state)"
        :dim="state === 'dimmed'"
        :is-fullscreen="state === 'fullscreen' || state === 'frame'"
      />
    </div>
    <MinimalUIOverlay v-if="state === 'corner'" />
  </div>
</template>

<script setup>
import { onMounted } from "vue";
import MinimalUIOverlay from "@/components/MinimalUIOverlay.vue";
import PhotoSlideshow from "@/components/PhotoSlideshow.vue";
import { useConfigStore } from "@/stores/config";
import { useImagesStore } from "@/stores/images";
import { useModeStore } from "@/stores/mode";
import { galleryTheme } from "./galleryThemes.js";

const STATES = {
  playing: { label: "Playing", paused: false },
  paused: { label: "Paused", paused: true },
  focus: { label: "Paused, Play focused", paused: true },
  hidden: { label: "Paused, controls hidden", paused: true },
  fullscreen: { label: "Fullscreen, paused", paused: true },
  frame: { label: "Photo frame, paused", paused: true },
  dimmed: { label: "Paused, region dimmed", paused: true },
  corner: { label: "Paused, show-controls corner", paused: true },
};
// The corner is fixed to the window, so its region has to reach the window's.
const FULL_STAGE = ["fullscreen", "frame", "corner"];

const params = new URLSearchParams(window.location.search);
const state = STATES[params.get("state")] ? params.get("state") : "playing";
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);

// A path, not an import: an inlined data URI breaks on the appended width.
const photoUrl = "/src/dev/gallery-photo.svg";
const image = { id: "gallery", width: 400, height: 500 };
const images = useImagesStore();
images.images = [image];
images.currentImage = image;
images.fetchImages = async () => {};
images.fetchCurrentImage = async () => {};
images.getCurrentImageUrlForSource = () => photoUrl;
images.getImageUrlForWidth = () => photoUrl;
if (STATES[state].paused) images.togglePaused();
if (state === "corner") useConfigStore().showUI = false;
if (state === "frame") useModeStore().enterFullscreen("photos", { photoFrame: true });

// The slideshow focuses nothing itself; show the keyboard ring on Play.
onMounted(() => {
  if (state === "focus") document.querySelector('[data-action="pause"]')?.focus();
});
</script>

<style scoped>
.photo-gallery {
  min-height: 100vh;
  padding: var(--gap-4);
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.photo-gallery__title {
  margin: 0 0 var(--gap-3);
  font-family: var(--font-display);
  font-size: var(--text-title);
}

.photo-gallery__stage {
  width: min(480px, 100%);
  height: 560px;
}

/* As on the dashboard, where the fullscreen view fills the view cell. */
.photo-gallery__stage--full {
  position: fixed;
  inset: 0;
  z-index: var(--z-dialog);
  width: auto;
  height: auto;
}
</style>
