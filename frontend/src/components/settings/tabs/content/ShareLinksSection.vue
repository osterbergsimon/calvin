<template>
  <SettingGroup title="Share links" data-test="share-links">
    <SettingRow label="Guest photos">
      <template #description>
        <InlineNote>{{ DESCRIPTION }}</InlineNote>
        <InlineNote aria-live="polite" data-test="share-links-live">{{ liveMessage }}</InlineNote>
      </template>
      <Button
        v-if="!formOpen"
        data-test="share-links-create"
        :variant="store.links.length ? 'secondary' : 'primary'"
        @click="openForm"
      >
        Create link
      </Button>
    </SettingRow>

    <SettingRow v-if="formOpen" label="New share link" stacked>
      <form data-test="share-link-form" novalidate @submit.prevent="submit">
        <TextField
          ref="nameField"
          v-model="name"
          label="Name"
          input-id="share-link-name"
          placeholder="Grandma"
          hint="Who the link is for, so you know which one to revoke."
          :error="nameError"
        />
        <TextField
          ref="folderField"
          v-model="folder"
          label="Folder in Local photos"
          input-id="share-link-folder"
          :hint="folderHint"
          :error="folderError"
        />
        <SettingRow label="Link works for" flush>
          <SelectPill
            v-model="expiresInDays"
            :options="expiryOptions"
            aria-label="Link works for"
          />
        </SettingRow>
        <SettingRow
          label="Photo limit"
          description="The link stops taking photos after this many."
          flush
        >
          <SelectPill v-model="maxPhotos" :options="photoLimitOptions" aria-label="Photo limit" />
        </SettingRow>
        <SettingRow label="Guests see all photos" :description="SEE_ALL_DESCRIPTION" flush>
          <ToggleSwitch
            v-model="guestsSeeAll"
            aria-label="Guests see all photos added with this link"
            data-test="share-link-see-all"
          />
        </SettingRow>
        <Button
          type="submit"
          variant="primary"
          data-test="share-link-submit"
          :loading="creating"
          loading-label="Creating…"
        >
          Create
        </Button>
        <Button data-test="share-link-cancel" :disabled="creating" @click="closeForm">
          Cancel
        </Button>
        <InlineNote v-if="createError" tone="err" role="alert">{{ createError }}</InlineNote>
      </form>
    </SettingRow>

    <SettingRow
      v-if="store.loadFailed && !store.links.length"
      label="Your links"
      description="Couldn't load share links."
    >
      <Button data-test="share-links-retry" @click="load">Try again</Button>
    </SettingRow>

    <EmptyState
      v-else-if="!store.loading && !store.links.length && !formOpen"
      compact
      :icon="mdiLinkVariant"
      title="No share links yet."
      :phone-hint="false"
      data-test="share-links-empty"
    />

    <SettingGroup v-if="store.links.length" title="Your links" list>
      <template v-for="item in store.links" :key="item.id">
        <ListRow
          :name="item.name"
          :meta="linkMeta(item)"
          :data-link="item.id"
          data-test="share-link-row"
        >
          <InlineNote v-if="problemOf(item)" tone="warn" data-test="share-link-folder-problem">
            {{ problemOf(item) }}
            <template #action>
              <!-- aria-disabled, not disabled: a disabled button drops focus to the page. -->
              <Button
                size="sm"
                data-test="share-link-check-folder"
                :aria-label="`${checking[item.folder] ? 'Checking…' : 'Check again'}, ${item.name}`"
                :aria-disabled="checking[item.folder] ? 'true' : undefined"
                @click="checkFolder(item, $event)"
              >
                {{ checking[item.folder] ? "Checking…" : "Check again" }}
              </Button>
              <span v-if="checkAnswers[item.folder]" data-test="share-link-check-answer">
                {{ checkAnswers[item.folder] }}
              </span>
            </template>
          </InlineNote>
          <InlineNote
            v-else-if="checkAnswers[item.folder]"
            tone="ok"
            data-test="share-link-folder-found"
          >
            {{ checkAnswers[item.folder] }}
          </InlineNote>
          <template #actions>
            <Tag v-if="item.expired" tone="warn" data-test="share-link-expired">Expired</Tag>
            <ToggleSwitch
              :model-value="Boolean(item.guestsSeeAll)"
              :aria-label="`Guests see all photos added with ${item.name}`"
              data-test="share-link-row-see-all"
              @update:model-value="value => saveSeeAll(item, value)"
            />
            <Button
              size="sm"
              data-test="share-link-show"
              :aria-label="`${shownId === item.id ? 'Hide' : 'Show'} QR code for ${item.name}`"
              :aria-expanded="shownId === item.id ? 'true' : 'false'"
              @click="toggleQr(item)"
            >
              {{ shownId === item.id ? "Hide QR" : "Show QR" }}
            </Button>
            <Button
              size="sm"
              data-test="share-link-rename"
              :aria-label="`Rename ${item.name}`"
              @click="startRename(item)"
            >
              Rename
            </Button>
            <Button
              variant="danger"
              size="sm"
              data-test="share-link-revoke"
              :aria-label="`Revoke ${item.name}`"
              @click="askRevoke(item)"
            >
              Revoke
            </Button>
          </template>
        </ListRow>

        <form
          v-if="renamingId === item.id"
          data-test="share-link-rename-form"
          novalidate
          @submit.prevent="saveRename(item)"
        >
          <TextField
            v-model="renameValue"
            :label="`New name for ${item.name}`"
            :input-id="`share-link-rename-${item.id}`"
            :error="renameError"
          />
          <Button type="submit" size="sm" variant="primary">Save</Button>
          <Button size="sm" @click="renamingId = null">Cancel</Button>
        </form>

        <Card v-if="shownId === item.id" data-test="share-link-qr">
          <PhoneSetupCard
            :url="urlFor(item)"
            title="Scan to add photos"
            hint="Open it on the phone, then tap Add photos. On Android, install it to share photos straight from the gallery."
            compact
          />
          <Button size="sm" data-test="share-link-copy" @click="copyUrl(item)">
            {{ copiedId === item.id ? "Copied" : "Copy link" }}
          </Button>
        </Card>

        <InlineNote v-if="rowErrors[item.id]" tone="err" data-test="share-link-row-error">
          {{ rowErrors[item.id] }}
        </InlineNote>
      </template>
    </SettingGroup>

    <ConfirmModal
      :show="Boolean(revoking)"
      :title="`Revoke ${revoking?.name ?? 'link'}?`"
      :message="revokeMessage"
      confirm-text="Revoke link"
      :danger="true"
      @confirm="revoke"
      @cancel="revoking = null"
    >
      <SettingRow
        v-if="revoking?.uploadCount && !problemOf(revoking)"
        :label="`Also remove the ${photoCount(revoking.uploadCount)} sent with this link`"
        flush
      >
        <ToggleSwitch
          v-model="removePhotos"
          :aria-label="`Also remove the ${photoCount(revoking.uploadCount)} sent with this link`"
          data-test="share-link-remove-photos"
        />
      </SettingRow>
    </ConfirmModal>
  </SettingGroup>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { mdiLinkVariant } from "@mdi/js";
