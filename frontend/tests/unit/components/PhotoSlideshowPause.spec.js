/**
 * Pausing the photo slideshow (calvin-b9vq).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";
import { mdiPause, mdiPlay } from "@mdi/js";
import api from "@/services/api";
import PhotoSlideshow from "@/components/PhotoSlideshow.vue";
import { useImagesStore } from "@/stores/images";
import { useModeStore } from "@/stores/mode";

const PHOTOS = [
  { id: "1", width: 1920, height: 1080 },
  { id: "2", width: 1920, height: 1080 },
  { id: "3", width: 1920, height: 1080 },
];

describe("PhotoSlideshow pause", () => {
  let pinia;
  let store;
  let wrappers;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    vi.useFakeTimers();
    wrappers = [];
    store = useImagesStore();
    store.images = PHOTOS;
    store.currentImage = PHOTOS[0];
    store.fetchImages = vi.fn().mockResolvedValue(undefined);
    store.fetchCurrentImage = vi.fn().mockResolvedValue(undefined);
  });

  afterEach(() => {
    wrappers.forEach(w => w.unmount());
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const render = async (props = {}) => {
    const wrapper = mount(PhotoSlideshow, {
      props: { autoRotate: true, rotationInterval: 30000, focused: true, ...props },
      global: { plugins: [pinia] },
    });
    wrappers.push(wrapper);
    await flushPromises();
    return wrapper;
  };

  const button = w => w.find('[data-action="pause"]');
  const chip = w => w.find(".photo-paused");
  const advance = async ms => {
    await vi.advanceTimersByTimeAsync(ms);
    await flushPromises();
  };

  it("has a pause button between previous and next, named for what a press does", async () => {
    const w = await render();
    const actions = w
      .findAll(".region-header-controls button")
      .map(b => b.attributes("data-action"));
    expect(actions).toEqual(["prev", "pause", "next", "expand"]);
    expect(button(w).attributes("aria-label")).toBe("Pause slideshow");
    expect(button(w).find("path").attributes("d")).toBe(mdiPause);

    await button(w).trigger("click");

    expect(button(w).attributes("aria-label")).toBe("Play slideshow");
    expect(button(w).find("path").attributes("d")).toBe(mdiPlay);
  });

  it("shows a Paused chip inside a polite live region that exists beforehand", async () => {
    const w = await render({ focused: false });
    const live = w.find('[role="status"]');
    expect(live.exists()).toBe(true);
    expect(live.text()).toBe("");

    store.togglePaused();
    await flushPromises();

    expect(live.text()).toBe("Paused");
    expect(chip(w).exists()).toBe(true);
  });

  it("keeps the chip outside the panel, so a dimmed region does not fade it", async () => {
    store.togglePaused();
    const w = await render({ focused: false, dim: true });
    expect(w.find(".focus-panel.is-dim").exists()).toBe(true);
    expect(chip(w).exists()).toBe(true);
    expect(w.find(".focus-panel .photo-paused").exists()).toBe(false);
  });

  it("no timer advances a paused photo, and play starts a full interval", async () => {
    store.nextImage = vi.fn().mockResolvedValue(undefined);
    await render();
    await advance(20000);
    store.togglePaused();
    await advance(120000);
    expect(store.nextImage).not.toHaveBeenCalled();

    store.togglePaused();
    await advance(29000);
    expect(store.nextImage).not.toHaveBeenCalled();
    await advance(2000);
    expect(store.nextImage).toHaveBeenCalledTimes(1);
  });

  it("drops an advance already on its way when pause is pressed", async () => {
    let answer;
    vi.spyOn(api, "post").mockReturnValue(new Promise(resolve => (answer = resolve)));
    await render();
    await advance(31000);
    expect(api.post).toHaveBeenCalledTimes(1);

    store.togglePaused();
    answer({ data: { image: PHOTOS[1] } });
    await flushPromises();

    expect(store.getCurrentImageForSource([]).id).toBe("1");
  });

  it("previous and next still change the photo and leave it paused", async () => {
    vi.spyOn(api, "post").mockResolvedValue({ data: { image: PHOTOS[1] } });
    await render();
    store.togglePaused();

    await store.nextImage();
    await advance(120000);

    expect(store.getCurrentImageForSource([]).id).toBe("2");
    expect(store.paused).toBe(true);
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it("stays paused when the page is left and comes back, or the region is hidden", async () => {
    store.nextImage = vi.fn().mockResolvedValue(undefined);
    const first = await render();
    store.togglePaused();
    first.unmount();
    wrappers = [];

    const again = await render();
    await again.setProps({ autoRotate: false });
    await again.setProps({ autoRotate: true });
    await again.setProps({ rotationInterval: 5000 });
    await advance(60000);

    expect(chip(again).exists()).toBe(true);
    expect(store.nextImage).not.toHaveBeenCalled();
  });

  it("fullscreen has the pause button too; the photo frame only the chip", async () => {
    const full = await render({ isFullscreen: true });
    expect(button(full).exists()).toBe(true);

    useModeStore().enterFullscreen("photos", { photoFrame: true });
    store.togglePaused();
    await flushPromises();

    expect(button(full).exists()).toBe(false);
    expect(chip(full).exists()).toBe(true);
  });

  it("names the paused fullscreen button for what a press does", async () => {
    const w = await render();
    store.togglePaused();
    await w.setProps({ isFullscreen: true });
    await flushPromises();

    expect(w.find(".fs-pause").attributes("aria-label")).toBe("Play slideshow");
  });

  it("tabs through the fullscreen buttons in the order they are drawn", async () => {
    const w = await render({ isFullscreen: true });
    const order = w.findAll(".photo-slideshow > button").map(b => b.attributes("data-action"));
    expect(order).toEqual(["pause", "exit-fullscreen"]);
  });

  it("counts as shown only while it is on screen", async () => {
    expect(store.slideshowShown).toBe(false);
    const w = await render();
    expect(store.slideshowShown).toBe(true);
    await w.setProps({ autoRotate: false });
    expect(store.slideshowShown).toBe(false);
    await w.setProps({ autoRotate: true });
    w.unmount();
    wrappers = [];
    expect(store.slideshowShown).toBe(false);
  });

  it("does not count without a photo to show, so Space stays with the page", async () => {
    store.images = [];
    store.currentImage = null;
    await render();
    expect(store.slideshowShown).toBe(false);

    store.images = PHOTOS;
    store.currentImage = PHOTOS[0];
    await flushPromises();
    expect(store.slideshowShown).toBe(true);

    store.loading = true;
    await flushPromises();
    expect(store.slideshowShown).toBe(false);
  });
});
