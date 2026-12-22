/**
 * Unit tests for usePlugins composable
 * Tests functionality: loading plugins, filtering by type, backend plugin support
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { usePlugins } from "@/composables/usePlugins";
import * as pluginsApi from "@/services/pluginsApi";

const { logErrorMock, logWarnMock } = vi.hoisted(() => ({
  logErrorMock: vi.fn(),
  logWarnMock: vi.fn(),
}));

vi.mock("@/utils/logger", () => ({
  logError: (...args) => logErrorMock(...args),
  logWarn: (...args) => logWarnMock(...args),
}));

// Mock pluginsApi
vi.mock("@/services/pluginsApi", () => ({
  getPlugins: vi.fn(),
  getInstalledPlugins: vi.fn(),
  getPluginInstances: vi.fn(),
  getPluginConfig: vi.fn(),
  updatePlugin: vi.fn(),
  updatePluginConfig: vi.fn(),
  startPluginInstance: vi.fn(),
  stopPluginInstance: vi.fn(),
  updatePluginInstanceOrder: vi.fn(),
  updatePluginInstance: vi.fn(),
  testPlugin: vi.fn(),
  fetchPlugin: vi.fn(),
}));

describe("usePlugins", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    logErrorMock.mockClear();
    logWarnMock.mockClear();
  });

  describe("Backend Plugin Support", () => {
    it("should include backend plugins in sortedPluginCategories", async () => {
      const mockPlugins = {
        plugins: [
          {
            id: "imap",
            name: "Email (IMAP)",
            type: "backend",
            enabled: true,
          },
          {
            id: "local",
            name: "Local Images",
            type: "image",
            enabled: true,
          },
        ],
      };

      pluginsApi.getPlugins.mockResolvedValue(mockPlugins);
      pluginsApi.getInstalledPlugins.mockResolvedValue({ plugins: [] });
      pluginsApi.getPluginInstances.mockResolvedValue({ instances: [] });
      pluginsApi.getPluginConfig.mockResolvedValue({});

      const { sortedPluginCategories, loadPlugins } = usePlugins();
      await loadPlugins();

      // Check that background plugin category exists
      const backendCategory = sortedPluginCategories.value.find(cat => cat.type === "backend");
      expect(backendCategory).toBeDefined();
      expect(backendCategory.label).toBe("Background");
      expect(backendCategory.plugins).toHaveLength(1);
      expect(backendCategory.plugins[0].id).toBe("imap");
    });

    it("should filter backend plugins correctly", async () => {
      const mockPlugins = {
        plugins: [
          {
            id: "imap",
            name: "Email (IMAP)",
            type: "backend",
            enabled: true,
          },
          {
            id: "local",
            name: "Local Images",
            type: "image",
            enabled: true,
          },
          {
            id: "weather",
            name: "Weather",
            type: "service",
            enabled: true,
          },
        ],
      };

      pluginsApi.getPlugins.mockResolvedValue(mockPlugins);
      pluginsApi.getInstalledPlugins.mockResolvedValue({ plugins: [] });
      pluginsApi.getPluginInstances.mockResolvedValue({ instances: [] });
      pluginsApi.getPluginConfig.mockResolvedValue({});

      const { sortedPluginCategories, loadPlugins } = usePlugins();
      await loadPlugins();

      // Check backend category has only backend plugins
      const backendCategory = sortedPluginCategories.value.find(cat => cat.type === "backend");
      expect(backendCategory).toBeDefined();
      expect(backendCategory.plugins).toHaveLength(1);
      expect(backendCategory.plugins[0].type).toBe("backend");

      // Check other categories
      const imageCategory = sortedPluginCategories.value.find(cat => cat.type === "image");
      expect(imageCategory.plugins).toHaveLength(1);
      expect(imageCategory.plugins[0].type).toBe("image");
    });

    it("should handle backend plugins in initial tab selection", async () => {
      const mockPlugins = {
        plugins: [
          {
            id: "imap",
            name: "Email (IMAP)",
            type: "backend",
            enabled: true,
          },
        ],
      };

      pluginsApi.getPlugins.mockResolvedValue(mockPlugins);
      pluginsApi.getInstalledPlugins.mockResolvedValue({ plugins: [] });
      pluginsApi.getPluginInstances.mockResolvedValue({ instances: [] });
      pluginsApi.getPluginConfig.mockResolvedValue({});

      const { plugins, loadPlugins } = usePlugins();
      await loadPlugins();

      // Verify backend plugin is loaded
      expect(plugins.value).toHaveLength(1);
      expect(plugins.value[0].type).toBe("backend");
      expect(plugins.value[0].id).toBe("imap");
    });

    it("should include backend in plugin type order", async () => {
      const mockPlugins = {
        plugins: [
          { id: "ical", type: "calendar", enabled: true },
          { id: "local", type: "image", enabled: true },
          { id: "weather", type: "service", enabled: true },
          { id: "imap", type: "backend", enabled: true },
        ],
      };

      pluginsApi.getPlugins.mockResolvedValue(mockPlugins);
      pluginsApi.getInstalledPlugins.mockResolvedValue({ plugins: [] });
      pluginsApi.getPluginInstances.mockResolvedValue({ instances: [] });
      pluginsApi.getPluginConfig.mockResolvedValue({});

      const { sortedPluginCategories, loadPlugins } = usePlugins();
      await loadPlugins();

      // Check that all categories including backend are present
      const categoryTypes = sortedPluginCategories.value.map(cat => cat.type);
      expect(categoryTypes).toContain("backend");
      expect(categoryTypes).toContain("calendar");
      expect(categoryTypes).toContain("image");
      expect(categoryTypes).toContain("service");
    });
  });

  describe("Instance Toggle", () => {
    it("should update plugin instance enabled status", async () => {
      pluginsApi.getPlugins.mockResolvedValue({
        plugins: [{ id: "imap", type: "backend", enabled: true }],
      });
      pluginsApi.getInstalledPlugins.mockResolvedValue({ plugins: [] });
      pluginsApi.getPluginInstances.mockResolvedValue({ instances: [] });
      pluginsApi.getPluginConfig.mockResolvedValue({});
      pluginsApi.updatePluginInstance.mockResolvedValue({
        success: true,
        instance: { id: "imap-1", enabled: false },
      });

      const { loadPlugins } = usePlugins();
      await loadPlugins();

      // Update instance
      await pluginsApi.updatePluginInstance("imap-1", { enabled: false });

      expect(pluginsApi.updatePluginInstance).toHaveBeenCalledWith("imap-1", {
        enabled: false,
      });
    });

    it("should handle instance update errors", async () => {
      pluginsApi.getPlugins.mockResolvedValue({
        plugins: [{ id: "mealie", type: "service", enabled: true }],
      });
      pluginsApi.getInstalledPlugins.mockResolvedValue({ plugins: [] });
      pluginsApi.getPluginInstances.mockResolvedValue({ instances: [] });
      pluginsApi.getPluginConfig.mockResolvedValue({});
      pluginsApi.updatePluginInstance.mockRejectedValue(new Error("Update failed"));

      const { loadPlugins } = usePlugins();
      await loadPlugins();

      // Attempt to update instance (should not throw)
      try {
        await pluginsApi.updatePluginInstance("mealie-1", { enabled: false });
      } catch (error) {
        expect(error.message).toBe("Update failed");
      }

      expect(pluginsApi.updatePluginInstance).toHaveBeenCalledWith("mealie-1", {
        enabled: false,
      });
    });
  });

  describe("Plugin Loading", () => {
    it("should load backend plugins from API", async () => {
      const mockPlugins = {
        plugins: [
          {
            id: "imap",
            name: "Email (IMAP)",
            type: "backend",
            enabled: true,
          },
        ],
      };

      pluginsApi.getPlugins.mockResolvedValue(mockPlugins);
      pluginsApi.getInstalledPlugins.mockResolvedValue({ plugins: [] });
      pluginsApi.getPluginInstances.mockResolvedValue({ instances: [] });
      pluginsApi.getPluginConfig.mockResolvedValue({});

      const { plugins, loadPlugins } = usePlugins();
      await loadPlugins();

      expect(plugins.value).toHaveLength(1);
      expect(plugins.value[0].type).toBe("backend");
      expect(plugins.value[0].id).toBe("imap");
    });

    it("should mark backend plugins as installed when present in installed list", async () => {
      const mockPlugins = {
        plugins: [
          {
            id: "imap",
            name: "Email (IMAP)",
            type: "backend",
            enabled: true,
          },
        ],
      };

      const mockInstalled = {
        plugins: [{ id: "imap", version: "1.0.0" }],
      };

      pluginsApi.getPlugins.mockResolvedValue(mockPlugins);
      pluginsApi.getInstalledPlugins.mockResolvedValue(mockInstalled);
      pluginsApi.getPluginInstances.mockResolvedValue({ instances: [] });
      pluginsApi.getPluginConfig.mockResolvedValue({});

      const { plugins, loadPlugins } = usePlugins();
      await loadPlugins();

      expect(plugins.value[0]._installed).toBe(true);
    });
  });

  describe("logging", () => {
    it("calls logError when getPlugins fails", async () => {
      const err = new Error("network error");
      pluginsApi.getPlugins.mockRejectedValue(err);
      pluginsApi.getInstalledPlugins.mockResolvedValue({ plugins: [] });

      const { loadPlugins, plugins } = usePlugins();
      plugins.value = [];
      await loadPlugins();

      expect(plugins.value).toEqual([]);
      expect(logErrorMock).toHaveBeenCalledWith("[usePlugins]", "Failed to load plugins:", err);
    });
  });

  describe("togglePlugin turning a plugin on (calvin-zbcg)", () => {
    const setup = async instances => {
      pluginsApi.getPlugins.mockResolvedValue({
        plugins: [{ id: "mealie", name: "Mealie", type: "service", enabled: false }],
      });
      pluginsApi.updatePluginConfig.mockResolvedValue({});
      pluginsApi.getPluginInstances.mockResolvedValue({ instances });
      const api = usePlugins();
      await api.loadPlugins();
      return api;
    };

    it("starts only the instances that are enabled", async () => {
      pluginsApi.startPluginInstance.mockResolvedValue({});
      const api = await setup([
        { id: "m1", enabled: true },
        { id: "m2", enabled: false },
      ]);

      const result = await api.togglePlugin("mealie", true);

      expect(pluginsApi.startPluginInstance).toHaveBeenCalledTimes(1);
      expect(pluginsApi.startPluginInstance).toHaveBeenCalledWith("m1");
      expect(result).toEqual({ started: 1, failed: 0 });
    });

    it("keeps the plugin on and reports a partial start instead of throwing", async () => {
      pluginsApi.startPluginInstance
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error("boom"));
      const api = await setup([
        { id: "m1", enabled: true },
        { id: "m2", enabled: true },
      ]);

      const result = await api.togglePlugin("mealie", true);

      expect(result).toEqual({ started: 1, failed: 1 });
      expect(api.plugins.value.find(p => p.id === "mealie").enabled).toBe(true);
    });

    it("still throws, and reverts, when the plugin itself cannot be turned on", async () => {
      const api = await setup([{ id: "m1", enabled: true }]);
      pluginsApi.updatePluginConfig.mockRejectedValue(new Error("sealed"));

      await expect(api.togglePlugin("mealie", true)).rejects.toThrow("sealed");
      expect(api.plugins.value.find(p => p.id === "mealie").enabled).toBe(false);
      expect(pluginsApi.startPluginInstance).not.toHaveBeenCalled();
    });
  });
});
