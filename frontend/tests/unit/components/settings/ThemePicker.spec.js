import { describe, it, expect, vi, beforeEach } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { mount, flushPromises } from "@vue/test-utils";
vi.mock("@/services/pluginsApi", () => ({
  getPlugins: vi
    .fn()
    .mockResolvedValue({ plugins: [{ id: "midnight", name: "Midnight", type: "theme" }] }),
  getPlugin: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/services/api", () => ({
  API_BASE_URL: "/api",
  default: {
    get: vi.fn().mockResolvedValue({ data: { id: "midnight", variables: { focus: "#123456" } } }),
  },
}));
import ThemePicker from "@/components/settings/shell/ThemePicker.vue";
import { useLookTrialStore } from "@/stores/lookTrial";
import * as pluginsApi from "@/services/pluginsApi";
const stubs = {
  // The popover teleports to <body>; stub Teleport so it renders in-place and
  // stays findable within the wrapper for these assertions.
  teleport: true,
  ThemeSelector: {
    name: "ThemeSelector",
    props: ["themes", "selectedThemeId", "loading", "dark", "showBothModes"],
    emits: ["select"],
    template: '<div class="theme-selector-stub" @click="$emit(\'select\', themes[1]?.id)" />',
  },
};

// The open Look is another screen's: a choice is written at once, untried.
const elsewhere = { themeScreen: { here: false, name: "Kitchen" } };

describe("ThemePicker", () => {
  beforeEach(() => setActivePinia(createPinia()));

  it("tries a theme picked for this screen, and writes it only on Keep", async () => {
    const w = mount(ThemePicker, { props: { selectedThemeId: null }, global: { stubs } });
    await flushPromises();
    await w.get(".theme-picker__trigger").trigger("click");
    await w.get(".theme-selector-stub").trigger("click");
    await flushPromises();
    const trial = useLookTrialStore();
    expect(trial.theme?.id).toBe("midnight");
    expect(w.emitted("select")).toBeUndefined();
    await trial.keep();
    expect(w.emitted("select")[0]).toEqual(["midnight"]);
    w.unmount();
  });

  it("writes nothing when the picked theme goes back", async () => {
    const w = mount(ThemePicker, { props: { selectedThemeId: "midnight" }, global: { stubs } });
    await flushPromises();
    await w.get(".theme-picker__trigger").trigger("click");
    w.findComponent({ name: "ThemeSelector" }).vm.$emit("select", "calvin");
    await flushPromises();
    const trial = useLookTrialStore();
    expect(trial.theme).toBeTruthy();
    trial.revert();
    expect(w.emitted("select")).toBeUndefined();
    w.unmount();
  });

  it("lists Calvin first, then installed themes", async () => {
    const w = mount(ThemePicker, { props: { selectedThemeId: null }, global: { stubs } });
    await flushPromises();
    await w.get(".theme-picker__trigger").trigger("click");
    const selector = w.findComponent({ name: "ThemeSelector" });
    expect(selector.props("themes").map(theme => theme.name)).toEqual(["Calvin", "Midnight"]);
    expect(selector.props("selectedThemeId")).toBe("calvin");
    // A remote screen's preview must show both modes, not just this viewer's.
    expect(selector.props("showBothModes")).toBe(true);
    w.unmount();
  });

  it("emits null when Calvin is chosen", async () => {
    const w = mount(ThemePicker, {
      props: { selectedThemeId: "midnight" },
      global: {
        provide: elsewhere,
        stubs: {
          ...stubs,
          ThemeSelector: {
            name: "ThemeSelector",
            props: ["themes", "selectedThemeId", "loading", "dark", "showBothModes"],
            emits: ["select"],
            template: "<div class=\"calvin-stub\" @click=\"$emit('select', 'calvin')\" />",
          },
        },
      },
    });
    await flushPromises();
    await w.get(".theme-picker__trigger").trigger("click");
    await w.get(".calvin-stub").trigger("click");
    expect(w.emitted("select")[0]).toEqual([null]);
    w.unmount();
  });

  it("opens the popover and emits select", async () => {
    const w = mount(ThemePicker, {
      props: { selectedThemeId: null },
      global: { stubs, provide: elsewhere },
      attachTo: document.body,
    });
    await flushPromises();
    expect(w.find(".theme-picker__panel").exists()).toBe(false);
    await w.get(".theme-picker__trigger").trigger("click");
    expect(w.find(".theme-picker__panel").exists()).toBe(true);
    await w.get(".theme-selector-stub").trigger("click");
    expect(w.emitted("select")[0]).toEqual(["midnight"]);
    expect(w.find(".theme-picker__panel").exists()).toBe(false); // closes after select
    w.unmount();
  });

  it("names the built-in palette when no theme is selected (F8)", async () => {
    const w = mount(ThemePicker, { props: { selectedThemeId: null }, global: { stubs } });
    await flushPromises();
    expect(w.get(".theme-picker__label").text()).toBe("Calvin");
  });

  it("shows the selected theme's name", async () => {
    const w = mount(ThemePicker, { props: { selectedThemeId: "midnight" }, global: { stubs } });
    await flushPromises();
    expect(w.get(".theme-picker__label").text()).toBe("Midnight");
  });

  describe("opened while the themes still load", () => {
    const openLoading = async () => {
      let finish;
      pluginsApi.getPlugins.mockReturnValueOnce(new Promise(resolve => (finish = resolve)));
      const w = mount(ThemePicker, {
        props: { selectedThemeId: "midnight" },
        global: { stubs: { teleport: true } },
        attachTo: document.body,
      });
      await w.get(".theme-picker__trigger").trigger("click");
      await flushPromises();
      expect(document.activeElement.textContent).toContain("Make a theme");
      const load = async () => {
        finish({
          plugins: [{ id: "midnight", name: "Midnight", type: "theme", selectable: true }],
        });
        await flushPromises();
      };
      return { w, load };
    };

    it("moves focus to the theme in use once they are there", async () => {
      const { w, load } = await openLoading();
      await load();
      expect(document.activeElement.dataset.themeId).toBe("midnight");
      w.unmount();
    });

    it("leaves focus alone when it has left the picker", async () => {
      const { w, load } = await openLoading();
      const outside = document.createElement("button");
      document.body.append(outside);
      outside.focus();
      await load();
      expect(document.activeElement).toBe(outside);
      outside.remove();
      w.unmount();
    });
  });
});
