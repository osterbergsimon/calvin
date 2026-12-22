# Frontend audit of 2026-11-19: triage against develop (calvin-kajl, CLV-609)

Status: research, report only. No product code changed.

The design lead audited `develop` at 8be250f3 on 2026-11-19: the wall screen, plugin renderers, Settings, the
lock screen and the on-screen keyboard. It gave 16 must-fix findings (M1-M16), 25 later findings (L1-L25) and 6
items that need a design decision. The fix plan is in
[2026-11-22-frontend-audit-plan.md](../design/2026-11-22-frontend-audit-plan.md) (PRs 1-11 and O1-O4). The audit
report itself and its probe screenshots are kept outside the repository.

This note rechecks every finding against `origin/develop` at **8c231249** (2026-12-19), 378 commits later.

**Method.** Reading the code only: no build, no browser, no test run. Each remaining finding is marked
**certain** (the code settles it) or **browser** (needs a browser, or a screenshot, to confirm). Paths are under
`frontend/src/` unless they start with `frontend/` or `docs/`.

## Summary

- **Must-fix: 15 of 16 are fixed.** PRs #404-#410 merged them on 2026-11-22. **M14 is still there** (the
  dashboard ⋯ menu is a menu inside a menu). No plan PR carried it.
- **Later: 10 of 25 are fixed**, 1 was never a defect (L23), 2 are partly fixed (L1, L24), 12 are still there.
- **Design decisions: 2 of 6 are settled** (the forced-colours focus light, the theme card check mark). The today
  marker, the photo frame pause control and the switch and field boundaries still wait for the owner. The
  light-theme focus ring value was decided in #404.
- Plan PRs 1-7 were built. **Plan PRs 8-11 were never built**: the CI guard, the `ui/` block details, the
  hand-styled buttons and dead code, and head and fonts.
- Nothing that remains changes what a sighted family sees on the wall today, except the two open design
  questions (today marker, pause control). The rest is screen-reader, keyboard and high-contrast work, mostly in
  Settings.

## Issues filed

Ranked by what a family sees on the wall first, then Settings, phone, lock screen and keyboard.

| Rank | Issue | Where it shows | Findings | Confirmed by |
|---|---|---|---|---|
| 1 | ISSUE-TODAY | Wall | O2 today marker vs focus cursor (owner decision) | browser |
| 2 | ISSUE-PAUSE | Wall | O3 photo frame pause control (owner decision, mock) | certain that none exists; placement needs a mock |
| 3 | ISSUE-WALLSR | Wall | M14, L6 | certain |
| 4 | ISSUE-BOUNDS | Settings, light theme | L11 / O1 switch and field boundaries (owner decision) | certain (measured values unchanged); the look needs a mock |
| 5 | ISSUE-UIBLOCKS | Settings, lock screen | L2, L3, L4, L5, L7 and the two PR 9 add-ons | certain, except the two add-ons: browser |
| 6 | ISSUE-STATUS | Settings | L10 | certain of the pattern; whether a reader skips a given line: browser |
| 7 | ISSUE-BUTTONS | Settings | L16, L17 | certain |
| 8 | ISSUE-HEAD | Phone | L21, L25 | certain |
| 9 | ISSUE-OSK | On-screen keyboard | L9 | certain |
| 10 | ISSUE-GUARD | Tests | L24 remainder | certain |

calvin-kajl stays open as the umbrella and is not closed by this lane.

## Must-fix findings

