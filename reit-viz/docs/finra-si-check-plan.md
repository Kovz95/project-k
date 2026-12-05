# Short Interest: FINRA source check — plan

**Date:** 2026-12-05 · **Status:** checked and fixed (§8: what the check found;
§9: as built; decisions in §7 taken as recommended) · **Builds on:**
`docs/finra-short-interest-plan.md` (built 2026-11-18, 0b51274f)

## 1. The ask

Sentiment › Short Interest: with the source switch on **FINRA** instead of
**Workbook**, none of the data loads. Find out why, fix it, and leave a check
behind so it stays working.

## 2. How FINRA numbers reach the table

Each link can break on its own, and each looks different on the page.

| # | Link | Where | If it breaks |
|---|---|---|---|
| L1 | FINRA API → shared store `data/finra-short-interest.json` | `refreshFinraSI`, 4 min after boot then every 12 h (production) | every FINRA column blank |
| L2 | store → each data mode's ticker files, 7 series | `projectFinraSI` (after a new report, any data write, the price extension, or boot when the store is newer than the mode's manifest) | every FINRA column blank in that mode only |
| L3 | the % needs a market cap: shares short ÷ (FMP cap ÷ close) | `cachedCapRows`, cache in `data/market-caps/`, warmed for the **active** mode's names only | SI%, %ile 3Y, z 3Y, vs Sub and all four Δ columns blank (they are all built from the %); only Days to Cover and Shares Short fill |
| L4 | ticker files → `/api/batch-metrics` (latest values), `/api/batch-series` (history) | `routes.ts`; a value older than 63 bars reads as null | blank or partly blank columns |
| L5 | engine → table | `shortInterestEngine.ts` (`SI_SOURCES.finra`), `ShortInterest.tsx` | stuck loading, or a client error |

## 3. What the code reading found (2026-12-05)

- **Nothing in the FINRA path changed since it shipped.** No commit since
  0b51274f touches `finraShortInterest.ts`, and the engine's FINRA mapping is as
  built. Something on prod's data side is the likelier cause than new client code.
- **Prod moved into a container on 2026-12-04** (P8 Step 3). The FINRA store and
  the cap cache sit where pm2 kept them (`/opt/reit-viz/data`, mounted at
  `/state`, and `/app/data` links to it). `NODE_ENV=production`, so the fetches are on.
- The last container inspect (2026-12-04 23:46 UTC) has **no `[finra-si] failed`
  line** since the container started at 20:24. Its errors grep would have caught
  one, so L1 probably didn't fail then. That inspect doesn't print the
  successful `[finra-si]` lines, so the store's state is still unknown.
- **The FINRA checks were never kept.** `verify-finra-si.mjs` lived in a session
  scratchpad and was never committed. The plan's F4 step 6 (repeat on prod)
  left no record. Nothing that runs today looks at the FINRA source.
- **A confirmed bug that hides the cause:** the "No FINRA short interest in this
  data set yet" note checks `Object.keys(siMetrics.siPct).length === 0`. But
  `fetchSiMetrics` stores a key for every ticker, null included. So when the
  server answers with all nulls, the note never shows. You get a blank table
  with no explanation.
- **The % depends on caps (L3), and that is the likeliest suspect for "nothing
  loads".** Without a cached cap for a name, SI% is blank. The %ile, z, vs Sub and
  every Δ column are computed from the %, so they go blank too. Only Days to
  Cover and Shares Short would fill, at the right edge of a wide table. Caps are
  warmed only for the active mode's names, and they reach the series only at the
  next re-projection.
- **Local runs can't reproduce it:** the 5001 container predates FINRA, and
  there's no FMP key here (no caps). Prod is the only place to look.

## 4. Step A — find the broken link (read-only, nothing deploys)

A probe on a throwaway branch, `probe/finra-si`, run by `verify-prod.yml`
`what=probe` with the site login secret. It follows the probe rules: every
non-GET is refused except the read-only batch calls, store writes are blocked,
and `/api/kv`, `/api/workspaces` and `/api/ticker-labels` are snapshotted before
and after. Delete the branch afterwards.

