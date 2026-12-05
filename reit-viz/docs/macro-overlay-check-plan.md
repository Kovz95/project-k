# Charts › Macro Overlay — freshness check and hover values — plan

**Date:** 2026-12-05 · **Status:** built (decisions in §6, prod audit and as built in §8) · **Scope:** the Macro
Overlay section of the Charts sidebar (`components/Sidebar.tsx` `MacroOverlaySection`)
and how its series draw in a Charts pane (`components/ChartPane.tsx`,
`components/ChartArea.tsx`)

## 1. Goal

1. Confirm every macro overlay shows the latest data FRED has published, and that it
   stays current.
2. Hovering over a macro series shows its value at the top of the pane, like every
   other series, including monthly and quarterly ones such as the Unemployment Rate.

## 2. How it works today

- **Catalog:** 123 FRED series in `FRED_SERIES` (server/routes.ts): 22 daily, 2 weekly,
  96 monthly, 3 quarterly. There are also computed spreads (`COMPUTED_SERIES`), and
  `FRED_SOURCE_OVERRIDES` maps five retired IDs to their current equivalents.
- **Server copy:** `fetchFredCSV` curls `fredgraph.csv` from 2010-01-01 and caches it to
  `DATA_DIR/macro/<id>.json`. `refreshStaleMacro()` runs 2 min after boot and then
  every 3 h. It re-fetches daily and weekly series older than 6 h, and monthly and
  quarterly series older than **24 h**.
- **Adding an overlay** (sidebar click): `GET /api/macro/series?ids=<id>`. It serves
  the cache when the cache is under 12 h old; otherwise it re-curls FRED, falling back
  to the stale copy. The data is stored on the plotted series.
- **Saved layouts:** the workspace save drops macro data (`stripRefetchableData`), and a
  restore re-fetches it through `fetchMacroSeries`. That reads static
  `/data/macro/<id>.json`, served from whichever of dist and DATA_DIR is fresher with
  `Cache-Control: no-cache`, and falls back to the API. A saved layout therefore never
  freezes old values. A tab left open on Charts keeps whatever it fetched until the
  page remounts.
- **Drawing:** on the **daily** chart, macro points are drawn at their own dates.
  Weekly and monthly chart frequencies snap every series onto the shared axis
  (`snapSeriesToAxisDates`, ChartArea `freqView`); the daily view does not.
- **Hover readout:** the row at the top of each pane lists the series that have a point
  on the hovered bar. "Step" series (fundamentals, guidance, `seriesType: "step"`)
  carry their last print forward (`markStepSeries` / `stepCarryDatum`). Macro series
  are not flagged, and the row is hidden when no series has a value on that bar.

## 3. Findings so far (2026-12-05)

- **FRED itself is current for all 123 series** (checked by curl today; none
  discontinued, none behind for its frequency). Latest: daily through 2026-12-03/04,
  most monthly through 2026-10-01, a few through 2026-11-01. UNRATE, PAYEMS and FEDFUNDS
  have November, released this week.
