import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import PluginFieldRenderer from "@/components/PluginFieldRenderer.vue";
import InstanceModal from "@/components/settings/specialized/InstanceModal.vue";
import * as pluginsApi from "@/services/pluginsApi";

// Secrets are never sent to the frontend (audit S4): the instance carries ""
// plus has_value, and the form must say a value is saved without showing it.
vi.mock("@/services/pluginsApi", () => ({
  testPlugin: vi.fn(() => Promise.resolve({ success: true, message: "ok" })),
  updatePluginInstance: vi.fn(() => Promise.resolve({})),
  createPluginInstance: vi.fn(() => Promise.resolve({})),
}));

const plugin = {
  id: "mealie",
  name: "Mealie",
  type: "service",
  ui_actions: [{ type: "test" }],
  instance_config_schema: {
    url: { type: "string", default: "" },
    api_key: { type: "password", default: "", ui: { component: "password" } },
    pin: { type: "password", default: "" },
  },
};

const instance = {
  id: "mealie-1",
  name: "Kitchen",
  enabled: true,
  config: { url: "http://mealie.local", api_key: "", pin: "" },
  has_value: { api_key: true, pin: true },
};

const mountModal = async (pluginProp = plugin, instanceProp = instance) => {
  // Mount empty then open, as the settings page does: the component's
  // immediate watchers run before initializeForm is defined.
  const wrapper = mount(InstanceModal, {
    props: { show: false, plugin: null, instance: null },
  });
  await wrapper.setProps({ plugin: pluginProp, instance: instanceProp, show: true });
  await flushPromises();
  return wrapper;
};

describe("InstanceModal secret fields", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
  });

  it("shows a saved-secret placeholder instead of a value", async () => {
    const wrapper = await mountModal();

    const inputs = wrapper.findAll('input[type="password"]');
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      expect(input.element.value).toBe("");
      expect(input.attributes("placeholder")).toMatch(/saved/i);
    }
  });

  it("tests the connection against the edited instance so stored secrets are used", async () => {
    const wrapper = await mountModal();

    const testButton = wrapper.findAll("button").find(b => b.text().includes("Test connection"));
    await testButton.trigger("click");
    await flushPromises();

    expect(pluginsApi.testPlugin).toHaveBeenCalledWith(
      "mealie",
      expect.objectContaining({ api_key: "" }),
      "mealie-1"
    );
  });

  // The API blanks a secret whatever its type, so a number or boolean field can
  // arrive as "" with has_value set.
  const typedPlugin = {
    ...plugin,
    instance_config_schema: {
      password: { type: "integer", default: 3, ui: { component: "number" } },
      token: { type: "number", ui: { component: "number" } },
      secret: { type: "boolean", default: true },
      count: { type: "integer", default: 5, ui: { component: "number" } },
      ratio: { type: "number", ui: { component: "number" } },
      active: { type: "boolean", default: true },
    },
  };
  const typedInstance = {
    ...instance,
    config: { password: "", token: "", secret: "", count: 7, ratio: 1.5, active: true },
    has_value: { password: true, token: true, secret: true },
  };

  const saveTyped = async (edit = async () => {}, instanceOverride = typedInstance) => {
    const wrapper = await mountModal(typedPlugin, instanceOverride);
    await edit(key =>
      wrapper.findAllComponents(PluginFieldRenderer).find(f => f.props("fieldKey") === key)
    );
    await wrapper.get("#instance-form").trigger("submit");
    await flushPromises();
    return pluginsApi.updatePluginInstance.mock.calls[0][1].config;
  };

  it("sends a blank saved secret as blank whatever its type", async () => {
    const config = await saveTyped();

    expect(config).toMatchObject({ password: "", token: "", secret: "" });
    expect(config).toMatchObject({ count: 7, ratio: 1.5, active: true });
  });

  it("sends a new value for a saved number or boolean secret", async () => {
    const config = await saveTyped(async field => {
      await field("password").get("input").setValue("0");
      await field("secret").get('[role="switch"]').trigger("click");
    });

    expect(config.password).toBe(0);
    expect(config.secret).toBe(true);
    expect(config.token).toBe("");
  });

  it("still clears a normal number to its default and turns a boolean off", async () => {
    const config = await saveTyped(async field => {
      await field("count").get("input").setValue("");
      await field("ratio").get("input").setValue("");
      await field("active").get('[role="switch"]').trigger("click");
    });

    expect(config).toMatchObject({ count: 5, ratio: 0, active: false });
  });

  it("uses the default for a blank secret that has no saved value", async () => {
    const config = await saveTyped(undefined, { ...typedInstance, has_value: {} });

    expect(config).toMatchObject({ password: 3, token: 0, secret: false });
  });
});