1. **Server status** (GET): `/api/finra-si` (latest settlement, names covered of
   asked, last run, each mode's projection time and name count), `/api/data-mode`
   (active mode), `/api/source-health` (FINRA row), `/api/market-caps/status` (cap
   coverage).
2. **What the table would get** (POST, read-only): `/api/batch-metrics` at the
   last date for the 7 FINRA series plus the workbook's `Short Interest%`. Gives
   the number of names with a value, per series.
3. **History:** `/api/batch-series` for `Short Interest% (FINRA)` and `Shares
   Short (FINRA)`: per name, the last stamped date vs the axis end. This catches a
   series that stopped or never reached the extended axis.
4. **Spot-check vs FINRA itself:** call the FINRA API from the runner for O, SPG,
   PLD, EQIX and BRK.B (share class). Compare shares short and days to cover at
   the latest settlement, and the % against shares ÷ (cap ÷ close).
5. **The page in a browser:** Sentiment › Short Interest under Workbook, then
   FINRA. Record per column how many rows have a value, whether the empty note
   shows, console errors, failed requests, and how long the columns take to
   fill. Screenshots of both.

The result is a short table: L1–L5, ok or broken, with the reading that shows it.

## 5. Step B — fix what Step A finds

| Finding | Fix |
|---|---|
| L1: store empty, old, or `lastRun.ok` false | Fix the cause the error names. Then one manual `POST /api/finra-si/refresh {force:true, project:true}` (writes only the FINRA store and the FINRA keys in ticker files). |
| L2: store fine, active mode's projection missing or old | Re-project (the same call with `project:true`). Find why the trigger missed it, and add a boot check that re-projects when a sample of ticker files lacks the keys the manifest lists, not only when the store is newer. |
| L3: shares and DTC fill, % blank | Warm caps for every mode's US names, not only the active mode's. Re-project when a cap warm adds names. Show which names lack a cap (D3). |
| L4: series present but end before the axis | Make the price extension's re-stamp run whenever the projection's axis is shorter than the current axis, not only by timestamp. |
| L5: client error | Fix in the engine or page, with a test. |

Whatever Step A finds, two changes ship:

- **An honest empty state.** Count finite values, not keys. Say which part is
  missing: "FINRA reports for 68 of 72 names (latest settlement 2026-11-14,
  published 2026-11-26); the % needs a market cap, missing for 9 names: …". The
  same line also shows when everything is fine, as a coverage line, so stale data
  is visible at a glance.
- **Series Health:** the FINRA row goes amber when the active mode's projection
  is older than the store, or when fewer than 80% of the workbook's US names have
  a %.

## 6. Step C — keep it checked

- **Commit a FINRA check**, `scripts/verify-finra-si.mjs`: steps 1–4 of §4 plus
  the page under both sources, with the switch timed (built as one script; §9).
  It runs locally (verify server) and on prod (`verify-prod.yml what=si`, signed
  in, read-only).
- **The container inspect** (`server-p8-viz.yml`) also prints `[finra-si]` and
  `[market-caps]` lines.
- **Engine test:** the empty note and coverage line, from null-filled vs
  value-filled metrics (`scripts/test-finra-si.ts`).

## 7. Decisions

- **D1 — run the read-only probe (Step A)?** It needs a push of a throwaway
  branch, `probe/finra-si`, and a manual workflow run; nothing deploys, and the
  branch is deleted after. *Recommended: yes.*
