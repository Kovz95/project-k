# Stock Alerts in your own time zone — plan

**Date:** 2026-12-10 · **Status:** P1 live and checked on prod (2026-12-10, see §9). P2 and every
1H chart built, not deployed (§11). The rest of P3, and P4, not started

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
- **Where it is:** the foot of the Stock Alerts sidebar ("Times: London (GMT)"), the clock card on Scheduler
  Status, and the phone app's More tab.
- 12-hour and 24-hour formats stay as each page has them.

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

- **Unit tests** (`scripts/stock-alerts-timezone.test.ts`), with London, New York, Tokyo and Sydney, in winter, in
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
4. **Only the Stock Alerts section changes.** viz's Market Hours page is always in London time, and stays that way.

## 9. P1 as built

- **Files.** `client/src/lib/timeZone.ts` (the setting: `useTimeZone()`, `currentTimeZone()` outside React,
  `?tz=`), `client/src/stock-alerts/lib/time-format.ts` (every formatter; no browser code, since the push server
  imports it through `inbox-format.ts`), `client/src/stock-alerts/viz/time-zone/` (`TimeZonePicker`, the phone's
  `PhoneTimeZoneRow`, and `zones.ts`, the list and its search, where "Frankfurt" finds Berlin). `formatDate.ts` and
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
- **Checks.** `npx tsx --test scripts/stock-alerts-timezone.test.ts`: the formatters, the setting, and a search of the
  section's source for times formatted anywhere else (Exchange Hours is let through until P2). The checker's "time
  zone" block compares each shown time on the Scheduler's queue and the Starred cards with its own sum.
  `TestSystemEventText` pins the stored "Started … ET" line.
- **On prod** (2026-12-10): the checker passed 123 of 123, with 49 queued runs read correctly in London and New York.
  The Starred view was empty, so three real alerts' times were put through the formatter by hand instead.

## 10. The rest of viz (mostly not planned yet)

The pick applies to the Stock Alerts section and to viz's hourly charts. Elsewhere:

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

**Still to do in P3:** "triggered today" and activity per day in your days, and Alert Monitoring › Browse's trigger
filter.

**Checks.** `TestRunMomentsMatchText` compares the new fields with the old text for every exchange on every tab, in
winter, in summer and in the weeks the clocks disagree. The unit tests cover the run cells, the exchange hours and the
chart labels, and their source search now includes Exchange Hours. The checker's "time zone" block reads every run on
the Scheduler's daily table and every open and close on Exchange Hours in London and New York.
