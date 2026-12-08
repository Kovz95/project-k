# Stock Alerts on the iPhone — plan

**Date:** 2026-12-08 · **Status:** live 2026-12-08 (deploy 8d6fc8d5, prod check passed; tab bar fixed for iOS 27 in 1a1a12ae; checked on an iPhone: tabs, sign-up, test notification) · **Depends on:** the Inbox in viz (in-app
channels P1–P6, live stream), the site login (P8 Step 2)

## 1. Goal

Stock alerts on the phone, the way the Discord iOS app gave them:

- an icon on the iPhone home screen that opens straight into the Inbox,
  full-screen, signed in;
- a lock-screen notification when an alert fires, even with the app closed;
  tapping it opens that alert;
- the unread count on the app icon.

## 2. What exists today

- **Live alerts.** Each trigger is stored in `inbox_notifications`, and
  `InboxService.StreamNotifications` streams it (backfill after an id, then a
  heartbeat every 20 s). viz's `/api/sa/inbox/stream` re-sends it as
  Server-Sent Events to each tab's `InboxLiveProvider`, which updates the
  feeds and counts and pings (toast, sound, desktop notification) by these
  rules: worker status at level `info` never pings, alerts only in muted
  channels don't ping, and an alert already on screen doesn't ping.
- **A narrow Inbox.** `InboxContainer` measures itself: under 720 px the
  channel column becomes a dropdown. The Inbox pop-out (`?popout=inbox`,
  `lib/popout.ts`) already renders the Inbox alone, with no viz chrome and no
  `AutoSaveManager`.
