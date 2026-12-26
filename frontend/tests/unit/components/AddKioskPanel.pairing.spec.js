// Part F: the one-time install command in Add a screen (the Raspberry Pi card).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { compileStyle, parse } from "@vue/compiler-sfc";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import AddKioskPanel from "@/components/settings/shared/AddKioskPanel.vue";
import ExternalLink from "@/components/ui/ExternalLink.vue";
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

  it("says what the Pi shows, what to compare and what to press", async () => {
    const { wrapper, store } = mountPanel();
    await flushPromises();
    expect(store.fetchSigningKey).toHaveBeenCalledTimes(1);
    const line = wrapper.get('[data-test="add-kiosk-key"]');
    expect(line.classes()).toContain("inline-note");
    // The Pi's own words, then the value alone: no full stop to compare.
    expect(line.text()).toContain("server key fingerprint");
    expect(wrapper.get('[data-test="add-kiosk-key-fingerprint"]').text()).toBe(KEY.fingerprint);
    expect(line.text()).not.toContain(`${KEY.fingerprint}.`);
    const guide = line.get(".add-kiosk__guide");
    expect(guide.text()).toBe("kiosk install guide");
    expect(guide.attributes("href")).toBe(
      "https://osterbergsimon.github.io/calvin/setup/KIOSK_INSTALL/"
    );
    // On a phone it breaks in the middle: two lines of four groups.
    expect(wrapper.findAll(".add-kiosk__key-part").map(part => part.text())).toEqual([
      "0123-4567-89ab-cdef-",
      "0123-4567-89ab-cdef",
    ]);
    expect(line.text()).toContain("If the Pi shows a different one, press Ctrl+C there");
    // A match must not be sold as proof.
    expect(line.text()).toContain("The same one doesn't prove");
    expect(wrapper.text()).not.toContain(KEY.publicKey);
    wrapper.unmount();
  });

  it.each([
    ["fails", () => Promise.reject(new Error("503"))],
    ["answers without a fingerprint", () => Promise.resolve({ alg: "ed25519" })],
  ])("says so and offers Try again when the key request %s", async (_name, answer) => {
    setActivePinia(createPinia());
    const store = useKiosksStore();
    store.newInstallCode = vi.fn(async () => READY);
    store.fetchSigningKey = vi.fn(answer);
    const wrapper = mount(AddKioskPanel, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.find('[data-test="add-kiosk-key"]').exists()).toBe(false);
    const failed = wrapper.get('[data-test="add-kiosk-key-failed"]');
    expect(failed.text()).toContain("Couldn't get this server's key, so you can't compare it yet.");
    expect(failed.classes()).toContain("inline-note--warn");
    // The command itself is unaffected.
    expect(wrapper.find('[data-test="add-kiosk-command"]').text()).toBe(READY.command);

    store.fetchSigningKey.mockImplementation(async () => KEY);
    const retry = wrapper.get('[data-test="add-kiosk-key-retry"]');
    retry.element.focus();
    await retry.trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-test="add-kiosk-key-failed"]').exists()).toBe(false);
    expect(wrapper.get('[data-test="add-kiosk-key-fingerprint"]').text()).toBe(KEY.fingerprint);
    // The button is gone: focus must not fall back to the page.
    expect(document.activeElement).toBe(wrapper.get("[data-test='add-kiosk-copy']").element);
    wrapper.unmount();
  });
});

// The components' own scoped styles, compiled as the build does, on the mounted panel.
function applyStyle(path, id) {
  const { descriptor } = parse(readFileSync(path, "utf8"));
  const style = document.createElement("style");
  style.textContent = descriptor.styles
    .map(({ content }) => compileStyle({ source: content, filename: path, id, scoped: true }).code)
    .join("\n");
  document.head.append(style);
  return style;
}

describe("Add a screen: the install guide link", () => {
  it("sits in its sentence, at the sentence's size", async () => {
    const { wrapper } = mountPanel();
    await flushPromises();
    const link = wrapper.get(".add-kiosk__guide").element;
    const styles = [
      applyStyle("src/components/ui/ExternalLink.vue", ExternalLink.__scopeId),
      applyStyle("src/components/settings/shared/AddKioskPanel.vue", AddKioskPanel.__scopeId),
    ];
    const { display, fontSize } = getComputedStyle(link);
    styles.forEach(style => style.remove());

    // The test DOM gives the winning declaration, not the resolved size.
    expect({ display, fontSize }).toEqual({ display: "inline", fontSize: "inherit" });
  });
});
