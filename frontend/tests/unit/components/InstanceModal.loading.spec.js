import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import InstanceModal from "@/components/settings/specialized/InstanceModal.vue";
import PluginFieldRenderer from "@/components/PluginFieldRenderer.vue";
import ColourField from "@/components/ui/ColourField.vue";
import { useCalendarStore } from "@/stores/calendar";
import * as pluginsApi from "@/services/pluginsApi";

vi.mock("@/services/pluginsApi", () => ({
  testPlugin: vi.fn(() => Promise.resolve({ success: true, message: "ok" })),
  updatePluginInstance: vi.fn(() => Promise.resolve({})),
  createPluginInstance: vi.fn(() => Promise.resolve({})),
}));

const plugin = {
  id: "calendar-ics",
  name: "ICS calendar",
  type: "calendar",
  instance_label: "calendar",
  instance_config_schema: {
    ical_url: {
      type: "string",
      label: "Calendar address",
      default: "",
      ui: { component: "input" },
    },
  },
};

const family = {
  id: "src-family",
  name: "Family",
  enabled: true,
  config: { ical_url: "https://example.com/family.ics" },
};
const work = {
  id: "src-work",
  name: "Work",
  enabled: true,
  config: { ical_url: "https://example.com/work.ics" },
};
const sources = [
  { id: "src-family", name: "Family", color: "#4caf50", show_time: false },
  { id: "src-work", name: "Work", color: "#9c27b0", show_time: true },
];

// calvin-zhd0: the form waits for the calendar list while it is already open.
// Each test decides when, and in which order, those answers arrive.
describe("InstanceModal while the calendar list is loading", () => {
  let store;
  let pending;

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    pending = [];
    store = useCalendarStore();
    store.sources = sources;
    store.fetchSources = vi.fn(() => new Promise(resolve => pending.push(resolve)));
  });

  const openEdit = async (instance = family) => {
    const wrapper = mount(InstanceModal, {
      props: { show: false, plugin: null, instance: null },
    });
    await wrapper.setProps({ plugin, instance, show: true });
    return wrapper;
  };
  const answer = async (order = list => list) => {
    for (const resolve of order(pending.splice(0))) {
      resolve();
      await flushPromises();
    }
  };
  const textValues = wrapper => [
    wrapper.get(".text-field__input").element.value,
    wrapper.findComponent(PluginFieldRenderer).get("input").element.value,
  ];
  const showTimes = wrapper =>
    wrapper.get('[role="switch"][aria-label="Show event times"]').attributes("aria-checked");

  it("keeps the saved values when the answers arrive in reverse order", async () => {
    const wrapper = await openEdit();
    await answer(list => list.reverse());

    expect(textValues(wrapper)).toEqual(["Family", "https://example.com/family.ics"]);
  });

  it("shows every saved value before the list has answered", async () => {
    const wrapper = await openEdit();

    expect(textValues(wrapper)).toEqual(["Family", "https://example.com/family.ics"]);
    expect(wrapper.findComponent(ColourField).props("modelValue")).toBe("#4caf50");
    expect(showTimes(wrapper)).toBe("false");
  });

  it("keeps what was typed and picked before the list answered", async () => {
    const wrapper = await openEdit();
    await wrapper.get(".text-field__input").setValue("Family & friends");
    await wrapper.findComponent(ColourField).vm.$emit("update:modelValue", "#f44336");
    await wrapper.get('[role="switch"][aria-label="Show event times"]').trigger("click");
    await answer();

    expect(textValues(wrapper)[0]).toBe("Family & friends");
    expect(wrapper.findComponent(ColourField).props("modelValue")).toBe("#f44336");
    expect(showTimes(wrapper)).toBe("true");
  });

  it("takes a fresher colour from the list when the field is untouched", async () => {
    const wrapper = await openEdit();
    store.sources = [{ ...sources[0], color: "#e91e63", show_time: true }, sources[1]];
    await answer();

    expect(wrapper.findComponent(ColourField).props("modelValue")).toBe("#e91e63");
    expect(showTimes(wrapper)).toBe("true");
  });

  it("ignores a late answer for a source that is no longer open", async () => {
    const wrapper = await openEdit();
    const late = pending.splice(0);
    await wrapper.setProps({ show: false, plugin: null, instance: null });
    await wrapper.setProps({ plugin, instance: work, show: true });
    await answer();
    for (const resolve of late) resolve();
    await flushPromises();

    expect(textValues(wrapper)).toEqual(["Work", "https://example.com/work.ics"]);
    expect(wrapper.findComponent(ColourField).props("modelValue")).toBe("#9c27b0");
  });

  it("saves the stored address and name when saved before the list answered", async () => {
    const wrapper = await openEdit();
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(pluginsApi.updatePluginInstance).toHaveBeenCalledWith(
      "src-family",
      expect.objectContaining({
        name: "Family",
        config: expect.objectContaining({ ical_url: "https://example.com/family.ics" }),
      })
    );
  });
});
