# Absolute direction column ("Chart says") — plan

## The ask

> "Wherever there's a ranking of stocks from 1 to n, I also want to have a column that says
> for each one whether the stock is looking like it's going to go up or down on an absolute
> basis, not a relative basis" — "based on the stock chart of the individual company".

Every ranking in the app is **relative**: Rank Matrix's eight models, Pair Rank (all
pairwise pairs), Weekly Ranks, Ranking and the others order names against each other. A
name can be #1 of 60 and still be falling with everything else. The new column answers a
different question per name, from its own chart only: up, down, or neither.

## What exists (inventory, 2026-12-02)

**Surfaces that rank stocks 1..N (15):**

| Surface | Route | Already loads OHLC? |
|---|---|---|
| Weekly Ranks (Rank, Vs models) | /weekly-ranks | Vs models only |
| Rank Matrix › Stocks | /rank-matrix | yes (`loadOhlc`) |
| Pair Rank › Ranking (+ MTF ladder) | /pair-rank | closes only (may be a metric basis) |
| Pair Rank › Setups › Ranking | /pair-rank | in its worker |
| Ranking (+ /ranker, /relative-strength) | /ranking | no |
| Trend Template screen | /trend-template | yes |
| Technical Strength Rank | /trend-template | yes |
| Level Proximity Rank | /levels | yes |
| PCA residual rank | /pca | yes |
| Live Signal Rank | /universal-screener | bundles |
| Earnings Momentum Rank | /earnings-reaction | no |
| Analogs › Rank the group | /analogs | in its worker |
| Seasonal Rank | /performance | yes |
| Regimes › Rank for today | /performance | server |
| Heatmap | /heatmap | no |

Pair-row tables (Rank Matrix › Pairs, Pair Book, Pair Matrix, Disloc rank) rank pairs, not
stocks.

**Absolute, own-chart signals already in the code:** Trend Template (`lib/trendTemplate`,
8 criteria), MA slope Schmitt state (`lib/maSlope`, with a per-name record in
`lib/maSlopeSweep`), strength components (`lib/strengthRank`: price vs rising MA on D/W/M,
slope states), Live signal direction with its walk-forward record (`lib/signalRank`), key
technical breaks (`lib/keyTechnicals`), HARSI deciles, Analogs. **None of them is shown as a
column anywhere today, and none has been tested as an absolute up/down call** (their
Validate tabs test the cross-section, and none shows an edge). There's no shared up/down badge.

**Closest precedent: the Course / Rest column** (docs/live-window-course-plan.md). The
server computes it once, one react-query hook (`lib/liveCourse`) indexes it by ticker,
shared cells (`components/CourseBadge`) and header text (`lib/courseColumns`) render it,
and it went out one commit per page (Pair Rank, Rank Matrix, Weekly Ranks, Heatmap,
Seasonal Rank). The precedent for a nightly per-symbol file is `server/rsNightly.ts`
(RS ratings for the Trend Template).

## 1. The signal: one verdict, defined once

A pure, point-in-time engine `lib/absDirection.ts`: `directionAt(bars, i)` → `{ score,
verdict, parts, since }`, using bars up to `i` only, so the same function serves today's
column and the backtest.

Five parts, each votes +1 / 0 / −1, all from the name's own daily and weekly chart:

| Part | +1 | −1 |
|---|---|---|
| Long trend | close above a rising 200-day MA | below a falling 200-day MA |
| Medium trend | 50-day MA slope state up (Schmitt, `lib/maSlope` defaults) | slope state down |
| Weekly trend | weekly close above a rising 30-week MA | below a falling one |
| Momentum | 12-month return excluding the last month > 0 | < 0 |
| Structure | last key-technical break in 20 bars was a breakout | was a breakdown |

