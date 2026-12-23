/**
 * calvin-b898 — the week view on a phone broke words that fit a reading of the
 * screen ("Scho ol holid ay"). A word breaks only when it is wider than its
 * column; the common words below have room. Real week view, fixed data
 * (the week-chips gallery page).
 *
 * This proves IBM Plex Sans only, the font the gallery sets. On the dashboard
 * the chips take the system font stack, which differs from device to device,
 * so a word listed here may still break on a phone.
 */

import { expect, test } from "@playwright/test";

// Words that must sit on one line. At 320 the column has room for fewer.
const WHOLE = {
  390: [
    "School",
    "holiday",
    "Dentist",
    "Skollov",
    "lesson",
    "mormor",
    "Football",
    "practice",
    "Städdag",
    "Recycling",
    "dinner",
    "visiting",
  ],
  320: ["School", "holiday", "Dentist", "Skollov", "lesson", "dinner", "visiting"],
};

/** Every word in every chip: how many lines it takes, and whether it could fit one. */
const readWords = page =>
  page.locator(".calendar-grid.agenda-view .event-item").evaluateAll(chips =>
    chips.flatMap(chip => {
      const style = getComputedStyle(chip);
      // Not clientWidth: it rounds, and the margin here is under a pixel.
      const room = [
        style.paddingLeft,
        style.paddingRight,
        style.borderLeftWidth,
        style.borderRightWidth,
      ].reduce((left, side) => left - parseFloat(side), chip.getBoundingClientRect().width);
      const ruler = document.createElement("canvas").getContext("2d");
      const walker = document.createTreeWalker(chip, NodeFilter.SHOW_TEXT);
      const words = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        ruler.font = getComputedStyle(node.parentElement).font;
        for (const match of node.data.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const tops = new Set([...range.getClientRects()].map(r => Math.round(r.top)));
          words.push({
            word: match[0],
            lines: tops.size,
            fits: ruler.measureText(match[0]).width <= room,
          });
        }
      }
      return words;
    })
  );

for (const [width, whole] of Object.entries(WHOLE)) {
  test(`week view chips break between words at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width: Number(width), height: 844 });
    await page.goto("/ui-gallery.html?section=week-chips");
    await expect(page.locator(".event-item").first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const words = await readWords(page);
    const broken = words.filter(w => w.lines > 1).map(w => w.word);
    expect(whole.filter(w => !words.some(found => found.word === w))).toEqual([]);
    expect(broken.filter(w => whole.includes(w))).toEqual([]);
    // Any other word only breaks because it is wider than its chip.
    expect(words.filter(w => w.lines > 1 && w.fits)).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
