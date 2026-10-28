# Earnings Reaction plan — "how has this name moved after a print like this one?"

Status: BUILT 2026-10-28 (server 0124965 + client/adapter in the following commit; see §8 for what shipped and how it was verified).

The question: *WELL is down 4% after the print — how has WELL historically moved 7 / 14 / 20
trading days after a print where it fell like this?* And the two cousins: *it ran up X% into the
print* and *it has drifted X% since the print*.

## 0. What already exists (and why it doesn't answer the question)

| Surface | What it does today | Gap |
|---|---|---|
| **Event Lab → Study** (`pages/eventlab/StudyFamily.tsx`, `lib/eventStudy.ts`, `lib/eventSources.ts`) | Forward-return event study vs. unconditional baseline at horizons 1/5/20/60 bars. Has an **Earnings** calendar condition (fires on the earnings bar, trigger value = that day's % move) and can AND it with a **σ-move** or **open-gap** condition (`withinBars` smear) — "2σ down within 0 bars of earnings" is expressible. | No plain *% move on the reaction day* threshold (only σ-relative or open-gap); no *run-up into the print* condition; no *post-print drift* condition; horizons are 1/5/20/60 (no 7/14); one name at a time (no peer pooling, so a ±2% band leaves n≈5–10); earnings dates map to the **report date's bar**, so after-close reports (most REITs) are measured on the wrong day. |
| **Event Lab → Sigma → Earnings mode** (`SigmaFamily.tsx computeEarningsMode`) | Per-print reaction table: N-day reaction return, σ-move, percentile for every print in the last Y years, across the universe. | Looks **backward only** — it sizes each reaction but shows nothing about what happened 7/14/20 days *after*. |
| **Earnings Calendar** (`/earnings-calendar`, `lib/earningsNow.tsx`) | Upcoming reporters (FMP stable calendar, forward only) + "E−4" chips on scan rows. | No history, no reactions. |
| **Charts** (`ChartPane earningsDates`) | Orange "E" vertical lines on price panes. | Display only. |
| **Setups / analogs** (`lib/pairSignalAnalyzer computeSignalAnalogs`) | Analog matching on technical signal states. | Not earnings-aware. |

So: **partly** — a one-off "after earnings" study can be hand-built in Event Lab today, but the
specific question (conditional on the reaction size / run-up, with 7-14-20 day paths, pooled across
peers, aligned to the real reaction day, and surfaced automatically for the names that just
reported) is not a feature.

## 1. Data we have / need

- **Earnings dates, long history:** `data/events.json` per workbook ticker (`events.earnings`),
  from the Bloomberg "Earnings report dates" row — e.g. NEE has 65 dates from 2010-04-27 onward
  (~16 years, ~4/yr). Served by `/api/events/:symbol`, read via `getTickerEvents` /
  `fetchEarningsDates`. Workbook names only (77 in the active mode; global-universe names have no
  history here).
- **Report timing (BMO / AMC) — needed to pick the reaction bar.** The workbook dates carry no
  time. FMP's *date-range* calendar (`/stable/earnings-calendar?includeReportTimes=true`, the
  endpoint `/api/earnings-calendar` already calls) returns `time: "bmo" | "amc" | null` for
  historical rows too (checked 2025-10-27: WELL = `amc`, 1,373 timed rows that day). FMP's
  per-symbol history (`/stable/earnings?symbol=`) has **no** time field but has
  `epsActual / epsEstimated / revenueActual / revenueEstimated` back years (WELL rows from 2025 on
  checked; FMP typically goes back 10+ years).
- **Reaction-bar rule:** BMO → the report date's bar; AMC → the next trading bar; unknown →
  per-ticker majority of the known rows (WELL is always AMC), else the bar with the larger
  |close-to-close move| of {D, D+1} as a last resort. This rule is the single most important
  correctness item — the existing Study family gets it wrong for every AMC name.
- **Surprise (optional condition):** EPS and revenue beat/miss % from the FMP per-symbol feed.
  For REITs EPS is noisy (GAAP, not FFO) — treat as an optional filter, default off, and label it
  "EPS surprise (GAAP)". FFO surprise would need the guidance/consensus workbook series; out of
  scope for v1.
- **Prices:** adjusted daily closes + opens (`fetchTickerOHLCV` / `fetchDailyAnySymbol`), same
  loader the Study family uses. Pair/basket subjects are out of scope for v1 (a ratio has no print).

## 2. Engine — `client/src/lib/earningsReaction.ts` (pure, worker-safe, no React)

