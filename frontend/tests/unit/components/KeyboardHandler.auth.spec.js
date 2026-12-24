import { describe, it, expect, vi, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import api from "@/services/api";
import { useNotificationsStore } from "@/stores/notifications";
import { useConfigStore } from "@/stores/config";

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), currentRoute: { value: { path: "/" } } }),
  useRoute: () => ({ path: "/", query: {} }),
}));

import KeyboardHandler from "@/components/KeyboardHandler.vue";

function press(code, repeat = false) {
  window.dispatchEvent(new KeyboardEvent("keydown", { code, key: code, repeat }));
}

function release(code) {
  window.dispatchEvent(new KeyboardEvent("keyup", { code, key: code }));
}

function stubComboConfig(duration = 1000) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        rebootComboKey1: "KEY_1",
        rebootComboKey2: "KEY_7",
        rebootComboDuration: duration,
      }),
    })
  );
}

async function mountCombo(duration = 1000) {
  vi.useFakeTimers();
  stubComboConfig(duration);
  const wrapper = mount(KeyboardHandler, {
    global: { stubs: { NotificationSystem: true } },
  });
  await flushPromises();
  return wrapper;
}

describe("KeyboardHandler reboot combo (CLV-9 §7)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("posts the reboot through the shared api client so a 401 reaches the interceptor", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          rebootComboKey1: "KEY_1",
          rebootComboKey2: "KEY_7",
          rebootComboDuration: 1,
        }),
      })
    );

    const wrapper = mount(KeyboardHandler, {
      global: { stubs: { NotificationSystem: true } },
    });
    await flushPromises();

    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(300);
    await flushPromises();

    expect(api.post).toHaveBeenCalledWith("/system/reboot");

    release("Digit1");
    release("Digit7");
    wrapper.unmount();
  });

  it("does not announce a reboot when the 401 opened the sign-in dialog", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          rebootComboKey1: "KEY_1",
          rebootComboKey2: "KEY_7",
          rebootComboDuration: 1,
        }),
      })
    );
    const rejected = Object.assign(new Error("unauthorized"), { adminRequired: true });
    api.post.mockRejectedValueOnce(rejected);

    const notifications = useNotificationsStore();
    const wrapper = mount(KeyboardHandler, {
      global: { stubs: { NotificationSystem: true } },
    });
    await flushPromises();

    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(300);
    await flushPromises();

    expect(notifications.items.some(item => item.message.includes("rebooting"))).toBe(false);

    release("Digit1");
    release("Digit7");
    wrapper.unmount();
  });

  it("arms one timeout only while both keys are held and cancels on release", async () => {
    vi.useFakeTimers();
    api.post.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          rebootComboKey1: "KEY_1",
          rebootComboKey2: "KEY_7",
          rebootComboDuration: 1000,
        }),
      })
    );
    const intervalSpy = vi.spyOn(globalThis, "setInterval");

    const wrapper = mount(KeyboardHandler, {
      global: { stubs: { NotificationSystem: true } },
    });
    await flushPromises();
    expect(intervalSpy.mock.calls.map(call => call[1])).not.toContain(100);

    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(999);
    await flushPromises();
    expect(api.post).not.toHaveBeenCalled();

    release("Digit1");
    vi.advanceTimersByTime(5000);
    await flushPromises();
    expect(api.post).not.toHaveBeenCalled();

    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(1000);
    await flushPromises();
    expect(api.post).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(5000);
    await flushPromises();
    expect(api.post).toHaveBeenCalledTimes(1);

    release("Digit1");
    release("Digit7");
    intervalSpy.mockRestore();
    wrapper.unmount();
  });

  it("fires exactly once when repeats keep arriving after the hold", async () => {
    const wrapper = await mountCombo(1000);
    api.post.mockClear();

    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(1000);
    await flushPromises();
    expect(api.post).toHaveBeenCalledTimes(1);

    // Keep both keys "held" with repeat keydowns over 3x the duration. Repeats
    // are ignored and the fired latch prevents another arm.
    for (let elapsed = 0; elapsed < 3000; elapsed += 250) {
      press("Digit1", true);
      press("Digit7", true);
      vi.advanceTimersByTime(250);
      await flushPromises();
    }
    expect(api.post).toHaveBeenCalledTimes(1);

    // Releasing both clears the latch; a fresh full hold fires again.
    release("Digit1");
    release("Digit7");
    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(1000);
    await flushPromises();
    expect(api.post).toHaveBeenCalledTimes(2);

    release("Digit1");
    release("Digit7");
    wrapper.unmount();
  });

  it("does not fire when one key is released before the duration", async () => {
    const wrapper = await mountCombo(1000);
    api.post.mockClear();

    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(900);
    release("Digit7");
    vi.advanceTimersByTime(5000);
    await flushPromises();

    expect(api.post).not.toHaveBeenCalled();
    release("Digit1");
    wrapper.unmount();
  });

  it("a repeat event alone never arms the combo", async () => {
    const wrapper = await mountCombo(1000);
    api.post.mockClear();

    press("Digit1", true);
    press("Digit7", true);
    vi.advanceTimersByTime(5000);
    await flushPromises();

    expect(api.post).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("cancels a held combo on window blur", async () => {
    const wrapper = await mountCombo(1000);
    api.post.mockClear();

    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(500);
    window.dispatchEvent(new Event("blur"));
    vi.advanceTimersByTime(5000);
    await flushPromises();

    expect(api.post).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("cancels a held combo when the document becomes hidden", async () => {
    const original = Object.getOwnPropertyDescriptor(document, "visibilityState");
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    try {
      const wrapper = await mountCombo(1000);
      api.post.mockClear();

      press("Digit1");
      press("Digit7");
      vi.advanceTimersByTime(500);
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(5000);
      await flushPromises();

      expect(api.post).not.toHaveBeenCalled();
      wrapper.unmount();
    } finally {
      if (original) Object.defineProperty(document, "visibilityState", original);
      else delete document.visibilityState;
    }
  });

  it("cancels a held combo on pagehide", async () => {
    const wrapper = await mountCombo(1000);
    api.post.mockClear();

    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(500);
    window.dispatchEvent(new Event("pagehide"));
    vi.advanceTimersByTime(5000);
    await flushPromises();

    expect(api.post).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("cancels an armed combo when the hold duration changes", async () => {
    vi.useFakeTimers();
    const configStore = useConfigStore();
    configStore.configPollInterval = 1; // poll every 1 s under fake timers
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          rebootComboKey1: "KEY_1",
          rebootComboKey2: "KEY_7",
          rebootComboDuration: 10000,
        }),
      })
      .mockResolvedValue({
        ok: true,
        json: async () => ({
          rebootComboKey1: "KEY_1",
          rebootComboKey2: "KEY_7",
          rebootComboDuration: 5000,
        }),
      });
    vi.stubGlobal("fetch", fetchMock);
    const wrapper = mount(KeyboardHandler, {
      global: { stubs: { NotificationSystem: true } },
    });
    await flushPromises();
    api.post.mockClear();

    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(1000); // poll applies the new duration, cancelling
    await flushPromises();
    vi.advanceTimersByTime(10000);
    await flushPromises();
    expect(api.post).not.toHaveBeenCalled();

    release("Digit1");
    release("Digit7");
    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(5000);
    await flushPromises();
    expect(api.post).toHaveBeenCalledTimes(1);

    release("Digit1");
    release("Digit7");
    wrapper.unmount();
  });

  it("surfaces the server's reason when the host refuses the reboot", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          rebootComboKey1: "KEY_1",
          rebootComboKey2: "KEY_7",
          rebootComboDuration: 1,
        }),
      })
    );
    const message = "Calvin does not own this machine.";
    api.post.mockRejectedValueOnce({
      response: {
        status: 409,
        data: { detail: { code: "host_control_disabled", message } },
      },
      config: { url: "/system/reboot" },
    });

    const notifications = useNotificationsStore();
    const wrapper = mount(KeyboardHandler, {
      global: { stubs: { NotificationSystem: true } },
    });
    await flushPromises();

    press("Digit1");
    press("Digit7");
    vi.advanceTimersByTime(300);
    await flushPromises();

    expect(notifications.items.map(item => item.message)).toContain(message);
    expect(notifications.items.some(item => item.message.includes("rebooting"))).toBe(false);

    release("Digit1");
    release("Digit7");
    wrapper.unmount();
  });
});

