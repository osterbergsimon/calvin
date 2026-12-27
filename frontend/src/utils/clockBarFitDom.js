// The one fit pass over a drawn clock bar (CLV-514). It starts with every tile
// restored, so its answer does not depend on what loaded first or on an earlier
// size (known fault: a side bar in WebKit, calvin-2dzd), and it runs
// synchronously, so no half-fitted bar is ever painted. What it leaves out is
// marked `data-fit-dropped`, an attribute Vue does not own.
import {
  CLOCK_BAR_MIN_VALUE_CHARS,
  isClockBarValueUnreadable,
  planClockBarDrops,
} from "./clockBarFit";
import { computeFitBoundary } from "../composables/useFitClamp";

const CLIPPING = ["hidden", "clip", "auto", "scroll"];

const px = value => parseFloat(value) || 0;

const mark = (element, name, on) => {
  if (element.hasAttribute(name) !== on) element.toggleAttribute(name, on);
};

const setStyle = (element, name, value) => {
  if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
};

// A name squeezed to a few pixels draws a stray mark, not a name.
const MIN_NAME_PX = 4;

const valueText = cell => cell.querySelector(".status__cell-value")?.textContent.trim() || "";

// The painted width of the first `count` characters of a value, which may run
// over more than one text node (the unit is its own element).
function charsWidth(element, count) {
  const range = document.createRange();
  // Not laid out (a test DOM without layout): nothing to measure.
  if (!range.getBoundingClientRect) return 0;
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let left = count;
  let started = false;
  for (let node = walker.nextNode(); node && left > 0; node = walker.nextNode()) {
    const from = started ? 0 : node.data.length - node.data.trimStart().length;
    if (from >= node.data.length) continue;
    if (!started) range.setStart(node, from);
    started = true;
    const take = Math.min(left, node.data.length - from);
    range.setEnd(node, from + take);
    left -= take;
  }
  return range.getBoundingClientRect().width;
}

// The boxes between a value and its bar that cut off what runs past them.
function clippingAncestors(element, root) {
  const found = [];
  for (let a = element.parentElement; a && a !== root; a = a.parentElement) {
    if (CLIPPING.includes(getComputedStyle(a).overflowX)) found.push(a);
  }
  return found;
}

/*
 * Everything about a cell that dropping others does not change, read once per
 * pass. First every cell is restored, given an inner cell's spacing and laid
 * out at its natural size (all writes), then each is measured (all reads): one
 * layout for the lot. A squeezed box does not report its natural width
 * reliably, and scrollWidth rounds it.
 */
function measure(root, rows, cells) {
  for (const { element } of cells) {
    for (const name of ["data-fit-dropped", "data-fit-lead", "data-fit-tail"]) {
      element.removeAttribute(name);
    }
    element.querySelector(".status__cell-text")?.removeAttribute("data-fit-sliver");
    element.setAttribute("data-fit-measure", "");
    element.style.minWidth = "";
  }
  for (const { element } of rows) {
    for (const box of [element, element.closest(".clock-bar-chip")]) {
      if (!box) continue;
      box.removeAttribute("data-fit-dropped");
      box.style.minWidth = "";
    }
    element.closest(".plugin-statusbar-items")?.removeAttribute("data-fit-dropped");
  }

  // The editor scales its preview: styles are in unscaled pixels, a client rect
  // is not.
  const scale = root.offsetWidth ? root.getBoundingClientRect().width / root.offsetWidth : 1;
  for (const cell of cells) {
    const { element } = cell;
    const style = getComputedStyle(element);
    const label = element.querySelector(".status__cell-label");
    const name = element.querySelector(".status__cell-text");
    const value = element.querySelector(".status__cell-value");
    const length = valueText(element).length;
    const width = node => (node ? node.getBoundingClientRect().width : 0);
    const natural = width(value);
    const nameWidth = width(name);
    Object.assign(cell, {
      name,
      value,
      length,
      short: length <= CLOCK_BAR_MIN_VALUE_CHARS,
      padLeft: px(style.paddingLeft),
      padRight: px(style.paddingRight),
      border: px(style.borderLeftWidth),
      gap: label && value ? px(style.columnGap) : 0,
      labelWidth: width(label) / scale,
      nameWidth: nameWidth / scale,
      valueWidth: natural / scale,
      clips: value ? clippingAncestors(value, root) : [],
      widths: length
        ? {
            naturalWidth: natural,
            firstCharsWidth: charsWidth(value, CLOCK_BAR_MIN_VALUE_CHARS),
            // One character wide in the bar's value face.
            ellipsisWidth: charsWidth(value, 1),
          }
        : null,
    });
  }
  for (const { element } of cells) element.removeAttribute("data-fit-measure");
  return scale;
}

