/** Dragging a region border while signed out asks for sign-in (calvin-nf9f). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";

vi.mock("@/composables/useKeyboardActions", () => ({
  useKeyboardActions: () => ({
    handleAction: vi.fn(),
    focusRegion: vi.fn(),
    activateScreen: vi.fn(),
  }),
}));
vi.mock("vue-router", () => ({
  useRoute: () => ({ path: "/" }),
  useRouter: () => ({ push: vi.fn() }),
}));

import api from "@/services/api";
import AdminSignInDialog from "@/components/auth/AdminSignInDialog.vue";
import Dashboard from "@/views/Dashboard.vue";
import { useAuthStore } from "@/stores/auth";
import { useConfigStore } from "@/stores/config";

// The shared client's own 401 handling, captured before the setup clears mocks.
const onRejected = api.interceptors.response.use.mock.calls[0][1];

const SCREENS = {
  version: 2,
  activeScreenId: "home",
  screens: [
    {
      id: "home",
      name: "Home",
      activeRegionId: "r1",
      layout: {
        regions: [
          { id: "r1", kind: "calendar", instanceIds: [], size: 50 },
          { id: "r2", kind: "photos", instanceIds: [], size: 50 },
        ],
      },
    },
  ],
};

const pointer = (type, clientX) =>
  Object.assign(new Event(type, { bubbles: true }), { clientX, clientY: 0 });

describe("Dashboard border drag without a sign-in", () => {
  let store;
  let auth;
  let answerConfigPost;

  beforeEach(() => {
    setActivePinia(createPinia());
    store = useConfigStore();
    auth = useAuthStore();
    store.setDashboardScreens(SCREENS);
    store.regionsLocked = false;
    store.fetchConfig = vi.fn().mockResolvedValue({});
    api.post.mockImplementation(url => {
      if (url !== "/config") return Promise.resolve({ data: { authenticated: true } });
      return new Promise((resolve, reject) => {
        answerConfigPost = () =>
          onRejected({
            response: { status: 401, data: { detail: { code: "admin_required" } }, headers: {} },
            config: { url },
          }).catch(reject);
      });
    });
    api.get.mockImplementation(url =>
      Promise.resolve({
        data: url === "/auth/status" ? { configured: true, authenticated: true } : {},
      })
    );
  });

  const configPosts = () => api.post.mock.calls.filter(([url]) => url === "/config");

  it("opens the dialog, puts the sizes back and does not send again", async () => {
    const global = {
      stubs: {
        teleport: true,
        DashboardRegion: { template: "<div />" },
        ClockBarHorizontal: true,
        ClockBarVertical: true,
        MinimalUIOverlay: true,
        LoadingLight: true,
        LayoutManager: { template: "<div><slot /></div>" },
      },
    };
    const dialog = mount(AdminSignInDialog, { global });
    const wrapper = mount(Dashboard, { global });
    await flushPromises();
    const border = () => wrapper.find(".region-resizer").element.style.left;
    expect(border()).toBe("50%");
    expect(dialog.text()).not.toContain("Sign in to continue");

    wrapper.find(".dashboard-view").element.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      width: 1000,
      height: 1000,
    });
    wrapper.find(".region-resizer").element.dispatchEvent(pointer("pointerdown", 500));
    window.dispatchEvent(pointer("pointermove", 400));
    window.dispatchEvent(pointer("pointerup", 400));
    await flushPromises();
    expect(border()).toBe("40%");
    expect(configPosts().map(([, body]) => body)).toEqual([
      {
        dashboardScreensChange: {
          regionSizes: { screenId: "home", sizes: { r1: 40, r2: 60 } },
        },
      },
    ]);

    await answerConfigPost();
    await flushPromises();
    expect(auth.dialog.open).toBe(true);
    expect(dialog.text()).toContain("Sign in to continue");
    expect(border()).toBe("50%");
    expect(store.dashboardScreens.screens[0].layout.regions.map(r => r.size)).toEqual([50, 50]);

    await auth.login("a password");
    await flushPromises();
    expect(auth.authenticated).toBe(true);
    expect(configPosts()).toHaveLength(1);
    wrapper.unmount();
    dialog.unmount();
  });
});