**Score** −5..+5. **Verdict**: ≥ +3 Up · +1..+2 Lean up · 0 Flat · −1..−2 Lean down · ≤ −3
Down. The thresholds are fixed up front (not fitted), so the backtest is honest.
**Since** = how many days the verdict has held. The tooltip lists each part ("above a rising
200-day ✓ · 50-day slope down ✗ …").

These are standard, transparent trend and time-series-momentum rules rather than anything
tuned on this universe. The alternatives (decision 1) are to reuse the Trend Template's 8
criteria as the score, or to use the MA-slope state alone.

## 2. Does it work? Validate before the rollout (gate)

A walk-forward on every workbook name over 10 years of month-ends: the verdict at each
month-end, using data up to that date only, then the name's next 21- and 63-day **absolute**
return.

Reported per verdict:
- share that rose and mean return;
- the base rate for all names that month;
- the Up-minus-Down spread, with a Newey-West t;
- the same split by market month (VNQ up vs down).

**The honest caveat this will show:** absolute calls are mostly the market. In a falling
month most "Up" names fall too. The column will always show the base rate next to its
record ("Up names rose next month 58% of the time vs 53% for all names").

**Gate:** I bring you the numbers before rolling out.
- If Up vs Down separates (t ≥ 2 at 1 or 3 months), the column ships as a call.
- If it doesn't, my recommendation is to ship it labelled as a **trend state** (descriptive, with its record in the hint) rather than as a forecast. Or we hold (decision 5).

The record is recomputed weekly and cached with the nightly file.

## 3. Compute once on the server, nightly

`server/absDirectionNightly.ts`, after the close (22:30 UTC, after the 22:15 price
extension):
- **Coverage:** every workbook name in the active mode, plus Global Universe names from the Yahoo disk cache (the same source as RS ratings).
- **Output:** `<modeDataDir>/abs-direction.json` = `{ computedAt, asOf, record, rows: { SYM: { s, v, parts, since } } }`. That's about 2k names at about 40 bytes each.
- **API:**
  - `GET /api/abs-direction` returns the whole file.
  - `GET /api/abs-direction?symbols=` computes off-universe names on demand from Yahoo bars and caches them.

Client:
- `lib/absDirection` gets a `useAbsDirection()` hook: one react-query fetch, indexed by every symbol a row may carry, the same way as `lib/liveCourse`.
- **No page loads prices for this column**, so it costs nothing on pages that don't load prices today (Ranking, Heatmap, Weekly Ranks, Earnings Momentum).

**As-of views** (Pair Rank as-of, Weekly Ranks snapshots and history) show today's reading,
labelled "today", or blank. Course hit the same issue.

## 4. The column: shared pieces

- `components/DirectionBadge.tsx`:
  - markers: ▲▲ Up · ▲ Lean up · – Flat · ▼ Lean down · ▼▼ Down, plus "12d";
  - colours that pass the contrast check in both themes;
  - tooltip with the parts and the record.
- `lib/directionColumns.ts`:
  - header **"Chart says"** with its hint text;
  - sort value = score;
  - `FilterColumn` (category: Up / Lean up / Flat / Lean down / Down);
  - CSV field.
- Hint catalog entries per page; `test-hints` coverage.
- Pair rows (optional, P3c): two small badges, long leg and short leg.

## 5. Rollout: one commit per page, like Course

- **P3a, the main ranking pages:** Weekly Ranks (Rank view and Vs models), Rank Matrix › Stocks, Pair Rank › Ranking (+ Setups ranking), Ranking.
- **P3b, the per-model rank panels and the rest:** Trend Template, Technical Strength Rank, Level Proximity Rank, PCA residual rank, Live Signal Rank, Earnings Momentum Rank, Analogs rank, Seasonal Rank, Regimes › Rank for today, Heatmap.
- **P3c (optional):** pair tables (Rank Matrix › Pairs, Pair Book) with leg badges; Universal screener results, MA Slope scan, Sigma.

Each page gets the hook call, a row field, a header with its Hinted id, a sort case, a
filter column and a CSV field where the page exports. Then fit, contrast and test-hints
checks, and a prod check.

## 6. Extras that make it useful for a long/short book (P4)

- **Weekly Ranks — "against the chart":** flag names you rank in your top fifth (or hold long) whose chart says Down, and names in your bottom fifth (or short) whose chart says Up. A count goes in the toolbar, with a filter.
- **Rank Matrix:** the column isn't counted in Agreement (it's absolute, the models are relative). A filter shows "ranked high by the models, chart says Down" and the reverse.
- **Pair Rank:** for a pair (long A / short B), both legs' directions. "Both falling" can still be a good pair, but it's worth knowing.

## 7. Phases