- **D2 — if L1 or L2 is broken, one manual refresh and re-project on prod?** It
  writes only the FINRA store and the 7 FINRA series in ticker files (the
  workbook's own `Short Interest%` is never touched). *Recommended: yes, right
  after Step A, then re-run the probe.*
- **D3 — a name with no cached market cap:** (a) keep its % blank, show shares
  and DTC, and list it in the coverage line *(recommended: FINRA's figure stays
  "% of shares outstanding" and nothing is guessed)*; or (b) fall back to FMP's
  current shares outstanding for the whole history. That is wrong for names whose
  share count changed, which is why the original plan rejected it.
- **D4 — where the post-deploy FINRA check runs:** a new `what=si` input on
  `verify-prod.yml` *(recommended)*, or folded into the Stock Alerts checker
  (which is about the alert section, not viz pages).

## 8. What the check found (prod, 2026-12-05)

`verify-prod.yml what=si` from a throwaway branch, read-only, stores unchanged.

- **L1–L4 were all fine.**
  - Feed: settlement 2026-11-13, 77 of 77 names, last run OK.
  - Projection: factset (active) 72 names, bloomberg 77, newer than the store.
  - Caps: 72 of 72 cached.
  - Reads: every FINRA series has a value for 72 of 72 names (Δ 3M / 6M 71), and
    the history reaches the axis end (2026-12-04).
  - O, SPG, PLD, EQIX matched FINRA's own 2026-11-13 report exactly (shares
    short and days to cover).
  - So D2 (a manual refresh) and D3 (missing caps) weren't needed.
- **L5 was the problem: the first switch after a restart or data write.** Right
  after the Breadth deploy, Workbook → FINRA showed no rows for **39 s**, with no
  message. Switching again took 0 s.
  - The FINRA view asked for its 7 latest-value series in 7 separate
    `/api/batch-metrics` calls, plus `/api/batch-series` for its history. Each is a
    full scan of every ticker file, about 5–8 s cold on prod, and they run at once.
  - The table had no rows until all 7 answered.
  - The prewarm replays the 20 most recent scans; a rarely used source drops out of
    that list, and every data write (the nightly price extension, the FINRA
    projection itself, uploads) makes every scan cold again.
  - The first probe run missed this: the user's autosaved workspace opened the page
    already on FINRA, so the script never switched. The check now answers the
    workspace list with nothing, so the page starts on Workbook.
- The empty-note bug from §3 was real: the note never showed, whatever came back.

## 9. As built (2026-12-05)

- **One request for both sources' latest values.** `SI_LATEST_METRICS`, in the new
  `shared/shortInterestSources.ts`, lists the 12 series of both sources.
  `dataService.getLatestMetricsForAllTickers` fetches them in one `/api/batch-metrics`
  call: one scan instead of five (Workbook) or seven (FINRA), finite values only.
  The page keeps that answer under one query key (`/si-latest`), so switching
  source needs no request. `fetchSiMetrics(source)` (the nightly alert's path)
  reads the same answer.
- **The tab's scans stay warm.** `scanPrewarm.pinScans` replays three scans on
  every warm-up (restart, data write, mode switch), before the 20 remembered ones:
  the latest-values call and each source's history (`SI_PREWARM_SCANS`, the
  page's exact request bodies). Locally: 5.3 s in the background after a FINRA
  projection.
- **History without per-name downloads.** `fetchSiHistory` asks the per-name
  fallback only for names the history batch returned. A name it left out has no
  stored series, so its whole ticker file was downloaded for nothing (locally 23
  names, about 9 s under FINRA; now 0 s).
- **The page says what's happening.**
  - "Loading short interest…" while the latest values are on their way (or "didn't
    load" when the request fails), instead of an empty table.
  - "Loading each name's history…" while the 3Y %ile, z and trend columns fill.
  - Under FINRA, a coverage line: names reported of names in the workbook, the
    latest settlement, the publication rule, and in amber the names whose % is
    missing (no market cap) or a feed with no report for over 35 days.
  - The empty note now counts values, not keys.
- **Parity:** under both sources, the rows from the new single request equal the
  old per-metric calls on the same data (99 rows each), and no name loses its history.
- **Checks kept:**
  - `scripts/verify-finra-si.mjs` (L1–L5 plus the spot check; `SI_ONLY=page` runs
    the page alone, before anything warms its scans), run as `verify-prod.yml
    what=si` (`action=page|server` to pick a part).
  - `scripts/short-interest-sources.test.ts`: the one request covers both sources,
    the warmed scans match the page's requests, and the coverage counts.
  - Both that test and `scripts/test-finra-si.ts` now run in deploy-stack.yml.
