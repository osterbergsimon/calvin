/** Versions and load errors on the Installed list (calvin-nzhd.1). */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import * as pluginsApi from "@/services/pluginsApi";
import { usePlugins } from "@/composables/usePlugins";

vi.mock("@/services/pluginsApi", () => ({
  getPlugins: vi.fn(),
  getInstalledPlugins: vi.fn(),
  getPluginInstances: vi.fn(),
  getPluginConfig: vi.fn(),
}));

describe("usePlugins installed state", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    pluginsApi.getPlugins.mockResolvedValue({
      plugins: [{ id: "mealie", name: "Mealie", type: "service", enabled: true }],
    });
    pluginsApi.getInstalledPlugins.mockResolvedValue({
      plugins: [
        { id: "mealie", version: "2.1.0", needs_calvin: null, load_error: null },
        {
          id: "weather",
          name: "Weather",
          type: "service",
          version: "3.0.0",
          needs_calvin: { requires: ">=9", update_helps: true },
          load_error: "needs_calvin: >=9",
        },
      ],
    });
    pluginsApi.getPluginInstances.mockResolvedValue({ instances: [{ id: "a" }] });
    pluginsApi.getPluginConfig.mockResolvedValue({});
  });

  it("carries the installed version, so a card can compare it with the catalog", async () => {
    const { plugins, loadPlugins } = usePlugins();
    await loadPlugins();

    expect(plugins.value[0].version).toBe("2.1.0");
  });

  it("keeps a plugin that did not load apart, off, with its sources counted", async () => {
    const { plugins, unloadedPlugins, pluginInstances, loadPlugins } = usePlugins();
    await loadPlugins();

    expect(plugins.value.map(p => p.id)).toEqual(["mealie"]);
    expect(unloadedPlugins.value).toMatchObject([
      { id: "weather", enabled: false, _installed: true, version: "3.0.0" },
    ]);
    expect(unloadedPlugins.value[0].needs_calvin.requires).toBe(">=9");
    expect(pluginInstances.value.weather).toHaveLength(1);
  });
});
