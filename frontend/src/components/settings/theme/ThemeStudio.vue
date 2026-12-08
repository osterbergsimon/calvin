<template>
  <ThemeEditorDialog
    v-model="editorOpen"
    :draft="draft"
    :start-id="startId"
    :start-options="startOptions"
    :in-use="Boolean(draft?.id) && themesStore.selectedTheme === draft.id"
    :saving="saving"
    :error="error"
    @start-from="startFrom"
    @save="save"
    @try="tryHere"
  />
  <ThemeFileDialog
    :problem="problem"
    @close="problem = null"
    @resend="mode => upload(pendingFile, mode)"
    @fix="fixRefused"
  />
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from "vue";
import ThemeEditorDialog from "./ThemeEditorDialog.vue";
import ThemeFileDialog from "./ThemeFileDialog.vue";
import * as themesApi from "@/services/themesApi";
import { useConfigStore } from "@/stores/config";
import { useLookTrialStore } from "@/stores/lookTrial";
import { useNotificationsStore } from "@/stores/notifications";
import { useThemesStore } from "@/stores/themes";
import { draftBody, draftFrom, draftTheme } from "@/utils/themeDraft";
import { logError } from "@/utils/logger";

// Making, changing and adding themes, behind the picker's actions. The server
// asks for an admin sign-in on every write.
const props = defineProps({ themes: { type: Array, default: () => [] } });
const emit = defineEmits(["changed", "select"]);

const configStore = useConfigStore();
const themesStore = useThemesStore();
const trial = useLookTrialStore();
const notifications = useNotificationsStore();

const draft = ref(null);
const editorOpen = ref(false);
const startId = ref("calvin");
const saving = ref(false);
const error = ref("");
const problem = ref(null);
const pendingFile = ref(null);

const startOptions = computed(() => [
  { value: "calvin", label: "Calvin" },
  ...props.themes.filter(t => t.selectable !== false).map(t => ({ value: t.id, label: t.name })),
]);
const themeById = id => props.themes.find(theme => theme.id === id) ?? null;

const open = next => {
  draft.value = next;
  error.value = "";
  editorOpen.value = true;
};

const make = fromId => {
  startId.value = themeById(fromId) ? fromId : "calvin";
  open(draftFrom(themeById(fromId)));
};
const change = theme => open(draftFrom(theme, { id: theme.id, name: theme.name }));
const copy = theme => {
  startId.value = theme.id;
  open(draftFrom(theme, { name: `${theme.name} copy` }));
};
const startFrom = id => {
  startId.value = id;
  draft.value = draftFrom(themeById(id), { name: draft.value.name });
};

const messageOf = (err, fallback) => {
  const detail = err?.response?.data?.detail;
  return detail?.message || (typeof detail === "string" ? detail : fallback);
};

// Writes the draft; on failure the editor comes back with the work in it.
const store = async () => {
  saving.value = true;
  error.value = "";
  try {
    const saved = await themesApi.saveCustomTheme(draft.value.id, draftBody(draft.value));
    draft.value.id = saved.id;
    // The config carries theme versions: screens showing it read it again.
    await configStore.fetchConfig();
    emit("changed");
    return saved;
  } catch (err) {
    logError("[ThemeStudio]", "Failed to save the theme:", err);
    error.value = messageOf(err, "Couldn't save the theme. Try again.");
    editorOpen.value = true;
    return null;
  } finally {
    saving.value = false;
  }
};

const save = async () => {
  const saved = await store();
  if (!saved) return;
  editorOpen.value = false;
  notifications.notify({ severity: "success", message: `${saved.name} is saved.` });
};

const tryHere = () => {
  editorOpen.value = false;
  trial.start(draftTheme(draft.value), {
    onKeep: async () => {
      const saved = await store();
      if (saved) emit("select", saved.id);
    },
    onRevert: () => (editorOpen.value = true),
  });
};

const upload = async (file, onClash) => {
  pendingFile.value = file;
  problem.value = null;
  try {
    const added = await themesApi.installThemeFile(file, onClash);
    emit("changed");
    notifications.notify({
      severity: "success",
      message: `${added.name} is added. Choose it under Theme.`,
    });
  } catch (err) {
    const detail = err?.response?.data?.detail;
    problem.value =
      detail && typeof detail === "object"
        ? detail
        : { message: messageOf(err, "Couldn't add the theme. Try again.") };
  }
};

const fixRefused = () => {
  const { theme } = problem.value;
  problem.value = null;
  startId.value = "calvin";
  open(draftFrom(theme, { name: theme.name || "" }));
};

// Leaving the page ends a trial: its Keep could no longer reach this row.
onBeforeUnmount(() => trial.revert());

defineExpose({ make, change, copy, addFile: upload });
</script>