```ts
interface PrintEvent {
  ticker: string; reportDate: string; timing: "bmo" | "amc" | "unknown";
  reactionIdx: number; reactionDate: string;
  reactionRet: number;          // prior close → reaction close, %
  gapRet: number | null;        // prior close → reaction open, %
  runUp: Record<5|10|20, number | null>;   // close[reactionIdx-1] vs close[reactionIdx-1-k], %
  drift: Record<5|10|20, number | null>;   // reaction close → close +k, % (post-print drift so far)
  fwd: Record<number, number | null>;      // reaction close → close +h for each horizon, %
  epsSurprisePct?: number | null; revSurprisePct?: number | null;
}
interface MatchFilter {
  reaction?: { lo: number; hi: number } | { withinPctOf: number; band: number };  // e.g. −4% ± 2
  runUp?: { bars: 5|10|20; lo: number; hi: number };
  drift?: { bars: 5|10|20; lo: number; hi: number };
  surprise?: "beat" | "miss" | "any";
  years?: number;
}
buildPrintEvents(ticker, { ohlc, dates, times, fmpRows, horizons }) → PrintEvent[]
matchPrints(events, filter) → PrintEvent[]
summarizePrints(matched, allEvents, horizons) → { stats: HorizonStats[], baselinePrints: HorizonStats[], baselineAllDays: HorizonStats[], avgPath, n }
```

- Horizons: `[1, 3, 5, 7, 10, 14, 20, 30, 60]` trading days (the user's 7/14/20 plus the kernel's
  1/5/20/60). `runEventStudy` already takes `opts.horizons`, so stats/avgPath/baseline reuse
  `lib/eventStudy.ts` unchanged; only the trigger indices are new.
- Two baselines, both shown: *all prints* for the name (is a −4% print different from a typical
  print?) and *all days* (is it different from any day?).
- **Peer pooling:** `poolPrints(tickers, filter)` concatenates matched events across a peer set
  (same sub-sector / basket / whole workbook) so n reaches 30+. Pooled stats are the headline
  when the single name's n < 10, with the single name's rows still listed.
- Reuse: `computeHorizonStats`, `buildHistogram`, `avgPath` from `eventStudy.ts`;
  `datesToBarIndices` replaced by the reaction-bar rule above (new helper
  `reactionBarIndices(dates, times, barDates)` in `eventSources.ts` so the Study family can adopt
  it too — that is a bug fix for the existing Earnings condition).

## 3. Server — timing + surprise history

- `GET /api/earnings-history/:symbol` → `{ rows: [{ date, time, epsActual, epsEstimated,
  revenueActual, revenueEstimated }] }`, file-cached per symbol under `data/earnings-history/`
  (24 h TTL, FMP key from `.env`, same stale-serve pattern as `/api/earnings-calendar`).
  - Source A (dates + surprise): FMP `/stable/earnings?symbol=` (no time).
  - Source B (time): the calendar endpoint, fetched per *reaction window* for the dates in A
    (one call per print date, ≤80 calls per symbol once, then cached; the existing 3-day chunk
    + recursive-split helper handles the 4,000-row cap). The calendar cache the server already
    keeps for the forward feed is also folded into this store daily, so timing accumulates for
    free going forward.
  - Union with the workbook dates: workbook dates are authoritative for *existence*; FMP adds
    time + surprise where it has the date (±1 day match tolerates date-vs-reaction labeling).
- Add to `DATA_READ_ROUTE` so read-only probes work; register the cache dir in the backup list
  (see the liquidity-capacity deploy gotcha — a new data dir once broke the backup tar).

## 4. UI — new Event Lab family "Earnings" (`pages/eventlab/EarningsFamily.tsx`)

A fourth tab next to Performance / Study / Sigma, alias route `/earnings-reaction`. Two views:

