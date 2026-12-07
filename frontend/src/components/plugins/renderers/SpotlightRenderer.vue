<template>
  <div
    class="spotlight"
    :class="{
      'spotlight--noimage': hero && !showImage,
      'spotlight--state': failed || nothing,
    }"
    data-test="spotlight"
  >
    <!-- A failure is one plain sentence in the error tone; the plugin's own
         message stays in Settings, never on the wall. -->
    <div v-if="failed" class="spotlight__state spotlight__state--error" role="status">
      <p class="spotlight__state-title">
        <span class="spotlight__lamp calvin-plugin-lamp" aria-hidden="true"></span>{{ errorText }}
      </p>
      <p class="spotlight__state-help">{{ ERROR_HELP }}</p>
    </div>

    <div v-else-if="nothing" class="spotlight__state" data-test="spotlight-empty">
      <p class="spotlight__state-title">{{ emptyText }}</p>
      <p v-if="emptyHelp" class="spotlight__state-help">{{ emptyHelp }}</p>
    </div>

    <div v-else class="spotlight__layout">
      <component
        :is="heroUrl && isClickable(heroUrl, linkAction) ? 'button' : 'div'"
        v-if="hero"
        class="spotlight__hero"
        :type="heroUrl && isClickable(heroUrl, linkAction) ? 'button' : undefined"
        data-test="spotlight-hero"
        @click="heroUrl && isClickable(heroUrl, linkAction) && openLink(heroUrl, linkAction)"
      >
        <!-- The name below carries the meaning, so the photo is decorative.
             No text sits on it: nothing to lose in forced colours. -->
        <!-- Out of sight once it has failed; a retry loads unseen, so the hero
             stays type only until the photo is really there. -->
        <img
          v-if="imageSrc"
          v-show="showImage"
          :key="attempt"
          :src="imageSrc"
          alt=""
          class="spotlight__img"
          decoding="async"
          data-test="spotlight-img"
          @load="onImageLoad"
          @error="onImageError"
        />
        <span class="spotlight__hero-text">
          <span v-if="heroKicker" class="spotlight__kicker">{{ heroKicker }}</span>
          <span class="spotlight__title">{{ heroTitle }}</span>
          <span v-if="heroMeta" class="spotlight__meta">{{ heroMeta }}</span>
        </span>
      </component>
      <div v-else class="spotlight__state" data-test="spotlight-empty">
        <p class="spotlight__state-title">{{ emptyText }}</p>
        <p v-if="emptyHelp" class="spotlight__state-help">{{ emptyHelp }}</p>
      </div>

      <section v-if="items.length" class="spotlight__list" :aria-label="listTitle || undefined">
        <h3 v-if="listTitle" class="spotlight__list-title">{{ listTitle }}</h3>
        <!-- The rows' own box, under the heading: the fit measures the ul's
             parent, so that parent must be exactly the rows' room.
             A list that scrolls is a tab stop, so the keyboard can scroll it
             even when no row is a button. -->
        <div class="spotlight__rows-box">
          <ul
            ref="listEl"
            class="spotlight__rows"
            :class="shadeClass"
            :style="clampStyle"
            :tabindex="showShade ? 0 : undefined"
          >
            <li v-for="(item, idx) in items" :key="itemKey(item, idx)" class="spotlight__item">
              <component
                :is="isClickable(itemUrl(item), linkAction) ? 'button' : 'span'"
                class="spotlight__row"
                :class="{ 'spotlight__row--clickable': isClickable(itemUrl(item), linkAction) }"
                :type="isClickable(itemUrl(item), linkAction) ? 'button' : undefined"
                @click="
                  isClickable(itemUrl(item), linkAction) && openLink(itemUrl(item), linkAction)
                "
              >
                <span class="spotlight__day">{{ itemDay(item) }}</span>
                <span v-if="itemMain(item)" class="spotlight__main">
                  <span class="spotlight__name">{{ itemMain(item) }}</span>
                  <span v-if="itemMore(item)" class="spotlight__more">{{ itemMore(item) }}</span>
                </span>
                <span v-else class="spotlight__none">{{ noneText }}</span>
              </component>
            </li>
          </ul>
        </div>
      </section>
    </div>

    <HandoffOverlay
      v-if="overlay?.kind === 'handoff'"
      :url="overlay.url"
      :embed-refused="Boolean(overlay.embedRefused)"
      :blocked="Boolean(overlay.blocked)"
      @close="closeOverlay"
      @embed="openEmbedded"
    />
    <EmbedOverlay
      v-else-if="overlay?.kind === 'embed'"
      :url="overlay.url"
      @close="closeOverlay"
      @fallback="fallbackToHandoff"
    />
  </div>
