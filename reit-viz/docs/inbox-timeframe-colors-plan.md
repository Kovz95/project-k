# Inbox timeframe colours — plan

**Date:** 2026-12-14 · **Status:** live 2026-12-14 (PR #20, merge `0a328e35`), prod checks passed (§10). Choices
picked: A yes, B yes, C no, D not now.

## 1. Goal

Give each alert timeframe its own colour, so a glance down the Inbox shows which alerts are hourly, daily,
weekly or monthly without reading each card. The same colours show on the timeframe filter, so the filter is
also the key.

## 2. What's there now

| Where | Now |
|---|---|
| Card's left stripe (`alert-card.tsx`, 4 px) | The **channel's** colour: the channel you're viewing, else the first channel it went to. In a channel view every card has the same stripe, so the stripe tells you nothing there. |
| Card's timeframe | A grey `secondary` badge in the **footer** ("Daily"), beside exchange, economy and ISIN. Easy to miss. |
| Multi-timeframe alerts | Conditions grouped under grey labels: "Trend (Weekly)", "Pullback (Daily)" (`groupConditions`, `lib/inbox-format.ts`). |
| Timeframe filter (`InboxContainer.tsx`, `TIMEFRAME_CHIPS`) | Four plain chips, `1h 1d 1wk 1mo`, each with its unread count. |
| Toasts (`inbox-live-provider.tsx`) | Sonner toast, title and one line, no timeframe cue. |
| Phone push and desktop notifications (`lib/inbox-ping.ts`) | Plain text; the push body's last line reads "Daily · NYSE". The OS draws these, so they can't be coloured. |
| Discord embed (`stockalert/discord/formatter.go`) | Always green: the colour follows Buy/Sell, and every alert's action has been blank since migration 006. |

Nothing on the server needs to change. The inbox already stores the timeframe as one of `hourly`, `daily`,
`weekly`, `monthly` (`stockalert/inbox/notification.go`, `NormalizeTimeframe`), and the card reads it as
`n.timeframe`.

## 3. The colours

Four hues far apart, not a light-to-dark scale (shades of one colour are hard to tell apart at a glance). None of
them is red (errors) or amber (warnings, the star). Each has a matching emoji circle, for the places that can only
show text (§5, steps 6 and 7).

| Timeframe | Colour | Tag, light mode | Tag, dark mode | Stripe and dot | Emoji |
|---|---|---|---|---|---|
| Hourly | sky blue | `bg-sky-100 text-sky-800` | `bg-sky-400/15 text-sky-300` | `bg-sky-500` | 🔵 |
| Daily | emerald green | `bg-emerald-100 text-emerald-800` | `bg-emerald-400/15 text-emerald-300` | `bg-emerald-500` | 🟢 |
| Weekly | violet | `bg-violet-100 text-violet-800` | `bg-violet-400/15 text-violet-300` | `bg-violet-500` | 🟣 |
| Monthly | orange | `bg-orange-100 text-orange-800` | `bg-orange-400/15 text-orange-300` | `bg-orange-500` | 🟠 |
| Blank or unknown | grey (as now) | `bg-muted text-muted-foreground` | same | `bg-border` | none |

The tag always carries the word ("Hourly"), so colour is never the only cue. That covers colour blindness and
the grey case.

## 4. What it looks like

**A card:**

```
┃ [Hourly]  Apple Inc. — AAPL                         2:40 PM GMT
┃ Pullback in uptrend
┃ TREND (WEEKLY) ●                          ← dot in the weekly colour
┃   ema(20) > ema(50) → 231.4 > 224.9
┃ PULLBACK (HOURLY) ●
┃   rsi(14) < 30 → 27.8
┃ NASDAQ · USA · US0378331005       ☆ ✎ 📈 ⋯ ⟲ ⧉
┗ stripe in the hourly colour
```

- **The tag moves to the header**, before the title, filled with the timeframe's colour. Tags line up down the
  left of the feed, so you can scan the column. The footer keeps exchange, economy and ISIN.
- **The stripe takes the timeframe's colour** (choice A in §8). The channel still shows: by name in the page
  heading in a channel view, and as coloured dots in the footer in All alerts and Starred, as now.
- **Multi-timeframe alerts:** the tag is the alert's own timeframe (the one the filter and the routes use). Each
  group label gets a dot in its own timeframe's colour.
- **System cards** (job started, done, skipped, failed for a timeframe) get the same tag and stripe. A warning or
  error keeps its amber or red stripe, as now: that matters more than the timeframe.
- **Nightly screen cards** have no timeframe and stay as they are.

**The filter:** each chip gets a dot in its colour (`● 1h  ● 1d  ● 1wk  ● 1mo`), so the row is the key. What the
filter does doesn't change.

## 5. Build

1. **One table** — new `client/src/stock-alerts/components/inbox/timeframe-color.tsx`, beside `channel-color.tsx`:
   - `TIMEFRAME_COLORS`: per timeframe, the label, the tag, stripe and dot classes, and the emoji. Class names
     written out in full so Tailwind generates them (as `channel-color.tsx` does).
   - `timeframeColor(tf)`: reads `tf` through `parseTimeframe`, so `1h`, `60m`, `1wk` and the rest all land on
     the right colour; anything else gets the grey entry.
   - `<TimeframeTag timeframe>` and `<TimeframeDot timeframe>`, each with `data-timeframe` for the checker.
   - Nothing else in the app hard-codes a timeframe colour: every step below asks this file.
2. **Cards** (`alert-card.tsx`): `TriggerCard` and `SystemCard` put `<TimeframeTag>` before the title and drop the
   footer badge. The stripe asks the card-colour setting (step 4): timeframe colour, or channel colour as now.
   `ScreenCard` is unchanged. Group labels from `groupConditions` get a `<TimeframeDot>`; `groupConditions`
   returns each group's timeframe key next to its label so the card doesn't parse the label back.
3. **Filter** (`InboxContainer.tsx`): a `<TimeframeDot>` before each chip's label.
4. **The setting** (choice A): "Colour cards by: Timeframe | Channel" in the Inbox's settings popover
   (`inbox-notify-settings.tsx`, with toasts, desktop and sound). Saved per device like those three:
   `atomWithStorage("inbox.cardColor", "timeframe")` in `lib/store/inbox-live.ts`. The pop-out and the phone app
   show the same cards, so they follow with no extra work.
5. **Toasts** (`inbox-live-provider.tsx`): when every alert in the batch has the same timeframe, pass
   `icon: <TimeframeDot>` to the toast. A mixed batch keeps the plain icon.
6. **Phone push and desktop notifications** (choice B): the emoji at the start of the title,
   "🔵 Apple Inc. — AAPL". Done once in `lib/inbox-ping.ts` (`batchPing` and `pushText`), which the server's push
   (`server/stockAlerts/push/payload.ts`) and the desktop notification both use. A mixed batch gets no emoji.
7. **Discord** (choice C, off unless you say so): the embed's side colour by timeframe in `FormatAlertEmbed`
   (`stockalert/discord/formatter.go`) instead of the fixed green, with the same four colours as hex. It touches
   the Go worker, so it ships with the stack's Go tests. It can't be tried locally: the local worker posts to real
   Discord.

## 6. What stays as it is, on purpose

- The channel colours, the colour picker and the channel list.
- What the timeframe filter, the routes and the rules do.
- Copied text (the Copy button and `c`): plain text, no emoji.
- The server and the database, unless choice C is picked.
- Other pages that show a timeframe (Alerts list, Trigger history, Dashboard, Scheduler). They can use the same
  `<TimeframeTag>` later (choice D); this plan only covers the Inbox.

## 7. Checks

- **Unit test**, new `reit-viz/scripts/inbox-timeframe-colors.test.ts`: every alias `parseTimeframe` knows maps to
  its colour; the four colours differ; unknown or blank gives grey; the filter's chips and the table cover the
  same four keys. If choice B is picked, `push.test.ts` gets the emoji title cases (single alert, same-timeframe
  batch, mixed batch, system event).
- **Type-check and the tests touched:** `push.test.ts`, `phone-app.test.ts`, `stock-alerts-bridge.test.ts`.
- **Look at it locally** on the verify server (port 5210, against the local alert stack): the Inbox in light and
  dark mode, wide, at pop-out width and as the phone app (`?app=alerts`), with the setting both ways. Screenshots
  of each.
- **Checker** (`scripts/verify-stock-alerts.mjs`, which only opens the Starred view so nothing gets marked read):
  each filter chip has its dot; each card's tag text matches its `data-timeframe`; the stripe says which colouring
  it uses. With no starred alert, only the chips are checked, and it says so.
- **After the deploy:** `verify-prod.yml` with `checker`, then a look on the phone.

## 8. Choices to confirm (say if you want them different)

- **A. The stripe.** Recommended: the stripe shows the **timeframe**, with the setting to switch back to channel
  colours. Without it: the stripe stays the channel's, and only the tag and the filter dots carry the timeframe
  colour.
- **B. Phone and desktop notifications.** Recommended: **yes**, the emoji circle at the start of the title, since
  the lock screen can't show colour any other way.
- **C. Discord.** Recommended: **no** for now. You asked about the Inbox, and it changes what Discord readers see.
  Easy to add later with the same colours.
- **D. Other pages.** Recommended: **not now.** If you like the tags in the Inbox, the Alerts list and Trigger
  history are the next places.
- **E. The colours themselves** (§3). Say if you'd rather any timeframe had a different one.
- **Not proposed:** tinting the whole card's background. It's the loudest option, but four tinted card colours
  plus channel dots gets noisy and fights the warning and error colours. Easy to try if the tag and stripe aren't
  enough.

## 9. Order and size

Steps 1–5 are client-only: one new file of about 80 lines, edits in four files, one new test. They go out as one
PR; a push to `main` deploys it. Step 6 is a small change in `lib/inbox-ping.ts` plus test cases, in the same PR
if B is yes. Step 7 is its own PR if C is yes.

## 10. As built

What differs from §3–§5, and what was checked.

- **The tags' colours.** The §3 classes (`bg-sky-100 text-sky-800`) failed in light mode: viz's light theme remaps
  palette shades 50–400 to dark ones (`docs/light-mode-plan.md`), so the tag went dark on dark (contrast 1.3). They now
  follow viz's chip rule: `bg-<hue>-500/15 text-<hue>-800 dark:text-<hue>-300`. Contrast 6.5 in light, 7.6–8.7 in dark.
  The stripe and the dots are the 500 shades, as planned.
- **Two files, not one.** The colours are plain data in `client/src/stock-alerts/lib/timeframe-colors.ts`
  (`TIMEFRAME_COLORS`, `timeframeColor`, `sharedTimeframe`), because viz's server reads the emoji through
  `lib/inbox-ping.ts` for phone pushes and can't load JSX. `<TimeframeTag>` and `<TimeframeDot>` are in
  `components/inbox/timeframe-color.tsx`.
- **The setting** is "Card stripe: Timeframe | Channel" at the bottom of the Inbox's Notifications popover, saved per
  browser as `inbox.cardColor` (`lib/store/inbox-live.ts`, read on first paint, so a Channel pick doesn't flash). The
  pop-out and the phone app show it too.
- **Which stripe each card gets.** Alerts: the setting. A job event with a timeframe: the setting, except a warning or
  error, which keeps its amber or red. A worker event (online, stopped) and a nightly screen card: the channel colour
  whatever the setting, since they have no timeframe. A blank timeframe under Timeframe: grey.
- **Notifications.** `pingTimeframe(batch)` in `lib/inbox-ping.ts` decides for all three: alerts that share one
  timeframe, and no job event or screen in the batch. The toast gets the dot as its icon (not on warning or error
  toasts, which keep theirs); the phone push (`pushText`) and the desktop notification get the emoji in front of the
  title (`withTimeframeEmoji`). Copied text is unchanged.
- **Condition groups.** `groupConditions` now returns each group's `timeframe` key next to its label ("" for the flat
  list), and the card puts the dot before the label.
- **On the phone,** the tag makes a long title wrap the time onto its own line sooner, as long titles already did.

Checks:

- `scripts/inbox-timeframe-colors.test.ts` (8 tests, added to `deploy-stack.yml`): every spelling, grey for unknown,
  four distinct colours with no red or amber and the chip rule, the filter's chips, no grey footer badge left, group
  keys, `sharedTimeframe`, and the emoji rules. `push.test.ts`'s titles now carry the green circle (its fixtures are
  daily). push 17/17, inbox-screens 8/8, phone-app 4/4, time-zone 23/23, the bridge test, and the type-check all pass.
  `check-text-contrast.mjs` flags nothing in these files.