**A. Playbook (single name)** — the WELL question.
- Ticker picker (UnifiedTickerPicker; workbook names only in v1, external names get "no
  earnings history").
- "Latest print" card: report date, timing, reaction so far. If the print is today / the
  reaction day is today, the reaction is the live quote vs. prior close (`/api/quotes/live`,
  as the Sigma family does); otherwise the closed reaction return, plus drift-to-date.
- Filter row, prefilled from the latest print: **Reaction** band (default: latest reaction ± 2 pp,
  or a "same sign, ≥ |x|%" mode), **Run-up** (bars 5/10/20, band, off by default), **Drift** (off),
  **Surprise** (any), **Years** (all), **Pool peers** (off / sub-sector / basket / workbook).
- Results: the standard study block — horizon stats table (n, mean, median, hit rate, p25/p75,
  vs. both baselines), avg-path chart to +60d with the current print's path overlaid as a
  second line (so you see where "today" sits vs. the historical path), histogram at the
  selected horizon, and the per-print table (date, timing, reaction, run-up, surprise,
  fwd 7/14/20…), sortable + column filters, each row → Charts with "E" line + print marker.
- Hand-offs: "Chart" (`sendConfigToCharts` with the matched prints as dated signals, like
  MA Slope does), "Open in Study" (prefills an Event Study with the equivalent conditions so the
  user can extend it with the full vocabulary).

**B. Screen (universe)** — who just reported, and what does history say.
- Scope: BasketScopeSelect + ClassificationFilters (same as the other screens) + "reported in
  the last N trading days" (default 5) or "reports in the next N days" (for the run-up case).
- One row per name: reaction, run-up 10d, drift, EPS surprise, then the conditional history
  (n, hit rate and median at the primary horizon, edge vs. all-prints baseline, pooled n) and a
  verdict chip: **Follow** (history continues the move), **Fade** (history reverses), **Noise**
  (n < 10 or |edge| < 1 pp). Sort/filters/collapsible groups as everywhere else; row → Playbook.
- Nightly alert (`AlertMeButton`, screenId `earnings-reaction`): adapter runs the screen over the
  scope and posts names whose print reaction entered a Follow/Fade verdict; key =
  ticker|reportDate|verdict. Same "Clear the as-of date first" gate as the other screens.
- **As of** date (`earnings-asof`) like every other screen: prices cut after the date, "last N
  days" measured from it, so a print can be replayed as it looked that day.

Persistence: workspace tab `earnings-reaction` (filters, scope, ticker), PagePresets templates,
`useWorkspaceState` for the last screen rows (results are small).

## 5. Phases

| # | Work | Est. | Verify |
|---|---|---|---|
| 1 | Server `/api/earnings-history/:symbol` + cache + backup-list + DATA_READ_ROUTE | 0.5 d | curl WELL: dates match workbook ±1d, `time` present on recent rows; stale-serve when FMP down |
| 2 | `lib/earningsReaction.ts` + `reactionBarIndices` (and switch the Study family's Earnings condition to it) | 1 d | tsx suite vs. Sigma earnings-mode numbers (reaction returns must match for BMO names; AMC names shift one bar — that is the fix); golden file for WELL/PLD/O |
| 3 | Playbook view | 1.5 d | prod probe: WELL latest print card, −4%±2 band → n, 7/14/20 stats, avg path has the overlay, row → Charts shows E line |
| 4 | Screen view + verdicts + alert adapter + As-of | 1.5 d | prod probe: last-5-day reporters list, verdict chips, alert spec summary, as-of replay of 2025-10-28 shows that week's reporters |
| 5 | Docs + memory + Event Lab README line | 0.25 d | — |

Total ≈ 5 days of work in this codebase's style (edit scripts, tsc, pure suites, prod probes).

## 6. Decisions to confirm with the user before Phase 3

1. **Default band:** "latest reaction ± 2 pp" vs. "same sign and at least as big". (Plan: ±2 pp,
   switchable.)
2. **Primary horizon** for the Screen verdict: 14 days? (Plan: 14, selectable 7/14/20.)
3. **Pooling default** on the Screen: sub-sector pool whenever the single-name n < 10. (Plan: yes,
   shown with a "pooled" badge.)
4. **Surprise source:** GAAP EPS from FMP is a weak REIT signal; ship it labeled, or wait for an
   FFO-surprise series from the workbook? (Plan: ship labeled, default off.)
5. **Global-universe names:** v1 = workbook only (dates exist there). FMP dates could extend it to
   any name later (Phase 6).

## 7. Gotchas carried over from neighbouring features

- FMP stable calendar caps 4,000 rows keeping the *tail*; always chunk ≤3 days (earnings-calendar
  memory). v3 drops the current day — never use it.
- `events.json` dates can be `M/D/YYYY` in older uploads; normalize before matching.
- Deploy ships only `dist/` — any new server data dir must be created by the server at runtime
  and added to the backup list.
- Event Lab probes: use per-mode testids, never button text (top-nav "Earnings Cal" collides).
- `runEventStudy` baselines sample every bar — pass the same horizon list to both the matched
  study and the all-prints baseline or the columns won't line up.

## 8. What shipped (2026-10-28)

- **Server** `server/earningsHistory.ts` + `GET /api/earnings-history/:symbol` (0124965): per-symbol FMP
  history (dates + EPS/revenue actual vs. estimate, 24 h TTL, stale-served) and a per-DATE timing cache
  (one calendar call per day covers every reporter that day; final once past; forward-calendar rows folded
  in; 40-date budget per request). Prod: WELL 166 rows (1985 → next print 2027-02-09), 24 timed `amc`;
  DLR 93 rows, 21 `amc` + 1 `bmo`. Read-only route (DATA_READ_ROUTE).
- **Engine** `client/src/lib/earningsReaction.ts`: `buildPrintEvents` (reaction-bar rule; adjusted-close
  returns, raw open gap; run-up 5/10/20; fwd 1/3/5/7/10/14/20/30/60; 60-day path; EPS/revenue surprise),
  `matchPrints`, `summarizePrints` (stats + all-prints and all-days baselines + avg path, pooling = plain
  concatenation), `verdictFor` (Follow / Fade / Noise), `reactionBand` (±pp, never crossing zero when the
  move is at least a band wide), `loadPrintEvents` (daily series + workbook dates + FMP rows; **FMP dates
  are authoritative inside their range** — the FactSet-mode workbook "earnings" row carries other
  corporate events, e.g. DLR had 146 dates; workbook-only dates are de-duplicated at 21 calendar days;
  prints after the series end become `nextPrintDate`; `asOf` cuts the series and the prints).
  Check: scratchpad `earnings-engine-check.mts` — 13/13 (WELL 2025-10-27 AMC → reacts 2025-10-28; latest
  print 2026-10-26 AMC → 2026-10-27 −5.77%, the print the user asked about).
- **UI** Event Lab → **Earnings** tab (`pages/eventlab/EarningsFamily.tsx`, alias `/earnings-reaction`,
  `?ticker=` deep link, palette entry): Playbook + Screen as planned (§4), plus "analyse this print" by
  clicking a matched row, the live-quote reaction when the print happened after the series end
  (`/api/quotes/live`), peer pooling (sub-sector / sector / whole scope), templates, workspace tab
  `earnings-reaction`, screen rows persisted. Testids `earnings-*` (page, view-*, band, horizon, years,
  pool, minn, surprise, runup-on, drift-on, asof(-clear), picker, current, n, verdict, chart-all,
  stats-table / stat-<h>, path, matched-table / print-<T>-<date>, back-latest, run, cancel, window,
  lastdays, alert(-error), screen-table / row-<T>, screen-empty).
- **Alert** adapter `earnings-reaction` (server/alerts/adapters.ts) + inbox label; key = name|print|verdict.
- Deviations from the plan: the Study family's Earnings condition was NOT switched to the reaction-bar
  rule (kept verbatim — its users may rely on the report-date bar); FFO surprise still out of scope;
  the Screen's "reports in the next N days" view uses the 10-day run-up band in place of the reaction band.
- **Verification (2026-10-28):** `earnings-engine-check.mts` 13/13 on prod data; adapter parity via a
  throwaway prod alert (`earnings-prod-alert.mjs`, whole workbook, minN 3, lastDays 90): server run
  status ok, **26 hits = 26 expected** from the local reproduction (`earnings-adapter-local.mts`), every
  hit a Follow/Fade with the stats in its detail; alert deleted afterwards (prod 0 alerts). With the
  default spec (minN 10, pooling off) the ten largest names all come out Noise — e.g. WELL's −5.77% print
  has 3 own matches (14d median +6.4%, 67% up) and 38 pooled (median +0.3%, 58% up), which is the honest
  answer: history is thin and mixed. Deep links are `/?ticker=WELL#/earnings-reaction` (the hash router
  carries no query — fixed after the first probe 404'd on `#/earnings-reaction?ticker=`).

## 9. Surprise from the workbook consensus (2026-10-28)

**Ask:** pull consensus from the Bloomberg / FactSet workbooks instead of FMP and let the user pick the
metric the surprise is calculated on.

**Data fact that shaped it:** the market-data workbooks carry *consensus* — `FFO / AFFO / EPS / Sales /
EBITDA FY1 + FY2`, `Operating Income / Free cash flow / Dividend per share / NAV per share / Book value
(consensus FY1/FY2)`, `EPRA EPS (consensus FY1/FY2)`, plus next-quarter consensus for EPS / Sales /
EBITDA / OpInc — but **no reported quarterly actuals**: the `… LTM` / `… FY0` series are stamped on the
fiscal period END (e.g. WELL FFO LTM steps on 2025-09-30, before the 10-27 print), so neither the
quarter's actual nor the year-ago quarter can be recovered from them, and the fundamentals store holds
quarterly actuals for 3 uploaded names only. A true quarter actual-vs-consensus therefore isn't
computable from what's in the workbooks today.

**What shipped instead — "Street revision" surprise** (`lib/earningsReaction.ts`):
- `SurpriseConfig { basis: "revision" | "fmp"; metric; bars }`, default `revision / FFO / +3d`.
  `SURPRISE_METRICS` = every FY1/FY2 consensus pair above + `auto` ("Company default": the
  `EPS FY1 (Default)` / `EPS (Default)` pseudo-metrics → FFO for REITs, EPRA for GB names, else EPS).
- `surprisePct` = FY1 consensus of the metric `bars` trading days after the reaction bar vs. the bar
  before it, as % of |before|. `loadConsensusSeries` chain-links FY1 across the fiscal-year roll with
  the attribution lib's `fyRollsFromDates` (Bloomberg `fy_roll` events) / `detectFyRolls`, so a Q4
  print — which rolls FY1 to the next year the same day — compares the SAME fiscal year (new FY1 vs.
  old FY2) and the FY1→FY2 growth spread never reads as a raise (WELL 2025-02-11: +1.0% vs. a naive
  +12.5%). `alignConsensus` carries a value over gaps ≤ 7 days but never past the series' last point:
  the Yahoo-extended tail after the workbook upload has no consensus, and carrying it read as "0%
  revision" instead of "unknown" (caught by the check); likewise `loadConsensusSeries` cuts the
  series at `/api/data/status.workbookLastDate`, because the price extension CARRIES every estimate
  series at its last workbook value past that date (the 2026-10-26 WELL print read "0.00%" until this;
  the card now says "consensus known to 2026-10-19 — refresh the workbook"). `surpriseBars` = bars
  actually measured (a print 1–2 days before the workbook date is partial and shows "(1d so far)");
  `surprisePre/Post` back the tooltip.
- `MatchFilter.surprise` ("beat" = raised / "miss" = cut) now reads `surprisePct` on the configured
  basis, plus `surpriseMin` (|%| threshold). Basis `fmp` keeps FMP's GAAP EPS actual-vs-estimate.
- **UI:** the "EPS surprise" control became a **Surprise** group — basis (Street revision / EPS beat
  FMP), metric picker, +1/3/5/10d window, sign (Any / Raised / Cut), min |%|; testids
  `earnings-surprise-basis / -metric / -bars / -surprise / -surprise-min`. The current-print card,
  matched table and Screen table show the configured surprise (header titled with its label, e.g.
  "FFO / share FY1 revision +3d"); the source line says which basis the loaded events carry and
  whether the name has the series (`earnings-source`). Loads are cached per ticker × as-of × basis.
- **Alert spec** carries `surpriseCfg` + `surpriseMin`; the adapter loads with the same basis and
  appends the surprise to each hit's detail.
- **Check** (scratchpad `earnings-surprise-check.mts`, 13/13 on prod data): WELL 2025-10-27 FFO FY1
  5.131 → 5.204 = +1.43% over 3 bars; 26/26 non-roll prints equal a direct FY1 ratio; Q4 roll handled;
  Revenue +5d and EPS +1d match the raw series; `auto` = FFO for WELL; FMP basis = GAAP EPS beat;
  as-of the reaction day uses the 1 known bar (+0.76%); NAV (12 points) → null, never a stale carry.

**Upgrade path to a true quarter surprise** (one workbook change, no code beyond a metric entry):
add the quarter ACTUAL per metric to the BQL / FactSet pull (Bloomberg `IS_EPS` / `FFO_PER_SH` by
fiscal period, FactSet `FF_EPS`-style quarterly actuals) and, for FFO/AFFO, a next-quarter consensus
item (`BEst FFO/sh NQ`); then surprise = actual − NQ consensus on the bar before the print. The
engine's `consensus` input and `surpriseBasis` are shaped so an "actual" basis slots in beside
"revision".

**Prod verification (2026-10-28, 0e3cde8 + 4883c96):** UI probe `earnings-surprise-prod2.mjs` 14/14 —
defaults Street revision / FFO / +3d; 12 metrics in the picker; the 2026-10-26 print shows "consensus
known to 2026-10-19 — refresh the workbook"; as of 2025-11-30 the 2025-10-27 print reads FFO +1.4%
and, after switching the metric, Revenue +5d +0.9%; Raised ≥ 1% cuts n 3 → 1 (the one match +2.3%);
FMP basis hides the pickers; Screen has the Surprise column; alert preview names the filter. Alert
parity via a throwaway prod alert (whole workbook, minN 3, lastDays 90, surprise Raised): status ok,
**26 hits = 26 expected** from the local reproduction with the same filter (the filter does change the
sets — e.g. MAC 42 → 24 own matches, WPC Noise → Fade — the equal total is coincidence), 22 of the 26
details carry the revision (the other 4 are prints past the workbook date); alert deleted, prod 0 alerts.
