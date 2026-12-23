/** Swap with… in the pages editor (calvin-7at6.1). */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";

vi.mock("@/composables", async () => {
  const { ref } = await import("vue");
  return {
    usePlugins: () => ({
      plugins: ref([]),
      pluginInstances: ref({}),
      loadingPlugins: ref(false),
      loadPlugins: vi.fn(),
    }),
  };
});

import ScreenRegionEditor from "@/components/settings/shared/ScreenRegionEditor.vue";
import RegionInspector from "@/components/settings/shared/regions/RegionInspector.vue";
import { useCalendarStore } from "@/stores/calendar";
import { useWebServicesStore } from "@/stores/webServices";

const region = (id, kind, size, over = {}) => ({
  id,
  kind,
  size,
  instanceIds: [],
  split: null,
  ...over,
});
const service = (id, size, serviceId) =>
  region(id, "service", size, { serviceId, instanceIds: serviceId ? [serviceId] : [] });

const configWith = regions => ({
  dashboardScreens: {
    version: 2,
    activeScreenId: "home",
    screens: [
      {
        id: "home",
        name: "Home",
        activeRegionId: "region-1",
        layout: { version: 1, preset: "split_two", direction: "row", regions },
      },
    ],
  },
});

const calendarAndPhotos = () =>
  configWith([
    region("region-1", "calendar", 70, { instanceIds: ["family"] }),
    region("region-2", "photos", 30),
  ]);

let wrapper;
const mountEditor = async config => {
  wrapper = mount(ScreenRegionEditor, {
    attachTo: document.body,
    props: { config, open: true },
    global: { stubs: { teleport: true, ScreenInspector: true } },
  });
  await flushPromises();
  return wrapper;
};

const select = async id => {
  await wrapper.find(`[data-region-id="${id}"]`).trigger("click");
  await flushPromises();
};
const swapButton = () => wrapper.findAll("button").find(b => b.text() === "Swap with…");
const openSwap = async id => {
  await select(id);
  swapButton().element.focus();
  await swapButton().trigger("click");
  await flushPromises();
};
const menuItems = () => wrapper.findAll('[role="menu"] [role="menuitem"]');
// Place words are held together with no-break spaces.
const plain = text => text.replace(/\u00a0/g, " ");
const labels = () => menuItems().map(item => plain(item.text()));
const choose = async label => {
  await menuItems()
    .find(item => plain(item.text()) === label)
    .trigger("click");
  await flushPromises();
};
const updates = () => wrapper.emitted("update:config") || [];
const savedRegions = () => updates().at(-1)[0].dashboardScreens.screens[0].layout.regions;
const previewOrder = () =>
  wrapper.findAll(".sre-regions > .sre-region").map(n => n.attributes("data-region-id"));
// The parent saves a change and hands the new config back.
const applyUpdate = async () => {
  await wrapper.setProps({ config: { ...wrapper.props("config"), ...updates().at(-1)[0] } });
  await flushPromises();
};

