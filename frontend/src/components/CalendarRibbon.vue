<template>
  <div
    ref="ribbonRef"
    class="ribbon"
    :class="{
      focused: isFocused,
      selected: isSelected,
      'continues-left': ribbon.continuesLeft,
      'continues-right': ribbon.continuesRight,
    }"
    :style="ribbonStyle"
    :title="eventTitle"
    tabindex="0"
    role="button"
    :aria-label="ariaLabel"
    @click="handleClick"
    @keydown.enter="handleClick"
    @keydown.space.prevent="handleClick"
    @focus="handleFocus"
  >
    <span v-if="ribbon.continuesLeft" class="ribbon-chevron" aria-hidden="true">‹</span>
    <!-- The title wins (calvin-efyr): the body wraps, so a duration tag that does
         not fit beside the whole title drops to a second line, which is clipped. -->
    <span class="ribbon-body">
      <span class="ribbon-line"
        ><span class="ribbon-title">{{ ribbon.event.title }}</span></span
      >
      <!-- A flex row drops this space; it keeps the visible text "title 3 days" for
           label-in-name checks that read the DOM without the layout. -->
      <template v-if="durationLabel">{{ " " }}</template>
      <span v-if="durationLabel" class="ribbon-line ribbon-line--tag"
        ><span class="ribbon-duration">{{ durationLabel }}</span></span
      >
    </span>
    <span v-if="ribbon.continuesRight" class="ribbon-chevron ribbon-chevron--end" aria-hidden="true"
      >›</span
    >
  </div>
</template>

<script setup>
import { computed, ref } from "vue";
import { useEventHelpers } from "../composables/useEventHelpers";