| Phase | What | Output |
|---|---|---|
| P0 | `lib/absDirection.ts` engine + tests | pure, point-in-time |
| P1 | Validate (gate) | the record → your call on decision 5 |
| P2 | nightly file + API + hook + badge + header text | shared pieces |
| P3 | rollout a / b / (c) | one commit per page |
| P4 | extras (§6) | Weekly Ranks flag, Rank Matrix filter, pair legs |

## 8. Decisions (recommended defaults; flag any you want different)

1. **Signal:** the 5-part composite above (recommended). Alternatives: the Trend Template's 8 criteria, or the MA-slope state alone.
2. **Horizon** the record measures: 1 month primary, 3 months shown alongside.
3. **Levels:** five (Up / Lean up / Flat / Lean down / Down), or three.
4. **Coverage:** workbook + Global Universe names nightly; anything else on demand.
5. **If Validate shows no edge:** ship it labelled "trend state" with its record (recommended), or hold the rollout.
6. **Pair-row tables:** leg badges in P3c (recommended), or skip.
7. **Name:** "Chart says" (recommended), "Own trend", or "Direction".

## 9. As built (2026-12-02, all defaults)

The user said "go with defaults": the 5-part signal, 1-month record (3 months alongside), five
levels, workbook + Global nightly with on-demand for the rest, trend state if no edge, leg
badges on pair tables, the name "Chart says".

- **P0 engine** — `client/src/lib/absDirection.ts` (pure; the server imports it).
  `directionSeries(bars)` computes every part for every bar in one pass, causally. The
  weekly bar at day i is the current week as it stands at i; the 50-day slope is the
  lib/maSlope Schmitt state; structure = the trendline + MACD S/R break streams.
  `readingAt` / `directionNow` → `{ s, p, d, a }`; `monthEndObs` + `buildRecord` → the
  record. The record winsorizes returns at the pooled 1st/99th percentile, because one bad
  Yahoo print gave a 170,000% mean before. About 17 ms per name on 10+ years of bars.
  Tests: `scripts/test-abs-direction.ts`, 18 checks, including **no lookahead** (every part at
  bar i is the same with the future cut off).
- **P1 Validate** — `scripts/validate-abs-direction.ts <dataDir> [mode] --yahoo=all`.
  Month-ends from 2016-07, price returns:
  - **Workbook REITs (98):** Down names did slightly BETTER the next month (rose 54.4% vs
    50.7% for Up; Up − Down −0.9%/month, NW t −2.1; 3 months −1.2%, t −1.2). That is
    short-term mean reversion.
  - **Global (8,689):** Up − Down +0.4%/month (t 2.0), +1.7% over 3 months (t 3.4), mostly
    in falling months (+3.3% vs +1.1%). The share that rose barely moves (54.1% vs 53.0%).
  - → **Shipped as a trend state** (decision 5 default). The hover always shows the record
    of the name's own universe next to the base rate; the hint says "a description, not a
    forecast".
- **P2 nightly + API** — `server/absDirection/{index,worker}.ts` + `workerDev.mjs`; build
  entry `dist/absDirectionWorker.mjs`.
  - **Schedule:** 22:40 UTC on trading days (after the 22:15 price extension) and 09:30 UTC
    daily (after the 07:20 ADV refresh of the Yahoo cache that Global names read), plus a
    catch-up 3 min after boot / 20 s after a mode switch when the file is over 20 h old.
    Production gate, or `ABS_DIRECTION_NIGHTLY=1`.
  - **The worker reads disk directly:** workbook ticker files of the active mode, and the
    Yahoo cache for every Global Universe record, keyed like rs-ratings (row id, FactSet
    listing, display symbol, Yahoo symbol).
  - **Output:** `<modeDataDir>/abs-direction.json` =
    `{computedAt, mode, asOf, counts, record:{workbook, global}, rows:{KEY:[s, p, d, a, w]}}`.
    Locally: 17,270 keys, 675 KB, 98 + 8,632 names in about 165 s.
  - **Staleness:** judged per source; per key the later-dated reading wins. A workbook name
    whose price extension froze is read from its fresher Yahoo copy, and a Global row more
    than 10 days behind the newest Global date is dropped.
  - **Routes:** `GET /api/abs-direction` (the file), `GET /api/abs-direction/state`,
    `GET /api/abs-direction/symbols?s=A,B` (off-universe names from Yahoo bars, at most 40,
    cached 6 h), `POST /api/abs-direction/run`.
