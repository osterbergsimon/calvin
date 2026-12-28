import { onBeforeUnmount, watch } from "vue";
import { fitClockBar } from "../utils/clockBarFitDom";

// Where a change can alter what a tile needs.
const TILES = ".status--row, .plugin-statusbar-items";
// Every part of a bar: a chip in the editor, the part itself in the live bar.
const PARTS =
  "[data-drop-zone] > *, .clock-bar-time-stack > *, .clock-bar-chip > *, [data-tile-scroll] > *";

/**
 * Keeps one clock bar fitted (CLV-514). A fit is needed when a tile changes
 * (its data, its size, the set of tiles), when something is added to or taken
 * from the bar, or when a part's box or the bar's own changes size. A new text
 * in a fixed part of the same size is none of those, so a ticking clock costs
 * nothing. Each fit starts from scratch and gives the same answer for the same
 * bar (known fault: a top or bottom bar in WebKit with reduced motion,
 * calvin-ezi9), and its own changes are discarded from the observer, so it
 * cannot feed itself.
 *
 * `onChange` gets the tiles that are not drawn whole (on a side bar, those out
 * of view until its list is scrolled), each time that changes.
 */
export function useClockBarFit(rootRef, onChange = () => {}) {
  let observer = null;
  let sizes = null;
  // A box is watched once: observing it again would report it again.
  let watched = new WeakSet();
  let last = null;
  let root = null;

  const watchSizes = () => {
    if (!sizes) return;
    for (const element of [root, ...root.querySelectorAll(PARTS)]) {
      if (watched.has(element)) continue;
      watched.add(element);
      sizes.observe(element, { box: "border-box" });
    }
  };

  const run = () => {
    if (!root) return;
    watchSizes();
    const result = fitClockBar(root);
    observer?.takeRecords();
    if (!result) return;
    const key = JSON.stringify(result);
    if (key === last) return;
    last = key;
    onChange(result);
  };

  const matters = ({ type, target, addedNodes, removedNodes }) => {
    const element = target.nodeType === 1 ? target : target.parentElement;
    if (!element || element === root || element.closest(TILES)) return true;
    // Outside the tiles, a change of size is the size observer's to report.
    return (
      type === "childList" && [...addedNodes, ...removedNodes].some(node => node.nodeType === 1)
    );
  };

  const stop = () => {
    observer?.disconnect();
    sizes?.disconnect();
    observer = null;
    sizes = null;
    watched = new WeakSet();
    document.fonts?.removeEventListener?.("loadingdone", run);
    root = null;
  };

  const start = element => {
    stop();
    if (!element) return;
    root = element;
    if (typeof MutationObserver !== "undefined") {
      // Runs before the browser paints the change.
      observer = new MutationObserver(records => {
        if (records.some(matters)) run();
      });
      observer.observe(root, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["class", "style"],
      });
    }
    // Reported after layout and before paint, so fitted there and then.
    if (typeof ResizeObserver !== "undefined") sizes = new ResizeObserver(run);
    document.fonts?.addEventListener?.("loadingdone", run);
    document.fonts?.ready?.then(run);
    run();
  };

  watch(rootRef, start, { flush: "post" });
  onBeforeUnmount(stop);
}
