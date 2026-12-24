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
      <form ref="formEl" data-test="share-link-form" novalidate @submit.prevent="submit">
        <StatusRegion as="p" show unseen data-test="share-link-announce">
          {{ refusalMessage }}
        </StatusRegion>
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
          description="How many photos the link can hold at once."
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
          ref="createButton"
          type="submit"
          variant="primary"
          data-test="share-link-submit"
          :aria-describedby="createError ? 'share-link-create-error' : undefined"
          :loading="creating"
          loading-label="Creating…"
        >
          Create
        </Button>
        <Button data-test="share-link-cancel" :disabled="creating" @click="closeForm">
          Cancel
        </Button>
        <InlineNote
          v-if="createError"
          id="share-link-create-error"
          ref="createNote"
          tone="err"
          role="alert"
        >
          {{ createError }}
        </InlineNote>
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
                {{ checkAnswers[item.folder].text }}
              </span>
            </template>
          </InlineNote>
          <InlineNote
            v-else-if="checkAnswers[item.folder]?.found"
            tone="ok"
            data-test="share-link-folder-found"
          >
            {{ checkAnswers[item.folder].text }}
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
import { shareUrl } from "@/services/shareApi";
import { resolveServerUrl } from "@/utils/serverUrl";
import { formatKeyDate, formatLastUsed } from "@/utils/apiKeyFormat";
import { revealInView } from "@/utils/revealInView";
import { logError } from "@/utils/logger";
import Button from "@/components/ui/Button.vue";
import Card from "@/components/ui/Card.vue";
import EmptyState from "@/components/ui/EmptyState.vue";
import InlineNote from "@/components/ui/InlineNote.vue";
import ListRow from "@/components/ui/ListRow.vue";
import PhoneSetupCard from "@/components/ui/PhoneSetupCard.vue";
import SelectPill from "@/components/ui/SelectPill.vue";
import SettingGroup from "@/components/ui/SettingGroup.vue";
import StatusRegion from "@/components/ui/StatusRegion.vue";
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
const formEl = ref(null);
const createButton = ref(null);
const createNote = ref(null);
// Said, not shown: the field's own message is what is seen.
const refusalMessage = ref("");
// Check again, by folder: one answer covers every link to it.
const checking = ref({});
const checkAnswers = ref({});
// What is wrong with each folder, as the last reply that looked said it.
const folderProblems = ref({});

const problemOf = item => folderProblems.value[item.folder] || "";

// Every reply for a link ends up here, whichever request brought it: a list, a
// create or a change. One that did not look (folderChecked false, no problem)
// says nothing about the folder, so what is known stays.
watch(
  () => store.links,
  (links, before) => {
    const replied = links.filter(l => !before?.includes(l));
    for (const item of replied) {
      if (item.folderChecked && !item.folderProblem) delete folderProblems.value[item.folder];
    }
    for (const item of replied) {
      if (!item.folderProblem) continue;
      folderProblems.value[item.folder] = item.folderProblem;
      // A found folder that has a problem again is no longer found.
      if (checkAnswers.value[item.folder]?.found) delete checkAnswers.value[item.folder];
    }
  },
  { immediate: true }
);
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

watch(name, () => (nameError.value = refusalMessage.value = ""));
watch(folder, () => (folderError.value = refusalMessage.value = ""));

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
  checkAnswers.value = {};
  try {
    await store.fetchLinks();
  } catch (err) {
    logError("[ShareLinksSection]", "load failed", err?.response?.status);
  }
}