import { useShareLinksStore } from "@/stores/shareLinks";
import { listFolders, shareUrl } from "@/services/shareApi";
import { resolveServerUrl } from "@/utils/serverUrl";
import { formatKeyDate, formatLastUsed } from "@/utils/apiKeyFormat";
import { logError } from "@/utils/logger";
import Button from "@/components/ui/Button.vue";
import Card from "@/components/ui/Card.vue";
import EmptyState from "@/components/ui/EmptyState.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import ListRow from "@/components/ui/ListRow.vue";
import PhoneSetupCard from "@/components/ui/PhoneSetupCard.vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import SettingGroup from "@/components/ui/SettingGroup.vue";
import Tag from "@/components/ui/Tag.vue";
import TextField from "@/components/ui/TextField.vue";
import ToggleSwitch from "@/components/ui/ToggleSwitch.vue";
import ConfirmModal from "@/components/ui/ConfirmModal.vue";
import SettingRow from "@/components/settings/shell/SettingRow.vue";

// Settings › Content › Photos: share links for guest photo upload (calvin-mwqo).
// The URL (and so the QR code) can be shown again at any time; revoking is
// immediate and can also remove the photos guests sent with the link.

const DESCRIPTION = "Let guests add photos to one folder in Local photos from their phone.";
const SEE_ALL_DESCRIPTION =
  "Everyone with the link sees and can remove every photo added with it. Off: only their own.";
const DEFAULT_FOLDER = "Guests";
// How long the server looks at the photo drive before it answers without it
// (COUNT_TIMEOUT in share.py).
const SERVER_LOOK_MS = 3000;
const expiryOptions = [
  { value: 0, label: "Until revoked" },
  { value: 1, label: "1 day" },
  { value: 7, label: "1 week" },
  { value: 30, label: "30 days" },
];
// The server's default per-link quota is 500 photos.
const DEFAULT_PHOTO_LIMIT = 500;
const photoLimitOptions = [
  { value: 100, label: "100 photos" },
  { value: 500, label: "500 photos" },
  { value: 2000, label: "2,000 photos" },
];

const store = useShareLinksStore();
const serverUrl = ref("");