describe("KeyboardHandler leaves native activation to opted-in buttons (calvin-5f30)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not swallow Enter or Space on a data-native-activation control, even when mapped", async () => {
    const { useKeyboardStore } = await import("@/stores/keyboard");
    stubComboConfig();
    const wrapper = mount(KeyboardHandler, {
      global: {
        stubs: {
          NotificationSystem: { template: "<div />", methods: { showKeyboardFeedback() {} } },
        },
      },
    });
    await flushPromises();
    const store = useKeyboardStore();
    store.mappings = { KEY_ENTER: "calendar_next", KEY_SPACE: "calendar_next" };
    const button = document.createElement("button");
    button.setAttribute("data-native-activation", "");
    document.body.appendChild(button);
    const plain = document.createElement("div");
    document.body.appendChild(plain);
    for (const [code, target, prevented] of [
      ["Enter", button, false],
      ["Space", button, false],
      ["Enter", plain, true],
    ]) {
      const ev = new KeyboardEvent("keydown", { code, key: code, bubbles: true, cancelable: true });
      target.dispatchEvent(ev);
      await flushPromises();
      expect(ev.defaultPrevented).toBe(prevented);
      window.dispatchEvent(new KeyboardEvent("keyup", { code, key: code }));
    }
    button.remove();
    plain.remove();
    wrapper.unmount();
  });
});

