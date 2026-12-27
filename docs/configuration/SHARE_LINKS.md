# Share links: let guests add photos

A share link lets someone add photos to Calvin from their phone without the
admin password. Each link only adds photos to **one folder** in Local photos.
It can't open Settings, see your other photos or touch the machine Calvin runs
on, and you can turn it off at any time.

## Create a link

1. Open **Settings › Content › Photos** and find **Share links**.
2. Tap **Create link**.
3. Fill in:
   - **Name**: who it is for ("Grandma"), so you know which link to revoke.
   - **Folder in Local photos**: where the photos land. Calvin creates the
     folder if it doesn't exist (default `Guests`).
   - **Link works for**: until you revoke it, or 1 day, 1 week or 30 days.
   - **Photo limit**: how many photos the link can hold at once (default 500).
     Each link also stops at 2 GB of photos; the API takes `max_mb` to change
     that.
   - **Guests see all photos** (on by default): everyone using the link sees
     every photo added with it and can remove any of them. Turn it off so each
     guest sees and removes only the photos sent from their own phone.
4. Tap **Create**. A QR code and the link's address appear.

Scan the QR code with the guest's phone, or send them the address. You can
show the QR code again at any time with **Show QR**, and **Rename** a link
without changing its address.

The list shows each link's folder, when it was created and last used, whether
guests see all photos, and how many of the photos sent through it are still
there. The switch on each link changes **Guests see all photos** at any time.

A photo counts against the link's limits while its file is still in the link's
folder as Calvin wrote it. **Delete photos in Manage photos and the link has
room again.** Four cases differ:

- **Local photos is off:** Calvin shows every photo the link took in,
  including deleted ones.
- **The link's folder, or the hidden `.calvin-share` file in it, is missing**,
  for example because its drive isn't mounted: every photo keeps counting, and
  links to that folder take no new photos. See
  [When a link's folder is missing](#when-a-links-folder-is-missing).
- **You changed a file outside Calvin** (edited, renamed or moved it, or copied
  it back without its original time): it no longer counts, even if it is still
  in the folder. An edit that keeps the file in place can take a minute to show.
- **The photo drive is slow to answer**: after 3 seconds Calvin uses the number
  of photos the link took in, including deleted ones, until it can count again.

Only folders made for share links are part of Local photos: Calvin marks them
with a hidden `.calvin-share` file. Other subfolders you keep in the photos
folder (an archive, backups) stay out of the slideshow, as before. Pick a
folder of your own as a link's folder only if you want its photos on show.

## When a link's folder is missing

A guest is told their photos weren't added, and to tell the person who sent
them the link. The link's row in Settings says whether the folder or only its hidden
`.calvin-share` file is missing. Until that is solved, links to the folder take
no photos and you can't create a new link to it. Ways out:

- **Its drive isn't connected:** connect it.
- **You moved the folder:** put it back, with its hidden `.calvin-share` file.
- **Only `.calvin-share` is missing** (some copy tools skip hidden files): if
  the photos are in the folder, add an empty file with that name to it.
- **The folder is gone for good**, for example because you deleted it: revoke
  every link to it, then create a new one.

Then tap **Check again** on the row. It answers that the folder is found (or
that its links take photos again), that it still takes no photos, or that it
couldn't check (for example because the drive is slow to answer, or Local photos
is off). Two exceptions:

- A folder with no recorded photos left (none were ever sent, guests removed
  them all, or the links that sent them were revoked) is created again.
- If the disk under the drive holds an older copy of the same share folder,
  Calvin uses that copy and can't tell the drive is missing.

## What the guest sees

A page with one big **Add photos** button. It opens the phone's photo picker
(several photos at once is fine), shows progress while sending, and then
thumbnails of the photos added with the link. With **Guests see all photos**
on, that is every photo anyone added with the link, and the guest can remove
any of them. With it off, it is only the photos sent from that phone, and
another phone using the same link can't see or remove them.

A phone is recognised by a cookie in its browser, so two browsers on one phone
(Firefox and Chrome) count as two phones, and clearing the browser's site data
or opening the link at another address (`calvin.local` instead of the IP
address) starts afresh. The installed app shares the cookie of the browser it
was installed from. Photos shared from the gallery stay with the phone even
when Android sends the share without the cookie: the page that opens after
the share claims them. A share that nobody claims within an hour can no longer
be claimed by a phone: the photo stays in the link's folder, counts against
the link's photo limit, and is removed with the link's other photos if you
revoke the link and choose that option.

Calvin scales each photo down for display (longest side 2560 px), turns it
upright and removes the GPS location from its EXIF data. Only JPEG, PNG, WebP
and GIF images are accepted, up to 25 MB each. Animated GIFs are written again
too, at most 200 frames and 1280 px on the longest side.

**There is no moderation.** A guest's photo goes on the display as soon as it
arrives; nobody approves it first. Give links only to people you trust with
your screen, and remove a photo you don't want from Settings › Content ›
Photos › Local photos › Manage photos (or revoke the link with its photos).

## Install it on Android (share from the gallery)

