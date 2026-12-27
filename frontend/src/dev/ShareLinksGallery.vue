<!-- Dev-only: /ui-gallery.html?section=share-links. Settings' Share links list:
     a healthy link, a missing folder, a missing marker file, checks that found
     the folder still missing, found it and couldn't check, a check still
     running, and long names. `&state=form` opens New share link; `&state=refused`
     has a new link refused at its folder, `&state=failed` one that failed. Fixed
     data and no backend: the store's requests are replaced, so nothing is sent. -->
<template>
  <div
    ref="galleryEl"
    class="share-gallery"
    :class="{ dark: preset.dark }"
    :style="preset.vars"
    :data-theme="themeName"
    :data-mode="preset.dark ? 'dark' : 'light'"
    data-test="share-links-gallery"
  >
    <h1 class="share-gallery__title">Calvin share links</h1>
    <div class="share-gallery__panel">
      <ShareLinksSection />
    </div>
  </div>
</template>

<script setup>
import { nextTick, onMounted, ref } from "vue";
import ShareLinksSection from "@/components/settings/tabs/content/ShareLinksSection.vue";
import { useShareLinksStore } from "@/stores/shareLinks";
import { presetServerUrl } from "@/utils/serverUrl";
import { galleryTheme } from "./galleryThemes.js";

const params = new URLSearchParams(window.location.search);
const themeName = params.get("theme") ?? "calvin";
const preset = galleryTheme(
  themeName,
  params.get("mode") ??
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);

// The server's words (share.py).
const folderMissing = folder =>
  `Calvin can't find the folder ${folder} in Local photos, so its links take no photos. ` +
  "Connect its drive or put the folder back. " +
  `If it is gone for good, revoke every link to ${folder}, then create a new one.`;
const markerMissing = folder =>
  `The folder ${folder} is in Local photos, but its hidden .calvin-share file is missing, ` +
  "so its links take no photos. Connect its drive if it isn't connected. If the photos are " +
  "in the folder, add an empty file named .calvin-share to it. " +
  `Or revoke every link to ${folder}, then create a new one.`;

const link = (id, name, folder, over = {}) => ({
  id,
  name,
  folder,
  createdAt: "2026-10-30T09:00:00Z",
  lastUsedAt: null,
  expiresAt: null,
  expired: false,
  uploadCount: 12,
  guestsSeeAll: true,
  folderProblem: null,
  folderChecked: true,
  path: `/share/${id}.EXAMPLE/`,
  ...over,
});

const LINKS = [
  link("healthy", "Grandma", "Family"),
  link("folder", "Uncle Bo", "Guests", { folderProblem: folderMissing("Guests") }),
  link("marker", "Neighbours", "Party", { folderProblem: markerMissing("Party") }),
  link("still", "Book club", "Summer", { folderProblem: folderMissing("Summer") }),
  link("found", "Scouts", "Camp", { folderProblem: folderMissing("Camp") }),
  link("unsure", "Football", "Away", { folderProblem: folderMissing("Away") }),
  link("checking", "Choir", "Concert", { folderProblem: folderMissing("Concert") }),
  link("long", "Grandma and Grandpa in the summer house", "Midsummer at the lake 2026 and after", {
    folderProblem: folderMissing("Midsummer at the lake 2026 and after"),
  }),
];

presetServerUrl("http://calvin.example.test:8000");
const state = params.get("state");
const store = useShareLinksStore();
// What the next read of the links answers.
let next = LINKS;
let hang = false;
store.fetchLinks = async () => {
  if (hang) await new Promise(() => {});
  store.links = next;
};
store.fetchFolders = async () => {
  store.folders = ["Camp", "Family", "Guests"];
};
store.createLink = async () => {
  const refusal =
    state === "failed"
      ? { status: 500 }
      : {
          status: 409,
          data: {
            detail: {
              code: "photo_folder_missing",
              message: `${folderMissing("Guests")} Or choose another folder.`,
            },
          },
        };
  throw Object.assign(new Error("refused"), { response: refusal });
};

const galleryEl = ref(null);
const find = selector => galleryEl.value.querySelector(selector);
const settle = () => new Promise(resolve => setTimeout(resolve));
const press = async selector => {
  find(selector)?.click();
  await settle();
};
const check = id => press(`[data-link='${id}'] [data-test='share-link-check-folder']`);

// Press the buttons each state needs.
onMounted(async () => {
  await nextTick();
  if (["form", "refused", "failed"].includes(state)) {
    await press("[data-test='share-links-create']");
    if (state === "form") return;
    const name = find("#share-link-name");
    name.value = "Aunt Eva";
    name.dispatchEvent(new Event("input"));
    await press("[data-test='share-link-submit']");
    return;
  }
  await check("still");
  next = LINKS.map(item => ({ ...item, folderProblem: null, folderChecked: false }));
  await check("unsure");
  next = LINKS.map(item => (item.id === "found" ? { ...item, folderProblem: null } : item));
  await check("found");
  hang = true;
  await check("checking");
});
</script>

<style scoped>
.share-gallery {
  display: grid;
  grid-template-columns: minmax(0, 43rem);
  justify-content: center;
  align-content: start;
  gap: var(--gap-section);
  min-height: 100vh;
  padding: var(--gap-4);
  background: var(--bg-0);
  color: var(--ink);
  font-family: var(--font-ui);
}

.share-gallery__title {
  font-family: var(--font-display);
  font-size: var(--text-display);
}

.share-gallery__panel {
  background: var(--bg-1);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
}
</style>
