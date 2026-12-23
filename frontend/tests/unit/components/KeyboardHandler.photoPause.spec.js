/**
 * Space pauses the slideshow (calvin-b9vq).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import { useKeyboardStore } from "@/stores/keyboard";
import { useImagesStore } from "@/stores/images";

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), currentRoute: { value: { path: "/" } } }),
  useRoute: () => ({ path: "/", query: {} }),
}));

import KeyboardHandler from "@/components/KeyboardHandler.vue";

describe("KeyboardHandler photo pause", () => {
  let pinia;
  let wrapper;
  let keyboard;
  let images;
  let release;
  let pausedAtFeedback;

  beforeEach(async () => {
    pinia = createPinia();
    setActivePinia(pinia);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    keyboard = useKeyboardStore();
    keyboard.fetchMappings = vi.fn().mockResolvedValue(undefined);
    keyboard.mappings = { KEY_1: "generic_prev" };
    images = useImagesStore();
    pausedAtFeedback = [];
    release = images.registerSlideshow();
    wrapper = mount(KeyboardHandler, {
      attachTo: document.body,
      global: {
        plugins: [pinia],
        stubs: {
          NotificationSystem: {
            template: "<i />",
            methods: {
              showKeyboardFeedback() {
                pausedAtFeedback.push(images.paused);
              },
            },
          },
        },
      },
    });
    await flushPromises();
  });

  afterEach(() => {
    wrapper.unmount();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  const space = (target = window, extra = {}) => {
    const event = new KeyboardEvent("keydown", {
      code: "Space",
      key: " ",
      bubbles: true,
      cancelable: true,
      ...extra,
    });
    target.dispatchEvent(event);
    return event;
  };

  it("Space toggles pause when a saved map leaves it free, without saving anything", () => {
    expect(space().defaultPrevented).toBe(true);
    expect(images.paused).toBe(true);
    space();
    expect(images.paused).toBe(false);
    expect(keyboard.mappings).toEqual({ KEY_1: "generic_prev" });
  });

  it("shows the popup after the toggle, so it can say what happened", () => {
    space();
    space();
    expect(pausedAtFeedback).toEqual([true, false]);
  });

  it("leaves a key the person gave something else", () => {
    keyboard.mappings = { KEY_SPACE: "none" };
    space();
    expect(images.paused).toBe(false);
  });

  it("works from another key the person bound", () => {
    keyboard.mappings = { KEY_P: "photos_toggle_pause" };
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyP", key: "p" }));
    expect(images.paused).toBe(true);
  });

  it("does not flip on a held key", () => {
    space();
    space(window, { repeat: true });
    expect(images.paused).toBe(true);
  });

  it("does nothing, and lets the page have the key, when no slideshow is shown", () => {
    release();
    expect(space().defaultPrevented).toBe(false);
    expect(images.paused).toBe(false);
  });

  it("Space on a focused button presses that button", () => {
    const button = document.createElement("button");
    document.body.appendChild(button);
    expect(space(button).defaultPrevented).toBe(false);
    expect(images.paused).toBe(false);
  });

  it("leaves Space in a dialog or with the event panel open", () => {
    document.body.innerHTML += '<div role="dialog" tabindex="-1" id="d"></div>';
    expect(space(document.getElementById("d")).defaultPrevented).toBe(false);
    document.getElementById("d").remove();
    document.body.innerHTML += '<div class="event-detail-panel"></div>';
    expect(space().defaultPrevented).toBe(false);
    expect(images.paused).toBe(false);
  });

  it("sees the real control inside a shadow root", () => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = host.attachShadow({ mode: "open" });
    for (const tag of ["input", "button"]) {
      const el = root.appendChild(document.createElement(tag));
      expect(space(el, { composed: true }).defaultPrevented).toBe(false);
    }
    expect(images.paused).toBe(false);
  });

  it("ignores Space with a modifier", () => {
    for (const key of ["shiftKey", "ctrlKey", "altKey", "metaKey"]) {
      expect(space(window, { [key]: true }).defaultPrevented).toBe(false);
    }
    expect(images.paused).toBe(false);
  });

  it("swallows a held Space", () => {
    space();
    expect(space(window, { repeat: true }).defaultPrevented).toBe(true);
    expect(images.paused).toBe(true);
  });
});
