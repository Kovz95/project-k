# Pair Rank › Setups › Log — the monthly forward record

**Why.** Setups v2 (docs/pair-setups-v2-results.md) used up the 2021→2026-11 holdout: the
model had no edge there, and any redesign built on those findings can only be judged on data
that didn't exist yet. The log produces that data. After the close on each month-end the
server saves what Setups said, then scores it as 1M / 2M / 3M pass. The nightly alert and
the Pair Book hookup stay held until this record shows something.

## What gets logged

A **log** is a saved universe plus Setups settings (daily / weekly MA, call threshold |z|,
ranking aggregation, market HARSI). You start one from the tab ("Log this setup monthly").
Several logs can run side by side, and one spec can only be active once.

An **entry** is one month-end for one log, written once and never updated:

- every pair's predicted edge and z (calls only above 5,000 pairs, i.e. more than ~100 names);
- the 1..N ranking (order and score);
- each leg's raw close and its distance / percentile vs the daily MA (for the side breakdown);
- the time it was written and the engine version (`SETUPS_ENGINE_VERSION` in
  lib/pairSetupsRun.ts — bump it when a change could alter calls).

## When

- **Nightly at 22:35 UTC** (`SETUPS_LOG_UTC`), plus a check 4 minutes after each boot. Only
  production schedules it; set `SETUPS_LOG_NIGHTLY=1` to schedule elsewhere.
- **Due rule** (`dueMonthEnds`): a month-end on or after the log's start date, not yet logged,
  that is complete. Complete means VNQ's data has moved into the next month, or it is VNQ's
  last bar, it is the month's last NYSE trading day (shared/usMarketCalendar.ts, computed
  rules, checked against 16 years of VNQ trading days) and New York is past 16:30.
- So an entry is normally written on the month-end evening. That is **before the next
  session's close, which is the entry price** in both the model's target and the scoring.
- **Late** = written after that close (a missed night caught up later, at most 6 month-ends
  per run). It still counts: the calls only use data up to the month-end, which is the
  no-look-ahead test.
- **Back-filled** = forced for a past date via `POST /api/setups-log/run {id, asOf}`, which
  only the API offers. These are shown but kept out of the record.
- Pausing keeps the entries. Resuming restarts from that day, so the paused stretch stays empty.

## Scoring (client, `scoreSetupsLogEntry`)

- **Entry** = the first bar after the month-end; **exit** = h bars later, on dividend-adjusted
  closes. This is the engine's own target: `ln(A[e+h]/A[e]) − ln(B[e+h]/B[e])`.
- **Status:** pending until the entry close, open (marked to the latest close) until h bars
  have passed, then closed.
- **Per month:**
  - calls (|z| ≥ the log's threshold): mean spread in the call's direction, and hit rate;
  - ranking: top fifth − bottom fifth (demeaned) and rank IC;
  - pair IC, from every stored pair.
- **Record** (`setupsLogRecord`): monthly means over closed, non-back-filled months, with a
  Newey-West t (lag ⌈h/21⌉, shown from 6 months). It also pools every call and splits the
  calls by side (both above / split long above / split short above / both below).

## Code

| | |
|---|---|
| shared/usMarketCalendar.ts | NYSE holidays, last trading day of a month, next trading day, NY clock |
| client/src/lib/setupsLog.ts | spec, payload, compaction, due rule, late flag, scoring, record (pure) |
| server/setupsLog/index.ts | tables `setups_logs` / `setups_log_entries`, runner, schedule, API |
| server/setupsLog/worker.ts | worker thread: the client's loadBars + runPairSetups (asOf) + compaction; built to dist/setupsLogWorker.mjs |
| server/alerts/browserStandIns.ts | browser globals for both worker threads (moved out of the alerts worker) |
| client/src/components/pairRank/SetupsLogView.tsx | the Log view: start / pause / delete, record, months, detail |

**API:**

- `GET /api/setups-log` returns `{logs, state}`.
- `GET /api/setups-log/:id/entries`.
- `POST /api/setups-log {name?, spec}`.
- `POST /api/setups-log/:id/update {name?, active?}`.
- `POST /api/setups-log/:id/delete`.
- `POST /api/setups-log/run {}` (check now) or `{id, asOf}` (back-fill).

**Server log lines:**

- `[setups-log] nightly check scheduled for …`
- `[setups-log] log N YYYY-MM-DD logged (late) · K names · Xs`
- `[setups-log] nothing due (nightly) · next month-end …`

## Tests

- `scripts/test-setups-log.ts <prices.json> <market.json>`:
  - the calendar, against the rules and against VNQ's trading days 2010–2026;
  - the due rule and the late flag;
  - spec normalization;
  - entry from full data = entry from data cut at the month-end;
  - scoring = a brute-force recompute, which reads nothing before the entry close;
  - the record's months, means and t.
- `verify-setups-log.mjs` (`BASE=…`):
  - Start, then Delete through the UI;
  - a TEST log back-filled on the server, scored in the UI = an independent Node scoring
    (row and every call, 1M and 3M);
  - back-filled months stay out of the record;
  - Pause / Resume;
  - cleanup leaves the log list as it was. Prod-safe.
- Local server check (2026-11-19): server entry = the client engine run on the same bars
  (byte-identical); the built `dist/setupsLogWorker.mjs` = the dev worker.
