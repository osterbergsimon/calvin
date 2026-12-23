<template>
  <div
    ref="eventItemRef"
    class="event-item"
    :class="{
      focused: isFocused,
      selected: isSelected,
      'event-start': event._isStart,
      'event-end': event._isEnd,
      'event-middle': event._isMiddle,
      'event-multi-day': event._isMultiDay,
    }"
    :style="{ backgroundColor: eventColor, '--on-event': eventInk }"
    role="button"
    :aria-label="showFullText ? undefined : eventTitle"
    tabindex="0"
    @click="handleClick"
    @keydown.enter="handleClick"
    @keydown.space.prevent="handleClick"
    @focus="handleFocus"
  >
    <span v-if="showFullText" class="event-text">
      {{ displayText }}
    </span>
    <span v-else class="event-continuation">
      <span class="continuation-arrow">←</span>
      <span class="continuation-text">{{ event.title }}</span>
    </span>
  </div>
</template>

<script setup>
import { computed, ref } from "vue";
import { useEventHelpers } from "../composables/useEventHelpers";

const props = defineProps({
  event: {
    type: Object,
    required: true,
  },
  dayIndex: {
    type: Number,
    required: true,
  },
  eventIndex: {
    type: Number,
    required: true,
  },
  dayDate: {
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

const { getEventColor, getEventInk, getEventTitle, getEventDisplayText } = useEventHelpers();

const eventItemRef = ref(null);

defineExpose({
  focus: () => {
    if (eventItemRef.value) {
      eventItemRef.value.focus();
    }
  },
});

// Computed properties
const eventColor = computed(() => getEventColor(props.event));
const eventInk = computed(() => getEventInk?.(props.event) || "var(--on-event-ink)");
const eventTitle = computed(() => getEventTitle(props.event));
const displayText = computed(() => getEventDisplayText(props.event));

// Show full text for start events or single-day events
const showFullText = computed(() => props.event._isStart || !props.event._isMultiDay);

// Event handlers
const handleClick = () => {
  emit("click", props.event, props.dayDate);
};

const handleFocus = () => {
  emit("focus", props.dayIndex, props.eventIndex);
};
</script>

<style scoped>
.event-item {
  /* The week strip sets these two in its narrower steps (weekStripLayout). */
  font-size: var(--week-chip-fs, var(--fs-2xs));
  --chip-pad-inline: var(--week-space, 0.5rem);
  padding: 0.25rem var(--chip-pad-inline);
  border-radius: var(--radius-inset);
  color: var(--on-event, var(--on-event-ink));
  white-space: normal;
  overflow-wrap: break-word;
  word-wrap: break-word;
  word-break: break-word;
  overflow: hidden;
  overflow-x: clip; /* Prevent horizontal overflow from long event names */
  cursor: pointer;
  /* Only opacity and transform animate: the hover lift is compositor work,
     while `all` also repainted border, shadow and background on the Pi. */
  transition:
    opacity var(--dur),
    transform var(--dur);
  border: 2px solid transparent;
  outline: none;
  position: relative;
  flex-shrink: 0;
  flex-grow: 0;
  max-width: 100%;
  width: 100%; /* Ensure event items don't exceed cell width */
  box-sizing: border-box;
  line-height: 1.3;
  /* Allow event text to wrap and expand vertically when space is available */
  /* The parent container will naturally limit the height */
}

/* FULL: the focus border and shadow fade in (calvin-e70v). Standard keeps the
   compositor-only lift. Never transition border width or padding: they offset
   each other at rest and on focus but not in between, so a title rewraps, the
   day list shrinks and loses its scroll offset (calvin-b898, CLV-519). */
[data-effects="full"] .event-item {
  /* A property listed without a duration does not ease. */
  transition:
    all var(--dur),
    border-width,
    padding;
}

/* Multi-day events get special styling via event-start, event-end, event-middle classes.
   Their 1px endcap sides take --chip-pad-cap where a view sets it (the narrow week view). */

.event-item.event-start {
  border-top-left-radius: var(--radius-inset);
  border-bottom-left-radius: var(--radius-inset);
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
  /* Reduce negative margin to prevent grid expansion */
  margin-right: calc(-1 * clamp(0.02rem, 0.1vw, 0.05rem));
  z-index: var(--z-raised);
  border-right: 1px dashed color-mix(in srgb, var(--on-event, var(--on-event-ink)) 30%, transparent);
  /* Ensure negative margin doesn't cause cell expansion */
  position: relative;
  padding-right: var(--chip-pad-cap, var(--chip-pad-inline));
}

.event-item.event-end {
  border-top-right-radius: var(--radius-inset);
  border-bottom-right-radius: var(--radius-inset);
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
  /* Reduce negative margin to prevent grid expansion */
  margin-left: calc(-1 * clamp(0.02rem, 0.1vw, 0.05rem));
  z-index: var(--z-raised);
  border-left: 1px dashed color-mix(in srgb, var(--on-event, var(--on-event-ink)) 30%, transparent);
  /* Ensure negative margin doesn't cause cell expansion */
  position: relative;
  padding-left: var(--chip-pad-cap, var(--chip-pad-inline));
}

.event-item.event-middle {
  border-radius: 0;
  /* Reduce negative margins to prevent grid expansion */
  margin-left: calc(-1 * clamp(0.02rem, 0.1vw, 0.05rem));
  margin-right: calc(-1 * clamp(0.02rem, 0.1vw, 0.05rem));
  z-index: var(--z-raised);
  border-left: 1px dashed color-mix(in srgb, var(--on-event, var(--on-event-ink)) 30%, transparent);
  border-right: 1px dashed color-mix(in srgb, var(--on-event, var(--on-event-ink)) 30%, transparent);
  /* Ensure negative margins don't cause cell expansion */
  position: relative;
  padding-left: var(--chip-pad-cap, var(--chip-pad-inline));
  padding-right: var(--chip-pad-cap, var(--chip-pad-inline));
}

.event-continuation {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  width: 100%;
  font-size: inherit;
  /* Full chip ink, never dimmed by opacity: at 0.9 the text fell to 4.11:1 on
     --event-4 at 9.6px (CLV-530). The arrow below stays a quieter glyph and
     clears the 3:1 non-text minimum on every shipped colour. */
  padding: 0;
  line-height: inherit;
}

.continuation-arrow {
  font-size: 1em;
  opacity: 0.7;
  flex-shrink: 0;
  line-height: inherit;
}

.continuation-text {
  overflow-wrap: break-word;
  word-wrap: break-word;
  word-break: break-word;
  white-space: normal;
  flex: 1;
  text-align: left;
  font-weight: var(--weight-strong);
  line-height: inherit;
  font-size: inherit;
}

.event-text {
  display: inline;
  overflow-wrap: break-word;
  word-wrap: break-word;
  word-break: break-word;
  max-width: 100%;
}

/* Hover is the lift alone: fading the chip would drop its ink below 4.5:1. */
.event-item:hover {
  transform: scale(1.02);
}

/* The ring is painted inside the chip: `.day-events` clips the cell, so an
   outer shadow lost its top and right edges. The outline covers the 2px
   --on-event border; the inset shadow paints a second 2px --on-event band
   inside it, so the ring never touches the event fill, where it would fall
   below 3:1 for several event colours. */
.event-item:focus,
.event-item.focused {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
  /* Endcaps keep a 2px dashed vertical edge; focus makes every side solid so
     the separator stays a full 2px under the outline without a width shift. */
  border-width: 2px;
  border-style: solid;
  border-color: var(--on-event, var(--on-event-ink));
  box-shadow: inset 0 0 0 2px var(--on-event, var(--on-event-ink));
  z-index: var(--z-sticky);
  position: relative;
}

.event-item.event-start.focused,
.event-item.event-end.focused,
.event-item.event-middle.focused {
  z-index: var(--z-sticky);
}

/* The endcap side border grows from 1px to 2px on focus or selection; take
   that 1px back from the inline padding on the same side, so the text box
   keeps its resting width through rest, focus, selection and both. */
.event-item.event-start:focus,
.event-item.event-start.focused,
.event-item.event-start.selected {
  padding-right: calc(var(--chip-pad-cap, var(--chip-pad-inline)) - 1px);
}
.event-item.event-end:focus,
.event-item.event-end.focused,
.event-item.event-end.selected {
  padding-left: calc(var(--chip-pad-cap, var(--chip-pad-inline)) - 1px);
}
.event-item.event-middle:focus,
.event-item.event-middle.focused,
.event-item.event-middle.selected {
  padding-left: calc(var(--chip-pad-cap, var(--chip-pad-inline)) - 1px);
  padding-right: calc(var(--chip-pad-cap, var(--chip-pad-inline)) - 1px);
}

/* The selection ring sits inside the chip too, for the same reason: a 2px
   --on-event band, then the ring (focus is the reverse: ring, then band). The
   ring is darkened so it keeps 3:1 against that band, white or black, in every
   built-in theme. */
.event-item.selected {
  --select-ring: color-mix(in srgb, var(--focus) 76%, var(--on-event-ink-dark));
  border: 2px solid var(--on-event, var(--on-event-ink));
  box-shadow: inset 0 0 0 2px var(--select-ring);
}

/* Focused and selected shows both: the focus ring, its --on-event separator and
   a 1px selection line inside it. */
.event-item:focus.selected,
.event-item.focused.selected {
  box-shadow:
    inset 0 0 0 2px var(--on-event, var(--on-event-ink)),
    inset 0 0 0 3px var(--select-ring);
}

/* Responsive styles for smaller screens and portrait mode */
@media (--bp-phone), (orientation: portrait) {
  .event-item {
    --chip-pad-inline: clamp(0.2rem, 0.75vw, 0.5rem);
    font-size: clamp(var(--fs-3xs), 1.5vw, var(--fs-2xs));
    padding-block: clamp(0.125rem, 0.5vw, 0.25rem);
    line-height: 1.2;
  }

  .event-continuation {
    gap: clamp(0.1rem, 0.3vw, 0.25rem);
  }

  .event-item.event-start {
    margin-right: calc(-1 * clamp(0.01rem, 0.08vw, 0.04rem));
  }

  .event-item.event-end {
    margin-left: calc(-1 * clamp(0.01rem, 0.08vw, 0.04rem));
  }

  .event-item.event-middle {
    margin-left: calc(-1 * clamp(0.01rem, 0.08vw, 0.04rem));
    margin-right: calc(-1 * clamp(0.01rem, 0.08vw, 0.04rem));
  }
}

/* Extra small screens - more aggressive scaling */
@media (--bp-phone) {
  .event-item {
    --chip-pad-inline: clamp(0.15rem, 0.75vw, 0.35rem);
    font-size: clamp(var(--fs-3xs), 1.8vw, var(--fs-micro));
    padding-block: clamp(0.125rem, 0.5vw, 0.15rem);
  }

  .event-continuation {
    gap: clamp(0.05rem, 0.25vw, 0.15rem);
  }

  .event-item.event-start {
    margin-right: calc(-1 * clamp(0.01rem, 0.05vw, 0.03rem));
  }

  .event-item.event-end {
    margin-left: calc(-1 * clamp(0.01rem, 0.05vw, 0.03rem));
  }

  .event-item.event-middle {
    margin-left: calc(-1 * clamp(0.01rem, 0.05vw, 0.03rem));
    margin-right: calc(-1 * clamp(0.01rem, 0.05vw, 0.03rem));
  }
}

/* Portrait mode with limited height - ensure everything fits */
@media (orientation: portrait) and (max-height: 800px) {
  .event-item {
    --chip-pad-inline: clamp(0.15rem, 0.75vh, 0.35rem);
    font-size: clamp(var(--fs-3xs), 1.8vh, var(--fs-micro));
    padding-block: clamp(0.125rem, 0.5vh, 0.15rem);
  }

  .event-continuation {
    gap: clamp(0.05rem, 0.25vh, 0.15rem);
  }

  .event-item.event-start {
    margin-right: calc(-1 * clamp(0.01rem, 0.05vh, 0.03rem));
  }

  .event-item.event-end {
    margin-left: calc(-1 * clamp(0.01rem, 0.05vh, 0.03rem));
  }

  .event-item.event-middle {
    margin-left: calc(-1 * clamp(0.01rem, 0.05vh, 0.03rem));
    margin-right: calc(-1 * clamp(0.01rem, 0.05vh, 0.03rem));
  }
}

/* Very small portrait screens - maximum compression */
@media (orientation: portrait) and (max-height: 600px) {
  .event-item {
    --chip-pad-inline: 0.15rem;
    font-size: var(--fs-3xs);
    padding-block: 0.125rem;
  }

  .event-continuation {
    gap: 0.05rem;
  }

  .event-item.event-start {
    margin-right: -0.01rem;
  }

  .event-item.event-end {
    margin-left: -0.01rem;
  }

  .event-item.event-middle {
    margin-left: -0.01rem;
    margin-right: -0.01rem;
  }
}

/* A focused or selected chip keeps its whole box inside the cell: the endcap
   margins and the hover lift would otherwise push it under the day-cell clip.
   This comes after the responsive margins so it wins at every width. */
.event-item:focus,
.event-item.focused,
.event-item.selected {
  margin-inline: 0;
  transform: none;
}
.event-item:focus:hover,
.event-item.focused:hover,
.event-item.selected:hover {
  transform: none;
}

/* High Contrast thickens the outline and keeps it inside the cell, so focus
   changes thickness as well as colour and the day cell cannot clip it. */
@media (forced-colors: active) {
  .event-item:focus,
  .event-item.focused {
    outline: 4px solid Highlight;
    outline-offset: -4px;
  }

  /* Box shadows are dropped here, and the outline belongs to focus, so
     selection is a dashed line of its own just inside the 2px border. It takes
     no layout room, and stays within the 4px that the text already clears,
     except in the narrow week view: text starts 3px in there, so the line covers
     1px of the text box. */
  .event-item.selected::after {
    content: "";
    position: absolute;
    inset: 0;
    border: 2px dashed Highlight;
    pointer-events: none;
  }

  /* On a focused chip that line lies over the Highlight band, so its dashes
     turn Canvas to stay visible. */
  .event-item:focus.selected::after,
  .event-item.focused.selected::after {
    border-color: Canvas;
  }
}
</style>
