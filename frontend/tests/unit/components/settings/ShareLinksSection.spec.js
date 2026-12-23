import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import api from "@/services/api";
import ShareLinksSection from "@/components/settings/tabs/content/ShareLinksSection.vue";
import SelectPill from "@/components/ui/SelectPill.vue";

vi.mock("@/utils/serverUrl", () => ({
  resolveServerUrl: vi.fn(() => Promise.resolve("http://calvin.local:8000")),
}));
vi.mock("@/utils/logger", () => ({ logDebug: vi.fn(), logError: vi.fn(), logWarn: vi.fn() }));
vi.mock("qrcode", () => ({
  default: { toDataURL: vi.fn(value => Promise.resolve(`data:image/png;qr,${value}`)) },
}));

const NOW = new Date("2026-11-01T12:00:00Z");
// Dates read off the screen are built as local time, so the day is the same in every zone.
const link = (over = {}) => ({
  id: "l1",
  name: "Grandma",
  folder: "Guests",
  createdAt: new Date(2026, 9, 30, 9).toISOString(),
  lastUsedAt: null,
  expiresAt: null,
  expired: false,
  uploadCount: 0,
  guestsSeeAll: true,
  folderChecked: true,
  path: "/share/l1.TOKEN/",
  ...over,
});

let wrapper;
async function mountSection(links = [], folders = []) {
  api.get.mockImplementation(url =>
    Promise.resolve({
      data: url === "/share/folders" ? { folders } : { links: links.map(item => ({ ...item })) },
    })
  );
  wrapper = mount(ShareLinksSection, { attachTo: document.body });
  await flushPromises();
  return wrapper;
}
const find = sel => wrapper.find(`[data-test='${sel}']`);
const get = sel => wrapper.get(`[data-test='${sel}']`);
const rows = () => wrapper.findAll("[data-test='share-link-row']");
const pill = label =>
  wrapper.findAllComponents(SelectPill).find(c => c.props("ariaLabel") === label);

