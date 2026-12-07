/**
 * calvin-9n58: a spotlight photo that failed is retried on every poll, through
 * the app's real path: ServiceViewer, vue-query and SchemaRenderer. vue-query
 * keeps the same data object when a poll answers with an identical payload.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config, flushPromises, mount } from "@vue/test-utils";
import { QueryClient, VueQueryPlugin } from "@tanstack/vue-query";
import { createPinia, setActivePinia } from "pinia";
import ServiceViewer from "@/components/service/ServiceViewer.vue";
import api from "@/services/api";

vi.mock("@/services/api", () => ({
  default: { get: vi.fn() },
  isServiceWorkerReplay: () => false,
  API_BASE_URL: "/api",
}));

const service = {
  id: "mealie-1",
  name: "Meals",
  display_schema: {
    kind: "spotlight",
    hero: { path: "$.hero", title_path: "$.name", image_id_path: "$.image" },
  },
};
const payload = { hero: { name: "Salmon", image: "salmon" } };

describe("spotlight photo retry", () => {
  // The test setup installs vue-query with its own client, and Vue ignores a
  // second install: take it out here so the polls can be driven.
  const globalPlugins = config.global.plugins;
  beforeAll(() => {
    config.global.plugins = [];
  });
  afterAll(() => {
    config.global.plugins = globalPlugins;
  });

  let client;
  beforeEach(() => {
    setActivePinia(createPinia());
    client = new QueryClient();
    // A fresh object each time, as a parsed HTTP response is.
    api.get.mockImplementation(async () => ({ data: structuredClone(payload) }));
  });

  async function poll() {
    await new Promise(resolve => setTimeout(resolve, 2));
    const calls = api.get.mock.calls.length;
    await client.refetchQueries({ queryKey: ["plugin-data"] });
    await flushPromises();
    expect(api.get.mock.calls.length).toBe(calls + 1);
  }

  async function mountViewer() {
    const w = mount(ServiceViewer, {
      props: { service },
      global: { plugins: [[VueQueryPlugin, { queryClient: client }]] },
    });
    await flushPromises();
    return w;
  }

  const img = w => w.find('[data-test="spotlight-img"]');
  const typeOnly = w => w.find(".spotlight").classes().includes("spotlight--noimage");

  it("retries on an identical poll and stays type only until the photo has loaded", async () => {
    const w = await mountViewer();
    const first = img(w).element;
    await img(w).trigger("error");
    expect(typeOnly(w)).toBe(true);

    await poll();
    // A new request (a new element), still out of sight.
    expect(img(w).exists()).toBe(true);
    expect(img(w).element).not.toBe(first);
    expect(img(w).element.style.display).toBe("none");
    expect(typeOnly(w)).toBe(true);

    await img(w).trigger("load");
    expect(img(w).element.style.display).toBe("");
    expect(typeOnly(w)).toBe(false);
    w.unmount();
  });

  it("leaves a slow retry running across polls, and retries again once it fails", async () => {
    const w = await mountViewer();
    await img(w).trigger("error");
    await poll();
    const retry = img(w).element;
    await poll();
    expect(img(w).element).toBe(retry);

    await img(w).trigger("error");
    expect(typeOnly(w)).toBe(true);
    await poll();
    expect(img(w).element).not.toBe(retry);
    w.unmount();
  });
});