</template>

<script setup>
// spotlight: one hero (an optional photo, a display-face name and a meta line)
// and a list of the rest (a day, a main line, an optional second line). Mealie
// direction C (docs/design/2026-12-06-mealie-card-directions.md §5); reusable
// for any "next thing first" panel. The layout follows the region's own size
// through a container query, never the viewport.
import { computed, ref, watch } from "vue";
import { resolvePath } from "../../../utils/jsonPath";
import { applyFormat } from "../../../utils/formatters";
import { useLinkOpen } from "../../../composables/useLinkOpen";
import { useFitScroll } from "../../../composables/useFitScroll.js";
import HandoffOverlay from "../overlays/HandoffOverlay.vue";
import EmbedOverlay from "../overlays/EmbedOverlay.vue";
import { pluginImageUrl, PLUGIN_IMAGE_WIDTH } from "../../../utils/pluginImage.js";

const props = defineProps({
  schema: { type: Object, required: true },
  data: { type: [Object, Array, null], default: null },
  // The plugin instance id: image ids in the payload are fetched through
  // Calvin's cached image route for this instance.
  pluginId: { type: String, default: "" },
  linkAction: { type: String, default: null },
  // Moves on every successful poll; `data` does not when the payload is the
  // same, because the query keeps the old object.
  dataUpdatedAt: { type: Number, default: 0 },
});

// Host copy, shared in spirit with card-grid's failure state (CLV-539): the
// reason is in Settings, so the wall never shows developer words.
const ERROR_HELP = "Calvin tries again on its own. Settings › Plugins shows what went wrong.";

const { overlay, isClickable, openLink, closeOverlay, fallbackToHandoff, openEmbedded } =
  useLinkOpen(() => props.linkAction);

const at = (source, path) => (path ? resolvePath(source, path) : undefined);
const text = value => (value == null || value === "" ? "" : String(value));

const failed = computed(() => Boolean(at(props.data, props.schema.error_path)));
const errorText = computed(() => props.schema.error_text || "Couldn't get this");
const emptyText = computed(() => props.schema.empty_text || "Nothing planned");
const emptyHelp = computed(() => props.schema.empty_help || "");

const heroSpec = computed(() => props.schema.hero || {});
const hero = computed(() => {
  const value = at(props.data, heroSpec.value.path);
  if (!value || typeof value !== "object") return null;
  // A hero needs a name to stand for; without one it is not drawn.
  return text(at(value, heroSpec.value.title_path)) ? value : null;
});
const heroTitle = computed(() =>
  text(applyFormat(at(hero.value, heroSpec.value.title_path), heroSpec.value.title_format))
);
const heroKicker = computed(() =>
  text(
    heroSpec.value.kicker_path ? at(hero.value, heroSpec.value.kicker_path) : heroSpec.value.kicker
  )
);
const heroMeta = computed(() =>
  text(applyFormat(at(hero.value, heroSpec.value.meta_path), heroSpec.value.meta_format))
);
const heroUrl = computed(() => text(at(hero.value, heroSpec.value.click_url_path)) || null);

const imageSrc = computed(() => {
  if (!hero.value) return "";
  const id = text(at(hero.value, heroSpec.value.image_id_path));
  if (id) return pluginImageUrl(props.pluginId, id, PLUGIN_IMAGE_WIDTH);
  return text(at(hero.value, heroSpec.value.image_url_path));
});
const imageFailed = ref(false);
const retrying = ref(false);
// Each value is a new <img>, and so a new request for the same URL.
const attempt = ref(0);
function onImageLoad() {
  imageFailed.value = false;
  retrying.value = false;
}
function onImageError() {
  imageFailed.value = true;
  retrying.value = false;
}
watch(imageSrc, onImageLoad);
// A failed photo is tried again after each poll: one bad answer must not leave
// the wall type-only for good. A retry still loading is left to finish.
watch([() => props.data, () => props.dataUpdatedAt], () => {
  if (!imageFailed.value || retrying.value) return;
  retrying.value = true;
  attempt.value += 1;
});
const showImage = computed(() => Boolean(imageSrc.value) && !imageFailed.value);