// Names before values, across every tile on the bar (calvin-r7lb). Flex shrinks
// each item in proportion to its shrink factor times its width, so a tile whose
// factor is (width of its names / width of the tile) gives up exactly its names'
// worth first. Worked out from the measured natural widths. A short value also
// gets a minimum width of itself: its name may go, the value may not (CLV-514).
function applyShrink(row, kept) {
  let names = 0;
  let total = 0;
  let floor = 0;
  kept.forEach((cell, position) => {
    const lead = position === 0;
    const tail = position === kept.length - 1;
    const chrome = (lead ? 0 : cell.padLeft + cell.border) + (tail ? 0 : cell.padRight);
    const cellWidth = chrome + cell.labelWidth + cell.gap + cell.valueWidth;
    names += cell.labelWidth;
    total += cellWidth;
    // The same weighting between the cells of one tile, so a name in any cell
    // goes before a value in any other.
    const factor = cellWidth > 0 ? Math.max((cell.labelWidth / cellWidth) * 100, 1) : 1;
    setStyle(cell.element, "--cell-shrink", factor.toFixed(2));
    const short = cell.length > 0 && cell.short;
    if (cell.value) cell.value.style.flexShrink = short ? "0" : "";
    const min = short ? Math.ceil(chrome + cell.gap + cell.valueWidth) : 0;
    cell.element.style.minWidth = min ? `${min}px` : "";
    floor += min;
  });
  // Scaled to 1-100: only the ratio between tiles matters, but flex-shrink
  // factors that sum to less than 1 squeeze only part of the overflow.
  const factor = total > 0 ? Math.max((names / total) * 100, 1).toFixed(2) : "1";
  const minWidth = floor ? `${floor}px` : "";
  // In the live bar the row is the flex item; in the editor its chip is.
  for (const element of [row, row.closest(".clock-bar-chip")]) {
    if (!element) continue;
    setStyle(element, "--tile-shrink", factor);
    element.style.minWidth = minWidth;
  }
}

// Writes only, so that a trial costs one layout however many cells there are.
function apply(rows, cells, dropped) {
  const gone = new Set([...dropped].map(index => cells[index]));
  for (const row of rows) {
    const kept = row.cells.filter(cell => !gone.has(cell));
    for (const cell of row.cells) {
      mark(cell.element, "data-fit-dropped", gone.has(cell));
      mark(cell.element, "data-fit-lead", cell === kept[0]);
      mark(cell.element, "data-fit-tail", cell === kept[kept.length - 1]);
    }
    row.empty = kept.length === 0;
    mark(row.element, "data-fit-dropped", row.empty);
    applyShrink(row.element, kept);
  }
  // A chip or a tile group with nothing left to draw goes with its tiles.
  for (const selector of [".clock-bar-chip", ".plugin-statusbar-items"]) {
    for (const box of new Set(rows.map(row => row.element.closest(selector)))) {
      if (!box) continue;
      mark(
        box,
        "data-fit-dropped",
        rows.filter(row => box.contains(row.element)).every(row => row.empty)
      );
    }
  }
}

