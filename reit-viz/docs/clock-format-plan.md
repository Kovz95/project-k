# 12-hour or 24-hour clock — plan

**Date:** 2026-12-12 · **Status:** built on branch `feat/clock-format` (§10), not deployed yet.

This extends `time-zone-plan.md`. Its §3 said "12-hour and 24-hour formats stay as each page has them". This plan
replaces that with a setting.

## 1. Goal

Add one setting beside the time zone: **12-hour** ("9:40 PM") or **24-hour** ("21:40"). Every clock time in the app
follows it: on every page, in copied text and in the phone's notifications, just as every time already follows the
picked zone. Dates don't change.

## 2. What's there now

The time zone work moved almost every time into one file, `client/src/lib/timeFormat.ts`, and a test fails on any time
formatted anywhere else in the client. So most of this change happens in that file. But the file picks the clock by
hand, function by function, and a few times are written outside it:

| Where | Now |
|---|---|
| Most of the app: Inbox, Scheduler, Alerts, Dashboard, Exchange Hours, Direction, Daily and Weekly Ranks, every "saved", "ran" and "updated" stamp | 12-hour (`9:40 PM GMT`) |
| Market Hours | 12-hour in a style of its own (`2:30pm`), from `to12h` and `to12hText` in `shared/marketHours.ts`, outside timeFormat.ts |
| Hourly charts: the axis, the crosshair and the hover readout (`chartTimeAxis.ts`) | 24-hour (`14:30 GMT`) |
| Hourly research bars: Gap Analysis, the optimizers, Event Lab (`formatResearchBar`) | 24-hour |
| Alert Monitoring's stamps and its CSV (`formatStamp`) | 24-hour |
| Scheduler › Close (local) | 12-hour text **written by the Go scheduler** (`closeLocal`, "3:04 PM"), shown as it arrives |
| Gap Analysis › "Hour of day (ET)" groups | bare hours, "9" to "15" |
| Two Market Hours help tips | "1:30pm" and "9:00pm ET" written into the sentence |
| Help tips that name a nightly job ("22:45 UTC") | converted by `localizeUtcTimes`, written 12-hour |
| Phone notification for a skipped or failed job ("Started …") | 12-hour, written by viz's server with the same formatters |
| Discord messages | Discord's own `<t:…>` timestamps |

## 3. The setting

- **Two choices:** 12-hour and 24-hour. The default is 12-hour (§8).
- **Where it is:** in the time zone popover. The top bar's globe opens that popover, and so do the Scheduler's clock card
  and "Times: London · Change" under the 1H button, so all three get the setting at once. It's a two-button switch at
  the top of the list: `12-hour | 24-hour`. On the phone it's a "Clock" row under the time zone on the More tab.
- **Saved on the server**, like the zone, so one pick covers the PC, the Inbox pop-out and the phone. A localStorage copy
  paints the first screen. Open windows follow a change (the `storage` event, and a refresh when a window comes back to
  the front).
