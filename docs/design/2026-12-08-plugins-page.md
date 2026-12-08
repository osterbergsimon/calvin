# Settings › Plugins: a page that answers "are my plugins all right?" (calvin-7w5s)

Status: owner picked direction B on 2026-12-08; questions 2–8 stand at their defaults (CLV-553). Docs and mocks
only. The owner, 2026-12-08: "It does not feel natural to use." Their
stumbles: the Update button sits in the Install section's list, not on the installed plugin; Mealie shows no update
status at all; there is no "up to date" and no "check for updates".

Mocks: [mocks/plugins-page/](mocks/plugins-page/index.html) (`?s=a1`, `b1` … `b5`, `c1`; PNGs in
`mocks/plugins-page/png/<frame>-390.png` and `-1280.png`, light above dark). Audit shots:
`mocks/plugins-page/audit/`. Folds in [the updates design](../superpowers/specs/2026-12-08-updates-design.md)
§5.1 (P1–P7, owner-approved defaults) without redesigning it; §5 below says what moves.

Base: develop @ 151371b1. Lane CLV-552 (calvin-nzhd.1) is changing `PluginCard` now (required Calvin version, states
P2–P4); this design sits on develop as it is and does not depend on that lane's markup.

## 1. Audit

Run in the app (Vite dev server on 127.0.0.1 with the e2e API mock, `frontend/tests/e2e/phone/fixtures/api-mock.js`,
extended in a throwaway spec with a realistic household: ICS calendar 1.0.0 with 1.1.0 in the catalog; Mealie 2.2.0
installed from a branch while the catalog's `main` has 2.1.0; Homey turned off by a load error; a background plugin;
two themes, one that no longer loads). Shot at 390×844 (touch), 800×480 (the wall, `?kiosk=pi-panel`) and 1280, light
and dark. File references are to develop @ 151371b1.

### 1.1 The jobs, walked

| Job | How it goes today | Friction |
| --- | --- | --- |
| See whether my plugins are all right | Read eight cards, each with a toggle, a version and "Used by 1 source" | Nothing says "up to date" or "checked at"; a broken plugin reads "Turned off · 1 source" with no reason (F4); there is no Check now (F3) |
| Update a plugin | ICS shows **Update to v1.1.0** on its card *and* **Update** in the catalog list further down | Two buttons for one job, in two places (F1). Both call install without `force`, so both end in "already installed" (updates spec §1) |
| See Mealie's status | Installed card: "v2.2.0 · Used by 1 source"; catalog row: "v2.1.0 · Installed · Add a source" | The catalog row shows *its* version beside *Installed*, so it reads as if 2.1.0 is installed; nothing says Mealie came from a branch or that Calvin can't check it (F2) |
| Find and install from the catalog | Scroll past every installed card to **Install**, search, **Install** | Installed plugins are listed again in the catalog, with their own actions (F1); on a phone the catalog starts about 1,500 px down the page (F7) |
| Install from a GitHub address or a file | Two closed disclosures at the very bottom | Fine once found; the trust warning only appears in a dialog after a choice (F8) |
| Add a source and set it up, test it | "Used by 1 source" / "Add a source" links to Content; Edit → Test connection in the source dialog | Works, but nothing on the Plugins page says which page or screen a plugin shows on (F9) |
| Change a plugin's own settings | **Settings ›** expands under the card | Hidden while the plugin is off, so a plugin that can't start can't be fixed here (F4); ICS's settings expand to an empty section with a stuck "Testing..." button (Also noticed) |
| Turn off | The card's toggle, with a confirm | Fine |
| Remove | **Uninstall** on every card, full weight, next to the toggle | Eight red-text buttons at rest; the most destructive action is the most repeated one (F5) |
| See why a plugin is broken | The plugin card: "Turned off · 1 source". Content › its source: "Couldn't reach Homey: the address answered 401." | The reason is in Content, not on the plugin (F4) |
| Themes | Mixed into the plugin cards; a separate Theme filter | A theme that no longer loads says so but offers nothing to do; themes made in the editor (calvin-dugi.2) have no list here yet (F10) |

### 1.2 Findings

- **F1 Two lists, one plugin.** Installed (`PluginManager`) and Install (`PluginInstaller`) both list every installed
  plugin, each with actions: the card's **Update to v…**
  (`frontend/src/components/settings/specialized/PluginCard.vue:55-64`) and the catalog row's
  **Update** / **Installed** + **Add a source**
  (`frontend/src/components/settings/specialized/PluginInstaller.vue:64-82`). The owner's
  "Update is in the Install section" is the second one: it is the primary orange button on a long list, so it is the
  one the eye finds.
