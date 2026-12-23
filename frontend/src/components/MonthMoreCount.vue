<template>
  <button
    type="button"
    class="month-more-count"
    :class="{ 'is-long': count > 9 }"
    :title="summary"
    :aria-label="label"
    data-native-activation
    @click="emit('open')"
  >
    <span class="more-text">+{{ count }}<span class="more-word"> more</span></span>
  </button>
</template>

<script setup>
import { computed } from "vue";

// "+N more" for a month day cell (calvin-jua6). It sits at the right of the day
// number's line, inside the cell's header (the `holiday-cell` container), so it
// never competes with the event rows for height: a wall cell has room for one.
// It is a real button (calvin-5f30): on the touch wall it is the only way to a
// busy day's other events, and the parent listens for `open`. Its name says the
// count and the day; the visible "+N more" is the short form of it. When the
// month's ribbon band is capped, all-day events count here too, and the name
// says how many of them there are: "5 more events, 4 all day" (calvin-efyr).
const props = defineProps({
  count: { type: Number, required: true },
  allDay: { type: Number, default: 0 },
  date: { type: Date, required: true },
});
const emit = defineEmits(["open"]);

const summary = computed(() => {
  const events = `${props.count} more event${props.count > 1 ? "s" : ""}`;
  return props.allDay > 0 ? `${events}, ${props.allDay} all day` : events;
});

const label = computed(() => {
  const day = props.date.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  return props.allDay > 0 ? `${summary.value}, on ${day}` : `${summary.value} on ${day}`;
});
</script>

<style scoped>
/* After a holiday's name when the name shares the line; before it when the name
   takes the line under the number (HolidayName's narrow layout orders itself
   last). */
.month-more-count {
  order: 2;
  flex: none;
  align-self: baseline;
  margin: 0 0 0 auto;
  padding: 0 0 0 0.15rem;
  text-align: right;
  font-family: var(--font-data);
  font-size: var(--text-dense);
  line-height: 1.25;
  color: var(--ink-2);
  white-space: nowrap;
  cursor: pointer;
  /* A button, restyled to stay the text it was: same box, same line height. */
  position: relative;
  /* Above the event rows below it, so its hit area wins the 6px it shares with
     the first row's top edge. */
  z-index: var(--z-raised);
  border: 0;
  background: none;
  appearance: none;
  -webkit-tap-highlight-color: transparent;
}

/* The hit area (calvin-5f30): at least 24x24 around the 12px line, from a
   pseudo-element so the line, and so the month's row density, stay as they were.
   It reaches 6px past the line above and below and is as wide as the count (24px
   at least); the phone cell's full-width count is already wider. */
.month-more-count::after {
  content: "";
  position: absolute;
  /* No transform: WebKit did not hit a translated pseudo-element below the
     header, so a tap on the lower corners opened the first event. */
  top: calc(50% - 12px);
  left: min(0px, calc(50% - 12px));
  width: max(100%, 24px);
  height: 24px;
}

/* The shared focus ring (docs/design/frontend-doctrine.md §5). */
.month-more-count:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
  border-radius: var(--radius-control);
}
.month-more-count:hover {
  color: var(--ink);
  text-decoration: underline;
}

/* A wall cell: the count never takes a line of its own, which would halve the
   day's list (calvin-dvj6). It asks for no width (so the header does not wrap
   it), grows to its text, and when "+1 more" is wider than what the number
   leaves, "more" wraps to a second line that is clipped: "+1". */
@container holiday-cell (width < 100px) {
  .month-more-count {
    flex: 1 1 0;
    min-width: 0;
    max-width: max-content;
  }
  .more-text {
    display: block;
    height: 1.25em;
    overflow: hidden;
    white-space: normal;
  }
  /* The ring goes round the text, at no offset: the button starts right after a
     two-digit date, and a ring outside it crossed the last digit (CLV-597). */
  .month-more-count:focus-visible {
    outline: none;
  }
  .month-more-count:focus-visible .more-text {
    outline: 2px solid var(--focus-ring);
    border-radius: var(--radius-control);
  }
}

/* A phone cell keeps the count and drops the word; so does a two-digit count in
   a wall cell. The title still says "N more events". */
@container holiday-cell (width < 3rem) {
  .month-more-count .more-word {
    display: none;
  }

  /* No room beside the number: a two-digit date and its count would wrap on
     some days only and push those rows down. Every count takes the line under
     the number instead, so a week's rows start level. */
  .month-more-count {
    flex: 0 0 100%;
    max-width: none;
    padding: 0;
    text-align: left;
  }

  /* Under the number the hit area reaches up, into the number's line, and only
     2px down: it stays off the first row, which took a tap at its bottom
     corner (calvin-ao9m). */
  .month-more-count::after {
    top: calc(100% - 22px);
  }
}
@container holiday-cell (width < 5rem) {
  .month-more-count.is-long .more-word {
    display: none;
  }
}
</style>
