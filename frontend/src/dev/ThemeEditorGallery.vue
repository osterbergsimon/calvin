<template>
  <main class="te-gallery" :data-state="state">
    <!-- A dialog covers the page, so each of its states has its own address. -->
    <ThemeEditorDialog
      v-if="['editor', 'faint', 'in-use', 'elsewhere', 'saving', 'error'].includes(state)"
      :model-value="true"
      :draft="draft"
      :start-options="START"
      :in-use="state === 'in-use'"
      :here="state !== 'elsewhere'"
      screen-name="Kitchen"
      :saving="state === 'saving'"
      :error="state === 'error' ? 'Couldn\'t save the theme. Try again.' : ''"
    />
    <ThemeFileDialog v-else-if="state === 'file'" :problem="CLASH" />
    <ThemeFileDialog v-else-if="state === 'file-reserved'" :problem="RESERVED" />
    <KeepLookBar v-else-if="state === 'keep'" />
    <template v-else>
      <h1>Theme editor parts</h1>
      <h2>Picker footer</h2>
      <ThemeActions />
      <h2>Under a card: a theme made here, and an installed one</h2>
      <ThemeCardActions v-for="theme in OWN" :key="theme.id" :theme="theme" />
      <h2>Preview: Sharp, Soft and Round</h2>
      <div class="te-gallery__previews">
        <ThemePreview
          v-for="corners in ['sharp', 'soft', 'round']"
          :key="corners"
          :draft="{ ...draft, corners }"
          :mode="mode"
        />
      </div>
    </template>
  </main>
</template>

<script setup>
import { reactive } from "vue";
import KeepLookBar from "../components/KeepLookBar.vue";
import ThemeActions from "../components/settings/theme/ThemeActions.vue";
import ThemeCardActions from "../components/settings/theme/ThemeCardActions.vue";
import ThemeEditorDialog from "../components/settings/theme/ThemeEditorDialog.vue";
import ThemeFileDialog from "../components/settings/theme/ThemeFileDialog.vue";
import ThemePreview from "../components/settings/theme/ThemePreview.vue";
import { KIOSK_ROOT_CLASS } from "../styles/breakpoints";
import { useLookTrialStore } from "../stores/lookTrial";
import { draftFrom } from "../utils/themeDraft";

const params = new URLSearchParams(window.location.search);
const state = params.get("state") || "editor";
const mode =
  params.get("mode") ||
  (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
document.documentElement.classList.add(mode);
// ?kiosk=1: the 800×480 wall's layout, not a phone turned sideways.
if (params.has("kiosk")) document.documentElement.classList.add(KIOSK_ROOT_CLASS);

const draft = reactive(draftFrom(null, { name: "Plum" }));
draft.light.focus = "#8a4fa3";
if (state === "faint") draft.light["ink-3"] = "#c0c4c8";

const START = [{ value: "calvin", label: "Calvin" }];
const OWN = [
  { id: "plum", name: "Plum", made_here: true },
  { id: "long", name: "Winter evening by the kitchen window" },
];
const CLASH = {
  code: "theme_exists",
  message: "A theme called Plum is already here.",
  name: "Plum",
  suggested_name: "Plum 2",
  can_replace: true,
};
const RESERVED = {
  code: "theme_exists",
  message: "Calvin keeps this theme's id for itself. It can be added as Evening 2.",
  name: "Evening",
  suggested_name: "Evening 2",
  can_replace: false,
  reserved: true,
};

// A still picture: the clock is stopped where it starts.
if (state === "keep") {
  const real = window.setInterval;
  window.setInterval = () => 0;
  useLookTrialStore().start({ id: "plum" });
  window.setInterval = real;
}
</script>

<style>
/* A gallery shows no motion of its own, so a still picture is the real colour. */
.dialog {
  animation: none !important;
}
</style>

<style scoped>
.te-gallery {
  min-height: 100vh;
  background: var(--bg-0);
  padding: var(--gap-4);
  font-family: var(--font-ui);
  color: var(--ink);
}

.te-gallery__previews {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: var(--gap-3);
}
</style>
