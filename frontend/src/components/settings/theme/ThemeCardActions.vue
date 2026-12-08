<template>
  <div class="theme-card-actions" :data-theme-actions="theme.id">
    <Button
      v-if="theme.made_here"
      size="sm"
      :aria-label="`Change ${theme.name}`"
      @click="emit('change')"
    >
      Change
    </Button>
    <Button
      v-else
      size="sm"
      :aria-label="`Make a copy of ${theme.name} to change`"
      @click="emit('copy')"
    >
      Make a copy
    </Button>
    <a
      class="theme-card-actions__export"
      :href="themeExportUrl(theme.id)"
      :download="`${theme.id}.zip`"
      :aria-label="`Save ${theme.name} as a file`"
    >
      Save as a file
    </a>
  </div>
</template>

<script setup>
import Button from "@/components/ui/Button.vue";
import { themeExportUrl } from "@/services/themesApi";

// What can be done with a theme that has a file, under its card in the picker.
defineProps({ theme: { type: Object, required: true } });
const emit = defineEmits(["change", "copy"]);
</script>

<style scoped>
.theme-card-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--gap-inline);
}

.theme-card-actions__export {
  display: inline-flex;
  align-items: center;
  min-height: var(--touch-target);
  font-size: var(--text-meta);
  color: var(--focus-text);
}

.theme-card-actions__export:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
</style>
