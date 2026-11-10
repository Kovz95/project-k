# HARSI RSI weekly × daily decile study — plan

Status: P0 DONE (644a174 — Range optimizer weekly-timeframe features). P1 DONE (5a4c5bf —
HARSI Optimizer › MTF Deciles tab: engine lib/harsiDeciles + worker, both decile meanings side by
side, marginals, baseline, Today panel, cell drill-down; prod-verified 2026-11-10). Already in P1
beyond the plan's P1 scope: heatmap UI, Today panel, drill-down (from P2). P3 DONE (6e98ebd —
cluster-robust t over calendar blocks of 2 × horizon pooled across names, Student-t p with
blocks − 1 df, min 15 blocks; BH q per grid; empirical-Bayes shrinkage; all / train / test grids,
test from 60% of the span or a chosen date; Train → test panel with Spearman ρ. Random-walk
control: naive t flags 24–46 cells per grid, now 1 false discovery in 18 grids). P2 DONE
(d6a376e — scope App universe / Group (GroupScopeControl, workbook or Global) / Basket; settings in
lib/harsiDecilesCfg held by the page → persisted, in workspaces + presets; Grid CSV (4,356 rows,
long format) and Today CSV). P4 DONE (b8e0d55 — vs-peers "xs" deciles (rank among the run's
names per date, ≥10 names); live weekly (in-progress weekly HA bar, one Wilder step on the completed
state; equals completed on every week-end, 872 checked); fresh cell entries (different cell the bar
before + not in the cell for 21 bars; ~44% of days — daily RSI 7 is fast) with origin cells and
entryGrids; nightly alert kind "harsi-deciles"; Universal signal tech.harsi_mtf_cell (5 presets);
Charts registry indicator "harsimtf"). ALL PHASES SHIPPED 2026-11-10, prod-verified with the
write-blocking probe guard (workspaces unchanged).
First read (REITs, 72 names, 1M): no own-history cell passes q < 0.10; the weekly-bottom-decile
row held up out of sample (train-best cells +1.9…+2.3% test excess, ρ = 0.26), 3M does not
(ρ = −0.22). The default test window (from Feb 2020) includes the COVID crash/rebound. Owner decisions 2026-11-10: **both decile meanings side by side**
(own-history A and fixed RSI levels B), **completed weeks only**, **HARSI defaults**
(the app's / original HARSI defaults: RSI length 7, candle length 14, no candle smoothing), **start with P0** (Range optimizer weekly feature).
Universe / return basis not specified → the page's existing scope and return settings.

Owner request 2026-11-10: "when the weekly HARSI RSI is in one
decile group and the daily HARSI RSI is in another decile, how does that play into forward
performance — deciles for weekly and daily RSI at one point in time."

## 1. The question, precisely

For every name and every trading day *t*:

- **D(t)** = daily HARSI RSI on day *t* (daily Heikin-Ashi bars → RSI).
- **W(t)** = weekly HARSI RSI as known on day *t* (weekly HA bars → RSI; see §3 on which week).
- Bucket each into deciles → a cell **(wDecile, dDecile)** in a 10 × 10 grid.
- Measure what happened next from *t*: forward return at 1W / 2W / 1M / 2M / 3M / 6M
  (the app's `FORWARD_HORIZONS`), plus hit rate, median, peak / trough, and excess vs a benchmark.

Output: a 10 × 10 heatmap per horizon (rows = weekly decile, columns = daily decile), per name
and pooled across a universe / group, plus "where is each name **today**" on that map.

Example reads it should answer: *"weekly RSI in the top decile but daily RSI in the bottom
decile (a pullback inside a strong weekly trend) → +2.8% avg 1M, 64% hit, n = 410 over
38 names"*, or the reverse (weekly washed-out, daily ripping = bear-market rally?).

## 2. What already exists (reuse, don't rebuild)

| Need | Existing piece |
|---|---|
| HARSI RSI math | `lib/harsi.ts` `harsiCompute` (HA candles → optional EMA smoothing → RSI; RSI is mapped to ±stochFit — convert back to 0–100 with `rsi = fit·50/stochFit + 50`). Same engine as HARSI Optimizer and Charts. |
| Weekly bars + daily mapping | `lib/weeklyDownsample` (`weeklyDownsample`, `dailyIndexMap`, `weeklyDownsamplePrices`); MTF Setups' strict-`<` no-lookahead weekly→daily maps. |
| Forward returns / summaries | `lib/forwardReturns` `computeForwardProfile`, `summarizeSignals`, `FORWARD_HORIZONS`, benchmark-relative returns. |
| Decile buckets, 2-feature cells, pooling, walk-forward | Range optimizer (`lib/rangeSearch.ts`, `lib/rangeEngine.ts`): quantile bins incl. deciles, `comboSize` = 2 → every bucket × bucket cell, pool mode across names, train/test split. Already has a `harsi_rsi` feature kind. |
| Universe / group scope | Shared GroupScope control (any FactSet/BICS group, Global names price-only). |
| Heavy compute off-thread | Worker pattern (`createSweepPool`), per memory: all heavy client compute in Web Workers. |

## 3. Design decisions (defaults in **bold**; open questions in §8)

### 3.1 Which weekly value on day *t*
- **Completed weeks only (default):** W(t) = RSI of the last *fully closed* week strictly before
  the week containing *t* (Monday–Thursday of a week see last Friday's value). Zero lookahead.
- Option "live week": recompute the in-progress weekly HA bar from daily data through *t*
  (what a TradingView weekly chart shows mid-week). Honest but noisier; costs a per-day
  recompute of one bar (cheap incrementally). Offer as a toggle; label results clearly.

### 3.2 What "decile" means (affects interpretation a lot)
- **A. Own-history deciles, expanding window (default):** each name's RSI ranked against its
  own past values up to *t* (no future data in the edges; a burn-in of ~1 year before cells
  count). "High for *this* stock."
- **B. Fixed levels:** raw RSI 0–10, 10–20, …, 90–100. Comparable across names and to how
  traders read RSI; outer bins will be thin (weekly RSI rarely < 20).
- **C. Cross-sectional deciles on date *t*:** rank the RSI against the whole universe that day.
  "High relative to peers right now" — answers a different question (relative strength).
- Weekly and daily use the same definition. A and B in v1; C later (needs a pooled pass).

### 3.3 HARSI parameters
- **Same params both timeframes:** RSI length 7, candle length 14, candle smoothing 1 (none),
  smoothed RSI on — the HARSI defaults (`DEFAULT_HARSI_OPTS`). Separate weekly / daily params as an advanced option.

### 3.4 Returns
- Forward returns from adjusted close at *t* (entry at the close of the signal day, matching
  the rest of the app). Absolute and **relative** (vs group median or a benchmark, like the
  optimizers' Return Basis). Long-only framing for the map; the short read is the same map
  with the sign flipped (cells with negative forward returns).

## 4. Statistics — making the grid trustworthy

A 10 × 10 grid × 6 horizons = 600 numbers per run; most "great cells" will be noise unless handled.

1. **Overlap:** consecutive days share most of a 3M window, so naive n is inflated ~horizon-fold.
   Report raw n **and** effective n (≈ n × step / horizon); t-stats from a non-overlapping
   subsample or Newey-West-style adjustment.
2. **Cross-name correlation (pooled):** REITs move together; pool t-stats clustered by date.
3. **Thin cells:** minimum effective n (default 30) else the cell is greyed; show n in every cell.
4. **Multiple comparisons:** Benjamini-Hochberg FDR across the 100 cells per horizon, and/or
   shrink each cell mean toward its row / column mean (empirical Bayes) — show both raw and shrunk.
5. **Out of sample:** walk-forward split (default train ≤ 2019, test ≥ 2020, or rolling): decile
   edges and "best cells" chosen on train, scored on test. The map shows test results by default
   with a train/test toggle.
6. **Baseline:** every cell shown as excess over the unconditional forward return of the same
   names over the same period (so a bull market doesn't light up every cell).

## 5. UI

Home: **HARSI Optimizer › new "MTF Deciles" tab** (keeps HARSI work in one place); also linked
from the Research hub.

- **Controls:** scope (ticker / group / basket / universe via GroupScope), decile definition
  (A / B), weekly mode (completed / live), HARSI params, horizon, return basis, date range,
  walk-forward split, min-n.
- **Heatmap:** 10 × 10, color = excess return (diverging), cell text = avg % / hit % / n;
  hover = full stats incl. median, t (adjusted), FDR q, shrunk mean, test-vs-train.
  Toggles: metric (avg / median / hit / t), train / test / all.
- **Marginals:** row strip (weekly decile alone) and column strip (daily decile alone), so the
  interaction can be read against each timeframe on its own.
- **Today panel:** every name's current (wDecile, dDecile) plotted as dots on the map; table of
  names sitting in the top-k cells right now (with the cell's historical stats and a chart icon).
- **Cell drill-down:** click a cell → the list of past dates/names in it, their forward paths
  (fan chart), and per-name breakdown (is it one ticker carrying the cell?).
- Later: **transition view** — forward performance when a name *moves* from cell X to cell Y
  (e.g. daily decile jumps from 1 to 5 while weekly stays at 9).

## 6. Phases

- **P0 — quick win in the Range optimizer (½ day):** add a timeframe option to indicator features
  ("weekly, completed weeks") so `harsi_rsi @weekly` and `harsi_rsi @daily` can be a
  `comboSize = 2` decile search, pooled, walk-forward. Gives the ranked best/worst cells today
  as band lists (no heatmap). Validates the data path and lookahead handling.
- **P1 — engine (1 day):** `lib/harsiDeciles.ts` (pure, worker-safe): per name compute daily +
  weekly HARSI RSI, the no-lookahead weekly→daily map, expanding-window or fixed deciles,
  forward returns; accumulate a 10 × 10 × horizon grid (sum, sum², hits, n, per-date buckets for
  clustering). Pooled merge across names. Unit tests (§7).
- **P2 — UI (1–1.5 days):** MTF Deciles tab: controls, heatmap, marginals, today panel, cell
  drill-down, CSV export, presets/workspace state, hints catalog entries.
- **P3 — stats hardening (½–1 day):** effective-n / clustered t, FDR, shrinkage, train/test toggle.
- **P4 — extras (optional):** cross-sectional deciles (C), live-week mode, transition view,
  nightly alert "name entered a top cell", Universal Screener signal, Charts indicator showing
  the current cell.

## 7. Verification

- **Lookahead test:** perturb all data after day *t* → W(t), D(t), their deciles and the cell at
  *t* must not change (property test on synthetic + real series).
- **Weekly mapping:** a Wednesday maps to the prior Friday's weekly RSI (completed mode); the
  Friday close of week k first appears on Monday of week k+1.
- **Parity:** daily HARSI RSI equals HARSI Optimizer / Charts values for the same params
  (spot-check 3 names, 5 dates); weekly equals Charts' weekly HARSI.
- **Hand check:** recompute one cell's avg 1M return for one name in a scratch script.
- **Sanity:** grid row/column marginals equal the 1-D decile study; unconditional baseline equals
  the mean forward return over the same sample.
- Browser: local 5210 + prod after deploy, per the verify workflow.

## 8. Open questions for the owner

1. Decile meaning: own-history (A), fixed RSI levels (B), or both side by side?
2. Weekly value: completed weeks only, or also the live (in-progress) week?
3. HARSI params: defaults (14 / no smoothing), or the ones you trade with?
4. Universe: the REIT workbook, a group, or Global names too (price-only works fine here)?
5. Return basis default: absolute or relative to peers / benchmark?
6. Is P0 (Range optimizer weekly feature) worth doing first, or go straight to the heatmap?
