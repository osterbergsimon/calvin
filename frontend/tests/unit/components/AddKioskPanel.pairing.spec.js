// Part F: the one-time install command in Add a screen (the Raspberry Pi card).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import AddKioskPanel from "@/components/settings/shared/AddKioskPanel.vue";
import { useKiosksStore } from "@/stores/kiosks";

vi.mock("@/utils/serverUrl", () => ({
  resolveServerUrl: vi.fn(async () => "http://calvin.local:8000"),
}));

const READY = {
  code: "clv_pair_abc",
  expiresAt: new Date(Date.now() + 30 * 60000).toISOString(),
  command:
    "curl -fsSL 'http://calvin.local:8000/api/kiosks/install.sh?pair=clv_pair_abc' | sudo bash",
};

const KEY = {
  alg: "ed25519",
  publicKey: "ab".repeat(32),
  fingerprint: "0123-4567-89ab-cdef-0123-4567-89ab-cdef",
};

function mountPanel(props = {}) {
  setActivePinia(createPinia());
  const store = useKiosksStore();
  store.newInstallCode = vi.fn(async () => READY);
  store.fetchSigningKey = vi.fn(async () => KEY);
  const wrapper = mount(AddKioskPanel, {
    props: { timeFormat: "24h", timezone: null, ...props },
    attachTo: document.body,
  });
  return { wrapper, store };
}

beforeEach(() => {
  vi.useRealTimers();
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: vi.fn(async () => {}) },
    configurable: true,
  });
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Add a screen: the one-time install code", () => {
  it("asks for a code when the panel opens and shows its command", async () => {
    const { wrapper, store } = mountPanel();
    expect(wrapper.get("[data-test='add-kiosk-command']").text()).toBe("Getting a one-time code…");
    expect(wrapper.get("[data-test='add-kiosk-copy']").attributes("disabled")).toBeDefined();
    await flushPromises();
    expect(store.newInstallCode).toHaveBeenCalledTimes(1);
    expect(wrapper.get("[data-test='add-kiosk-command']").text()).toBe(READY.command);
    const note = wrapper.get("[data-test='add-kiosk-code-note']");
    expect(note.text()).toContain("This command works once, for 30 minutes (until ");
    expect(note.text()).toContain("New code");
  });

  it("makes a new code and resets Copy", async () => {
    const { wrapper, store } = mountPanel();
    await flushPromises();
    await wrapper.get("[data-test='add-kiosk-copy']").trigger("click");
    expect(wrapper.get("[data-test='add-kiosk-copy']").text()).toBe("Copied");
    store.newInstallCode.mockResolvedValue({ ...READY, command: "curl new-command" });
    await wrapper.get("[data-test='install-new-code']").trigger("click");
    await flushPromises();
    expect(store.newInstallCode).toHaveBeenCalledTimes(2);
    expect(wrapper.get("[data-test='add-kiosk-copy']").text()).toBe("Copy");
    expect(wrapper.get("[data-test='add-kiosk-command']").text()).toBe("curl new-command");
  });

  it("says the code has run out once expiresAt passes", async () => {
    vi.useFakeTimers();
    const { wrapper, store } = mountPanel();
    store.newInstallCode.mockResolvedValue({
      ...READY,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    await flushPromises();
    expect(wrapper.get("[data-test='add-kiosk-code-note']").text()).not.toContain("run out");
    await vi.advanceTimersByTimeAsync(61000);
    const note = wrapper.get("[data-test='add-kiosk-code-note']");
    expect(note.text()).toContain(
      "This code has run out. Get a new one before you run the command."
    );
    expect(wrapper.get("[data-test='add-kiosk-command']").text()).toBe(READY.command);
    // The command still carries the dead code, so Copy would hand out a code
    // that cannot work: wait for New code instead (PR #387 review).
    expect(wrapper.get("[data-test='add-kiosk-copy']").attributes("disabled")).toBeDefined();
  });

  it("falls back to today's plain command when the code cannot be made", async () => {
    const { wrapper, store } = mountPanel();
    store.newInstallCode.mockRejectedValue({ response: { status: 500, data: {} } });
    await flushPromises();
    expect(wrapper.get("[data-test='add-kiosk-command']").text()).toBe(
      "curl -fsSL http://calvin.local:8000/api/kiosks/install.sh | sudo bash"
    );
    const note = wrapper.get("[data-test='add-kiosk-code-note']");
    expect(note.text()).toContain(
      "Couldn't get a one-time code. This command still works: the screen then shows a code to type in Pair a screen."
    );
    expect(note.text()).toContain("Try again");
  });

  it("asks an admin to sign in when the server refuses", async () => {
    const { wrapper, store } = mountPanel();
    store.newInstallCode.mockRejectedValue({ response: { status: 403, data: {} } });
    await flushPromises();
    const note = wrapper.get("[data-test='add-kiosk-code-note']");
    expect(note.text()).toBe("You need to sign in as admin to make a one-time code.");
    expect(wrapper.find("[data-test='install-new-code']").exists()).toBe(false);
  });

  it("keeps focus somewhere real when New code is refused", async () => {
    const { wrapper, store } = mountPanel();
    await flushPromises();
    store.newInstallCode.mockRejectedValue({ response: { status: 403, data: {} } });
    const link = wrapper.get("[data-test='install-new-code']");
    link.element.focus();
    await link.trigger("click");
    await flushPromises();
    // The note has no action in this state, so focus lands on Copy instead of
    // falling back to the page (PR #387 review, optional nit).
    expect(document.activeElement).toBe(wrapper.get("[data-test='add-kiosk-copy']").element);
  });

  it("adds the pairing sentence to the browser card", async () => {
    const { wrapper } = mountPanel();
    await flushPromises();
    expect(wrapper.text()).toContain(
      "A few minutes later it shows a code at the bottom: type it in Pair a screen."
    );
  });

  it("shows the server key's fingerprint beside the install command", async () => {
    const { wrapper, store } = mountPanel();
    await flushPromises();
    expect(store.fetchSigningKey).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-test="add-kiosk-key-fingerprint"]').text()).toBe(KEY.fingerprint);
    expect(wrapper.find('[data-test="add-kiosk-key"]').text()).toContain(
      "the installer shows this server's key"
    );
    // The full public key is not what a person compares; only the fingerprint shows.
    expect(wrapper.text()).not.toContain(KEY.publicKey);
    wrapper.unmount();
  });

  it("leaves the key line out when the server cannot give the key", async () => {
    setActivePinia(createPinia());
    const store = useKiosksStore();
    store.newInstallCode = vi.fn(async () => READY);
    store.fetchSigningKey = vi.fn(async () => {
      throw new Error("503");
    });
    const wrapper = mount(AddKioskPanel, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('[data-test="add-kiosk-key"]').exists()).toBe(false);
    // The command itself is unaffected.
    expect(wrapper.find('[data-test="add-kiosk-command"]').text()).toBe(READY.command);
    wrapper.unmount();
  });

  it("ignores an answer without a fingerprint", async () => {
    setActivePinia(createPinia());
    const store = useKiosksStore();
    store.newInstallCode = vi.fn(async () => READY);
    store.fetchSigningKey = vi.fn(async () => ({ alg: "ed25519" }));
    const wrapper = mount(AddKioskPanel, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('[data-test="add-kiosk-key"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
