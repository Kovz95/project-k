# Inbox pop-out window — plan

**Date:** 2026-12-04 · **Status:** proposed · **Depends on:** the Inbox in viz
(merge plan P3, deployed)

## 1. Goal

A "Pop out" button on the Inbox opens it in a window of its own. You can move
the window anywhere (another monitor, beside viz) and keep it in view while you
use the rest of viz. New alerts show up there live. Where the browser allows it,
a "Keep on top" variant floats the window above everything else.

## 2. What exists today

- The Inbox is `#/stock-alerts/inbox` (`?channel=<id>` or `?view=starred` in the
  real query string). Its code under `client/src/stock-alerts/` is **generated**
  from `stockalert/apps/ui/web` until the merge plan's P8; changes to it go into
  the Next original and are re-ported.
- `StockAlertsLive` (App.tsx, every page except kiosk) holds one EventSource
  per tab on `/api/sa/inbox/stream`. It adds new alerts to the cached feeds,
  updates unread counts, shows a toast (plus sound and a desktop notification
  if turned on) and puts the unread count in the tab title.
- Two fixes in P6 that a pop-out relies on: the live provider's "is this
  alert already on screen" test now works in viz (it read the real pathname,
  always `/` there, so every alert raised a toast), and it closes its stream
  when a page is hidden into the back/forward cache, so streams don't pile up.
- The feed marks a view read up to the newest alert shown, whenever an
  unfiltered view is open and the document is visible (`InboxFeed.tsx`). Its
  keyboard shortcuts listen on `document` (`InboxContainer.tsx`,
  `InboxFeed.tsx`).
- The layout is `lg:grid-cols-[15rem_minmax(0,1fr)]`: below 1024 px wide the
  channel list stacks **above** the feed, so in a narrow window it pushes the
  alerts down.
- Kiosk mode (`?kiosk=1`, `lib/kiosk.ts`) already gives viz a chrome-less
  window. It also never mounts `AutoSaveManager`: a second window's 3 s autosave
  would write its stale workspace over the shared `__autosave__` row. **A
  pop-out has the same hazard.**

## 3. Options

| | A. Pop-out window | B. Keep on top (Document Picture-in-Picture) | C. Floating panel inside viz |
|---|---|---|---|
| Separate, movable window | yes | yes | no (inside the viz tab) |
| Stays above other windows | no: needs a second monitor or a side-by-side layout | **yes, above every app** | only over viz |
| Browsers | all | Chrome / Edge desktop (116+) only | all |
| Survives reloading viz | yes (its own page) | no: closes with the tab that opened it | no |
| Work | moderate | small on top of A | moderate |

**Recommendation: A, then B as an option on top of it.** B can host A's page
in an iframe, so the two share one implementation: the Inbox code runs
unchanged in its own document (keyboard, scrolling, visibility, live stream),
and B only adds the floating window around it. C doesn't meet "a separate
window", so it isn't planned.

## 4. A — the pop-out window

**Route.** `/?popout=inbox#/stock-alerts/inbox` (channel or view carried along).
`lib/popout.ts` reads the flag once at boot, like `isKiosk`.

**What a pop-out renders.** Only the Inbox: no NavBar, banners, StatusBar,
section sidebar, digit shortcuts, `AutoSaveManager`, `WorkspaceWallsPrompt` or
`AddToWallDialog`. App.tsx gates these on `!isKiosk` today; they'd gate on
`!isKiosk && !isPopout`. A thin header holds the channel switcher, the
Notifications menu and a "Return to viz" link.

**Compact layout.** Below a container width of about 640 px, the channel column
becomes a dropdown (unread counts in its options) above the feed. It's a
container query in `InboxContainer`, so the main Inbox gets it too when its
pane is narrow. This change is in generated code (see §6).

