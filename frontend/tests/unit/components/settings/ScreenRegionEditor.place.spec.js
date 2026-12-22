import { describe, it, expect, vi, beforeEach } from "vitest";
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
import { useWebServicesStore } from "@/stores/webServices";
import { createDashboardScreenFromPreset, normalizeDashboardScreens } from "@/utils/layout";

const nodeStub = {
  name: "RegionNode",
  props: ["region", "path", "selectedId", "layoutDir", "parentDirection"],
  emits: ["select", "resize"],
  template: '<div class="node-stub" />',
};

const region = (over = {}) => ({ size: 50, instanceIds: [], ...over });

const config = {
  dashboardScreens: {
    version: 2,
    activeScreenId: "home",
    screens: [
      {
        id: "home",
        name: "Home",
        activeRegionId: "r1",
        layout: {
          regions: [
            region({ id: "r1", kind: "calendar" }),
            region({
              id: "r2",
              kind: "service",
              serviceId: "mealie-1",
              instanceIds: ["mealie-1"],
            }),
          ],
        },
      },
    ],
  },
};

const mountEditor = async (props = {}) => {
  const w = mount(ScreenRegionEditor, {
    props: { config, open: true, placeSource: { id: "mealie-2", name: "Recipes" }, ...props },
    global: { stubs: { teleport: true, RegionNode: nodeStub, ScreenInspector: true } },
  });
  await flushPromises();
  return w;
};

const node = (w, id) =>
  w.findAllComponents({ name: "RegionNode" }).find(n => n.props("region").id === id);

describe("Pages & regions place mode", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("shows a Choose a region banner and Cancel leaves it unplaced", async () => {
    const w = await mountEditor();

    expect(w.find('[data-test="place-banner"]').text()).toContain("Choose a region for");
    expect(w.find('[data-test="place-banner"]').text()).toContain("Recipes");

    await w.find('[data-test="place-cancel"]').trigger("click");
    expect(w.emitted("place-cancel")?.length).toBe(1);
    expect(w.emitted("update:config")).toBeUndefined();
  });

  it("fills an empty region with the source and reports it placed", async () => {
    const w = await mountEditor();

    node(w, "r1").vm.$emit("select", "r1");
    await flushPromises();

    const patch = w.emitted("update:config")?.[0][0];
    const placed = patch.dashboardScreens.screens
      .find(s => s.id === "home")
      .layout.regions.find(r => r.id === "r1");
    expect(placed.kind).toBe("service");
    expect(placed.serviceId).toBe("mealie-2");
    expect(w.emitted("placed")?.[0]).toEqual(["mealie-2"]);
  });

  it("asks before replacing a filled region, and Cancel changes nothing", async () => {
    const w = await mountEditor();

    node(w, "r2").vm.$emit("select", "r2");
    await flushPromises();

    const confirm = w.findComponent({ name: "ConfirmModal" });
    expect(confirm.props("show")).toBe(true);
    expect(confirm.props("message")).toBe("Replace another app with Recipes?");
    expect(w.emitted("update:config")).toBeUndefined();

    confirm.vm.$emit("cancel");
    await flushPromises();
    expect(w.emitted("update:config")).toBeUndefined();
  });

  it("replaces a filled region after confirming", async () => {
    const w = await mountEditor();

    node(w, "r2").vm.$emit("select", "r2");
    await flushPromises();
    w.findComponent({ name: "ConfirmModal" }).vm.$emit("confirm");
    await flushPromises();

    const patch = w.emitted("update:config")?.[0][0];
    const replaced = patch.dashboardScreens.screens
      .find(s => s.id === "home")
      .layout.regions.find(r => r.id === "r2");
    expect(replaced.serviceId).toBe("mealie-2");
    expect(replaced.instanceIds).toEqual(["mealie-2"]);
    expect(w.emitted("placed")?.length).toBe(1);
  });

  it("fills a region with a calendar when placing a kind", async () => {
    const w = await mountEditor({
      placeSource: { id: "calendar", name: "calendars", kind: "calendar" },
    });

    node(w, "r1").vm.$emit("select", "r1");
    await flushPromises();

    const patch = w.emitted("update:config")?.[0][0];
    const placed = patch.dashboardScreens.screens
      .find(s => s.id === "home")
      .layout.regions.find(r => r.id === "r1");
    expect(placed.kind).toBe("calendar");
    expect(placed.instanceIds).toEqual([]);
  });
});

