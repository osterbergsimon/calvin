/** What a region showed before, remembered while the pages editor is open (calvin-7at6.2). */

import { describe, it, expect } from "vitest";
import { useParkedRegionContent } from "@/composables/useParkedRegionContent";

const calendar = (over = {}) => ({
  id: "region-1",
  kind: "calendar",
  serviceId: null,
  instanceIds: ["family"],
  size: 70,
  split: null,
  view: { mode: "week", weekNumbers: true },
  ...over,
});
const photos = (over = {}) => ({
  id: "region-1",
  kind: "photos",
  serviceId: null,
  instanceIds: [],
  size: 70,
  split: null,
  ...over,
});
const screens = (pageId, ...regions) => ({
  screens: [{ id: pageId, layout: { regions } }],
});

describe("useParkedRegionContent", () => {
  it("gives back a kind's content, without the slot's own fields", () => {
    const memory = useParkedRegionContent();
    memory.park("home", calendar());
    expect(memory.take("home", "region-1", "calendar")).toEqual({
      kind: "calendar",
      serviceId: null,
      instanceIds: ["family"],
      view: { mode: "week", weekNumbers: true },
    });
    expect(memory.take("home", "region-1", "photos")).toBeNull();
  });

  it("keeps a copy, not the region it was handed", () => {
    const memory = useParkedRegionContent();
    const region = calendar();
    memory.park("home", region);
    region.view.mode = "day";
    expect(memory.take("home", "region-1", "calendar").view.mode).toBe("week");
  });

  it("holds one content per kind, and undoes the latest change", () => {
    const memory = useParkedRegionContent();
    memory.park("home", calendar());
    memory.park("home", photos());
    expect(memory.undoFor("home", "region-1").kind).toBe("photos");
    expect(memory.take("home", "region-1", "calendar").view.mode).toBe("week");
    memory.clearUndo();
    expect(memory.undoFor("home", "region-1")).toBeNull();
    expect(memory.take("home", "region-1", "photos")).not.toBeNull();
  });

  it("keeps the same region id on two pages apart", () => {
    const memory = useParkedRegionContent();
    memory.park("home", calendar());
    expect(memory.take("kitchen", "region-1", "calendar")).toBeNull();
    expect(memory.undoFor("kitchen", "region-1")).toBeNull();
  });

  it("forgets a dropped region, and everything on clearAll", () => {
    const memory = useParkedRegionContent();
    memory.park("home", calendar());
    memory.park("home", calendar({ id: "region-2" }));
    memory.drop("home", "region-1");
    expect(memory.take("home", "region-1", "calendar")).toBeNull();
    memory.clearAll();
    expect(memory.take("home", "region-2", "calendar")).toBeNull();
  });

  // The editor's own edits are followed; any other difference means the id may
  // now belong to another region.
  it("follows the editor's own edit, and keeps what it knows", () => {
    const memory = useParkedRegionContent();
    memory.park("home", calendar());
    memory.follow(screens("home", photos()));
    memory.check(screens("home", photos()));
    expect(memory.take("home", "region-1", "calendar")).not.toBeNull();
  });

  it("forgets a region changed from elsewhere", () => {
    const memory = useParkedRegionContent();
    memory.park("home", calendar());
    memory.follow(screens("home", photos()));
    memory.check(screens("home", photos({ instanceIds: ["holiday"] })));
    expect(memory.take("home", "region-1", "calendar")).toBeNull();
  });

  it("is not bothered by a resize", () => {
    const memory = useParkedRegionContent();
    memory.park("home", calendar());
    memory.follow(screens("home", photos()));
    memory.check(screens("home", photos({ size: 40 })));
    expect(memory.take("home", "region-1", "calendar")).not.toBeNull();
  });

  it("forgets an id that is no longer a leaf, so a reused id starts fresh", () => {
    const memory = useParkedRegionContent();
    memory.park("home", calendar());
    memory.follow(screens("home", { ...photos(), split: { regions: [photos({ id: "a" })] } }));
    expect(memory.take("home", "region-1", "calendar")).toBeNull();

    memory.park("home", calendar());
    memory.follow(screens("home"));
    expect(memory.take("home", "region-1", "calendar")).toBeNull();
  });
});