describe("ShareLinksSection", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    wrapper?.unmount();
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("shows an empty state with a create button", async () => {
    await mountSection();
    expect(find("share-links-empty").exists()).toBe(true);
    await get("share-links-create").trigger("click");
    expect(find("share-link-form").exists()).toBe(true);
  });

  it("lists links with folder, dates and photo count", async () => {
    await mountSection([
      link(),
      link({
        id: "l2",
        name: "Party",
        folder: "Party",
        uploadCount: 3,
        lastUsedAt: "2026-11-01T11:00:00Z",
        expired: true,
      }),
    ]);
    expect(rows()).toHaveLength(2);
    expect(rows()[0].text()).toContain("Grandma");
    expect(rows()[0].text()).toContain("Folder Guests");
    expect(rows()[0].text()).toContain("Created 30 Oct");
    expect(rows()[0].text()).toContain("Never used");
    expect(rows()[0].text()).toContain("0 photos");
    expect(rows()[1].text()).toContain("Last used 1 h ago");
    expect(rows()[1].text()).toContain("3 photos");
    expect(rows()[1].find("[data-test='share-link-expired']").exists()).toBe(true);
  });

  it("creates a link and shows its QR code and URL right away", async () => {
    await mountSection([], ["Party"]);
    await get("share-links-create").trigger("click");
    await wrapper.get("#share-link-name").setValue("Grandma");
    expect(wrapper.get("#share-link-folder").element.value).toBe("Guests");
    api.post.mockResolvedValueOnce({ data: { link: link() } });
    await get("share-link-form").trigger("submit");
    await flushPromises();

    expect(api.post).toHaveBeenCalledWith("/share/links", {
      name: "Grandma",
      folder: "Guests",
      max_photos: 500,
      guests_see_all: true,
    });
    expect(find("share-link-form").exists()).toBe(false);
    expect(rows()).toHaveLength(1);
    const qr = get("share-link-qr");
    expect(qr.text()).toContain("http://calvin.local:8000/share/l1.TOKEN/");
    expect(qr.find("img").attributes("src")).toContain("/share/l1.TOKEN/");
  });

  it("sends the chosen expiry", async () => {
    await mountSection();
    await get("share-links-create").trigger("click");
    await wrapper.get("#share-link-name").setValue("Party");
    pill("Link works for").vm.$emit("update:modelValue", 7);
    pill("Photo limit").vm.$emit("update:modelValue", 100);
    api.post.mockResolvedValueOnce({ data: { link: link({ name: "Party" }) } });
    await get("share-link-form").trigger("submit");
    await flushPromises();
    expect(api.post).toHaveBeenCalledWith("/share/links", {
      name: "Party",
      folder: "Guests",
      expires_in_days: 7,
      max_photos: 100,
      guests_see_all: true,
    });
  });

  it("asks for a name and reports a duplicate", async () => {
    await mountSection([link()]);
    await get("share-links-create").trigger("click");
    await get("share-link-form").trigger("submit");
    expect(wrapper.text()).toContain("Give the link a name.");
    expect(api.post).not.toHaveBeenCalled();

    await wrapper.get("#share-link-name").setValue("Other");
    api.post.mockRejectedValueOnce({ response: { status: 409 } });
    await get("share-link-form").trigger("submit");
    await flushPromises();
    expect(wrapper.text()).toContain("You already have a link called Other.");
  });

  it("re-shows the QR code and URL of an existing link", async () => {
    await mountSection([link()]);
    expect(find("share-link-qr").exists()).toBe(false);
    await get("share-link-show").trigger("click");
    await flushPromises();
    expect(get("share-link-qr").text()).toContain("http://calvin.local:8000/share/l1.TOKEN/");
    await get("share-link-show").trigger("click");
    expect(find("share-link-qr").exists()).toBe(false);
  });

  it("lets the owner turn off guests seeing all photos at create time", async () => {
    await mountSection();
    await get("share-links-create").trigger("click");
    await wrapper.get("#share-link-name").setValue("Party");
    const toggle = get("share-link-see-all");
    expect(toggle.attributes("aria-checked")).toBe("true");
    await toggle.trigger("click");
    api.post.mockResolvedValueOnce({ data: { link: link({ guestsSeeAll: false }) } });
    await get("share-link-form").trigger("submit");
    await flushPromises();
    expect(api.post).toHaveBeenCalledWith(
      "/share/links",
      expect.objectContaining({ guests_see_all: false })
    );
  });

  it("shows and changes whether guests see all photos on each link", async () => {
    await mountSection([link(), link({ id: "l2", name: "Party", guestsSeeAll: false })]);
    expect(rows()[0].text()).toContain("Guests see all photos");
    expect(rows()[1].text()).toContain("Guests see their own photos");
    const toggles = wrapper.findAll("[data-test='share-link-row-see-all']");
    expect(toggles[0].attributes("aria-label")).toBe("Guests see all photos added with Grandma");
    api.patch.mockResolvedValueOnce({ data: { link: link({ guestsSeeAll: false }) } });
    await toggles[0].trigger("click");
    await flushPromises();
    expect(api.patch).toHaveBeenCalledWith("/share/links/l1", { guests_see_all: false });
    expect(rows()[0].text()).toContain("Guests see their own photos");
  });

  it("renames a link", async () => {
    await mountSection([link()]);
    await get("share-link-rename").trigger("click");
    await wrapper.get("#share-link-rename-l1").setValue("Nana");
    api.patch.mockResolvedValueOnce({ data: { link: link({ name: "Nana" }) } });
    await get("share-link-rename-form").trigger("submit");
    await flushPromises();
    expect(api.patch).toHaveBeenCalledWith("/share/links/l1", { name: "Nana" });
    expect(rows()[0].text()).toContain("Nana");
  });

  it("revokes a link, keeping its photos by default", async () => {
    await mountSection([link({ uploadCount: 2 })]);
    await get("share-link-revoke").trigger("click");
    await flushPromises();
    expect(document.body.textContent).toContain("Also remove the 2 photos sent with this link");
    // An on/off choice is a ToggleSwitch, off by default.
    const toggle = document.querySelector("[data-test='share-link-remove-photos']");
    expect(toggle.getAttribute("role")).toBe("switch");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    api.delete.mockResolvedValueOnce({});
    document.querySelector("[data-test='confirm-accept']").click();
    await flushPromises();
    expect(api.delete).toHaveBeenCalledWith("/share/links/l1", { params: undefined });
    expect(rows()).toHaveLength(0);
  });

  it("revokes a link and removes its photos when asked", async () => {
    await mountSection([link({ uploadCount: 2 })]);
    await get("share-link-revoke").trigger("click");
    await flushPromises();
    const toggle = document.querySelector("[data-test='share-link-remove-photos']");
    toggle.click();
    await flushPromises();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    api.delete.mockResolvedValueOnce({});
    document.querySelector("[data-test='confirm-accept']").click();
    await flushPromises();
    expect(api.delete).toHaveBeenCalledWith("/share/links/l1", {
      params: { remove_photos: true },
    });
  });

  describe("when a link's folder is missing", () => {
    const PROBLEM = "Calvin can't find the folder Guests in Local photos. Connect its drive.";
    const UNSURE = "Couldn't check the folder Guests. Try again.";
    const problems = () => wrapper.findAll("[data-test='share-link-folder-problem']");

    it("says so under each link it stops, and only there", async () => {
      await mountSection([
        link({ folderProblem: PROBLEM }),
        link({ id: "l2", name: "Party", folder: "Party", folderProblem: null }),
      ]);
      expect(problems()).toHaveLength(1);
      expect(problems()[0].text()).toContain(PROBLEM);
      expect(problems()[0].classes()).toContain("inline-note--warn");
    });

    it("goes away with Check again once the folder is back", async () => {
      const item = link({ folderProblem: PROBLEM });
      await mountSection([item], ["Guests"]);
      item.folderProblem = null;
      await get("share-link-check-folder").trigger("click");
      await flushPromises();
      expect(problems()).toHaveLength(0);
    });

    it("shows the server's words on the folder field when a new link is refused", async () => {
      const item = link();
      await mountSection([item]);
      item.folderProblem = PROBLEM;
      await get("share-links-create").trigger("click");
      await wrapper.get("#share-link-name").setValue("Later");
      api.post.mockRejectedValueOnce({
        response: {
          status: 409,
          data: { detail: { code: "photo_folder_missing", message: PROBLEM } },
        },
      });
      await get("share-link-form").trigger("submit");
      await flushPromises();
      expect(get("share-link-form").text()).toContain(PROBLEM);
      expect(get("share-link-form").text()).not.toContain("Couldn't create the link");
      expect(get("share-link-form").text()).not.toContain("You already have a link");
      // The existing links' rows catch up too.
      expect(problems()).toHaveLength(1);
    });

    const check = () => get("share-link-check-folder");
    const answer = () => find("share-link-check-answer");
    const live = () => get("share-links-live").text();
    const press = async () => {
      await check().trigger("click");
      await flushPromises();
    };

    it("is inside the card of the link it is about", async () => {
      await mountSection([link({ folderProblem: PROBLEM })]);
      expect(rows()[0].find("[data-test='share-link-folder-problem']").exists()).toBe(true);
    });

    it("says it is checking, and ignores more presses until the answer", async () => {
      await mountSection([link({ folderProblem: PROBLEM })]);
      let finish;
      api.get.mockClear();
      api.get.mockImplementation(() => new Promise(resolve => (finish = resolve)));
      check().element.focus();
      await press();
      await press();
      expect(check().text()).toBe("Checking…");
      expect(check().attributes("aria-disabled")).toBe("true");
      // Not `disabled`: that would drop focus to the page.
      expect(check().attributes("disabled")).toBeUndefined();
      expect(api.get).toHaveBeenCalledTimes(1);

      finish({ data: { links: [link({ folderProblem: PROBLEM })] } });
      await flushPromises();
      expect(check().text()).toBe("Check again");
      expect(check().attributes("aria-disabled")).toBeUndefined();
      expect(document.activeElement).toBe(check().element);
    });

    it("answers beside the button and aloud when the folder is still missing", async () => {
      await mountSection([link({ folderProblem: PROBLEM })]);
      await press();
      expect(answer().text()).toBe("The folder Guests still takes no photos.");
      expect(live()).toBe("The folder Guests still takes no photos.");
    });

    it("says it couldn't check, and keeps the warning, when the request fails", async () => {
      await mountSection([link({ folderProblem: PROBLEM })]);
      api.get.mockRejectedValue({ response: { status: 503 } });
      await press();
      expect(answer().text()).toBe(UNSURE);
      expect(live()).toBe(UNSURE);
      expect(problems()[0].text()).toContain(PROBLEM);
    });

    it("says the folder is found, and keeps focus on that link's row", async () => {
      const item = link({ id: "l2", folderProblem: PROBLEM });
      await mountSection([link({ folder: "Party" }), item], ["Guests"]);
      item.folderProblem = null;
      check().element.focus();
      await press();
      expect(problems()).toHaveLength(0);
      expect(rows()[1].text()).toContain("Found Guests. Its links take photos again.");
      expect(live()).toBe("Found Guests. Its links take photos again.");
      expect(document.activeElement).toBe(rows()[1].get("[data-test='share-link-show']").element);
    });

    // The server reports no problem both when it gave up looking and with Local photos off.
    it("does not answer Found when the server did not look, and keeps the warning", async () => {
      const item = link({ folderProblem: PROBLEM });
      await mountSection([item], ["Guests"]);
      item.folderProblem = null;
      item.folderChecked = false;
      await press();
      expect(live()).toBe(UNSURE);
      expect(problems()[0].text()).toContain(PROBLEM);
      expect(wrapper.text()).not.toContain("Found Guests");
    });

    // calvin-m9vu m5: nothing was ever recorded in it, so the next upload makes it.
    it("drops the warning when the server looked and finds nothing to create yet", async () => {
      const item = link({ folderProblem: PROBLEM });
      await mountSection([item], ["Party"]);
      item.folderProblem = null;
      await press();
      expect(problems()).toHaveLength(0);
      expect(live()).toBe("Links to Guests take photos again.");
    });

    // calvin-m9vu m1: a revoke reloads while the check is still waiting.
    it("never ticks a check that could not look", async () => {
      const bo = link({ id: "l2", name: "Bo", folderProblem: PROBLEM });
      const links = [link({ folderProblem: PROBLEM }), bo];
      await mountSection(links, ["Guests"]);
      let fail;
      api.get.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      await wrapper.findAll("[data-test='share-link-check-folder']")[1].trigger("click");
      links.splice(0, 2, { ...bo, folderProblem: null });
      api.delete.mockResolvedValueOnce({});
      await get("share-link-revoke").trigger("click");
      await flushPromises();
      document.querySelector("[data-test='confirm-accept']").click();
      await flushPromises();
      fail({ response: { status: 503 } });
      await flushPromises();
      expect(find("share-link-folder-found").exists()).toBe(false);
      expect(live()).toBe(UNSURE);
    });

    // calvin-m9vu m3
    it("keeps another folder's warning when the server did not look", async () => {
      const guests = link({ folderProblem: PROBLEM });
      const party = link({ id: "l2", name: "Party", folder: "Party", folderProblem: "Party gone" });
      await mountSection([guests, party]);
      for (const item of [guests, party]) {
        item.folderProblem = null;
        item.folderChecked = false;
      }
      await press();
      expect(problems()).toHaveLength(2);
      expect(rows()[1].text()).toContain("Party gone");
    });

    it("drops another folder's warning once the server looked and it is fine", async () => {
      const guests = link({ folderProblem: PROBLEM });
      const party = link({ id: "l2", name: "Party", folder: "Party", folderProblem: "Party gone" });
      await mountSection([guests, party], ["Guests", "Party"]);
      party.folderProblem = null;
      await press();
      expect(problems()).toHaveLength(1);
      expect(rows()[1].text()).not.toContain("Party gone");
    });

    // calvin-m9vu m4
    it("drops Found when the folder has a problem again", async () => {
      const item = link({ folderProblem: PROBLEM });
      await mountSection([item], ["Guests"]);
      item.folderProblem = null;
      await press();
      expect(wrapper.text()).toContain("Found Guests.");
      api.patch.mockResolvedValueOnce({ data: { link: link({ folderProblem: PROBLEM }) } });
      await get("share-link-rename").trigger("click");
      await get("share-link-rename-form").trigger("submit");
      await flushPromises();
      expect(problems()).toHaveLength(1);
      expect(wrapper.text()).not.toContain("Found Guests.");
    });

    // calvin-m9vu m6
    it("leaves focus where the owner went while a check was running", async () => {
      const item = link({ folderProblem: PROBLEM });
      await mountSection([item], ["Guests"]);
      await get("share-link-rename").trigger("click");
      const rename = wrapper.get("#share-link-rename-l1").element;
      check().element.focus();
      let finish;
      api.get.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
      await check().trigger("click");
      rename.focus();
      finish({ data: { links: [link()] } });
      await flushPromises();
      expect(problems()).toHaveLength(0);
      expect(document.activeElement).toBe(rename);
    });

    const unlooked = over => link({ folderProblem: null, folderChecked: false, ...over });

    it("keeps the warning when a rename reply did not look", async () => {
      await mountSection([link({ folderProblem: PROBLEM })]);
      api.patch.mockResolvedValueOnce({ data: { link: unlooked({ name: "Nana" }) } });
      await get("share-link-rename").trigger("click");
      await get("share-link-rename-form").trigger("submit");
      await flushPromises();
      expect(rows()[0].text()).toContain("Nana");
      expect(problems()[0].text()).toContain(PROBLEM);
      expect(check().exists()).toBe(true);
    });

    it("keeps the warning when a see-all reply did not look", async () => {
      await mountSection([link({ folderProblem: PROBLEM })]);
      api.patch.mockResolvedValueOnce({ data: { link: unlooked({ guestsSeeAll: false }) } });
      await get("share-link-row-see-all").trigger("click");
      await flushPromises();
      expect(problems()[0].text()).toContain(PROBLEM);
    });

    it("drops a held warning once a new link to that folder is accepted", async () => {
      const item = link({ folderProblem: PROBLEM });
      await mountSection([item], ["Guests"]);
      Object.assign(item, { folderProblem: null, folderChecked: false });
      await press();
      expect(problems()).toHaveLength(1);
      api.post.mockResolvedValueOnce({ data: { link: link({ id: "l2", name: "Later" }) } });
      await get("share-links-create").trigger("click");
      await wrapper.get("#share-link-name").setValue("Later");
      await get("share-link-form").trigger("submit");
      await flushPromises();
      expect(rows()).toHaveLength(2);
      expect(problems()).toHaveLength(0);
    });

    it("says nothing about a folder whose links are all gone", async () => {
      const links = [link({ folderProblem: PROBLEM })];
      await mountSection(links, ["Guests"]);
      links.splice(0, 1);
      await press();
      expect(rows()).toHaveLength(0);
      expect(live()).toBe("");
    });

    it("says why the photos can't be removed before revoking", async () => {
      await mountSection([link({ folderProblem: PROBLEM, uploadCount: 2 })]);
      await get("share-link-revoke").trigger("click");
      await flushPromises();
      expect(document.body.textContent).toContain(
        "The link stops working right away. Calvin can't reach its photos now, so it can't " +
          "remove them. If the folder comes back, delete them in Manage photos."
      );
      expect(document.body.textContent).not.toContain("unless you remove them");
    });

    it("moves to the folder field and scrolls to the refusal of a new link", async () => {
      await mountSection();
      await get("share-links-create").trigger("click");
      await wrapper.get("#share-link-name").setValue("Later");
      const scrolled = [];
      Element.prototype.scrollIntoView = function () {
        scrolled.push(this);
      };
      api.post.mockRejectedValueOnce({
        response: {
          status: 409,
          data: { detail: { code: "photo_folder_missing", message: PROBLEM } },
        },
      });
      await get("share-link-form").trigger("submit");
      await flushPromises();
      delete Element.prototype.scrollIntoView;
      const field = wrapper.get("#share-link-folder").element;
      expect(document.activeElement).toBe(field);
      expect(scrolled).toContain(field);
      expect(scrolled.some(el => el.textContent.includes(PROBLEM))).toBe(true);
    });

    it("checks the other links again after a revoke", async () => {
      const links = [
        link({ folderProblem: PROBLEM, uploadCount: 2 }),
        link({ id: "l2", name: "Party", folderProblem: PROBLEM }),
      ];
      await mountSection(links);
      await get("share-link-revoke").trigger("click");
      await flushPromises();
      // Photos in a folder Calvin can't find can't be removed.
      expect(document.querySelector("[data-test='share-link-remove-photos']")).toBeNull();
      api.delete.mockImplementationOnce(() => {
        links.splice(0, 2, link({ id: "l2", name: "Party", folderProblem: null }));
        return Promise.resolve({});
      });
      document.querySelector("[data-test='confirm-accept']").click();
      await flushPromises();
      expect(rows()).toHaveLength(1);
      expect(problems()).toHaveLength(0);
    });
  });

  it("offers a retry when loading fails", async () => {
    api.get.mockRejectedValue({ response: { status: 500 } });
    wrapper = mount(ShareLinksSection, { attachTo: document.body });
    await flushPromises();
    expect(find("share-links-retry").exists()).toBe(true);
  });

  it("is a SettingGroup of rows, with no wrapper div", async () => {
    await mountSection([link()]);
    const root = wrapper.element;
    expect(root.classList.contains("setting-group")).toBe(true);
    expect(root.dataset.test).toBe("share-links");
    expect(root.querySelector(".setting-group__title").textContent).toBe("Share links");
    // "Your links" is its own group; the QR code is not inside the ListRow.
    const groups = [...root.querySelectorAll(".setting-group__title")].map(h => h.textContent);
    expect(groups).toContain("Your links");
    await get("share-link-show").trigger("click");
    await flushPromises();
    expect(rows()[0].find("[data-test='share-link-qr']").exists()).toBe(false);
    expect(find("share-link-qr").exists()).toBe(true);
  });

  it("describes the feature in one sentence", async () => {
    await mountSection();
    expect(wrapper.text()).toContain(
      "Let guests add photos to one folder in Local photos from their phone."
    );
  });

  it("labels each row's actions with the link's name", async () => {
    await mountSection([link(), link({ id: "l2", name: "Party", path: "/share/l2.T/" })]);
    const labels = sel =>
      wrapper.findAll(`[data-test='${sel}']`).map(b => b.attributes("aria-label"));
    expect(labels("share-link-show")).toEqual([
      "Show QR code for Grandma",
      "Show QR code for Party",
    ]);
    expect(labels("share-link-rename")).toEqual(["Rename Grandma", "Rename Party"]);
    expect(labels("share-link-revoke")).toEqual(["Revoke Grandma", "Revoke Party"]);
  });

  it("names the submit button Create, apart from the header's Create link", async () => {
    await mountSection([link()]);
    await get("share-links-create").trigger("click");
    expect(get("share-link-submit").text()).toBe("Create");
    expect(find("share-links-create").exists()).toBe(false);
  });

  it("leaves length limits to the server (no duplicated literal)", async () => {
    await mountSection();
    await get("share-links-create").trigger("click");
    expect(wrapper.get("#share-link-name").attributes("maxlength")).toBeUndefined();
    expect(wrapper.get("#share-link-folder").attributes("maxlength")).toBeUndefined();
  });

  it("puts a too-long name error on the name field", async () => {
    await mountSection();
    await get("share-links-create").trigger("click");
    await wrapper.get("#share-link-name").setValue("x".repeat(60));
    api.post.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ loc: ["body", "name"], msg: "too long" }] } },
    });
    await get("share-link-form").trigger("submit");
    await flushPromises();
    expect(wrapper.text()).toContain("Use a shorter name.");
    expect(wrapper.text()).not.toContain("Use letters, numbers");
  });

  // calvin-zvwd: every refused or failed create is shown, focused and spoken.
  describe("a refused new link", () => {
    let scrolled;
    beforeEach(() => {
      scrolled = [];
      Element.prototype.scrollIntoView = function () {
        scrolled.push(this);
      };
    });
    afterEach(() => delete Element.prototype.scrollIntoView);

    const live = () => get("share-link-announce").text();
    const input = id => wrapper.get(`#share-link-${id}`).element;
    const openAndSubmit = async ({ name: linkName = "Later", folder, reject } = {}) => {
      await get("share-links-create").trigger("click");
      await wrapper.get("#share-link-name").setValue(linkName);
      if (folder !== undefined) await wrapper.get("#share-link-folder").setValue(folder);
      if (reject) api.post.mockRejectedValueOnce({ response: reject });
      get("share-link-submit").element.focus();
      await get("share-link-form").trigger("submit");
      await flushPromises();
    };
    const atField = (id, message) => {
      expect(document.activeElement).toBe(input(id));
      expect(scrolled).toContain(input(id));
      expect(scrolled.some(el => el.textContent.includes(message))).toBe(true);
      // Focus arriving on the field reads its description: saying it too doubles it.
      const described = input(id).getAttribute("aria-describedby");
      expect(document.getElementById(described).textContent).toContain(message);
      expect(live()).toBe("");
    };
    /** Submit with focus on `from`, and hold the answer until `refuse` is called. */
    const slowCreate = async (from = "submit") => {
      let fail;
      api.post.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      await get("share-links-create").trigger("click");
      await wrapper.get("#share-link-name").setValue("Later");
      const start = from === "submit" ? get("share-link-submit").element : input(from);
      start.focus();
      await get("share-link-form").trigger("submit");
      return async (status = 409) => {
        fail({ response: { status } });
        await flushPromises();
      };
    };
    const TAKEN = "You already have a link called Later.";

    it("leaves focus on another field of the form, and says the refusal", async () => {
      await mountSection();
      const refuse = await slowCreate("name");
      input("folder").focus();
      await refuse();
      expect(document.activeElement).toBe(input("folder"));
      expect(live()).toBe(TAKEN);
    });

    it("says the refusal of the field that already has focus", async () => {
      await mountSection();
      const refuse = await slowCreate("name");
      await refuse();
      expect(document.activeElement).toBe(input("name"));
      expect(live()).toBe(TAKEN);
    });

    it("moves on from the field the form was sent from", async () => {
      await mountSection();
      const refuse = await slowCreate("folder");
      await refuse();
      atField("name", TAKEN);
    });

    it("does nothing when the section is gone before the refusal", async () => {
      await mountSection();
      const errors = vi.fn();
      wrapper.vm.$.appContext.config.errorHandler = errors;
      const refuse = await slowCreate();
      const rejected = vi.fn();
      process.on("unhandledRejection", rejected);
      wrapper.unmount();
      wrapper = null;
      await refuse();
      await new Promise(resolve => setTimeout(resolve));
      process.off("unhandledRejection", rejected);
      expect(rejected).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
    });

    it.each(["folder", "name"])("stops saying a refusal once %s is changed", async id => {
      await mountSection();
      const refuse = await slowCreate("name");
      await refuse();
      expect(live()).toBe(TAKEN);
      await wrapper.get(`#share-link-${id}`).setValue("Else");
      expect(live()).toBe("");
    });

    it("stops saying a refusal when the form is closed", async () => {
      await mountSection();
      const refuse = await slowCreate("name");
      await refuse();
      await get("share-link-cancel").trigger("click");
      await get("share-links-create").trigger("click");
      expect(live()).toBe("");
    });

    it.each([
      ["no name", { name: " " }, "name", "Give the link a name."],
      ["no folder", { folder: " " }, "folder", "Choose a folder."],
      [
        "a name in use",
        { reject: { status: 409 } },
        "name",
        "You already have a link called Later.",
      ],
      [
        "a name too long",
        { reject: { status: 422, data: { detail: [{ loc: ["body", "name"] }] } } },
        "name",
        "Use a shorter name.",
      ],
      [
        "a folder the server won't take",
        { reject: { status: 422, data: { detail: { code: "invalid_folder" } } } },
        "folder",
        "Use letters, numbers, spaces, - or _.",
      ],
    ])("goes to the field at fault: %s", async (_, options, id, message) => {
      await mountSection();
      await openAndSubmit(options);
      atField(id, message);
    });

    it("says it again when the same refusal repeats", async () => {
      await mountSection();
      await openAndSubmit({ name: " " });
      // Focus is on Name by now, so from here the region is what says it.
      await get("share-link-form").trigger("submit");
      await flushPromises();
      expect(live()).toBe("Give the link a name.");
      const seen = [];
      const observer = new MutationObserver(() => seen.push(live()));
      observer.observe(get("share-link-announce").element, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      await get("share-link-form").trigger("submit");
      await flushPromises();
      observer.disconnect();
      expect(seen).toContain("");
      expect(live()).toBe("Give the link a name.");
    });

    it.each([
      ["the server fails", { status: 500 }],
      [
        "a 422 names no field on this form",
        { status: 422, data: { detail: [{ loc: ["body", "max_mb"] }] } },
      ],
    ])("shows a failure of no field beside Create, focus on Create: %s", async (_, reject) => {
      await mountSection();
      await openAndSubmit({ reject });
      const button = get("share-link-submit").element;
      expect(document.activeElement).toBe(button);
      const alert = get("share-link-form").get("[role='alert']");
      expect(alert.text()).toBe("Couldn't create the link. Try again.");
      expect(button.getAttribute("aria-describedby")).toBe(alert.attributes("id"));
      expect(scrolled).toContain(alert.element);
    });

    // calvin-m9vu m2
    it.each([
      ["a field", { status: 409 }],
      ["the whole create", { status: 500 }],
    ])("does not take focus from another field: refusing %s", async (_, response) => {
      await mountSection([link()]);
      await get("share-link-rename").trigger("click");
      const rename = wrapper.get("#share-link-rename-l1").element;
      await get("share-links-create").trigger("click");
      await wrapper.get("#share-link-name").setValue("Later");
      let refuse;
      api.post.mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)));
      await get("share-link-form").trigger("submit");
      rename.focus();
      refuse({ response });
      await flushPromises();
      expect(document.activeElement).toBe(rename);
      expect(scrolled).toHaveLength(0);
    });
  });

  it("words the photo limit as what the link holds at once", async () => {
    await mountSection();
    await get("share-links-create").trigger("click");
    expect(get("share-link-form").text()).toContain("How many photos the link can hold at once.");
  });
});