- **F2 Status exists only as "a newer one is on main".** `catalogUpdates`
  (`frontend/src/components/settings/categories/PluginsCategory.vue:220-232`) compares
  the installed version with the catalog's `main`. Equal, older or not in the catalog all draw nothing, so "up to
  date", "newer than the catalog" and "from somewhere Calvin can't check" look the same. Calvin does not record where
  a plugin was installed from (the stored manifest keeps `_installed_packages` only,
  `backend/app/services/plugin_installer.py:288`).
- **F3 No check, no time.** The catalog is enumerated once per page load
  (`frontend/src/components/settings/categories/PluginsCategory.vue:632-633`); nothing
  says when, and there is no way to ask again.
- **F4 Broken is "Turned off".** The card's summary never reads `error_message`
  (`frontend/src/components/settings/specialized/PluginCard.vue:21-25`); only the install toast
  does (`frontend/src/components/settings/categories/PluginsCategory.vue:313-315`).
  Content shows the same reason on the source. **Settings** is `v-if="plugin.enabled"`
  (`frontend/src/components/settings/specialized/PluginCard.vue:66`).
- **F5 Every card is a toolbar.** Toggle, Update, Settings and Uninstall share one row whose actions never wrap
  (`frontend/src/components/ui/ListRow.vue:147-150`); at 390 the ICS card's buttons squeeze until
  "Update to v1.1.0" overflows its button (`audit/11-card-ICS--390--light.png`). Uninstall is on all eight cards.
- **F6 Reinstall is the dangerous path, one tap away.** "Another GitHub address" lists installed plugins with
  **Reinstall** (force), which uninstalls before it checks the new copy
  (`frontend/src/components/settings/specialized/PluginInstaller.vue:213-222`; updates
  spec §1).
- **F7 Long page, filters that scroll away.** At 390 the page is 3,448 px (both lists on one page), and the kind tabs
  scroll sideways, hiding Theme and Background (`audit/02-installed--390--light.png`); at 800×480 one card fits
  under the tabs (`audit/02-installed--800--light.png`).
- **F8 The trust warning comes late.** The "only install from people you trust" text is in the pip dialog
  (`frontend/src/components/settings/categories/PluginsCategory.vue:96-119`), shown only
  for plugins with Python packages; GitHub and file installs say nothing before.
- **F9 "Used by 1 source" says nothing about where.** The link goes to Content; the page or screen is one more step.
- **F10 Themes have no home.** Theme cards borrow the plugin card (toggle hidden, Uninstall kept); the custom themes
  of calvin-dugi.2 are not listed (calvin-dugi lane 3 puts them here).

Overflow check: no horizontal page scroll at any width (`document.scrollWidth` = viewport); the overflow is inside
the ICS card's buttons.

## 2. Directions

Each direction is a whole page: what is on it, in what order, what lives on a plugin's own card or page; then layout
and copy. All three use only Calvin's tokens and Settings blocks (`SettingsSection`, `ListRow`, `Tag`, `Button`,
`ToggleSwitch`, `InlineNote`, `Tabs`, `TextField`); none adds a token.

### A. Fix it in place (mock `a1`)