describe("KeyboardHandler leaves the scroll keys to a focused list (calvin-p2g5)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("runs no mapped action for them there, and still does everywhere else", async () => {
    const { useKeyboardStore } = await import("@/stores/keyboard");
    stubComboConfig();
    const showKeyboardFeedback = vi.fn();
    const wrapper = mount(KeyboardHandler, {
      global: {
        stubs: {
          NotificationSystem: { template: "<div />", methods: { showKeyboardFeedback } },
        },
      },
    });
    await flushPromises();
    useKeyboardStore().mappings = { KEY_DOWN: "calendar_next", KEY_RIGHT: "calendar_next" };
    const list = document.body.appendChild(document.createElement("div"));
    list.setAttribute("data-scroll-keys", "");
    const plain = document.body.appendChild(document.createElement("div"));
    for (const [code, target, acted] of [
      ["ArrowDown", list, false],
      ["ArrowRight", list, true],
      ["ArrowDown", plain, true],
    ]) {
      showKeyboardFeedback.mockClear();
      target.dispatchEvent(
        new KeyboardEvent("keydown", { code, key: code, bubbles: true, cancelable: true })
      );
      await flushPromises();
      expect(showKeyboardFeedback, `${code}`).toHaveBeenCalledTimes(acted ? 1 : 0);
      release(code);
    }
    list.remove();
    plain.remove();
    wrapper.unmount();
  });
});

// calvin-5f30: the opt-out sits after capture mode and the combo tracking.
describe("KeyboardHandler opt-out does not hide keys from capture or the combo", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const enterOn = (target, type = "keydown") =>
    target.dispatchEvent(
      new KeyboardEvent(type, { code: "Enter", key: "Enter", bubbles: true, cancelable: true })
    );

  it("lets a settings remap capture Enter from an opted-in control", async () => {
    const { useKeyboardStore } = await import("@/stores/keyboard");
    const wrapper = await mountCombo();
    const store = useKeyboardStore();
    store.captureActive = true;
    const handled = vi.spyOn(store, "handleCaptureKey").mockImplementation(() => {});
    const button = document.body.appendChild(document.createElement("button"));
    button.setAttribute("data-native-activation", "");
    enterOn(button);
    expect(handled).toHaveBeenCalledWith("KEY_ENTER");
    store.captureActive = false;
    button.remove();
    wrapper.unmount();
  });

  it("counts Enter on an opted-in control towards the reboot combo", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({});
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          rebootComboKey1: "KEY_ENTER",
          rebootComboKey2: "KEY_7",
          rebootComboDuration: 1000,
        }),
      })
    );
    const wrapper = mount(KeyboardHandler, { global: { stubs: { NotificationSystem: true } } });
    await flushPromises();
    const button = document.body.appendChild(document.createElement("button"));
    button.setAttribute("data-native-activation", "");
    enterOn(button);
    press("Digit7");
    await vi.advanceTimersByTimeAsync(1100);
    expect(post).toHaveBeenCalledWith("/system/reboot");
    enterOn(button, "keyup");
    release("Digit7");
    button.remove();
    wrapper.unmount();
    post.mockRestore();
  });
});
