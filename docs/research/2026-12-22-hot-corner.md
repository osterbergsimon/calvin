# Is the hot corner needed? (calvin-iys3, CLV-620)

Status: research, report only. No product code changed.

**Short answer.** The job is needed; the press-and-hold is not. On a touch wall with **Hide controls** on, something
must bring the page dots, the calendar arrows and Settings back. Today that is a faint eye icon in one corner that has
to be held for half a second. I recommend replacing it with a labelled **Show controls** button that appears for a few
seconds after any touch (direction B). One bug should not wait for that decision: where a web page fills the corner,
the hold does nothing.

## Open questions for the owner

1. **Which of your screens have Hide controls on?** The corner only exists on those. I did not query the live server.
   If none do, the bug can wait and direction B is less urgent.
2. **May a small button appear for about 6 seconds after each touch?** You asked for content touches not to bring the
   controls back (calvin-hgy). They still would not: only the one button appears. *I recommend yes.*
3. **On a page where a web page fills that corner, may the button stay visible all the time?** Calvin can't notice a
   touch inside a web page. *I recommend yes, there only.*
4. **May anyone at the wall choose "Keep controls on" without the admin password?** Hiding them already needs no
   password. *I recommend yes.*

**Method.** Read at `origin/develop` 8beaa0746, with the git history and the issues. Nothing was built or run, and no
kiosk was touched. Paths are under `frontend/src/` unless they say otherwise. Calvin keeps no usage counts, so every
"how often" below is my estimate.

## 1. How it works today

- **When it exists.** Only on the dashboard, and only while controls are hidden (`views/Dashboard.vue:14`). Hide
  controls is off by default (`stores/config.js:79`), so a default install never shows the corner.
- **What you see.** An eye icon on a dark gradient, 64 px square, bottom left, at 55 % opacity
  (`utils/hotCorner.js:9-14`).
- **What you do.** Hold it for 0.5 s. The controls come back and stay until 60 s pass without use
  (`stores/config.js:545-598`). A short tap goes through to the calendar or photo underneath.
- **How it is built.** The icon ignores touches (`components/MinimalUIOverlay.vue:77`). A listener on the whole window
  compares the press position with a square it calculates itself (`composables/useHotCornerReveal.js`).
- **Settings.** Four rows in Settings › Screens › (Default or a screen) › Controls: Show-controls corner, Corner
  visibility, Corner size, Hold for (`utils/screenOverrides.js:241-307`). They show only while Hide controls is on.
  Next to them are Hide controls, Keep the clock bar when hidden and Tap anywhere to show controls.
- **Who else depends on the corner's position.** The ⋯ menu's "Hide controls?" question names the corner and the hold
  time. The phone's floating Settings button and the floating connection pill each try to stay out of its way. The
  calendar leaves out its row of arrows while only the corner could bring it back (`components/CalendarView.vue:375`).

## 2. Why it exists

| Date | Change | Reason given |
|---|---|---|
| 2025-11-13 | `9c47de145` 60 s temporary reveal, from a button | "for accessing settings" |
| 2026-06-28 | `6cf58005f` any tap brings the controls up | touch and focus light work |
| 2026-06-30 | `3a94ab5d1` hot corner (calvin-hgy) | touching the calendar kept bringing the controls back; the way back should be deliberate. Tap anywhere became an option, off by default |
| 2026-06-30 | `51819df54` position, opacity, Off | the always-visible corner was "distracting on a wall display" |
| 2026-07-01 | `eb06b2bd5` press and hold, size, hold time (calvin-arv) | the corner took taps meant for the content under it. Off was removed because it could lock people out |
| 2026-11-01 | `7f2f2b18e` Hide controls per screen (calvin-hi6w) | hiding a wall must not hide a laptop |
| 2026-11-08 | calvin-4118 closed | a screen's controls can be changed from any browser |
| 2026-11-12 | `44ebe7d61` Settings button on the phone dashboard | a phone is the setup device and should not need the ⋯ menu |

Two things follow. The hold solved a real problem: an always-present button covers content. And the original job,
reaching Settings, has largely moved to the phone since then.

`DESIGN.md` says nothing about the corner. The iconbutton doc sets it aside as "bespoke, setting-driven". The settings
scope audit wanted its four settings per screen, which is done. The pairing doc lists it among the items that move up
for the pairing strip. The cog study lists it in a manual touch check; I found no recorded result.

## 3. What it is for, and for whom

What disappears with Hide controls: the ⋯ menu, region headers (calendar ‹ › Today and view switch, photo and web page
arrows, fullscreen), and the clock bar with its page dots unless **Keep the clock bar when hidden** is on. There is no
swipe between pages anywhere in the code.

