# The app in your own time zone — plan

**Date:** 2026-12-10 · **Status:** P1 (§9), P2 and the 1H charts (§11), and the setting for the **whole app** with
day counts in your days (§12) live and checked on prod (2026-12-10). P4 (Discord and phone notifications, §13)
live since 2026-12-10

§1–§8 are the first plan, when the setting covered only the Stock Alerts section. §12 replaces what they say about
where the setting is, and about the rest of viz.

## 1. Goal

Pick a time zone once, and every time in the Stock Alerts section is shown in it, with a label saying which
zone it is. For London, NYSE's daily run reads **9:40 PM** instead of 4:40 PM.

This changes how times are **shown**. It doesn't change when anything runs: jobs stay tied to each exchange's
own close (close + 40 min for most, later for four exchanges; hourly = candle close + 10 min).

## 2. What's there now

The section uses three different conventions, and several times don't say which one they use.

| Where | Shown in today | Labelled? |
|---|---|---|
| Scheduler: Enqueued jobs list | New York | **no** |
| Scheduler: clock, day of week, DST status | New York | yes |
| Scheduler table: Next Run, Next Candle, Run | New York, plus a UTC column | yes |
| Scheduler table: Last Run | the browser's zone | no |
| Exchange Hours: open, close, next-open tooltip | New York, plus exchange time | yes |
| Inbox cards, tooltip, copied text | New York | yes |
| Inbox job-status messages ("Started … ET, took 1m") | New York, stored as text | yes |
| Alert Monitoring: evaluation log, by ticker, failed data, CSV | New York | **no** |
| Alert Monitoring: Errors "last seen", Browse "last triggered" | the browser's zone | no |
| Dashboard: recent triggers | New York | **no** |
| Dashboard: "triggered today", activity per day | UTC days | **no** |
| Alerts and Delete: last triggered, updated | the browser's zone | no |
| Scanner: hourly match time | New York | yes |
| Scanner chart's title: the match time | UTC | yes ("Z") |
| Breadth: "Closes loaded" | the browser's zone | no |
| Scanner chart, Price Database chart: hourly axis | UTC | **no** |
| Price Database: table, date ranges | the browser's zone | no |
| Discord alert footer, job status messages | New York ("EST" even in summer) | yes |

**A bug to fix on the way.** Daily, weekly and monthly bars are calendar days, stored as midnight UTC, but the
Price Database formats them as moments. In New York the 9 December bar reads "12/8/26, 7:00 PM"; in London in
summer every daily bar reads "1:00 AM". Being able to pick a zone would make this easy to hit.

## 3. The setting

- **Automatic** (the default): the zone of the device you're on. London now; it follows you when you travel.
- **A fixed zone**: London, New York and the other exchange cities at the top, then a search over the full list.
- It picks a **place, not an offset**: London is GMT in winter and BST in summer, and the label says which.
- **Saved on the server**, so one pick covers the PC, the Inbox pop-out and the iPhone app. With Automatic,
  each device uses its own clock.
- **Where it is:** the top bar, on every page (§12; it was the foot of the Stock Alerts sidebar), the clock card on
  Scheduler Status, under the 1H button on Charts, and the phone app's More tab.
- 12-hour and 24-hour formats stay as each page has them. (A setting for that is planned in `clock-format-plan.md`.)

## 4. Rules for the code

1. **Moments vs calendar days.** A moment (a run, a trigger, an hourly bar) converts to the chosen zone. A
   calendar day (a daily, weekly or monthly bar, a breadth date) never converts.
2. **Every clock time carries its zone**, in the cell or in the column heading.
3. **One module does the formatting.** No `toLocaleString` on a date, and no `America/New_York`, anywhere else in
   the section. A test searches the source for both.
4. **The server sends moments, not formatted text**, wherever the page needs to convert them.
5. **The weekday shows when it isn't today.** Moving zones moves times across midnight (Tokyo's open is 00:00 in
   London, but the evening before in New York).
6. **Changing the zone never remounts a page**, so a half-filled Add Alert form survives it.

## 5. Build

### P1 — The setting and the simple pages (viz only)