| ID | Finding | State on develop | Evidence |
|---|---|---|---|
| M1 | Escape on a confirm closes the whole pages editor | **Fixed**, #405 (1395550f) | `components/ui/Dialog.vue:60-104` keeps `openStack`; `:314-315` returns unless this dialog is on top. A later regression was fixed in #475 |
| M2 | Forced colours: switches vanish, selection lost | **Fixed**, #406 (c987e6fa); more in #436 | `forced-colors` blocks in `ui/ToggleSwitch.vue:91`, `ui/SegmentedControl.vue:101`, `ui/Tabs.vue:226`, `CalendarEventItem.vue:408`, `CalendarRibbon.vue:249`, `CalendarTimedEvent.vue:182`, `ui/FocusPanel.vue:101`, `ui/PasswordField.vue:160`, `PluginFieldRenderer.vue:514`, `ui/OnScreenKeyboard.vue:780`. Follow-ups are in calvin-u2kc |
| M3 | Focus ring fails 3:1 in the light theme | **Fixed**, #404 (b5c4d58c) | `styles/theme.css:18` `--focus-ring: color-mix(in srgb, var(--focus) 75%, var(--ink))`. No `outline: … var(--focus)` is left; 82 uses of `--focus-ring`. `frontend/tests/unit/styles/themeContrast.spec.js:237` checks it. Three `inset 0 0 0 2px var(--focus)` shadows remain, all decoration and not focus rings: `settings/shared/regions/RegionNode.vue:123`, `indicators/PulseIndicator.vue:50`, `indicators/CometIndicator.vue:112` |
| M4 | Clock bar is a live region | **Fixed**, #407 (20084ff0) | `ClockBarHorizontal.vue:8-9`, `ClockBarVertical.vue:8-9`: `role="region" aria-label="Clock bar"` |
| M5 | Settings categories aren't buttons | **Fixed**, #408 (05a8297f) | `settings/shell/CategoryRail.vue:2-25`: `nav` + `ul role="list"` + `li` + button with no role |
| M6 | Card-grid and item-list rows unreachable by keyboard | **Fixed**, #409 (e75ac3d4); CardGrid was rewritten in #443 and kept it | `plugins/renderers/CardGrid.vue:58-62` (row is a `button` when clickable), `ItemList.vue:17-21` |
| M7 | Embedded pages have no title | **Fixed**, #410 (536e3bf1) | `plugins/renderers/IframeRenderer.vue:7`, `service/IframeViewer.vue:6` |
| M8 | Developer words and raw errors on the wall | **Fixed**, #410 | `IframeRenderer.vue:36-54`, `IframeViewer.vue:24-39`, `WeatherForecast.vue:82, 111`; `frontend/tests/unit/copy/noDevWords.spec.js:25` has `x-frame\|csp\|cors\|iframe`; `controlLint.allowlist` for Content is empty |
| M9 | Page title always "Calvin Dashboard" | **Fixed**, #408 | `frontend/index.html:10`, `router/titles.js`, `router/index.js:24, 31` |
| M10 | Status rail tiles: nested live region, focusable status | **Fixed**, #407 | `StatusRail.vue:11-17`: no role, tabindex or key handler on the tile; the rail is the one live region |
| M11 | "Use your phone" named something else; hand-styled top-bar buttons | **Fixed**, #408 | `settings/shell/SettingsTopBar.vue:38-48`: shared `Button`, no `aria-label` |
| M12 | Theme cards: no role, no selected state | **Fixed**, #409 | `settings/specialized/ThemeSelector.vue:6-23`: radiogroup, `aria-checked`, roving tabindex, Space |
| M13 | "Add a web page" greyed out with a hidden reason | **Fixed**, #409 | `settings/specialized/AddWebPageButton.vue:5-14` |
| M14 | Dashboard ⋯ menu is a menu inside a menu | **Still there** (certain) | `dashboard/AdminOverflow.vue:7` passes `role="menu"` to `Popover`; `ui/Menu.vue:2` renders its own `role="menu"`; `ui/Popover.vue:46-50` only allows `""`, `dialog`, `group`, so dev also logs a prop warning. ISSUE-WALLSR |
| M15 | Calendar event chips have no role | **Fixed**, #407 | `CalendarEventItem.vue:14-15` |
| M16 | Clock bar editor Move earlier/later drops focus | **Fixed**, #409 | `settings/shared/ClockBarEditor.vue:243, 251, 907, 912` |

## Later findings