- **Local browser check, 70/70** (Docker was off, so no local alert stack: the driver answered `/api/sa` with made-up
  alerts on all four timeframes, a mixed pullback, three job and worker events and a screen card): tags and stripes per
  card, contrast in both themes, the setting both ways and after a reload, the Weekly filter, the phone app at 390 px
  with nothing wider than the screen, the pop-out at 480 px, and a live hourly alert's toast with its dot on another
  page. No page errors.
- **The checker** (`verify-stock-alerts.mjs`, Starred view only) gets a block: the filter's four dots, each starred
  card's tag naming its timeframe, stripes matching the filter's dot colours, and the setting switching every stripe to
  the channel and back (this browser's storage only). Dry run of that block against the made-up inbox: 6/6.
- **On prod after the deploy:**
  - `verify-prod.yml` `checker` 161/161, the new block included. Prod's Starred view is empty, so it could only check
    the filter's dots and the setting.
  - A one-off read-only probe (throwaway branch, deleted) opened All alerts with every write refused.
    - 50 of 50 cards tagged (26 hourly, 23 weekly, 1 daily), with stripes matching the filter's dots and no footer
      badge left.
    - Tag contrast 8.2 in dark and 6.5 in light. "Card stripe: Channel" moved every stripe and kept the tags.
    - The phone app had nothing wider than the screen.
    - Unread 2 → 2 and starred unchanged (nothing marked read), saved settings unchanged, no page errors.
  - Not seen on prod yet: a mixed-timeframe alert's group dots (none on the first page), and a live toast or push
    with its dot or emoji (they need a new alert to arrive).