Keep **Installed** then **Install**. Add an **Updates** strip on top ("1 update ready. Checked today at 09:12."
**Check now**, and the P7 household switch). Each installed card gets one state line under its meta (P1–P6, "Up to
date", "Newer than the catalog's 2.1.0. Installed from the branch …", "Can't start: …") and one contextual button
(**Update to v1.1.0**, **Try again**, or **Settings**); Uninstall and the rest move into a **More** menu. The catalog
lists only what isn't installed; an installed plugin's row says "Installed. Show it above". GitHub and file fold into
one row at the end.

- For: smallest build (two components change); nothing moves to a new page.
- Against: still two lists on one page, and the catalog still starts below every installed card (1,500 px down
  at 390 in the mock, with only four plugins); a card still carries kind, version, sources, state
  and two to three controls; settings still expand inline; More hides Uninstall but adds a menu to every card.

### B. Your plugins, and a page for each (mock `b1`–`b5`), recommended

The page answers one question first, then lists, then offers to add.

```
┌ Plugins ─────────────────────────────────────────────┐
│ 1 update ready, 1 plugin can't start.   (display)     │
│ The rest are up to date. Checked today at 09:12.      │
│ [Check now]                                           │
├ Your plugins ────────────────────────────────────────┤
│ ● ICS calendar      Update to 1.1.0 ready   [Update] │
│ ● Homey             Can't start: …                 › │
│ ● Mealie            Newer than the catalog, …      › │
│ ● Local photos      Up to date                     › │
│ ○ Web page          Turned off. Its 1 source …     › │
├──────────────────────────────────────────────────────┤
│ [Add a plugin]                                        │
├ Themes ──────────────────────────────────────────────┤
│ Fjord · Evening (made here) · Midnight (needs …)   › │
│ [Make a theme] [Add from a file]                      │
├ Updates ─────────────────────────────────────────────┤
│ Update plugins automatically                    (  ) │
└──────────────────────────────────────────────────────┘
```

- **The verdict** (one line in `--font-display` at `--text-display`, 1.45rem on a phone) is the page's one bold move:
  "Everything is up to date.", "1 update ready.", "1 update ready, 1 plugin can't start.", "Couldn't check for
  updates. Calvin will try again in 10 minutes." Under it the check time and **Check now**. With two or more updates
  the verdict also offers **Update all (2)** (secondary; the rows keep the orange).
- **Your plugins**: one `ListRow` per plugin; lead lamp (ok, warn for an update, err, hollow for off); name; one
  state line; trailing either **Update** (the page's only orange, P1 on the row itself) or a chevron. The whole row
  opens the plugin's page. No kind filter: a household has 5–15 plugins; a search field appears above 12. Order: the
  user's (install order), never re-sorted by state, so nothing moves under the finger.
- **A plugin's page** (`b2`, `b3`, `b5`): a Settings sub-page (the phone stack already has them; wide shows a
  "Plugins" back link above the name). Sections in this order:
  1. a problem, when there is one (err `InlineNote` with the reason in words and one action: **Check the key in
     Content**, **Try again**);
  2. **Version**: the version and its state in one line ("1.0.0. Version 1.1.0 is ready"; "2.2.0, newer than the
     Calvin catalog's 2.1.0"), where it came from ("From the Calvin catalog. Checked today at 09:12."; "Installed
     from github.com/…, branch cpl-14-mealie-layouts. Calvin checks only the catalog for updates, so it can't tell
     you when this branch changes."; "Installed from a file."), then the action (**Update to 1.1.0**, **Check now**,
     **Go back to 2.1.0**, **Install again from this branch**), then P7's "Don't update this one automatically"
     (shown only while the household switch is on, and never for a plugin not from the catalog);
  3. **Settings** (the plugin-level schema form, today's expanded card body), also while the plugin is off;
  4. **Where it shows**: its sources, each with the page or screen it is on, and **Add a source** (to Content's
     provider flow);
  5. **Turn off or remove**: the on/off switch with its consequence, then **Uninstall {name}** with its consequence
     ("Uninstalling removes Mealie and its 1 source.").
- **Add a plugin** (`b4`): its own sub-page. Search, kind tabs (wrapping, never scrolled out of sight), catalog rows
  with **Add**; an installed plugin's row says "Added. Open it" and opens its page; P4 is a disabled **Add** with the
  reason. Below, **Somewhere else**: the trust sentence once, then **From a GitHub address** and **From a file**, each
  a sub-page with today's fields. The catalog list never offers Update or Reinstall (F1, F6).
- **Themes** (calvin-dugi lane 3): installed and made-here themes, each row opening the theme's page (where it is
  used, Edit for a made-here theme, Save as a file, Remove). **Make a theme** opens the theme editor;
  **Add from a file** the existing theme file dialog. Picking a theme for a screen stays in Screens › Look.
- **Updates**: the P7 household switch, at the bottom: it is set once, and the verdict already says what is pending.

For: fixes all of F1–F10; each plugin has exactly one place for its update, status, settings, sources and removal;
with six plugins and three themes the mock is 1,290 px at 390, and on the 800×480 wall the verdict and the
first two rows are on the first screen. Against: a new sub-page and
route; settings are one tap further away than today's inline expand; the biggest build.

### C. Needs you first (mock `c1`)

One page sorted by attention: **Needs you** (updates and problems, each with its action), **Everything else is up to
date** (checked time, Check now; each row opens in place with its details and actions), **Add a plugin** (search and
the first few catalog rows, **Browse all**, GitHub or file).

- For: the most direct answer to "what should I do"; no sub-pages.
- Against: a row jumps from one group to the other when its state changes (an update installs, a check finds a
  problem), which breaks "nothing moves under the finger"; open-in-place rows carry today's toolbar problem (F5) into
  the body; three different row shapes on one page.

## 3. Recommendation

**B.** The owner's three stumbles are one problem: a plugin's state and its actions are spread over two lists and
none of them says "fine". B gives each plugin one row that always states its condition and one page that holds
everything about it, and moves the catalog out of the way so it can never compete with an installed plugin's Update.
From C it keeps the opening answer (as a sentence, not a re-sorted list); from A it keeps the copy of every state.

### Plan (F3)

New screen, no new token. Colours: `--bg-0` `#eef1f4`/`#0e1316` (page), `--bg-1` `#ffffff`/`#151c21` (panels),
`--ink` `#1b242b`/`#eaf0f3`, `--ink-2` `#5d6b75`/`#9aa7b0` (state lines), `--focus` `#e08a1e`/`#f3b052` (Update only,
and the on switch), `--err-text` `#76302b`/`#eda7a1` with `--ok`/`--warn`/`--err` lamps. Type: verdict and a plugin
page's name `--font-display` 600 at `--text-display` (1.45rem under 700px); section headings `--font-ui` 600 at
`--text-label`; row names 500 at `--text-label`; state lines `--text-meta` in `--ink-2` or their tone's text colour;
versions `--font-data` only where two versions are compared. Spacing: `--gap-6` between sections (`--gap-5` on a
phone), rows `--row-min` 3.5rem with `--gap-3` × `--gap-4` padding, 44px targets throughout. Principles:

1. **The page answers first.** One sentence says whether anything needs you; the rest is evidence.
2. **A plugin lives in one place.** Its update, state, settings, sources and removal are on its row or its page,
   never in the catalog.
3. **Every row states its condition**, including "Up to date"; silence is never a state.
4. **Orange is only Update.** Add a plugin, Check now and Uninstall are quiet; the eye goes to what is pending.
5. **Nothing moves under the finger.** Rows keep their order; a state changes the line, not the place.

Critique against the brief, revised: a first plan put **Update ICS calendar** in the verdict *and* on the row, and
**Add a plugin** in orange: three oranges for two jobs, which is the F1 problem again. Both are secondary now. A
first B2 offered "Don't update this one automatically" on a branch-installed Mealie, which automatic updates never
touch; it is now a sentence saying so. Section titles in the mocks are sentence case rather than `SettingsSection`'s
tracked capitals (question 6).

## 4. Copy

| State | Row line | Plugin page, Version |
| --- | --- | --- |
| Up to date | Up to date | "1.3.0, up to date" / "From the Calvin catalog. Checked today at 09:12." |
| Update ready (P1) | Update to 1.1.0 ready + **Update** | "1.0.0. Version 1.1.0 is ready" + **Update to 1.1.0**, "Your source and its settings stay as they are." |
| Updating | Updating to 1.1.0… (button busy) | the same, on the button |
| Newer needs a newer Calvin (P2) | Up to date for this Calvin | P2's note and **Update Calvin** |
| Off: needs a newer Calvin (P3) | Off until Calvin is updated (warn) | P3's note and actions |
| Update didn't work (P5) | Couldn't update, 2.1.0 still in use (err) | P5's note and **Try again** |
| Updated (P6) | Updated to 2.2.0 last night (ok, 7 days) | P6's note and **Go back to 2.1.0** |
| Newer than the catalog | Newer than the catalog, from a branch | "2.2.0, newer than the Calvin catalog's 2.1.0" + where from |
| Not from the catalog | Installed from a file / from {owner/repo} | "Calvin checks only the catalog for updates, so it can't tell you when this changes." |
| Can't start | Can't start: {reason in words} (err) | the problem block first |
| Turned off | Turned off. Its {n} source(s) aren't showing | the switch section |
| Catalog unreachable | (verdict) Couldn't check for updates. Calvin will try again in 10 minutes. | "Last checked yesterday at 21:40." |

The verdict picks the most urgent parts, at most two clauses: "Everything is up to date." / "{n} update(s) ready." /
"{n} plugin(s) can't start." / both joined with a comma.

## 5. What changes in the updates spec

Nothing in the mechanics (§2–§4) changes. In §5.1:

- **P1** stays on the installed plugin: on its row (**Update**, short) and on its page (**Update to 2.2.0**). The
  catalog list loses its **Update** and **Reinstall** (F1, F6); its install route keeps `force` only for the plugin
  page's **Install again from this branch**, through the staged update of §4.2.
- **P2, P3, P5, P6** notes move from the card's meta line to the plugin page's Version section; the row shows the
  short form from §4 above. "Nothing moves under the finger" holds on both.
- **P4** is on the Add a plugin page, as specified.
- **P7**: the household switch moves from "top of Plugins" to an **Updates** section at the bottom (the verdict is
  on top); the per-plugin exception is on the plugin's page, shown only while the household switch is on.
- **New, needs a line in §4.1:** `GET /api/plugins/updates` also returns `checked_at` and `check_error`; a
  `POST /api/plugins/updates/check` (admin, rate-limited to one a minute) refreshes the catalog cache for **Check
  now**. And each installed plugin records where it came from, `installed_from: {kind: catalog|github|local|zip,
  repo, ref}`, in its stored manifest, so the page can say "from a branch" or "from a file" (§4.1 already says such a
  plugin shows no update; this lets it say why). A plugin installed before this has `installed_from: null` and reads
  "From the Calvin catalog" when its id is in the catalog, otherwise "Installed before Calvin kept track of where
  from".
- **Mealie's case** (installed 2.2.0 from a branch, catalog 2.1.0) is not an update and not a downgrade offer: the
  page offers **Go back to the catalog's 2.1.0** as an explicit choice, through the staged update.

## 6. Build lanes

Each one PR to develop, after CLV-552 (calvin-nzhd.1) merges, since both touch `PluginCard`.

1. **Install origin and check time (backend, small).** Record `installed_from` at every install path; expose it and
   `error_message` on `/api/plugins/installed`; `checked_at`/`check_error` and the Check now route alongside
   calvin-nzhd.3a's `GET /api/plugins/updates` (or in it, if 3a has not merged). Tests: each install path records its
   origin, the check route's rate limit, old manifests read as `null`.
2. **The Plugins page (frontend).** Verdict, Your plugins rows (state line and lamp from the updates endpoint, falling
   back to today's catalog comparison until 3a lands), Add a plugin sub-page (today's `PluginInstaller` moved, minus
   installed rows' Update/Reinstall), Updates section. Unit tests per state line, phone e2e for the sub-page stack,
   a11y at 390, 800×480 and 1280, both themes; gallery entries for the row in every state of §4.
3. **A plugin's page (frontend).** New `PluginDetail` from `PluginCard`'s body plus Version, Where it shows, Turn off
   or remove; settings reachable while off; the problem block. `PluginCard` is retired. Tests as lane 2; gallery
   entry for the page in update-ready, from-a-branch, can't-start and off.
4. **Themes list** = calvin-dugi lane 3, built into the B shape (no separate design).

calvin-nzhd.3a/3b then fill P1/P5/P6/P7 into the slots lanes 2–3 made, instead of into `PluginCard`.

## 7. Open questions for the owner

Each has the default the lanes build if no answer comes.

1. **Direction.** Default: B.
2. **Settings one tap further away.** A plugin's settings move from an inline expand to its page. Default: yes; the
   row opens the page in one tap and most plugins have none.
3. **Kind filter on Your plugins.** Default: none; a search field appears above 12 plugins. The Add a plugin page
   keeps its kind tabs.
4. **Where the automatic-updates switch sits.** Default: an Updates section at the bottom of the page (the spec said
   top; the verdict now holds the top).
5. **Check now.** Default: shown in the verdict and on each plugin page, rate-limited to one check a minute.
6. **Section titles.** The mocks draw Settings section titles in sentence case. Default: keep `SettingsSection`'s
   look unchanged for consistency with every other category; a Settings-wide change is its own lane.
7. **Mealie from a branch.** Default: say "newer than the catalog, from a branch" and offer **Go back to the
   catalog's 2.1.0**; never offer it as an update.
8. **Older plugins with no recorded origin.** Default: in the catalog means "From the Calvin catalog"; otherwise
   "Installed before Calvin kept track of where from".

## Also noticed (not done here)

- `PluginActions` treats an empty `testing` object as busy, so ICS calendar's expanded Settings shows a disabled
  "Testing..." button nobody pressed (`frontend/src/components/PluginActions.vue:98,106`,
  `frontend/src/components/settings/specialized/PluginCard.vue:106`); and its Settings section
  is otherwise empty: the only plugin-level field is `display_order`, which draws nothing.
- Content › Web pages & apps: "Not on any page yet" and **Put it on a page** run together with no space
  (`frontend/src/components/settings/tabs/content/ServicesTab.vue:28-35`).
- A source of a plugin that can't start keeps its switch on in Content (`audit/10-source-open--390--light.png`).