/** What Calvin can say about a folder now: the answer and whether it is good. */
async function lookForFolder(folderName) {
  const unknown = { found: false, text: `Couldn't check the folder ${folderName}. Try again.` };
  try {
    await store.fetchLinks();
    if (store.loadFailed) return unknown;
    const links = store.links.filter(l => l.folder === folderName);
    // Every link to it was revoked meanwhile: there is nothing to say about.
    if (!links.length) return { found: false, text: "" };
    if (links.some(l => l.folderProblem)) {
      return { found: false, text: `The folder ${folderName} still takes no photos.` };
    }
    if (!links.every(l => l.folderChecked)) return unknown;
    // No problem with nothing on disk yet: the next photo creates the folder.
    await store.fetchFolders();
    return {
      found: true,
      text: store.folders.includes(folderName)
        ? `Found ${folderName}. Its links take photos again.`
        : `Links to ${folderName} take photos again.`,
    };
  } catch (err) {
    logError("[ShareLinksSection]", "check failed", err?.response?.status);
    return unknown;
  }
}

async function checkFolder(item, event) {
  const { folder: folderName, id } = item;
  if (checking.value[folderName]) return;
  const button = event.currentTarget;
  const hadFocus = document.activeElement === button;
  checking.value[folderName] = true;
  delete checkAnswers.value[folderName];
  liveMessage.value = ""; // so the same answer is read again
  const answer = await lookForFolder(folderName);
  delete checking.value[folderName];
  checkAnswers.value[folderName] = answer;
  liveMessage.value = answer.text;
  if (!answer.found || !hadFocus) return;
  // The button went away with the warning: stay on this link's row.
  await nextTick();
  if (!button.isConnected && document.activeElement === document.body) {
    document.querySelector(`[data-link="${id}"] [data-test='share-link-show']`)?.focus();
  }
}

/**
 * Every refused create ends here: the message at what is at fault ("name",
 * "folder", or neither: beside Create), in view, focused and said. `from` had
 * focus when the form was sent.
 */
async function refuse(at, message, from) {
  const [error, field] = { name: [nameError, nameField], folder: [folderError, folderField] }[
    at
  ] ?? [createError];
  error.value = message;
  refusalMessage.value = ""; // so the same refusal is read again
  await nextTick();
  if (!formEl.value) return; // the section was left while the create waited
  const active = document.activeElement;
  const input = field?.value.$el.querySelector("input");
  // Taking focus from where the owner has moved to would send their typing here.
  const move = [from, createButton.value.$el, document.body].includes(active);
  // Focus arriving on a field reads its message, so the region says it only when
  // focus stays where it is. The message beside Create is an alert of its own.
  if (field && (!move || active === input)) refusalMessage.value = message;
  if (!move) return;
  if (field) {
    field.value.focus();
    const root = field.value.$el;
    revealInView([
      root.querySelector("label"),
      root.querySelector("input"),
      root.querySelector(".text-field__note"),
    ]);
  } else {
    createButton.value.$el.focus();
    revealInView([createButton.value.$el, createNote.value.$el]);
  }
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
  refusalMessage.value = "";
}

async function submit() {
  if (creating.value) return;
  const from = document.activeElement;
  createError.value = "";
  refusalMessage.value = "";
  const trimmed = name.value.trim();
  if (!trimmed) return refuse("name", "Give the link a name.", from);
  const folderName = folder.value.trim();
  if (!folderName) return refuse("folder", "Choose a folder.", from);
  let refusal = null;
  creating.value = true;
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
    const invalid = status === 422 ? invalidField(err) : "";
    if (err?.response?.data?.detail?.code === "photo_folder_missing") {
      refusal = ["folder", err.response.data.detail.message];
      load(); // the rows of the folder's other links say it too
    } else if (status === 409) {
      refusal = ["name", `You already have a link called ${trimmed}.`];
    } else if (invalid === "name") {
      refusal = ["name", "Use a shorter name."];
    } else if (invalid === "folder") {
      refusal = ["folder", "Use letters, numbers, spaces, - or _."];
    } else if (status !== 401) {
      refusal = [null, "Couldn't create the link. Try again."];
      logError("[ShareLinksSection]", "create failed", status);
    }
  } finally {
    creating.value = false;
  }
  // After `creating` is over: a disabled Create can't take focus.
  if (refusal) {
    await nextTick();
    await refuse(...refusal, from);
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