const formOpen = ref(false);
const name = ref("");
const folder = ref(DEFAULT_FOLDER);
const expiresInDays = ref(0);
const maxPhotos = ref(DEFAULT_PHOTO_LIMIT);
const guestsSeeAll = ref(true);
const nameError = ref("");
const folderError = ref("");
const createError = ref("");
const creating = ref(false);

const shownId = ref(null);
const copiedId = ref(null);
const renamingId = ref(null);
const renameValue = ref("");
const renameError = ref("");
const revoking = ref(null);
const removePhotos = ref(false);
const rowErrors = ref({});
const liveMessage = ref("");
const nameField = ref(null);
const folderField = ref(null);
// Check again, by folder: one answer covers every link to it.
const checking = ref({});
const checkAnswers = ref({});
// The warning as it was when Check again was pressed, shown until a check finds the folder.
const heldProblems = ref({});

const problemOf = item => item.folderProblem || heldProblems.value[item.folder] || "";
const revokeMessage = computed(() => {
  const item = revoking.value;
  return item && problemOf(item) && item.uploadCount
    ? "The link stops working right away. Calvin can't reach its photos now, so it can't " +
        "remove them. If the folder comes back, delete them in Manage photos."
    : "The link stops working right away. Photos already sent stay in Local photos unless you remove them.";
});

const folderHint = computed(() => {
  const existing = store.folders;
  return existing.length
    ? `Photos land here. Existing folders: ${existing.join(", ")}.`
    : "Photos land here. Calvin creates the folder.";
});

watch(name, () => (nameError.value = ""));
watch(folder, () => (folderError.value = ""));

const photoCount = count => `${count} photo${count === 1 ? "" : "s"}`;

/** Which field a 422 is about: the server checks the length limits, not this form. */
const invalidField = err => {
  const detail = err?.response?.data?.detail;
  if (Array.isArray(detail)) return detail[0]?.loc?.at(-1) || "";
  return detail?.code === "invalid_folder" ? "folder" : "";
};

const linkMeta = item => {
  const now = new Date();
  const created = formatKeyDate(item.createdAt, now);
  return [
    [
      `Folder ${item.folder}`,
      created ? `Created ${created}` : "",
      item.guestsSeeAll ? "Guests see all photos" : "Guests see their own photos",
    ]
      .filter(Boolean)
      .join(" · "),
    [
      item.lastUsedAt ? `Last used ${formatLastUsed(item.lastUsedAt, now)}` : "Never used",
      photoCount(item.uploadCount || 0),
      item.expiresAt && !item.expired ? `Ends ${formatKeyDate(item.expiresAt, now)}` : "",
    ]
      .filter(Boolean)
      .join(" · "),
  ];
};

const urlFor = item => shareUrl(serverUrl.value || window.location.origin, item.path);

async function load() {
  heldProblems.value = {};
  checkAnswers.value = {};
  try {
    await store.fetchLinks();
  } catch (err) {
    logError("[ShareLinksSection]", "load failed", err?.response?.status);
  }
}

/** true: found; false: still missing; null: Calvin didn't say. */
async function lookForFolder(folderName) {
  const started = performance.now();
  try {
    await store.fetchLinks();
    if (store.loadFailed) return null;
    if (store.links.some(l => l.folder === folderName && l.folderProblem)) return false;
    // "No problem" is also the answer when the server gave up looking, and with
    // Local photos off. Only a quick answer and a listed folder mean it is there.
    if (performance.now() - started >= SERVER_LOOK_MS) return null;
    return (await listFolders()).includes(folderName) ? true : null;
  } catch (err) {
    logError("[ShareLinksSection]", "check failed", err?.response?.status);
    return null;
  }
}

async function checkFolder(item, event) {
  const { folder: folderName, id } = item;
  if (checking.value[folderName]) return;
  const button = event.currentTarget;
  const hadFocus = document.activeElement === button;
  checking.value[folderName] = true;
  heldProblems.value[folderName] = problemOf(item);
  checkAnswers.value[folderName] = "";
  liveMessage.value = ""; // so the same answer is read again
  const found = await lookForFolder(folderName);
  let answer = "Couldn't check. Try again.";
  if (found) answer = `Found ${folderName}. Its links take photos again.`;
  else if (found === false) answer = `${folderName} still takes no photos.`;
  if (found) delete heldProblems.value[folderName];
  delete checking.value[folderName];
  checkAnswers.value[folderName] = answer;
  liveMessage.value = answer;
  if (!found || !hadFocus) return;
  // The button went away with the warning: stay on this link's row.
  await nextTick();
  if (!button.isConnected && document.activeElement === document.body) {
    document.querySelector(`[data-link="${id}"] [data-test='share-link-show']`)?.focus();
  }
}

