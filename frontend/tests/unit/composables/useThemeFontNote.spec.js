import { describe, it, expect, beforeEach, vi } from "vitest";
import { ref, nextTick } from "vue";

const getTheme = vi.fn();
vi.mock("@/stores/themes", () => ({ useThemesStore: () => ({ getTheme }) }));

import { themeFontNote, useThemeFontNote } from "@/composables/useThemeFontNote";

const flush = async () => {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await nextTick();
};

const plum = { id: "plum", name: "Plum", theme_api: 3, font: "marquee" };

describe("themeFontNote (design M3)", () => {
  it("says nothing when the theme sets no font", () => {
    expect(themeFontNote({ theme: null, scope: "default" })).toBe("");
    expect(
      themeFontNote({ theme: { name: "Old", theme_api: 2, font: "marquee" }, scope: "default" })
    ).toBe("");
  });

  it("on the Default screen says the choice is for themes without a font", () => {
    expect(themeFontNote({ theme: plum, scope: "default" })).toBe(
      "Plum sets its own font, Marquee. This Font is for themes without one."
    );
  });

  it("on a screen that follows Default says how to override the theme", () => {
    expect(themeFontNote({ theme: plum, scope: "screen", overridden: false })).toBe(
      "Plum sets its own font, Marquee. Pick a Font here to use another on this screen."
    );
  });

  it("on a screen with its own Font says nothing: the row shows what is on screen", () => {
    expect(themeFontNote({ theme: plum, scope: "screen", overridden: true })).toBe("");
  });
});

describe("useThemeFontNote", () => {
  beforeEach(() => {
    getTheme.mockReset();
  });

  it("reads the screen's theme and follows a change of theme", async () => {
    getTheme.mockImplementation(async id =>
      id === "plum" ? plum : { id, name: "Mint", theme_api: 2 }
    );
    const themeId = ref("plum");
    const note = useThemeFontNote(themeId, { scope: "default" });
    await flush();
    expect(getTheme).toHaveBeenCalledWith("plum");
    expect(note.value).toContain("Plum sets its own font, Marquee.");

    themeId.value = "mint";
    await flush();
    expect(note.value).toBe("");
  });

  it("never asks for Calvin's own palette", async () => {
    const note = useThemeFontNote(ref(null), { scope: "default" });
    await flush();
    const none = useThemeFontNote(ref("None"), { scope: "default" });
    await flush();
    expect(getTheme).not.toHaveBeenCalled();
    expect(note.value).toBe("");
    expect(none.value).toBe("");
  });

  it("says nothing when the theme cannot be read", async () => {
    getTheme.mockRejectedValue(new Error("offline"));
    const note = useThemeFontNote(ref("plum"), { scope: "default" });
    await flush();
    expect(note.value).toBe("");
  });

  it("follows whether the screen has its own Font", async () => {
    getTheme.mockResolvedValue(plum);
    const overridden = ref(false);
    const note = useThemeFontNote(ref("plum"), { scope: "screen", overridden });
    await flush();
    expect(note.value).toContain("Pick a Font here");
    overridden.value = true;
    await flush();
    expect(note.value).toBe("");
  });
});