| ID | Finding | State on develop | Evidence and note |
|---|---|---|---|
| L1 | Dialog: no `inert` behind it; "×" glyph; native `<dialog>` long term | **Partly fixed**, #405 | Short term done: `ui/Dialog.vue:39` `mdiClose`, `:62-170` inert handling. Still a custom `role="dialog"` (`:24`), no `showModal()`. Report only: the stack and inert now give what the native element would, so no issue is filed |
| L2 | SegmentedControl unreachable when the value is null | **Still there** (certain) | `ui/SegmentedControl.vue:12`. ISSUE-UIBLOCKS |
| L3 | Every stepper says "Decrease"/"Increase"; silent at a bound | **Still there** (certain) | `ui/NumberStepper.vue:7, 17, 37-40`. ISSUE-UIBLOCKS |
| L4 | RangeSlider unit only in a sibling span | **Still there** (certain) | `ui/RangeSlider.vue:3-13`, no `aria-valuetext`. ISSUE-UIBLOCKS |
| L5 | PasswordField `aria-pressed` plus a flipping label | **Still there** (certain) | `ui/PasswordField.vue:27, 29`. Shows on the lock screen. ISSUE-UIBLOCKS |
| L6 | IconButton `active` is visual only | **Still there** (certain) | `ui/IconButton.vue:9, 12, 41`; used on the wall by `dashboard/RegionViewOptions.vue:7-8`. ISSUE-WALLSR |
| L7 | SelectPill stays open when Tab leaves it | **Still there** (certain) | `ui/SelectPill.vue:174-181` closes on an outside click only; the key handler (`:262-274`) has no Tab branch and there is no `focusout`. ISSUE-UIBLOCKS |
| L8 | Settings search: listbox roles, `kbd` label, count not announced | **Fixed**, #408 | `settings/shell/SettingsSearch.vue:34-38, 67-71` |
| L9 | OSK: Shift state not exposed; a button nested in the space key | **Still there** (certain) | `ui/OnScreenKeyboard.vue:113-130` has no `aria-pressed` for `{shift}`; `:169` still builds `<span class="osk-space-label" role="button" tabindex="-1">` inside the key. ISSUE-OSK |
| L10 | `role="status"` mounted together with its text | **Still there**, and the pattern spread (certain) | The five from the audit: `settings/categories/SecuritySettings.vue:33`, `settings/categories/security/AdminAccessSection.vue:22`, `settings/shared/DefaultEditNote.vue:3`, `plugins/overlays/EmbedOverlay.vue:18`, `settings/tabs/content/PhotoUpload.vue:25-29`. New since: 12 `settings/categories/screens/Screen*Section.vue` notes (`v-if="note.text"` with `role="status"`), `ScreenPairingForm.vue:37, 65`, `ThisBrowserSettings.vue:62-65`, `DefaultScreenSettings.vue:53`. ISSUE-STATUS |
| L11 | Light theme non-text contrast: field border, switch tracks | **Still there** (certain; owner decision) | `styles/theme.css:7` `--line: #dde3e8` (1.29:1 on white), `:65` `--switch-track-off` = 28% ink on white (about 1.8:1); fields use `--line` (`ui/TextField.vue:153`). ISSUE-BOUNDS |
| L12 | Photo alt is the filename; caption alt repeats; image has no size | **Fixed**, #407 | `PhotoSlideshow.vue:76, 88, 97` `alt=""`; `plugins/renderers/ImageWithCaption.vue:4` `alt=""`, and the image fills a sized box (`:39-48`) |
| L13 | "Loading images..." / "Loading themes..." | **Fixed**, #410 | `PhotoSlideshow.vue:52, 108`, `ThemeSelector.vue:4` |
| L14 | "Previous Service", "Enter Fullscreen", "Web Services" | **Fixed**, #410 | `WebServiceViewer.vue:11, 20`, `NotificationSystem.vue:114-115` |
| L15 | `aria-label="Calvin"` on a bare span | **Fixed**, #407 and #408 | `BarLogo.vue:6-7`, `settings/shell/SettingsTopBar.vue:15` |
| L16 | Hand-styled buttons outside `ui/` | **Partly fixed** (certain) | Done in #410: `PluginSections.vue:23-26`. Still there: `settings/shared/DefaultEditNote.vue:5, 13` (and the "×" glyph named "Dismiss"), `PluginActions.vue:7`, `settings/tabs/layout/keyboard/ActionPicker.vue:27, 52`, `RebootCombo.vue:8, 19`. `controlLint` was not extended. ISSUE-BUTTONS |
| L17 | `OrderingManager.vue` is dead code | **Still there** (certain) | `settings/specialized/OrderingManager.vue`, exported at `settings/specialized/index.js:10`, imported only by its spec; allowlist entries at `frontend/tests/unit/styles/allowlists/plugins.js:14, 32`. ISSUE-BUTTONS |
| L18 | No `main` landmark, no `h1` | **Fixed**, #408 | `App.vue:6`, `views/Settings.vue:3`. The dashboard has no `h1`, as the plan chose |
| L19 | Lock screen: "Check that the server is running…" | **Fixed**, #410 | `settings/auth/AuthLockScreen.vue:30` |
| L20 | "Choose Files", "Successfully uploaded…", error clears itself | **Fixed**, #410 | `PluginSections.vue:23-37` (mounted `role="status"` note), `settings/categories/PluginsCategory.vue:643-651` |
| L21 | `theme-color` fixed to the dark value; preconnect to own origin | **Still there** (certain) | `frontend/index.html:8, 12`; `useTheme.js` never touches the meta. The preconnect is also audit 2's P5. ISSUE-HEAD |
| L22 | Plugin icons read aloud | **Fixed**, #407 | `plugins/renderers/StatusRenderer.vue:18, 34, 55`, `MetricDashboard.vue:11` |
| L23 | Display check spinner turns under reduced motion | **Not a defect** | `styles/base.css:92-100` has cut every animation to one 0.001 ms run under `prefers-reduced-motion: reduce` since June, so `settings/shared/DisplayCheckDialog.vue:1727` does not turn. Nothing to do |
| L24 | The CI guards miss M2-M5 | **Partly fixed** (certain) | Done: the `--focus-ring` contrast pair (#404) and forced-colours cases in `frontend/tests/e2e/ui-gallery.spec.js:115, 195` and four other specs. Missing: `frontend/tests/e2e/a11y/fixtures/axe-audit.js:18, 43` still runs WCAG tags only, so `aria-allowed-role` and `landmark-unique` never run. That is why M14 passes CI. ISSUE-GUARD |
| L25 | 700/800 font faces imported | **Still there**, and one more was added (certain) | `styles/fonts.js:6, 8, 15, 19, 25, 26` (Schibsted Grotesk 700 and 800 are new). Type themes use 400/500/600 only (`styles/typeThemes.js:174-176`); only `dev/RendererGallery.vue:727, 740` asks for 700. ISSUE-HEAD |

## Design decisions the audit asked for

| # | Question | State | Note |
|---|---|---|---|
| 1 | Light-theme focus ring value | **Settled**, #404 | 75% `--focus` mixed with `--ink` (`styles/theme.css:18`) |
| 2 | Switch and field boundaries (L11, plan O1) | **Open**, owner | ISSUE-BOUNDS |
| 3 | Today marker vs focus cursor (plan O2) | **Open**, owner; **changed** | Today now has its own tokens (`styles/theme.css:331-332`: `--today-edge: var(--focus)`, `--today-tint`), drawn at `CalendarView.vue:2046-2050`. The focus ring moved to the darker `--focus-ring`, so in the light theme the two are no longer the same colour, but both are still amber. In Backlit `--focus-ring` equals `--focus`. Needs a browser and the owner. ISSUE-TODAY |
| 4 | Forced-colours look of the focus light | **Settled** in the plan (PR 2): the `Highlight` outline is enough | `ui/FocusPanel.vue:101` |
| 5 | Photo frame pause control (plan O3) | **Open**, owner | `PhotoSlideshow.vue` has previous and next (`:29, 37`) and no pause anywhere. ISSUE-PAUSE |
| 6 | Theme cards show a check mark (plan O4) | **Done** | `settings/specialized/ThemeSelector.vue:60` draws `mdiCheck` on the chosen card |

## The two add-ons recorded on calvin-kajl

| Add-on | State | Evidence |
|---|---|---|
| `text-wrap: balance` on SettingRow labels (the ramp label leaves "wake" alone on line 2 at 800x480; #403 review) | **Still there** (certain that the rule is missing; the orphan itself: browser) | `settings/shell/SettingRow.vue:55` has no `text-wrap`. ISSUE-UIBLOCKS |
| Dialog close button sits about 10px below the title's centre line (#405 review) | **Probably still there** (browser) | `ui/Dialog.vue:488-493`: the header is `align-items: flex-start` and the title has `line-height: 1.3`, so a 44px button is not centred on the title line. ISSUE-UIBLOCKS |

## What remains, grouped into lanes

Each group is one issue a lane could take.

### 1. Today marker vs focus cursor (wall, owner first) — ISSUE-TODAY
Today is an amber edge and tint; the keyboard focus ring on the wall is amber too. A mock should show an `--ink`
ring or a filled date number for today, in light and Backlit at 800x480, and the owner picks. Then one small PR
changes `--today-edge` and `--today-tint` (`styles/theme.css:331-332`); `todayTokens.spec.js` already guards the
tokens.

### 2. Photo frame pause control (wall, owner first) — ISSUE-PAUSE
The slideshow advances on its own with no pause (WCAG 2.2.2). A mock is needed for where a pause sits on a wall
without clutter; a keyboard action for pause may be enough on the wall, with a visible control only with a
pointer, next to previous and next.

### 3. Wall header controls for screen readers (wall) — ISSUE-WALLSR
- M14: remove `role="menu"` from the Popover in `dashboard/AdminOverflow.vue:7`; keep `haspopup="menu"`.
- L6: when `active`, `ui/IconButton.vue` adds a visually hidden " (changed)" to its name, so "Calendar view
  options" says that an option is on.
- Tests: a unit test that the ⋯ panel holds exactly one `role="menu"`; one for the IconButton name.

### 4. Switch and field boundaries in the light theme (Settings, owner first) — ISSUE-BOUNDS
Field borders are 1.29:1 and the off switch track is about 1.8:1; control boundaries need 3:1. The plan's
candidate is `color-mix(in srgb, var(--ink) 55%, var(--bg-1))` (3.63:1 on white), which makes every field and
switch heavier. Needs a gallery mock and the owner's choice, then a token change and a `themeContrast.spec.js`
pair. calvin-ibd0 (gallery text contrast) is separate and stays as it is.

### 5. `ui/` block details (Settings, lock screen) — ISSUE-UIBLOCKS
Plan PR 9 without L9 and L10, plus the two add-ons:
- L2 `SegmentedControl.vue:12`: the first segment takes the tab stop when nothing is selected.
- L3 `NumberStepper.vue:7, 17`: "Decrease {label}" / "Increase {label}"; `aria-disabled` at a bound.
- L4 `RangeSlider.vue:3-11`: `aria-valuetext` with the unit.
- L5 `PasswordField.vue:27`: drop `aria-pressed`.
- L7 `SelectPill.vue`: close on `focusout` when focus leaves both the panel and the trigger. Take care with the
  on-screen keyboard: `isKeyboardTap` (`:176`) already treats a tap on it as inside.
- Add-on: `text-wrap: balance` on `.setting-row__label`.
- Add-on: centre the Dialog close button on the title line.
- A shared-block PR: gallery screenshots before and after.

### 6. Status lines that a screen reader may skip (Settings) — ISSUE-STATUS
About 20 notes mount `role="status"` together with their text, so the line is often not announced. One fix
serves them all: `InlineNote` (or a small `StatusNote` wrapper) keeps the live element mounted and toggles its
text, and the call sites drop `v-if`. The twelve `Screen*Section.vue` notes share one shape, so the change is
mechanical there.

### 7. Hand-styled buttons and dead code (Settings) — ISSUE-BUTTONS
Plan PR 10. `DefaultEditNote`, `ActionPicker` and `RebootCombo` move to `Button` / `IconButton`; `controlLint`
flags any `<button class=…>` outside `components/ui/`; `OrderingManager.vue`, its export, spec and allowlist
entries are deleted. `PluginActions.vue` is only used by `PluginCard.vue`, which calvin-c25j.3 retires: leave it
to that lane.

### 8. Head and fonts (phone) — ISSUE-HEAD
Plan PR 11. Two `theme-color` metas kept in step by `useTheme`; drop the own-origin preconnect; drop the 700 and
800 font imports (six lines now) and point the two `dev/RendererGallery.vue` rules at `var(--weight-title)`.

### 9. On-screen keyboard semantics — ISSUE-OSK
L9: `aria-pressed` on Shift; the layout name in the space bar stops being a nested `role="button"`.

### 10. CI guard for roles and landmarks (tests) — ISSUE-GUARD
The rest of plan PR 8: a second axe pass with `aria-allowed-role` and `landmark-unique`. It must land after
ISSUE-WALLSR, or it will fail on M14. The guest page has its own `main` (`views/GuestShare.vue:2`) and is not
nested in `App.vue`'s, so `landmark-unique` should pass there; a run will tell.

## Nits (report only)

- `PluginActions.vue:105-108` still says "Saving...", "Testing...", "Fetching...", "Loading..." with three
  dots. It goes away with `PluginCard` (calvin-c25j.3).
- `service/IframeViewer.vue:17, 138-139` keeps "CORS" in comments and a `console.log`; not user-facing, but
  `logDebug` is the house logger.
- `service/IframeViewer.vue` is still on the role lint allowlist and the control lint baseline
  (`frontend/tests/unit/styles/allowlists/content.js:15, 39`); the baseline is history, the allowlist entry is
  real.
- L1's move to native `<dialog>` is not worth a lane now: the open stack and the inert handling cover Escape
  and the page behind, and the kiosk's WebKit would need checking first.
- The fix plan (`docs/design/2026-11-22-frontend-audit-plan.md`) still says "All 16 … and all 25 … are still
  open". This note supersedes that line.
- The second audit ([2026-11-22-frontend-audit-2.md](../design/2026-11-22-frontend-audit-2.md), calvin-4hb8) is
  outside this triage. Its S1, S2 and P1 were merged (#412, #413, #414).