- `client/src/lib/timeZone.ts`: the stored choice (localStorage for an instant first paint, then
  `loadServerPref` / `saveServerPref`, key `stock-alerts:time-zone:v1`), `useTimeZone()`, and a change event plus
  the `storage` event so open windows follow. Same pattern as `lib/theme.ts`, including a `?tz=Europe/London`
  override that is never saved, for checks. Kept outside `stock-alerts/` so other viz pages can use it later.
- `client/src/stock-alerts/lib/time-format.ts`: `formatTime`, `formatDateTime`, `formatFull`, `formatBarDay`,
  `zoneLabel`. Built-in `Intl`, no new dependency. `zoneLabel` needs its own small table: `Intl` writes London's
  summer time as "GMT+1" in US English, and New York as "GMT-5" in British English.
- The picker, in the three places above.
- Move over: Enqueued jobs list, scheduler clock card, Last Run, Inbox cards and copied text, Alert Monitoring
  (all tabs and the CSV, whose headings name the zone), Dashboard recent triggers, Alerts, Delete, Scanner match
  time, Price Database table and ranges (fixes the bug in §2).
- Job-status lines: the server stores "Started 2026-12-10 04:40:03 PM ET" as text, always in that one format.
  Convert it when shown, which also covers messages already stored. `inbox/system_test.go` gets a check that
  pins the format.
- The "DST Status" card becomes the chosen zone's state and next change: "GMT · changes to BST on 28 Mar 2027".

This phase alone fixes the Enqueued jobs list.

### P2 — Scheduler table and Exchange Hours

- `scheduler.proto`, `ExchangeScheduleRow`: add `next_run_unix`, `next_candle_unix` and `close_unix`, like the
  existing `next_open_unix`. The old text fields stay until the page no longer reads them.
  `applyHourlyNeed` must clear `next_run_unix` along with `next_run_et`.
- The table's ET and UTC columns become one, in your zone: "Next Run (London)", with the weekday when it isn't
  today. "Close (local)" and "Local TZ" stay, so each exchange's own time is still there. Columns sort by the
  moment, not by clock time.
- Exchange Hours: "Open (London)" and "Close (London)" replace the ET pair, with a "−1 day" tag when the session
  opens the day before. Worked out in the browser from the exchange's local hours with `zonedToUtc` and
  `timeInZone` from `shared/marketHours.ts`, so the server doesn't change. Half-day closes too.

### P3 — Days and charts

- `GetDashboardStats` and `GetTriggerCountByDay` take an optional `time_zone`. "Triggered today" and the activity
  chart then count your days. Empty or unknown = UTC, as now. The zone goes into both query keys.
- Scanner and Price Database hourly charts: axis, crosshair and match marker in your zone. The chart library only
  draws UTC, so bar times are shifted by the zone's offset at each bar, in one shared function.
- Price Database daily charts use calendar days, with no time on the axis.
- Alert Monitoring › Browse: its "Today / This week" trigger filter runs on the server in UTC days; give it the zone
  too.

### P4 — Outside the app: Discord and phone notifications

- Discord job status messages: send the time as `<t:…:f>`, which Discord shows in each reader's own time. The
  wrong "(EST)" goes.
- Discord alerts: drop the ET text from the footer. Discord already prints the message's time beside it in the
  reader's own time.
- Phone notifications for failed or skipped jobs contain a "Started … ET" line. Each signed-up phone records its
  zone when the app opens, and the server converts the line with it. Alert notifications contain no times.

Discord uses the reader's device, not the pick in §3.

## 6. Checks

- **Unit tests** (`scripts/time-zone.test.ts`), with London, New York, Tokyo and Sydney, in winter, in
  summer and in the weeks when the US and UK clocks are out of step. NYSE's daily run, 4:40 PM in New York:

  | Date | London |
  |---|---|
  | 10 Dec 2026 | 9:40 PM GMT |
  | 16 Mar 2027 (US changed, UK not) | 8:40 PM GMT |
  | 1 Jul 2027 | 9:40 PM BST |

- A daily bar shows the same date in every zone.
- **Go tests:** the new schedule fields match the old text fields for every exchange and timeframe; day counts in
  `Europe/London` split at BST midnight in summer.
- **Page checker** (`verify-stock-alerts.mjs`): open Scheduler, Exchange Hours, Inbox and Alert Monitoring with
  `?tz=Europe/London` and `?tz=America/New_York`, and check the same row differs by the right number of hours.
  It never saves a zone.
