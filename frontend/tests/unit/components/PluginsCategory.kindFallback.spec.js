import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import * as pluginsApi from "@/services/pluginsApi";
import PluginsCategory from "@/components/settings/categories/PluginsCategory.vue";
import { usePlugins } from "@/composables";

// The real usePlugins and PluginManager run here: the kind filter depends on
// when the add-on list lands, so only the network is faked.
vi.mock("@/services/pluginsApi");
vi.mock("vue-router", () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
const fetchImages = vi.hoisted(() => vi.fn());
vi.mock("@/stores/images", () => ({ useImagesStore: () => ({ fetchImages }) }));

const ical = { id: "ical", type: "calendar", name: "iCal", enabled: true };
const mealie = { id: "mealie", type: "service", name: "Mealie", enabled: true, display_schema: {} };
const watcher = { id: "imap-background", type: "backend", name: "Mail watcher", enabled: true };

const stubs = {
  SettingsSection: { template: "<div><slot /></div>" },
  PluginInstaller: { name: "PluginInstaller", template: "<div />" },
  PluginCard: { name: "PluginCard", template: "<article />" },
  ConfirmModal: { name: "ConfirmModal", template: "<div />", props: ["confirmText"] },
};

const deferred = () => {
  let resolve;
  const promise = new Promise(r => (resolve = r));
  return { promise, resolve };
};

describe("PluginsCategory kind filter when a kind disappears", () => {
  let serverPlugins;
  let wrapper;

  beforeEach(async () => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    serverPlugins = [ical, mealie, watcher];
    fetchImages.mockResolvedValue();
    pluginsApi.getPlugins.mockImplementation(async () => ({ plugins: serverPlugins }));
    pluginsApi.getInstalledPlugins.mockImplementation(async () => ({ plugins: serverPlugins }));
    pluginsApi.getPluginInstances.mockResolvedValue({ instances: [] });
    pluginsApi.getPluginConfig.mockResolvedValue({});
    pluginsApi.enumeratePluginsFromGitHub.mockResolvedValue({ plugins: [] });
    pluginsApi.uninstallPlugin.mockImplementation(async id => {
      serverPlugins = serverPlugins.filter(plugin => plugin.id !== id);
    });
    // The list is remembered between visits to Plugins.
    await usePlugins().loadPlugins();
  });

  afterEach(() => wrapper?.unmount());

  const open = async () => {
    wrapper = mount(PluginsCategory, { global: { stubs } });
    await flushPromises();
  };
  const choose = async label => {
    await wrapper
      .findAll('[role="tab"]')
      .find(tab => tab.text() === label)
      .trigger("click");
  };
  const uninstall = async plugin => {
    wrapper.findComponent({ name: "PluginManager" }).vm.$emit("uninstall", plugin.id, plugin.type);
    wrapper
      .findAllComponents({ name: "ConfirmModal" })
      .find(modal => modal.props("confirmText") === "Uninstall")
      .vm.$emit("confirm");
    await flushPromises();
  };
  const selected = () => wrapper.get('[role="tab"][aria-selected="true"]').text();
  const cards = () =>
    wrapper.findAll("[data-plugin-id]").map(card => card.attributes("data-plugin-id"));

  it("shows All after the last add-on of the kind is uninstalled while the page loads", async () => {
    const photos = deferred();
    fetchImages.mockReturnValue(photos.promise);
    await open();
    await choose("Background");
    await uninstall(watcher);
    photos.resolve();
    await flushPromises();

    expect(selected()).toBe("All");
    expect(cards()).toEqual(["ical", "mealie"]);
  });

  it("shows All when the loaded list no longer has the kind chosen from the remembered tabs", async () => {
    const list = deferred();
    pluginsApi.getPlugins.mockReturnValueOnce(list.promise);
    serverPlugins = [ical, mealie];
    await open();
    await choose("Background");
    expect(selected()).toBe("Background");
    list.resolve({ plugins: serverPlugins });
    await flushPromises();

    expect(selected()).toBe("All");
    expect(cards()).toEqual(["ical", "mealie"]);
  });

  it("shows All after the last add-on of the kind is uninstalled once loaded", async () => {
    await open();
    await choose("Background");
    await uninstall(watcher);

    expect(selected()).toBe("All");
    expect(cards()).toEqual(["ical", "mealie"]);
  });

  it("stays on the kind while another add-on of it is left", async () => {
    serverPlugins = [...serverPlugins, { ...watcher, id: "other-background" }];
    await open();
    await choose("Background");
    await uninstall(watcher);

    expect(selected()).toBe("Background");
    expect(cards()).toEqual(["other-background"]);
  });

  it("keeps the list and the chosen kind through a failed load", async () => {
    await open();
    await choose("Background");
    pluginsApi.getPlugins.mockRejectedValueOnce(new Error("down"));
    await usePlugins().loadPlugins();
    await flushPromises();

    expect(selected()).toBe("Background");
    expect(cards()).toEqual(["imap-background"]);
  });

  it("does not leave the chosen kind while the list is still loading", async () => {
    await open();
    await choose("Background");
    // A list without the kind lands, and its load is not over...
    const instances = deferred();
    pluginsApi.getPlugins.mockResolvedValueOnce({ plugins: [ical, mealie] });
    pluginsApi.getPluginInstances.mockReturnValueOnce(instances.promise);
    const older = usePlugins().loadPlugins();
    await flushPromises();
    // ...before a newer one brings the kind back.
    await usePlugins().loadPlugins();
    instances.resolve({ instances: [] });
    await older;
    await flushPromises();

    expect(selected()).toBe("Background");
    expect(cards()).toEqual(["imap-background"]);
  });

  it("keeps the installed add-on's kind when the page's older list arrives after it", async () => {
    serverPlugins = [ical, mealie];
    await usePlugins().loadPlugins();
    const olderList = deferred();
    pluginsApi.getPlugins.mockReturnValueOnce(olderList.promise);
    await open();

    pluginsApi.installPluginFromGitHub.mockImplementation(async () => {
      serverPlugins = [ical, mealie, watcher];
      return { manifest: { id: watcher.id } };
    });
    wrapper.findComponent({ name: "PluginInstaller" }).vm.$emit("install", { path: watcher.id });
    await flushPromises();
    expect(selected()).toBe("Background");

    olderList.resolve({ plugins: [ical, mealie] });
    await flushPromises();
    expect(selected()).toBe("Background");
    expect(cards()).toEqual(["imap-background"]);
  });
});
