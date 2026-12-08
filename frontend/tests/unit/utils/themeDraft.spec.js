import { describe, expect, it } from "vitest";
import { ROLE_GROUPS, draftBody, draftFrom, draftTheme } from "@/utils/themeDraft";

const ROLES = ROLE_GROUPS.flatMap(group => group.roles.map(([key]) => key));

describe("themeDraft", () => {
  it("starts from Calvin with every role set and no derived or screen-only keys", () => {
    const draft = draftFrom(null);
    for (const mode of ["light", "dark"]) {
      expect(Object.keys(draft[mode]).sort()).toEqual(
        [...ROLES, "shadow", "shadow-hover"].sort()
      );
    }
    expect(draft).toMatchObject({ id: null, font: null, textPercent: 100, corners: "soft" });
  });

  it("reopens a saved theme's shape", () => {
    const theme = {
      id: "plum",
      theme_api: 3,
      font: "station",
      text_scale: 1.1,
      corners: "round",
      variables: { focus: "#8a4fa3", "focus-ink": "#000000" },
      dark_mode: {},
    };
    const draft = draftFrom(theme, { id: "plum", name: "Plum" });
    expect(draft).toMatchObject({ font: "station", textPercent: 110, corners: "round" });
    expect(draft.light.focus).toBe("#8a4fa3");
    expect(draft.light["focus-ink"]).toBeUndefined();
  });

  it("sends a relative text scale and fills the pairs for a trial", () => {
    const draft = { ...draftFrom(null), name: " Plum ", textPercent: 90 };
    expect(draftBody(draft)).toMatchObject({ name: "Plum", text_scale: 0.9, corners: "soft" });
    expect(draftTheme(draft).variables["focus-ink"]).toBeTruthy();
  });
});