1. Open the link in **Chrome** on the phone.
2. Tap **Install on this phone** on the page, or Chrome's **⋮ › Add to Home
   screen › Install**.
3. From now on, in Google Photos or the gallery: pick photos › **Share** ›
   **Calvin photos**. The photos are sent and the page confirms how many were
   added.

Firefox for Android can't install the page or add it to the Share menu; the
page says so and asks the guest to open the link in Chrome.

## iPhone and iPad

Open the link in Safari and tap **Share › Add to Home Screen**. The icon opens
the page with its **Add photos** button. iOS doesn't let web apps appear in the
Share menu, so sharing from the Photos app isn't available there.

## Revoke a link

Tap **Revoke** next to the link. It stops working immediately: the guest page
says the link no longer works, and uploads are refused. Photos already sent
stay in Local photos unless you turn on **Also remove the photos sent with
this link** (only that link's photos go; anything else in the folder stays).

## Security notes

- The link's address **is** the key. Anyone who has it can add photos to that
  folder (nothing else) until it is revoked or runs out. Give each person their
  own link, and revoke a link you no longer need.
- With **Guests see all photos** on (the default), **anyone holding the link
  can see and remove every photo added with it**, from any phone. It still
  reaches only that link's photos: not other photos in the folder, nor
  another link's. Turn it off for a link given to people who shouldn't remove
  each other's photos.
- Calvin stores only a hash of each link's secret in `share-links.json` next to
  `admin-auth.json` in the data directory. `share-links.key` sits in the same
  directory and lets Calvin show the address again, so **anyone who can read
  the data directory can work out every link's address**: the hash protects
  the links file on its own, not a copy of the whole directory. Keep the data
  directory private (both files are mode 0600) and revoke every link if a copy
  leaks. Deleting both files revokes every link. Links are not part of a
  backup.
- The secret part of the address and any one-time claim id are removed from
  Calvin's logs. A reverse
  proxy in front of Calvin keeps its own access log, which **does** record the
  full address: turn that log off for these paths, or treat the log file as
  secret.
- Wrong addresses are slowed down: a few wrong tries lock that device out of
  further wrong tries for a while. A working link is never locked out. Behind
  a reverse proxy every guest seems to come from the proxy, so set
  `CALVIN_TRUSTED_PROXIES` to the proxy's address; Calvin then counts each
  guest by the `X-Forwarded-For` address the proxy sends.
- Each link accepts at most 100 photos per 10 minutes from one IP address
  (the limit is per link and address, not per phone), plus its photo limit and
  2 GB in total. Calvin refuses guest photos when less than 512 MB of disk
  space is left.
- An upload from the guest page (one photo per request) may be at most 26 MB,
  and one Android share (all the shared photos at once) at most 256 MB; larger
  requests are refused before Calvin reads them. A request from another website to the share target is
  refused.

### On your home network

This is the expected setup: the guest's phone must be on the same Wi-Fi as
Calvin. Nothing else is needed.

### From the internet (only if you expose Calvin)

A guest away from home can only reach the link if you make Calvin reachable
from the internet (a reverse proxy, a tunnel or port forwarding) and set
`PUBLIC_URL` so the QR code uses that address. Know the risk before you do:

- Calvin's dashboard and its read-only API need no login on your home network.
  Exposed as a whole, **anyone on the internet could see your calendars and
  photos**. Expose only the paths a guest needs: `/share/`, `/api/guest/`,
  `/assets/`, `/sw.js`, `/favicon.svg`, `/icon-192.png`, `/icon-512.png` and
  `/apple-touch-icon.png`. For example, with Caddy:

  ```
  photos.example.com {
    @guest path /share/* /api/guest/* /assets/* /sw.js /favicon.svg /icon-*.png /apple-touch-icon.png
    handle @guest {
      # Refuse oversized uploads at the proxy (Calvin's own cap is 256 MB).
      request_body {
        max_size 256MB
      }
      reverse_proxy calvin.local:8000
    }
    respond 404
  }
  ```

  and start Calvin with `CALVIN_TRUSTED_PROXIES` set to the proxy's address
  (for Caddy on the same machine: `127.0.0.1`).

- Use HTTPS (the share target and home-screen install need it off the home
  network anyway).
- Give exposed links an expiry, and revoke them when the event is over.

## For developers

- Store: `backend/app/security/share_links.py`
- Routes: `backend/app/api/routes/share.py`; the guest routes are listed in
  `GUEST_ROUTES` in `backend/app/security/route_policy.py`.
  `backend/app/security/guest_gate.py` (pure ASGI middleware) resolves the
  token, caps the body and refuses a cross-site share target before any body
  is read; `backend/app/security/body_gate.py` counts the body as it arrives. The
  route policy repeats the token check for an app without them.
- The service worker (`frontend/public/sw.js`) leaves `/share/*` and
  `/api/guest/*` alone, so no share-link page or token URL is cached.
- What counts against a link's limits: `backend/app/services/share_link_usage.py`.
  Upload records are never removed because a file is missing.
- Photo checks: `backend/app/services/guest_image.py`
- Guest page: `frontend/src/views/GuestShare.vue`; admin list:
  `ShareLinksSection.vue` in Settings › Content.
