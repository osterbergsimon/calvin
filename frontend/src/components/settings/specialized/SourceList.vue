<template>
  <div class="source-list">
    <div v-if="addLabel" class="sl-add-row">
      <Button
        class="sl-add"
        :variant="rows.length === 0 ? 'primary' : 'secondary'"
        :disabled="addDisabled"
        :title="addDisabled ? addDisabledHint : ''"
        @click="$emit('add')"
      >
        {{ addLabel }}
      </Button>
    </div>

    <EmptyState
      v-if="rows.length === 0"
      compact
      data-test="source-list-empty"
      :icon="emptyIcon"
      :message="emptyText"
    />

    <draggable
      v-else
      class="sl-rows"
      :model-value="rows"
      :animation="200"
      :disabled="!drag"
      handle=".sl-grip"
      item-key="id"
      @update:model-value="handleOrderChange"
    >
      <template #item="{ element: row }">
        <ListRow
          class="sl-row"
          :name="row.name"
          :meta="rowMeta(row)"
          :selected="isHighlighted(row)"
          :disabled="!row.enabled && !row.loadError"
          :data-source-id="row.id"
        >
          <template #lead>
            <span class="sl-lead">
              <span v-if="drag" class="sl-grip" title="Drag to reorder" aria-hidden="true">⠿</span>
              <span
                v-if="row.running !== undefined"
                class="sl-dot"
                :class="dotClass(row)"
                :title="dotTitle(row)"
              />
            </span>
          </template>

          <!-- Not dimmed and no switch: the saved setting is not what is happening. -->
          <template v-if="row.loadError">
            <InlineNote v-if="isLeftOff(row)" tone="warn">{{ row.loadError }}</InlineNote>
            <template v-else>
              <InlineNote tone="err">Couldn't start, so it's off. The source is kept.</InlineNote>
              <details class="sl-error">
                <summary>What went wrong</summary>
                <code>{{ row.loadError }}</code>
              </details>
            </template>
          </template>

          <div v-if="$slots.meta" class="sl-meta"><slot name="meta" :row="row" /></div>

          <template #actions>
            <slot name="extra" :row="row" />
            <ToggleSwitch
              v-if="!row.loadError"
              :model-value="!!row.enabled"
              :aria-label="`Show ${row.name}`"
              @update:model-value="v => $emit('toggle', row, v)"
            />
            <Button class="sl-action" variant="secondary" size="sm" @click="$emit('edit', row)">
              Edit
            </Button>
            <Popover
              :model-value="openMenuId === row.id"
              :label="`More actions for ${row.name}`"
              haspopup="menu"
              @update:model-value="open => setMenu(row.id, open)"
            >
              <template #trigger="{ attrs }">
                <IconButton
                  v-bind="attrs"
                  size="md"
                  variant="ghost"
                  :label="`More actions for ${row.name}`"
                >
                  <svg class="sl-more-glyph" viewBox="0 0 24 24" aria-hidden="true">
                    <path :d="mdiDotsHorizontal" fill="currentColor" />
                  </svg>
                </IconButton>
              </template>
              <Menu
                :items="menuItems"
                :label="`More actions for ${row.name}`"
                @select="askRemove(row)"
                @close="setMenu(row.id, false)"
              />
            </Popover>
          </template>
        </ListRow>
      </template>
    </draggable>

    <ConfirmModal
      :show="!!pendingRemove"
      :title="removeTitle"
      :message="removePrompt"
      confirm-text="Remove"
      :danger="true"
      @confirm="confirmRemove"
      @cancel="cancelRemove"
    />
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { mdiDotsHorizontal } from "@mdi/js";
import draggable from "vuedraggable";
import Button from "@/components/ui/Button.vue";
import EmptyState from "@/components/ui/EmptyState.vue";
import IconButton from "@/components/ui/IconButton.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import ListRow from "@/components/ui/ListRow.vue";
import Menu from "@/components/ui/Menu.vue";
import Popover from "@/components/ui/Popover.vue";
import ToggleSwitch from "@/components/ui/ToggleSwitch.vue";
import ConfirmModal from "@/components/ui/ConfirmModal.vue";
import { providerLine } from "@/utils/instanceSummary";

// The one list every Content section uses (§3.1). It knows nothing about
// plugins: the section hands it rows shaped by buildSourceRow and decides
// whether order matters (drag) and what the Add button says.
const props = defineProps({
  rows: {
    type: Array,
    default: () => [],
  },
  drag: {
    type: Boolean,
    default: false,
  },
  addLabel: {
    type: String,
    default: "",
  },
  addDisabled: {
    type: Boolean,
    default: false,
  },
  addDisabledHint: {
    type: String,
    default: "",
  },
  emptyText: {
    type: String,
    default: "No sources yet.",
  },
  // An @mdi/js path for the empty state, by source kind.
  emptyIcon: {
    type: String,
    default: null,
  },
  // A newly saved source, or every row of a provider, pulses once.
  highlightId: {
    type: String,
    default: "",
  },
  highlightProvider: {
    type: String,
    default: "",
  },
  removeTitle: {
    type: String,
    default: "Remove source",
  },
  removeMessage: {
    type: Function,
    default: null,
  },
});

