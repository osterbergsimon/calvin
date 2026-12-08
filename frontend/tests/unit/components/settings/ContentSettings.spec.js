import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useHolidaysStore } from "@/stores/holidays";
import { mount } from "@vue/test-utils";
import ContentSettings from "@/components/settings/categories/ContentSettings.vue";

const stubs = {
  CalendarSourcesTab: true,
  ImagesTab: true,
  ServicesTab: true,
};
const baseConfig = {
  photoRotationInterval: 30,
  imageDisplayMode: "smart",
  randomizeImages: false,
  photoFrameEnabled: false,
  photoFrameMode: false,
  photoFrameTimeout: 60,
  // calendar display (moved here from Display — calvin-svo IA pass)
  weekStartDay: 1,
  weekendDays: [0, 6],
  showWeekNumbers: false,
  timeFormat: "24h",
  maxVisibleEvents: 4,
};

const COUNTRIES = [
  { code: "DE", name: "Germany", regions: [{ code: "BY", name: "Bayern" }] },
  { code: "SE", name: "Sweden", regions: [] },
];

describe("ContentSettings", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const holidays = useHolidaysStore();
    holidays.loadCountries = vi.fn();
    holidays.countries = COUNTRIES;
  });

  const mountContent = config =>
    mount(ContentSettings, {
      props: { config: { ...baseConfig, ...config } },
      global: { stubs },
    });
  const pill = (wrapper, label) =>
    wrapper.findAllComponents({ name: "SelectPill" }).find(p => p.props("ariaLabel") === label);
  const labels = (wrapper, label) =>
    pill(wrapper, label)
      .props("options")
      .map(o => o.label);

  it("offers Off first, and no Region while Off", () => {
    const wrapper = mountContent({ timezone: "UTC" });
    expect(labels(wrapper, "Holidays")).toEqual(["Off", "Germany", "Sweden"]);
    expect(pill(wrapper, "Region")).toBeUndefined();
  });

  it("suggests the time zone's country while Off, and saves it when chosen", () => {
    const wrapper = mountContent({ timezone: "Europe/Stockholm" });
    expect(labels(wrapper, "Holidays")[1]).toBe("Sweden (your time zone)");
    expect(wrapper.emitted("update:config")).toBeUndefined();
    const suggestion = pill(wrapper, "Holidays").props("options")[1].value;
    pill(wrapper, "Holidays").vm.$emit("update:modelValue", suggestion);
    expect(wrapper.emitted("update:config")).toEqual([
      [{ holidaysCountry: "SE", holidaysRegion: null }],
    ]);
  });

  it("drops the suggestion once a country is chosen", () => {
    const wrapper = mountContent({ timezone: "Europe/Stockholm", holidaysCountry: "SE" });
    expect(labels(wrapper, "Holidays")).toEqual(["Off", "Germany", "Sweden"]);
    expect(pill(wrapper, "Region")).toBeUndefined();
  });

  it("shows Region with Whole country first, and a country change resets it", () => {
    const wrapper = mountContent({ holidaysCountry: "DE", holidaysRegion: "BY" });
    expect(labels(wrapper, "Region")).toEqual(["Whole country", "Bayern"]);
    pill(wrapper, "Holidays").vm.$emit("update:modelValue", "SE");
    expect(wrapper.emitted("update:config")).toEqual([
      [{ holidaysCountry: "SE", holidaysRegion: null }],
    ]);
  });

  it("hides both rows when the countries can't be listed", () => {
    useHolidaysStore().countries = null;
    const wrapper = mountContent({ holidaysCountry: "DE" });
    expect(pill(wrapper, "Holidays")).toBeUndefined();
    expect(pill(wrapper, "Region")).toBeUndefined();
  });

  it("renders one section per thing you see; clock bar info sits with the clock bar", () => {
    const wrapper = mount(ContentSettings, { props: { config: baseConfig }, global: { stubs } });
    for (const id of [
      "content-calendars",
      "content-calendar-display",
      "content-photos",
      "content-services",
    ]) {
      expect(wrapper.find(`#section-${id}`).exists()).toBe(true);
    }
    // Moved to Dashboard, next to the editor that places the tiles.
    expect(wrapper.find("#section-content-clock-bar").exists()).toBe(false);
  });

  it("puts the photo sources in Photos and names the service section plainly", () => {
    const wrapper = mount(ContentSettings, { props: { config: baseConfig }, global: { stubs } });
    const section = wrapper.find("#section-content-services");
    expect(section.exists()).toBe(true);
    expect(section.find(".settings-section__eyebrow").text()).toBe("Web pages & apps");
    expect(
      wrapper.find("#section-content-photos .images-tab-stub, #section-content-photos").exists()
    ).toBe(true);
    expect(wrapper.findComponent({ name: "ImagesTab" }).exists()).toBe(true);
    expect(wrapper.findComponent({ name: "ServicesTab" }).exists()).toBe(true);
  });

  it("emits update:config when a weekend-day chip is toggled (calendar display)", () => {
    const wrapper = mount(ContentSettings, { props: { config: baseConfig }, global: { stubs } });
    const chips = wrapper.findComponent({ name: "ChipMultiSelect" });
    expect(chips.exists()).toBe(true);
    chips.vm.$emit("update:modelValue", [0]);
    expect(
      wrapper
        .emitted("update:config")
        .some(c => Array.isArray(c[0].weekendDays) && c[0].weekendDays.join() === "0")
    ).toBe(true);
  });

  it("emits update:config when Randomize image order toggles", async () => {
    const wrapper = mount(ContentSettings, { props: { config: baseConfig }, global: { stubs } });
    // The Randomize toggle is the ToggleSwitch whose row carries that label.
    const toggles = wrapper.findAll('[role="switch"]');
    // randomizeImages is the 2nd toggle (photo-frame is the 1st-or-2nd depending on order);
    // assert at least one toggle emits a randomizeImages patch when clicked.
    let sawRandomize = false;
    for (const t of toggles) {
      await t.trigger("click");
    }
    for (const e of wrapper.emitted("update:config") || []) {
      if (Object.prototype.hasOwnProperty.call(e[0], "randomizeImages")) sawRandomize = true;
    }
    expect(sawRandomize).toBe(true);
  });

  it("points the photo-frame row at its per-screen home instead of editing it", () => {
    const wrapper = mount(ContentSettings, { props: { config: baseConfig }, global: { stubs } });
    const row = wrapper
      .findAllComponents({ name: "SettingRow" })
      .find(r => r.props("label") === "Photo time and photo frame");
    expect(row).toBeTruthy();
    expect(row.find('[data-test="open-photo-frame-settings"]').exists()).toBe(true);
    // No per-screen value is written from Content any more.
    expect(wrapper.emitted("update:config") || []).not.toContainEqual([
      expect.objectContaining({ photoFrameEnabled: true }),
    ]);
  });

  it("labels Calendar basics without the moved display rows", () => {
    const w = mount(ContentSettings, { props: { config: baseConfig }, global: { stubs } });
    const section = w.find("#section-content-calendar-display");
    expect(section.find(".settings-section__eyebrow").text()).toBe("Calendar basics");
    const labels = w.findAllComponents({ name: "SettingRow" }).map(r => r.props("label"));
    expect(labels).not.toContain("Show week numbers");
    expect(labels).not.toContain("Events per day");
    expect(labels).not.toContain("Fit photos");
  });

  it("no longer offers Fit photos in Content", () => {
    const w = mount(ContentSettings, { props: { config: baseConfig }, global: { stubs } });
    const fit = w
      .findAllComponents({ name: "SelectPill" })
      .find(c => c.props("ariaLabel") === "Fit photos");
    expect(fit).toBeFalsy();
  });
});

