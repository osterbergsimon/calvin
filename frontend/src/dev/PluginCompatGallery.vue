<!-- Dev-only: /ui-gallery.html?section=plugin-compat. Plugin cards and catalog
     rows that depend on the Calvin version, with fixed data and no backend. -->
<template>
  <div
    class="compat-gallery"
    :class="{ dark: preset.dark }"
    :style="preset.vars"
    data-theme="calvin"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="plugin-compat-gallery"
  >
    <h1 class="compat-gallery__title">Plugins and the Calvin version</h1>

    <section v-for="card in CARDS" :key="card.id" :data-test="`gallery-compat-${card.id}`">
      <h2 class="compat-gallery__label">{{ card.label }}</h2>
      <PluginCard :plugin="card.plugin" :instances="card.instances" v-bind="card.props" />
    </section>

    <section data-test="gallery-compat-catalog">
      <h2 class="compat-gallery__label">Catalog rows: can't add, can't update, fine</h2>
      <SettingsSection id="gallery-plugin-compat-install" title="Install">
        <PluginInstaller :catalog-plugins="CATALOG" />
      </SettingsSection>
    </section>
  </div>
</template>

<script setup>
import PluginCard from "@/components/settings/specialized/PluginCard.vue";
import PluginInstaller from "@/components/settings/specialized/PluginInstaller.vue";
import SettingsSection from "@/components/settings/shell/SettingsSection.vue";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const preset = galleryTheme(
  "calvin",
  params.get("mode") ??
    params.get("theme") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);

const REQUIRES = ">=0.1.0-rc.4";
const mealie = (over = {}) => ({
  id: "mealie",
  name: "Mealie",
  type: "service",
  version: "2.1.0",
  enabled: true,
  _installed: true,
  ...over,
});
const off = (over = {}) =>
  mealie({
    version: "2.2.0",
    enabled: false,
    needs_calvin: { requires: REQUIRES, update_helps: true },
    ...over,
  });
const card = (id, label, plugin, props = {}) => ({
  id,
  label,
  plugin,
  props,
  instances: [{ id: "kitchen" }],
});

const CARDS = [
  card("update", "Update available", mealie(), { latestVersion: "2.2.0" }),
  card("updating", "Updating", mealie(), { latestVersion: "2.2.0", updating: true }),
  card("blocked", "A newer version needs a newer Calvin", mealie(), {
    blockedUpdate: { version: "2.2.0", requires: REQUIRES, updateHelps: true },
  }),
  card("turned-off", "Turned off", mealie({ enabled: false })),
  card("off", "Off: needs a newer Calvin", off()),
  card(
    "too-new",
    "Off: Calvin is newer than the plugin allows",
    off({ needs_calvin: { requires: "<0.1.0", update_helps: false } })
  ),
  card(
    "unreadable",
    "Off: the requirement can't be read",
    off({ needs_calvin: { requires: "~=1", update_helps: false } })
  ),
  card(
    "broken",
    "Couldn't start",
    mealie({ enabled: false, load_error: "ModuleNotFoundError: No module named 'mealie_client'" })
  ),
];

const entry = (id, name, description, over = {}) => ({
  id,
  name,
  description,
  type: "service",
  version: "2.2.0",
  path: id,
  compatible: true,
  ...over,
});
const needs = { compatible: false, requires_calvin: REQUIRES };
const CATALOG = [
  entry("mealie", "Mealie", "This week's meal plan from your Mealie server.", needs),
  entry("homey", "Homey", "Switches and sensors from your Homey.", {
    ...needs,
    _installed: true,
    _installedVersion: "2.1.0",
  }),
  entry("yr", "Yr weather", "The forecast for a place you choose."),
];
</script>

<style scoped>
.compat-gallery {
  display: grid;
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

.compat-gallery__title {
  font-family: var(--font-display);
  font-size: var(--text-display);
}

.compat-gallery__label {
  margin-bottom: var(--gap-inline);
  font-size: var(--text-meta);
  color: var(--ink-2);
}
</style>
