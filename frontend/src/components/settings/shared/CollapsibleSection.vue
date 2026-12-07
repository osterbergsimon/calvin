<template>
  <section
    class="settings-section collapsible"
    :class="{ expanded: isExpanded, 'is-drawer': variant === 'drawer' }"
  >
    <button
      type="button"
      class="section-header"
      :aria-expanded="isExpanded"
      :aria-controls="contentId"
      @click="toggle"
    >
      <h2 class="heading-title">
        <span v-if="icon" class="section-icon">{{ icon }}</span>
        {{ title }}
      </h2>
      <span class="toggle-icon">{{ isExpanded ? "▼" : "▶" }}</span>
    </button>
    <div :id="contentId" v-show="isExpanded" class="section-content">
      <slot />
    </div>
  </section>
</template>

<script setup>
import { ref, watch } from "vue";

let sectionId = 0;

const props = defineProps({
  title: {
    type: String,
    required: true,
  },
  icon: {
    type: String,
    default: null,
  },
  expanded: {
    type: Boolean,
    default: false,
  },
  variant: {
    type: String,
    default: "default",
  },
});

const emit = defineEmits(["update:expanded"]);

const isExpanded = ref(props.expanded);
const contentId = `settings-section-content-${++sectionId}`;

watch(
  () => props.expanded,
  newVal => {
    isExpanded.value = newVal;
  }
);

const toggle = () => {
  isExpanded.value = !isExpanded.value;
  emit("update:expanded", isExpanded.value);
};
</script>

<style scoped>
.settings-section {
  background: var(--bg-1);
  border: 1px solid var(--line);
  border-radius: var(--radius-control);
  margin-bottom: 1.5rem;
  overflow: hidden;
  transition: all var(--dur) ease;
}

.settings-section:hover {
  border-color: var(--focus);
  box-shadow: 0 2px 4px var(--shadow);
}

.section-header {
  width: 100%;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 1rem 1.5rem;
  cursor: pointer;
  user-select: none;
  background: var(--bg-1);
  border: 0;
  transition: background var(--dur) ease;
}

.section-header:hover {
  background: var(--bg-2);
}

.section-header:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

.section-header h2 {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.section-icon {
  font-size: var(--fs-xl);
}

.toggle-icon {
  font-size: var(--fs-control);
  color: var(--ink-2);
  transition: transform var(--dur) ease;
}

.section-content {
  padding: 1.5rem;
  border-top: 1px solid var(--line);
}

.settings-section.expanded .section-header {
  border-bottom: 1px solid var(--line);
}

.settings-section.is-drawer {
  border-radius: var(--radius-panel);
  margin-bottom: 0;
}
</style>