// calvin-twpa: every page made from a preset has a region-1 and a region-2.
describe("Pages & regions place mode with two pages from one preset", () => {
  const service = id => ({ kind: "service", serviceId: id, instanceIds: [id] });
  const twoPages = activeScreenId => {
    const page = (id, name, serviceId) => {
      const screen = { ...createDashboardScreenFromPreset("split_two"), id, name };
      Object.assign(screen.layout.regions[0], service(serviceId));
      return screen;
    };
    return {
      dashboardScreens: normalizeDashboardScreens({
        version: 2,
        activeScreenId,
        screens: [page("home", "Home", "recipes"), page("kitchen", "Kitchen", "shopping")],
      }),
    };
  };
  const pageOf = (screens, id) => screens.screens.find(s => s.id === id);

  beforeEach(() => {
    setActivePinia(createPinia());
    useWebServicesStore().services = [
      { id: "recipes", name: "Recipes" },
      { id: "shopping", name: "Shopping list" },
    ];
  });

  it.each([
    ["home", "kitchen", "Replace Recipes with Bus times?"],
    ["kitchen", "home", "Replace Shopping list with Bus times?"],
  ])("on %s, asks about its own region and leaves %s alone", async (inView, other, message) => {
    const two = twoPages(inView);
    const w = await mountEditor({ config: two, placeSource: { id: "buses", name: "Bus times" } });

    node(w, "region-1").vm.$emit("select", "region-1");
    await flushPromises();
    const confirm = w.findComponent({ name: "ConfirmModal" });
    expect(confirm.props("message")).toBe(message);

    confirm.vm.$emit("confirm");
    await flushPromises();
    const next = w.emitted("update:config")[0][0].dashboardScreens;
    expect(pageOf(next, inView).layout.regions[0].serviceId).toBe("buses");
    expect(pageOf(next, other)).toEqual(pageOf(two.dashboardScreens, other));
  });

  it("places a kind on the page in view only", async () => {
    const two = twoPages("kitchen");
    const w = await mountEditor({
      config: two,
      placeSource: { id: "calendar", name: "calendars", kind: "calendar" },
    });

    node(w, "region-2").vm.$emit("select", "region-2");
    await flushPromises();
    const next = w.emitted("update:config")[0][0].dashboardScreens;
    expect(pageOf(next, "kitchen").layout.regions[1].kind).toBe("calendar");
    expect(pageOf(next, "home")).toEqual(pageOf(two.dashboardScreens, "home"));
  });

  // The page in view can change under the open confirm: another device saves.
  it("fills the page the confirm asked about", async () => {
    const w = await mountEditor({
      config: twoPages("kitchen"),
      placeSource: { id: "buses", name: "Bus times" },
    });
    node(w, "region-1").vm.$emit("select", "region-1");
    await flushPromises();
    await w.setProps({ config: twoPages("home") });
    w.findComponent({ name: "ConfirmModal" }).vm.$emit("confirm");
    await flushPromises();

    const next = w.emitted("update:config")[0][0].dashboardScreens;
    expect(pageOf(next, "kitchen").layout.regions[0].serviceId).toBe("buses");
    expect(pageOf(next, "home").layout.regions[0].serviceId).toBe("recipes");
  });
});

describe("Pages & regions editor deep link", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("opens with the requested region selected", async () => {
    const w = await mountEditor({
      placeSource: null,
      initialPageId: "home",
      initialRegionId: "r2",
    });
    await flushPromises();
    expect(node(w, "r2").props("selectedId")).toBe("r2");
  });
});