// What the bar actually paints of a value: only the part inside the bar and
// every clipping box within it.
function paintedWidth(cell, root) {
  const box = cell.value.getBoundingClientRect();
  let { left, right } = box;
  for (const element of [root, ...cell.clips]) {
    const clip = element.getBoundingClientRect();
    left = Math.max(left, clip.left);
    right = Math.min(right, clip.right);
  }
  return Math.max(0, right - left);
}

// How far the bar's zones run past its own width.
function overflow(root) {
  const line = root.querySelector(".clock-bar-outer") || root;
  return line.scrollWidth - line.clientWidth;
}

function hideNameSlivers(cells) {
  // All reads, then all writes.
  const slivers = cells.map(
    ({ name, nameWidth }) =>
      Boolean(name) && name.clientWidth < MIN_NAME_PX && nameWidth > name.clientWidth + 0.5
  );
  cells.forEach(({ name }, index) => {
    if (name) mark(name, "data-fit-sliver", slivers[index]);
  });
}

/** Sent to each side-bar tile list once it is fitted. */
export const SIDE_BAR_FIT_EVENT = "clock-bar-side-fit";

/**
 * The rows a side bar draws: each cell, or a tile that has none (a placeholder,
 * a retry button). A tile that draws nothing is no row (calvin-hgfd).
 */
export function sideBarRows(view) {
  return [...view.querySelectorAll("[data-fit-tile]")]
    .flatMap(tile => {
      const cells = [...tile.querySelectorAll(".status__cell")];
      return cells.length ? cells : [tile];
    })
    .filter(row => row.getBoundingClientRect().height > 0);
}

/*
 * A side bar keeps every tile and scrolls the list when it is too short
 * (calvin-p2g5). Whether it overflows is measured without the line that counts
 * the rest, so that line itself costs no row that would have fitted. An
 * overflowing list ends after its last whole row, and its last stop starts on one.
 * Known fault (calvin-2dzd): after a normal load WebKit can show one row fewer
 * than fits; the count is still right and the row can be scrolled to.
 */
function fitSideBar(root) {
  const lists = [...root.querySelectorAll("[data-tile-scroll]")].map(view => ({
    view,
    top: view.scrollTop,
  }));
  if (!lists.length) return [];
  const scale = root.offsetWidth ? root.getBoundingClientRect().width / root.offsetWidth : 1;
  // A tile with nothing to show takes no slot and no chip, as on a top bar. Marked
  // here, not in CSS: WebKit does not rerun `:has(:empty)` when the data arrives.
  for (const row of root.querySelectorAll(".status--row")) {
    const empty = !row.firstElementChild;
    mark(row, "data-fit-dropped", empty);
    const chip = row.closest(".clock-bar-chip");
    if (chip) mark(chip, "data-fit-dropped", empty);
  }
  for (const { view } of lists) {
    view.removeAttribute("data-fit-overflow");
    view.style.maxHeight = "";
    view.style.paddingBottom = "";
    view.style.removeProperty("--shade");
  }

  // Where each row lies in the list, whatever it is scrolled to.
  const boundsOf = ({ view }) => {
    const origin = view.getBoundingClientRect().top - view.scrollTop * scale;
    return sideBarRows(view).map(row => {
      const box = row.getBoundingClientRect();
      return { start: (box.top - origin) / scale, end: (box.bottom - origin) / scale };
    });
  };
  const runsOver = list => {
    const bounds = boundsOf(list);
    return bounds.length > 0 && bounds[bounds.length - 1].end > list.view.clientHeight + 1;
  };

  // One list's count takes room from the others, so look again after each.
  for (let round = 0; round < lists.length; round += 1) {
    const over = lists.filter(list => !list.over && runsOver(list));
    if (!over.length) break;
    for (const list of over) {
      list.over = true;
      list.view.setAttribute("data-fit-overflow", "");
    }
  }

  for (const list of lists.filter(({ over }) => over)) {
    const style = getComputedStyle(list.view);
    const edge = px(style.paddingBottom);
    const pad = px(style.scrollPaddingTop);
    const bounds = boundsOf(list);
    list.fit = computeFitBoundary(bounds, list.view.clientHeight - edge);
    // Never into the next row, which may stand closer than the edge is deep.
    const next = bounds[list.fit.fitCount]?.start ?? Infinity;
    list.end = Math.min(list.fit.fits + edge, next, list.view.clientHeight);
    list.edge = Math.max(list.end - list.fit.fits, 0);
    // Room under the last row, so that scrolling ends at a row's start.
    const last = bounds[bounds.length - 1].end;
    const room = bounds.map(({ start }) => start - pad + list.end - last);
    list.tail = room.find(under => under >= pad) ?? pad;
  }

  const tiles = new Map();
  for (const { view, top, fit, end, edge, tail } of lists) {
    if (fit) {
      view.style.maxHeight = `${end}px`;
      view.style.paddingBottom = `${tail}px`;
      // The shade covers the gap below the last whole row, not the row.
      view.style.setProperty("--shade", `${edge}px`);
    }
    if (view.scrollTop !== top) view.scrollTop = top;
    sideBarRows(view).forEach((row, index) => {
      const { fitTile: id } = row.closest("[data-fit-tile]").dataset;
      const tile = tiles.get(id) || { id, shown: 0, total: 0 };
      tile.total += 1;
      if (!fit || index < fit.fitCount) tile.shown += 1;
      tiles.set(id, tile);
    });
    view.dispatchEvent(new CustomEvent(SIDE_BAR_FIT_EVENT));
  }
  return [...tiles.values()].filter(tile => tile.shown < tile.total);
}

