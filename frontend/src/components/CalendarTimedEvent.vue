<template>
  <div
    ref="rowRef"
    class="timed-event"
    :class="{ focused: isFocused, selected: isSelected }"
    :title="eventTitle"
    tabindex="0"
    role="button"
    @click="handleClick"
    @keydown.enter="handleClick"
    @keydown.space.prevent="handleClick"
    @focus="handleFocus"
  >
    <span class="timed-dot" :style="{ backgroundColor: eventColor }" aria-hidden="true"></span>
    <span v-if="startTime" class="timed-time">{{ startTime }}</span>
    <span class="timed-title">{{ event.title }}</span>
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

const { getEventColor, getEventTitle, formatEventStartTime } = useEventHelpers();

const rowRef = ref(null);
defineExpose({
  focus: () => rowRef.value?.focus(),
});

const eventColor = computed(() => getEventColor(props.event));
const eventTitle = computed(() => getEventTitle(props.event));
const startTime = computed(() => formatEventStartTime(props.event));

const handleClick = () => emit("click", props.event, props.date);
const handleFocus = () => emit("focus", props.event, props.date);
</script>

<style scoped>
.timed-event {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  min-width: 0;
  min-height: 24px;
  /* A transparent 2px border and the padding that makes it up to 0.3rem, so
     the 4px a focused or selected row paints inside itself (ring, band, line)
     sits clear of the dot and the text. */
  border: 2px solid transparent;
  padding: 0.05rem calc(0.3rem - 2px);
  position: relative;
  font-family: var(--font-display);
  font-size: var(--fs-micro);
  line-height: 1.25;
  color: var(--ink);
  cursor: pointer;
  outline: none;
  border-radius: var(--radius-inset);
  box-sizing: border-box;
}

.timed-dot {
  flex-shrink: 0;
  width: 0.42rem;
  height: 0.42rem;
  border-radius: 50%;
  align-self: center;
}

.timed-time {
  flex-shrink: 0;
  font-family: var(--font-data);
  font-size: var(--fs-3xs);
  color: var(--ink-2);
  font-variant-numeric: tabular-nums;
}

.timed-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* A list shorter than the row (a wall cell whose header wraps leaves about 16px,
   a bordered today cell 14px) would clip it: the row gives up its minimum
   height, its border and its padding and takes the list's whole height (the
   cell's tap target), with a line tall enough (1.2) for the descenders, since
   the title clips its overflow for the ellipsis. The list is a size container,
   so this follows the room the cell has and not a screen size. */
@container mv-timed (height < 24px) {
  .timed-event {
    height: 100cqh;
    min-height: 0;
    padding-block: 0;
    border-block-width: 0;
    line-height: 1.2;
  }
}

/* A wall cell (about 70px) cannot hold dot, time and a readable title: the time
   goes first, since the row's title attribute and the detail panel carry it. */
@container mv-timed (width < 6.5rem) {
  .timed-time {
    display: none;
  }

  .timed-event {
    gap: 0.2rem;
  }
}

/* A phone cell (about 30px) shows the dot alone: a title clipped to a 2px sliver
   reads as a stray letter. The row's title attribute still names the event. */
@container mv-timed (width < 2.5rem) {
  .timed-title {
    display: none;
  }
}

.timed-event:hover {
  background: var(--bg-2);
}

/* The day's list is a clipping boundary, so every mark is painted inside the
   row. Focus is the ring outermost over the transparent border, then a 1px
   --bg-1 band; selection is the reverse, the band as the border and then the
   ring, darkened so it keeps 3:1 against it. */
.timed-event:focus,
.timed-event.focused,
.timed-event.selected {
  --select-ring: color-mix(in srgb, var(--focus) 76%, var(--on-event-ink-dark));
  z-index: var(--z-raised);
}

.timed-event:focus,
.timed-event.focused {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
  box-shadow: inset 0 0 0 1px var(--bg-1);
}

.timed-event.selected {
  border-color: var(--bg-1);
  box-shadow: inset 0 0 0 2px var(--select-ring);
}

/* Both: the focus ring and its band, with a 1px selection line inside them. */
.timed-event:focus.selected,
.timed-event.focused.selected {
  box-shadow:
    inset 0 0 0 1px var(--bg-1),
    inset 0 0 0 2px var(--select-ring);
}

/* High Contrast drops box shadows. Focus is a solid 4px Highlight outline inside
   the row, and selection a dashed line of its own just inside the border (an
   ::after, since the outline belongs to focus), so focused, selected and both
   look different. On a focused row the line lies over the Highlight band, so its
   dashes turn Canvas. */
@media (forced-colors: active) {
  /* The border only holds the ring's place: forced colours would paint it. */
  .timed-event,
  .timed-event.selected {
    border-color: Canvas;
  }

  .timed-event:focus,
  .timed-event.focused {
    outline: 4px solid Highlight;
    outline-offset: -4px;
  }

  .timed-event.selected::after {
    content: "";
    position: absolute;
    inset: 0;
    border: 2px dashed Highlight;
    pointer-events: none;
  }

  .timed-event:focus.selected::after,
  .timed-event.focused.selected::after {
    border-color: Canvas;
  }
}

/* A squeezed row (list under 24px) shows its focus as a 1px ring: the 2px one
   would sit on the title. Below the focus rules above, so it wins. */
@container mv-timed (height < 24px) {
  .timed-event:focus,
  .timed-event.focused {
    outline-width: 1px;
    outline-offset: -1px;
  }
}

/* A squeezed row's focus in forced colours: the 4px Highlight band would cover
   the title, so a 1px outline and the row's inline-start border show it. */
@media (forced-colors: active) {
  @container mv-timed (height < 24px) {
    .timed-event:focus,
    .timed-event.focused {
      outline-width: 1px;
      outline-offset: -1px;
      border-inline-start-color: Highlight;
    }
  }
}
</style>
