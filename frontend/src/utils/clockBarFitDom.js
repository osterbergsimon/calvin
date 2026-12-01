// The one fit pass over a drawn clock bar (CLV-514). It starts with every tile
// restored, so its answer never depends on what loaded first or on an earlier
// size, and it runs synchronously, so no half-fitted bar is ever painted. What
// it leaves out is marked `data-fit-dropped`, an attribute Vue does not own.
import {
  CLOCK_BAR_MIN_VALUE_CHARS,
  isClockBarValueUnreadable,
  planClockBarDrops,
} from "./clockBarFit";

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

function hideNameSlivers(cells) {
  for (const { element } of cells) {
    const text = element.querySelector(".status__cell-text");
    if (!text) continue;
    const sliver = text.clientWidth < MIN_NAME_PX && text.scrollWidth > text.clientWidth;
    mark(text, "data-fit-sliver", sliver);
  }
}

const valueText = cell => cell.querySelector(".status__cell-value")?.textContent.trim() || "";

const cellChrome = style =>
  px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth);

// Names before values, across every tile on the bar (calvin-r7lb). Flex shrinks
// each item in proportion to its shrink factor times its width, so a tile whose
// factor is (width of its names / width of the tile) gives up exactly its names'
// worth first. Measured from the natural (unclipped) content, so it does not
// move while the tile is squeezed. A short value also gets a minimum width of
// itself: its name may go, the value may not (CLV-514).
function applyShrink(row, cells) {
  let names = 0;
  let total = 0;
  let floor = 0;
  for (const cell of cells) {
    cell.style.minWidth = "";
    const style = getComputedStyle(cell);
    const chrome = cellChrome(style);
    const label = cell.querySelector(".status__cell-label");
    const text = cell.querySelector(".status__cell-text");
    const value = cell.querySelector(".status__cell-value");
    const labelWidth = text ? text.scrollWidth + (label.clientWidth - text.clientWidth) : 0;
    const gap = label && value ? px(style.columnGap) : 0;
    const valueWidth = value ? value.scrollWidth : 0;
    const cellWidth = chrome + labelWidth + gap + valueWidth;
    names += labelWidth;
    total += cellWidth;
    // The same weighting between the cells of one tile, so a name in any cell
    // goes before a value in any other.
    const factor = cellWidth > 0 ? Math.max((labelWidth / cellWidth) * 100, 1).toFixed(2) : "1";
    setStyle(cell, "--cell-shrink", factor);
    const length = valueText(cell).length;
    const short = length > 0 && length <= CLOCK_BAR_MIN_VALUE_CHARS;
    if (value) value.style.flexShrink = short ? "0" : "";
    if (short) {
      const min = Math.ceil(chrome + gap + valueWidth);
      cell.style.minWidth = `${min}px`;
      floor += min;
    }
  }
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

function apply(rows, cells, dropped) {
  const gone = new Set([...dropped].map(index => cells[index].element));
  for (const row of rows) {
    const kept = row.cells.filter(cell => !gone.has(cell));
    for (const cell of row.cells) {
      mark(cell, "data-fit-dropped", gone.has(cell));
      mark(cell, "data-fit-lead", cell === kept[0]);
      mark(cell, "data-fit-tail", cell === kept[kept.length - 1]);
    }
    mark(row.element, "data-fit-dropped", kept.length === 0);
  }
  // A chip or a tile group with nothing left to draw goes with its tiles.
  for (const selector of [".clock-bar-chip", ".plugin-statusbar-items"]) {
    for (const box of new Set(rows.map(row => row.element.closest(selector)))) {
      if (!box) continue;
      const inside = rows.filter(row => box.contains(row.element));
      mark(
        box,
        "data-fit-dropped",
        inside.every(row => row.element.hasAttribute("data-fit-dropped"))
      );
    }
  }
  for (const row of rows) {
    applyShrink(
      row.element,
      row.cells.filter(cell => !gone.has(cell))
    );
  }
}

// What the bar actually paints of a value: only the part inside the bar and
// every clipping box around it.
function paintedWidth(element, root) {
  const box = element.getBoundingClientRect();
  const frame = root.getBoundingClientRect();
  let left = Math.max(box.left, frame.left);
  let right = Math.min(box.right, frame.right);
  for (let a = element.parentElement; a && a !== root; a = a.parentElement) {
    if (!CLIPPING.includes(getComputedStyle(a).overflowX)) continue;
    const clip = a.getBoundingClientRect();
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

/**
 * Fit every status tile inside `root`. Returns what was left out, per tile
 * (`data-fit-tile`): `[{ id, shown, total }]` for each tile that is not drawn
 * whole. Returns null when the bar is not laid out, so nothing can be measured.
 */
export function fitClockBar(root) {
  if (!root?.getClientRects().length) return null;
  const rows = [...root.querySelectorAll(".status--row")].map(element => ({
    element,
    cells: [...element.querySelectorAll(".status__cell")],
  }));
  const cells = rows.flatMap(row => row.cells.map(element => ({ element, row })));
  if (!cells.length) return [];

  // The editor scales its preview with CSS zoom: scrollWidth is in unscaled
  // pixels, a client rect is not.
  const scale = root.offsetWidth ? root.getBoundingClientRect().width / root.offsetWidth : 1;
  // Fixed parts that are too wide on their own are not the tiles' to solve.
  apply(rows, cells, new Set(cells.keys()));
  const allowed = Math.max(overflow(root), 0) + 1;

  const fits = dropped => {
    apply(rows, cells, dropped);
    if (overflow(root) > allowed) return false;
    return cells.every(({ element }, index) => {
      const value = element.querySelector(".status__cell-value");
      const text = valueText(element);
      if (dropped.has(index) || !text) return true;
      // scrollWidth is rounded and a client rect is not, so a pixel's difference
      // still counts as whole; a cut value gets no such allowance.
      const natural = value.scrollWidth * scale;
      const painted = paintedWidth(value, root);
      if (painted + scale >= natural) return true;
      return !isClockBarValueUnreadable({
        naturalWidth: natural,
        visibleWidth: painted - 0.5,
        charCount: text.length,
      });
    });
  };

  const short = cells.map(({ element }) => valueText(element).length <= CLOCK_BAR_MIN_VALUE_CHARS);
  const dropped = planClockBarDrops(short, fits);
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
