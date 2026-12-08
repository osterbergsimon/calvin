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
  </div>
</template>

<script setup>
import { ref } from "vue";
import Button from "@/components/ui/Button.vue";

const emit = defineEmits(["make", "add-file"]);
const fileEl = ref(null);

const onFile = event => {
  const [file] = event.target.files;
  // The same file can be picked again after a refusal.
  event.target.value = "";
  if (file) emit("add-file", file);
};
</script>

<style scoped>
.theme-actions {
  padding-top: var(--gap-3);
  margin-top: var(--gap-3);
  border-top: 1px solid var(--line);
}

.theme-actions__row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--gap-inline);
}
</style>