| Job | Who | How often (estimate) | Other ways today |
|---|---|---|---|
| Change page | family, touch wall | daily, if there are several pages | page dots if the clock bar is kept; remote |
| Next week, Today, change view | family, touch wall | several times a week | remote |
| Next photo, fullscreen | family, touch wall | now and then | remote |
| Open Settings at the wall | admin | rare; needs the password | phone, computer, key 7 |
| Lock layout | admin | very rare | Settings |
| Stop hiding controls | admin | very rare | Settings › Screens from any device |

So it is mostly a **family** control for paging, not an admin door. That is the opposite of how it was first described.

| Device | Is the corner needed? |
|---|---|
| **Touch wall** | **Yes.** By default it is the only touch way back. |
| **Remote or keyboard wall** | No. Remote buttons work with controls hidden, and key 7 opens Settings by default (`backend/app/main.py:226`). The icon is shown anyway. |
| **Desktop browser** | Rarely. Holding a mouse button is unusual; Tab then Enter works, and so does opening `/settings`. |
| **Phone** | Not for Settings, which has its own button. Still the only way to the calendar arrows if controls are hidden there. |

**If it were removed today with nothing in its place:** a touch wall with the default settings would have no way at the
wall to change page, week or photo. Someone would need a phone or computer to undo Hide controls.

**What the other ways miss**

- **Tap anywhere** needs no learning, but every touch brings back all the controls, and the owner turned that down as
  the default. It also fails over web pages.
- **Phone or computer** does the admin jobs well and the family's paging not at all.
- **Remote** does everything, if there is one.

## 4. Problems

**Bugs** (settled by the code; not reproduced on a device)

1. **A web page under the corner blocks it.** The press lands inside the web page and never reaches Calvin's window.
   Tap anywhere fails the same way. With no remote and no clock bar along that edge, the wall has no touch way back.
   → **calvin-v99a**
2. **On a screen waiting to be paired, the icon and its press area don't line up.** The icon is drawn above the pairing
   strip; the press is still measured from the bottom of the window. → **calvin-dkrx**
3. **The ⋯ menu can't undo Hide controls.** During a temporary reveal it offers Hide controls again. The code meant to
   bring controls back can never run, because the menu isn't there while controls are hidden. → **calvin-rmr2**
4. **On a phone with the corner at bottom right**, the connection pill covers the floating Settings button.
   → **calvin-jl1n**

**Design problems** (all covered by **calvin-lf8d**)

- **Hard to find.** Nothing on the wall says "hold". The tooltip that does can't appear, because the icon ignores the
  pointer. Only the person who chose Hide controls at the wall sees the instruction, once. A guest taps the eye,
  nothing happens, and they conclude it is broken.
- **No response while pressing.** The earlier version brightened on press; the hold version doesn't.
- **Hard for some hands.** Half a second of holding with less than 12 px of drift is difficult with a tremor, and the
  bottom left corner can be out of reach on a high or low mount. The hold time and corner can be changed, but only by
  the admin.
- **Can be invisible.** At Corner visibility 0 a sighted person has nothing to find.
- **Screen reader and keyboard.** It is a real button named "Show controls", and Tab then Enter works. But if Enter has
  been given an action under Remote & keys, that action takes the key press instead
  (`components/KeyboardHandler.vue:116-138`).
- **Not calm either.** Hide controls is meant for a calm wall, and the corner is a permanent smudge on it, even on
  screens that nobody can touch.
- **Four settings for one button.** Three of them tune the side effects of holding.

**Accidental triggers are not a problem.** The hold and the drift limit prevent them, and one would only show the
controls for a minute. Any replacement has to stay as harmless.

## 5. Directions

### A. Keep the corner and improve it

- **The family sees** the same eye icon. While they press, a ring fills around it. A short tap on it shows "Hold to
  show controls".
- **Work:** fix calvin-v99a and calvin-dkrx, add the ring and the hint, hide the icon on screens without touch or mouse.
- **Migration:** none.
- **For:** small, and nothing to relearn. **Against:** still a hold, still a permanent icon, still four settings. To
  catch the short tap, the icon has to take taps from the content again, which calvin-arv removed.

### B. A "Show controls" button that appears after a touch (recommended)

- **The family sees** nothing at rest. They touch the wall anywhere, and the touch does what it does today. A labelled
  **Show controls** button also appears in the chosen corner for about 6 seconds. One tap on it brings the controls back
  until 60 s pass without use.