**Live data.** The pop-out runs its own `StockAlertsLive` (its own stream;
prod's nginx serves HTTP/2, so a second stream costs nothing). In the pop-out:

- no toasts, since the feed shows each alert as it lands;
- sound and desktop notifications follow the Notifications menu, as now;
- the window title is the unread count: "(3) Inbox".

**Opening it.**
- A "Pop out" button in the Inbox header, plus a command palette entry.
- `window.open(url, "stock-alerts-inbox", "popup,width,height,left,top")`. The
  window is named, so pressing the button again focuses the open one rather
  than opening a second.
- The pop-out remembers its size and position (localStorage, saved on resize
  and on close), so it reopens where you left it.

**Between windows** (`BroadcastChannel("stock-alerts-inbox")`):
- **Presence:** the pop-out says hello, sends a heartbeat every few seconds,
  and says goodbye on close. While it's alive, the other viz tabs skip alert
  toasts and the chime; their badge and title count still update. This is a
  setting in the Notifications menu ("While the inbox is popped out: no toasts
  here"), on by default.
- **Shared state:** marking read, starring and muting broadcast "inbox
  changed", and every window refetches its `["inbox"]` queries at once, so the
  badge in the main window drops the moment you read alerts in the pop-out.
- **Links:** "View", and P7's "Open in Charts", open in the main viz window
  (a message to it; it navigates and asks for focus). Navigating the small
  pop-out would replace the Inbox it exists to show.

**Read semantics.** As today: an unfiltered view that's open and visible marks
new alerts read as they arrive. An always-visible pop-out therefore reads
everything that lands in its view. Alternative: mark read only while the
pop-out has focus. **Decision needed (§9).**

## 5. B — Keep on top

- A "Keep on top" button, shown only where `documentPictureInPicture` exists.
- On click (it needs a user gesture),
  `documentPictureInPicture.requestWindow({ width, height })` opens the
  floating window, and an iframe of A's pop-out URL fills it. Everything in §4
  then applies inside the iframe unchanged.
- **Limits:**
  - one floating window per tab;
  - it closes when the viz tab that opened it reloads or closes (moving
    between viz pages is fine, since viz never reloads the page for that);
  - Chrome caps its size;
  - Chrome / Edge desktop only.
- **Spike first** (§7, Q1): confirm the iframe, keyboard focus inside it, the
  live stream and the size cap.

## 6. Where the changes go

| Change | Code | When |
|---|---|---|
| `lib/popout.ts`, App.tsx mode, the Pop out / Keep on top buttons, the window-to-window channel, the floating-window launcher | viz-owned (hand-written) | any time |
| Compact channel switcher (container query) | `InboxContainer` (generated) | Next original → re-port before P8; in viz after |
| Toast suppression while a pop-out is alive | `inbox-live-provider` (generated) | same |
| Links from the pop-out open in the main window | `alert-card`, live provider "View" (generated) | same |

Before P8, the three generated-code changes also reach the old site. That's
harmless: the old site has no pop-out, so none of them come into play there.

## 7. Phases

| Phase | Scope | Check |
|---|---|---|
| **Q1 Spike** (½ day) | Document PiP with an iframe of the pop-out route in Chrome: focus, shortcuts, live stream, size cap; `window.open` sizing and position memory on Windows | notes in this doc |
| **Q2 Pop-out window** | popout mode in App.tsx (autosave and the other kiosk exclusions), the button, compact layout, title count, size/position memory | checker: the pop-out URL renders only the Inbox; same feed as the old site's Starred view; viz's stores unchanged (no autosave from the pop-out) |
| **Q3 Between windows** | presence and toast suppression, shared refetch, links opening in the main window | checker: a second page sees the pop-out's hello; locally, a test alert raises no toast in the main window while the pop-out is open (test row deleted after) |
| **Q4 Keep on top** | the Document PiP launcher, if Q1 holds | manual in Chrome; the checker only confirms the button is hidden where unsupported |

Q2 and Q3 can ship together (one deploy); Q4 follows.

## 8. Risks

- **Autosave from a second window:** a pop-out that mounted `AutoSaveManager`
  would overwrite the workspace. It's excluded like kiosk's, and the checker's
  store comparison catches a leak.
- **Two live streams per user** on the local dev server (HTTP/1.1, 6
  connections per host): fine with one pop-out. Prod is HTTP/2.
- **Popup blockers:** `window.open` from a click is allowed; from a keyboard
  shortcut it is too (it's a user gesture).
- **Kiosk walls** keep no live provider; a pop-out is not a kiosk.

## 9. Decisions for you

1. **Which browser do you use?** Keep on top (B) only works in Chrome or Edge.
   In Firefox or Safari you get A only.
2. **Marking read while popped out:** keep today's rule (open and visible =
   read), or only while the pop-out window has focus?
3. **Toasts in the main window while popped out:** off by default (proposed),
   or keep both?
4. **Timing:** build it next, after P6 (the three generated-code changes go
   through the Next originals), or after P8 (viz owns the Inbox code)?
