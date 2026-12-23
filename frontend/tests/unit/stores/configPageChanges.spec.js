/** The dashboard sends only what it changed, never its copy of the pages (calvin-nf9f). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

vi.mock("@/services/api", () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

import api from "@/services/api";
import { useConfigStore } from "@/stores/config";

const page = (id, regions) => ({
  id,
  name: id,
  activeRegionId: regions[0].id,
  layout: { regions },
});
const SCREENS = {
  version: 2,
  activeScreenId: "a",
  screens: [
    page("a", [
      { id: "cal", kind: "calendar", size: 50 },
      { id: "meals", kind: "service", size: 50, view: { linkAction: "off", cardSize: "large" } },
    ]),
    page("b", [{ id: "cal", kind: "calendar", size: 100 }]),
  ],
};

describe("config store — page changes", () => {
  let store;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    localStorage.clear();
    api.post.mockResolvedValue({ data: {} });
    store = useConfigStore();
    store.setDashboardScreens(SCREENS);
  });

  const sent = () => api.post.mock.calls.map(([url, body]) => [url, body]);

  it("a page switch sends the page id", async () => {
    await store.activateDashboardScreen("b");
    expect(sent()).toEqual([["/config", { dashboardScreensChange: { activeScreenId: "b" } }]]);
    expect(store.effectiveDashboardScreens.activeScreenId).toBe("b");
  });

  it("a view change sends the page, the region and the changed keys", async () => {
    await store.updateRegionView("cal", { mode: "week" });
    const regionView = { screenId: "a", regionId: "cal", view: { mode: "week" } };
    expect(sent()).toEqual([["/config", { dashboardScreensChange: { regionView } }]]);
    expect(store.dashboardScreens.screens[0].layout.regions[0].view.mode).toBe("week");
  });

  it("a view change back to the default sends null, which JSON keeps", async () => {
    await store.updateRegionView("meals", { linkAction: undefined });
    const [[, body]] = sent();
    expect(JSON.parse(JSON.stringify(body)).dashboardScreensChange.regionView).toEqual({
      screenId: "a",
      regionId: "meals",
      view: { linkAction: null },
    });
    expect(store.dashboardScreens.screens[0].layout.regions[1].view).toEqual({ cardSize: "large" });
  });

  it("the server's pages win over this screen's older copy", async () => {
    const newer = JSON.parse(JSON.stringify(SCREENS));
    newer.activeScreenId = "b";
    newer.screens[1].name = "Renamed";
    api.post.mockResolvedValue({ data: { dashboardScreens: newer } });
    await store.activateDashboardScreen("b");
    expect(store.dashboardScreens.screens[1].name).toBe("Renamed");
  });
});

describe("config store — a failed load never leads to a save", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    api.post.mockResolvedValue({ data: {} });
  });

  const payload = () => ({
    showWeekNumbers: true,
    dashboardScreens: JSON.parse(JSON.stringify(SCREENS)),
  });

  it("the offline copy's one-time migration waits for the server's own answer", async () => {
    // A load whose migration could not be saved leaves an unmigrated offline copy.
    setActivePinia(createPinia());
    api.get.mockResolvedValueOnce({ data: payload() });
    api.post.mockRejectedValueOnce(new Error("Network Error"));
    await useConfigStore().fetchConfig();
    api.post.mockClear();

    setActivePinia(createPinia());
    const store = useConfigStore();
    api.get.mockRejectedValueOnce(new Error("Network Error"));
    await store.fetchConfig();
    expect(store.stale).toBe(true);
    expect(store.dashboardScreens.screens[0].layout.regions[0].view.weekNumbers).toBe(true);
    expect(api.post).not.toHaveBeenCalled();

    api.get.mockResolvedValueOnce({ data: payload() });
    await store.fetchConfig();
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post.mock.calls[0][1].displaySettingsMigrated).toBe(true);
  });

  it("a page switch made while the server is away stays through the next failed polls", async () => {
    setActivePinia(createPinia());
    api.get.mockResolvedValueOnce({ data: payload() });
    await useConfigStore().fetchConfig();

    setActivePinia(createPinia());
    const store = useConfigStore();
    api.get.mockRejectedValue(new Error("Network Error"));
    await store.fetchConfig();
    expect(store.effectiveDashboardScreens.activeScreenId).toBe("a");

    api.post.mockRejectedValueOnce(new Error("Network Error"));
    await store.activateDashboardScreen("b").catch(() => {});
    const shown = store.dashboardScreens;
    await store.fetchConfig();
    expect(store.effectiveDashboardScreens.activeScreenId).toBe("b");

    // Also when a save reached the server between two failed polls.
    await store.updateConfig({ regionsLocked: false });
    await store.fetchConfig();
    expect(store.effectiveDashboardScreens.activeScreenId).toBe("b");
    expect(store.dashboardScreens).toBe(shown); // the regions get no new objects
    api.get.mockReset();
  });
});
