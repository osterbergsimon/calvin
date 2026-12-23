/** Shows keeps a region's settings, with Undo (calvin-7at6.2). */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
import ScreenInspector from "@/components/settings/shared/regions/ScreenInspector.vue";
import { useCalendarStore } from "@/stores/calendar";
import { useWebServicesStore } from "@/stores/webServices";
import { normalizeDashboardScreens } from "@/utils/layout";

const WEEK = { mode: "week", weekNumbers: true, maxVisibleEvents: 4 };
const calendar = (id = "region-1", size = 70) => ({
  id,
  kind: "calendar",
  size,
  instanceIds: ["family"],
  view: { ...WEEK },
});
const photos = (id = "region-2", size = 30) => ({ id, kind: "photos", size, instanceIds: [] });
const app = (id, size, serviceId, view = {}) => ({
  id,
  kind: "service",
  size,
  serviceId,
  instanceIds: [serviceId],
  view,
});

const page = (id, regions) => ({
  id,
  name: id,
  activeRegionId: regions[0].id,
  layout: { version: 1, preset: "split_two", direction: "row", regions },
});
const configWith = (...pages) => ({
  dashboardScreens: normalizeDashboardScreens({
    version: 2,
    activeScreenId: pages[0].id,
    screens: pages,
  }),
});
const oneCalendar = () => configWith(page("home", [calendar(), photos()]));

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

const inspector = () => wrapper.findComponent(RegionInspector);
const updates = () => wrapper.emitted("update:config") || [];
// The parent saves a change and hands the new config back.
const apply = async () => {
  await wrapper.setProps({ config: { ...wrapper.props("config"), ...updates().at(-1)[0] } });
  await flushPromises();
};
const select = async id => {
  await wrapper.find(`[data-region-id="${id}"]`).trigger("click");
  await flushPromises();
};
const OPTIONS = {
  calendar: { kind: "calendar", instanceIds: [] },
  photos: { kind: "photos", instanceIds: [] },
  recipes: { kind: "service", instanceIds: ["recipes"] },
  buses: { kind: "service", instanceIds: ["buses"] },
};
const pick = async name => {
  const before = updates().length;
  inspector().vm.$emit("set-component", OPTIONS[name]);
  await flushPromises();
  if (updates().length > before) await apply();
};
const emitFromInspector = async (event, ...args) => {
  inspector().vm.$emit(event, ...args);
  await flushPromises();
  await apply();
};
// The parent hands over a config the editor did not write.
const fromElsewhere = async mutate => {
  const config = JSON.parse(JSON.stringify(wrapper.props("config")));
  mutate(config.dashboardScreens.screens);
  await wrapper.setProps({ config });
  await flushPromises();
};

const regionNow = (id = "region-1", pageId = "home") => {
  const walk = regions =>
    regions.flatMap(r => [r, ...(r.split ? walk(r.split.regions) : [])]).filter(Boolean);
  const screen = wrapper.props("config").dashboardScreens.screens.find(s => s.id === pageId);
  return walk(screen.layout.regions).find(r => r.id === id);
};
const note = () => wrapper.find('[data-test="shows-undo"]');
const space = () => wrapper.find('[data-test="shows-undo-space"]');
const noteText = () => note().find(".inline-note__text").text();
const undo = async () => {
  await note().find("button").trigger("click");
  await flushPromises();
  await apply();
};