- **`?clock=24h`** (or `12h`) sets one page load and saves nothing, like `?tz=`. It's for checks.
- **Changing it never remounts a page** (the zone plan's rule 6), so a half-filled Add Alert form survives.

## 4. What each time looks like

| Kind | 12-hour | 24-hour |
|---|---|---|
| A time | 9:40 PM GMT | 21:40 GMT |
| With seconds (Scheduler's clock) | 9:40:03 PM | 21:40:03 |
| A save, an upload, a run | Dec 10, 9:40 PM GMT | Dec 10, 21:40 GMT |
| Full (Inbox tooltip, copied text) | Dec 10, 2026, 9:40:03 PM GMT | Dec 10, 2026, 21:40:03 GMT |
| A table cell whose heading names the zone | Fri 2:10 AM | Fri 02:10 |
| Alert Monitoring stamp | 2026-12-10, 9:40:03 PM | 2026-12-10, 21:40:03 |
| An hourly bar | 2026-12-10 3:30 PM GMT | 2026-12-10 15:30 GMT |
| A chart axis mark | 3:30 PM | 15:30 |
| An exchange's hours, Close (local) | 4:00 PM | 16:00 |
| Market Hours timeline marks | 2 PM | 14:00 |
| Gap Analysis hour groups | 9 AM … 3 PM | 09:00 … 15:00 |
| Phone: a job's "Started …" | Dec 10, 2026, 9:40:03 PM GMT | Dec 10, 2026, 21:40:03 GMT |

- 24-hour times have two-digit hours ("09:40"), and midnight is "00:05", never "24:05". The code uses
  `hourCycle: "h23"`, not `hour12: false`, which some browsers print as "24:05".
- One 12-hour style everywhere, "2:30 PM", so Market Hours' "2:30pm" changes to match.
- Dates, and the date part of a stamp, stay as they are.

## 5. Build

viz only: no Go, proto or database change.

### 5.1 The setting

- `shared/timeZonePref.ts`: `CLOCK_KEY = "reit-viz:clock:v1"`, `type Clock = "12h" | "24h"`, `isClock`,
  `DEFAULT_CLOCK = "12h"`. The push sender reads them from here, as it reads the zone.
- `client/src/lib/timeZone.ts`: the clock goes beside the zone in the same store (local copy, server pref, `storage`
  event, `?clock=`). `useTimeView()` returns `{ zone, clock }` and hands back the same object for the same pair (cached),
  so an effect or `useMemo` that depends on it reruns only when one of the two changes. `useTimeZone()` stays for code
  that needs only the zone (query keys, day counts, `dayInZone`).
- `components/TimeZonePicker.tsx`: the switch. `PhoneTimeZoneRow`: the Clock row. The globe's label becomes "Time zone
  and clock".

### 5.2 The formatters take the clock

- Each function in `timeFormat.ts` that writes a clock time takes a `TimeView` instead of the zone string:
  `formatClock`, `formatClockSeconds`, `formatRunAt`, `formatDayClock`, `formatRunCell`, `formatEventTime`,
  `formatMoment`, `formatDateTime`, `formatFull`, `formatStamp`, `formatMatchDate`, `formatBar`, `localizeJobLine`,
  `formatResearchBar`, `localizeUtcTimes`, `sessionTime`, `formatHourlyBar`, `formatHourlyCrosshair` and
  `formatHourlyTick`. The functions that write only dates or zone names keep the zone string: `formatDate`,
  `formatWeekday`, `formatWeekdayDate`, `formatBarDay`, `formatCalendarDay`, `dayInZone`, `zoneLabel`, `zoneCity` and
  `zoneName`.
- **Why change the signature** instead of having the file read the setting itself:
  - The type-check then lists every call that still passes a bare zone (about 110 calls), so none is missed.
  - The server formats push text for several phones, so it has to pass the clock explicitly anyway.
  - A `useMemo([tz])` can't hold on to the old clock, because its input changes.
- **Market Hours:** `to12h` and `to12hText` leave `shared/marketHours.ts` (only Market Hours uses them) and become
  `formatWallClock(hhmm, clock)` and `wallClockText(text, clock)` in timeFormat.ts. Exchange Hours already imports
  `formatWallClock`. The market-hours engine keeps its 24-hour strings.
- **Scheduler › Close (local):** the page already reads the Go text ("3:04 PM") into minutes to sort the column
  (`clockToMinutes`). It now writes the time back with `formatWallClock`. The Go service doesn't change.
- **Hourly charts:** `applyHourlyTimeLabels(chart, view)`. A new clock redraws the labels and nothing else, as a new
  zone does.
- **Gap Analysis:** the hour groups get their labels from the formatter. "(ET)" stays: they are hours of the New York
  session.
- **Help tips:** `Hinted` already rewrites "22:45 UTC" into the picked zone. It now writes the result in the picked
  clock too. The two Market Hours tips that write "1:30pm" go through `wallClockText`.
- **Sorting and filtering:** time columns already sort by the moment or by minutes, not by the text (zone plan §11).
  Exchange Hours' filters match the text shown, so typing "16:" finds 4 PM in 24-hour. The sweep checks each sortable
  time column.

### 5.3 Phone notifications

- `server/stockAlerts/push/watcher.ts` reads the clock along with the zone before each send and passes both
  (`viewForDevice`, next to `zoneForDevice`). If the setting can't be read, the notification still goes, in 12-hour, just
  as an unreadable zone falls back to New York time now.
- Nothing changes on the phone, and nobody has to sign up again.

## 6. What stays as it is, on purpose

- **Downloaded files.** The Alert Monitoring CSV keeps 24-hour stamps, so a spreadsheet reads them as times. The Price
  Database exports stay UTC timestamps.
- **Discord.** Each reader's Discord app decides how a `<t:…>` time looks. A message can't follow this setting, just as
  it can't follow the zone (zone plan §13).
- **Stored text.** Job lines stay stored as "Started 2026-12-10 04:40:03 PM ET". The app reads each one and writes it in
  the picked zone and clock, older messages included.
- **Research keys** ("2026-12-10 10:30", New York time) stay as keys. Only the text shown changes.
- **Server logs.**
- **Typing a time in.** The app has no time inputs today.

## 7. Checks

- `scripts/time-zone.test.ts`:
  - every formatter in both clocks, in London, New York and Tokyo, at noon ("12:00 PM" / "12:00"), just after midnight
    ("12:05 AM" / "00:05") and across a clock change.
  - the setting: 12-hour by default, a pick is saved and shared, `?clock=` is neither, and nonsense falls back to
    12-hour.
  - the source search also fails on `hour12`, `hourCycle`, or an "AM"/"PM" literal outside timeFormat.ts. The
    Scheduler's `clockToMinutes` reads the Go text, so it goes on the list of exceptions with its reason.
- `scripts/push.test.ts`: the "Started" line in 24-hour once that's picked, and in 12-hour by default or when the setting
  can't be read.
- The type-check: no call passes a bare zone to a clock formatter.
- **Page checker** (`verify-stock-alerts.mjs`): the time zone block again with `?clock=24h`. Then a sweep that opens every
  page in each clock and fails on a time in the other style: in 24-hour, any "h:mm AM/PM"; in 12-hour, any hour from 13
  to 23 ("15:30"). It never presses the switch on prod, where a pick is saved for every device.
- **Before deploying:** the built viz against a stand-in alert service, every page in both clocks.
- **After deploying:** the same on prod, then the phone's More tab, and a pop-out window following a pick made on the PC.

## 8. Choices made here (say if you want them different)

1. **12-hour is the default**, since most of the app is 12-hour now. The few places that are 24-hour today (hourly
   chart axes and readouts, research bar times, Alert Monitoring's stamps) become 12-hour until 24-hour is picked, so
   the app reads one way. The alternative is to leave each page as it is until a pick is made, which keeps the app mixed.
2. **One pick for all devices**, as with the zone.
3. **No "Automatic" choice.** A browser's default clock comes from its language setting. It doesn't reliably follow the
   12/24-hour switch in Windows or on the iPhone, so it would often be wrong.
4. **Downloaded files stay 24-hour.**
5. **Market Hours writes "2:30 PM"** like the rest of the app, instead of its own "2:30pm".

## 9. Order and size

One step and one deploy, viz only. Most of the work is changing about 110 calls. The type-check lists them, and each
change is the same small edit. The rest is the setting, the switch, Market Hours, the Scheduler's Close (local) column,
the push sender and the checks. Nothing here sends a Discord message.

## 10. As built

The plan stands, with these details:

- **The setting.** `shared/timeZonePref.ts` has `Clock`, `CLOCK_KEY`, `clockOf` and `viewForDevice`.
  `client/src/lib/timeZone.ts` keeps the clock beside the zone: `useTimeView()`, `currentTimeView()` outside React,
  `useClockPref()`, `setClockPref()`, `?clock=`. `useTimeView()` hands back one frozen object per zone and clock.
- **The switch.** `ClockSwitch` in `TimeZonePicker.tsx` (a toggle group at the top of the popover; a second press on
  the chosen side keeps it), and `PhoneClockRow` on the phone's More tab. The globe carries `data-clock` for checks.
- **The formatters.** Every one that writes a time of day takes a `TimeView`. 24-hour uses `hourCycle: "h23"`, so
  hours have two digits and midnight is 00. Alert Monitoring's stamp reads "2026-12-10, 9:40:03 PM" in 12-hour.
  New: `formatHourMark` (Market Hours' timeline, Gap Analysis's hour groups), `formatWallClockText` (the scheduler's
  "3:04 PM"), `wallClockText`, and `localizeHelpTimes`, which replaced `localizeUtcTimes`: one pass over a tip, a
  "22:45 UTC" moment converted to the zone and clock, any other "13:30" to the clock only. The two Market Hours tips are
  now written in 24-hour, so the tip shows them in the chosen clock.
- **The calls.** A small script rewrote the ~110 calls where a component did `const tz = useTimeZone()`; the rest were
  done by hand, prop by prop, until the type-check passed. Memos and effects that listed only the zone now list the
  view, so a new clock reruns them (Gap Analysis, Alert Monitoring's detail sheet, the Price Database and Scanner
  charts, Charts' hourly axis).
- **Market Hours** writes "2:30 PM" like the rest of the app. Its range cells are a little wider than with "2:30pm", so
  in 12-hour some wrap after the dash on a narrow screen. `to12h` and `to12hText` left `shared/marketHours.ts`; their
  tests moved to `time-zone.test.ts`.
- **Phone notifications.** `startPushWatcher(timeZonePref, clockPref)`; the sender reads both before each send.
- **Checks.** `time-zone.test.ts`: every formatter in 24-hour, the formerly 24-hour places in 12-hour, wall clocks,
  help tips, the clock setting, and the source scan now refusing `hourCycle`, `hour12` and "AM"/"PM" literals.
  `push.test.ts`: `viewForDevice` and the watcher following a picked clock. The checker reads the Scheduler, Exchange
  Hours and Starred cards in London 24-hour as well, sees the switch in the popover, and opens every section page in
  each clock looking for a time written the other way. `scripts/clock-sweep.mjs` does that for every other viz page
  (`verify-prod.yml what=clock`).

