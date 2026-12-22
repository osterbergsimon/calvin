# Share links: set and show the space limit

Status: design spec for a build lane (CLV-612). Issue: calvin-0glp. Do calvin-hx4a first (see [Build order](#build-order)).
Read at `origin/develop` 8c2312496. Everything here comes from reading the code; nothing was run.

## Questions for the owner

None of these stops the build. Without an answer, the lane builds the recommendation.

1. **May the owner change the limits of a link that already exists?** Recommended: yes. Today the only way to give
   a full link more room is to revoke it and send a new one, and the guest must then scan and install again.
2. **Does the default stay at 500 photos and 2 GB?** Recommended: yes. No existing link changes.
3. **Should the guest see how much room is left before the link is full?** Recommended: no. It says how much others
   have sent, and a guest can't act on it. They are told only when the link is full.
4. **A photo shared from the gallery that no phone claims within an hour: does it keep counting?** Recommended: yes,
   as it works now (PR #381). Reasons are under [Unclaimed photos](#unclaimed-photos).

## What is there now

| Fact | Where |
|---|---|
| Creating a link takes `max_photos` (1 to 100,000, default 500) and `max_mb` (1 MB to 1 TB, default 2048) | `backend/app/api/routes/share.py:357-364`, `backend/app/security/share_links.py:45-46` |
| Changing a link takes only the name and "guests see all"; any other key is refused | `share.py:367-373` |
| The list already returns `uploadCount`, `uploadBytes`, `maxPhotos` and `maxBytes` | `share_links.py:85-88` |
| The form has a **Photo limit** (100, 500 or 2,000) and nothing for space | `frontend/src/components/settings/tabs/content/ShareLinksSection.vue:42-48, 225-229` |
| The frontend client can't send `max_mb` | `frontend/src/services/shareApi.js:16-30` |
| A row shows "12 photos", never the limit or the space used | `ShareLinksSection.vue:285-288` |
| The user guide tells owners to use the API for the space limit | `docs/configuration/SHARE_LINKS.md`, "Create a link" |

Four problems follow:

1. **"2,000 photos" can stop early with no explanation.** 2 GB over 2,000 photos is about 1 MB each; over 500 it is
   about 4 MB each. Photos are stored at up to 2560 px on the long side (`backend/app/services/guest_image.py:26`),
   and a detailed one can pass 1 MB (an estimate, not measured).
2. **The owner can't see that a link is full**, nor which limit stopped it.
3. **The guest gets one error line per photo.** The page sends photos one at a time and keeps going after a refusal
   (`frontend/src/views/GuestShare.vue:284-304`), so 30 photos to a full link give 30 uploads and 30 lines.
   After a share from the gallery the page says only "12 couldn't be added.", in the green success style
   (`GuestShare.vue:70, 232-239`).
4. **Deleting photos doesn't make room.** Photos the owner deletes in Manage photos still count (calvin-hx4a).

## Approaches considered

| Approach | For | Against |
|---|---|---|
| **A. A second pill, "Space limit", beside "Photo limit"; both can be edited later (chosen)** | Uses the two limits the server already enforces and the blocks the form already has | One more row in the form |
| B. One "Size" choice that sets both limits | One decision | Links made with other values fit no choice; hides which limit stopped the link |
| C. Drop the photo limit and keep only space | One limit | Owners think in photos; removes something that works |

## Design

### Where the limit is set

In **Settings › Content › Photos › Share links**, in the create form and in a new edit form.

- **Space limit** is a `SelectPill` in a `SettingRow`, directly under **Photo limit**.
- Options, with the MB value sent: 500 MB (500), 1 GB (1024), **2 GB (2048, default)**, 5 GB (5120), 10 GB (10240).
  There is no "No limit": the limit is what keeps a leaked link from filling the disk.
- A link whose saved limit is not in the list (made through the API) shows it as an extra option, such as "300 MB",
  in numeric order. The same goes for the photo limit. `SelectPill` shows an empty label otherwise.
- **Rename becomes Edit.** It opens the same inline form under the row, now with name, photo limit and space limit.
  The row keeps the same number of controls, which matters on a phone because a row's actions never wrap
  (`docs/design/frontend-doctrine.md` §4.4). The "Guests see all photos" switch stays on the row. The folder can't be
  changed.
- Save sends only what changed. If nothing changed, the form closes without a request.
- A limit may be set below what the link already holds. Nothing is deleted; the link is simply full.

### What the owner sees

- Each row gets a third line with both limits: `132 of 500 photos · 148 MB of 2 GB`.
- A full link that hasn't expired gets a fourth line in the `warn` tone. It is a line and not a `Tag`, because the
  row's actions are already four controls wide at 390 px.
- No usage bar: `ProgressBar` is for a task under way (doctrine §5).
- No notification and nothing on the wall. The guest is told to ask the owner.
- Sizes use the existing `bytes` format (`frontend/src/utils/formatters.js:34`) without a trailing `.0`: "2 GB", not
  "2.0 GB". Do this in a small shared helper and leave the formatter alone, because plugins use it. Zero is "0 MB".

### What "full" means

The server decides and sends `full`, so the owner's page and the guest's page always agree. A link is full when either:

- it holds as many photos as its photo limit, or
- the room left is less than 2 MB, or less than a tenth of the space limit if that is smaller. That is too little to
  count on for another photo.

The exact check for each photo stays as it is (`share.py:306-309`). `full` only drives what the pages say.

A large photo can be refused while the link still has room for smaller ones. That photo gets its own line and the rest
of the batch carries on.

### What the guest sees

- **Opening a full link:** the page loads as usual with **Add photos** disabled and one `warn` note under it. The photos
  already sent stay visible and removable.
- **Filling up during a batch:** the page stops sending, says how many were added and how many weren't, and shows the
  same note.
- **Removing a photo** asks the server again, so **Add photos** comes back when there is room.
- **Sharing from the gallery:** the same outcome lines and note after the redirect.
- The guest never sees a size, a count of others' photos, or which limit was reached.

The page also stops after the first refusal for the other causes that would repeat for every photo: Calvin's disk is
full, too many photos in ten minutes, and Local photos is off.

### Unclaimed photos

A gallery share that arrives without the phone's cookie waits under a one-time claim for an hour
(`share_links.py:52-55, 361-386`). calvin-aobu first asked for unclaimed photos to stop counting after that hour.
PR #381 did the opposite. **Keep what PR #381 built.**

| Option | Result |
|---|---|
| **Keep the photo and keep counting it (recommended, as now)** | The limits always match what is on the disk |
| Keep the photo, stop counting it | Breaks the limit: anyone with the link could send without a cookie, wait an hour and repeat until the disk is nearly full |
| Delete the photo after an hour | Removes a photo that is already on the wall and that the guest was told was added |
| Let the claim work for longer | Leaves an identity token usable for longer, for a rare case |

It rarely matters. The page that opens after a share claims the photos at once, and with "Guests see all photos" on
(the default) every guest can see and remove them anyway. With it off, the owner can delete the photo in Manage photos,
which makes room once calvin-hx4a is done. The interface needs no text for this; the user guide already explains it.

## Copy

### Owner

| Where | Text |
|---|---|
| Form row label | **Space limit** |
| Form row description | **The link stops at whichever limit comes first.** |
| Photo limit description (unchanged) | The link stops taking photos after this many. |
| Row button (was Rename) | **Edit**, read aloud as "Edit Grandma" |
| Edit form | Fields **Name**, **Photo limit**, **Space limit**; buttons **Save** and **Cancel**; **Saving…** while saving |
| Edit form, limit at or below what is used (`warn`) | **The link already holds this much, so it will be full. No photos are deleted.** |
| Usage line | **132 of 500 photos · 148 MB of 2 GB** |
| Full line (`warn`) | **Full. Raise a limit or delete some of its photos to take more.** |
| Saved (spoken) | **Grandma saved.** |
| Save failed | **Couldn't change this link. Try again.** |

### Guest

| When | Text |
|---|---|
| Full, note under Add photos (`warn`) | **This link is full. Ask the person who sent it to make room.** |
| Full, guests see only their own photos, and this phone has some (`warn`) | **This link is full. Remove one of your photos, or ask the person who sent it to make room.** |
| Batch stopped because the link is full (`ok`, then `err`) | **7 photos added.** then **5 photos weren't added.** |
| One photo too big for the room left (`err`) | **IMG_2041.png: This photo needs more room than the link has left.** |
| Calvin's disk is full (`err`) | **Calvin is out of space for photos. 5 photos weren't added.** |
| Too many photos in ten minutes (`err`) | **Too many photos at once. Try again in 42 seconds. 5 photos weren't added.** |

When guests see everyone's photos, the note does not suggest removing one: that would invite them to delete someone
else's.

## Layouts

### Settings, phone (390)

```
+--------------------------------------+
| Your links                           |
| +----------------------------------+ |
| | Grandma                          | |
| | Folder Guests · Created 1 Nov ·  | |
| | Guests see all photos            | |
| | Last used today                  | |
| | 500 of 500 photos · 612 MB of    | |
| | 2 GB                             | |
| | Full. Raise a limit or delete    | |  <- warn
| | some of its photos to take more. | |
| |  (o ) [Show QR] [Edit] [Revoke]  | |
| +----------------------------------+ |
|                                      |
| Name                                 |  <- after Edit
| [ Grandma                          ] |
| Photo limit                          |
| The link stops taking photos after   |
| this many.                           |
| [ 500 photos                     v ] |
| Space limit                          |
| The link stops at whichever limit    |
| comes first.                         |
| [ 2 GB                           v ] |
| [Save] [Cancel]                      |
+--------------------------------------+
```

### Settings, 1280

```
+------------+-----------------------------------------------------------------+
| Content    | Share links                                                     |
|            | Guest photos                                      [Create link] |
|            | Let guests add photos to one folder in Local photos ...         |
|            |                                                                 |
|            | New share link                                                  |
|            |   Name                     [ Grandma                          ] |
|            |   Folder in Local photos   [ Guests                           ] |
|            |   Link works for                            [ Until revoked v ] |
|            |   Photo limit                                  [ 500 photos v ] |
|            |   The link stops taking photos after this many.                 |
|            |   Space limit                                        [ 2 GB v ] |
|            |   The link stops at whichever limit comes first.                |
|            |   Guests see all photos                                   ( o)  |
|            |   [Create] [Cancel]                                             |
|            |                                                                 |
|            | Your links                                                      |
|            | +-------------------------------------------------------------+ |
|            | | Grandma                    ( o) [Show QR] [Edit] [Revoke]   | |
|            | | Folder Guests · Created 1 Nov · Guests see all photos       | |
|            | | Last used today                                             | |
|            | | 132 of 500 photos · 148 MB of 2 GB                          | |
|            | +-------------------------------------------------------------+ |
+------------+-----------------------------------------------------------------+
```

### Guest page, phone (390)

```
 Opened when full                         Filled up during a batch
+--------------------------------------+ +--------------------------------------+
| (logo) Add photos for Grandma        | | (logo) Add photos for Grandma        |
|                                      | |                                      |
| +----------------------------------+ | | +----------------------------------+ |
| |     Add photos   (disabled)      | | | |     Add photos   (disabled)      | |
| +----------------------------------+ | | +----------------------------------+ |
| ! This link is full. Ask the person  | | ! This link is full. Ask the person  |
|   who sent it to make room.          | |   who sent it to make room.          |
|                                      | | v 7 photos added.                    |
| Photos added with this link          | | x 5 photos weren't added.            |
| [img x] [img x] [img x]              | |                                      |
| [img x] [img x] [img x]              | | Photos added with this link          |
|                                      | | [img x] [img x] [img x]              |
+--------------------------------------+ +--------------------------------------+
```

### Guest page, 1280

The same single column, centred at `--guest-max-w`. There is no separate layout.

```
|                    +--------------------------------------+                    |
|                    | (logo) Add photos for Grandma        |                    |
|                    | [       Add photos (disabled)      ] |                    |
|                    | ! This link is full. Ask the person  |                    |
|                    |   who sent it to make room.          |                    |
|                    | Photos added with this link          |                    |
|                    | [img x] [img x] [img x] [img x]      |                    |
|                    +--------------------------------------+                    |
```

## API change

Everything is added; nothing is removed or renamed. Saved links need no migration.

| Route | Change |
|---|---|
| `PATCH /api/share/links/{id}` | Also takes `max_photos` (1 to 100,000) and `max_mb` (1 to 1,048,576) as strict integers. Left out or null means unchanged. "Nothing to change" now covers all four fields |
| `GET`, `POST`, `PATCH /api/share/links` | Each link gains `full` |
| `GET /api/guest/{token}` | Gains `full`, and no numbers |
| `POST /api/guest/{token}/uploads` | The answer gains `full`; each entry in `failed` gains `code` |
| The same route when nothing was saved | Status stays 400 and `detail` gains `full`. `detail.code` is the photos' shared code when they all failed for the same reason, else `upload_failed` as now |
| `POST /share/{token}/receive` | The redirect gains `&full=1` when a photo was refused because the link is full |

Codes for a refused photo: `link_full`, `no_room_for_photo`, `disk_full`, `rate_limited`, `invalid_photo`,
`save_failed`, `share_link_invalid`.

Notes for the builder:

- `_save_one` returns a plain string for a refusal (`share.py:293-333`). It needs to return a code with the message.
- `ShareLinkStore.update` (`share_links.py:254`) gains `max_photos` and `max_bytes`. The upload path re-reads the link
  for each photo (`share.py:302`), so a new limit applies from the next photo.
- When the space is already used up, skip decoding, as the photo limit does (`share.py:256-265`).
- Compute `full` from the usage helper in calvin-hx4a, not from the raw records.
- `UpdateLinkBody` is in the API snapshot: update `backend/tests/contract/openapi.json` and run `npm run gen:api`.

## Files to change

- Backend: `api/routes/share.py`, `security/share_links.py`
- Frontend: `ShareLinksSection.vue`, `GuestShare.vue`, `services/shareApi.js`, and `stores/shareLinks.js` (one
  `updateLink(id, changes)` in place of `renameLink`; `setGuestsSeeAll` can call it)
- Mocks: `frontend/tests/e2e/phone/fixtures/api-mock.js:962-978` and `guest-mock.js`
- `docs/configuration/SHARE_LINKS.md`: add the space limit and Edit, say what a full link looks like, drop the `max_mb`
  API note, and replace "2 GB in total" in the security notes with the link's space limit

## Acceptance checks

Server:

1. Changing `max_mb` or `max_photos` changes only that field. A string, 0, a value over the maximum and an unknown key
   each give 422.
2. Raising the limit of a full link lets the next upload in, at the same address.
3. Lowering a limit below what is used deletes nothing, and the link reports `full: true`.
4. `full` is true at the photo limit, and true when the room left is under the margin. It is false again after a guest
   removes a photo or the owner deletes one in Manage photos.
5. A photo too big for the room left gets `no_room_for_photo`, and a smaller one in the same request is saved.
6. The guest routes never return a count, a size used or a limit of the link.
7. The parallel upload tests still pass (`test_share_links.py:693, 720`), and so does the unclaimed photo test (`:904`).

Settings:

8. The form starts at 2 GB and sends `max_mb: 2048`. Choosing 5 GB sends 5120.
9. A row reads "132 of 500 photos · 148 MB of 2 GB". A full row has the warn line; an expired one does not.
10. Edit sends only what changed, sends nothing when nothing changed, and keeps the duplicate name message.
11. A link with a 300 MB limit shows "300 MB" in Edit.

Guest page:

12. A full link opens with Add photos disabled and one note, and the photos are still listed.
13. Twelve photos where the eighth finds the link full: eight requests, "7 photos added.", "5 photos weren't added.",
    and no line per photo.
14. Removing a photo enables Add photos again without a reload.
15. A gallery share to a full link shows the failure in the error style, not the success style.
16. The outcome is announced once, including how many weren't added.

Both: no sideways scroll at 390 px, correct at 1280 px, light and dark, and the a11y suite passes. No text contains
"quota", "bytes", "MiB" or "API".

## Build order

1. **calvin-hx4a** (bug, backend): count only photos that still exist. The "delete some of its photos" advice is untrue
   until this is in.
2. **calvin-0glp**: this spec, in one lane. The server and page changes depend on each other.

calvin-oq9n also touches this form and upload path: it suggests 30 days as the default for "Link works for", and
decoding guest photos off the main loop. Don't run it at the same time as this lane.

## Small things, not filed

- If the claim request itself fails, the page forgets the claim (`GuestShare.vue:263-272`) and has already removed it
  from the address (`:240-242`), so a reload within the hour can't try again. Keeping it until it succeeds would make
  unclaimed photos rarer still.
- With the **Expired** tag, a row has five items that can't wrap. By reading, that looks tight at 390 px; check it
  when shooting the new rows.
- "File too large. Maximum size is 25MB" (`guest_image.py:58`) is missing the space before the unit.

## Issues

- Filed: **calvin-hx4a**, photos deleted in Manage photos still count against the link's limits
- Updated: **calvin-0glp**, with a pointer to this spec and the build order
- Related, not changed: calvin-oq9n, calvin-sgsb, calvin-aobu (closed), calvin-p954 (closed), calvin-mwqo (closed)