describe("Pages & regions: Shows keeps settings", () => {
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

  it("gives the calendar back exactly after photos and an app", async () => {
    await mountEditor(oneCalendar());
    const original = regionNow();
    await select("region-1");
    await pick("photos");
    await pick("recipes");
    await pick("calendar");
    expect(regionNow()).toEqual(original);
  });

  it("starts a kind not shown here before with its defaults and all sources", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    await pick("recipes");
    expect(regionNow()).toMatchObject({ kind: "service", instanceIds: ["recipes"], view: {} });
    await pick("photos");
    expect(regionNow()).toMatchObject({ kind: "photos", instanceIds: [] });
    expect(regionNow()).not.toHaveProperty("view");
  });

  it("never saves another kind's keys", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    for (const name of ["photos", "recipes", "calendar", "buses"]) await pick(name);
    for (const [payload] of updates()) {
      const [region] = payload.dashboardScreens.screens[0].layout.regions;
      const keys = Object.keys(region.view || {});
      if (region.kind !== "calendar") expect(keys).not.toContain("mode");
      if (region.kind !== "service") expect(keys).not.toContain("linkAction");
    }
  });

  it("restores the settings of an app region but takes the app picked", async () => {
    await mountEditor(
      configWith(page("home", [app("region-1", 70, "recipes", { linkAction: "off" }), photos()]))
    );
    await select("region-1");
    await pick("photos");
    await pick("buses");
    expect(regionNow()).toMatchObject({
      instanceIds: ["buses"],
      serviceId: "buses",
      view: { linkAction: "off" },
    });
  });

  it("keeps the settings when one app replaces another", async () => {
    await mountEditor(
      configWith(page("home", [app("region-1", 70, "recipes", { linkAction: "off" }), photos()]))
    );
    await select("region-1");
    await pick("buses");
    expect(regionNow().view).toEqual({ linkAction: "off" });
    expect(note().exists()).toBe(false);
  });

  it("does nothing for what the region already shows", async () => {
    await mountEditor(
      configWith(page("home", [calendar(), app("region-2", 30, "recipes", { linkAction: "off" })]))
    );
    await select("region-1");
    await pick("calendar");
    await select("region-2");
    await pick("recipes");
    expect(updates()).toHaveLength(0);
    expect(regionNow().instanceIds).toEqual(["family"]);
  });

  it("says the settings were reset, and Undo puts the region back exactly", async () => {
    await mountEditor(oneCalendar());
    const original = regionNow();
    await select("region-1");
    await pick("photos");
    expect(noteText()).toBe("Calendar settings were reset.");
    expect(note().find("button").text()).toBe("Undo");
    await undo();
    expect(regionNow()).toEqual(original);
    expect(note().exists()).toBe(false);
  });

  it("announces the note from a region that was there before it", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    const live = wrapper.find('[data-test="shows-status"]');
    expect(live.attributes("role")).toBe("status");
    expect(live.text()).toBe("");
    await pick("photos");
    expect(live.text()).toContain("Calendar settings were reset.");
  });

  it("moves focus to the Shows button when Undo goes", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    await pick("photos");
    note().find("button").element.focus();
    await undo();
    expect(document.activeElement).toBe(wrapper.find(".picker-trigger").element);
  });

  it("says the settings are back when they were remembered, with the same Undo", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    await pick("photos");
    await pick("calendar");
    expect(noteText()).toBe("Calendar settings are back.");
    await undo();
    expect(regionNow().kind).toBe("photos");
  });

  it("drops the note for another selection, a page change and any other edit", async () => {
    await mountEditor(
      configWith(page("home", [calendar(), photos()]), page("kitchen", [photos("region-1", 100)]))
    );
    await select("region-1");

    await pick("photos");
    await select("region-2");
    await select("region-1");
    expect(note().exists()).toBe(false);

    await pick("calendar");
    expect(note().exists()).toBe(true);
    await emitFromInspector("patch-view", { weekNumbers: false });
    expect(note().exists()).toBe(false);

    await pick("photos");
    await emitFromInspector("swap-with", "region-2");
    expect(note().exists()).toBe(false);

    await pick("calendar");
    await wrapper.findAll('[role="tab"]')[1].trigger("click");
    await apply();
    await wrapper.findAll('[role="tab"]')[0].trigger("click");
    await apply();
    await select("region-1");
    expect(note().exists()).toBe(false);
  });

  it("drops the note for a source filter and for another app", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");

    await pick("photos");
    await emitFromInspector("toggle-source", "family", true);
    expect(note().exists()).toBe(false);

    await pick("calendar");
    await emitFromInspector("clear-sources");
    expect(note().exists()).toBe(false);

    await pick("recipes");
    await pick("buses");
    expect(note().exists()).toBe(false);
  });

  it("remembers the kind that was undone", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    await pick("photos");
    await undo();
    await pick("photos");
    expect(noteText()).toBe("Photos settings are back.");
  });

  it("names the app, as the button and the face do", async () => {
    await mountEditor(
      configWith(page("home", [app("region-1", 70, "recipes", { linkAction: "off" }), photos()]))
    );
    await select("region-1");
    await pick("photos");
    expect(noteText()).toBe("Recipes settings were reset.");
    await pick("buses");
    expect(noteText()).toBe("Bus times settings are back.");
  });

  it("keeps the note's space, empty and unannounced, after the note goes", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    expect(space().exists()).toBe(false);

    await pick("photos");
    await emitFromInspector("patch-view", { fit: "fill" });
    expect(note().exists()).toBe(false);
    expect(space().classes()).toContain("ins-undo--gone");
    expect(space().attributes("aria-hidden")).toBe("true");

    await pick("calendar");
    expect(space().exists()).toBe(false);
    await undo();
    expect(space().exists()).toBe(true);
  });

  it("ends the kept space with the selection, the page and a split", async () => {
    await mountEditor(
      configWith(page("home", [calendar(), photos()]), page("kitchen", [photos("region-1", 100)]))
    );
    await select("region-1");

    const leaveSpace = async () => {
      await pick("photos");
      await undo();
      expect(space().exists()).toBe(true);
    };

    await leaveSpace();
    await select("region-2");
    expect(space().exists()).toBe(false);
    await select("region-1");
    expect(space().exists()).toBe(false);

    await leaveSpace();
    await wrapper.findAll('[role="tab"]')[1].trigger("click");
    await apply();
    await select("region-1");
    expect(space().exists()).toBe(false);
    await wrapper.findAll('[role="tab"]')[0].trigger("click");
    await apply();
    await select("region-1");

    await leaveSpace();
    await emitFromInspector("toggle-split");
    await emitFromInspector("toggle-split");
    expect(space().exists()).toBe(false);
  });

  it("keeps the note through a resize", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    await pick("photos");
    await fromElsewhere(([home]) => {
      home.layout.regions[0].size = 60;
      home.layout.regions[1].size = 40;
    });
    expect(note().exists()).toBe(true);
  });

  it("does not share what it remembers between two pages' region-1", async () => {
    await mountEditor(
      configWith(page("home", [calendar(), photos()]), page("kitchen", [photos("region-1", 100)]))
    );
    await select("region-1");
    await pick("photos");
    await wrapper.findAll('[role="tab"]')[1].trigger("click");
    await apply();
    await select("region-1");
    await pick("calendar");
    expect(regionNow("region-1", "kitchen").view.mode).toBe("month");
    expect(regionNow("region-1", "kitchen").instanceIds).toEqual([]);
  });

  it("follows the moved region after a swap, and leaves the other one alone", async () => {
    await mountEditor(configWith(page("home", [calendar(), photos()])));
    await select("region-1");
    await pick("photos");
    await emitFromInspector("swap-with", "region-2");
    await select("region-1");
    await select("region-2");
    await pick("calendar");
    expect(regionNow("region-2").view.mode).toBe("month");
    await select("region-1");
    await pick("calendar");
    expect(regionNow("region-1")).toMatchObject({ view: WEEK, instanceIds: ["family"] });
  });

  it("gives the halves of a split, and the region left after it, defaults", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    await pick("photos");
    await emitFromInspector("toggle-split");
    await select("region-1-a");
    await pick("calendar");
    expect(regionNow("region-1-a").view.mode).toBe("month");

    await select("region-1");
    await emitFromInspector("toggle-split");
    await select("region-1");
    await select("region-1");
    await pick("photos");
    await pick("calendar");
    // region-1 now holds what the first half showed, not what region-1 once did.
    expect(regionNow("region-1").view.mode).toBe("month");
  });

  it("forgets a removed region, whose id can be used again", async () => {
    await mountEditor(oneCalendar());
    await select("region-2");
    await pick("calendar");
    await emitFromInspector("patch-view", { mode: "day" });
    await pick("photos");
    await emitFromInspector("remove");
    await fromElsewhere(([home]) => {
      home.layout.regions.push({ ...photos("region-2", 50), split: null });
    });
    await select("region-2");
    await pick("calendar");
    expect(regionNow("region-2").view.mode).toBe("month");
  });

  it("forgets a region that a change from elsewhere rewrote", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    await pick("photos");
    await fromElsewhere(([home]) => {
      home.layout.regions[0].instanceIds = ["holiday"];
    });
    expect(note().exists()).toBe(false);
    await pick("calendar");
    expect(regionNow().view.mode).toBe("month");
    expect(regionNow().instanceIds).toEqual([]);
  });

  it("forgets the page's regions when a preset rebuilds them", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    await pick("photos");
    await select("region-1");
    wrapper.findComponent(ScreenInspector).vm.$emit("preset", "split_two");
    await flushPromises();
    await apply();
    await select("region-1");
    await pick("calendar");
    expect(regionNow().view.mode).toBe("month");
  });

  it("starts fresh once the editor has been closed", async () => {
    await mountEditor(oneCalendar());
    await select("region-1");
    await pick("photos");
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    await flushPromises();
    await select("region-1");
    if (!inspector().exists()) await select("region-1");
    expect(note().exists()).toBe(false);
    await pick("calendar");
    expect(regionNow().view.mode).toBe("month");
    expect(regionNow().instanceIds).toEqual([]);
  });
});

