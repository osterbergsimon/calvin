/**
 * Scroll a field (or a button) into view together with what is said about it.
 *
 * `scrollIntoView` alone knows neither the on-screen keyboard (--osk-height)
 * nor that the message under a field matters as much as the field, so this
 * moves the nearest scroll container itself. Instant, so nothing to reduce.
 */

export function findScrollContainer(el) {
  let node = el?.parentElement;
  while (node && node !== document.body) {
    const { overflowY } = getComputedStyle(node);
    if (/(auto|scroll)/.test(overflowY) && node.scrollHeight > node.clientHeight) return node;
    node = node.parentElement;
  }
  return null;
}

/**
 * `parts` in reading order: `[label, control, message]`, `[control, message]`
 * or `[control]`. Where they can't all fit, a leading label is given up, and
 * then the control goes to the top with as much of the rest as fits below it.
 * `centre` puts them mid-way instead of moving as little as possible. `margin`
 * is the room kept from the edges, given up when the parts barely fit.
 */
export function revealInView(parts, { centre = false, margin = 8 } = {}) {
  let shown = parts.filter(el => typeof el?.getBoundingClientRect === "function");
  if (!shown.length) return;
  const container = findScrollContainer(shown[0]);
  if (!container) {
    shown.forEach(el => el.scrollIntoView?.({ block: "nearest" }));
    return;
  }

  const pane = container.getBoundingClientRect();
  const keyboard = parseFloat(document.documentElement.style.getPropertyValue("--osk-height")) || 0;
  const viewport = window.visualViewport?.height || window.innerHeight || 0;
  const top = Math.max(pane.top, 0);
  const bottom = Math.min(pane.height ? pane.bottom : viewport, viewport - keyboard);

  const span = () => {
    const rects = shown.map(el => el.getBoundingClientRect()).filter(r => r.height || r.width);
    if (!rects.length) return null;
    const first = Math.min(...rects.map(r => r.top));
    const last = Math.max(...rects.map(r => r.bottom));
    return { top: first, bottom: last, height: last - first };
  };
  let box = span();
  if (!box) return;
  if (shown.length > 2 && box.height > bottom - top) {
    shown = shown.slice(1);
    box = span();
  }

  const inset = box.height + 2 * margin <= bottom - top ? margin : 0;
  const low = top + inset;
  const high = bottom - inset;
  if (box.top >= low && box.bottom <= high) return;

  let delta;
  if (box.height > high - low) delta = box.top - low;
  else if (centre) delta = (box.top + box.bottom) / 2 - (low + high) / 2;
  else delta = box.bottom > high ? box.bottom - high : box.top - low;
  scrollBy(container, shown[0], delta);
}

/**
 * Move `el` up by `delta` screen pixels. A zoomed pane (Settings UI size)
 * counts scrollTop in its own pixels, so see how far the first step went and
 * make up the difference at that rate. Measured, since engines differ on what
 * a rect under `zoom` is.
 */
function scrollBy(container, el, delta) {
  const start = { at: el.getBoundingClientRect().top, scroll: container.scrollTop };
  container.scrollTop += delta;
  const scrolled = container.scrollTop - start.scroll;
  if (!scrolled) return;
  const rate = (start.at - el.getBoundingClientRect().top) / scrolled;
  const rest = rate > 0 ? (delta - (start.at - el.getBoundingClientRect().top)) / rate : 0;
  // Under a pixel is scrollTop's own rounding.
  if (Math.abs(rest) >= 1) container.scrollTop += rest;
}
