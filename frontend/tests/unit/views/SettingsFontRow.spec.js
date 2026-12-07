// calvin-uodz: the Font row shows the household Font, through the real Settings
// load path (api -> useConfigForm -> Screens), not a hand-made config prop.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";

const route = vi.hoisted(() => ({ query: {}, path: "/settings" }));
vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/utils/serverUrl", () => ({
  resolveServerUrl: vi.fn(() => Promise.resolve("http://192.0.2.20:8000")),
  settingsLink: base => `${base}/settings`,
}));

import Settings from "@/views/Settings.vue";
import api from "@/services/api";
import { useAuthStore } from "@/stores/auth";
import { SETTINGS_CATEGORY_STORAGE_KEY } from "@/components/settings/settingsRegistry";

const KIOSK = { id: "hall", hostname: "hall-pi", overrides: {} };

const serve = config =>
  api.get.mockImplementation(url => {
    if (url === "/auth/status") {
      return Promise.resolve({ data: { configured: true, authenticated: true } });
    }
    if (url === "/config") return Promise.resolve({ data: config });
    if (url === "/kiosks") return Promise.resolve({ data: { kiosks: [KIOSK] } });
    return Promise.resolve({ data: {} });
  });

const openScreens = async () => {
  route.query = {};
  sessionStorage.setItem(SETTINGS_CATEGORY_STORAGE_KEY, "screens");
  const wrapper = mount(Settings, {
    global: { stubs: { SettingsSearch: true, CategoryRail: true } },
    attachTo: document.body,
  });
  await vi.dynamicImportSettled();
  await flushPromises();
  await vi.waitFor(() => expect(wrapper.find('[data-test="screen-card"]').exists()).toBe(true));
  return wrapper;
};

// The Look section's Font control, as the user reads it.
const shownFont = async (wrapper, card) => {
  await wrapper.find(`[data-test="${card}"]`).trigger("click");
  await flushPromises();
  const row = wrapper
    .findAll("#section-screen-look .setting-row")
    .find(candidate => candidate.text().startsWith("Font"));
  return row.find(".pill__label").text();
};

describe("Settings Font row", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useAuthStore().applyStatus({ configured: true, authenticated: true });
    sessionStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it.each([
    ["the Default screen", "screen-default-card"],
    ["a screen that follows Default", "screen-card"],
  ])("shows the household Font on %s", async (_, card) => {
    serve({ typeTheme: "station" });
    const wrapper = await openScreens();
    expect(await shownFont(wrapper, card)).toBe("Station");
    wrapper.unmount();
  });
});
