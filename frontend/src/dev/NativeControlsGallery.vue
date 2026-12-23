<!-- Dev-only: /ui-gallery.html?section=native-controls[&mode=dark|light]. The parts the
     browser draws (time, select, checkbox, radio, slider, file, scrollbar) follow Calvin's
     light or dark; an embedded page and a web component keep what they had (calvin-8p3e).
     Fixed data, no backend. -->
<template>
  <div class="native-gallery" data-test="native-controls-gallery">
    <h1 class="native-gallery__title">What the browser draws</h1>
    <div class="native-gallery__grid">
      <!-- The embeds first: a phone's full-page shot leaves frames below the fold blank. -->
      <section class="native-gallery__card">
        <h2 class="native-gallery__label">Embedded pages keep their own background</h2>
        <div
          v-for="kind in ['transparent', 'painted']"
          :key="kind"
          class="native-gallery__frame"
          :data-test="`embed-${kind}`"
        >
          <IframeRenderer :schema="{ url: embedUrl(kind), title: `${kind} page` }" />
        </div>
      </section>
      <section class="native-gallery__card">
        <h2 class="native-gallery__label">A web component keeps its own look</h2>
        <WebComponentHost :schema="TILE" :data="null" plugin-id="gallery" plugin-name="Gallery" />
      </section>
      <section class="native-gallery__card">
        <h2 class="native-gallery__label">Calvin's own controls</h2>
        <TextField input-id="native-time" type="time" label="Screen on" model-value="06:30" />
        <TextField
          input-id="native-time-off"
          type="time"
          label="Screen on, disabled"
          model-value="06:30"
          disabled
        />
        <!-- A select on a phone, links on a wide screen. -->
        <ScreenSectionIndex :sections="SECTIONS" />
        <label class="native-gallery__check"><input type="checkbox" /> Not ticked</label>
        <label class="native-gallery__check"><input type="checkbox" checked /> Ticked</label>
        <label class="native-gallery__check"><input type="checkbox" disabled /> Disabled</label>
        <label class="native-gallery__check"><input type="radio" name="native" /> Not chosen</label>
        <label class="native-gallery__check">
          <input type="radio" name="native" checked /> Chosen
        </label>
        <RangeSlider :model-value="40" unit="%" aria-label="Brightness" />
        <input type="file" aria-label="Theme file" />
        <div class="native-gallery__scroll" tabindex="0" role="group" aria-label="A long list">
          <p v-for="n in 12" :key="n">Line {{ n }}</p>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import { nextTick, onMounted } from "vue";
import TextField from "@/components/ui/TextField.vue";
import RangeSlider from "@/components/ui/RangeSlider.vue";
import ScreenSectionIndex from "@/components/settings/shared/ScreenSectionIndex.vue";
import IframeRenderer from "@/components/plugins/renderers/IframeRenderer.vue";
import WebComponentHost from "@/components/plugins/WebComponentHost.vue";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  params.get("theme") ?? "calvin",
  params.get("mode") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);
for (const [key, value] of Object.entries(preset.vars)) {
  document.documentElement.style.setProperty(key, value);
}
document.documentElement.classList.toggle("dark", preset.dark);

const SECTIONS = [
  { id: "look", label: "Look" },
  { id: "power", label: "Screen power" },
];
// The host imports /api/plugins/gallery/static/<module>; this leads back to the source file.
const TILE = {
  element: "native-controls-tile",
  module: "../../../../src/dev/nativeControlsTile.js",
};
const embedUrl = kind => new URL(`/gallery-embed.html?kind=${kind}`, window.location.href).href;

onMounted(async () => {
  await nextTick();
  document.body.dataset.galleryReady = "";
});
</script>

<style scoped>
.native-gallery {
  min-height: 100vh;
  padding: var(--gap-3);
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}
.native-gallery__title {
  margin: 0 0 var(--gap-3);
  font-size: var(--text-title);
}
.native-gallery__label {
  margin: 0;
  font-size: var(--text-body);
}
.native-gallery__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr));
  gap: var(--gap-3);
  align-items: start;
}
.native-gallery__card {
  display: grid;
  gap: var(--gap-stack);
  min-width: 0;
  padding: var(--gap-4);
  background: var(--bg-1);
  border-radius: var(--radius-card);
}
.native-gallery__check {
  display: flex;
  align-items: center;
  gap: var(--gap-2);
  font-size: var(--text-body);
}
.native-gallery__card > input[type="file"] {
  max-width: 100%;
}
.native-gallery__scroll {
  height: 6rem;
  overflow-y: scroll;
  font-size: var(--text-body);
}
.native-gallery__frame {
  height: 5rem;
}
</style>