describe("Pages & regions: an app's name on the preview", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useWebServicesStore().services = [{ id: "recipes", name: "Recipes" }];
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = "";
  });

  it("says the app's name, in a split too, and Service without one", async () => {
    await mountEditor(
      configWith(
        page("home", [
          app("region-1", 40, "recipes"),
          {
            id: "region-2",
            kind: "service",
            size: 40,
            instanceIds: [],
            split: {
              direction: "column",
              regions: [app("region-2-a", 50, "recipes"), app("region-2-b", 50, "gone")],
            },
          },
          photos("region-3", 20),
        ])
      )
    );
    expect(wrapper.findAll(".sre-region-name").map(n => n.text())).toEqual([
      "Recipes",
      "Recipes",
      "Service",
      "Photos",
    ]);
    // Only an app's own name is cut to fit; the kind words are never shortened.
    expect(wrapper.findAll(".is-app-name").map(n => n.text())).toEqual(["Recipes", "Recipes"]);
  });
});

// jsdom lays nothing out, so the two rules that keep a name readable are read from the source.
describe("Pages & regions: a name in a small preview cell", () => {
  const source = readFileSync(
    resolve(__dirname, "../../../../src/components/settings/shared/regions/RegionNode.vue"),
    "utf-8"
  );

  it("keeps the start of a word too wide for its cell", () => {
    expect(source).toMatch(/\.sre-region-face\s*{[^}]*align-items:\s*safe center/);
  });

  it("keeps no room for a size that the phone preview does not draw", () => {
    expect(source).toMatch(/:not\(\.is-narrow\)[^{]*\.is-app-name\s*{[^}]*calc\(100% - 7rem\)/);
  });

  it("keeps an app's name clear of the swap target's dashes", () => {
    expect(source).toMatch(/is-swap-target[^{]*\.is-app-name\s*{[^}]*padding-inline/);
  });
});
