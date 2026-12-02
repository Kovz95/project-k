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
