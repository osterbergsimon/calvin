# Region swap: design check and build plan

**Date:** 2026-12-22 · **Lane:** CLV-613 · **Issue:** calvin-7at6
**Spec:** [docs/design/2026-11-02-region-swap.md](../design/2026-11-02-region-swap.md) (below: "the design")
**Read at:** origin/develop `8c231249`. Method: reading, plus two small Node scripts that called the real `layout.js`
and `placement.js` functions. No build, no test suite, no browser; anything about real touch behaviour is untested.

## 1. Questions for the owner

Each has a recommendation. The lanes can start on it; only an answer that differs changes the plan.

1. **Swap has no Undo button. Is that right?** The design leans on "Save / Cancel still applies", but the editor has
   neither: every change saves at once and shows on every screen with that page.
   *Recommendation:* no button. Swapping the same two again puts everything back exactly.
2. **How long should Calvin remember a region's old settings after you change what it shows?** Calendar → Photos →
   Calendar can bring back week view, week numbers and sources.
   *Recommendation:* until the editor is closed, with an Undo beside the change. Keeping them for good would mean
   saving settings that no region uses.
3. **Should Swap with… ship before dragging does?** It works with touch, keyboard and mouse, and is the smaller risk.
   *Recommendation:* yes, as its own PR. Dragging follows, and the caption mentions it only then.
4. **Should calvin-twpa go first?** It is a bug found on the way: "Put it on a page" changes the same region on *every*
   page (§3). It loses content today and does not depend on swap.
   *Recommendation:* yes, before any swap lane.

## 2. What no longer fits in the design

The core still holds: slots stay, content moves, the region id moves with the content, and there is no backend change
(`dashboardScreens` is a free-form dict, `backend/app/schemas/config_update.py:175`).

Short names below: SRE = `frontend/src/components/settings/shared/ScreenRegionEditor.vue`,
RI = `frontend/src/components/settings/shared/regions/RegionInspector.vue`, RN = `RegionNode.vue` beside it,
layout = `frontend/src/utils/layout.js`.

