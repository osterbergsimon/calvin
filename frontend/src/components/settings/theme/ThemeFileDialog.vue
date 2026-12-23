<template>
  <Dialog
    :model-value="Boolean(problem)"
    size="sm"
    :title="title"
    @update:model-value="value => value || emit('close')"
  >
    <p v-if="problem" class="theme-file__message" data-test="theme-file-problem">
      {{ problem.message }}
    </p>
    <template #actions>
      <Button @click="emit('close')">Cancel</Button>
      <template v-if="clash">
        <Button v-if="problem.can_replace" @click="emit('resend', 'replace')">
          Replace my {{ problem.name }}
        </Button>
        <Button variant="primary" @click="emit('resend', 'add')">
          Add {{ problem.suggested_name }}
        </Button>
      </template>
      <Button v-else-if="fixable" variant="primary" @click="emit('fix')">
        Open in the editor
      </Button>
    </template>
  </Dialog>
</template>

<script setup>
import { computed } from "vue";
import Button from "@/components/ui/Button.vue";
import Dialog from "@/components/ui/Dialog.vue";

// What POST /api/themes/install answered when it did not add the file.
const props = defineProps({ problem: { type: Object, default: null } });
const emit = defineEmits(["close", "resend", "fix"]);
const clash = computed(() => props.problem?.code === "theme_exists");
const title = computed(() => {
  if (!clash.value) return "Not added";
  return props.problem.reserved ? "Needs another name" : "Already here";
});
const fixable = computed(() => Boolean(props.problem?.theme?.variables));
</script>

<style scoped>
.theme-file__message {
  margin: 0;
  font-family: var(--font-ui);
  overflow-wrap: anywhere;
}
</style>
