/**
 * The Test and Fetch buttons in a plugin's expanded Settings are busy only
 * while that plugin's own request runs (calvin-otdh). Mounted through
 * PluginManager because the fault was in how the flags travel down.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import PluginManager from "@/components/settings/specialized/PluginManager.vue";

const plugin = {
  id: "weather",
  name: "Weather",
  type: "service",
  enabled: true,
  common_config_schema: { location: { type: "string", description: "Location" } },
  ui_actions: [
    { id: "save", type: "save", label: "Save Settings" },
    { id: "test", type: "test", label: "Test Connection" },
    { id: "fetch", type: "fetch", label: "Fetch Now" },
  ],
};

const mountExpanded = (props = {}) =>
  mount(PluginManager, {
    props: {
      plugins: [plugin],
      instances: {},
      loading: false,
      activeTab: "all",
      expandedPlugins: { weather: true },
      ...props,
    },
  });

const buttons = wrapper =>
  wrapper
    .findAll(".plugin-actions button")
    .map(b => [b.text(), b.attributes("disabled") !== undefined]);

const idle = [
  ["Save Settings", false],
  ["Test Connection", false],
  ["Fetch Now", false],
];

describe("plugin settings action buttons", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("are idle before anything has run", () => {
    expect(buttons(mountExpanded({ testing: {}, fetching: {} }))).toEqual(idle);
  });

  it("show Testing... only while this plugin's test runs", async () => {
    const wrapper = mountExpanded({ testing: { weather: true } });
    expect(buttons(wrapper)).toEqual([idle[0], ["Testing...", true], idle[2]]);

    await wrapper.setProps({ testing: { weather: false } });
    expect(buttons(wrapper)).toEqual(idle);
  });

  it("show Fetching... only while this plugin's fetch runs", async () => {
    const wrapper = mountExpanded({ fetching: { weather: true } });
    expect(buttons(wrapper)).toEqual([idle[0], idle[1], ["Fetching...", true]]);

    await wrapper.setProps({ fetching: { weather: false } });
    expect(buttons(wrapper)).toEqual(idle);
  });

  it("ignore another plugin's test and fetch", () => {
    const wrapper = mountExpanded({ testing: { other: true }, fetching: { other: true } });
    expect(buttons(wrapper)).toEqual(idle);
  });

  it("show Saving... while this plugin saves", () => {
    const wrapper = mountExpanded({ saving: "weather" });
    expect(buttons(wrapper)[0]).toEqual(["Saving...", true]);
  });
});
