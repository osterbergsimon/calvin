<template>
  <div class="theme-actions">
    <div class="theme-actions__row">
      <Button size="sm" data-test="theme-make" @click="emit('make')">Make a theme</Button>
      <Button size="sm" data-test="theme-add-file" @click="fileEl.click()">Add from a file</Button>
      <input
        ref="fileEl"
        type="file"
        accept=".zip,application/zip"
        hidden
        data-test="theme-file-input"
        @change="onFile"
      />
    </div>
    <ul v-if="own.length" class="theme-actions__list">
      <li v-for="theme in own" :key="theme.id" :data-theme-actions="theme.id">
        <span class="theme-actions__name">{{ theme.name }}</span>
        <Button
          v-if="theme.made_here"
          size="sm"
          :aria-label="`Change ${theme.name}`"
          @click="emit('change', theme)"
        >
          Change
        </Button>
        <Button
          v-else
          size="sm"
          :aria-label="`Make a copy of ${theme.name} to change`"
          @click="emit('copy', theme)"
        >
          Make a copy
        </Button>
        <a
          class="theme-actions__export"
          :href="themeExportUrl(theme.id)"
          :download="`${theme.id}.zip`"
          :aria-label="`Save ${theme.name} as a file`"
        >
          Save as a file
        </a>
      </li>
    </ul>
  </div>
</template>

<script setup>
import { computed, ref } from "vue";
import Button from "@/components/ui/Button.vue";
import { themeExportUrl } from "@/services/themesApi";

const props = defineProps({ themes: { type: Array, default: () => [] } });
const emit = defineEmits(["make", "add-file", "change", "copy"]);
const fileEl = ref(null);
// Built-in themes have no file; "Start from" copies them in the editor.
const own = computed(() => props.themes.filter(theme => !theme.is_builtin));

const onFile = event => {
  const [file] = event.target.files;
  // The same file can be picked again after a refusal.
  event.target.value = "";
  if (file) emit("add-file", file);
};
</script>

<style scoped>
.theme-actions {
  display: flex;
  flex-direction: column;
  gap: var(--gap-2);
  padding-bottom: var(--gap-3);
  border-bottom: 1px solid var(--line);
}

.theme-actions__row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--gap-inline);
}

.theme-actions__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.theme-actions__list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--gap-inline);
  min-height: var(--touch-target);
}

.theme-actions__name {
  flex: 1 1 6rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.theme-actions__export {
  display: inline-flex;
  align-items: center;
  min-height: var(--touch-target);
  font-size: var(--text-meta);
  color: var(--focus-text);
}

.theme-actions__export:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
</style>
