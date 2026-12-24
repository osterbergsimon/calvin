<template>
  <component :is="as" role="status" :class="{ 'status-region--empty': !show || unseen }">
    <slot v-if="show" />
  </component>
</template>

<script setup>
// The one way to show a status line. A screen reader often skips a
// role="status" that mounts together with its text, so the region is always in
// the page and only its content comes and goes. Keep it out of any v-if that
// depends on the message.
defineProps({
  as: { type: String, default: "div" },
  show: { type: Boolean, required: true },
  // Said, not seen: where what a sighted person needs is already on the page.
  unseen: { type: Boolean, default: false },
});
</script>

<style>
/* Empty, it takes no room and draws nothing. Not display: none, which would
   take the region out of the accessibility tree. Fixed rather than absolute so
   it can never make a scroller or the page longer. */
.status-region--empty {
  position: fixed !important;
  width: 1px;
  height: 1px;
  margin: -1px !important;
  padding: 0 !important;
  border: 0 !important;
  overflow: hidden;
  clip-path: inset(50%);
}
</style>