/** A refused new link: go to the field that says why, however far above Create it is. */
async function showRefusal(field) {
  await nextTick();
  field.value?.focus();
  field.value?.$el.scrollIntoView?.({ block: "nearest" });
}

onMounted(async () => {
  load();
  store.fetchFolders();
  serverUrl.value = await resolveServerUrl();
});

function openForm() {
  formOpen.value = true;
  createError.value = "";
}

function closeForm() {
  formOpen.value = false;
  name.value = "";
  folder.value = DEFAULT_FOLDER;
  expiresInDays.value = 0;
  maxPhotos.value = DEFAULT_PHOTO_LIMIT;
  guestsSeeAll.value = true;
  createError.value = "";
}

async function submit() {
  if (creating.value) return;
  const trimmed = name.value.trim();
  if (!trimmed) {
    nameError.value = "Give the link a name.";
    return;
  }
  const folderName = folder.value.trim();
  if (!folderName) {
    folderError.value = "Choose a folder.";
    return;
  }
  creating.value = true;
  createError.value = "";
  try {
    const link = await store.createLink({
      name: trimmed,
      folder: folderName,
      expiresInDays: expiresInDays.value || null,
      maxPhotos: maxPhotos.value,
      guestsSeeAll: guestsSeeAll.value,
    });
    closeForm();
    shownId.value = link.id;
    liveMessage.value = `${link.name} created. Scan the QR code on the guest's phone.`;
  } catch (err) {
    const status = err?.response?.status;
    const refuse = (field, error, message) => {
      error.value = message;
      showRefusal(field);
    };
    if (err?.response?.data?.detail?.code === "photo_folder_missing") {
      refuse(folderField, folderError, err.response.data.detail.message);
      load(); // the rows of the folder's other links say it too
    } else if (status === 409) {
      refuse(nameField, nameError, `You already have a link called ${trimmed}.`);
    } else if (status === 422 && invalidField(err) === "name") {
      refuse(nameField, nameError, "Use a shorter name.");
    } else if (status === 422) {
      refuse(folderField, folderError, "Use letters, numbers, spaces, - or _.");
    } else if (status !== 401) {
      createError.value = "Couldn't create the link. Try again.";
      logError("[ShareLinksSection]", "create failed", status);
    }
  } finally {
    creating.value = false;
  }
}

function toggleQr(item) {
  shownId.value = shownId.value === item.id ? null : item.id;
}

async function copyUrl(item) {
  try {
    await navigator.clipboard.writeText(urlFor(item));
    copiedId.value = item.id;
    liveMessage.value = "Link copied.";
  } catch {
    rowErrors.value = { ...rowErrors.value, [item.id]: "Couldn't copy. Long-press the address." };
  }
}

function startRename(item) {
  renamingId.value = item.id;
  renameValue.value = item.name;
  renameError.value = "";
}

async function saveRename(item) {
  const trimmed = renameValue.value.trim();
  if (!trimmed) {
    renameError.value = "Give the link a name.";
    return;
  }
  try {
    await store.renameLink(item.id, trimmed);
    renamingId.value = null;
    liveMessage.value = `Renamed to ${trimmed}.`;
  } catch (err) {
    const status = err?.response?.status;
    if (status === 409) renameError.value = `You already have a link called ${trimmed}.`;
    else if (status !== 401) renameError.value = "Couldn't rename the link. Try again.";
  }
}

async function saveSeeAll(item, value) {
  rowErrors.value = { ...rowErrors.value, [item.id]: "" };
  try {
    await store.setGuestsSeeAll(item.id, value);
    liveMessage.value = value
      ? `Guests of ${item.name} now see all photos added with it.`
      : `Guests of ${item.name} now see only their own photos.`;
  } catch (err) {
    if (err?.response?.status !== 401) {
      rowErrors.value = { ...rowErrors.value, [item.id]: "Couldn't change this link. Try again." };
      logError("[ShareLinksSection]", "update failed", err?.response?.status);
    }
  }
}

function askRevoke(item) {
  rowErrors.value = { ...rowErrors.value, [item.id]: "" };
  removePhotos.value = false;
  revoking.value = item;
}

async function revoke() {
  const item = revoking.value;
  revoking.value = null;
  if (!item) return;
  try {
    await store.revokeLink(item.id, { removePhotos: removePhotos.value });
    if (shownId.value === item.id) shownId.value = null;
    liveMessage.value = `${item.name} revoked.`;
    // Revoking can be the way out for the folder's other links.
    if (problemOf(item)) await load();
  } catch (err) {
    if (err?.response?.status !== 401) {
      rowErrors.value = { ...rowErrors.value, [item.id]: "Couldn't revoke this link. Try again." };
      logError("[ShareLinksSection]", "revoke failed", err?.response?.status);
    }
  }
}
</script>