- **After each deploy:** the same on production, then on the iPhone.

## 7. Order and size

P1 is the largest and fixes what prompted this. P2 finishes the Scheduler page. P3 and P4 are small and can wait.
Each phase can deploy by itself. Only P2–P4 touch the Go services, and there is no database migration. Nothing here
sends a Discord message locally: P4's wording is checked in tests.

## 8. Choices made here (say if you want them different)

1. **Automatic is the default**, so a device in London changes to London time as soon as P1 is live.
2. **One pick for all devices**, rather than one per device.
3. **The New York and UTC columns go** from the Scheduler table. The alternative is keeping New York as a second
   column.
4. ~~Only the Stock Alerts section changes; Market Hours stays in London time.~~ Changed on 2026-12-10: the setting
   covers the whole app (§12).

## 9. P1 as built

- **Files.** `client/src/lib/timeZone.ts` (the setting: `useTimeZone()`, `currentTimeZone()` outside React,
  `?tz=`), `client/src/lib/timeFormat.ts` (every formatter; no browser code, since the push server imports it through
  `inbox-format.ts`), `client/src/components/TimeZonePicker.tsx` (with the phone's `PhoneTimeZoneRow`) and
  `client/src/lib/timeZoneList.ts` (the list and its search, where "Frankfurt" finds Berlin). The last three moved
  there from the section with §12. `formatDate.ts` and
  `formatAuditDate.ts` are gone.
- **Where the zone is written.** A column names the place ("Last Triggered (London)"), because its rows can span a
  clock change. A time on its own carries the abbreviation of its own date ("9:40 PM GMT").
- **Formats.** Times that followed the browser's language are now "Dec 9, 2026, 9:40 PM" everywhere. Alert
  Monitoring keeps its 24-hour stamps.
- **Price Database.** Daily, weekly and monthly bars are dates with no time, the same in every zone (the bug in §2).
  The loaded rows' timeframe decides, not the filter's. The CSV and Excel exports are still UTC timestamps.
- **The Alert Monitoring CSV** names the zone in its two date headings, and its dates no longer contain a comma,
  which used to split them into two cells.
- **Still New York or UTC until P2 and P3** (since built, §11, apart from the day counts): the Scheduler table's run and
  candle columns, Exchange Hours, day counts, hourly chart axes.
- **Checks.** `npx tsx --test scripts/time-zone.test.ts`: the formatters, the setting, and a search of the
  section's source for times formatted anywhere else (Exchange Hours is let through until P2). The checker's "time
  zone" block compares each shown time on the Scheduler's queue and the Starred cards with its own sum.
  `TestSystemEventText` pins the stored "Started … ET" line.
- **On prod** (2026-12-10): the checker passed 123 of 123, with 49 queued runs read correctly in London and New York.
  The Starred view was empty, so three real alerts' times were put through the formatter by hand instead.

## 10. The rest of viz, before §12

Until §12 the pick applied to the Stock Alerts section and to viz's hourly charts. Elsewhere:

- **Charts, daily, weekly and monthly:** dates only, nothing to convert.
- **Charts and Pair Math on 1H:** built with P2 (§11).
- **Market Hours:** always London.
- **Hourly backtests and setups:** labelled in New York time, on purpose, as their sessions are New York days.
- **"Last run", "updated" and "next run" stamps** (Daily Ranks, Weekly Ranks, screen alerts, screeners, Data): the
  device's zone, so right in London, but they don't follow a picked city.
- **"Today" on the Earnings Calendar, Event Lab and Global Universe:** the New York date, on purpose.

## 11. P2 and the hourly charts as built

**Scheduler table.** `ExchangeScheduleRow` carries `next_run_unix` and `next_candle_unix`; `close_unix` was dropped, since
"Close (local)" stays in the exchange's own time. The headings name the place ("Next Run (London)", "Next Candle
(London)") and the cells say the day: "9:40 PM" today, "Fri 7:10 AM" within the week, "Dec 31, 9:40 PM" after that
(`formatRunCell`). The ET and UTC text fields are still sent, but no page reads them.

**Exchange Hours.** `sessionTime()` turns an exchange's wall clock into the chosen zone, with "−1 day" or "+1 day" when
that isn't the exchange's own trading day. A closed exchange shows its **next** session, so a clock change over a
weekend is already counted; an open one, or one closing early today, shows today's. The zone's columns sort in the order
a trading day runs, the evening before first.

**Hourly charts** (`client/src/lib/chartTimeAxis.ts`). §5 planned to shift the bar times. Bar times are how panes,
drawings, comparisons and indicators match bars, so instead **the data stays in UTC and only the labels are formatted**:
the axis marks, the crosshair's label and the hover readout. A new zone redraws the labels without rebuilding the chart.
- The chart library puts its year, month and day marks on the first bar of each UTC day. Where that bar falls on another
  date in the chosen zone, the mark says that date (Tokyo's 1 Dec open reads "Nov 30" in New York).
- It covers Charts and Pair Math on 1H (both draw with `ChartPane`; Walls have no hourly bars), the Scanner's result
  chart and the Price Database chart. Under the 1H button: "Times: London (GMT) · Change" (`HourlyTimeZone`).
- **Two bugs fixed on the way.** On 1H, the hover readout and the Response Legs panel printed the raw bar time
  ("1796913000"). The Price Database chart treated daily bars as hourly ones; it now goes by the timeframe loaded.

**Checks.** `TestRunMomentsMatchText` compares the new fields with the old text for every exchange on every tab, in
winter, in summer and in the weeks the clocks disagree. The unit tests cover the run cells, the exchange hours and the
chart labels, and their source search now includes Exchange Hours. The checker's "time zone" block reads every run on
the Scheduler's daily table and every open and close on Exchange Hours in London and New York.

**On prod** (2026-12-10, `68e731a0`): the checker passed 125 of 125, with 50 queued runs, 50 exchanges' next runs and 90
opens and closes read correctly in London and New York. On Charts at 1H the same bar read "2024-11-01 13:30 GMT" and
"2024-11-01 09:30 EDT".

## 12. One setting for the whole app

Asked for on 2026-12-10: the time zone as a global setting, in a corner of the app.

**Where it is.** The top bar's right-hand corner, on every page: a globe and the zone's abbreviation ("GMT"). It opens
the same list as before. The copy in the Stock Alerts sidebar is gone; the Scheduler's clock card, the 1H button and
the phone's More tab keep theirs, and they all change the one setting. A pick made when it covered only Stock Alerts
still counts (same key, `stock-alerts:time-zone:v1`).

**What follows it now, besides §9 and §11:**
- **Market Hours**, all of it: the clock, the table, "vs London (hours)", the timeline, the clock changes and the weeks
  US hours move (`usClockGaps(from, to, home)`, which used to be London's only).
- **Every "saved", "updated", "ran" and "next run" time**: workspaces, baskets, uploads and the Data page, Daily and
  Weekly Ranks, Pair Rank and its setups log, screen alerts, the screeners and optimizers, Macro, Yield Correlation,
  Liquidity, exported charts. They read "Dec 10, 9:40 PM GMT" (`formatMoment`).
- **Hourly research bars.** Gap Analysis, the optimizers and Event Lab key an hourly bar by New York time
  ("2026-12-10 10:30"); it is shown as "2026-12-10 15:30 GMT" (`formatResearchBar`, `<BarTime>`). The keys don't change.
- **Help text that names a nightly job's hour** in UTC (`localizeUtcTimes`, in `Hinted`).
- **Today, for your own records:** new Weekly Ranks snapshots and Book entries are dated by your day.
- **Day counts** (what was left of P3): "Triggered today", the activity chart, and the "Today / This Week / This Month /
  This Year" filters on Alerts, Delete Alerts and Alert Monitoring › Browse.

**Day counts, how.** `ListAlerts`, `SearchAlertsStream`, `GetDashboardStats` and `GetTriggerCountByDay` take a
`time_zone`; empty or unknown means UTC, as before. `alert_service/days.go` works out when each day starts there and
sends Postgres plain moments, so a 23- or 25-hour day is right and the database's own zone doesn't matter. The zone is
part of the query key, and a filter sends it only when it counts days, so a new zone reloads nothing else. "Triggers
(7d)" is still the last seven times 24 hours. The card under "Triggered Today" said "in the last 24 hours", which it
never was: it now says "since midnight in London".

**What doesn't follow it, on purpose:**
- Daily, weekly and monthly bars and every date taken from them.
- "Today" on the Earnings Calendar, Event Lab and Global Universe: the US trading day. Gap Analysis's "Hour of day
  (ET)" groups by the hour of the New York session.
- Pair Rank's saved rankings, the date in a downloaded file's name, and server logs: UTC days.
- Discord messages: they follow the reader's own device, not this setting (§13).

**Checks.**
- `npx tsx --test scripts/time-zone.test.ts` now searches the whole client for times formatted outside `timeFormat.ts`;
  the files allowed their own zone are listed there, each with its reason. It runs in the deploy's tests, with
  `test-market-hours.ts`.
- `go test ./apps/grpc/alert_service/`: the start of the day, week, month and year in London, New York and Tokyo,
  across a clock change.
- Before deploying, the built viz and the real alert service ran against an in-memory Postgres: four triggers on one
  UTC day count as 4 in London, 3 in New York, 2 in Los Angeles and 1 in Tokyo, on the dashboard and in the filters. A
  browser opened 58 pages in Los Angeles time and found no error and no time without its zone (little market data was
  loaded, so tables that need it were empty).
- The checker also reads the top bar, Market Hours in two zones, and that the activity chart ends on each zone's today.
- **On prod** (2026-12-10, `ffbc44cb`): the checker passed 129 of 129. 51 pages opened in Tokyo time without an error,
  every time on them in JST or under a heading that names Tokyo, and no saved setting changed.

## 13. P4 as built: Discord and phone notifications

**Discord.** A message has one text for everyone who reads it, so it can't follow the app's setting. It uses Discord's
own timestamps instead, which each reader sees in the zone and language of their device.
- The six job status messages (started, complete, skipped, error; scheduler online, stopped) give their time as
  `<t:1796938803:f>`, which a reader in London sees as "10 December 2026 21:40". The "(EST)" label is gone; it
  was wrong all summer. `discord.ReaderTime` writes it.
- An alert's footer says "Triggered", and Discord prints the message's own time after it, as it already did. The New
  York time that stood there is gone. (`<t:…>` doesn't work in a footer or a title.)
- The four test messages on the Discord pages said "Sent at" in UTC, two of them without saying so: same timestamps now.

**Phone notifications.** An alert's notification has no time in its text. A skipped or failed job's does ("Started …"),
and the server writes it, so the server has to know the phone's zone.
- The phone app reports the device's zone when it opens, when it comes back to the front in another zone, and when
  notifications are turned on (`viz/phone/push-time-zone.ts`). It is kept with the device in `push-devices.json`.
- A zone picked in the app wins over it, as everywhere else: the sender reads the saved setting before each send
  (`zoneForDevice` in `shared/timeZonePref.ts`).
- A phone that hasn't opened the app since this was deployed, with the setting on Automatic, keeps getting New York time,
  marked ET, until it does. Nobody has to sign up again.
- The stored line stays New York text (`inbox/system.go` `etTime`), because the app finds and converts it there.

**Checks.**
- `stockalert/discord/time_test.go` sends all six status messages to a stand-in server and fails on any clock time or zone
  name written out; the same for an alert's embed. No real Discord message was sent.
- `scripts/push.test.ts`: the line in London, Tokyo and unknown zones; a picked zone; a setting that can't be read (the
  notification still goes); a devices file from before this.
- The built viz, a stand-in alert service and a fake phone on this machine: New York time before the app is opened, London
  after, Tokyo after "travelling", and New York again (marked EST) once picked in the app.
- **On prod** (2026-12-10, `7b65beee`): the signed-up iPhone is still signed up with the same key, and the sender is
  running. The checker passed 127 of 129, then 128 of 129. The two Breadth failures were its own race, right after the
  restart: it read the top row before the table re-sorted, then clicked the row that took its place; both passed on the
  second run. There the saved workspace list changed instead, which the checker's browser can't do (it refuses every
  write): an open tab autosaving. The worker's first run on it (NYSE hourly, 19:40 UTC) finished without an error.
- Not seen on prod yet: both Discord switches (alerts, job status) were off that day, so no message went out. The test
  button on a Discord page ignores the switches and shows the new time. A phone shows its line at the next skipped or
  failed job.