const emit = defineEmits(["add", "toggle", "edit", "remove", "order-change"]);

const openMenuId = ref(null);
const pendingRemove = ref(null);
const activeHighlight = ref("");

// The ⋯ menu is an action list; Remove is the only action and stays last (and
// red) because it is destructive.
const menuItems = [{ key: "remove", label: "Remove", danger: true }];

// A load error has its own note below the provider line.
const rowMeta = row => {
  const error = row.loadError ? null : row.error;
  return [{ text: error || providerLine(row), tone: error ? "err" : "" }];
};

// Sealed mode leaves a plugin off on purpose, and its reason says what to do
// (backend app/plugins/registry/enable_policy.py).
const isLeftOff = row => row.loadError.startsWith("Not turned on:");

const dotClass = row => {
  if (row.loadError) return isLeftOff(row) ? "sl-dot--off" : "sl-dot--err";
  if (row.error) return "sl-dot--err";
  return row.running ? "sl-dot--on" : "sl-dot--off";
};

const dotTitle = row => {
  if (row.loadError) return isLeftOff(row) ? "Off" : "Couldn't start";
  return row.error || (row.running ? "Working" : "Off");
};

const isHighlighted = row => {
  if (!activeHighlight.value) return false;
  return row.id === activeHighlight.value || row.providerId === activeHighlight.value;
};

const highlight = value => {
  if (!value) return;
  activeHighlight.value = value;
  setTimeout(() => {
    if (activeHighlight.value === value) activeHighlight.value = "";
  }, 1500);
};

watch(
  () => props.highlightId,
  value => highlight(value),
  { immediate: true }
);
watch(
  () => props.highlightProvider,
  value => highlight(value),
  { immediate: true }
);

const setMenu = (id, open) => {
  openMenuId.value = open ? id : openMenuId.value === id ? null : openMenuId.value;
};

const askRemove = row => {
  openMenuId.value = null;
  pendingRemove.value = row;
};

const removePrompt = computed(() => {
  const row = pendingRemove.value;
  if (!row) return "";
  if (props.removeMessage) return props.removeMessage(row);
  return `Remove ${row.name}?`;
});

const confirmRemove = () => {
  const row = pendingRemove.value;
  pendingRemove.value = null;
  if (row) emit("remove", row);
};

const cancelRemove = () => {
  pendingRemove.value = null;
};

const handleOrderChange = newOrder => {
  if (!props.drag) return;
  emit("order-change", newOrder);
};

onBeforeUnmount(() => {
  activeHighlight.value = "";
});
</script>

<style scoped>
.source-list {
  width: 100%;
}

.sl-add-row {
  display: flex;
  justify-content: flex-end;
  padding: var(--panel-pad-y) var(--panel-pad-x) var(--gap-stack);
}

.sl-rows {
  display: flex;
  flex-direction: column;
  gap: var(--gap-inline);
  padding: 0 var(--panel-pad-x) var(--panel-pad-y);
}

.sl-lead {
  display: inline-flex;
  align-items: center;
  gap: var(--gap-tight);
}

.sl-grip {
  color: var(--ink-3);
  font-size: var(--text-label);
  line-height: 1;
  cursor: grab;
  user-select: none;
}
.sl-grip:active {
  cursor: grabbing;
}

.sl-dot {
  width: 8px;
  height: 8px;
  border-radius: var(--radius-round);
  flex-shrink: 0;
}
.sl-dot--on {
  background: var(--ok);
}
.sl-dot--off {
  background: var(--ink-3);
}
.sl-dot--err {
  background: var(--err);
}

.sl-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--gap-tight) var(--gap-inline);
  font-size: var(--text-meta);
  color: var(--ink-2);
}

/* A phrase in the meta line made of separate items ("On" + a link, a note + an
   action): the words are flex items and the space between them is the gap, not
   a space in the template. */
.sl-meta :slotted(.sl-meta__line) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: var(--gap-tight);
}

/* A link in that line may be a long name or a list of them: it wraps inside the
   row instead of running out of it (a Button is one nowrap line otherwise), a
   single long word included. A short one keeps the touch width. */
.sl-meta :slotted(.sl-meta__link) {
  min-width: var(--touch-target);
  max-width: 100%;
  overflow-wrap: anywhere;
  white-space: normal;
  text-align: start;
  line-height: 1.3;
}

.sl-error {
  font-size: var(--text-meta);
  color: var(--ink-2);
}
.sl-error summary {
  min-height: var(--touch-target);
  align-content: center;
  cursor: pointer;
}
.sl-error summary:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
.sl-error code {
  display: block;
  font-family: var(--font-data);
  overflow-wrap: anywhere;
}

.sl-more-glyph {
  width: 1.25rem;
  height: 1.25rem;
}
</style>