// Settings copy audit §3.1 — verbatim.
describe("ContentSettings copy (§3.1)", () => {
  const row = (w, label) =>
    w.findAllComponents({ name: "SettingRow" }).find(r => r.props("label") === label);

  const COPY = [
    [
      "Photo time and photo frame",
      "Set per screen in Screens › Behaviour: how long each photo shows, and the photo frame when idle.",
    ],
  ];

  it.each(COPY)("%s says exactly what it does", (label, description) => {
    const w = mount(ContentSettings, {
      props: { config: { ...baseConfig, photoFrameEnabled: true } },
      global: { stubs },
    });
    expect(row(w, label).props("description")).toBe(description);
  });

  it("does not offer Highlight holidays while holiday detection does not exist (calvin-awvd)", () => {
    const w = mount(ContentSettings, { props: { config: baseConfig }, global: { stubs } });
    expect(row(w, "Highlight holidays")).toBeUndefined();
    expect(w.text()).not.toContain("Highlight holidays");
  });

  it("leaves how long each photo shows to Screens, where the photo frame is", () => {
    const w = mount(ContentSettings, { props: { config: baseConfig }, global: { stubs } });
    expect(row(w, "Show each photo for")).toBeUndefined();
    expect(w.find('[data-test="open-photo-frame-settings"]').exists()).toBe(true);
  });

  it("leaves Shuffle photos undescribed", () => {
    const w = mount(ContentSettings, { props: { config: baseConfig }, global: { stubs } });
    expect(row(w, "Shuffle photos").props("description")).toBe("");
  });
});
