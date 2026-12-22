import { describe, it, expect } from "vitest";
import { createDashboardScreenFromPreset, normalizeDashboardScreens } from "@/utils/layout";
import { findPlaceableRegion, placeKindInRegion, placeServiceInRegion } from "@/utils/placement";

// Pages made from the same preset: region ids repeat from page to page.
const presetPages = () => {
  const page = (id, name) => ({ ...createDashboardScreenFromPreset("split_two"), id, name });
  const config = {
    version: 2,
    activeScreenId: "a",
    screens: [page("a", "A"), page("b", "B")],
  };
  const [a, b] = config.screens;
  Object.assign(a.layout.regions[0], {
    kind: "service",
    serviceId: "on-a",
    instanceIds: ["on-a"],
  });
  Object.assign(b.layout.regions[0], {
    kind: "service",
    serviceId: "on-b",
    instanceIds: ["on-b"],
  });
  return normalizeDashboardScreens(config);
};

const pageOf = (screens, id) => screens.screens.find(screen => screen.id === id);

describe("placement on pages that share region ids", () => {
  it("starts from two pages with the same region ids", () => {
    const ids = presetPages().screens.map(s => s.layout.regions.map(r => r.id));
    expect(ids[0]).toEqual(["region-1", "region-2"]);
    expect(ids[1]).toEqual(ids[0]);
  });

  it.each([
    ["a", "b"],
    ["b", "a"],
  ])("places a service on page %s and leaves page %s as it was", (target, other) => {
    const before = presetPages();
    const next = placeServiceInRegion(before, "svc", target, "region-1");
    expect(pageOf(next, target).layout.regions[0]).toMatchObject({
      kind: "service",
      serviceId: "svc",
      instanceIds: ["svc"],
    });
    expect(pageOf(next, other)).toEqual(pageOf(presetPages(), other));
    expect(before).toEqual(presetPages());
  });

  it.each([
    ["calendar", "a", "b"],
    ["photos", "b", "a"],
  ])("places %s on page %s and leaves page %s as it was", (kind, target, other) => {
    const next = placeKindInRegion(presetPages(), kind, target, "region-1");
    expect(pageOf(next, target).layout.regions[0]).toMatchObject({ kind, instanceIds: [] });
    expect(pageOf(next, other)).toEqual(pageOf(presetPages(), other));
  });

  it("finds the region on the named page", () => {
    const config = { dashboardScreens: presetPages() };
    expect(findPlaceableRegion(config, "b", "region-1")).toMatchObject({
      screen: { id: "b" },
      path: [0],
      region: { serviceId: "on-b" },
    });
  });

  it.each([
    ["an unknown page", "gone", "region-1"],
    ["no page", undefined, "region-1"],
    ["a region the page does not have", "b", "region-9"],
  ])("does nothing for %s", (_, pageId, regionId) => {
    const before = presetPages();
    expect(placeServiceInRegion(before, "svc", pageId, regionId)).toEqual(before);
    expect(placeKindInRegion(before, "photos", pageId, regionId)).toEqual(before);
    expect(findPlaceableRegion({ dashboardScreens: before }, pageId, regionId)).toBeNull();
  });
});