/**
 * Fit every status tile inside `root`. Returns what was left out, per tile
 * (`data-fit-tile`): `[{ id, shown, total }]` for each tile that is not drawn
 * whole. For a side bar, which leaves nothing out, those are the tiles out of
 * view until its list is scrolled. Returns null when the bar is not laid out, so nothing can be measured.
 */
export function fitClockBar(root) {
  if (!root?.getClientRects().length) return null;
  if (root.classList.contains("clock-bar-vertical")) return fitSideBar(root);
  const rows = [...root.querySelectorAll(".status--row")].map(element => ({
    element,
    cells: [...element.querySelectorAll(".status__cell")].map(cell => ({ element: cell })),
  }));
  const cells = rows.flatMap(row => row.cells.map(cell => Object.assign(cell, { row })));

  root.removeAttribute("data-fit-wrap");
  const scale = measure(root, rows, cells);
  // Fixed parts that are too wide on their own are not the tiles' to solve: with
  // every tile out, the date wraps (calvin-n12y).
  const everything = new Set(cells.keys());
  apply(rows, cells, everything);
  const allowed = Math.max(overflow(root), 0) + 1;
  const wraps = allowed > 2;
  mark(root, "data-fit-wrap", wraps);

  const fits = dropped => {
    apply(rows, cells, dropped);
    if (overflow(root) > allowed) return false;
    return cells.every((cell, index) => {
      if (dropped.has(index) || !cell.widths) return true;
      const painted = paintedWidth(cell, root);
      // Layout snaps to fractions of a pixel, so a pixel's difference still
      // counts as whole; a cut value gets no such allowance.
      if (painted + scale >= cell.widths.naturalWidth) return true;
      return !isClockBarValueUnreadable({ ...cell.widths, visibleWidth: painted - 0.5 });
    });
  };

  const dropped = wraps
    ? everything
    : planClockBarDrops(
        cells.map(cell => cell.short),
        fits
      );
  apply(rows, cells, dropped);
  hideNameSlivers(cells);

  const tiles = new Map();
  cells.forEach(({ row }, index) => {
    const id = row.element.dataset.fitTile;
    if (!id) return;
    const tile = tiles.get(id) || { id, shown: 0, total: 0 };
    tile.total += 1;
    if (!dropped.has(index)) tile.shown += 1;
    tiles.set(id, tile);
  });
  return [...tiles.values()].filter(tile => tile.shown < tile.total);
}
