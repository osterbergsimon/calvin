import { onBeforeUnmount, watch } from "vue";
import { fitClockBar } from "../utils/clockBarFitDom";

/**
 * Keeps one clock bar fitted (CLV-514). Anything that can change the room a
 * tile has is a change inside the bar (a tile, its data, a part, a size, the
 * clock) or to the bar's own box, so the bar as a whole is watched and refitted
 * from scratch. A pass gives the same answer for the same bar, and its own
 * changes are discarded from the observer, so it cannot feed itself.
 *
 * `onChange` gets the tiles that are not drawn whole, each time that changes.
 */
export function useClockBarFit(rootRef, onChange = () => {}) {
  let observer = null;
  let sizes = null;
  let frame = 0;
  let last = null;
  let root = null;

  const run = () => {
    if (!root) return;
    const result = fitClockBar(root);
    observer?.takeRecords();
    if (!result) return;
    const key = JSON.stringify(result);
    if (key === last) return;
    last = key;
    onChange(result);
  };

  // A resize is reported mid-layout; fit on the next frame instead.
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      run();
    });
  };

  const stop = () => {
    observer?.disconnect();
    sizes?.disconnect();
    observer = null;
    sizes = null;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    root?.removeEventListener("transitionend", schedule);
    document.fonts?.removeEventListener?.("loadingdone", schedule);
    root = null;
  };

  const start = element => {
    stop();
    if (!element) return;
    root = element;
    if (typeof MutationObserver !== "undefined") {
      // Runs before the browser paints the change.
      observer = new MutationObserver(run);
      observer.observe(root, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["class", "style"],
      });
    }
    if (typeof ResizeObserver !== "undefined") {
      sizes = new ResizeObserver(schedule);
      sizes.observe(root);
    }
    root.addEventListener("transitionend", schedule);
    document.fonts?.addEventListener?.("loadingdone", schedule);
    document.fonts?.ready?.then(schedule);
    run();
  };

  watch(rootRef, start, { flush: "post" });
  onBeforeUnmount(stop);
}
