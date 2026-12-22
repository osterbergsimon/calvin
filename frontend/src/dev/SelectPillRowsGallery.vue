<!-- Dev-only: /ui-gallery.html?section=select-pill&state=same|apart|hover[&theme=ocean][&mode=dark].
     A searchable SelectPill held open on its rows: "same" has the chosen row and the
     keyboard's row on one entry, "apart" has the keyboard one row below the chosen one,
     "hover" is "apart" with the pointer's wash forced on a third row.
     Fixed data, no backend. -->
<template>
  <div class="select-pill-gallery" data-test="select-pill-gallery">
    <h1 class="select-pill-gallery__title">
      List rows:
      {{
        {
          same: "chosen row is the keyboard row",
          apart: "keyboard row below the chosen row",
          hover: "chosen, keyboard and hovered rows",
        }[state]
      }}
    </h1>
    <div ref="row" class="select-pill-gallery__row">
      <span>Holidays</span>
      <SelectPill
        v-model="country"
        :options="COUNTRIES"
        searchable
        search-label="Search countries"
        aria-label="Holidays"
      />
    </div>
  </div>
</template>

<script setup>
import { nextTick, onMounted, ref } from "vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const state = ["apart", "hover"].includes(params.get("state")) ? params.get("state") : "same";
const preset = galleryTheme(
  params.get("theme") ?? "calvin",
  params.get("mode") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);
// The list teleports to <body>, so the theme goes on the root.
for (const [key, value] of Object.entries(preset.vars)) {
  document.documentElement.style.setProperty(key, value);
}
document.documentElement.classList.toggle("dark", preset.dark);

const COUNTRIES = ["Belgium", "Canada", "Denmark", "Finland", "France", "Germany", "Iceland"].map(
  name => ({ value: name, label: name })
);
const country = ref("Denmark");
const row = ref(null);

onMounted(async () => {
  await nextTick();
  row.value.querySelector("button").click();
  if (state !== "same") {
    await nextTick();
    await nextTick();
    document
      .querySelector(".pill__search-input")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  }
  await nextTick();
  if (state === "hover") {
    document.querySelectorAll(".pill__opt")[5]?.setAttribute("data-hover", "");
  }
  document.body.dataset.galleryReady = "";
});
</script>

<style scoped>
.select-pill-gallery {
  min-height: 100vh;
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.select-pill-gallery__title {
  margin: 0;
  padding: var(--gap-3);
  font-size: var(--fs-2xs);
  color: var(--ink-3);
}

.select-pill-gallery__row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--gap-3);
  padding: 0 var(--gap-3);
}
</style>

<!-- Unscoped: the list teleports to <body>. Holds SelectPill's hover wash still for a
     shot; a11y/select-pill-rows.spec.js checks it against a real pointer. -->
<style>
.pill__opt:where([data-hover]) {
  background: color-mix(in srgb, var(--ink) 6%, var(--bg-1));
}
@media (forced-colors: active) {
  .pill__opt:where([data-hover]) {
    outline: 1px dashed CanvasText;
    outline-offset: -2px;
  }
}
</style>