const props = defineProps({
  // A week segment from useMonthLayout: { event, startCol, span, lane,
  // continuesLeft, continuesRight }.
  ribbon: {
    type: Object,
    required: true,
  },
  // The date of the segment's first covered day — used when opening the event.
  date: {
    type: Date,
    required: true,
  },
  isFocused: {
    type: Boolean,
    default: false,
  },
  isSelected: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(["click", "focus"]);

const { getEventColor, getEventTitle } = useEventHelpers();

const ribbonRef = ref(null);
defineExpose({
  focus: () => ribbonRef.value?.focus(),
});

const eventColor = computed(() => getEventColor(props.ribbon.event));
const eventTitle = computed(() => getEventTitle(props.ribbon.event));

// Place the bar across its day columns and lane. Columns are 1-based in CSS
// grid; the band grid starts at the first day column, so startCol maps directly.
const ribbonStyle = computed(() => ({
  gridColumn: `${props.ribbon.startCol + 1} / span ${props.ribbon.span}`,
  gridRow: `${props.ribbon.lane + 1}`,
  "--ribbon-hue": eventColor.value,
}));

// A duration tag is only honest when the whole event lives inside this week —
// otherwise its true length runs off-screen and we let the chevron say so.
const durationLabel = computed(() => {
  if (props.ribbon.continuesLeft || props.ribbon.continuesRight) return "";
  if (props.ribbon.span === 1) return props.ribbon.event.all_day ? "all day" : "";
  return `${props.ribbon.span} days`;
});

const ariaLabel = computed(() => {
  // The title and the duration tag are one run of visible text, so the name
  // carries them as they read: a comma between them fails label-in-name.
  const parts = [[props.ribbon.event.title, durationLabel.value].filter(Boolean).join(" ")];
  if (props.ribbon.continuesLeft) parts.push("continues from earlier");
  if (props.ribbon.continuesRight) parts.push("continues");
  return parts.join(", ");
});

const handleClick = () => emit("click", props.ribbon.event, props.date);
const handleFocus = () => emit("focus", props.ribbon);
</script>

<style scoped>
.ribbon {
  display: flex;
  align-items: center;
  gap: 0.28rem;
  height: 100%;
  min-width: 0;
  /* The box's resting side geometry, named so a focused or selected ribbon can
     take back exactly what its thicker border and zero margin change. */
  --ribbon-pad-l: 0.45rem;
  --ribbon-pad-r: 0.45rem;
  --ribbon-bw-l: 2px;
  --ribbon-bw-r: 1px;
  --ribbon-mx-l: 0px;
  --ribbon-mx-r: 0px;
  padding: 0 var(--ribbon-pad-r) 0 var(--ribbon-pad-l);
  position: relative;
  font-family: var(--font-display);
  font-size: var(--fs-3xs);
  font-weight: var(--weight-strong);
  line-height: 1;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
  outline: none;
  box-sizing: border-box;
  /* Tinted glass, not paint: the source hue reads as a wash with a solid edge. */
  background: color-mix(in srgb, var(--ribbon-hue) 26%, var(--bg-1));
  border: 1px solid color-mix(in srgb, var(--ribbon-hue) 55%, transparent);
  border-left: 2px solid var(--ribbon-hue);
  border-radius: var(--radius-inset);
  transition: background var(--dur-fast);
}

/* FULL: restore the focus-shadow fade from before the audit (calvin-e70v).
   Standard keeps the cheaper background-only transition. */
[data-effects="full"] .ribbon {
  transition:
    background var(--dur-fast),
    box-shadow var(--dur-fast);
}

/* Endcaps carry the story: a squared, edge-bleeding end means the event runs
   past what you can see; a rounded end means it truly starts/ends here. */
.ribbon.continues-left {
  --ribbon-pad-l: 0.35rem;
  --ribbon-bw-l: 0px;
  --ribbon-mx-l: -1px;
  border-left: 0;
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
  margin-left: var(--ribbon-mx-l);
  -webkit-mask-image: linear-gradient(90deg, transparent 0, var(--mask-opaque) 10px);
  mask-image: linear-gradient(90deg, transparent 0, var(--mask-opaque) 10px);
}

.ribbon.continues-right {
  --ribbon-pad-r: 0.35rem;
  --ribbon-mx-r: -1px;
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
  margin-right: var(--ribbon-mx-r);
}

/* Title and duration tag. The tag is extra: a ribbon in the band already says
   "all day" or "several days", so it shows only when it fits beside the whole
   title. Otherwise it wraps to a second line, under the clip, and a narrow
   one-day ribbon (a phone's 56px column) shows its title, not "all da".
   Each line item is the body's full height, so the first line fills it and the
   text, which keeps its own box, stays centred in every state. */
.ribbon-body {
  display: flex;
  flex-wrap: wrap;
  align-content: flex-start;
  column-gap: 0.28rem;
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  overflow: hidden;
}

.ribbon-line {
  display: flex;
  align-items: center;
  min-width: 0;
  height: 100%;
}

.ribbon-line--tag {
  margin-left: auto;
  flex-shrink: 0;
}

.ribbon-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ribbon-duration {
  font-family: var(--font-data);
  font-size: var(--fs-3xs);
  letter-spacing: 0.02em;
  /* Full ink: --ink-2 is under 4.5:1 on an event's tint. */
  color: var(--ink);
}

.ribbon-chevron {
  flex-shrink: 0;
  font-weight: var(--weight-title);
  /* A raw hue can be too light to read (yellow): pull it toward the theme ink,
     the same 55% mix the tone-text tokens use. */
  color: color-mix(in srgb, var(--ribbon-hue) 55%, var(--ink));
  opacity: 0.9;
}

.ribbon-chevron--end {
  margin-left: auto;
}

.ribbon:hover {
  background: color-mix(in srgb, var(--ribbon-hue) 34%, var(--bg-1));
}

/* `.calendar-weeks` clips the ribbons, so every mark is painted inside the
   ribbon. A focused or selected one borrows 2px above and below with an equal
   negative margin, the room the strip has (its row gap and bottom padding): it
   grows to hold the marks (1px border + 3px padding, 4px in all), covers no
   other lane or day row, and nothing around it moves. Its sides take the same
   1px border, the endcap margins go (they would put the ring under the clip),
   and each side's padding gives back what that costs, so the text stays put. */
.ribbon:focus,
.ribbon.focused,
.ribbon.selected {
  --select-ring: color-mix(in srgb, var(--focus) 76%, var(--on-event-ink-dark));
  height: calc(100% + 4px);
  margin-block: -2px;
  margin-inline: 0;
  padding-block: 3px;
  padding-left: calc(var(--ribbon-mx-l) + var(--ribbon-bw-l) + var(--ribbon-pad-l) - 1px);
  padding-right: calc(var(--ribbon-pad-r) + var(--ribbon-bw-r) + var(--ribbon-mx-r) - 1px);
  border: 1px solid var(--bg-1);
  -webkit-mask-image: none;
  mask-image: none;
  z-index: var(--z-raised);
}

/* Focus is the ring outermost, then a 1px --bg-1 band; selection is the reverse,
   a 2px --bg-1 band (the border and a shadow) outermost and then the ring,
   darkened so it keeps 3:1 against it. */
.ribbon:focus,
.ribbon.focused {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
  box-shadow: inset 0 0 0 2px var(--bg-1);
}

.ribbon.selected {
  box-shadow:
    inset 0 0 0 1px var(--bg-1),
    inset 0 0 0 3px var(--select-ring);
}

/* Both: the focus ring and its band, with a 1px selection line inside them. */
.ribbon:focus.selected,
.ribbon.focused.selected {
  box-shadow:
    inset 0 0 0 2px var(--bg-1),
    inset 0 0 0 3px var(--select-ring);
}

/* High Contrast drops box shadows and recolours the rest. Focus is a solid 4px
   Highlight outline inside the ribbon, and selection a dashed line of its own
   just inside the border (an ::after, since the outline belongs to focus), so
   focused, selected and both look different. On a focused ribbon the line lies
   over the Highlight band, so its dashes turn Canvas. */
@media (forced-colors: active) {
  .ribbon:focus,
  .ribbon.focused {
    outline: 4px solid Highlight;
    outline-offset: -4px;
  }

  .ribbon.selected::after {
    content: "";
    position: absolute;
    inset: 0;
    border: 2px dashed Highlight;
    pointer-events: none;
  }

  .ribbon:focus.selected::after,
  .ribbon.focused.selected::after {
    border-color: Canvas;
  }
}
</style>
