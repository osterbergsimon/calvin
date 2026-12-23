import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import RegionNode from "../../../src/components/settings/shared/regions/RegionNode.vue";

const split3 = {
  id: "r1",
  kind: "calendar",
  size: 100,
  split: {
    direction: "column",
    regions: [
      { id: "r1-a", kind: "photos", size: 50 },
      {
        id: "r1-b",
        kind: "service",
        size: 50,
        split: {
          direction: "row",
          regions: [
            { id: "r1-b-a", kind: "photos", size: 50 },
            { id: "r1-b-b", kind: "calendar", size: 50 },
          ],
        },
      },
    ],
  },
};

describe("RegionNode", () => {
  it("renders nested RegionNodes and emits select with the clicked id", async () => {
    const wrapper = mount(RegionNode, {
      props: {
        region: split3,
        path: [0],
        parentDirection: "row",
        selectedId: null,
        layoutDir: "row",
      },
    });
    // findAllComponents finds descendants only (excludes the root wrapper itself).
    // The tree has 5 total RegionNode instances; 4 are descendants of the root.
    expect(wrapper.findAllComponents(RegionNode).length).toBe(4); // 4 descendants (root wrapper excluded): r1-a, r1-b, r1-b-a, r1-b-b
    await wrapper.find("[data-region-id='r1-b-a']").trigger("click");
    // The deepest node re-emits up to the root; assert the root saw a select for r1-b-a.
    expect(wrapper.emitted("select").flat()).toContain("r1-b-a");
  });

  it("marks the leaf named by highlightId, however deep it sits", async () => {
    const wrapper = mount(RegionNode, {
      props: {
        region: split3,
        path: [0],
        selectedId: null,
        layoutDir: "row",
        highlightId: "r1-b-a",
      },
    });
    const marked = () =>
      wrapper.findAll(".is-swap-target").map(n => n.attributes("data-region-id"));
    expect(marked()).toEqual(["r1-b-a"]);
    await wrapper.setProps({ highlightId: null });
    expect(marked()).toEqual([]);
  });

  it("says when the preview is too small for the dashed edge", () => {
    const wrapper = mount(RegionNode, {
      props: {
        region: split3,
        path: [0],
        selectedId: null,
        layoutDir: "row",
        highlightId: "r1-b-a",
        narrow: true,
      },
    });
    expect(wrapper.find(".is-swap-target").classes()).toContain("is-narrow");
  });

  it("keeps the target's size readable and clear of the dashes", () => {
    const source = readFileSync(
      resolve(__dirname, "../../../src/components/settings/shared/regions/RegionNode.vue"),
      "utf-8"
    );
    expect(source).toMatch(/\.is-swap-target \.sre-region-size\s*{[^}]*color:\s*var\(--ink\)/);
    expect(source).toMatch(/\.is-swap-target\.is-narrow\s*{[^}]*outline:\s*none/);
  });
});