- **Nothing installable.** There's no web app manifest, service worker or
  home-screen icon (`/favicon.png` isn't there either). The section's shell
  has no phone layout: the sidebar is a fixed 12 rem column.
- **Login.** One password, an HMAC-signed cookie valid 30 days from sign-in
  (not renewed). Every path except `/login`, `/logout`, `/healthz` and
  `/api/auth/status` needs it.

## 3. Approach

| | A. Installable web app + Web Push | B. Native wrapper (Capacitor) | C. Native app |
|---|---|---|---|
| Home-screen icon, full screen | yes ("Add to Home Screen") | yes (TestFlight / App Store) | yes |
| Lock-screen notifications | yes, iOS 16.4+ for home-screen web apps | yes (APNs) | yes |
| Cost | none | Apple Developer Program, $99/yr | same |
| Build | the existing deploy | a macOS build (GitHub macOS runner), signing, TestFlight builds expire every 90 days | a second codebase |
| Updates | every deploy, at once | web content at once; the shell needs a rebuild | App Store releases |

**A.** iPhone Web Push goes through Apple's push service (APNs) like a native
app's notifications. B adds cost and a release process for the same
result, and Apple often rejects apps that are mostly a website (guideline
4.2). C isn't worth it for one person's alerts.

## 4. The phone app

**Address.** `/?app=alerts#/stock-alerts/inbox`, with the short form `/app`,
which the server answers with a 302 to that address (after the login, like any
page). `lib/phoneApp.ts` reads the flag once at boot (`isPhoneApp`), names the
window `stock-alerts-app` so a reload keeps the mode, and `lib/nav.tsx` keeps
`app=alerts` in the query on every navigation, as it does `popout=inbox`.

**What it renders** (App.tsx, like the pop-out): `shell/PhoneApp.tsx` only. No
NavBar, StatusBar, banners, viz shortcuts, `AutoSaveManager` (a phone's
autosave would overwrite the shared workspace, the kiosk hazard),
`WorkspaceWallsPrompt` or `AddToWallDialog`.

- A full-height column in the page's flow (`h-full` of `#root`): the page, then
  a bottom tab bar with room for the home bar. Below an opaque status bar
  (`apple-mobile-web-app-status-bar-style: black`, no `viewport-fit=cover`).
  The first build drew under a translucent status bar and sized the column with
  `100dvh`; on an iPhone with iOS 27.2 that cut the tab bar off, and a fixed
  column was hit-tested 62 pt below where it was drawn (iOS keeps a 62 pt
  status-bar band in home-screen apps, WebKit bug 301994), so the tabs couldn't
  be tapped. Measured 2026-12-08 with a temporary tap reporter (removed once
  the tabs worked; it's in commit f01ccc9b if it's needed again). Don't use
  `position: fixed` or `vh`/`dvh` for the shell.
- Tabs: **Inbox** (unread badge) · **Alerts** (the list) · **Add** (Add
  Alert) · **More** (the rest of the section's pages, notification settings,
  "Open the full site", sign out).
- Every section route works (the same page components as the section, exported
  from `StockAlertsSection.tsx`). The Inbox already has a narrow layout; on the
  phone the Alerts list folds its filter column behind a **Filters** button, and
  Add Alert stacks into one column (settings, conditions, then Add alert /
  Cancel). Other pages keep their desktop layout, so wide tables scroll
  sideways. `#/stock-alerts` alone → the Inbox; the Dashboard is
  `#/stock-alerts/dashboard` (the More page links it there).
- The live provider runs, with toasts at the top of the screen, so an alert
  that lands while you're on another tab still shows.
- Hidden in phone mode: Pop out / Keep on top, the keyboard shortcuts button,
  "Open in Charts" (Charts is a desktop page), the pop-out's quiet setting.
- Coming back from the background (`visibilitychange`): the live provider
  reconnects if it has heard nothing for 45 s (iOS suspends a backgrounded
  app's connections), and the inbox queries refetch.
- The app icon's badge follows the unread count (unmuted channels, the
  sidebar badge's number) through `navigator.setAppBadge`.
- Opened in Safari rather than from the home screen: a one-line banner explains
  Share → Add to Home Screen (iOS allows notifications only there).

**Installable.** `client/public/manifest.webmanifest` ("Stock Alerts",
`display: standalone`, start URL as above, dark theme colours, icons 192 /
512 / maskable 512), `/apple-touch-icon.png` (180), all generated from one SVG
(`client/public/icons/icon.svg`). The manifest link and the
Apple meta tags are added at boot in phone mode only, so desktop viz doesn't
offer itself as an installable app.

## 5. Push notifications

**Signing a phone up** (More → Notifications, or the Inbox's bell):
1. "Turn on notifications" (a tap: iOS asks for permission only from one).
2. Register `/sw.js`, `Notification.requestPermission()`,
   `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`.
3. `push-actions.subscribePush` stores the subscription with this device's
   settings: **which channels** (default: every channel that isn't muted, as
   the in-app ping does; or a chosen list) and **failed / skipped jobs** (on
   by default, as in-app).
4. "Send a test" pushes one notification to this device; "Turn off"
   unsubscribes and deletes it. Other signed-up devices are listed with
   "Remove".

**The sender** (`server/stockAlerts/push/`, viz-owned, started by
`server/index.ts` only):
- One `StreamNotifications` call for the server, held while at least one
  device is signed up, resumed from the last id it handled (kept in the devices
  file, so a restart doesn't lose alerts stored meanwhile; a resync, or an
  alert older than 15 minutes, is skipped instead of flooding the phone after an
  outage). Reconnects with backoff (2 s doubling to 60 s).
- New alerts are batched for 2 s (a scheduler run stores its alerts together),
  then per device: the alerts it wants, by the same rules as the in-app ping
  (moved into `lib/inbox-ping.ts`, shared by both) plus the device's channel
  list. One alert → its title and summary; several → "12 new alerts" with the
  first three titles.
- Payload: title, body, the Inbox address to open (the alert's channel when it
  went to one), the unread count for the badge, a tag. Sent with `TTL` 12 h and
  `Urgency: high`, VAPID-signed (`web-push` 3.6.7 builds the request; the
  server sends it with fetch). A `404`/`410` from the push service deletes the
  device; other errors are recorded on it and shown in its settings.
- Keys: `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` in viz's `.env` if set, else
  generated once into `data/push-vapid.json`. Subject `VAPID_SUBJECT`, default
  `https://stockalertappkovich.com`. Devices in `data/push-devices.json`. Both
  are in `/opt/reit-viz/data`, which the deploy backs up.

**The service worker** (`client/public/sw.js`): `push` shows the
notification and sets the badge; `notificationclick` focuses the app (it posts
the address to the page, which navigates) or opens it at that address. No
fetch handler and no offline cache, so pages load exactly as they do now and a
deploy still shows up on the next load.

## 6. Server and security

- **Open paths.** The manifest, `/sw.js`, `/apple-touch-icon.png` and
  `/icons/*` are served without the login: they're static and hold no data, and
  iOS fetches the manifest and icon without the session cookie.
- **Push endpoints.** `subscribePush` only accepts `https` endpoints on the
  browsers' push services (`web.push.apple.com`, `fcm.googleapis.com`,
  `*.push.services.mozilla.com`, `*.notify.windows.com`), so the server never
  posts to an address of someone's choosing. Local tests can allow
  `http://127.0.0.1` with `VIZ_PUSH_ALLOW_LOCAL=1`.
- **Session renewal.** A session cookie older than 7 days is re-issued for
  another 30 on the next request, so the phone stays signed in while it's used
  at least monthly. Changing the password still signs everyone out.

## 7. Files

New:
- `client/src/lib/phoneApp.ts`, `client/src/stock-alerts/shell/PhoneApp.tsx`,
  `client/src/stock-alerts/viz/phone/` (More page, install banner, push
  settings, push client).
- `client/src/stock-alerts/lib/inbox-ping.ts` (the ping rules, from the live
  provider), `client/src/stock-alerts/lib/inbox-badge.ts`.
- `client/public/manifest.webmanifest`, `sw.js`, `apple-touch-icon.png`,
  `icons/`.
- `server/stockAlerts/push/` (store, keys, sender, watcher),
  `server/stockAlerts/vizActions/push-actions.ts` + client stub.
- `scripts/phone-app.test.ts`, `scripts/push.test.ts`,
  `scripts/make-app-icons.mjs`.

Changed: `App.tsx`, `lib/nav.tsx`, `inbox-live-provider.tsx`,
`inbox-notify-settings.tsx`, `inbox-window.tsx`, `InboxContainer.tsx`,
`chart-link.tsx`, `StockAlertsSection.tsx` (exports its routes),
`AlertsContainer.tsx` and `AddAlertForm.tsx` (the phone layouts),
`.github/workflows/deploy-stack.yml` (runs the two new tests),
`server/auth.ts`, `server/index.ts`, `package.json` (`web-push`), root
`.gitignore` (`reit-viz/data/push-*.json`), `CLAUDE.md`.

## 8. Testing

- Unit (`npx tsx --test`): the ping rules; per-device filtering and batching
  with a fake stream and sender; resume, resync and stale-alert skipping;
  `410` removal; endpoint validation; a real `web-push` request decrypted
  with the test device's key (payload, `TTL`, `Urgency`, VAPID header);
  open paths and session renewal (`auth.test.ts`).
- Browser, headless Chrome at iPhone size (390 × 844) against the source with
  the Stock Alerts calls stubbed (Docker is off): phone mode boots with
  no viz chrome, tabs switch pages and keep `app=alerts`, Inbox renders cards
  and the channel dropdown, the badge follows unread, "Open in Charts" is
  hidden, desktop viz is unchanged. Push sign-up with `subscribe` stubbed in the
  page to a local receiver: subscribe → stored → "Send a test" → the receiver
  decrypts the notification.
  Done 2026-12-08: 44 checks pass (also a live alert's toast at the top and
  the tab badge, a tapped notification opening its channel, a reload without
  `?app` staying in the app, Turn off forgetting the device). The built server,
  run from a scratch folder, answers `/app` with the 302, serves the install
  files, writes `push-vapid.json` on first use and refuses a push endpoint on
  an unknown host.
- Prod after deploy (verify-prod on a throwaway branch): manifest, `sw.js` and
  icons load without the login, `/app` redirects, the phone app renders,
  `getPushStatus` answers with a key. The real check is on the iPhone (§9).

## 9. On the iPhone (after the deploy)

1. Safari → `stockalertappkovich.com/app`, sign in.
2. Share → **Add to Home Screen** → Add.
3. Open **Stock Alerts** from the home screen and sign in once more: the app
   keeps its own cookies, separate from Safari's.
4. More → Notifications → **Turn on notifications** → Allow → **Send a test**.

## 10. Decisions (recommended defaults, change any)

- Opens on the Inbox; tabs Inbox · Alerts · Add · More.
- Push follows the in-app ping rules: every unmuted channel, plus failed and
  skipped jobs; per device you can pick channels instead.
- Discord delivery stays as it is (its own switch).
- Session renewal as in §6.

## 11. Later (not in this build)

- Phone layouts for the Alerts list and Add Alert (they work, but are wide).
- Offline: the last feed cached for opening without signal.
- Actions on the notification (Star, Mark read): iOS doesn't show them for
  web apps yet.
