<template>
  <div
    class="month-more-count"
    :class="{ 'is-long': count > 9 }"
    :title="`${count} more event${count > 1 ? 's' : ''}`"
  >
    +{{ count }}<span class="more-word"> more</span>
  </div>
</template>

<script setup>
// "+N more" for a month day cell (calvin-jua6). It sits at the right of the day
// number's line, inside the cell's header (the `holiday-cell` container), so it
// never competes with the event rows for height: a wall cell has room for one.
defineProps({
  count: { type: Number, required: true },
});
</script>

<style scoped>
/* After a holiday's name when the name shares the line; before it when the name
   takes the line under the number (HolidayName's narrow layout orders itself
   last). */
.month-more-count {
  order: 2;
  flex: none;
  margin: 0 0 0 auto;
  padding: 0 0 0 0.15rem;
  text-align: right;
  font-family: var(--font-data);
  font-size: var(--text-dense);
  line-height: 1.25;
  color: var(--ink-2);
  white-space: nowrap;
  cursor: default;
}

/* A phone cell (about 30px) keeps the count and drops the word; so does a
   two-digit count in a wall cell. The title still says "N more events". */
@container holiday-cell (width < 3.5rem) {
  .month-more-count .more-word {
    display: none;
  }
}
@container holiday-cell (width < 5rem) {
  .month-more-count.is-long .more-word {
    display: none;
  }
}
</style>