- **Local repro (5210 against the 5001 container, UNRATE on a new pane):**
  1. *No hover value.* The readout never appeared at six hover positions, while the
     price and P/FFO panes showed theirs. Cause: a monthly series has a point on about
     one bar in 21, and it isn't carried forward.
  2. *The macro pane is out of step with the others.* The crosshair was on the same date
     (11 May '26) in all three panes, but the macro pane's visible span started around
     March 2025 against July 2025 for the others. Cause: the daily view syncs panes by
     bar index, and macro points add bars the shared axis doesn't have. That's about 100
     monthly points before the axis starts (FRED data from 2010), plus every
     1st-of-month that falls on a weekend or holiday. Those extra bars push the pane's
     index-to-date mapping roughly 4–5 months off.
  3. *The newest months are squeezed into the right edge.* Locally the axis ends at the
     workbook's last date (2026-07-24), so Aug–Nov 2026 became four one-bar slots at the
     far right. On prod the Yahoo price extension carries the axis to the latest trading
     day, so this should be much milder there. §4 S1 checks it.
- **Not checked yet:** what prod actually serves. Prod needs the login, and the
  password exists only in the GitHub secret, so S1 runs in CI.

## 4. Steps

**S1 — Prod freshness audit (read-only).** A one-off script run in `verify-prod.yml`
from a throwaway branch (`probe/macro-freshness`, deleted after; the recipe used for
the Apply-to-pane check). It signs in and, for every catalog ID:
- reads `/data/macro/<id>.json` (what a restore loads) and `/api/macro/status`;
- curls FRED's latest observation from the runner;
- reports prod's last date against FRED's, plus the cache age.

It doesn't call `/api/macro/series`, because that triggers a refresh and would hide
the lag being measured. Also from the browser: `/api/dates` (where prod's axis ends),
and adding UNRATE and DGS10 on Charts with writes refused, to see how the last points
draw. **Pass:** every series matches FRED, or trails it by less than one refresh
window (6 h daily/weekly, 24 h monthly). Anything else gets a cause before S2.

**S2 — Refresh cadence.** Monthly and quarterly releases (jobs, CPI, housing) appear on
FRED in the morning ET, but the 24 h gate can delay them by up to about 27 h. Proposal:
re-fetch every series older than 3 h on each 3-hourly run. That's 123 small CSVs
every 3 h with 300 ms spacing. The add path's 12 h gate drops to match (3 h). Keep
the stale-copy fallback when FRED fails.

**S3 — Snap macro overlays onto the daily axis.** In ChartArea, give the daily view the
same treatment as weekly/monthly for macro series (ticker `MACRO`):
- each point moves to the first axis date ≥ its date (Sunday 2026-11-01 → Monday
  2026-11-02);
- points before the axis start collapse to its first bar, so the value in force at the
  start shows;
- points after the axis end clamp to the last bar, keeping the latest value.

Keep each point's **real** observation date with it (LWC `customValues`), so the
readout labels the period and not the snapped date. This fixes finding 2, and on a
stale axis it keeps the latest value visible instead of in extra slots.

**S4 — Hover value for macro series.**
- Flag macro series for carry-forward (`markStepSeries(ls, isStep || isMacro)`) without
  changing how the line draws.
- Between prints, the readout shows the value in force, with its period: monthly
  "Unemployment Rate 4.0% · Nov 2026", quarterly "· 3Q26", daily/weekly
  "· as of Dec 3" (only when carried from an earlier day).
- Covers both readout paths in ChartPane: `subscribeCrosshairMove` and the pointer
  fallback `extractCrosshairAt`. It also covers a macro series overlaid on an existing
  pane, and panes whose crosshair follows a hover on another pane.

**S5 — Show the latest date in the overlay list (recommended).** The sidebar list shows
each series' frequency letter only. Add its latest observation ("Nov 2026", "Dec 3")
from a new `lastObs` field in `/api/macro/catalog`, read from the cache files. That
makes staleness visible at a glance from then on.

**S6 — Refresh an open tab (optional).** When the Charts tab becomes visible again more
than 3 h after its macro data was fetched, re-fetch the macro overlays (one request
each, data only).

**S7 — Verify.**
- tsc; a unit test for the snap and the period label.
- Local 5210: UNRATE on a new pane and as an overlay on the price pane. The readout
  shows on every bar (carried value plus period); the macro pane's visible span
  matches the other panes; DGS10 is unchanged on trading days. Repeat on the W, M and
  1H chart frequencies.
- Prod after deploy: rerun S1 with the same throwaway-branch probe, with writes
  refused and stores compared before/after.

## 5. Order

S1 first (read-only, decides whether S2 is urgent), then S3+S4 together (one client
change, one deploy), then S2 and S5 (server, same deploy if ready), and S6 last if
wanted.

## 6. Decisions (2026-12-05)

1. **Line or staircase for monthly/quarterly overlays?** Keep the line; the readout
   gives the in-force value either way.
2. **S5 (latest date in the list):** yes.
3. **S6 (refresh an open tab):** not built; a page change already re-fetches.

## 7. Out of scope

- The Macro page (`/macro`) and Yield Corr draw their own charts. They use the same
  data, so S1/S2 cover their freshness, but not their hover readouts.
- The Data Table column for a macro series shows "—" on bars without a print. The
  same carry-forward could apply there; not part of this plan unless wanted.

## 8. Prod audit (S1) and as built

**S1, 2026-12-05 ~02:35 UTC** (read-only, `verify-prod.yml` from a throwaway branch):
- Prod's axis: 4258 dates, 2009-12-31 → 2026-12-04 (workbook through 2026-11-27,
  Yahoo extension through 2026-12-04). The right-edge squeeze of finding 3 doesn't
  happen there.
- 122 of 123 series matched FRED. **PAYEMS** showed 2026-10-01 against FRED's
  2026-11-01: its cache was written 2026-12-04 04:22 UTC, before that morning's jobs
  report, and the 24 h gate kept it until the next day. UNRATE, from the same report,
  was current only because an overlay add had refreshed it. That's S2.
- The misalignment showed on prod too: the user's Unemployment Rate pane spanned
  2025-09-15 → 2026-11-06 while the other panes spanned 2025-12-17 → 2026-12-04, and
  the 1-Year Treasury pane was a few days off. UNRATE's readout was empty at all five
  hover positions.

**As built:**
- `client/src/lib/macroOverlay.ts`: `snapMacroOntoAxis` (readings onto the daily axis,
  real date in `customValues.obs`), `inferMacroFreq`, `macroPeriodLabel`,
  `macroListDate`, `isMacroSeries`. Tests in `scripts/macro-overlay.test.ts` (run by
  deploy-stack.yml).
- ChartArea: `dailySeriesByPane` snaps macro series in the daily view; the weekly,
  monthly and hourly views already put every series on their axis. Macro panes no
  longer ask for intraday bars for the ticker `MACRO` (a 502 on every 1H switch).
- ChartPane: macro series carry forward in both readout paths (`markStepSeries`), and
  `macroReadoutNote` adds "· Nov 2026" / "· Q3 2026" / "· as of 2026-12-03" to the
  readout row.
- Server: `MACRO_MAX_AGE_HOURS = 3` (the add path) and `MACRO_REFRESH_AGE_HOURS = 2.5`
  (the 3-hourly refresh, every frequency); `/api/macro/catalog` has `lastObs`
  (`macroLastObs`, memoised on file mtime, also used by `/api/source-health`).
- Sidebar: the overlay list shows `lastObs` ("Nov '26", "Q3 '26", "Dec 3") before the
  frequency letter, with the full date in its tooltip.
- Verified locally: client from source on 5210, catalog from a server-from-source on
  5310. The list dates showed; the UNRATE and DGS10 panes spanned exactly the other
  panes' range (same logical range); every hover read out (own pane, a hover on
  another pane, UNRATE overlaid on the price pane); and D/W/M/1H frequencies all
  worked.
