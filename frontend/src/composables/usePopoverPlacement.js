import { ref } from "vue";

/**
 * Viewport-aware placement for popovers/menus/listboxes that must escape ancestor
 * clipping (e.g. the rounded settings panel's `overflow: hidden`).
 *
 * Emits **fixed-viewport coordinates** derived from the trigger's bounding rect, so
 * the popover can be `<Teleport>`ed to `<body>` and rendered with `position: fixed`
 * — free of every ancestor `overflow`/stacking context. It also caps the popover's
 * height to the room available below the trigger (or above, flipping when there's
 * clearly more room there) so a long list scrolls inside the popover instead of
 * running off the bottom of a short screen — the wall displays Calvin targets are
 * often short.
 *
 * Usage:
 *   const { openUp, popoverStyle, place, reposition } = usePopoverPlacement();
 *   // on open, after the trigger is in the DOM:
 *   place(triggerEl);            // triggerEl: a ref or an element
 *   // template:
 *   <Teleport to="body">
 *     <ul v-if="open" :style="popoverStyle"> … </ul>
 *   </Teleport>
 * Pair with `overflow-y: auto` on the popover. Re-run `reposition()` on scroll/resize
 * while open so the popover tracks its trigger. `matchTriggerWidth` pins the popover's
 * min-width to the trigger (for menus that should be at least as wide as their pill).
 * `bottomInset` reserves space at the bottom of the viewport — the on-screen
 * keyboard publishes its height as `--osk-height`, so a popover never opens
 * underneath it. While that space is reserved, a trigger behind the keyboard is
 * treated as sitting at its top edge, and when neither side has `minHeight` of
 * room the popover covers its trigger instead of running under the keyboard.
 *
 * `topInset` reserves space at the top of the viewport the same way (a number
 * or a function, in px): a popover that opens upward stops below it, so a bar
 * of controls above the trigger (the settings top bar's Done) stays uncovered
 * and clickable. It only limits an upward panel: a downward one is placed from
 * its trigger, so it can pass under the bar once the trigger has scrolled up
 * behind it. The 160px `minHeight` wins over the inset: when less than that is
 * free below the bar, the panel keeps its 160px and may cover the bar.
 *
 * With `keepUp`, a list that opened upward stays up on `reposition()` while it
 * still has `minHeight` of room, so it does not jump to the other side of its
 * trigger when the keyboard hides and comes back.
 */

/**
 * The bottom of the screen the on-screen keyboard takes, in px, for
 * `bottomInset`: the keyboard's height while it is up, and while it is hidden
 * the floating Keyboard button (its way back), measured from its top edge, so
 * a list never runs under either.
 */
export const oskHeight = () => {
  if (typeof window === "undefined") return 0;
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--osk-height");
  const keyboard = Number.parseFloat(raw) || 0;
  if (keyboard) return keyboard;
  const button = document.querySelector(".osk-open")?.getBoundingClientRect();
  return button && button.height > 0 ? Math.max(0, window.innerHeight - button.top) : 0;
};

/**
 * Calls `callback` when the space the on-screen keyboard or its Keyboard button
 * takes changes: the keyboard changes --osk-height without resizing the window,
 * and the button comes and goes in <body>. Other changes to the root or <body>
 * are ignored, so an open list keeps where its user scrolled it. Returns the
 * stop function.
 */
export function watchOskHeight(callback) {
  if (typeof MutationObserver !== "function") return () => {};
  let reserved = oskHeight();
  const observer = new MutationObserver(() => {
    const next = oskHeight();
    if (next === reserved) return;
    reserved = next;
    callback();
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["style", "class"],
  });
  observer.observe(document.body, { childList: true });
  return () => observer.disconnect();
}
export function usePopoverPlacement({
  minHeight = 160,
  flipThreshold = 240,
  margin = 16,
  gap = 6,
  matchTriggerWidth = false,
  bottomInset = 0,
  topInset = 0,
  keepUp = false,
} = {}) {
  const openUp = ref(false);
  const popoverStyle = ref({});
  let lastTrigger = null;
  let lastPanel = null;

  const inset = () => {
    const value = typeof bottomInset === "function" ? bottomInset() : bottomInset;
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  };

  const topReserved = () => {
    const value = typeof topInset === "function" ? topInset() : topInset;
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  };

  const place = (trigger, panel) => {
    // Without a trigger this is a re-place of an open list, not a new opening.
    const wasUp = trigger === undefined && openUp.value;
    if (trigger !== undefined) lastTrigger = trigger;
    if (panel !== undefined) lastPanel = panel;
    const t = lastTrigger;
    const el = t && "value" in t ? t.value : t;
    if (!el || typeof el.getBoundingClientRect !== "function") return;
    const r = el.getBoundingClientRect();
    const reserved = inset();
    const viewportBottom = window.innerHeight - reserved;
    // A trigger behind the keyboard anchors at the keyboard's top edge.
    const top = reserved ? Math.min(r.top, viewportBottom) : r.top;
    const bottom = reserved ? Math.min(r.bottom, viewportBottom) : r.bottom;
    const spaceBelow = viewportBottom - bottom - margin;
    const spaceAbove = top - topReserved() - margin;
    let up = spaceBelow < flipThreshold && spaceAbove > spaceBelow;
    if (keepUp && wasUp && spaceAbove >= minHeight) up = true;
    const room = Math.round(up ? spaceAbove : spaceBelow);
    // No side has room above the keyboard: sit on it and cover the trigger.
    const cover = reserved > 0 && room < minHeight;
    if (cover) up = true;
    openUp.value = up;
    const style = {
      position: "fixed",
      maxHeight: `${
        cover
          ? Math.round(Math.min(minHeight, viewportBottom - gap - margin))
          : Math.max(minHeight, room)
      }px`,
    };
    // Right-aligned to the trigger (the original in-flow `right: 0` anchor). A
    // trigger near the left edge would push a wider panel off-screen, so then
    // the panel's left edge is clamped to the margin instead.
    const panelEl = lastPanel && "value" in lastPanel ? lastPanel.value : lastPanel;
    const panelWidth = panelEl?.offsetWidth || 0;
    if (panelWidth && r.right - panelWidth < margin) {
      style.left = `${margin}px`;
    } else {
      style.right = `${Math.round(window.innerWidth - r.right)}px`;
    }
    if (up) {
      style.bottom = `${Math.round(window.innerHeight - (cover ? viewportBottom : top) + gap)}px`;
    } else {
      style.top = `${Math.round(bottom + gap)}px`;
    }
    if (matchTriggerWidth) style.minWidth = `${Math.round(r.width)}px`;
    // An unchanged placement writes nothing, so a re-place causes no re-render.
    if (JSON.stringify(style) !== JSON.stringify(popoverStyle.value)) popoverStyle.value = style;
  };

  // Re-place against the trigger captured by the last place() call — bind to
  // scroll/resize while open so a fixed popover tracks its trigger.
  const reposition = () => place();

  return { openUp, popoverStyle, place, reposition };
}