describe("Pages & regions: Swap with…", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useCalendarStore().sources = [{ id: "family", name: "Family" }];
    useWebServicesStore().services = [
      { id: "recipes", name: "Recipes" },
      { id: "buses", name: "Bus times" },
    ];
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = "";
  });

  it("names each other region by content, filtered source and place", async () => {
    await mountEditor(calendarAndPhotos());
    await openSwap("region-2");
    expect(labels()).toEqual(["Calendar · Family · left"]);
  });

  it("uses a service's own name, and Service without one", async () => {
    await mountEditor(
      configWith([
        service("region-1", 34, "recipes"),
        service("region-2", 33, null),
        region("region-3", "photos", 33),
      ])
    );
    await openSwap("region-3");
    expect(labels()).toEqual(["Recipes · left", "Service · centre"]);
  });

  it("gives four equal service columns four different labels", async () => {
    await mountEditor(configWith([1, 2, 3, 4].map(n => service(`region-${n}`, 25, null))));
    await openSwap("region-1");
    const fromFirst = labels();
    expect(fromFirst).toEqual([
      "Service · centre (1 of 2)",
      "Service · centre (2 of 2)",
      "Service · right",
    ]);
    await select("region-1");
    await openSwap("region-4");
    expect(new Set([...fromFirst, ...labels()]).size).toBe(4);
  });

  it("swaps in one save, keeps the moved content selected and says so", async () => {
    await mountEditor(calendarAndPhotos());
    await openSwap("region-1");
    await choose("Photos · right");

    expect(updates()).toHaveLength(1);
    expect(savedRegions().map(r => [r.id, r.kind, r.size])).toEqual([
      ["region-2", "photos", 70],
      ["region-1", "calendar", 30],
    ]);
    expect(savedRegions()[1].instanceIds).toEqual(["family"]);

    await applyUpdate();
    expect(previewOrder()).toEqual(["region-2", "region-1"]);
    expect(wrapper.find('[data-region-id="region-1"]').classes()).toContain("is-active");
    expect(wrapper.find('[data-test="swap-status"]').text()).toBe("Swapped Calendar and Photos.");
    expect(wrapper.find('[data-test="swap-status"]').attributes("role")).toBe("status");
    expect(document.activeElement).toBe(swapButton().element);
  });

  it("empties the status before writing it, so the same swap is read again", async () => {
    await mountEditor(calendarAndPhotos());
    await openSwap("region-1");
    await choose("Photos · right");
    await applyUpdate();
    const status = () => wrapper.find('[data-test="swap-status"]').element;
    const seen = [];
    const watcher = new MutationObserver(() => seen.push(status().textContent.trim()));
    watcher.observe(status(), { childList: true, characterData: true, subtree: true });
    await swapButton().trigger("click");
    await flushPromises();
    await choose("Photos · left");
    watcher.disconnect();
    expect(seen).toContain("");
    expect(seen.at(-1)).toBe("Swapped Calendar and Photos.");
  });

  it("does not repeat a name when both regions have the same one", async () => {
    await mountEditor(
      configWith([region("region-1", "photos", 70), region("region-2", "photos", 30)])
    );
    await openSwap("region-1");
    await choose("Photos · right");
    expect(wrapper.find('[data-test="swap-status"]').text()).toBe(
      "Swapped the two Photos regions."
    );
  });

  it("does nothing when the chosen region has gone meanwhile", async () => {
    await mountEditor(
      configWith([
        region("region-1", "calendar", 50),
        region("region-2", "photos", 25),
        service("region-3", 25, "buses"),
      ])
    );
    await openSwap("region-1");
    const inspector = wrapper.findComponent(RegionInspector);
    await wrapper.setProps({
      config: configWith([region("region-1", "calendar", 70), service("region-3", 30, "buses")]),
    });
    inspector.vm.$emit("swap-with", "region-2");
    await flushPromises();
    expect(updates()).toHaveLength(0);
    expect(wrapper.find('[data-test="swap-status"]').text()).toBe("");
  });

  it("marks the region in hand in the preview until the menu closes", async () => {
    await mountEditor(calendarAndPhotos());
    await openSwap("region-1");
    const target = () => wrapper.find('[data-region-id="region-2"]').classes();
    expect(target()).toContain("is-swap-target");
    await wrapper.find('[role="menu"]').trigger("keydown", { key: "Escape" });
    await flushPromises();
    expect(target()).not.toContain("is-swap-target");
    expect(updates()).toHaveLength(0);
  });

  it("keeps the words of a place together", async () => {
    await mountEditor(configWith([service("region-1", 34, null), service("region-2", 33, null)]));
    await openSwap("region-1");
    expect(menuItems()[0].text()).toBe("Service · right");
    await wrapper.find('[role="menu"]').trigger("keydown", { key: "Escape" });
    await wrapper.setProps({
      config: configWith([
        region("region-1", "calendar", 50),
        region("region-2", "photos", 50, {
          split: {
            direction: "column",
            regions: [region("a", "photos", 50), region("b", "photos", 50)],
          },
        }),
      ]),
    });
    await swapButton().trigger("click"); // region-1 is still selected
    await flushPromises();
    expect(menuItems()[0].text()).toBe("Photos · top\u00a0right");
  });

  it.each([
    [
      "the selected region is split",
      configWith([
        region("region-1", "calendar", 70, {
          split: {
            direction: "column",
            regions: [region("a", "calendar", 50), region("b", "calendar", 50)],
          },
        }),
        region("region-2", "photos", 30),
      ]),
    ],
    ["the last other region goes", configWith([region("region-1", "calendar", 100)])],
  ])("closes the menu for good when %s under it", async (_, changed) => {
    await mountEditor(calendarAndPhotos());
    await openSwap("region-1");
    await wrapper.setProps({ config: changed });
    await flushPromises();
    expect(wrapper.findAll(".is-swap-target")).toHaveLength(0);
    await wrapper.setProps({ config: calendarAndPhotos() });
    await flushPromises();
    expect(menuItems()).toHaveLength(0);
    expect(wrapper.findAll(".is-swap-target")).toHaveLength(0);
  });

  it("forgets what it said once the editor is closed", async () => {
    await mountEditor(calendarAndPhotos());
    await openSwap("region-1");
    await choose("Photos · right");
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    await flushPromises();
    expect(wrapper.find('[data-test="swap-status"]').text()).toBe("");
  });

  it("forgets what it said once another page is shown", async () => {
    const config = calendarAndPhotos();
    const { screens } = config.dashboardScreens;
    screens.push({ ...screens[0], id: "kitchen", name: "Kitchen" });
    await mountEditor(config);
    await openSwap("region-1");
    await choose("Photos · right");
    await wrapper.setProps({
      config: { dashboardScreens: { ...config.dashboardScreens, activeScreenId: "kitchen" } },
    });
    await flushPromises();
    expect(wrapper.find('[data-test="swap-status"]').text()).toBe("");
  });
});
