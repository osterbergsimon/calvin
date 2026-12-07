<!-- frontend/src/components/settings/categories/screens/ScreenOverrideFooter.vue -->
<template>
  <Card data-test="screen-override-footer">
    <InlineNote>
      {{ copy }}
      <template #action>
        <Button data-test="reset-everything" @click="emit('reset-everything')">
          Reset everything to default
        </Button>
        <Button variant="ghost" data-test="use-as-default" @click="emit('use-as-default')">
          Use these as the default
        </Button>
      </template>
    </InlineNote>
    <InlineNote v-if="note.text" :tone="note.tone">{{ note.text }}</InlineNote>
  </Card>
</template>

<script setup>
import { computed } from "vue";
import Button from "@/components/ui/Button.vue";
import Card from "@/components/ui/Card.vue";
import InlineNote from "@/components/ui/InlineNote.vue";

const props = defineProps({
  // How many settings differ from Default.
  count: { type: Number, required: true },
  note: { type: Object, required: true },
});
const emit = defineEmits(["reset-everything", "use-as-default"]);

const copy = computed(
  () =>
    `${props.count} ${props.count === 1 ? "setting differs" : "settings differ"} from the default.`
);
</script>