const listSpec = computed(() => props.schema.list || {});
const listTitle = computed(() =>
  text(listSpec.value.title_path ? at(props.data, listSpec.value.title_path) : listSpec.value.title)
);
const items = computed(() => {
  const slice = at(props.data, listSpec.value.items_path);
  return Array.isArray(slice) ? slice : [];
});
const itemSpec = computed(() => listSpec.value.item || {});
const noneText = computed(() => listSpec.value.none_text || "Nothing planned");
const itemDay = item => text(at(item, itemSpec.value.day_path));
const itemMain = item => text(at(item, itemSpec.value.main_path));
const itemMore = item => text(at(item, itemSpec.value.more_path));
const itemUrl = item => text(at(item, itemSpec.value.click_url_path)) || null;
const itemKey = (item, idx) => itemDay(item) || idx;

// Nothing to show at all: one statement, sized to its text.
const nothing = computed(() => !failed.value && !hero.value && items.value.length === 0);

// The list keeps whole rows on a touch wall and scrolls under a pointer, the
// same fit rule card-grid uses.
const listEl = ref(null);
const { clampStyle, shadeClass, showShade } = useFitScroll(listEl, {
  axis: "block",
  itemSelector: ".spotlight__item",
  data: () => props.data,
});
</script>

<style scoped>
/* The renderer's own box is the size container: its width picks one or two
   columns, its height drops second lines on the short wall. It fills the panel
   body (a flex column), so the size it reads is the region's. */
.spotlight {
  container: spotlight / size;
  flex: 1 1 auto;
  block-size: 100%;
  min-block-size: 0;
  min-inline-size: 0;
}

/* A container query styles descendants only, so the grid is one level in.
   Stacked: hero over list; the list takes what is left and scrolls or clamps. */
.spotlight__layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  gap: var(--gap-4);
  block-size: 100%;
  min-inline-size: 0;
}

.spotlight__layout > * {
  min-inline-size: 0;
}

@container spotlight (width >= 44rem) {
  .spotlight__layout {
    grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
    grid-template-rows: minmax(0, 1fr);
    align-items: start;
  }
  /* The hero never runs past the region: the photo gives way first, so the
     kicker, the name and the meta line always fit. */
  .spotlight__hero {
    max-block-size: 100%;
  }
}

/* ---- hero ---- */
.spotlight__hero {
  display: flex;
  flex-direction: column;
  gap: var(--gap-3);
  min-inline-size: 0;
  min-block-size: 0;
  /* Room for the inset focus ring, so the photo never paints over it. */
  padding: var(--gap-1);
  font: inherit;
  color: inherit;
  text-align: start;
  background: none;
  border: 0;
  border-radius: var(--radius-card);
}

button.spotlight__hero {
  cursor: pointer;
}

/* Inset: the hero starts at the top of a panel body that clips, so a ring
   outside it would lose its top edge. */
.spotlight__hero:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

/* A fixed ratio reserves the photo's box before it loads, so nothing moves. In
   the stacked layout the photo never takes more than about a third of the
   region, so the list keeps room. */
.spotlight__img {
  display: block;
  inline-size: 100%;
  aspect-ratio: 16 / 10;
  max-block-size: 36cqb;
  /* The photo is what gives way when the region is short. */
  flex: 0 1 auto;
  min-block-size: 0;
  object-fit: cover;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--bg-2);
}

@container spotlight (width >= 44rem) {
  .spotlight__img {
    max-block-size: none;
  }
}

.spotlight__hero-text {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: var(--gap-1);
  min-inline-size: 0;
}

.spotlight__kicker {
  font-family: var(--font-ui);
  font-size: 0.9em;
  font-weight: var(--weight-strong);
  color: var(--ink-2);
}

/* The one display-face use: the hero's name, not a panel title. */
.spotlight__title {
  font-family: var(--font-display);
  font-size: 1.7em;
  font-weight: var(--weight-title);
  line-height: 1.1;
  color: var(--ink);
  overflow-wrap: anywhere;
  /* A long recipe name stops at three lines rather than pushing the meta line
     out of the region. */
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  overflow: hidden;
}

/* No photo: the name is the picture, so it grows. */
.spotlight--noimage .spotlight__title {
  font-size: 2.125em;
}

.spotlight__meta {
  font-family: var(--font-ui);
  font-size: 0.9em;
  color: var(--ink-2);
}