| Design | develop now | Do instead |
|---|---|---|
| Issue note: the caption "Drag regions to swap them" ships with no swap | **Already fixed** by `a5259aa0` (#340, 2026-11-08). It reads "Drag dividers to resize, the clock bar to reposition" (SRE:290-292) | Restore the swap wording in the drag lane only |
| §5: the gesture line goes in the wide subtitle | `2026-11-02-shared-pages.md` §5 supersedes this; the subtitle is about shared pages (SRE:12-14) | Use the stage caption |
| §3.3: "normal Save / Cancel still applies" | There is none. Each edit is emitted and saved (SRE:908), through an optimistic queue (`useConfigForm.js`) | Undo must be a new edit. A swap followed quickly by Undo is safe, because the queue updates the local config first |
| §1, §4: `setRegionContentAtPath` leaks the old `view`; what survives depends on edit order | Not in saved data. `emitScreens` normalises at once, and `viewForKind` (layout:131-143) drops the other kind's keys. The real problem is **immediate loss** | Remember the content before the change (lane 3). Clearing `view` in the helper is only tidying |
| §4: one parked content per region | Calendar → Photos → Service → Calendar would lose the calendar | Park one content per kind |
| §4: parked "under that region's id" | Region ids repeat on every page (`region-1`, `region-2`: layout:16-37) | Key by page id and region id |
| §4: same kind takes sources "as the picked option says" | Picking Calendar on a calendar clears its source filter | Picking the current option does nothing |
| §2: the id travels, "nothing to re-point" | True for the focus light: `stores/activeRegion.js` only reacts to a changed saved id. But new ids are unique only among siblings, so moved ids collide later | Fix ids first (lane 1) |
| §3.2: position from the leaf's centre | In a 70/30 row the left region's centre is at 35%, which reads "centre". In four equal columns the middle two match, and so does their size | Use the edges a leaf touches, then "2 of 4" for ties (lane 2) |
| §3.2: "`ListRow`/`Menu` icon slot" | `ui/Menu.vue` has label and meta only, and no event for the focused item | Add both (lane 2) |
| §3.1: pointer events are new here | `ClockBarEditor.vue:1050-1180` already does this: 6px threshold, `elementFromPoint`, `pointercancel` | Follow that pattern |
| §3.1: the 400ms press fills "over `--dur`" | `--dur` is 200ms (`theme.css:206`) | Wait 200ms, then fill for 200ms; a tap never flashes |
| §5: `--elev-2` on the lifted region and chip | The doctrine keeps `--elev-2` for dialogs and sheets | No shadow on the region, `--elev-1` on the chip |
| §5: `.sre-drop:hover` marks the target | Hover does not follow a touch drag, and `.sre-drop` is scoped to SRE, so RN cannot use it | A class set from drag state, styled in RN |

Not in the design at all:

- **Place mode** (`placeSource`): a tap on a region places content (SRE:819-825). Region dragging must be off there.
- **Escape** closes the whole editor from a document listener (`ui/Dialog.vue:314-321,349`).
- **The click after a drop.** It can toggle the selection off (SRE:826), or land on the gap and close the phone sheet
  (SRE:849-856).
- **The caption on wide touch screens** promises dragging the clock bar, but `clockDraggable` (SRE:1430) is false there.

## 3. Bugs found on the way

Both scripts ran the real functions; the outputs are quoted in the issues.

| Issue | What happens | Evidence |
|---|---|---|
| **calvin-twpa** (P1) | Placing a source writes to every page that has the same region id, and "Replace X?" can name another page's content | `utils/placement.js:39-58, 61-71, 74-93` |
| **calvin-nr3e** (P2, lane 1) | Two regions on one page get the same id. Possible today: split, split the first cell, remove one, Add row, split the new cell | layout:491, 499, 877-882, 899-906 |
| **calvin-1x19** (P2) | Split region and Unsplit reset view, week numbers, events per day, photo fit and When tapped | layout:490-497, 514-521 |

## 4. Build plan

> **For the build lane:** use superpowers:executing-plans and superpowers:test-driven-development. One lane is one PR.
> In each task: write the listed tests, see them fail, implement, see them pass, commit.

**Goal:** swap two regions, or change what one shows, without losing its settings.
**Architecture:** pure functions in `utils/layout.js` do the data work. `ScreenRegionEditor` owns state and saving.
`RegionInspector` and `RegionNode` only show and emit. Drag and remembered content get a composable each, because the
editor is already 2,097 lines.

### Order

| Lane | Issue | Delivers | Needs |
|---|---|---|---|
| 0 | calvin-twpa | Placing changes one page only | — |
| 1 | calvin-nr3e | Region ids unique on a page | — |
| 2 | calvin-7at6.1 | Swap with… | 1 |
| 3 | calvin-7at6.2 | Shows keeps settings, Undo | 2 (same files) |
| 4 | calvin-7at6.3 | Drag to swap, caption | 2 |
| any | calvin-1x19 | Split / Unsplit keep settings | 1 (same functions) |

Lanes 0 and 1 can run together, and so can 3 and 4: 3 works in RI and the Shows handler, 4 in RN and the stage. Both
touch the SRE script, so the second to merge rebases. No unmerged remote branch newer than 2026-11-15 touches the
editor, `layout.js`, `placement.js` or `Menu.vue` (`origin/wip/barracuda` is the only one).

### Constraints for every lane

- No backend or config-shape change. Remembered content is never saved.
- Swap only leaves on the same page. A slot keeps its `size`; the split tree and the clock bar stay as they are.
- New controls are at least `--touch-target` tall; z-index and colours come from tokens; honour reduced motion.
- Test commands run in `frontend/`: `npx vitest run <spec>`, `npm run lint`, `npm run format:check`,
  `npx playwright test --project=phone <spec>`.
- Update the design's stale lines (§2 above) in the PR that builds them, and the decision log in `DESIGN.md`.

### Lane 1: unique region ids (calvin-nr3e)

**Files:** `utils/layout.js`; `tests/unit/utils/layout.spec.js`.

**Produces:** `uniqueSubRegionId(layout, parentId)` and `uniqueTopRegionId(layout)`, both returning an id used nowhere
in the layout, split containers included. They keep today's `-a`, `-b` and `region-N` names when free.

- [ ] Tests:
  - split, split `region-1-a`, remove `region-1-a-b`, add a sub-region, split the new cell: all ids are distinct
  - `addTopRegion` when `region-2` sits inside a split: the new id is not `region-2`
  - splitting a plain region still gives `region-1-a` and `region-1-b`
  - `normalizeDashboardScreen` with a duplicated id: the first in tree order keeps it, the second gets a new one,
    `activeRegionId` is still a leaf, and normalising twice equals normalising once
- [ ] Use the helpers in `splitRegionAtPath` (allocate the second child after the first), `addSubRegionAtPath` and
  `addTopRegion`; remove `nextSubId` and `nextRegionId`.
- [ ] Repair duplicates in `normalizeDashboardScreen`. It must be deterministic: every client normalises on its own.

### Lane 2: Swap with… (calvin-7at6.1)

**Files:** `utils/layout.js`, `ui/Menu.vue`, RI, RN, SRE, `dev/UiGallery.vue`; `layout.spec.js`, `ui/Menu.spec.js`,
`RegionInspector.spec.js`, new `ScreenRegionEditor.swap.spec.js`, `e2e/phone/pages-editor.spec.js`.

**Task 2a, data.** Produces:

- `swapLeavesAtPaths(layout, pathA, pathB)` → a new layout, or the same object for equal paths, a missing path or a
  split. It exchanges the whole nodes and gives each the `size` of the slot it lands in.
- `describeLeafPositions(layout, displayOrientation)` → `Map<regionId, string>`. Walk the tree with
  `getLayoutDirection` and `getSplitDirection`, tracking each leaf's box from 0 to 1.
  - Per axis: touches both edges, say nothing; only the start, `left` / `top`; only the end, `right` / `bottom`;
    neither, `centre` / `middle`.
  - Vertical word first: `top left`. The clock bar is ignored.

- [ ] Tests:
  - calendar 70 (week, week numbers, one source) and photos 30 (`fit`): after the swap the order is photos, calendar;
    sizes are still 70, 30; ids, `view` and `instanceIds` moved with the content
  - a sub-region swaps with a top region, and the split tree and sizes do not change
  - swapping twice deep-equals the start; the input is not mutated
  - equal paths, a split path and an unknown path return the same object
  - positions: 70/30 row → `left`, `right`; portrait → `top`, `bottom`; three columns → the middle is `centre`;
    a left column split in two → `top left`, `bottom left`, `right`

**Task 2b, menu.** `ui/Menu.vue`: item field `icon?: string` (an mdi path, `aria-hidden`), and event `active(key|null)` on
focus or pointer enter, `null` on pointer leave. Items without an icon look as they do now.

- [ ] Tests: the icon renders only when given; arrow keys emit `active` with the new key; a disabled item emits nothing.

**Task 2c, inspector and editor.**

- RI: prop `swapTargets: [{ id, label, icon }]`; emits `swap-with(id)` and `swap-highlight(id|null)`. The button is
  **Swap with…**, first in Arrange, before Split region (RI:193). Show it for a leaf with at least one target; the
  popover uses `haspopup="menu"`.
- Labels: `Photos · right`. A calendar or photos region limited to one source adds its name:
  `Calendar · Family · top left`. A service uses its own name, falling back to `Service`. Labels that still match get
  `(2 of 4)`, counted in leaf order.
- SRE: `swapRegions(idA, idB)` resolves both paths **at that moment** and does nothing if either is gone. It then calls
  `updateActiveLayout(swapLeavesAtPaths(...))` and sets `selectedRegionId = idA` directly, not through `selectRegion`,
  which toggles. The phone sheet stays as it was. Lane 4 reuses this function.
- SRE: a visually hidden `role="status"` says `Swapped Calendar and Photos.` Clear it first, so a repeat is read again.
- RN: prop `highlightId`, passed down the recursion, draws the target look on that leaf. Clear it when the menu closes.

- [ ] Tests:
  - the button is absent on a one-leaf page and on a split region
  - four equal service columns give four different labels
  - choosing an item whose region has since gone emits nothing
  - choosing an item emits one config update, keeps the moved region selected and writes the status text
  - focus returns to **Swap with…**
  - phone e2e: open a region, Swap with…, choose; the preview order changed, the sheet is still open, and the POST
    carries the swapped regions

### Lane 3: Shows keeps settings (calvin-7at6.2)

**Files:** new `composables/useParkedRegionContent.js` with its spec, `utils/layout.js`, RI, SRE.

**Produces:** `useParkedRegionContent()` → `{ park(pageId, region), take(pageId, regionId, kind), undoFor(pageId,
regionId), clearUndo(), drop(pageId, regionId), clearAll() }`. Content is `{ kind, serviceId, instanceIds, view }`, one per page, region and
kind. `undoFor` returns the content before the latest kind change, or `null`.

`setRegionContentAtPath` accepts an optional `view`. When the kind changes it uses that or the new kind's defaults; when
the kind stays it keeps the current one.

| Pick | Sources | Settings |
|---|---|---|
| What it already shows | unchanged | unchanged, nothing saved |
| Another service | the picked service | kept |
| A kind not used here since the editor opened | all sources, or the picked service | that kind's defaults |
| A kind used here earlier | calendar, photos: restored. Service: the picked one | restored |

- After a kind change, an `InlineNote` under the Shows button says **Calendar settings were reset.** with an **Undo**
  button in its action slot. When a remembered kind was restored, it says **Calendar settings are back.** with the same
  Undo.
- Undo puts the old content back exactly, as a new edit.
- The note goes away on another selection, a page change, or any other edit to that region, a resize excepted.
- `clearAll()` runs when the editor closes. `drop()` runs when a region is removed, since its id can be used again.
- Turning on a plugin from the picker does not change the region, so it parks nothing.

- [ ] Tests:
  - calendar (week, week numbers, 4 events, one source) → photos → service → calendar gives the calendar back exactly
  - Undo deep-equals the original region
  - two pages that both have `region-1` do not share remembered content
  - after a swap, the content remembered for the moved region follows it
  - picking the current option emits nothing and keeps the source filter
  - closing and reopening gives the defaults; no saved payload ever has another kind's keys

### Lane 4: drag to swap, and the caption (calvin-7at6.3)

**Files:** new `composables/useRegionDrag.js` with its spec, SRE, RN; `ScreenRegionEditor.swap.spec.js`,
`ScreenRegionEditor.sharedPages.spec.js:440-449` (pins the caption), new `e2e/phone/region-swap-drag.spec.js`.

**Produces:** `useRegionDrag({ enabled, isLeaf, onSwap })` → `{ onPointerDown, pressingId, sourceId, targetId, point,
cancel }`. Bind one `pointerdown` on `.sre-regions` and find the region with `closest("[data-region-id]")`, so nested
nodes need no new events.

| State | Leaves it when |
|---|---|
| idle | Primary pointer, main button, down on a leaf (never on `.sre-resizer` or `.sre-clockbar`): pressed |
| pressed, mouse or pen | Moves 6px: lifted. Released: idle, and the click selects as today |
| pressed, touch | 400ms: lifted, with `navigator.vibrate?.(10)`. Moves 10px first, or released: idle |
| lifted | Released over another leaf: `onSwap(source, target)`. Released elsewhere, Escape, `pointercancel`, the page or `open` changes, unmount: idle, no change |

Rules a careful builder could still miss:

- Decide by `event.pointerType`, not `coarsePointer`: that one means "a touch screen exists", and a mouse may be in use.
- Ignore events from any other `pointerId`.
- `elementFromPoint` can return a split container, which also has `data-region-id`. Only leaves count.
- Escape while lifted: a capture listener on `window` that stops propagation, so the Dialog stays open.
- After a lift, swallow exactly one click on the stage in the capture phase, and drop that guard on the next task if no
  click comes.
- `touch-action: none`, `user-select: none` and `-webkit-touch-callout: none` on leaves, and no context menu while a
  touch is pressed. The stage does not scroll (`overflow: hidden`), so nothing is lost.
- Do not reorder the regions while lifted. A touch keeps sending events to its first element, so removing that element
  ends the drag.
- `enabled` is false in place mode, during a resize or clock drag, and with fewer than two leaves.

**Look** (design §5, with the changes in §2 above): source at 45% with a dashed outline; every other leaf gets the drop
overlay, `pointer-events: none`, reading **Swap**; the target reads **Swap with Photos**, or **Swap** when its face is
under 120px; the chip follows the pointer at 12px, icon only on phone. The mouse grip shows only for `(hover: hover)`.

**Caption** (wide only):

| Pointer | Text |
|---|---|
| Mouse only | Drag regions to swap them, dividers to resize, the clock bar to reposition |
| Touch screen present | Press and hold a region to swap it, drag dividers to resize |

- [ ] Unit tests, with a stubbed `elementFromPoint` and fake timers as in `ClockBarEditor.spec.js:419-453`:
  - 5px does not lift, 6px does; a drop on another leaf calls `onSwap` once
  - touch: 399ms does not lift, 400ms does; 10px of movement before that cancels
  - Escape and `pointercancel` change nothing, and the editor is still open after Escape
  - a drop on the source, on a split's gap or outside changes nothing
  - a press on a divider never lifts; clock and region drop zones never show together
  - place mode never lifts
  - the click after a drop neither changes the selection nor closes the phone sheet
  - a second finger is ignored; both captions
- [ ] e2e: with a mouse at 1280×800. With touch in the phone project: Playwright has no press-and-hold drag, so send
  `Input.dispatchTouchEvent` over CDP (that project is Chromium).
- [ ] By hand on the Pi's own browser (cog/WPE) before release: hold, drag, drop, and a slow tap. Emulation cannot prove
  this one.

### Review focus

The cases most likely to bite, each pinned by a test above:

1. A config change removes a region between lift and drop, or while the menu is open: nothing happens (lanes 2, 4).
2. The same region id on two pages: only the page in view changes (lanes 0, 3).
3. A swap, then unsplit, split or add: ids stay unique (lane 1).
4. A slow or shaky tap on a touch screen still selects (lane 4).
5. Escape during a drag cancels the drag, not the editor (lane 4).

### Left out

Swapping a whole split, swapping across pages, and moving the clock bar's drag to pointer events. The first and last are
the design's own follow-ups. No issues filed; nobody has asked for them.

## 5. Nits (no issue)

- `.sre-resizer` is styled twice, in SRE and RN.
- `UiGallery.vue` should get a Menu example with icons in lane 2.
- Dividers cannot be moved from the keyboard: they are focusable buttons with only a `pointerdown` handler (SRE:243-251,
  RN:27-35).

## 6. Issues

| Issue | State |
|---|---|
| calvin-7at6 | Updated: findings, order, and the caption note marked as fixed |
| calvin-twpa | Filed: placing changes every page |
| calvin-nr3e | Filed: duplicate region ids (lane 1) |
| calvin-7at6.1, calvin-7at6.2, calvin-7at6.3 | Filed: lanes 2, 3 and 4 |
| calvin-1x19 | Filed: Split and Unsplit reset settings |
