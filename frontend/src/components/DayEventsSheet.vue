<template>
  <!-- One day's full event list, in the shared Dialog (calvin-5f30): what a month
       cell's "+N more" opens. Tapping an event opens its detail panel; Escape,
       the close control or a tap outside goes back to the month. -->
  <Dialog
    :model-value="modelValue"
    :title="title"
    size="sm"
    close-label="Back to the month"
    :initial-focus="initialFocus"
    scroll-body
    @update:model-value="emit('update:modelValue', $event)"
    @close="emit('close')"
  >
    <template #subtitle>{{ count }}</template>
    <ul class="day-sheet__list" data-test="day-sheet-list">
      <li v-for="event in events" :key="`${event.id}-${event.start}`">
        <button
          type="button"
          class="day-sheet__event"
          data-native-activation
          :data-event-key="`${event.id}-${event.start}`"
          @click="emit('select', event)"
        >
          <span
            class="day-sheet__dot"
            :style="{ backgroundColor: getEventColor(event) }"
            aria-hidden="true"
          ></span>
          <span class="day-sheet__time">{{ whenOf(event) }}</span>
          <span class="day-sheet__name">{{ event.title }}</span>
        </button>
      </li>
    </ul>
  </Dialog>
</template>

<script setup>
import { computed } from "vue";
import Dialog from "./ui/Dialog.vue";
import { useEventHelpers } from "../composables/useEventHelpers";

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  date: { type: Date, default: null },
  events: { type: Array, default: () => [] },
  // The row to focus when the list reopens; "" (or a gone row) = the first.
  focusKey: { type: String, default: "" },
});
const emit = defineEmits(["update:modelValue", "close", "select"]);

const { getEventColor, formatEventStartTime } = useEventHelpers();

const title = computed(() =>
  props.date
    ? props.date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })
    : ""
);
const count = computed(() => `${props.events.length} event${props.events.length === 1 ? "" : "s"}`);
const initialFocus = computed(() =>
  props.focusKey ? `[data-event-key=${JSON.stringify(props.focusKey)}]` : ".day-sheet__event"
);
const whenOf = event => (event.all_day ? "All day" : formatEventStartTime(event) || "");
</script>

<style scoped>
.day-sheet__list {
  display: flex;
  flex-direction: column;
  gap: var(--gap-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.day-sheet__event {
  display: flex;
  align-items: center;
  gap: var(--gap-2);
  width: 100%;
  min-height: var(--touch-target);
  padding: 0 var(--gap-2);
  border: 1px solid transparent;
  border-radius: var(--radius-control);
  background: none;
  color: var(--ink);
  font: inherit;
  font-size: var(--text-body);
  text-align: left;
  cursor: pointer;
}

.day-sheet__event:hover {
  background: color-mix(in srgb, var(--ink) 4%, var(--bg-2));
}

.day-sheet__event:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.day-sheet__dot {
  flex: none;
  width: 0.6rem;
  height: 0.6rem;
  border-radius: var(--radius-round);
}

.day-sheet__time {
  flex: none;
  min-width: 3rem;
  font-family: var(--font-data);
  font-size: var(--text-caption);
  color: var(--ink-2);
}

.day-sheet__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>

<style>
/* The sheet is rendered inside its dashboard region, whose stacking contexts sit
   under the clock bar (--z-sticky): the dialog's own layer cannot leave them, so
   the bar painted over the title and the close control. While the list is open,
   the boxes around it rise above the bar. Not scoped: they are other components'. */
#app :has(.day-sheet__list):not(.dialog-overlay, .dialog-overlay *) {
  z-index: calc(var(--z-sticky) + 1);
}
</style>
