<template>
  <!-- Read once, as "25, Christmas Day": the visible copy is hidden from
       screen readers, so it may be clipped or dropped at phone width. -->
  <span class="holiday-name-sr">, {{ name }}</span>
  <span class="holiday-name" :class="`holiday-name--${layout}`" aria-hidden="true">{{ name }}</span>
</template>

<script setup>
defineProps({
  // Two holidays on one date arrive already joined.
  name: { type: String, required: true },
  // "month": one line beside the day number, or up to two under it in a narrow
  // cell (the parent is the `holiday-cell` container), none under 3rem. "week":
  // up to two lines under it. Neither shows at phone width. "day": one line
  // beside the number, always.
  layout: { type: String, default: "month", validator: v => ["month", "week", "day"].includes(v) },
});
</script>

<style scoped>
.holiday-name-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.holiday-name {
  min-width: 0;
  overflow: hidden;
  color: var(--holiday-ink);
  line-height: 1.25;
}

.holiday-name--month,
.holiday-name--day {
  flex: 1 1 0;
  margin-left: var(--gap-inline);
  font-size: var(--text-dense);
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* The day column has room to be read from across the kitchen. */
.holiday-name--day {
  font-size: var(--text-meta);
}

.holiday-name--week {
  flex: 0 0 100%;
  order: 1;
  font-size: var(--text-caption);
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  /* Whole words only: a word too wide for the column ends in an ellipsis. */
  overflow-wrap: normal;
  hyphens: manual;
  text-overflow: ellipsis;
}

/* A narrow month cell (about 110px, less its padding): the name takes the
   line under the number. Tight leading keeps an event row on the wall. A header
   that also holds "+N more" (it precedes the name) gives the name that line at
   a wider cell, so the name keeps about ten characters. */
@container holiday-cell (width < 100px) {
  .holiday-name--month {
    flex: 0 0 100%;
    /* After a "+N more" on the number's line. */
    order: 3;
    /* Into the number's leading and the cell's gap, so the number stays level
       with its neighbours and an event row still fits. */
    margin: -0.2rem 0 -0.15rem;
    line-height: 1.1;
    white-space: normal;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    /* The cell lowers this to 1 when the day has events to show. */
    -webkit-line-clamp: var(--holiday-lines, 2);
    line-clamp: var(--holiday-lines, 2);
    overflow-wrap: normal;
    hyphens: manual;
  }
}
/* Under 3rem, a half-width region of the 800x480 wall, most names do not fit
   whole ("Christ…"), so none shows, as on a phone (calvin-tcml). The rule for a
   header with a count is in the block below. */
@container holiday-cell (width < 3rem) {
  .holiday-name--month {
    display: none;
  }
}
/* Phone month and week cells are too narrow for a name: the red number marks
   the day, and the header's title keeps the name. */
@media (--bp-phone) {
  .holiday-name--month,
  .holiday-name--week {
    display: none;
  }

  /* The label never outweighs the phone's smaller day number. */
  .holiday-name--day {
    font-size: var(--text-dense);
  }
}
</style>

<!-- Unscoped: the count is another component's element, and a scoped rule cannot
     see it as a sibling. Same specificity as the rule above, so it comes after. -->
<style>
@container holiday-cell (width < 140px) {
  .month-more-count ~ .holiday-name--month {
    flex: 0 0 100%;
    order: 3;
    margin: -0.2rem 0 -0.15rem;
    line-height: 1.1;
    white-space: normal;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: var(--holiday-lines, 2);
    line-clamp: var(--holiday-lines, 2);
    overflow-wrap: normal;
    hyphens: manual;
  }
}

/* ...and a cell under 3rem or a phone's still shows no name (the scoped rules
   above). */
@container holiday-cell (width < 3rem) {
  .month-more-count ~ .holiday-name--month {
    display: none;
  }
}
@media (--bp-phone) {
  .month-more-count ~ .holiday-name--month {
    display: none;
  }
}
</style>
