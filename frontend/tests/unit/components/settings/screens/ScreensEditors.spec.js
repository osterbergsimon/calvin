/**
 * calvin-nk70 — each editor extracted from ScreensSettings.vue, mounted on its
 * own and driven through its real inputs. The composed page is covered by the
 * ScreensSettings.*.spec.js files.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { reactive } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { useKiosksStore } from "@/stores/kiosks";
import { useThemesStore } from "@/stores/themes";
import BrightnessGroup from "@/components/settings/shared/BrightnessGroup.vue";
import DisplayCheckDialog from "@/components/settings/shared/DisplayCheckDialog.vue";
import ScreenBehaviourSection from "@/components/settings/categories/screens/ScreenBehaviourSection.vue";
import ScreenControlsSection from "@/components/settings/categories/screens/ScreenControlsSection.vue";
import ScreenDisplaySection from "@/components/settings/categories/screens/ScreenDisplaySection.vue";
import ScreenEffectsSection from "@/components/settings/categories/screens/ScreenEffectsSection.vue";
import ScreenList from "@/components/settings/categories/screens/ScreenList.vue";
import ScreenLookSection from "@/components/settings/categories/screens/ScreenLookSection.vue";
import ScreenNameSection from "@/components/settings/categories/screens/ScreenNameSection.vue";
import ScreenOverrideFooter from "@/components/settings/categories/screens/ScreenOverrideFooter.vue";
import ScreenPagesSection from "@/components/settings/categories/screens/ScreenPagesSection.vue";
import ScreenPairingForm from "@/components/settings/categories/screens/ScreenPairingForm.vue";
import ScreenPairingSection from "@/components/settings/categories/screens/ScreenPairingSection.vue";
import ScreenPowerSection from "@/components/settings/categories/screens/ScreenPowerSection.vue";
import ScreenRemoteSection from "@/components/settings/categories/screens/ScreenRemoteSection.vue";
import ScreenRemoveSection from "@/components/settings/categories/screens/ScreenRemoveSection.vue";
import ScreenSoftwareSection from "@/components/settings/categories/screens/ScreenSoftwareSection.vue";
import ScreenTouchSection from "@/components/settings/categories/screens/ScreenTouchSection.vue";

vi.mock("vue-router", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const NOW = Date.parse("2026-11-04T12:00:00Z");
const page = (id, name) => ({
  id,
  name,
  layout: { version: 1, direction: "row", regions: [{ id: "r1", kind: "calendar", size: 100 }] },
});
const config = {
  orientation: "landscape",
  dashboardScreens: {
    version: 2,
    activeScreenId: "home",
    screens: [page("home", "Home"), page("photos", "Photos")],
  },
};
const kiosk = (over = {}) => ({
  id: "kitchen",
  hostname: "kitchen-pi",
  lastSeen: new Date(NOW - 5000).toISOString(),
  agentVersion: "a1b2c3d4e5f6a7b8",
  agentPairs: true,
  paired: true,
  pairedAt: new Date(NOW).toISOString(),
  agentUpdateStatus: "ok",
  agentUpdateRequested: false,
  overrides: {},
  viewport: null,
  ...over,
});
const noNote = { text: "", tone: "ok" };

const render = (component, props, options = {}) =>
  mount(component, {
    props,
    global: { stubs: { ThemePicker: true, TypefacePicker: true } },
    ...options,
  });
const toggle = (wrapper, label) => wrapper.find(`[role="switch"][aria-label="${label}"]`);
const segment = (wrapper, group, label) =>
  wrapper
    .find(`[role="radiogroup"][aria-label="${group}"]`)
    .findAll("button")
    .find(b => b.text() === label);
const button = (wrapper, text) => wrapper.findAll("button").find(b => b.text() === text);

// A template that reads something its editor no longer has only warns, so every
// mount here also asserts that Vue stayed quiet.
let warn;
beforeEach(() => {
  setActivePinia(createPinia());
  warn = vi.spyOn(console, "warn");
});
afterEach(() => {
  const vueWarnings = warn.mock.calls.filter(args => String(args[0]).includes("[Vue warn]"));
  warn.mockRestore();
  expect(vueWarnings).toEqual([]);
});

describe("ScreenNameSection", () => {
  it("saves the trimmed name on blur and drops an empty one", async () => {
    const save = vi.fn();
    const wrapper = render(ScreenNameSection, {
      kiosk: kiosk(),
      overrides: { displayName: "Old" },
      note: noNote,
      save,
    });
    const input = wrapper.find('[data-test="screen-name-input"]');
    expect(input.element.value).toBe("Old");
    await input.setValue("  Hall ");
    await input.trigger("blur");
    expect(save).toHaveBeenLastCalledWith({ displayName: "Hall" });
    await input.setValue("");
    await input.trigger("blur");
    expect(save).toHaveBeenLastCalledWith({});
  });
});

describe("ScreenPagesSection", () => {
  const mountPages = (overrides = {}) => {
    const save = vi.fn();
    const wrapper = render(ScreenPagesSection, {
      config,
      kiosk: kiosk(),
      kiosks: [kiosk()],
      overrides,
      orientation: "landscape",
      note: noNote,
      save,
    });
    return { wrapper, save };
  };

  it("hides a page, picks a start page and asks for the editor", async () => {
    const { wrapper, save } = mountPages();
    await toggle(wrapper, "Show Photos on this screen").trigger("click");
    expect(save).toHaveBeenLastCalledWith({ availableScreens: ["home"] });
    await wrapper.find('[aria-label="Start here: Photos"]').trigger("click");
    expect(save).toHaveBeenLastCalledWith({ defaultScreenId: "photos" });
    await wrapper.find('[data-test="edit-pages-btn"]').trigger("click");
    expect(wrapper.emitted("edit-pages")).toHaveLength(1);
  });

  it("refuses to hide the last page", async () => {
    const { wrapper, save } = mountPages({ availableScreens: ["home"] });
    await toggle(wrapper, "Show Home on this screen").trigger("click");
    expect(save).not.toHaveBeenCalled();
    expect(wrapper.emitted("reject")).toEqual([["Pick at least one page."]]);
  });
});

describe("ScreenLookSection", () => {
  it("resets this screen's own value, naming the key", async () => {
    const save = vi.fn();
    const wrapper = render(ScreenLookSection, {
      config,
      overrides: { themeMode: "dark" },
      note: noNote,
      rowNote: { key: "", text: "" },
      save,
    });
    await button(wrapper, "Reset to default").trigger("click");
    expect(save).toHaveBeenCalledWith({}, "themeMode");
  });

  it("says under Font when the screen's theme sets the font (design M3)", async () => {
    const themes = useThemesStore();
    themes.getTheme = vi.fn(async () => ({
      id: "plum",
      name: "Plum",
      theme_api: 3,
      font: "marquee",
    }));
    const props = {
      config,
      overrides: { selectedTheme: "plum" },
      note: noNote,
      rowNote: { key: "", text: "" },
      save: vi.fn(),
    };
    const wrapper = render(ScreenLookSection, props);
    await flushPromises();
    expect(wrapper.find('[data-test="typeTheme-note"]').text()).toBe(
      "Plum sets its own font, Marquee. Pick a Font here to use another on this screen."
    );

    // This screen's own Font wins over the theme: the row is then what it shows.
    await wrapper.setProps({ overrides: { selectedTheme: "plum", typeTheme: "station" } });
    await flushPromises();
    expect(wrapper.find('[data-test="typeTheme-note"]').exists()).toBe(false);
  });
});

describe("ScreenDisplaySection", () => {
  it("writes orientation and the rotation switches", async () => {
    const save = vi.fn();
    const wrapper = render(ScreenDisplaySection, {
      config,
      kiosk: kiosk(),
      overrides: {},
      orientation: "landscape",
      note: noNote,
      save,
    });
    await segment(wrapper, "Orientation", "Portrait").trigger("click");
    expect(save).toHaveBeenLastCalledWith({ orientation: "portrait" });
    await toggle(wrapper, "Upside down").trigger("click");
    expect(save).toHaveBeenLastCalledWith({ orientationFlipped: true });
    await toggle(wrapper, "Rotate the screen output").trigger("click");
    expect(save).toHaveBeenLastCalledWith({ applyDisplayRotation: false });
  });
});

describe("descriptor sections", () => {
  const mountRows = component => {
    const save = vi.fn();
    const wrapper = render(component, { config, overrides: {}, note: noNote, save });
    return { wrapper, save };
  };

  it("ScreenEffectsSection writes the effects level", async () => {
    const { wrapper, save } = mountRows(ScreenEffectsSection);
    await segment(wrapper, "Effects", "Full").trigger("click");
    expect(save.mock.calls[0][0]).toEqual({ effectsLevel: "full" });
  });

  it("ScreenControlsSection writes a switch", async () => {
    const { wrapper, save } = mountRows(ScreenControlsSection);
    await wrapper.find('[role="switch"]').trigger("click");
    expect(Object.keys(save.mock.calls[0][0])).toEqual(["showUI"]);
  });

  it("ScreenRemoteSection writes a switch and points at Default", async () => {
    const { wrapper, save } = mountRows(ScreenRemoteSection);
    await wrapper.find('[role="switch"]').trigger("click");
    expect(save).toHaveBeenCalledTimes(1);
    await wrapper.find('[data-test="open-default-remote"]').trigger("click");
    expect(wrapper.emitted("open-default")).toHaveLength(1);
  });

  it("ScreenBehaviourSection writes the photo frame choice", async () => {
    const { wrapper, save } = mountRows(ScreenBehaviourSection);
    await segment(wrapper, "Photo frame", "On").trigger("click");
    expect(save.mock.calls[0][0]).toEqual({ photoFrameEnabled: true });
  });
});

describe("ScreenTouchSection", () => {
  it("writes the touchscreen and keyboard choices", async () => {
    const save = vi.fn();
    const wrapper = render(ScreenTouchSection, { config, overrides: {}, note: noNote, save });
    await segment(wrapper, "Touchscreen", "On").trigger("click");
    expect(save).toHaveBeenLastCalledWith({ touchControls: "on" });
    await segment(wrapper, "On-screen keyboard", "Never").trigger("click");
    expect(save).toHaveBeenLastCalledWith({ onScreenKeyboard: "off" });
  });
});

describe("ScreenPowerSection", () => {
  it("changes the mode, re-reads, and sends Screen now", async () => {
    const save = vi.fn(async () => true);
    const power = reactive({
      effScreenPower: "schedule",
      effSchedule: [],
      scheduleOverridden: false,
      powerTimeZone: "UTC",
      powerTimeFormat: "24h",
      presenceHidden: false,
      unpairedPower: false,
      commandNow: null,
      desiredOnNow: true,
      busy: false,
      direction: null,
      refresh: vi.fn(),
      setScreenNow: vi.fn(async () => true),
      followSchedule: vi.fn(async () => true),
    });
    const wrapper = render(ScreenPowerSection, {
      config,
      kiosk: kiosk(),
      screenName: "Kitchen",
      overrides: {},
      note: noNote,
      save,
      power,
      nowTick: NOW,
      isOnline: () => true,
    });
    await segment(wrapper, "Screen power", "Always on").trigger("click");
    await flushPromises();
    expect(save).toHaveBeenLastCalledWith({
      screenPower: "always_on",
      displayScheduleEnabled: false,
    });
    expect(power.refresh).toHaveBeenCalledWith("kitchen", { force: true });
    await wrapper.find('[data-test="screen-now-off"]').trigger("click");
    expect(power.setScreenNow).toHaveBeenCalledWith("off");
    expect(wrapper.findComponent(BrightnessGroup).props("screenName")).toBe("Kitchen");
    expect(wrapper.findComponent(DisplayCheckDialog).props("screenName")).toBe("Kitchen");
  });
});

describe("ScreenList", () => {
  it("opens a screen and Default, and toggles the add instructions", async () => {
    const wrapper = render(ScreenList, {
      config,
      kiosks: [kiosk()],
      nowTick: NOW,
      isOnline: () => false,
      desiredVersions: {},
      browserSummary: "Same as Default",
    });
    expect(wrapper.find('[data-test="screen-status"]').text()).toBe("Offline");
    await wrapper.find('[data-test="screen-card"]').trigger("click");
    expect(wrapper.emitted("select")).toEqual([["kitchen"]]);
    await wrapper.find('[data-test="screen-default-card"]').trigger("keydown.enter");
    expect(wrapper.emitted("open-default")).toHaveLength(1);
    await wrapper.find('[data-test="add-screen-btn"]').trigger("click");
    expect(wrapper.emitted("update:addOpen")).toEqual([[true]]);
  });
});

describe("ScreenPairingForm", () => {
  const mountForm = (kiosks = []) =>
    render(ScreenPairingForm, { config, kiosks, nowTick: NOW }, { attachTo: document.body });

  it("pairs the typed code and offers to open the screen", async () => {
    const store = useKiosksStore();
    store.pairScreen = vi.fn(async () => ({ id: "kitchen", displayName: "Kitchen" }));
    store.loadKiosks = vi.fn(async () => {});
    store.loadPairings = vi.fn(async () => {});
    const wrapper = mountForm();
    await wrapper.find('[data-test="pair-code-input"]').setValue("k7q-4md");
    await wrapper.find('[data-test="pair-form"]').trigger("submit");
    await flushPromises();
    expect(store.pairScreen).toHaveBeenCalledWith("K7Q4MD");
    await wrapper.find('[data-test="open-paired-screen"]').trigger("click");
    expect(wrapper.emitted("open-screen")).toEqual([["kitchen"]]);
    wrapper.unmount();
  });

  it("asks before requiring pairing while a screen is unpaired", async () => {
    const wrapper = mountForm([kiosk({ paired: false })]);
    await toggle(wrapper, "Only paired screens").trigger("click");
    expect(wrapper.emitted("confirm")[0][0]).toMatchObject({ mode: "pairing-mode" });
    expect(wrapper.emitted("update:config")).toBeUndefined();
    wrapper.unmount();
  });
});

describe("ScreenPairingSection", () => {
  it("asks to unpair a paired screen and to pair an unpaired one", async () => {
    const wrapper = render(ScreenPairingSection, {
      config,
      kiosk: kiosk(),
      nowTick: NOW,
      note: noNote,
    });
    await wrapper.find('[data-test="unpair-screen-btn"]').trigger("click");
    expect(wrapper.emitted("unpair")).toHaveLength(1);
    await wrapper.setProps({ kiosk: kiosk({ paired: false }) });
    await wrapper.find('[data-test="pair-screen-link"]').trigger("click");
    expect(wrapper.emitted("pair")).toHaveLength(1);
  });
});

describe("ScreenSoftwareSection", () => {
  it("requests the update of this screen", async () => {
    const store = useKiosksStore();
    store.triggerUpdate = vi.fn(async () => {});
    const wrapper = render(ScreenSoftwareSection, {
      kiosk: kiosk(),
      availableVersion: "e4f5a6b7c8d9e0f1",
    });
    await wrapper.find('[data-test="kiosk-update-btn"]').trigger("click");
    expect(store.triggerUpdate).toHaveBeenCalledWith("kitchen");
  });
});

describe("ScreenRemoveSection", () => {
  it("asks to remove, and cannot while blocked", async () => {
    const wrapper = render(ScreenRemoveSection, { note: noNote });
    await wrapper.find('[data-test="remove-screen-btn"]').trigger("click");
    expect(wrapper.emitted("remove")).toHaveLength(1);
    await wrapper.setProps({ blockedReason: "A display check is running." });
    expect(wrapper.find('[data-test="remove-screen-btn"]').element.disabled).toBe(true);
  });
});

describe("ScreenOverrideFooter", () => {
  it("offers reset and promote", async () => {
    const wrapper = render(ScreenOverrideFooter, { count: 2, note: noNote });
    expect(wrapper.text()).toContain("2 settings differ from the default.");
    await wrapper.find('[data-test="reset-everything"]').trigger("click");
    await wrapper.find('[data-test="use-as-default"]').trigger("click");
    expect(wrapper.emitted("reset-everything")).toHaveLength(1);
    expect(wrapper.emitted("use-as-default")).toHaveLength(1);
  });
});