- **Over a web page** the button stays visible, because Calvin can't notice the touch.
- **In the ⋯ menu** they can choose **Keep controls on** (calvin-rmr2).
- **On a remote-only wall** nothing appears. With a keyboard, Tab brings the button up.
- **For:** people touch a screen first when they don't know what to do, and that is exactly what makes the button
  appear. It has words, needs no hold, leaves the wall calmer than today, and takes one corner setting instead of four.
- **Against:** the button covers a little content for 6 seconds after each touch, and it is one tap more than Tap
  anywhere. It needs a mock and a check on the Pi 3B+.

### C. Remove the corner and turn Tap anywhere on

- **The family sees** all the controls come back with any touch.
- **Migration:** every screen with hidden controls gets Tap anywhere turned on.
- **For:** the least code, and nothing to learn. **Against:** it brings back the behaviour the owner had removed in
  calvin-hgy, moves the calendar each time its row of arrows returns, and leaves web page screens with no touch way
  back at all. The setting stays available for people who prefer it, so this is a choice they already have.

## 6. Recommendation

**B, after a mock.** It keeps both rules the owner set (content touches don't bring the controls back; the way back
doesn't take taps meant for content) and removes the hold that was only there to satisfy the second one. A would polish
something people still have to be told about. C undoes an owner decision.

Order:

1. **calvin-v99a** now if any wall shows web pages with controls hidden. Otherwise let B cover it.
2. **calvin-rmr2**, which is useful under every direction.
3. Mock and owner decision for **calvin-lf8d**, then build it. It also covers calvin-dkrx, so fix that one separately
   only if B is turned down.
4. **calvin-jl1n** whenever convenient.

### Migration for people who use the corner today

- The chosen corner is kept and becomes the button's corner.
- Holding that corner still works for one release, so nobody's habit breaks on the day of the update.
- Corner visibility, Corner size and Hold for leave Settings. Button size follows **Dashboard size**.
- The three old keys are still accepted and ignored, so an old backup restores without errors
  (`backend/app/schemas/config_update.py:347-349`).
- Searching Settings for "hot corner", "corner size" or "hold for" lands on the corner row.
- Tap anywhere keeps its value and its meaning. Someone who had Corner visibility at 0 still gets an empty wall.
- The release note says: "Touch the screen, then tap Show controls."

## 7. Acceptance checks for direction B

On touch at 800×480 with Hide controls on, unless a line says otherwise:

1. At rest, no part of the button is visible over a calendar, a photo or a plugin region.
2. Tapping a calendar event opens the event, does **not** bring the controls back, and shows the button.
3. One tap on the button shows the controls. They hide again after 60 s without use, not while someone is using them.
4. The button leaves about 6 s after the last touch. After that, a tap in the corner reaches the content.
5. With a web page filling the corner, the button is visible at rest and one tap shows the controls.
6. The touch that ends the photo frame only ends it, as today, and the button is then showing.
7. On a screen waiting to be paired, the button sits above the pairing strip and works.
8. With no touch and no mouse, the button never appears after a remote press.
9. Tab reaches the button and makes it visible. Enter and Space press it, also when Enter has an action of its own. A
   screen reader reads "Show controls, button".
10. The button is at least 48 px high, meets text contrast over light and dark photos, and doesn't move under reduced
    motion.
11. In all four corners, at 390 px and 800×480, it never covers the connection pill or the phone's Settings button.
12. The ⋯ menu's question reads: touch the screen, then tap Show controls.
13. A screen set to top right before the update has its button top right after it, and holding there still works.
14. On the Pi 3B+, showing the button doesn't move or redraw the calendar layout.

## 8. Issues

| Issue | What | Priority |
|---|---|---|
| calvin-lf8d | Replace the corner with the button (owner decision, mock first) | P2 |
| calvin-v99a | Web page under the corner blocks the way back | P2 |
| calvin-dkrx | Press area ignores the pairing strip | P3 |
| calvin-rmr2 | ⋯ menu: Keep controls on | P3 |
| calvin-jl1n | Phone: connection pill covers Settings | P3 |

All five were filed by this study and link back to **calvin-iys3**. No existing issue covered them, so none was updated.

**Nits, not filed**

- The focus light option still reads "Only while controls show" (`utils/screenOverrides.js:128`), but since calvin-3xz9
  the light follows touches and keys, whether or not controls are hidden (`composables/useFocusLight.js`).
- The search entry for Effects and focus light lists "hot corner" (`components/settings/settingsRegistry.js:221`), which
  isn't on that page.
- `ConnectionStatus.vue:191` reads the corner without the shared clean-up, so an old saved "off" puts the pill on top of
  the corner.
- Default key 7 opens Settings and is also half of the reboot combo (keys 1 and 7 held for 10 s). Starting the combo
  with controls hidden opens Settings on the way.
