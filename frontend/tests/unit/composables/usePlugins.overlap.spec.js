/**
 * Overlapping plugin loads (calvin-v1s5). Every request is a promise the test
 * holds and answers itself, so the order of answers is the test's choice.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";

vi.mock("@/utils/logger", () => ({ logError: vi.fn(), logWarn: vi.fn() }));

vi.mock("@/services/pluginsApi", () => ({
  getPlugins: vi.fn(),
  getInstalledPlugins: vi.fn(),
  getPluginInstances: vi.fn(),
  getPluginConfig: vi.fn(),
  updatePluginConfig: vi.fn(),
  startPluginInstance: vi.fn(),
  stopPluginInstance: vi.fn(),
  uninstallPlugin: vi.fn(),
}));

const held = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const mealie = (enabled = true) => ({ id: "mealie", type: "service", enabled });
const listOf = (...plugins) => ({ plugins });
const instancesOf = (...ids) => ({ instances: ids.map(id => ({ id })) });

let pluginsApi;
let api;

// Answer each request of one kind with the next queued promise, then the default.
const queue = (mock, fallback, ...answers) => {
  mock.mockReset();
  mock.mockImplementation(() => answers.shift()?.promise ?? Promise.resolve(fallback));
};

const track = promise => {
  const state = { done: false };
  promise.then(() => (state.done = true));
  return state;
};

const ids = () => api.plugins.value.map(p => p.id);
const instanceIds = () => (api.pluginInstances.value.mealie || []).map(i => i.id);

beforeEach(async () => {
  // The composable is a singleton: a fresh module gives each case fresh state.
  vi.resetModules();
  vi.clearAllMocks();
  pluginsApi = await import("@/services/pluginsApi");
  queue(pluginsApi.getPlugins, listOf(mealie()));
  queue(pluginsApi.getInstalledPlugins, { plugins: [] });
  queue(pluginsApi.getPluginInstances, instancesOf("new"));
  queue(pluginsApi.getPluginConfig, { from: "new" });
  pluginsApi.updatePluginConfig.mockResolvedValue({});
  pluginsApi.startPluginInstance.mockResolvedValue({});
  pluginsApi.stopPluginInstance.mockResolvedValue({});
  pluginsApi.uninstallPlugin.mockResolvedValue({});
  const { usePlugins } = await import("@/composables/usePlugins");
  api = usePlugins();
});

describe("overlapping loadPlugins", () => {
  it("resolves an overtaken load only when the newest has its instances", async () => {
    const listA = held();
    const instancesB = held();
    queue(pluginsApi.getPlugins, listOf(mealie()), listA);
    queue(pluginsApi.getPluginInstances, instancesOf("new"), instancesB);

    const a = track(api.loadPlugins());
    const b = track(api.loadPlugins());
    await flushPromises();
    listA.resolve(listOf(mealie()));
    await flushPromises();

    expect(a.done).toBe(false);
    expect(api.loadingPlugins.value).toBe(true);

    instancesB.resolve(instancesOf("new"));
    await flushPromises();
    expect([a.done, b.done]).toEqual([true, true]);
    expect(instanceIds()).toEqual(["new"]);
    expect(api.loadingPlugins.value).toBe(false);
  });

  it("does not wait for an overtaken load that never answers", async () => {
    queue(pluginsApi.getPlugins, listOf(mealie()), held());

    const a = track(api.loadPlugins());
    const b = track(api.loadPlugins());
    await flushPromises();

    expect([a.done, b.done]).toEqual([true, true]);
    expect(api.loadingPlugins.value).toBe(false);
  });

  it("waits for an older load still filling in when the newest fails", async () => {
    const instancesA = held();
    const listB = held();
    queue(pluginsApi.getPlugins, listOf(mealie()), { promise: listOf(mealie()) }, listB);
    queue(pluginsApi.getPluginInstances, instancesOf("new"), instancesA);

    const a = track(api.loadPlugins());
    await flushPromises();
    const b = track(api.loadPlugins());
    listB.reject(new Error("down"));
    await flushPromises();
    expect([a.done, b.done]).toEqual([false, false]);

    instancesA.resolve(instancesOf("old"));
    await flushPromises();
    expect([a.done, b.done]).toEqual([true, true]);
    expect(instanceIds()).toEqual(["old"]);
  });

  it("keeps the newer instances and configs when an older load answers late", async () => {
    const instancesA = held();
    const configA = held();
    queue(pluginsApi.getPluginInstances, instancesOf("new"), instancesA);
    queue(pluginsApi.getPluginConfig, { from: "new" }, configA);

    api.loadPlugins();
    await flushPromises();
    await api.loadPlugins();
    instancesA.resolve(instancesOf("old"));
    configA.resolve({ from: "old" });
    await flushPromises();

    expect(instanceIds()).toEqual(["new"]);
    expect(api.pluginConfigs.value.mealie).toEqual({ from: "new" });
  });

  it("keeps a good list when a newer load fails", async () => {
    await api.loadPlugins();
    pluginsApi.getPlugins.mockRejectedValue(new Error("down"));
    await api.loadPlugins();

    expect(ids()).toEqual(["mealie"]);
  });

  it("keeps good instances and configs when their refresh fails", async () => {
    await api.loadPlugins();
    pluginsApi.getPluginInstances.mockRejectedValue(new Error("down"));
    pluginsApi.getPluginConfig.mockRejectedValue(new Error("down"));
    await api.loadPlugins();

    expect(instanceIds()).toEqual(["new"]);
    expect(api.pluginConfigs.value.mealie).toEqual({ from: "new" });
  });

  it("keeps the newer list when an older load fails afterwards", async () => {
    const listA = held();
    queue(pluginsApi.getPlugins, listOf(mealie()), listA);

    api.loadPlugins();
    await api.loadPlugins();
    listA.reject(new Error("down"));
    await flushPromises();

    expect(ids()).toEqual(["mealie"]);
  });

  it("does not list an uninstalled add-on again when its refresh fails", async () => {
    const listA = held();
    const listB = held();
    queue(pluginsApi.getPlugins, listOf(), listA, listB);

    api.loadPlugins();
    const uninstall = api.uninstallPlugin("mealie");
    await flushPromises();
    listB.reject(new Error("down"));
    await flushPromises();
    listA.resolve(listOf(mealie()));
    await uninstall;
    await flushPromises();

    expect(ids()).toEqual([]);
  });

  it("drops an uninstalled add-on from the list even when its refresh fails", async () => {
    await api.loadPlugins();
    pluginsApi.getPlugins.mockRejectedValue(new Error("down"));
    await api.uninstallPlugin("mealie");

    expect(ids()).toEqual([]);
  });

  it("does not let a load started before a toggle turn the add-on off again", async () => {
    queue(pluginsApi.getPlugins, listOf(mealie(false)));
    await api.loadPlugins();
    const listA = held();
    queue(pluginsApi.getPlugins, listOf(mealie(true)), listA);

    const a = track(api.loadPlugins());
    await api.togglePlugin("mealie", true);
    listA.resolve(listOf(mealie(false)));
    await flushPromises();

    expect(api.plugins.value[0].enabled).toBe(true);
    expect(a.done).toBe(true);
  });

  it("keeps what a toggle started over a load that asked before the starts", async () => {
    await api.loadPlugins();
    const instancesB = held();
    queue(pluginsApi.getPlugins, listOf(mealie()), held());
    const toggleList = { promise: Promise.resolve(instancesOf("new")) };
    queue(pluginsApi.getPluginInstances, instancesOf("new"), toggleList, instancesB);

    api.loadPlugins();
    await api.togglePlugin("mealie", true);
    instancesB.resolve(instancesOf("old"));
    await flushPromises();

    expect(instanceIds()).toEqual(["new"]);
  });
});