/* ---- list ---- */
/* The list fills its grid cell, so its rows clamp or scroll inside it. */
.spotlight__list {
  display: flex;
  flex-direction: column;
  align-self: stretch;
  min-block-size: 0;
}

.spotlight__rows-box {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-block-size: 0;
}

.spotlight__list-title {
  margin: 0 0 var(--gap-1);
  padding: 0 var(--gap-2);
  font-family: var(--font-ui);
  font-size: 1em;
  font-weight: var(--weight-title);
  color: var(--ink);
}

.spotlight__rows {
  flex: 1 1 auto;
  min-block-size: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.spotlight__rows:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

.spotlight__item + .spotlight__item {
  border-top: 1px solid var(--line-soft);
}

/* A row is one 44px target, end to end; every main line starts at the same x. */
.spotlight__row {
  display: grid;
  grid-template-columns: 6.5em minmax(0, 1fr);
  column-gap: var(--gap-3);
  align-items: baseline;
  align-content: center;
  inline-size: 100%;
  min-block-size: var(--touch-target);
  padding: var(--gap-2);
  font: inherit;
  color: inherit;
  text-align: start;
  background: none;
  border: 0;
  border-radius: var(--radius-control);
}

.spotlight__row--clickable {
  cursor: pointer;
}

.spotlight__row--clickable:hover {
  background: color-mix(in srgb, var(--ink) 4%, transparent);
}

/* Inset, because the list clips its overflow. */
.spotlight__row:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

.spotlight__day {
  font-family: var(--font-ui);
  font-size: 0.9em;
  font-weight: var(--weight-title);
  color: var(--ink);
}

.spotlight__main {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
}

.spotlight__name {
  font-family: var(--font-ui);
  font-size: 1em;
  line-height: 1.3;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.spotlight__more {
  font-family: var(--font-ui);
  font-size: 0.8em;
  color: var(--ink-2);
  overflow-wrap: anywhere;
}

.spotlight__none {
  font-family: var(--font-ui);
  font-size: 0.9em;
  color: var(--ink-3);
}

/* A narrow region puts the day over its line. */
@container spotlight (width < 22rem) {
  .spotlight__row {
    grid-template-columns: minmax(0, 1fr);
  }
}

/* The short wall (800x480): a wider, lower photo so the name keeps its size,
   and one line per day so the whole week fits. */
@container spotlight (width >= 44rem) and (height < 26rem) {
  .spotlight__img {
    aspect-ratio: 2 / 1;
  }
  .spotlight__more {
    display: none;
  }
}

/* A short stacked region (a split on the 800x480 wall): a small, low photo,
   a smaller name on two lines and one line per day, so whole rows still show.
   Shorter still, the photo goes and the hero is type only. */
@container spotlight (width < 44rem) and (height < 30rem) {
  .spotlight__img {
    aspect-ratio: 3 / 1;
    max-block-size: 22cqb;
  }
  .spotlight__title,
  .spotlight--noimage .spotlight__title {
    font-size: 1.3em;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .spotlight__more {
    display: none;
  }
}

@container spotlight (width < 44rem) and (height < 22rem) {
  .spotlight__img {
    display: none;
  }
}

/* ---- whole-panel and hero-slot states ---- */
.spotlight__state {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: var(--gap-2);
  padding: var(--gap-2);
  min-inline-size: 0;
}

/* A whole-panel statement takes the region and sits in its middle, as the
   mock draws it. */
.spotlight--state > .spotlight__state {
  block-size: 100%;
  align-items: center;
  text-align: center;
}

.spotlight__state-title {
  display: flex;
  align-items: center;
  gap: var(--gap-2);
  margin: 0;
  font-family: var(--font-ui);
  font-size: 1.15em;
  font-weight: var(--weight-title);
  color: var(--ink);
}

.spotlight__state-help {
  max-inline-size: 34em;
  margin: 0;
  font-family: var(--font-ui);
  font-size: 0.9em;
  color: var(--ink-2);
}

.spotlight__state--error .spotlight__state-title {
  color: var(--err-text);
}

/* The shape is the plugin vocabulary's lamp; the tone is the error's. */
.spotlight__lamp {
  background: var(--err);
}

@media (forced-colors: active) {
  .spotlight__lamp {
    background: CanvasText;
  }
  .spotlight__img {
    border-color: CanvasText;
  }
}
</style>
