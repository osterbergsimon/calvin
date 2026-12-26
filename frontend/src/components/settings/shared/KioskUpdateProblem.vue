<template>
  <InlineNote class="kiosk-update-problem" :tone="problem.tone" data-test="screen-software-problem">
    {{ problem.text }}
    <template v-if="problem.command">
      <code class="kiosk-update-problem__command" data-test="screen-software-command">{{
        problem.command
      }}</code>
      {{ problem.after }}
    </template>
  </InlineNote>
</template>

<script setup>
import InlineNote from "@/components/ui/InlineNote.vue";

// Why a screen's software update failed or cannot work, in Settings' own words.
defineProps({
  // From updateProblem() in utils/kioskSoftware.js: { tone, text, command, after }.
  problem: { type: Object, required: true },
});
</script>

<style scoped>
.inline-note.kiosk-update-problem {
  margin-top: var(--gap-tight);
}

.kiosk-update-problem__command {
  /* On its own line, so it is easy to tell from the words around it. */
  display: block;
  margin: var(--gap-tight) 0;
  font-family: var(--font-data);
  color: var(--ink);
  overflow-wrap: anywhere;
  user-select: all;
}
</style>