- **Shared client pieces:**
  - `lib/useAbsDirection.ts`: one react-query fetch per mode; `get(sym)`; on-demand for
    the table's missing symbols.
  - `components/DirectionBadge.tsx`: ▲▲ Up · ▲ Lean up · – Flat · ▼ Lean down · ▼▼ Down
    plus days held; light-mode-safe tones; hover = the five checks + the record.
  - `lib/directionColumns.ts`: header, hint, sort, a "cat" `FilterColumn`, CSV.
  - Glossary `G.chartSays` / `GH.chartSays`.
- **P3 rollout:**
  - **Rank Matrix › Stocks:** an "Own chart" section, sortable, CSV `chart_says`.
  - **Weekly Ranks:** the Rank view column with a filter + CSV, and the Vs models Today
    table (sortable, filterable).
  - **Pair Rank:**
    - Ranking: catalog key `chart` in lib/pairRankColumns, section "Own chart"; the MTF
      ladder rungs sit in the same table.
    - Setups › Ranking.
  - **Ranking:** catalog key `chartSays`, Columns menu toggle `rank-colvis-chart`.
  - **Heatmap:** "Own chart" section, CSV.
  - **Trend Template:** screen table plus the Technical Strength Rank panel.
  - **Per-model panels:** Level Proximity, PCA residual, Live Signal and Earnings
    Momentum. These have a fixed order, so they get the column + CSV only.
  - **Analogs › Rank the group.**
  - **Seasonal Rank:** the forecast and windows tables.
  - **Regimes › Rank for today.**
  - **Pair rows show both legs ("A ▲▲ / B ▼"):** Pair Book, Rank Matrix › Pairs (long =
    the consensus long leg), and the pairs modes of Analogs, Seasonal Rank and Regimes.
    They use the shared `DirectionPairBadge`, `directionPairSort` (long − short, halved to
    the single-name ±5 scale so mixed tables sort on one scale) and `directionPairHint`.
  - **Basket rows:** "—".
  - **Filter menu order:** Up → Down (FilterColumn `facetOrder`, new in lib/columnFilters).
  - **Old readings** (a name's prices stop more than 7 days before the newest) show "old",
    italic, with an "OLD READING" first line in the hover.
  - **Not done:** Pair Book's "Strongest calls" list (a list, not a table), and the
    optional P3c extras (Universal screener results, MA Slope scan, Sigma).
- **Verified locally** (5211 verify client → a 5310 server copy holding the nightly file):
  - Every surface checked in a headless browser: cells = the nightly file, sort both ways
    with no-reading rows last, filters, pair legs. Driver scripts are in the session
    scratchpad.
  - Rank Matrix "Against the chart" after a full run: 3 + 3 names = exactly the expected
    sets.
  - Weekly Ranks: flags = the expected names, the bar and the toggle work.
  - Checks: tsc clean; test-hints all pass; contrast shows no new failures; fit scan clean
    on all 12 routes × 3 viewports.
  - Gotcha: a fresh browser profile reloads once at boot (data-mode switch to FactSet), so
    drivers must load the page twice or wait.
- **Prod (1f796c58, 2026-12-02):**
  - First file built 18:45 UTC: 72 workbook + 8,652 global names, 624 s.
  - Record on prod's data (FactSet mode, 10y to 2026-12-02):

    | Universe | 1M Up − Down | 3M Up − Down |
    |---|---|---|
    | Workbook REITs | +0.09% (t 0.2), no difference | +0.47% (t 0.4) |
    | Global | +0.51% (t 2.3) | +1.95% (t 4.0) |

  - The local mean-reversion result (98 names, data to July) did not hold, so the glossary
    note now says "no meaningful difference" for workbook REITs.
- **P4 extras:**
  - **Weekly Ranks "against the chart":** names in your top fifth (or held Long in the
    Book) whose chart says Down, and names in your bottom fifth (or Short) whose chart says
    Up. They get a "vs chart" tag, an amber bar with the count and names, and a
    "Show only these" toggle, which is the column filter "Against the chart".
  - **Rank Matrix "Against the chart" select:** top fifth by Agreement whose chart says
    Down / bottom fifth whose chart says Up, with counts.
