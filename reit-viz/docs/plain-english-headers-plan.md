# Plain-English column headers: app-wide plan

Status: PLAN. Nothing is built yet (2026-11-16). This plan changes no source code.

- **Pilot:** Re-rate + Residence, planned in `docs/vrr-column-names-plan.md`. That page is excluded here.
- **Related:** `docs/control-hints-plan.md` (the `Hinted` / `HintExplainer` components and the `lib/hints/*` catalogs).

## 0. Summary

The audit covered all 68 files under `client/src/pages` (plus `eventlab/` and `yieldcorr/`) and every component that renders a table for them.

**Size of the problem**
- About **59 routed pages** render tables. Counted per table, that is **~97 table surfaces**, including tabs, modals and shared panels.
- Pages with **no** table headers: Dashboard, Baskets, UniverseHub, Research, the Setups / Event Lab / Sentiment / Valuation Screener shells, Earnings Calendar (a month grid), Walls, WallOverview, WallPage, Scatter, Macro, RatesForward and SensitivityHub.
- The per-page tables below list **~970 rename rows**. Several rows bundle a header family (e.g. `1W…12M`, `Jan…Dec`, a column repeated ×4 for regimes, `β1…βk`), so the number of cryptic header *instances* on screen is higher.

**Persistence is safe for renames**
- Sort, column filters, presets, workspaces, alert configs and snapshots are keyed by **column key**, never by header label.
- `useTableSort` saves `tblsort:<persistKey>` → `{key, dir}`. `useColumnFilters` saves `colfilt:<persistKey>` keyed by `FilterColumn.key`.
- 11 caveats are listed in §4. The two that need care are Heatmap's saved user columns and two probes that match on header text.

**Biggest offenders.** The weight multiplies the cryptic count by how central the page is.

| # | Page (route) | Cryptic rows | Why it hurts |
|---|---|---|---|
| 1 | Performance (`#/performance`: Periods/Quarterly/Monthly/Events, Upcoming, Seasonal Patterns, Seasonal Rank, Regimes, Group calls) | ~90 | Headers never name the statistic in the toggle; Avg/Med/Win%/N/t/Course/Rest are repeated in 4 tables; duplicate "t" headers |
| 2 | Pair Rank (`#/pair-rank`: Rank, Validate, Pair Book, Ratios) | ~64 | W/L/N/Δ/Pct, "Hit" vs "IC>0" vs "hit" (3 meanings), two "Excess" columns, truncated judge headers |
| 3 | Valuation Screener (Attribution, P/D, Bull/Bear) | ~51 | Mult/Est/M share; "Skew" means up÷down; "Agree" reads backwards; Median/Hit reused for own vs all |
| 4 | Correlation (drivers, dislocations, TF divergence, HRP, Reversion rank) | ~43 | ρ, ρ̄, μ±σ, MR·HL, Leg z A·B, and 4 different "z"s on one tab |
| 5 | Ranking (`#/ranking`: Table, Cohort backtest, Validate) | ~35 | Labels copied 4–5× and already drifted; "Trend" used twice; IC/t/Q1−Q{B}/w/sign |
| 6 | Valuation Workbench (Attribution, Compare, P/D lens, Bull/Bear lens) | ~31 | Simple-% vs log-% shown side by side unlabelled; z‑prem/dist; ↓/↑ |
| 7 | Earnings (Playbook, Screen, Momentum, Relative earnings) | ~30 | P(up) vs Hit vs hit for one concept; Edge; react/surp |
| 8 | Rank Matrix (Stocks, Pairs, Validate) | ~29 | Δ Agr, Resid s, Level*, "Split" with 2 meanings, the "Mean" column mixes IC and % |
| 9 | Optimizer family (12 pages + Evaluator + Universe ranking) | ~97 (36 shared) | N/Sigs/# Sig, Hit/Band, PF, Score on different scales; "Max DD" mislabelled |
| 10 | Universal Screener (results + Live Signal Rank) | ~21 | Dir/Hit%/Win%/Occ/Freq/yr/Firing; Train n / WF mean / WF exp. |
| 11 | Heatmap | ~21 | Conv, SIΔRpt, FFO Y L, "P/FFO" with no period; headers ignore the z/%ile display mode |
| 12 | Event Study and Sigma | ~22 + ~21 | P(up), Win/Loss, Edge vs. base, σ Move, \|σ\|, HV, "{W}d ago" when W counts bars |

**Highest-leverage shared fixes.** Each one fixes many tables at once.

| Shared piece | Surfaces fixed |
|---|---|
| A `hint` prop on `SortHeader` (`lib/useTableSort.tsx:131`) that renders through `Hinted` with `data-hint` | ~35 tables already on SortHeader |
| A shared `ValidateTable` (Rank corr / t / % periods > 0 / Top − bottom), with a unit per row | ~13: RankingValidate, RankMatrix, PairMatrix, SignalRank, StrengthRank, LevelRank, PcaResidRank, DislocRank, AnalogRank, Seasonal Rank, Regimes, EarningsMomentum, PairEarnings |
| `lib/optimizerColumns.ts` + `EvaluatorPanel` + `MaPairRankingPanel` | 12 optimizer pages |
| Seasonal-window column catalog in `lib/seasonalWindows.ts` | 4 tables, 4 filter sets, 3 CSVs |
| One catalog for both `PerfGroupCalls` and `SeasonalGroupCalls` | 6 mounts |
| `lib/sigmaColumns.ts` | 3 Sigma tables + the analog panel |
| Forward-stats table catalog | Event Study, Earnings Playbook, Sigma analog panel, 2 backtest modals |
| "Pair stats" glossary (ratio, z variants, half-life, ADF, coint p, hedge, corr) | Pairs chips, Screener pairs, Cointegration, Pair Book, Pair Ratios, Liquidity pairs, Correlation |

## 1. Approach (same as the pilot)

1. **Header text.** Short plain-English headers that may wrap to 2 lines. Each says its **unit** (%, pp, x, σ, 0–100, $M, days/bars) and, where needed, its **direction** (vs what, signed or absolute) and **horizon** ("Fwd 3M", "Corr 63d").
   - Keep the terms a PM reads fluently: P/FFO, P/AFFO, P/E, EV/EBITDA, FFO, AFFO, EPS, FY1/FY2/LTM, z, RSI, MACD, Beta, R², Corr, ADV, Mkt Cap, YTD, 1M/3M/6M/12M, Sharpe, Max DD, t-stat, ATR, Ticker.
   - Replace symbols (≥ ↑ ↓ → ↔ @ σ Δ μ ρ ρ̄ ± ⅓ ×) and shorthand (N, n, Hit, Edge, IC, PF, Occ, Ep, Mv, HL, MR, OOS, WF, Agr, Pct, Rk).
2. **One column catalog per surface:** `lib/<page>Columns.ts`, or an extension of an existing lib definition such as `ATTR_FIELDS`, `PD_COLUMNS`, `lib/heatmapEngine.ts` columns, `atlColumns`, `allSetupsColumns`, `PAIR_SCREENER_COLUMNS`, `RM_COLUMNS` or `PM_COLUMNS`. Each entry holds:
   ```ts
   interface ColumnDef<Ctx = {}> {
     key: string;                    // unchanged persisted key — NEVER derived from header text
     header: string | ((ctx: Ctx) => string);   // live horizon/window/period/mode filled in
     filterLabel?: string | ((ctx: Ctx) => string); // defaults to header + unit
     csv?: string;                   // see CSV policy (§1.5)
     unit?: "%" | "pp" | "x" | "σ" | "0–100" | "$M" | "days" | "bars" | "log %";
     section?: string;               // for optional section header rows
     help: (ctx: Ctx) => { does: string; read?: string; note?: string }; // feeds Hinted
   }
   ```
   The catalog feeds the `<th>`, the `FilterColumn.label` (filter popovers and chips), the CSV header, explainer text and the `HintExplainer` glossary. GapViews already does this for its Log and Names tables; copy that pattern.
3. **Hover definitions.** Show each catalog entry's `help(ctx)` through the shared `Hinted` component (`components/Hinted.tsx`, `lib/hints/types.ts`). It opens instantly, holds formatted text (does / read / note) and exposes `data-hint` to probes. Native `title=` and "Sort by …" strings are retired.
   - Hints that today say "Sort by …" must be rewritten as definitions: `lib/hints/levelsTrendlines.ts` (`sr-sort-*`, `tl-sort-*`, `cs-col-*`, `lt-outer-sort-*`) and `lib/hints/mtfSetups.ts` (`mtf-col-*`).
   - Good existing models: `uhs-col-*`, `mh-col-*`, `pairopt-col-*`, `osc-col-*`.
4. **Section header rows** are optional, for wide tables. Use them on Ranking (Metric / Est. revisions / Return split), Attribution Screener (Decomposition / vs peers / This name / All names), Pair Rank (Tournament / Group / Ladder rungs / Judges), Sigma Live (Move / Past similar moves), Regimes (per state) and the Heatmap metric families. Once a section row names the context ("Past similar moves", "This name in this state: next 3M"), the leaf headers can be shorter.
5. **CSV policy (decide in P0).** Today most CSVs use snake_case or raw-key headers (`hitRate_1M`); a few use display labels (Heatmap, GapViews, FundamentalsTable, DataTable).
   - **Recommendation:** keep machine headers stable through a `csv` field, so users' spreadsheets don't break, and add an optional "Readable headers" toggle.
   - The pilot wants CSV = visible headers. Pick one policy app-wide; don't decide page by page.
6. **Remove `whitespace-nowrap`** on header cells being renamed so they can wrap to 2 lines (e.g. GapViews :352/:436, TrendTemplate :212). Re-run `verify-fit.mjs` afterwards.

### 1.1 Shared glossary: one word, one meaning

The audit found the same short word used for different things, often on the same page. Standardise on these terms and put them in `lib/columns/glossary.ts`, which every catalog's `help()` can reuse.

| Concept | Today's variants | Use |
|---|---|---|
| Path reached a target within the horizon | Hit, Hit%, Hit 1M, Band, "1M hit" | **Hit target {H} %** (band mode: **In band {H} %**) |
| End-of-horizon return had the right sign | Win, Win%, Hit (AutoTrendline, Signal Engine), Worked, Won | **Right sign {H}** / **Ended up %** |
| Share of events with a positive return | P(up), pUp, Hit (MaSlope, Earnings, Similar, HARSI), Up % | **% up {H}** |
| Share of years the window went the pattern's way | Win%, Win | **% yrs right way** |
| Trade win rate | Hit% (DualMA), Win Rate | **Win rate** |
| Share of periods with IC > 0 | Hit (Pair Rank), IC > 0, IC>0, Months + | **% periods IC > 0** |
| Rank IC | IC, mean IC, Record IC | **Rank corr. {H}** |
| t-stat | t, t-stat, t (clustered), t<sub>NW</sub>, IC t | **t-stat**, qualified when it matters: **(by month)**, **(autocorr-adj.)**, **Rank corr. t** |
| Event result minus baseline | Edge, Lift, vs baseline, vs normal, vs ordinary, Mean Edge | **vs normal {H}** / **vs any day** / **vs all prints**, naming the baseline |
| Sample size | N, n, Occ, Ep, Obs, Sigs, # Sig, Matches, Events, Prints, Years | Name the thing counted: **Signals (n)**, **Events**, **Prints**, **Years tested**, **Spells**, **Matches** |
| Top-minus-bottom spread | Q1−Q5, Q1−Q{B}, Top − bottom ⅓ | **Top − bottom fifth {H}** (per period / ann.) |
| Percentile of today's multiple in its own history | Pctile, %ile, Rich%, Mult lvl %ile, vs 5Y | **Richness** (0–100) |
| Valuation change / estimate change | Mult, Multiple %, From multiple / Est, Estimate(s) %, From estimate | **Re-rating** / **Revisions** (say "log %" when it is a log change) |
| Live seasonal check | Course, Course +{H} | **Seasonal: on track?** / **Regime: on track?** |
| Rest of a seasonal window | Rest | **Rest of window** (avg %) |
| Signal live now | Firing, Now, Current Signal, Live Signal | **Live now** / **Signal now** |
| Change since a snapshot | Δ, LW, Δ Agr | **Rank chg vs snapshot**, **Places moved**, **Prior rank** |
| Half-life | HL, Half-Life, Half-life (d), MR · HL | **Half-life (days)**, or **(bars)** where it counts bars |
| Upside ÷ downside | Skew (Bull/Bear), R:R, S↔R | **Up ÷ down** (keep "Skew" for statistical skewness only) |
| Luck test | Random did this well, Shifted did this well, Luck, Placebo | **Luck odds** / **Chance \|t\|** |

## 2. Phases

### P0: Infrastructure and guard rails (do first; no visible renames yet)

1. Add `hint?: Hint | string` and `hintId?: string` to `SortHeader` (`lib/useTableSort.tsx:131`). Render through `Hinted` (`span` mode so the sort button keeps working) and set `data-hint` / `data-hint-id`. Keep `title` as a fallback during migration.
2. Add `lib/columns/types.ts` (`ColumnDef`, `toFilterColumns(defs, ctx)`, `toCsvHeader(defs)`, `headerOf(def, ctx)`) and `lib/columns/glossary.ts` (§1.1).
3. Add a small `<ColHead def ctx sort? filter?>` component that renders a catalog entry: wrapping label, unit suffix, `Hinted`, optional sort and filter button. The hand-rolled header helpers then migrate to it, or to `SortHeader`. The audit found these:
   - `RankMatrix.tsx:199`, `PairMatrixTab.tsx:82`, `MaPairRankingPanel.tsx:54`, `PairBookPanel.tsx:126`
   - `Screener.tsx:1472`, `Scanner.tsx:310`, `Universe.tsx:331`, `GlobalUniverseExplorer.tsx:387`
   - `MacroRegime.tsx:966`, PCA inline (549–573), YC ranking inline (`yieldcorr/views.tsx:339`)
   - `AttributionLens.tsx:1408 / 1275`, `BullBearScreenerTab.tsx:314`, the P/D screener `SortTh`, `AttributionCompare th()`
   - `SetupsScreener.tsx:435`, `SimilarSetups.tsx:970` (which shadows the `SortHeader` name)
   - `SigmaFamily.tsx:591/619` (byte-identical twins)
   - `PerfFamily colHeader` / `sortableTh`, `SeasonalRankSection wth/th`, `RegimesSection th`
   - the inline headers on AutoTrendline, PatternScreener, Levels (S/R, TL, Detector `<div>` grid) and MaSlope
4. Decide the CSV policy (§1.5).
5. Land the checks from §5: the static `scripts/test-columns.ts` and the `verify-headers.mjs` probe, in report-only mode. Baseline the current offender list.

### P1: Shared components (each fixes many pages)

1. **`ValidateTable`.** One component with rows of `{test, unit, mean, t, pctPos, n, what}`. It removes the "Mean column holds IC on some rows and % on others" bug and the duplicate "t" headers. Mounts: RankingValidate, RankMatrix Validate, PairMatrix Validate, SignalRankPanel, StrengthRankPanel, LevelRankPanel, PcaResidRankPanel, DislocRankPanel, AnalogRank, Seasonal Rank Validate, Regimes Validate, EarningsMomentumPanel, PairEarningsPanel.
2. **Optimizer family.**
   - Build `lib/optimizerColumns.ts` (§F0 table): it removes the Hit/Band ternary copied into 6 pages and the label retyped between `th` and FilterColumn on every page.
   - Apply it to `EvaluatorPanel` (12 pages) and `MaPairRankingPanel` (8 pages).
   - Fix the mislabelled Evaluator "Max DD" (it is the average worst dip).
   - Settle the "Score" scale per page before writing its hover text.
3. **Seasonal-window catalog** in `lib/seasonalWindows.ts`: Upcoming Windows, Top Bullish/Bearish, Seasonal Rank Windows and Forecast.
4. **Group-calls catalog** shared by `PerfGroupCalls` (5 mounts) and `SeasonalGroupCalls`.
5. **`lib/sigmaColumns.ts`**: Sigma Live, Period, Earnings and SigmaAnalogPanel. Also merge `SortableHeaderLive` and `SortableHeaderEarnings`.
6. **Forward-stats catalog**: StudyFamily stats, EarningsFamily Playbook, SigmaAnalogPanel, RatingsBacktestModal and SIBacktestModal. Fix the "d" vs "mo" header bug in the modals once.
7. **Pair-stats glossary entries**: z (ratio / log-ratio / β-spread / OLS residual), half-life, ADF, coint p, hedge ratio, corr, R². Apply them to the Pairs StatChips (add the missing `title`/hint), Screener pairs, Cointegration, Pair Book, Pair Ratios and Liquidity pairs.
8. **Course / Rest seasonal pair**: move the label and hint into the `CourseBadge` module or a shared hint. Today they are duplicated verbatim in RankMatrix, WeeklyRanks, PairRank, Heatmap, PerfFamily, SeasonalSections, SeasonalRank and Regimes.

### P2: Top pages (in this order)

1. Performance (§D1–D7)
2. Pair Rank, including Validate, Pair Book and Pair Ratios (§B1–B4)
3. Valuation Screener (§C3, C4, C7, C11)
4. Correlation (§G1–G5, A10)
5. Ranking (§A1–A2)
6. Valuation Workbench (§C1, C2, C5, C6, C8–C10)
7. Earnings (§D10, B11)
8. Rank Matrix (§A3–A4)
9. Universal Screener (§E1, A6)
10. Heatmap (§C13)

Each page gets its catalog, its renames, optional section rows and its hint text updated. The probe runs against each page before moving to the next.

### P3: Next tier

- Event Study (§D8) and the rest of Sigma (§D9)
- Weekly Ranks (§A5)
- Pairs (§B5), Screener single / pairs / coint (§B6–B8), Pair Optimizer (§B9)
- Levels & Trendlines (§E7, A8), MA Slope (§E2), Gap Analysis / Gap Fill (§E3–E4)
- Liquidity Capacity (§C14), Universe / Global (§C15–C16)
- Macro Sensitivity (§G6), Trend Template (§E6, A7), Setups Screener (§E9), Similar Setups (§E13), Scanner (§E11), MTF Setups (§E12)

### P4: Long tail

- Page-specific optimizer extras (§F1–F12), Signal Engine / Quick Analyze / Find Best MA (§F14–F15)
- Drivers (§D11), Ratings / Short Interest (§D12), modals and Response Legs (§D13)
- Fib (§E5), Pattern (§E10), Auto Trendline (§E8), Analogs + Peers + Regime (§E14, A12), HARSI deciles (§E15)
- PCA (§G8, A9), Yield Corr (§G9), Macro Regime (§G7)
- Fundamentals panels (§G10–G12), basket and data panels (§C17), DistributionViews (§C12, reusing the pilot's wording)
- Sentiment Pairs (§B12), Alerts / Market Hours (§E16)

## 3. Label duplication: why a catalog is needed

Nearly every surface writes each label in 2–5 places. On most surfaces the copies already disagree.

| Surface | Copies today | Example of drift |
|---|---|---|
| Ranking | `<th>`, FilterColumn, CSV, Columns menu, hint text | "Z vs all names" / `Z(${m})` / "Cross-Sectional Z-Score" |
| Pair Rank | `RANK_COLUMNS`, SortHeader, CSV, hint prose | Course/Rest filter labels are sentences; "Group #" header vs "In group" filter |
| Pair Ratios | header, `RATIO_FILTER_COLUMNS`, legacy `valueFilterDefs`, CSV | "Z (log)" / "Z-Score" / "Z-Score (log ratio)" |
| Screener pairs | `pairsFilterColumns`, inline array, CSV | "OLS Z" / "OLS Resid Z"; "Pts" / "Data Points" |
| Cointegration | header, `PAIR_SCREENER_COLUMNS` (separate lib), CSV | "Current OLS Z" / "Current Z (signed)" |
| Attribution Screener | header, `SCREEN_COLUMNS`, `ATTR_FIELDS.label`, CSV | "M share" / "Mult share %"; "Median" / "Own fwd median %" |
| Attribution Runs | header, `RUN_TABLE_COLUMNS` | "Mult. share" / "Mult. share (0–1)" (and the filter is really 0–100) |
| Bull/Bear Screener | `Th`, `BBS_COLUMNS`, CSV | "Agree" / "Spread %"; "Yours" / "Your P/FFO" |
| Macro Sensitivity | tuple headers, filter list, CSV | "t" / "t raw"; "Roll β now" / "Rolling β now" |
| Correlation drivers / disloc | SortHeader, filter cols, hints, CSV | "Window" / "Window (d)"; "Rel ret" / "Rel ret %" |
| PerfFamily | header, filter labels, CSV, two quarter-stat maps | headers omit the stat; filters say "1M Max %" |
| Seasonal windows | 4 filter sets + 3 CSVs + rank-by labels | "Win%" / "Win %" / "Win Rate %" |
| Sigma | header, `sigmaLiveFilterColumns`, earnings filters, hints, CSV | "Δ %" / "% Change %"; "{W}d ago" / "Window-start close" |
| Trend Template | `<th>`, `COLUMNS`, CSV, `SHORT`, `CRITERIA_LABELS` | "▲ low" / "% above 52w low" |
| Levels | `<th>`, filters, CSV, hints | "B?" / "Broken"; "Level" / "Level @ cross" |
| MA Slope | headers, two filter sets | "Edge" / "Edge (pp)"; "OOS" / "OOS edge (pp)" |
| Setups / Similar Setups | `sortHeader`, engine cols, top lists, filters | "L hit" / "Hit L 3M %" / "L hit %" / "L hit% (Δ)" |
| Optimizers (×12) | `th`, FilterColumn, CSV raw keys, hints | Hit/Band ternary copied 6×; TVA "Sig" / "Signal" |
| Global Universe | `LABELS` (filters) vs retyped headers, raw-key CSV | Workbook "Subindustry" vs Global "Sub-Industry" |
| Heatmap | `short` (header + filter), `label` (title + CSV) | "Conv" / "Conviction" |

Hint prose that quotes header names also needs updating in the same change, because `test-hints.ts` won't catch stale text. Examples: `rank-sort-z`, `rank-sort-hp`, `wr-col-lw`, `prk-tab-rank` ("W/L/N"), `prk-rankcols`, `prk-mode-ladder` ("Aligned column"), `prk-compare-snap` / `prk-book-vs` ("Δ column"), and the `pairopt-score` explainer rows.

## 4. Safety: persistence and probes

**Verdict: no page keys persisted sort, filters, presets, workspaces, alerts or snapshots by header label.** It is safe to rename headers everywhere. Caveats:

1. **Heatmap user-added columns** are saved as whole objects, including `label` / `short`. They live in localStorage `reit-viz:heatmap:extra-cols-v1` (`Heatmap.tsx:108`), in workspaces and presets, and in the Reported KPIs template (`:81–88`). Built-in renames are safe, but any new `header` / `help` field must fall back to `short` / `label` for saved user columns.
2. **PerfFamily key = label string** (`"1W"`, `"Jan"`, `"Q1"`). Change only the label argument of `colHeader(col, label)`, never `col`. The events-view CSV uses label strings as keys (`PerfFamily.tsx:1658`).
3. **AutoTrendline** uses the sort and filter key `"horizon_"+h.label` (`lib/autoTrendlineEngine.ts:82`) and persists `primaryHorizon` as the string `"1M"`. Header renames are fine, but **do not rename the horizon labels** themselves.
4. **RankMatrix CSV** writes `RM_COLUMNS.short` as *cell values* in `split_best` / `split_worst` (`RankMatrix.tsx:205–207`). Renaming `short` changes CSV data.
5. **SentimentPairs** builds a `data-testid` from the title text (`SentimentPairs.tsx:158`). Pass an explicit id before renaming "SI gap".
6. **Keys to keep exactly as they are:**
   - WeeklyRanks filter key `"sector"`, which displays subindustry (`WeeklyRanks.tsx:360, 869`).
   - Drivers sorts on `abst` but filters on `t` (`DriversFamily.tsx:136–152, 245`).
   - Pair Rank positional `rung${k}` / `j${k}` keys. They are not label-based, but a saved sort follows the slot.
7. **Attribution Screener preset default names** may contain old label text. That is cosmetic only; conditions are stored as `{field: key}`.
8. **Probes that match on header text** must change in the same commit:
   - `verify-pairs-pages.mjs:227` matches `/^z \(log\)$|^z-score$/i` on the Pair Ratios header.
   - `verify-detect-pages.mjs:469–470` matches the AutoTrendline header `'n'`.
   - Better: give every `<th>` a `data-col="<key>"` attribute and have probes select on that.
   - `verify-fundamentals-ui.mjs:550` matches a fundamentals series header (not a rename target).
   - `verify-tables.mjs` uses header text only for logging.
   - `verify-screeners-pages.mjs:348` matches the Universal control label "Freq/yr" (a control, not a header).
9. **`verify-full-crawl.mjs:90` flags duplicate header text** inside one table. Renames should *fix* the current duplicates and must not add new ones. Current duplicates:
   - LevelRankPanel `%` / `ATR` / `Kinds`
   - CourseStudyPanel N / Finished / Placebo
   - Seasonal Rank Validate "t"
   - Regimes Validate "t"
   - StrengthRank Validate "t"
   - Pair Book "Excess" in Excess mode
10. **CSV headers** that change break users' spreadsheets. See the CSV policy (§1.5).
11. **Old inbox hits** keep frozen `label` / `detail` text (`shared/alerts.ts:7–19`). Nothing breaks; old hits just keep the old wording.

## 4a. Bugs and wrong labels found during the audit (fix alongside the renames)

| Where | Problem |
|---|---|
| `lib/pairSignalAnalyzer.ts:302` (Pairs › Predictive Signals) | `isLong = midVal > 0` contradicts its own comment. Confirm the hit direction before writing hover text. Possible logic bug. |
| `MaSlope.tsx:527, 1318` | "Hit%" is `pUp` even on SHORT↓ rows, so a high value is bad there |
| `EvaluatorPanel.tsx:1562` | "Max DD" is the *average worst adverse excursion*, not an equity drawdown |
| `AttributionLens.tsx` / `lib/attribution.ts:665–673` | "Total %" is a simple % change while Multiple/Estimate are log %, so the columns don't add up |
| `AttributionLens.tsx:1116` | Filter label "Mult. share (0–1)" filters on 0–100 |
| `PairOptimizer.tsx` filters | "Half-Life (d)" / "Window (d)" count bars at the run frequency |
| `RegimesSection.tsx:95` | After-mode Win % reuses the "21-day blocks" title; the field is the share of *starts* |
| `SigmaFamily.tsx:3544, 3280` | "{W}d ago" and "{L}d HV" say days, but W/L count bars, which is wrong under W/M frequency |
| `ResponseLegsPanel.tsx:295–297` | Fwd 1M/3M/6M are 21/63/126 *resampled* bars, so they are not 1M/3M/6M on W/M |
| `RatingsBacktestModal.tsx:211`, `SIBacktestModal.tsx:182` | Header "fwd {h}d" in monthly mode (the CSV says "mo") |
| `ZScoreOptimizer.tsx:1733` | PF column silently switches from the buy side to the sell side |
| `ComboOptimizer.tsx:169` | "Lift %" is in pp |
| `Ranking.tsx:1999` | Revisions "Trend" shows the metric hint `rank-col-trail` |
| `PairBookPanel.tsx:201/205` | Two columns headed "Excess" in Excess mode |
| `SeasonalRankSection.tsx:668` | "Next ≤14d" is hard-coded while the Windows tab has a soon-days setting |
| Optimizers `COL_SCORE` | Same hover text, but Score is on different scales (composite vs ½ composite + 0.4 hit) |
| `TVAOptimizer.tsx:1313` | Config-table Score (`composite.score`) vs strip Score (`bestScore`): same scale? |
| CSV gaps | RSI/Momentum CSVs drop PF; GapFill CSV leaves out the odds column; Ranking CSV leaves out the revision columns; Screener single CSV writes indicator columns under `leftMetric` |
| `LiquidityCapacity.tsx:1027–1029` | P25 ADV has a filter definition but no button; Max pos $ can't be sorted |
| `AttributionCompare.tsx:785` | "5Y avg" is hard-coded, but the data can be "since YYYY" (`lookbackLabel`) |
| Heatmap | Metric headers ignore the z/%ile display mode (only the CSV adds it) |
| `GlobalUniverseExplorer.tsx` | Needs a data check before adding units: the Sales period, the ADV/$ ADV window, and the price currency |

---

## 4b. Status (2026-11-16): ALL PHASES SHIPPED, plus the calculation issues found along the way

Commits: pilot 32985f4 · P0 24fa7a7 · P1 bef99fa · P2 825c9c8 · P3 f23ac70 · P4 faa4799. Each was prod-verified with a header crawl (no crashes, no symbol-only headers, every header hinted). CSV headers and persisted keys are unchanged throughout. Labels that misdescribed their numbers were corrected; the CALCULATIONS below were deliberately left alone and need a decision.

**Direction or sign wrong (highest impact)**
1. **FIXED 33eeb5d.** P/D score and verdict are inverted on YIELD metrics (Dividend Yield, FFO/AFFO Yield, Implied Cap Rate): `lib/rvVerdict.ts` `computePairDelta` scores a low premium as cheap.
2. **FIXED 33eeb5d.** Setups Screener composite score: a bearish setup (negative median × below-normal % up) scores positive and lands in "Top long setups".
3. **FIXED 33eeb5d** (pairs only; Scanner single is still open). Pairs › Predictive Signals (`lib/pairSignalAnalyzer.ts:302`) counts continuation as a hit, while the code comment says mean reversion. It is labelled "% kept going" for now. Scanner bucket "% reverted" uses the same misnamed `isLong` pattern (`scannerSingle.ts:135`).
4. **FIXED 1b12b01.** MA Slope "t" is the t of the raw mean return, not of the edge, and is not signed to the trade side.
5. **FIXED 1b12b01.** Auto Trendline "Avg return" is not signed to the trade, so negative is good on S rows. Its horizons are always daily even in weekly or monthly mode.
6. **FIXED 1b12b01.** DistributionViews z colours (green below −1) ignore direction, so they read backwards on yields.
7. **FIXED 1b12b01.** Pair Optimizer detail table colours the sell side backwards. Its half-life colour thresholds are day-based but are applied to weekly and monthly bars.

**Wrong units or windows**
8. **FIXED 07ec643.** Ranking revisions "30d/60d/90d" count data points, not days, and ignore the Ranking Date setting.
9. **FIXED 07ec643.** PCA residual z and half-life are computed on daily residual RETURNS, not on the cumulative residual (half-life is usually ∞ or under a day). A real reversion half-life would fit on `residualCum`.
10. **FIXED 1b12b01.** Pair Optimizer on the `weekly_on_daily` / `monthly_on_daily` modes: half-life and the other stats are computed on a forward-filled daily series, so they are biased long.
11. **FIXED 1b12b01.** Signal Engine 20d stats count bars, not days. Cohort "3M" is 60 trading days while 6M and 12M are 126 and 252.
12. **FIXED 1b12b01.** Seasonal Rank Forecast "Starting ≤14d" is hard-coded to 14 and ignores the Windows tab's "within N days" setting.
13. **FIXED 1b12b01.** Pair Ratios 90d change shows 0 instead of blank when the lookback is 60d.

**Mixed samples or baselines**
14. **FIXED 1b12b01.** Earnings Screen "vs all prints": a pooled matched median is compared with the name's own baseline.
15. **FIXED 1b12b01.** MA Slope with holdout on: % up and Avg return use the full history, while Edge, t and Score use the train window only.
16. **FIXED 1b12b01.** Weekly Ranks "Places moved" means one thing in the main table (raw ranks) and another in the movers table (re-ranked overlap).
17. **FIXED 1b12b01.** Drivers pooled view overwrites the raw reading with a within-name z, so the "Latest" and "Latest z" columns are identical.
18. **FIXED 1b12b01.** HARSI Today table always uses the "all" split and ignores the All/Train/Test switch.

**Scale or statistics**
19. **FIXED (2026-11-18).** Optimizer blended Score is about ½ × composite, so the 0.4 × hit-rate term adds at most 0.4 points. HARSI, SlowStoch and TVA show two score scales on one page.
    > Now `pickBestByRankMode` = 0.6 × composite + 0.4 × 100 × mean hit rate (lib/forwardReturns, `meanHitRate`), on the composite's 0–100 scale (70 composite + 60% hit = 66), so the hit rate moves rankings and the Score sits beside the composite. forwardReturns `scoreBackgroundColor` read a 0–1 scale (everything green); now 70 / 50 on 0–100. Combo's `bestHitRate` is the real mean hit rate (it was 0.4 × it); Combo ranking order unchanged. Hints + optimizerColumns wording updated. Test: scripts/test-score-scale.ts. Prod probe Slow Stoch: 36.7 green → 67.7 yellow. Rank-by still maps every option to the same weights (unchanged, stated in the hints).
20. **FIXED.** Attribution part 1b12b01 (month-clustered t). Ratings/SI verdict modals: t is now Newey–West (lib/attributionBacktest `nwOverlapT` via `summarizeForwardStats(…, nwLag)`; lag = `overlapLag(h, step)` = ceil(h/step)−1 samples, i.e. the h−1-bar overlap), state rows and baseline, null below 5 non-overlapping windows; header "t‑stat {h} (adj. for overlap)". Verdicts unaffected (they use median + % up, not t). Test: scripts/test-backtest-nw-t.ts.
21. **FIXED 1b12b01.** Fib: every consecutive bar near a level counts as a separate touch. Avg bounce leaves out negative moves. Recency is measured from today even when As of is set.
22. **FIXED 1b12b01.** Pattern Screener: the "R²" on pattern rows is just the confidence again. Channel touches are hard-coded to 0.
23. **FIXED 1b12b01.** Z-Score PF column shows the buy side if there are buys, otherwise the sell side.

**Smaller**
24. **FIXED (2026-11-18).** Momentum results table has no Signals (n) column. Liquidity "Mean $ ADV" in Global mode falls back to the FactSet snapshot.
    > Momentum: "Signals (n)" after Best signal type (best config's best class `summary.count`; sorts, filters, CSV `signals`; under 10 dimmed). Liquidity: the fallback stays (names the nightly Yahoo job can't reach — on prod 422 of 9,414; 8,992 are live) but is now explicit: row `advSource` live / snapshot, a "snap" tag on the Mean cell, an "ADV source" column filter in Global, CSV `adv_source`, and the live count reads advSource. (Local 5210 shows only 71 live because its verify middleware answers /api/liquidity/adv-bulk from the local cache.)
25. **FIXED 1b12b01.** Earnings upcoming verdict treats a missing run-up as "down". Pair Rank Agree% shows 0% instead of a dash when the value is null.
26. **FIXED 1b12b01.** Find Best MA `MODE_LABELS` (Hug / S/R / Trend) disagree with the panel headers. Global filter labels keep FactSet spellings in BICS mode.

# Per-page rename tables

Columns: **Current** label · **file:line** (paths relative to `client/src/`, `a / b` = header line / filter-label line) · **Proposed header** · **Hover definition**. `{H}`, `{h}`, `{W}` and `{window}` are filled in live.


## A. Ranking family

### A1. Ranking › Table — `#/ranking`, `client/src/pages/Ranking.tsx`

Headers: about 26 distinct header texts. The group-level %ile and Z columns repeat for 6 classification levels. 12 are cryptic, including a duplicated "Trend".

**Existing help.** The sort buttons are wrapped in `Hinted id="rank-sort-*"` (lib/hints/ranking.ts:120–135). `#` and both `Trend` headers use `hintTitle`. Ticker, Name, Subindustry, the "Est. Rev" group header, the "Attribution" group header and "Multiple / estimate split" have no help.

**Persistence (by key, safe).**
- `sortCol` holds a metric name or a key such as `sub:val::${m}`, `rev30d` or `attrTotal`.
- `colVis` is a boolean object keyed by path.
- `useColumnFilters(..., {persistKey:"ranking"})` is keyed by column key.
- Workspace state and templates store `colVis`, `sortCol`, `cf.filters` and metric names. They store no header text.

**Duplication (worst in the app).** Each label is written 4–5 times, and the copies have already drifted:
- `<th>` (1949–2016)
- FilterColumn labels (733–766), e.g. `${m} Z vs all names`, `Est. 30d chg %`
- CSV headers (1178–1192), e.g. `Z(${m})`, `Hist %ile(${m})`, `Attr Total%`
- Columns-menu labels (1723–1768), e.g. "Cross-Sectional Z-Score", "History Percentile"
- Hint text, which quotes the header names (`rank-sort-z`, `rank-sort-hp`)

The CSV also leaves out the revision columns.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| # | Ranking.tsx:1898 | **Rank** | Position in the current sort (1 = top). Re-sorting renumbers it. |
| Value | Ranking.tsx:1949 | **Now** (under the metric group header) | The metric in display units, as of the Date and averaging setting. *Needs check:* confirm the N-day average applies here. |
| Trend (metric sub-column) | Ranking.tsx:1981 | **History** (sparkline) | The metric over the trailing History window. |
| Composite Z | Ranking.tsx:1922 | **Composite z** | Weighted, signed average of each metric's z vs all names. Higher = better on the chosen directions. |
| Est. Rev ({revMetric}) (group) | Ranking.tsx:1930 | **Estimate revisions: {revMetric}** | Changes in the consensus estimate of the chosen metric. |
| 30d chg / 60d chg / 90d chg | Ranking.tsx:1988 / 1991 / 1994 | **Est. chg 30d / 60d / 90d** (%) | % change in the consensus {revMetric} estimate over 30/60/90 days. Above 0 = upward revisions. |
| Current est. | Ranking.tsx:1997 | **Est. now** | Current consensus {revMetric} estimate, in metric units. |
| Trend (revisions sub-column) | Ranking.tsx:1999 | **Est. history** | Sparkline of the estimate's trailing path. *Same label as the metric "Trend", with a different meaning, and it reuses the wrong hint `rank-col-trail`.* |
| Attribution (window, basis) (group) | Ranking.tsx:1937 | **Return split: {window}** | How the price move splits into re-rating vs estimate change. |
| Total return | Ranking.tsx:2005 | **Price chg {window}** (%) | Price return over the attribution window. *Needs check:* price-only or including dividends. |
| From multiple | Ranking.tsx:2008 | **From re-rating** (%) | Δln(multiple): the part of the move from the multiple changing. |
| From estimate | Ranking.tsx:2011 | **From estimates** (%) | Δln(estimate): the part of the move from earnings revisions. |
| Multiple share | Ranking.tsx:2014 | **% from re-rating** | \|Δln mult\| ÷ (\|Δln mult\| + \|Δln est\|). 100 = all re-rating. |
| Multiple / estimate split | Ranking.tsx:2016 | **Re-rating vs estimates** (bar) | Bar of the two contributions. |

Already clear: Ticker, Name, Subindustry, "Z vs all names", "%ile in {Level}", "Z in {Level}", "%ile vs own history" and "Z vs own history".

#### A1b. Ranking › Cohort Backtest dialog (`Ranking.tsx:2233–2243`)

9 headers, 6 cryptic. No help and no persistence. Returns are log returns, and the rows are horizons.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Cohort N | Ranking.tsx:2236 | **Top-N names** | Names in today's top-N that have forward data. |
| Cohort Mean / Cohort Median | Ranking.tsx:2237–2238 | **Top-N avg / Top-N median** (log %) | Mean/median forward log return of the cohort at this horizon. |
| Cohort Win% | Ranking.tsx:2239 | **Top-N % up** | Share of cohort names with a positive forward return. |
| Univ Mean | Ranking.tsx:2240 | **All names avg** | Mean forward log return of the whole universe. |
| Univ Win% | Ranking.tsx:2241 | **All names % up** | Share of the universe with a positive return. |
| Mean Edge | Ranking.tsx:2242 | **Top-N − all (avg)** | Cohort mean minus universe mean. Above 0 = the screen beat the universe. |
| Win% Edge | Ranking.tsx:2243 | **Top-N − all (% up, pp)** | Difference in % up, in percentage points. |

### A2. Ranking › Validate — `components/ranking/RankingValidate.tsx`, `lib/rankValidate.ts`

About 30 headers across 6 tables plus the summary card. About 22 are cryptic. "t" appears 3× per row in By member, and "mean", "hit", "n" and "> 0" are reused across tables.

**Help.** None on the headers; only the controls are hinted. In this table IC = Spearman, hit = share of returns ≥ `hitThreshold` (default 0) and Q1 = best bucket.

**Persistence.** None.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| mean IC (card) | RankingValidate.tsx:207 | **Avg rank corr.** | Mean Spearman correlation of the composite with forward returns, per rebalance. Above 0 = higher score did better. |
| IC t-stat | RankingValidate.tsx:208 | **Rank corr. t** | Newey–West t of the IC series. \|t\| ≥ 2 ≈ significant. |
| IC > 0 | RankingValidate.tsx:209, 270 | **% rebalances IC > 0** | Share of rebalances where the correlation was positive. |
| Q1−Q{B} / period | RankingValidate.tsx:210 | **Best − worst bucket** (% per period) | Top-bucket mean return minus bottom-bucket mean, per rebalance period. |
| spread t-stat / spread > 0 | RankingValidate.tsx:211–212 | **Best − worst t / % periods best wins** | t of the spread series / share of periods it was positive. |
| w | RankingValidate.tsx:269 | **Weight** | The metric's weight in the composite. |
| sign | RankingValidate.tsx:269 | **Direction** | + = higher is better, − = lower is better. |
| IC {1M}/{3M}/{12M} | RankingValidate.tsx:270–272 | **Rank corr. 1M** (etc.) | Spearman IC at that horizon. |
| t (3×) | RankingValidate.tsx:270–272 | **t (1M) / t (3M) / t (12M)** | t-stat of the IC to its left. Bold when \|t\| ≥ 2. |
| Q1−Q{B} {1M}/{3M} | RankingValidate.tsx:270–271 | **Best − worst 1M** (etc.) | Top-minus-bottom bucket return at that horizon. |
| mean / median / hit (per horizon) | RankingValidate.tsx:300 | **Avg / Median / % up** | Pooled forward return of the bucket. % up = share ≥ the hit threshold. |
| {l} mean, n (Quadrant) | RankingValidate.tsx:322 | **Avg {l} · Obs.** | Mean forward return of the cell · number of name-dates. |
| Both good − rest / mean / t / > 0 / dates | RankingValidate.tsx:334 | **Both good − rest · Avg · t · % periods > 0 · Rebalances** | Per-rebalance return of "both good" minus the other cells. |
| Rebalance, n | RankingValidate.tsx:369 | **Date, Names** | Rebalance date; names scored that date. |
| IC {l} / Q1−Q{B} {l} (per date) | RankingValidate.tsx:370 | **Rank corr. {l} / Best − worst {l}** | Same metrics for that single rebalance. |

### A3. Rank Matrix › Stocks — `#/rank-matrix`, `pages/RankMatrix.tsx`, `lib/rankMatrix.ts` (`RM_COLUMNS`)

6 fixed headers plus 8 ranking columns, each with a "t" sub-line. There is also a 9-header correlation table and a 6-header Validate table. About 14 are cryptic.

**Help.** A native `title=` on the sortable headers through the local `th()` helper (199/291). No help on the Validate or correlation tables.

**Persistence (by key, safe).**
- `reit-viz:rank-matrix:sort {k}`
- `:col-order` and `:col-hidden` hold `RMColKey[]`

**⚠ Risk.** The CSV writes `RM_COLUMNS.short` names as cell *values* in `split_best` / `split_worst` (205–207). Renaming `short` changes CSV data.

**Duplication.** `short` is used in:
- the header (293)
- status chips (261)
- the Split cell and its title (319–321)
- the correlation header (361)
- the verdict sentences (396–398)
- the CSV values

`label` is used in the column picker (233–235), the expanded card (340) and the Validate rows (429). The Course/Rest tooltips are duplicated verbatim in WeeklyRanks.tsx:872–873.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Name | RankMatrix.tsx:282 | **Ticker** | The cell is a ticker, and the CSV calls it `ticker`. |
| Agreement | RankMatrix.tsx:283 | **Agreement** (avg %ile, 0–100) | Equal-weight average percentile across the rankings the name has. Higher = more rankings bullish. The small number = rankings counted. |
| Split | RankMatrix.tsx:284 | **Disagreement** (best − worst) | Best ranking's percentile minus the worst. High = rankings conflict. |
| Δ Agr | RankMatrix.tsx:285 | **Agreement chg vs {date}** | Change in Agreement since the comparison snapshot. |
| Course | RankMatrix.tsx:286 | **Seasonal: on track?** | Strongest live seasonal window on the side Agreement implies: share of past years in the same spot that finished the window's way. ↺ against, ✓ on track. |
| Rest | RankMatrix.tsx:287 | **Seasonal: rest of window** (avg %) | Average return over the rest of that window in those past years. |
| Strength | lib/rankMatrix.ts:9 | **Tech strength** (%ile) | Percentile of the technical-strength score (Trend Template, RS, MA slope, timeframes up). |
| Earnings | lib/rankMatrix.ts:10 | **Earnings momentum** (%ile) | A better latest print (reaction, surprise, drift, guidance) ranks higher. |
| Resid s | lib/rankMatrix.ts:11 | **PCA cheapness** (%ile) | Percentile of −s: further below its factor-predicted path = higher. |
| Seasonal | lib/rankMatrix.ts:12 | **Seasonal** (%ile) | Better seasonal month ahead vs peers; calendar only. |
| Analogs | lib/rankMatrix.ts:13 | **Analogs** (%ile) | Better returns after its own past analogs vs normal. |
| Signal | lib/rankMatrix.ts:14 | **Live signal** (%ile) | A live long signal with a strong walk-forward record ranks high; shorts rank low. |
| Regime | lib/rankMatrix.ts:15 | **Macro regime** (%ile) | Did better vs its subindustry in today's macro regime before. |
| Level* | lib/rankMatrix.ts:16 | **Near support*** (%ile) | Closer to the nearest support, in ATR. Not a bull/bear call. |
| t (sub-line under each ranking) | RankMatrix.tsx:294 | **Backtest t** | That ranking's own walk-forward Validate t. Greyed when \|t\| < 2. |
| Correlation table headers (short names) | RankMatrix.tsx:361 | **Long labels** | Spearman ρ between two rankings today. |
| Mean (Validate) | RankMatrix.tsx:422 | **Avg** (with the unit in the row label) | *One column holds two meanings:* IC (unitless) on "(IC)" rows and % return on "top − bottom" rows. |
| t | RankMatrix.tsx:422 | **t (Newey–West)** | |
| Months + | RankMatrix.tsx:422 | **% months > 0** | Share of month-ends with a positive value. |
| Months | RankMatrix.tsx:422 | **Month-ends** | Months in the test. |

### A4. Rank Matrix › Pairs — `components/rankMatrix/PairMatrixTab.tsx`, `lib/pairMatrix.ts` (`PM_COLUMNS`)

3 fixed headers plus 4 ranking columns (each with a "t"), and 7 Validate headers. About 9 are cryptic.

**Help.** `title=` through `th()` (82). None on Validate.

**Persistence.** The sort is stored by key. The CSV uses keys, not labels. Safe.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Consensus | PairMatrixTab.tsx:151 | **Consensus long** (strength 0–100) | The leg the average call favours and how strongly. The small number = rankings calling. |
| Split | PairMatrixTab.tsx:152 | **Disagreement** | Max − min call position. *This "Split" means something different from Split on the Stocks tab.* |
| Book | lib/pairMatrix.ts:12 | **Pair Book** | Your latest saved Pair Book: top-50 pairs by Direct; long > short. |
| Disloc | lib/pairMatrix.ts:13 | **Dislocation fade** | Pairs stretched to \|z\| ≥ 2: fade the stretch. Strength = expected past fade return. |
| Seasonal | lib/pairMatrix.ts:14 | **Seasonal pair** | A ÷ B seasonal score for the month ahead. |
| Earnings | lib/pairMatrix.ts:15 | **Relative earnings** | Both legs printed: long the better reactor. Strength = reaction gap. |
| t sub-line | PairMatrixTab.tsx:156 | **Backtest t** | As on the Stocks tab. |
| Mean (Validate) | PairMatrixTab.tsx:235 | **Avg (21d)** | Mixed: IC on the "Consensus position (IC)" row, 21-day return elsewhere. |
| Months + / Pairs / month / Months | PairMatrixTab.tsx:235 | **% months > 0 / Pairs per month / Month-ends** | |

### A5. Weekly Ranks — `#/weekly-ranks`, `pages/WeeklyRanks.tsx`, `lib/hints/weeklyRanks.ts`

Main table 11 headers, movers table 5, plus 4 stat cards. 9 are cryptic.

**Help.** `hintTitle("wr-col-*")` on the main headers. Course and Rest have long inline titles (872–873). The movers use `SortHeader title=hintTitle(...)`. The stat cards have no help.

**Persistence (by key).**
- `useColumnFilters` with persistKeys `weekly-ranks` and `weekly-ranks-changes`
- `useTableSort(..., "wr-movers")`
- `PagePresets` captures `colFilters` by key

**⚠ Keep the filter key `"sector"`** even though it shows the subindustry label (360, 869).

**Duplication.** The FilterColumn labels "LW" and "Δ" (361–362, 373) repeat the header text. The CSV (613) uses its own names.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| # | WeeklyRanks.tsx:865 | **Rank** | Current rank, 1 = highest conviction. |
| LW | WeeklyRanks.tsx:870 (filter :361) | **Prior rank** | Rank in the comparison snapshot ("last week"); blank if not ranked then. |
| Δ | WeeklyRanks.tsx:871 (filter :362) | **Places moved** | Places moved since the snapshot; + = moved up. |
| Course | WeeklyRanks.tsx:872 | **Seasonal: on track?** | As on Rank Matrix, but the side comes from list position (top half = long). |
| Rest | WeeklyRanks.tsx:873 | **Seasonal: rest of window** (avg %) | Avg return over the rest of the live seasonal window in past years. |
| Calls | WeeklyRanks.tsx:875 | **Actions** | Pin over / tie with / remove. |
| Last / Now / Δ (movers) | WeeklyRanks.tsx:1049–1051 | **Prior rank / Rank now / Places moved** | |
| Churn Σ\|Δ\| (stat card) | WeeklyRanks.tsx:1037 | **Total places moved** | Sum of \|rank change\| across names. |
| Spearman ρ (stat card) | WeeklyRanks.tsx:1038 | **Rank corr. vs snapshot** | 1 = same order, 0 = unrelated. |

### A6. Universal › Live Signal Rank — `components/SignalRankPanel.tsx`

14 main headers plus 4 Validate. 11 are cryptic.

**Help.** `title=` on some headers. None on #, Dir, WF mean, WF hit, WF t or Validate.

**Persistence.** None. The order comes from `SR_RANK_BY` (lib/signalRank.ts:32), whose option labels repeat the header words.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| # | SignalRankPanel.tsx:127 | **Rank** | — = not scored (too few past picks). |
| Dir | SignalRankPanel.tsx:127 | **Side** | Long / Short. |
| Fired | SignalRankPanel.tsx:128 | **Last fired** | Date the picked signal last triggered. |
| Train n | SignalRankPanel.tsx:129 | **Training trades** | Finished in-sample trades of the picked signal. |
| Train mean | SignalRankPanel.tsx:130 | **Training avg {h}** | Mean in-sample trade return over the horizon. |
| Train t | SignalRankPanel.tsx:131 | **Training t** | In-sample t-stat (what an optimizer ranks by). |
| WF picks | SignalRankPanel.tsx:132 | **Past picks** | Finished past month-end walk-forward picks for this stock. |
| WF mean | SignalRankPanel.tsx:133 | **Past picks avg {h}** | Mean {h}-bar return of those picks. |
| WF exp. | SignalRankPanel.tsx:134 | **Expected (shrunk)** | Past-picks avg × n/(n+3), shrunk toward 0 when picks are few. |
| WF hit | SignalRankPanel.tsx:135 | **Past picks % up** | Share of past picks that made money. |
| WF t | SignalRankPanel.tsx:135 | **Past picks t** | t-stat of past picks' returns. |
| Validate Mean / t | SignalRankPanel.tsx:184 | **Avg / t** (unit in the row label) | Mixed IC rows and % rows. |

### A7. Trend Template › Strength Rank — `components/StrengthRankPanel.tsx`

10 main headers plus 5 Validate. 7 are cryptic. `title=` on the main headers; Validate has none. Nothing is persisted.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Score | StrengthRankPanel.tsx:128 | **Strength score** (0–100) | Weighted composite of the enabled components. |
| TT D / TT W | StrengthRankPanel.tsx:129 | **Trend Template daily / weekly** (of 7) | Minervini C1–C7 met on daily / weekly bars. |
| RS | StrengthRankPanel.tsx:130 | **RS %ile** | Relative-strength percentile in this scope (weighted 3/6/9/12-month return). |
| Slope D / Slope W | StrengthRankPanel.tsx:131 | **EMA50 slope (D) / EMA10 slope (W)** | ▲ rising, ▼ falling (Schmitt-trigger state). |
| TF up | StrengthRankPanel.tsx:132 | **Timeframes up** (of 3) | Of D/W/M, how many close above a rising MA. |
| Validate IC / t / Top − bottom ⅓ / t | StrengthRankPanel.tsx:157 | **Rank corr. {h} / Rank corr. t / Top − bottom third {h} / Spread t** | Two columns are both called "t" today. |

### A8. Levels › Level Proximity Rank — `components/LevelRankPanel.tsx`

13 main headers plus 6 Validate. 8 are cryptic. The second `%` / `ATR` / `Kinds` set has no hover. Nothing is persisted.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| % (support side) | LevelRankPanel.tsx:138 | **% to support** | Distance to the nearest support as % of price. |
| ATR (support side) | LevelRankPanel.tsx:138 | **ATRs to support** | Distance in ATR(14). |
| Kinds (support side) | LevelRankPanel.tsx:138 | **Support source** | Level types in the confluence band (S/R, trendline, Fib, gap); ×n = levels stacked. |
| Resist. | LevelRankPanel.tsx:139 | **Resistance** | Nearest level above price. |
| % / ATR / Kinds (resistance side) | LevelRankPanel.tsx:139 | **% to resistance / ATRs to resistance / Resistance source** | *Same labels as the support side, with different meanings.* |
| Range pos | LevelRankPanel.tsx:140 | **Position in range** (0–1) | 0 = on support, 1 = on resistance. |
| Validate IC / t / Top − bottom ⅓ / t | LevelRankPanel.tsx:179 | As Strength Rank | |

### A9. PCA › Residual s-score rank — `components/PcaResidRankPanel.tsx`

12 main headers plus 4 Validate. 7 are cryptic. Signal has no help. Nothing is persisted.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| s-score | PcaResidRankPanel.tsx:153 | **Residual z (s)** | (Residual level − mean) ÷ equilibrium σ. Above 0 = rich vs factors. |
| Signal | PcaResidRankPanel.tsx:153 | **Trade signal** | Long if s ≤ −entry, Short if s ≥ +entry. |
| Half-life | PcaResidRankPanel.tsx:154 | **Half-life (days)** | OU half-life of the residual. |
| Idio {L}d | PcaResidRankPanel.tsx:155 | **Unexplained {L}d** (%) | Return the factors don't explain over the last L days. |
| Raw {L}d | PcaResidRankPanel.tsx:156 | **Price chg {L}d** (%) | Raw return over L days. |
| β1 / β2 / β3 | PcaResidRankPanel.tsx:158 | **Factor 1 / 2 / 3 beta** | Loading on PCA factor n. |
| Validate Mean / t | PcaResidRankPanel.tsx:188 | **Avg** (unit in the row label) | Mixed IC rows and the "Trade \|s\| ≥" % row. |

### A10. Correlation › Reversion rank — `components/DislocRankPanel.tsx`

15 main headers plus 4 Validate. 11 are cryptic. Mean fade, Hit and t have no help. The order comes from `DR_RANK_BY` (lib/dislocRank.ts:27–33).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Fade | DislocRankPanel.tsx:149 | **Fade trade** | Long the cheap leg / short the rich leg on today's side. |
| z now | DislocRankPanel.tsx:150 | **Spread z** | Spread z vs its trailing window; + = A rich. |
| Scan | DislocRankPanel.tsx:151 | **Flagged as** | What the dislocation scan flagged. |
| Hist ρ | DislocRankPanel.tsx:152 | **Avg correlation** | Mean daily correlation over history. |
| MR · HL | DislocRankPanel.tsx:153 | **Mean-reverts? · half-life** | Dickey–Fuller pass, plus spread half-life in days. |
| Eps | DislocRankPanel.tsx:154 | **Past episodes** | Past stretches on today's side. |
| Mean fade | DislocRankPanel.tsx:155 | **Avg fade {h}d** (%) | Mean fade return over h days. |
| Expected | DislocRankPanel.tsx:155 | **Expected fade (shrunk)** | Avg fade × n/(n+3). |
| Hit | DislocRankPanel.tsx:156 | **% fades won** | Share of past fades that made money over h. |
| Reverted | DislocRankPanel.tsx:156 | **% reverted in {h}d** | Share where the spread came back to \|z\| ≤ the revert level within h. |
| Days | DislocRankPanel.tsx:157 | **Days to revert** (median) | Median days to revert, when it did. |
| t | DislocRankPanel.tsx:157 | **Fade t** | t-stat of past fade returns. |
| Validate Mean / t | DislocRankPanel.tsx:199 | **Avg** (unit in the row label) | Mixed IC and % rows. |

### A11. Optimizer › Universe ranking — `components/MaPairRankingPanel.tsx` (shared by 8 optimizer pages)

Used on HarsiOptimizer, MACrossoverOptimizer, MomentumOptimizer, Oscillators, ROCOptimizer, RSIRegimeOptimizer, SlowStochOptimizer and TVAOptimizer. 10 headers, 5 cryptic. `title=` through `th()` (54). The sort is ephemeral `useState`.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| # | MaPairRankingPanel.tsx:111 | **Rank** | |
| Names | MaPairRankingPanel.tsx:113 | **Names fired** | Names where this config fired on this side. |
| Avg score / Median | MaPairRankingPanel.tsx:115–116 | **Avg score / Median score** | "Median" alone is ambiguous next to the return columns. |
| Avg {3M} | MaPairRankingPanel.tsx:117 | **Avg fwd {3M}** | Signal-weighted average forward return (for shorts, negative = good). |
| Hit {3M} | MaPairRankingPanel.tsx:118 | **% right {3M}** | Signal-weighted hit rate. |
| Best for | MaPairRankingPanel.tsx:119 | **Best config for (names)** | Names where this is the single best config on this side. |

### A12. Analogs › Rank the group — `components/AnalogRank.tsx`

11 headers plus one per condition, and 6 Validate. 8 are cryptic. Median, Mean, Hit and t have no help.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Name | AnalogRank.tsx:174 | **Ticker** | |
| Matches | AnalogRank.tsx:176 | **Matches (all)** | Matching episodes in its history. |
| n | AnalogRank.tsx:177 | **Usable matches {h}** | Finished, non-overlapping episodes at the horizon. *Easy to confuse with Matches.* |
| Median / Mean | AnalogRank.tsx:178 | **Median fwd {h} / Avg fwd {h}** | Forward return after matches. |
| Normal | AnalogRank.tsx:179 | **Avg any day {h}** | The stock's every-day mean over the same horizon. |
| Edge | AnalogRank.tsx:180 | **After match − normal** | Avg after matches minus the every-day avg. |
| Hit | AnalogRank.tsx:181 | **% up after match** | Share of matches followed by a gain. |
| t | AnalogRank.tsx:181 | **t** (keep, add hover) | t-stat of the post-match returns. |
| Validate IC {h} / IC > 0 / Top − bottom fifth | AnalogRank.tsx:222 | **Rank corr. {h} / % months IC > 0 / Top − bottom fifth {h}** | |

**Section notes.**
- The Validate tables are copy-pasted across 8 panels: Signal, PCA, Disloc, Analogs, RankMatrix, PairMatrix, Strength and Level. In all of them "Mean" holds IC on some rows and % on others. A shared `<ValidateTable>` with per-row units fixes all 8 (phase P1).
- Three near-identical sortable-`th` helpers exist: RankMatrix.tsx:199, PairMatrixTab.tsx:82 and MaPairRankingPanel.tsx:54.
- Hint text that quotes old names must be updated: `rank-sort-z`, `rank-sort-hp`, `wr-col-lw`.

## B. Pairs family

**Two things block a plain rename in this group:**

1. `verify-pairs-pages.mjs:227` finds the Pair Ratios z column by matching `/^z \(log\)$|^z-score$/i` on the `<th>` text. If "Z (log)" is renamed, the probe must change in the same commit.
2. `pages/SentimentPairs.tsx:158` builds the `data-testid` from `title.startsWith("SI")`. Renaming "SI gap" would change the testid. Pass an explicit id instead.

### B1. Pair Rank › Rank tab — `#/pair-rank`, `pages/PairRank.tsx`

There are 22 fixed headers, plus one per rung and one per judge. 16 are cryptic.

**Existing help:**
- Most headers have a native `title=` on `SortHeader`.
- Aligned uses `hintTitle("prk-align-head")` plus a `HintExplainer`.
- W, L, Avg margin, Ticker, Name, Group and Best/Worst pair have no help.

**Persistence (by key):**
- `useTableSort(…,"pair-rank")` (1298) and `useColumnFilters(RANK_COLUMNS,"pair-rank")` (1336).
- ⚠ The rung and judge columns use positional keys (`rung${k}`, `j${k}`). A saved sort follows the slot, not the judge. This is not label-keyed.
- Snapshots store ranks by ticker.
- The CSV (1562) has its own snake_case header.

**Duplication:** every label is written twice, in `RANK_COLUMNS` (273–295) and in `SortHeader` (2128–2167), and the two copies already differ:
- The Course and Rest filter labels are full sentences.
- The "Group #" header filters through the `inGroup` column, which is labelled "In group".
- "Group" is the label for two different keys.

Hint text also quotes header names: `prk-tab-rank` ("W/L/N"), `prk-rankcols`, `prk-mode-ladder` ("Aligned column"), and `prk-compare-snap` / `prk-book-vs` ("Δ column").

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| # | PairRank.tsx:2128 | **Rank** (grouped: **Rank in group**) | Position in the final order; in grouped runs, rank within the group. |
| Δ | PairRank.tsx:2129 / 274 | **Rank chg vs snapshot** | Change in rank since the comparison snapshot. + = moved up. |
| In group | PairRank.tsx:2134 / 279 | **Rank in group** | Rank inside the name's own group (pooled view). |
| Pct | PairRank.tsx:2135 / 280 | **Group %ile (0 = top)** | Percentile within the group: 0% = top, 100% = bottom. This is what pools the groups. |
| Group # | PairRank.tsx:2137 | **Rank in {level} group** | Rank in that group's own tournament (its pairs only). |
| Pooled # | PairRank.tsx:2138 / 283 | **Pooled rank** | Every name ordered by within-group percentile; ties broken by score. |
| Score | PairRank.tsx:2139 / 284 | **Score ({aggregation})**, filled in live | Depends on the aggregation: confidence-weighted mean margin, Copeland (W−L)/(n−1), or Bradley–Terry log-strength. Higher = stronger. |
| W | PairRank.tsx:2140 / 285 | **Pairs won** | Decided pairs where this name was preferred. |
| L | PairRank.tsx:2141 / 286 | **Pairs lost** | Decided pairs where the other leg was preferred. |
| N | PairRank.tsx:2142 / 287 | **Pairs undecided** | Pairs with \|s\| < τ, or confidence below the floor. |
| Avg margin | PairRank.tsx:2143 / 288 | **Avg verdict margin** | Mean signed verdict strength over this name's decided pairs. |
| Agree% | PairRank.tsx:2144 / 289 | **% pairs agreeing w/ order** | Share of decided pairs whose verdict agrees with the final order. Low = contested rank. |
| Course | PairRank.tsx:2145 / 291 | **Seasonal: on track?** | Strongest live seasonal window on the favoured side: share of past years in the same spot that finished the window's way. |
| Rest | PairRank.tsx:2146 / 292 | **Seasonal: rest of window** (avg %) | Average return over the rest of that window in those years. |
| `{M/W/D/H} #` | PairRank.tsx:2149 | **Monthly rank / Weekly rank / Daily rank / Hourly rank** | That timeframe's own rank from its verdicts alone. Amber = far from the ladder rank. |
| Aligned | PairRank.tsx:2155 | **Rungs agreeing** | Mean count of rungs that are decided and share the top rung's sign. |
| judge label truncated to 13 chars + "…" | PairRank.tsx:2162 | **{judge name} rank** (wrap, don't truncate) | This judge's own rank from its votes alone. |
| Best pair / Worst pair | PairRank.tsx:2166–2167 | **Strongest win / Worst loss** | The pair this name won / lost most decisively. |
| Reads (judge editor) | PairRank.tsx:1924 | **What it measures** | The judge's input → rule. |
| Sign (judge editor) | PairRank.tsx:1924 | **Ride / fade** | + = a high reading prefers A; − = flipped. |
| Δ (Calls tab) | PairRank.tsx:2719 / 300 | **Places moved (yours → Pair Rank)** | Your rank minus Pair Rank's rank, for names in both lists. + = Pair Rank ranks it higher. |

### B2. Pair Rank › Validate tab — `PairRank.tsx` (4 tables) + `components/pairRank/PairLevelValidation.tsx` (PLV)

About 45 headers, 31 cryptic. Only Pair IC, Excess IC, Top-10 ann. and Excess share have help. Nothing here is persisted.

⚠ **One name, several meanings:**
- **"Hit"** (2417) is the share of periods with IC > 0. The same field is called **"IC > 0"** at 2538 and PLV:54.
- Lowercase **"hit"** (2486) means something else: the share of pairs with a positive forward return.
- **Q1−Q5** is annualised at 2417, a per-period mean at 2538, and a single date at 2570.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Periods | PairRank.tsx:2416 | **Rebalances tested** | Number of walk-forward rebalance dates. |
| IC {h} | PairRank.tsx:2417, 2418, 2538, 2539, 2570, 2571; PLV:54 | **Rank corr., fwd {h}** | Rank correlation of today's score with each name's forward {h} return. 0 = no skill; 0.05 is meaningful. |
| t (after IC) | PairRank.tsx:2417, 2418, 2420, 2538, 2539 | **IC t-stat** | Mean IC ÷ its standard error across rebalances. \|t\| ≥ 2 = unlikely to be luck. |
| Hit | PairRank.tsx:2417 | **% periods IC > 0** | Share of rebalances with a positive IC. A coin flip gives 50%. |
| Q1−Q5 {h} ann. | PairRank.tsx:2417, 2418 | **Top − bottom fifth, {h}, ann.** | Top-ranked fifth minus bottom fifth forward return, annualised. |
| Q1−Q5 {h} (members) | PairRank.tsx:2538, 2539 | **Top − bottom fifth, {h}, per period** | Same spread, as a per-period mean. |
| Pair IC {h} | PairRank.tsx:2419 | **Pair-verdict IC, fwd {h}** | IC of the pair verdicts vs the ratio's forward {h} move. |
| Excess IC {h} | PairRank.tsx:2420 | **Pair-only IC, fwd {h}** | IC of the excess (pair-specific) part of the verdict. |
| Top-10 ann. | PairRank.tsx:2421 | **Top-10 pair book, ann.** | Return of the top-10 pair book (direct verdict, name-capped), annualised. |
| Excess share | PairRank.tsx:2422; PLV:38 | **% not explained by name rank** | Share of verdict variance that one score per name can't reproduce. ≈0 = the pair list just restates the name ranking. |
| Bucket | PairRank.tsx:2485 | **Rung alignment** | How the lower rungs lined up with the top rung at the rebalance. |
| {h} mean | PairRank.tsx:2486 | **Avg fwd {h} (top rung's way)** | Mean forward return of top-decided pairs, in the top rung's direction. |
| hit | PairRank.tsx:2486 | **% pairs up, {h}** | Share of those pairs with a positive forward return. *Not the same as Hit above.* |
| t | PairRank.tsx:2486 | **t-stat** | t across rebalances. Bold at \|t\| ≥ 2. |
| pairs | PairRank.tsx:2486 | **Pairs counted** | Pooled pair count in the bucket. |
| w | PairRank.tsx:2537 | **Weight** | The judge's weight in the composite. |
| IC > 0 | PairRank.tsx:2538; PLV:54 | **% periods IC > 0** | Same field as Hit. Use one label for both. |
| Rebalance | PairRank.tsx:2569 | **Rebalance date** | |
| n | PairRank.tsx:2569 | **Names scored** | Names with a score and a full forward window on that date. |
| Q1 {h} / Q5 {h} | PairRank.tsx:2570 | **Top fifth fwd {h} / Bottom fifth fwd {h}** | Forward log return of the top / bottom fifth on that date. |
| Signal | PLV:53 | **Verdict part** | Direct / name-implied / excess. |
| t<sub>NW</sub> | PLV:54 | **IC t (autocorr-adj.)** | Newey–West t, corrected for overlapping forward windows. Trust this over plain t. |
| Top-{k} ann. | PLV:55 | **Top-{k} pair book, ann.** | |
| Top-{k} t<sub>NW</sub> | PLV:56 | **Top-{k} t (autocorr-adj.)** | Newey–West t of the top-{k} book's per-period return. |

### B3. Pair Rank › Pair Book — `components/pairRank/PairBookPanel.tsx`, `lib/pairBook.ts`

15 headers, 10 cryptic. A local `th()` adds `title=` to every column except Conf.

**Persistence:**
- The sort and filters are local `useState`; nothing is persisted.
- Snapshots store pair keys (`A>B`).
- The CSV (133) has its own header.

⚠ **Duplicate header:** in Excess mode two columns are both headed "Excess" (201 and 205), and they hold different values.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| # | PairBookPanel.tsx:197 | **Rank** | |
| Long ▸ Short | PairBookPanel.tsx:198 | **Long / short** | Green leg = long, red leg = short. |
| Δ | PairBookPanel.tsx:200 | **Rank chg vs snapshot** | Rank change vs the comparison snapshot. NEW = not in its top 50. |
| {Direct/Excess/Tradable} | PairBookPanel.tsx:201 | **Book score ({mode})** | The active sort score: \|verdict\|×conf, \|excess\|×conf, or Direct × corr × half-life penalty. |
| s | PairBookPanel.tsx:202 | **Verdict (−1…+1)** | Verdict strength for the long leg. |
| Conf | PairBookPanel.tsx:203 | **Confidence %** | How much the judges trust the verdict. |
| Implied | PairBookPanel.tsx:204 | **Name-rank implied** | tanh(u_long − u_short): what the name ranking alone says. |
| Excess | PairBookPanel.tsx:205 | **Pair-only edge** | Verdict minus implied: the pair-specific part. |
| #L / #S | PairBookPanel.tsx:206–207 | **Long leg's rank / Short leg's rank** | Name rank of each leg. |
| ρ | PairBookPanel.tsx:208 | **Return corr (1Y)** | Daily return correlation over the last 252 days. |
| Ratio σ | PairBookPanel.tsx:209 | **Ratio vol % (ann.)** | Annualised volatility of the log ratio. |
| Half-life | PairBookPanel.tsx:210 | **Half-life (days)** | AR(1) half-life of the log ratio. Shown only if the Dickey–Fuller t ≤ −2.57; otherwise "no MR". |
| Min ADV | PairBookPanel.tsx:211 | **Smaller leg ADV $MM** | 90-day average daily $ volume of the less liquid leg. |

PairRankMatrix, PairRankTriangle and JudgeBuilder have no table headers.

### B4. Pair Ratios — `#/pair-ratios`, `components/pairRank/PairRatiosTab.tsx`

8 headers, 5 cryptic. Z (log), Mean and Std have `title=`.

**Persistence:** the sort (`pairratios`) and filters (`pair-ratios`) are keyed by column key. The legacy value filters are named state fields.

⚠ The probe at `verify-pairs-pages.mjs:227` depends on the "Z (log)" header.

**Duplication:** there are 4 disagreeing copies:
- The header and `RATIO_FILTER_COLUMNS` (47–55) say "Z (log)" and "30d Chg".
- The legacy `valueFilterDefs` (750–755) say "Z-Score" and "30d Chg%".
- The CSV (674) says "Z-Score (log ratio)", "Mean (ratio)", …

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Ratio / Ratio (local) | PairRatiosTab.tsx:1152 | **Ratio now** | Current A ÷ B. |
| Z (log) | PairRatiosTab.tsx:1153 / 50 | **z (log ratio)** | (ln ratio − mean) ÷ σ over the lookback. Above 0 = A rich vs B. |
| Mean | PairRatiosTab.tsx:1154 | **Avg ratio ({lookback})** | Mean of A ÷ B over the lookback. |
| Std | PairRatiosTab.tsx:1155 | **Ratio σ ({lookback})** | Std dev of A ÷ B over the lookback. |
| 30d Chg / 90d Chg | PairRatiosTab.tsx:1156–1157 | **Ratio chg 30 trading days % / … 90** | % change of the ratio over the last 30 / 90 bars (trading days, not calendar days). |
| Ratio Z-Score Chart | PairRatiosTab.tsx:1158 | **z history** | Sparkline of the rolling z. |

### B5. Pairs deep-dive — `#/pairs`, `pages/Pairs.tsx`

**Predictive Signals bucket table** (359–378): 8 header slots, 6 cryptic. Only the targets and Q have help. Nothing is persisted.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Bucket | Pairs.tsx:361 | **Signal band** | Range of the current signal (z / RSI / %ile …). |
| n | Pairs.tsx:362 | **Days in band** | Historical days in the band. Grey when under 20. |
| {5d/10d/20d/60d} avg / hit | Pairs.tsx:365 | **Fwd {h} avg % / % reverted** | Mean forward ratio return from days in the band, and the share that moved the band's reversion way. **Needs check:** `lib/pairSignalAnalyzer.ts:302` sets `isLong = midVal > 0`, which contradicts its own comment. Confirm the hit direction first (possible logic bug). |
| Ratio range | Pairs.tsx:368 | **Ratio range in band** | Ratio levels that match the band edges today. |
| {A} $ tgt / {B} $ tgt | Pairs.tsx:369–374 | **{A} price if {B} flat** (from the existing title) | |
| Q | Pairs.tsx:375 | **Setup quality** | \|20d avg\| × (20d hit − 50) × log10(n+1)/100. Higher = stronger, better-sampled edge. |

**Stat chips** (2087–2151) are not table headers but have the same problem. `StatChip` (2701) has no title prop, so these chips have no help at all.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Ratio μ | Pairs.tsx:2087–2151 | **Avg ratio** | |
| Pct Rank | same | **Ratio %ile** | |
| ADF | same | **ADF stat** | More negative = more mean-reverting. |
| Coint p | same | **Cointegration p** | |
| Hedge | same | **Hedge ratio (β)** | |
| Raw Z / Spread Z / OLS Z | same | **Ratio z / β-spread z / Regression residual z** | As in Screener › Pairs. |
| "{band} · dwell" | Pairs.tsx:739–744 | **Time in {band}: median spell × count** | |

The Residence table (711–713) is clear.

### B6. Screener › Single — `#/screener`, `pages/Screener.tsx`

The headers are dynamic: one per condition, plus match dates and the RV columns. 2 fixed headers are cryptic.

**Persistence:** the local `sort` (782) goes into the workspace and `PagePresets`, keyed by `cond.id` / `rv_*`. The filters (`screener`) are keyed by column key.

**Duplication:**
- The CSV (1430) writes `rec[c.leftMetric]`, so indicator columns export under the metric name, not the header shown.
- The RV labels differ between header and CSV: "Verdict" vs "RV Verdict", "Prem %ile" vs "Prem Pctile".

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| `RSI(14)` / metric name | Screener.tsx:2092 | Keep the metric and add the condition, e.g. **RSI(14) < 30** | Value on the run date. |
| Match Date | Screener.tsx:2106 | **Last true on** | Most recent date the condition was true (lookback mode). |
| Prem %ile | Screener.tsx:2130 | **Premium %ile vs growth peers** | Premium percentile among peers with similar growth. Lower = cheaper. |
| Prem Gap | Screener.tsx:2138 | **Premium vs fair (pp)** | Today's premium minus the median premium of growth peers. Below 0 = below fair. |

### B7. Screener › Pairs / Pair Combo — `Screener.tsx:2694–2715`

13 fixed headers plus 5 optional. 11 are cryptic. Raw Z, \|Raw Z\|, Spread Z, OLS Z, β-Adj Sprd, Half-Life and Pts have no help.

**Persistence:** `pairsSort` (815) goes into the workspace and presets by key. The filters (`screener-pairs`) are keyed by key.

**Duplication:** there are 3 copies:
- `pairsFilterColumns` (956–985)
- the inline column array
- the CSV (1354), which says "OLS Resid Z", "Correlation", "Data Points"

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Ratio / Log Ratio | Screener.tsx:2696–2697 | **Ratio now / ln ratio** | |
| Raw Z | Screener.tsx:2698 | **z ({zWindow}d)** | Ratio z over the z window. Above 0 = A rich vs B. |
| \|Raw Z\| | Screener.tsx:2699 | **Stretch \|z\|** | Size of the z regardless of side (the default sort). |
| Spread Z | Screener.tsx:2700 | **β-spread z** | z of the beta-hedged spread. |
| OLS Z | Screener.tsx:2701 | **Regression residual z** | z of the OLS residual of A on B. |
| Corr | Screener.tsx:2702 | keep **Corr** | Add the window to the hover. |
| R² | Screener.tsx:2704 | **Fit R²** | How much of A's move B explains (0–1). |
| β-Adj Sprd | Screener.tsx:2705 | **β-hedged spread** | A − β·B, latest. |
| Half-Life | Screener.tsx:2706 | **Half-life (days)** | Bars for a deviation to halve (AR(1)). |
| Pts | Screener.tsx:2707 | **Overlapping days** | Bars both legs share. |
| `{MA}{n} Slope` / Curv / MA State | Screener.tsx:2713–2715 | **MA slope (bps/bar) / Slope change (bps/bar²) / Slope regime · bars since** | (already titled) |

### B8. Screener › Cointegration — `components/screener/PairsCointegrationScreener.tsx`, `lib/pairsScreenerMath.ts`

9 headers, 6 cryptic. Only BT Win% has help.

**Persistence:** the sort is saved in the workspace by key. The filters (`pairs-screener`) are keyed by key.

**Duplication:** `PAIR_SCREENER_COLUMNS` (pairsScreenerMath.ts:26–36) disagrees with the headers: "Current Z (signed)" vs "Current OLS Z", "Stability (recent p)" vs "Stability". The CSV (280) is a third set.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Coint p | PairsCointegrationScreener.tsx:551 | **Cointegration p** | Engle–Granger p over the full history. ≤ 0.05 = the spread looks stationary. |
| ADF | PairsCointegrationScreener.tsx:552 | **ADF stat** | Dickey–Fuller t on the residual. More negative = stronger reversion. |
| Half-Life (d) | PairsCointegrationScreener.tsx:553 | **Half-life (days)** | Days for a deviation to halve; ∞ = no reversion. |
| Hedge β | PairsCointegrationScreener.tsx:554 | **Hedge ratio** | Shares of B per share of A (1 in ratio mode). |
| Current OLS Z / Ratio Z | PairsCointegrationScreener.tsx:555 | **z now (residual / ratio)** | Signed z of today's spread. Sorts by \|z\|. |
| BT Win% | PairsCointegrationScreener.tsx:560 | **Backtest: trades · win %** | Real-P&L backtest of past \|z\| entries with your thresholds and costs: N · win% (avg bps). |
| Stability | PairsCointegrationScreener.tsx:568 | **Recent cointegration p** | p on the last {verifyDays} only. Green shield = both full and recent p ≤ p max. |

### B9. Pair Optimizer — `#/pair-optimizer`, `pages/PairOptimizer.tsx`, `lib/hints/pairOptimizer.ts`

**Results table** (883–898): 12–14 headers, 9 cryptic. This is the best-documented page in the group: every column has `hintTitle("pairopt-col-*")` and there is a `HintExplainer`.

**Persistence:** the sort (`pairoptimizer`) and filters (`pair-opt-results`) are keyed by key, e.g. `hit-1M`. The PresetBar captures inputs only.

⚠ **Unit bug:** the filter labels say "Half-Life (d)" and "Window (d)", but the hint itself says the units are bars at the run frequency.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Half-Life | PairOptimizer.tsx:884 | **Half-life (bars)** | Bars for a spread deviation to halve. Green < 30. |
| Hurst | PairOptimizer.tsx:885 | **Hurst (< 0.5 = reverting)** | Rescaled-range exponent. Below 0.5 mean-reverts; above 0.5 trends. |
| ADF p | PairOptimizer.tsx:886 | **Stationarity p (ADF)** | Bucketed Dickey–Fuller p. ≤ 0.05 = tradeable. |
| Window | PairOptimizer.tsx:887 | **Best z window (bars)** | The z window that scored best. |
| Buy Sigs / Sell Sigs | PairOptimizer.tsx:888–889 | **Long-A signals / Short-A signals** | Count of buy-spread / sell-spread signals in the best window. |
| Hit {h} / Band {h} | PairOptimizer.tsx:892 | **Hit target {h} % / In band {h} %** | Share of signals whose hedge return at the end of {h} reaches the target (or lands inside the band). |
| PF {h} | PairOptimizer.tsx:896 | **Profit factor {h}** | Sum of winning ÷ losing hedge returns. Above 1.5 = healthy; ∞ = no losers. |
| Score | PairOptimizer.tsx:898 | **Score (0–100)** | Composite of hit, signal count and PF, with Hurst/ADF bonuses. |

**Detail table** (1009–1016): 8 headers, 5 cryptic, no help.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Hit Rate | PairOptimizer.tsx:1010 | **% hit target** | End-of-horizon hedge return ≥ target. |
| Win Rate | PairOptimizer.tsx:1011 | **% positive** | Any positive end return. |
| Avg Ret | PairOptimizer.tsx:1012 | **Avg return** | |
| Avg Peak / Avg Trough | PairOptimizer.tsx:1014–1015 | **Avg best point / Avg worst point** | Mean best / worst interim hedge return within the horizon. |
| PF | PairOptimizer.tsx:1016 | **Profit factor** | |

### B10. Pair backtest modal — `components/PairBacktestModal.tsx`

7 headers, 2 cryptic. Filters `pair-bt-trades` are keyed by key. `TRADE_COLUMNS` says "Return %" / "MAE %", while the `<th>` says "Return" / "MAE".

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Days | PairBacktestModal.tsx:210 | **Days held** | |
| Entry z | PairBacktestModal.tsx:211 | **z at entry** | Spread z on the entry bar. |
| Return | PairBacktestModal.tsx:212 | **Trade return %** | |
| MAE | PairBacktestModal.tsx:213 | **Worst drawdown in trade %** | Maximum adverse excursion while the trade was open. |

### B11. Relative earnings — `components/PairEarningsPanel.tsx` (Event Lab › Earnings)

**Rank table** (141–149): 13 headers, 7 cryptic. react, surp and Prints have no help. Nothing is persisted.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Gap | PairEarningsPanel.tsx:143 | **Reaction gap (pp)** | Lead reaction − lag reaction. |
| Lead react / Lag react | PairEarningsPanel.tsx:144 | **Lead earnings move % / Lag earnings move %** | Each leg's earnings-reaction return. |
| Lead surp / Lag surp | PairEarningsPanel.tsx:145 | **Lead surprise % / Lag surprise %** | The Event Lab surprise measure (e.g. Street FY1 revision). |
| Tag | PairEarningsPanel.tsx:146 | **Beat/miss split** | beat/miss = lead beat and lag missed; against = the reverse. |
| Drift since | PairEarningsPanel.tsx:147 | **Lead ÷ lag since later print %** | |
| Days | PairEarningsPanel.tsx:148 | **Trading days since print** | |
| Prints | PairEarningsPanel.tsx:149 | **Report dates (lead · lag)** | |
| Validate Mean / t / Months + | PairEarningsPanel.tsx:175 | **Avg (IC or %) / t-stat / % months positive** | "Mean" holds IC on the IC rows and % on the spread rows. |

### B12. Sentiment Pairs — `#/sentiment-pairs`, `pages/SentimentPairs.tsx`

This page has stat cards, not a table: 4 labels per gap, 3 cryptic.

⚠ The testid at line 158 is derived from the title text.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| SI gap (A − B) | SentimentPairs.tsx:232 | **Short interest gap (A − B), pp** | + = A more shorted. |
| Buy% gap (A − B) | SentimentPairs.tsx:244 | **Analyst Buy% gap (A − B), pp** | + = A more loved. |
| Δ1M / Δ3M | SentimentPairs.tsx:147, 151 | **Gap chg 1M / Gap chg 3M** | Change in the gap over 1 or 3 months. |
| %ile 3Y | SentimentPairs.tsx:160 | **Gap %ile (3Y)** | |

**Group notes:**
- One "pair stats" catalog should cover Ratio, ln ratio, the z variants, Corr, Beta, R², half-life, ADF, coint p and hedge. Today the same quantities have different names on the Pairs chips, Screener pairs, Cointegration, Pair Book and Pair Ratios ("Half-Life", "Half-life", "Half-Life (d)"; "Coint p" vs "Cointegration"; "Hedge", "Hedge β", "Beta").
- Hand-rolled header helpers should move to `SortHeader`: Screener `ColHeader` (1472) and its inline th, the Cointegration th (550–568), Pair Book `th()` (126), and the PairEarnings and PairBacktest th.

## C. Valuation, Heatmap, Universe and data pages

This section leaves out `ValuationRerateResidence.tsx`, which has its own plan (`docs/vrr-column-names-plan.md`).

**Three meaning problems to fix alongside the renames:**

1. **Attribution "Total" is a simple % change, while "Multiple" and "Estimate" are log % changes** (`lib/attribution.ts:665–673`). The three numbers don't add up, and the headers don't say so.
2. **The Attribution Runs filter is labelled "Mult. share (0–1)" but filters on a 0–100 scale** (`AttributionLens.tsx:1116`).
3. **"Skew" means two different things.** On Bull/Bear it is upside ÷ downside. On the distribution cards it is statistical skewness.

### C1. Valuation Workbench › Attribution › Universe/Basket table — `components/valuation/AttributionLens.tsx` (TablePanel)

8 headers, 5 cryptic. No help.

- **Persistence:** sort is saved in the workspace by key (`ValuationWorkbench.tsx:92, 166, 187`). Filters use `persistKey:"attribution"`.
- **Duplication:** labels are written 3 times. The headers are at 1436–1443. `ATTR_TABLE_COLUMNS` (1395–1402) says "Total %" with no window. The CSV (`ValuationWorkbench.tsx:480`) is snake_case.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Total % (63d) | AttributionLens.tsx:1438 (filter :1397) | **Price move (3M)** (window filled in live) | Simple % price change over the window. |
| Multiple % | AttributionLens.tsx:1439 | **Re-rating (log %)** | ln change in the multiple over the window. Positive = the multiple expanded. |
| Estimate % | AttributionLens.tsx:1440 | **Revisions (log %)** | ln change in the consensus estimate. Positive = estimates raised. |
| Multiple Share | AttributionLens.tsx:1441 | **% from re-rating** (0–100) | \|Re-rating\| ÷ (\|Re-rating\| + \|Revisions\|). 100 = all from the multiple. |
| Direction | AttributionLens.tsx:1442 | **Drivers agree?** | "aligned" = re-rating and revisions moved the same way; "offsetting" = opposite ways. |

### C2. Attribution › Compare › Runs table — `AttributionLens.tsx:1295–1305`

11 headers, 5 cryptic. "Multiple now" and "vs 5Y" have `title=`.

- **Persistence:** filters use `persistKey:"attribution-runs"`, by key.
- **Duplication:** `RUN_TABLE_COLUMNS` (1110–1117) disagrees with the headers ("Estimates %", "Mult. share (0–1)" (wrong scale), "vs 5Y pctile").

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Total | AttributionLens.tsx:1300 | **Price move** | Simple % price change over the run's window. |
| Multiple | AttributionLens.tsx:1301 | **Re-rating (log %)** | ln change in the multiple. |
| Estimates | AttributionLens.tsx:1302 | **Revisions (log %)** | ln change in the estimate. |
| Mult. share | AttributionLens.tsx:1303 (filter :1116) | **% from re-rating** | As in C1. Also fix the filter label to the 0–100 scale. |
| vs 5Y | AttributionLens.tsx:1305 | **Richness vs 5Y** (0–100) | Percentile of today's multiple in its trailing 5Y (or the available history, per `lookbackLabel`). |

The chart picker labels "Cumulative / Rolling Total Δln(P)" (`ValuationWorkbench.tsx:941–942`) are not headers. Rename them to **Cumulative / Rolling move split (log)**.

### C3. Valuation Screener › Attribution › Screen — `components/valuation/AttributionScreenerTab.tsx` (`ascr-table`), `lib/attributionScreen.ts`

19 headers plus 7 group headers. 16 are cryptic.

- **Help:** native `title=` from `ATTR_FIELDS[i].help` (`attributionScreen.ts:32–42`).
- **Persistence:** all by key:
  - `useTableSort(...,"attr-screener")` (533)
  - filters `attr-screener` (285)
  - workspace `attribution-screener`
  - preset conditions saved as `{field: key, op, value}`, checked by `sanitizeCond` (118–127)
- **Duplication:** labels are written 4 times and have drifted. The headers are at 774–792. `SCREEN_COLUMNS` (188–206) says "Mult %", "Mult share %", "Multiple %ile", "Own fwd median %" and "All hit %". `ATTR_FIELDS.label` feeds the condition builder. The CSV (539) uses raw keys.
- **⚠ Reused names:** Mult/Est appear twice (Decomposition and vs peers), and so do Median/Hit (own and all).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Sym | AttributionScreenerTab.tsx:774 | **Ticker** | Ticker or basket. |
| Total | AttributionScreenerTab.tsx:777 | **Price move (3M)** (window filled in live) | Log % price change over the window. Equals Re-rating + Revisions. |
| Mult | AttributionScreenerTab.tsx:778 | **Re-rating** | Log % change in the multiple. |
| Est | AttributionScreenerTab.tsx:779 | **Revisions** | Log % change in the estimate. |
| M share | AttributionScreenerTab.tsx:780 | **% from re-rating** | \|Re-rating\| ÷ (\|Re-rating\| + \|Revisions\|). |
| Split | AttributionScreenerTab.tsx:781 | **Move split** | Bar: blue = multiple, amber = estimate; a dark shade = negative. |
| State | AttributionScreenerTab.tsx:782 | **Driver state** | Rev rally / Compression / Re-rate rally / De-rate selloff / Rev selloff / Mixed, at the dominance threshold. |
| Mult %ile | AttributionScreenerTab.tsx:783 | **Re-rating vs own 5Y** (0–100) | This window's re-rating ranked against its own 5Y. 100 = biggest re-rating. |
| Est %ile | AttributionScreenerTab.tsx:784 | **Revisions vs own 5Y** (0–100) | This window's revision ranked against its own 5Y. |
| Mult lvl %ile | AttributionScreenerTab.tsx:785 | **Multiple richness** (0–100) | Where today's multiple sits in its own 5Y. 100 = most expensive. |
| Mult (vs peers) | AttributionScreenerTab.tsx:786 | **Re-rating vs peers** | Re-rating minus the group-median re-rating. |
| Est (vs peers) | AttributionScreenerTab.tsx:787 | **Revisions vs peers** | Revision minus the group median. |
| Median (own) | AttributionScreenerTab.tsx:788 | **This name: median fwd 3M** | Median forward return after past dates in today's state (sampled every 5 days). |
| Hit (own) | AttributionScreenerTab.tsx:789 | **This name: % positive** | Share of those dates followed by a gain. |
| N | AttributionScreenerTab.tsx:790 | **This name: # dates** | Past dates in this state (needs 8+). |
| Median (all) | AttributionScreenerTab.tsx:791 | **All names: median fwd 3M** | Pooled across every name in scope that was in this state. |
| Hit (all) | AttributionScreenerTab.tsx:792 | **All names: % positive** | Pooled share of positive forward returns. |
| group header "This name in this state → 3M" | AttributionScreenerTab.tsx:768 | **This name in this state: next 3M** | Drop the arrow. |

### C4. Attribution Screener › Study / Breakdown / Events — same file

**Study stats** (1096–1104): 10 headers, 8 cryptic. Nothing is persisted.

**Breakdown** (1227): 4 cryptic. Sort is stored by key (`attr-screener-bd`).

**Events** (1287–1290): 3 cryptic, plus every horizon column. The CSV (977) is `tot,mult,est,…`.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| N (Study) | AttributionScreenerTab.tsx:1096 | **# events** | Trigger events with a full forward window. |
| Mean / Median (Study) | AttributionScreenerTab.tsx:1097–1098 | **Avg fwd return / Median fwd return** | Forward return after events, in the selected measure. |
| 25th–75th | AttributionScreenerTab.tsx:1099 | **Middle half (p25 / p75)** | 25th and 75th percentile forward returns. |
| Hit (Study) | AttributionScreenerTab.tsx:1100 | **% positive** | Share of events with a forward return > 0. |
| Baseline mean / Baseline hit | AttributionScreenerTab.tsx:1101–1102 | **All-days avg / All-days % positive** | Every 10th day of every name in the window (the benchmark). |
| Edge | AttributionScreenerTab.tsx:1103 | **Event − all-days** | Event mean minus baseline mean. |
| t (clustered) | AttributionScreenerTab.tsx:1104 | **t-stat (by month)** | t of the edge with events grouped by calendar month. \|t\| ≥ 2 is the bar. |
| Mean / Median / Hit / Last (Breakdown) | AttributionScreenerTab.tsx:1227 | **Avg fwd return / Median fwd return / % positive / Last event** | For this bucket. |
| Total / Mult / Est (Events) | AttributionScreenerTab.tsx:1287–1289 | **Price move (window) / Re-rating / Revisions** | At the trigger date. |
| 1M / 3M / 6M / 1Y (Events) | AttributionScreenerTab.tsx:1290 | **Fwd 1M** (etc.) | Forward return over N trading days after the trigger. |

### C5. P/D lens › Similar Setups matches — `components/valuation/PremiumDiscountLens.tsx:2734–2739`

7 headers, 6 cryptic. No help.

- **Persistence:** sort and filters are both keyed `pd-analog-matches`, by key.
- **Duplication:** `ANALOG_COLUMNS` (143–150) differs from the headers ("z-prem" uses a normal hyphen where the header has a non-breaking one; "fwd 3M %").

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| z‑prem | PremiumDiscountLens.tsx:2734 | **Premium z then** | Peer premium on that date, in σ, using only data up to that date. |
| z‑growth | PremiumDiscountLens.tsx:2735 | **Growth gap z then** | Growth differential on that date, in σ, point-in-time. |
| dist | PremiumDiscountLens.tsx:2736 | **Match distance** | Distance from today's (premium z, growth z). Lower = closer. |
| fwd 3M / 6M / 1Y | PremiumDiscountLens.tsx:2737–2739 | **Fwd 3M / 6M / 1Y vs comp (pp)** | Target return minus the comparison's over 63 / 126 / 252 trading days. |

Not headers, but cryptic: the stat cards "Premium ↔ Growth corr" and "Prem÷Δg ↔ A/B corr" (2541–2542).

### C6. P/D verdict track record — `PremiumDiscountLens.tsx:3339–3341` (`pd-bt-table`)

4 headers, 3 cryptic. There is only a footnote. ⚠ "hit rate" means fwd > 0 on the Attractive and Neutral rows but fwd < 0 on the Expensive row.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| n | PremiumDiscountLens.tsx:3339 | **# samples** | Verdict dates (every 5 trading days, no lookahead) with a full 1Y forward window. |
| median fwd 1Y rel return | PremiumDiscountLens.tsx:3340 | **Median fwd 1Y vs comp (pp)** | Median 252-day subject − comparison return after each verdict. |
| hit rate | PremiumDiscountLens.tsx:3341 | **% called right** | Attractive: % with fwd > 0. Expensive: % with fwd < 0. Neutral: % positive. Compare with Neutral, because verdicts lean long. |

### C7. Valuation Screener › Premium ÷ Discount — `components/valuation/PremiumDiscountScreenerTab.tsx:461–472`, `lib/pdScreenEngine.ts:66–80`

14 headers, 8 cryptic. No header help.

- **Persistence:** `sortState {key,dir}` is saved in presets and workspaces. Filters use `pd-screener`. Both by key.
- **Duplication:** `PD_COLUMNS` differs from the headers ("Growth Δ (pp)" vs "Growth Δ").

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Score | PremiumDiscountScreenerTab.tsx:465 | **Verdict score** (−2…+2) | ±1 if the premium is in the bottom/top quarter of what history paid at similar growth, then ±1 the same way for growth given the premium. +2 = cheapest. |
| Prem % | PremiumDiscountScreenerTab.tsx:466 | **Premium to peers** | Multiple vs the peer median, %. + = rich. *Needs check:* sign for yield metrics. |
| Prem gap | PremiumDiscountScreenerTab.tsx:467 | **Premium vs fair (pp)** | Today's premium minus the median premium history paid at similar growth. |
| Prem pct | PremiumDiscountScreenerTab.tsx:468 | **Premium rank at this growth** (0–100) | ≤ 25 = cheap. |
| Growth Δ | PremiumDiscountScreenerTab.tsx:469 | **Growth vs peers (pp)** | Growth minus the peer-median growth. |
| Growth gap | PremiumDiscountScreenerTab.tsx:470 | **Growth vs fair (pp)** | Today's growth gap minus the median seen at a similar premium. |
| Growth pct | PremiumDiscountScreenerTab.tsx:471 | **Growth rank at this premium** (0–100) | ≥ 75 = good. |
| n | PremiumDiscountScreenerTab.tsx:472 | **# history points** | The smaller of the two history samples (needs 20+). |

### C8. Attribution › Compare › Valuation view — `components/AttributionCompare.tsx:785–791`

10 headers, 6 cryptic.

- **Persistence:** filters use `attribution-compare`, by key. Sort is not persisted.
- **⚠ The header can be wrong:** "5Y" is hard-coded, but the data falls back to "since YYYY" when history is short (`lookbackLabel`, `AttributionValuation.tsx:72`).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| 5Y avg | AttributionCompare.tsx:785 | **Hist. avg** (5Y or since YYYY) | Average multiple over the trailing 5Y or the available history. |
| Pctile | AttributionCompare.tsx:787 | **Richness** (0–100) | Percentile of today's multiple in that history. 100 = most expensive. |
| 5Y range | AttributionCompare.tsx:788 | **5Y range** (keep; add hover) | Bar: min–max; tick = average; shaded = ±1σ; dot = now. |
| Since 63d | AttributionCompare.tsx:789 | **Multiple then → now** | Multiple at the window start, then today. |
| Mult Δ 63d | AttributionCompare.tsx:790 | **Re-rating (3M)** | ln % change in the multiple over the window. |
| Read | AttributionCompare.tsx:791 | **Rich / cheap** | z ≥ 2 very rich, ≥ 1 rich, ≤ −1 cheap, ≤ −2 very cheap. |

### C9. Attribution verdict backtest modal — `components/AttributionBacktestModal.tsx:167–169`

⚠ This t-stat is unclustered (`lib/attributionBacktest.ts:108`), while the Screener's t is clustered by month.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| fwd {h}{unit} — med · hit · t | AttributionBacktestModal.tsx:169 | **Fwd {h}: median (vs all) · % up · t** (better: 3 columns per horizon) | Median forward return in this state with the edge vs the all-sample median in brackets, then % > 0, then a plain t. |
| Samples | AttributionBacktestModal.tsx:167 | **# samples** | Dates classified into this state. |

### C10. Bull / Bear lens anchor table — `components/valuation/BullBearLens.tsx:321–323`

11 headers, 8 cryptic. There is no header help; a `HintExplainer bb-anchors` sits in the toolbar.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Used | BullBearLens.tsx:321 | **In blend?** | ✓ = this anchor is part of the blended range. |
| Bear / Mid / Bull | BullBearLens.tsx:321 | **Bear P/FFO / Mid P/FFO / Bull P/FFO** | This anchor's low-band percentile (per the Band control) / median / high-band multiple. |
| Bear $ / Bull $ | BullBearLens.tsx:322 | **Bear price / Bull price** | Multiple × today's consensus estimate (estimate held flat). |
| ↓ / ↑ | BullBearLens.tsx:322 | **Down to bear / Up to bull** | % price move to this anchor's bear / bull. |
| Yours at | BullBearLens.tsx:323 | **Your P/FFO %ile** | Share of this anchor's outcomes below your target multiple. |
| n | BullBearLens.tsx:323 | **Sample size** | Observations behind the anchor (windows / days / peers / weeks, by anchor). |

### C11. Valuation Screener › Bull / Bear — `components/valuation/BullBearScreenerTab.tsx:397–414`

22 headers, 12 cryptic. Some headers have native `title=`.

- **Persistence:** sort is in workspace state. Filters use `bullbear-screener`, saved in presets as `colFilters`. Both by key.
- **Duplication:** labels are written 3 times, in the `Th` calls, `BBS_COLUMNS` (63–80) and the CSV (331). They have drifted: "Agree" vs "Spread %", "Yours" vs "Your P/FFO".

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| P/FFO | BullBearScreenerTab.tsx:400 | **P/FFO {FY1/FY2/LTM}** (filled in live) | Today's P/FFO on the period picked in the toolbar. |
| Pctile | BullBearScreenerTab.tsx:401 | **Richness vs own hist.** (0–100) | Percentile of today's P/FFO in its own history. |
| Bear / Mid / Bull | BullBearScreenerTab.tsx:402–404 | **Bear P/FFO / Mid P/FFO / Bull P/FFO** | Blended multiples across the anchors used (bear widened ×1.5 by default). |
| ↓ Bear | BullBearScreenerTab.tsx:405 | **Downside to bear** | % price move to the blended bear (negative). |
| ↑ Bull | BullBearScreenerTab.tsx:406 | **Upside to bull** | % price move to the blended bull. |
| Skew | BullBearScreenerTab.tsx:407 | **Up ÷ down** | Upside ÷ \|downside\| (downside floored at 2%). ≥1.5 green, ≤0.67 red. No 12M predictive power (IC −0.04). |
| Bear $ / Bull $ | BullBearScreenerTab.tsx:408–409 | **Bear price / Bull price** | Multiple × consensus estimate. |
| Agree | BullBearScreenerTab.tsx:410 | **Anchor spread %** | How far apart the anchors' mids are, as % of today's multiple. Above 25% = they disagree. *The current name reads backwards.* |
| Used | BullBearScreenerTab.tsx:411 | **Anchors used (of 4)** | Anchors in the blend. |
| Own history / Peer-relative / Growth-justified / Rates | BullBearScreenerTab.tsx:412 | **Own-history range / Peer range / Growth range / Rates range** | That anchor's bear–bull P/FFO; ✗ = not in the blend. |
| Yours | BullBearScreenerTab.tsx:413 | **Your P/FFO** | Your target multiple (set in the Workbench lens). |
| Yours % | BullBearScreenerTab.tsx:414 | **Move to your P/FFO** | % price move from today's multiple to your target. |
| n (Validate) | BullBearScreenerTab.tsx:151, 158 | **Observations** | (name, rebalance) samples with a realised outcome. |
| Below / Inside / Above (lo%) | BullBearScreenerTab.tsx:151, 158 | **Below bear / Inside range / Above bull (target x%)** | Share of realised re-rates in each zone. |
| row "IC (mean, t)" | BullBearScreenerTab.tsx:110 | **Rank corr. (mean, t)** | Cross-sectional rank correlation with forward returns, Newey–West t. |

### C12. DistributionViews — `components/valuation/DistributionViews.tsx` (shared by Re-rate + Residence and Pairs › Compare)

This component has no `<table>`. It shows 12 inline stat labels, 9 of them cryptic. Reuse the vrrColumns wording.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| n= | DistributionViews.tsx:201, 239 | **n obs.** | Number of observations. |
| μ= | DistributionViews.tsx:210, 249 | **Avg** | Mean. |
| σ= / Ann.σ= | DistributionViews.tsx:211, 250 | **Std dev / Ann. vol** | Std dev of the level / annualised vol of daily log changes. |
| pct= | DistributionViews.tsx:213, 252, 509 | **Richness** | Percentile of the current value in its own history. |
| skew= | DistributionViews.tsx:176 | **Skew** | Below 0 = more big down days. |
| exKurt= | DistributionViews.tsx:177 | **Fat tails** | Excess kurtosis; 0 = normal. |
| VaR5= | DistributionViews.tsx:178 | **Bad day 5%** | 1-in-20 worst daily change. |
| CVaR5= | DistributionViews.tsx:179 | **Avg bad day** | Mean of the days worse than "Bad day 5%". |
| Weakest (z↓) / Strongest (z↑) | DistributionViews.tsx:302–303 | **Weakest by z / Strongest by z** | Lowest / highest z vs own history. |
| †cal? | DistributionViews.tsx:238 | **Mixed calendars** | Cross-calendar pair; the tail stats are unreliable. |

### C13. Heatmap › Metrics table — `#/heatmap`, `pages/Heatmap.tsx`, `lib/heatmapEngine.ts:29–60`

33 headers: 6 fixed and 27 built-in metric columns, plus user-added ones. 24 are cryptic.

- **Help:** only `title={col.label}`, which is the long name, not a definition.
- **Persistence:** sort is saved by key in workspace and presets. Filters use `heatmap`, by key.
- **⚠ Caveat:** user-added columns are saved as **whole objects including `label`/`short`**. That happens in localStorage `reit-viz:heatmap:extra-cols-v1` (:108), in workspaces/presets, and in the Reported KPIs template (:81–88). Built-in renames are safe, but any new `header`/`help` field needs a fallback to `short` for saved user columns.
- **The header ignores the display mode:** in z or %ile mode it still reads "P/FFO". Only the CSV adds " (Z vs Peers)".

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Conv | Heatmap.tsx:1443 (filter :183) | **Cheapness score (z)** | Mean cheap-side z across P/FFO, P/AFFO, P/E, EV/EBITDA, FFO yield, div yield and cap rate (yields flipped), vs peers or history. Above 0 = cheap. Needs 2+ metrics. |
| Course | Heatmap.tsx:1451 | **Seasonal: on track?** | Strongest live seasonal window on the side conviction favours: share of past years that finished the window's way. |
| Rest | Heatmap.tsx:1459 | **Seasonal: rest of window** (avg %) | Average return over the rest of that window in those years. |
| P/FFO, P/AFFO, P/E | heatmapEngine.ts:30–32 | **P/FFO FY2, P/AFFO FY2, P/E FY2** | FY2 multiple; lower = cheaper (green). Ambiguous next to the LTM versions without the period. |
| EV/EB | heatmapEngine.ts:33 | **EV/EBITDA FY2** | Enterprise value ÷ FY2 EBITDA. |
| FFO Yld | heatmapEngine.ts:34 | **FFO yield FY2** | FY2 FFO ÷ price; higher = cheaper. |
| FFO Gr1 / FFO Gr2 | heatmapEngine.ts:36–37 | **FFO growth FY1 / FY2** | Consensus FFO growth. |
| vs 52H | heatmapEngine.ts:38 | **% below 52w high** | % off the 52-week high (0 = at the high). |
| SI% | heatmapEngine.ts:40 | **Short int. % float** | Short interest % of float; lower = green. |
| SIΔRpt | heatmapEngine.ts:41 | **SI chg, last report (pp)** | Change vs the prior exchange report. *Needs check:* unit (dataService:431). |
| SIΔ1M / SIΔ3M | heatmapEngine.ts:42–43 | **SI chg ~1M / ~3M (pp)** | Change over 2 / 6 reports. |
| Buy% | heatmapEngine.ts:44 | **% Buy ratings** | Share of analysts rating Buy (metric "Bull%"). |
| P/FFO L / P/AFFO L / P/E L / EV/EB L | heatmapEngine.ts:46–49 | **P/FFO LTM / P/AFFO LTM / P/E LTM / EV/EBITDA LTM** | Trailing-12-month multiple. |
| AFFO Yld | heatmapEngine.ts:51 | **AFFO yield FY2** | FY2 AFFO ÷ price. |
| FFO Y L / AFFO Y L | heatmapEngine.ts:52–53 | **FFO yield LTM / AFFO yield LTM** | LTM FFO (AFFO) ÷ price. |
| AFFO Gr1/Gr2, EPS Gr1/Gr2 | heatmapEngine.ts:55–58 | **AFFO growth FY1/FY2, EPS growth FY1/FY2** | Consensus growth. |
| Cap Rate | heatmapEngine.ts:60 | **Implied cap rate** | NOI ÷ implied real-estate value; higher = cheaper. |
| Div Yld / 1M Chg (borderline) | heatmapEngine.ts:35, 39 | **Div yield / 1M price %** | |
| ↓g / ↑g (button) | Heatmap.tsx:1478 | **Low = green / High = green** | Flips the colour orientation. |
| A \ B (Pair Matrix) | Heatmap.tsx:1221 (CSV :709, 714) | **Row ÷ column** | Cell = row ticker ÷ column ticker, as a ratio, z or percentile per the display mode. |
| HL (dislocations list) | Heatmap.tsx:1258–1322 | **Half-life** | |

### C14. Liquidity Capacity — `#/liquidity-capacity`, `pages/LiquidityCapacity.tsx`

**Names** table: 12 headers, 7 cryptic. **Pairs** table: 10 headers, 8 cryptic. Every numeric header has a `title=`.

- **Persistence:** sort keys `liqcap` / `liqcap-pairs` and filter keys `liquidity-names` / `liquidity-pairs`, all by key. The CSVs are snake_case (657, 701).
- **⚠ Same name, different meaning:** "Bucket" and "Exit days" mean different things on Names vs Pairs.
- **Bugs:** P25 ADV has a filter definition but no button, and Max pos $ can't be sorted.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Bucket (Names) | LiquidityCapacity.tsx:1023 | **Size tier** | Largest sizing tier the name's ADV clears. |
| Median ADV | LiquidityCapacity.tsx:1025 | **Median $ ADV 3M ($M)** | 3-month median daily $ volume (resists spikes). |
| Mean ADV | LiquidityCapacity.tsx:1026 | **Mean $ ADV 3M ($M)** | Mean daily $ volume. |
| P25 ADV | LiquidityCapacity.tsx:1027 | **Quiet-day $ ADV ($M)** | 25th-percentile daily $ volume. |
| Max pos % | LiquidityCapacity.tsx:1028 | **Max position % AUM** | Largest position this ADV supports at your build/exit settings. |
| Max pos $ | LiquidityCapacity.tsx:1029 | **Max position ($M)** | Same, in dollars. |
| Exit days (Names) | LiquidityCapacity.tsx:1030 | **Days to exit** | Days to fully exit at the tier size and exit participation. |
| Bucket (Pairs) | LiquidityCapacity.tsx:1083 | **Size tier (worse leg)** | Tier cleared by the less liquid leg. |
| ADV A / ADV B | LiquidityCapacity.tsx:1084–1085 | **Larger leg $ ADV / Smaller leg $ ADV ($M)** | After the stress haircut. |
| ADV ratio | LiquidityCapacity.tsx:1086 | **Liquidity match %** | Smaller ÷ larger leg ADV; 100% = matched. |
| Corr 63d | LiquidityCapacity.tsx:1087 | **Return corr 3M** | Pearson correlation of daily returns over 63 sessions. |
| Spread z | LiquidityCapacity.tsx:1088 | **Ratio z 3M** | z of the A/B ratio vs its last 63 sessions; + = A rich. |
| Pair max % / Pair max $ | LiquidityCapacity.tsx:1089–1090 | **Max size per leg (% AUM / $M)** | Equal legs; the smaller leg's max binds. |
| Exit days (Pairs) | LiquidityCapacity.tsx:1091 | **Days to exit (slower leg)** | |

### C15. Universe › Workbook — `#/universe`, `pages/Universe.tsx`

11–13 headers, 3 to fix. Only the two $ ADV headers have a title.

- **Persistence:** `useWorkspaceTab` sort and `universe` filters, by key. There is **no** column picker, hidden set or order state.
- **Implementation:** a local `SortableHeader` (331) with no title slot. The headers differ from `universeFilterColumns` (254–262).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Reported | Universe.tsx:795 (filter :261) | **Last report** | Date of the latest actual earnings report (FMP, refreshed every 6h). |
| $ ADV (90d) | Universe.tsx:774 (filter :259) | **$ ADV 90d** (one spelling) | Average daily $ volume over 90 days (Yahoo); italic "~" = static estimate. |
| $ ADV (30d) | Universe.tsx:792 | **$ ADV 30d** | The same over 30 days. |

### C16. Universe › Global — `pages/GlobalUniverseExplorer.tsx`

13 fixed headers plus 4–6 classification columns. 9 are cryptic, and none has header help.

- **Implementation:** a local `ColHeader` (387) with no title slot.
- **Persistence:** `useWorkspaceTab("global-universe")` sort and filters, by key.
- **Duplication:** `LABELS` (64–69) feeds the filters, but the headers re-type the same strings (643–653). The CSV uses raw keys. In FactSet mode the classification spellings differ from Workbook (`tax.label()`).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Exch | GlobalUniverseExplorer.tsx:643 | **Exchange** | Listing exchange. |
| Px | GlobalUniverseExplorer.tsx:645 | **Price** | Last price. *Needs check:* USD or local currency. |
| Sales | GlobalUniverseExplorer.tsx:647 | **Sales ($M)** | Revenue in $M. *Needs check:* period, probably LTM (`scripts/build-global-universe.cjs`). |
| ADV (M sh) | GlobalUniverseExplorer.tsx:648 | **Avg daily vol (M shares)** | *Needs check:* window. |
| $ ADV | GlobalUniverseExplorer.tsx:649 | **$ ADV ($M)** | Price × ADV; a static snapshot, unlike Workbook. *Needs check:* window. |
| P/E Fy2 | GlobalUniverseExplorer.tsx:650 | **P/E FY2** | Casing fix. |
| Next Earn | GlobalUniverseExplorer.tsx:651 | **Next earnings** | FMP date. ✓ = confirmed; italic "est" = projected. |
| Days | GlobalUniverseExplorer.tsx:652 | **Days to earnings** | Calendar days to the next earnings date (red ≤ 2, amber ≤ 7). |
| Reported | GlobalUniverseExplorer.tsx:653 | **Last report** | Shared hint with Workbook. |

### C17. Basket and data panels

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Basis | BasketWeightsPanel.tsx:226 | **Weighted on** | What the weight was set from at reset: market cap $, price $, daily σ (inverse vol) or 1/N. |
| Set | BasketWeightsPanel.tsx:228 | **Weight at reset (%)** | Weight at the last rebalance. |
| Now | BasketWeightsPanel.tsx:229 | **Weight now (%)** | Current weight after price drift. |
| Drift | BasketWeightsPanel.tsx:230 | **Drift since reset (pp)** | Weight now − weight at reset. |
| w·value / w·(1/value) / Adds | BasketMetricInspector.tsx:570–575 (filter :194) | **Contribution** (mode goes in the hover) | This name's share of the basket figure: weight × value, weight × 1/value (harmonic), or the raw value (sum). |
| Value | BasketMetricInspector.tsx:565 | **Value ({metric})** | The metric value on the as-of date. |
| Dates | DataManager.tsx:1683 | **# dates** | Dated rows stored for this ticker in this workbook. |
| Metrics | DataManager.tsx:1684 | **# metrics** | Metric series stored. |
| Size | DataManager.tsx:1685 | **File size** | Shown as B/KB/MB; the filter takes bytes. |
| 25th % / 75th % (stat rows) | DataExplorer.tsx:107–108 | **25th pctile / 75th pctile** | Over the stats lookback. |
| %ile (stat row) | DataExplorer.tsx:115 | **Pctile now** | Percentile rank (0–100) of the latest value in the lookback. |

Pages with no tables: Dashboard, UniverseHub, Baskets and ValuationScreener (a shell).

Data Explorer: pinned and visible metrics are saved by **metric name**, not header label. That is safe.

**Section notes.** Extend the existing lib field definitions rather than adding new files:
- `ATTR_FIELDS` (lib/attributionScreen.ts)
- `PD_COLUMNS` (lib/pdScreenEngine.ts)
- `lib/heatmapEngine.ts` columns
- `ANCHOR_LABELS` (lib/bullBearMultiple.ts)
- `ATTR_TABLE_COLUMNS` / `RUN_TABLE_COLUMNS`

Local header helpers to migrate to `SortHeader`:
- AttributionLens `SortableHeader` (1408) and `runHead` (1275)
- Universe `SortableHeader` (331)
- Global `ColHeader` (387)
- BullBearScreener `Th` (314)
- the P/D screener `SortTh`
- AttributionCompare `th()`
- Heatmap's raw `<th>`

## D. Event Lab, Performance, Seasonality, Sigma, Earnings and Sentiment

**Persistence:** no state in this group is keyed by a header label. Two caveats:

1. In PerfFamily, **the column key and the label are the same string** (`"1W"`, `"Jan"`, `"Q1"`). Change only the label argument of `colHeader(col, label)`, never `col`.
2. The events-view CSV uses label strings as column keys (`PerfFamily.tsx:1658`). This is CSV-only.

`verify-full-crawl.mjs:90` flags duplicate header text inside one table. The renames below remove the existing duplicates (CourseStudy, the Validate "t" columns, Regimes Validate).

These pages have no tables: EventLab shell, EarningsCalendar (month grid) and Sentiment shell.

### D1. Performance › Periods / Quarterly / Monthly / Events main grid — `#/performance`, `pages/eventlab/PerfFamily.tsx`

`colHeader` is at :1723. The table is at ~2256–2297.

There are up to 6 / 4 / 12 / 9 cryptic headers (Periods / Quarterly / Monthly / Events). **No header names the statistic picked in the toggle.** End/Max/Min, Avg/Median/Win/vs Subind/Hit and the others appear only on the toggle buttons.

**Help:** only Path has `title=`.

**Persistence:**
- `cfMain` (`perf-main`) and the workspace sortKey.
- Keys are `1W…12M`, `custom`, `Q1…Q4`, `Jan…Dec`, `yearsOfData`, `eventCount`, `w_<n>`.

**Duplication:** the labels live in 3 places, and they disagree:
- the header (2271–2296);
- the filter labels (911–932), e.g. "1M Max %", "Jan Median vs Subind %";
- the CSV (1630–1658).

Quarterly also has two label maps, `QUARTER_STAT_LABEL` and `QUARTER_STAT_SHORT` (125–126).

**Fix:** give `colHeader` a `statWord` argument.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| 1W … 12M (stat = Max) | PerfFamily.tsx:2271 | **1M high %** (etc.) | Highest point touched during the period, vs the period start. |
| 1W … 12M (stat = Min) | PerfFamily.tsx:2271 | **1M low %** | Lowest point touched vs the start: the worst drawdown. |
| 1W … 12M (stat = End) | PerfFamily.tsx:2271 | **1M %** (keep) | Trailing return over the period. |
| Custom | PerfFamily.tsx:2272 | **Custom range %** (+ high/low) | Return from the custom start date to the end date. |
| Rel Q1…Q4 | PerfFamily.tsx:2277 | **Q1 vs subind** | Avg quarter return minus the subindustry peer mean (self excluded, 2+ peers). Above 0 = seasonal alpha. |
| Med Rel Q1…Q4 | PerfFamily.tsx:2277 | **Q1 vs subind (median yr)** | Median year of (quarter return − peer mean). |
| Avg Q1 / Med Q1 | PerfFamily.tsx:2277 | **Q1 avg % / Q1 median %** | Average / median return in that quarter across years. |
| Jan…Dec (Avg) | PerfFamily.tsx:2282 | **Jan avg %** | Avg return in that month across years. |
| Jan…Dec (Median) | PerfFamily.tsx:2282 | **Jan median %** | Median year's return in that month. |
| Jan…Dec (Win) | PerfFamily.tsx:2282 | **Jan % yrs up** | Share of years the month closed positive. |
| Jan…Dec (vs Subind) | PerfFamily.tsx:2282 | **Jan vs subind** | Avg month return minus the same-month peer mean. |
| Jan…Dec (Median vs Subind) | PerfFamily.tsx:2282 | **Jan vs subind (median yr)** | Median year of (month return − peer mean). |
| Jan…Dec (Hit ≥X%) | PerfFamily.tsx:2282 | **Jan % yrs touched +X%** | Share of years the month touched +X% at any point (vs the prior month-end). |
| −1M −2W −1W −1D +1D … +3M | PerfFamily.tsx:2292, 2296 (`EVENT_WINDOW_LABELS`, lib/dataService.ts:2696) | **Avg 1M before / Avg 1D after …** | Return over that window before/after the event: avg / median / % positive across events. |

### D2. Performance › Upcoming Windows — `PerfFamily.tsx:587–603` (`sortableTh` :459)

15 headers, 10 cryptic. Only Path has help.

**Persistence:** `cfUp` (`perf-upcoming`) and the workspace `sortKey`.

**Duplication:** the filter labels (363–376) are long sentences that differ from the headers. The CSV (1659) uses "Avg Return %", "Win Rate %" and similar.

The same stat set recurs on Seasonal Patterns (D3) and Seasonal Rank (D6). **One catalog in `lib/seasonalWindows.ts` fixes 4 tables, 4 filter sets and 3 CSVs.**

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Dir | PerfFamily.tsx:593 | **Direction** | Bullish window (average > 0) or bearish (average < 0). |
| Starts | PerfFamily.tsx:595 | **Starts in (days)** | Calendar days until the window opens. ≤ 0 = already started. |
| Now | PerfFamily.tsx:596 | **Return so far** | Live windows only: return from the window start to the last close. |
| Course | PerfFamily.tsx:597 | **Seasonal: on track?** | Of past years on the same side by the same day, the share that finished the pattern's way. ↺ = against, ✓ = on track. |
| Rest | PerfFamily.tsx:598 | **Rest of window** (avg %) | Average return over the rest of the window in those years. |
| Avg | PerfFamily.tsx:599 | **Avg window %** | Average return over the window across years. |
| Med | PerfFamily.tsx:600 | **Median window %** | Median year's return over the window. |
| Win% | PerfFamily.tsx:601 | **% yrs right way** | Bullish: % of years up. Bearish: % of years down. |
| N | PerfFamily.tsx:602 | **Years tested** | Years the window was measured. |
| t-stat | PerfFamily.tsx:603 | **t-stat** (keep; add hover) | Average ÷ its standard error. \|t\| ≥ 2 is the usual bar; aim higher when many windows were tested. |

### D3. Performance › Seasonal Patterns › Top Bullish / Bearish — `pages/eventlab/SeasonalSections.tsx:582–594`

13 headers, 8 cryptic. Every header has `title=`.

**Persistence:** `perf-seasonal`, `-bull` and `-bear`, keyed by the `SEASONAL_WINDOW_COLUMNS` keys. They are also saved in presets and the alert spec by key.

**Duplication:** filter labels are in `lib/seasonalWindows.ts:78–89`, rank-by labels at 174–177, and `winTitle` at :412.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Yrs | SeasonalSections.tsx:584 | **Years of data** | Years of price history for the name. |
| Avg / Med | SeasonalSections.tsx:588–589 | **Avg window % / Median window %** | As in D2. |
| Win% | SeasonalSections.tsx:590 | **% yrs right way** | Bullish: % up. Bearish: % down (the short's hit rate). |
| N | SeasonalSections.tsx:591 | **Years tested** | |
| t-stat | SeasonalSections.tsx:592 | **t-stat** (keep) | |
| Course / Rest | SeasonalSections.tsx:593–594 | **Seasonal: on track? / Rest of window** | As in D2. |

### D4. Group calls — `components/seasonal/SeasonalGroupCalls.tsx` and `components/perf/PerfGroupCalls.tsx`

`PerfGroupCalls` has 5 mounts: PerfFamily :2115, :2181, :2205, :2229 and RegimesSection :413.

SeasonalGroupCalls has 13 + 4 headers, 10 cryptic. PerfGroupCalls has 11 + 4 headers, 9 cryptic. Neither has header help; the explainers `sgc-explain` and `pgc-explain` define Call/Lean. Nothing is persisted. Both CSVs use their own names.

**Fix:** one shared `groupCallsColumns` catalog for both components.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Windows (seasonal) | SeasonalGroupCalls.tsx:357 | **Window type** | What kind of window voted: vs rest of scope, pair windows, or plain price windows. |
| Status | SeasonalGroupCalls.tsx:357; PerfGroupCalls.tsx:213 | **Call / lean** | Call = q ≤ 0.10 after the permutation test and Benjamini–Hochberg. Lean = p ≤ 0.10 only (could be chance). |
| Favour | SeasonalGroupCalls.tsx:358 | **Bullish vote share** | Weighted share of the group's votes that are bullish (weight = \|t\| capped at 4). |
| Pool (seasonal) | SeasonalGroupCalls.tsx:358 | **Scope bullish share** | The same share for every name in scope. A call needs the group clearly away from this. |
| Mean (perf) | PerfGroupCalls.tsx:213 | **Group avg score** | Mean of the members' scores for this view (relative to scope; winsorised p5/p95). |
| Pool (perf) | PerfGroupCalls.tsx:213 | **Scope avg score** | Mean score of every scored name in scope. |
| Names | SeasonalGroupCalls.tsx:358; PerfGroupCalls.tsx:214 | **Voting / members** (perf: **Scored / members**) | Names with a vote or score ÷ group size. A call needs 3+. |
| On side (perf) | PerfGroupCalls.tsx:214 | **% on call's side** | Share of scored members on the call's side of the pool (60%+ needed). |
| Counter | SeasonalGroupCalls.tsx:358 | **Counter-groups** | Pair windows: how many other groups this group's pairs were measured against. |
| Period | SeasonalGroupCalls.tsx:359 | **Period (days)** | When the voting windows run, in days from today. |
| Range (bear · mid · bull) | SeasonalGroupCalls.tsx:359; PerfGroupCalls.tsx:214 | **Past range (p20 · med · p80)** | The group's equal-weight excess return over this period in past years, ends widened per the Widen settings. |
| p | SeasonalGroupCalls.tsx:359; PerfGroupCalls.tsx:214 | **p (chance)** | Two-sided permutation p: how often a random same-size group is this one-sided. |
| q | SeasonalGroupCalls.tsx:359; PerfGroupCalls.tsx:214 | **q (after correction)** | Benjamini–Hochberg-adjusted p. ≤ 0.10 = call. |
| Real (n · hit · mean) | SeasonalGroupCalls.tsx:128; PerfGroupCalls.tsx:41 | **Past calls: count · % right · avg** | Walk-forward calls: how many, the share that came true, and the mean signed outcome. |

### D5. Path panels — `pages/eventlab/SeasonalPathPanel.tsx:252–256`, `pages/eventlab/PathPanel.tsx:132`

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Right side | SeasonalPathPanel.tsx:254 | **% days right side** | Share of the window's days on the pattern's side. |
| Worst / Best | SeasonalPathPanel.tsx:255–256 | **Worst point % / Best point %** | Worst running return against the pattern / best with it. |
| End | PathPanel.tsx:132 | **Final %** | Return at the end of the instance. |
| Low / High | PathPanel.tsx:132 | **Lowest % / Highest %** | Lowest / highest running return during the instance. |

### D6. Performance › Seasonal Rank — `pages/eventlab/SeasonalRankSection.tsx`

**Windows tab** (293–295, `wth` :274): 14 headers, 11 cryptic.
- **Help:** there is no title on Avg, Med, t or N.
- **Persistence:** `perf-seasonal-rank-windows`, keyed by `W_FILTER_COLS`.
- **Duplication:** the filter labels (189–201) differ from the headers, e.g. "Days until start (0 = live)" vs "When". The CSV (265) is snake_case.

**Forecast tab** (656–670): 15 headers, 10 cryptic.
- **Persistence:** `perf-seasonal-rank`.
- **Duplication:** the filter labels (503–516) differ from the headers. The `srk-score` hint duplicates the Score title.

**Validate** (789) and **Course study** (`CourseStudyPanel.tsx:128–131`) are covered in the table below.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| # | SeasonalRankSection.tsx:293 | **Rank** | Order by the rank-by stat. |
| When | SeasonalRankSection.tsx:293 | **Starts in (days)** | Days until the window starts. 0 = live now. |
| Avg / Med / Win / t / N | SeasonalRankSection.tsx:294 | **Avg window % / Median window % / % yrs right way / t-stat / Years tested** | As in D2. |
| Now / Course / Rest | SeasonalRankSection.tsx:295 | **Return so far / Seasonal: on track? / Rest of window** | As in D2. |
| #W | SeasonalRankSection.tsx:295 | **Qualifying windows** | How many windows this name has on this side. |
| Score (forecast) | SeasonalRankSection.tsx:660 | **Seasonal score** | Shrunk t-stat of the next span's return in prior years (excess vs peers when that is on). Higher = stronger tailwind. |
| Exp. % / Exp. (adj.) | SeasonalRankSection.tsx:661 | **Expected (span) % / Expected vs peers %** | Avg prior-years value of the score basis over the next span. |
| Raw avg % | SeasonalRankSection.tsx:662 | **Own avg (span) %** | The name's own average return over the span, before peers. |
| Median % / Win % | SeasonalRankSection.tsx:663–664 | **Median (span) % / % yrs right way** | |
| t | SeasonalRankSection.tsx:665 | **t-stat (unshrunk)** | *Needs check:* t of the basis before shrinkage. |
| Live | SeasonalRankSection.tsx:667 | **Live windows (net)** | Seasonal Patterns windows open on the as-of date: + bull / − bear, net. |
| Next ≤14d | SeasonalRankSection.tsx:668 | **Starting ≤14d (net)** | Windows starting within 14 days, net. *Needs check:* 14 is hard-coded while the Windows tab has a "soon days" setting. |
| Course / Rest (forecast) | SeasonalRankSection.tsx:669–670 | **Seasonal: on track? / Rest of window** | For the strongest live window on the forecast's side. |
| IC {h} (Validate) | SeasonalRankSection.tsx:789 | **Rank corr {h}** | Avg Spearman of score vs next-{h} return across rebalances. |
| t (Validate, once per horizon) | SeasonalRankSection.tsx:789 | **Rank corr t {h}** | t of that correlation. *Today it is a duplicate header.* |
| IC>0 | SeasonalRankSection.tsx:789 | **% dates corr > 0 {h}** | |
| Q1−Q5 {h} | SeasonalRankSection.tsx:789 | **Top − bottom fifth {h}** | Top-scored fifth minus bottom fifth, per rebalance. |
| Window · check-in | CourseStudyPanel.tsx:128 | **Window · checked at** | The window and the point (e.g. halfway) where we check if it is on track. |
| N / Finished / Placebo (against) | CourseStudyPanel.tsx:129 | **Windows (against) / % finished right way / Random windows %** | Windows against the pattern at check-in; the share that still finished its way; the same share for random windows (chance level). *Today these are duplicate headers.* |
| Rest / placebo | CourseStudyPanel.tsx:129 | **Rest of window vs random** | Rest-of-window return in the pattern's direction / the same for random windows. |
| N / Finished / Placebo (on track) | CourseStudyPanel.tsx:130 | **Windows (on track) / % finished (on track) / Random % (on track)** | |
| Finished / placebo (All) | CourseStudyPanel.tsx:131 | **% finished vs random (all)** | |

### D7. Performance › Regimes — `pages/eventlab/RegimesSection.tsx` (`th` :321)

The tables are the main grid (during / after / cross), Rank (8), Validate (7), plus the matrix and sensitivity corners. Cryptic counts: during 9/16, after 8/15, Rank 5/8, Validate 6/7.

**Help:** `title=` comes from `TITLE` (96–104).

⚠ **Wrong hover:** in after-mode, Win % reuses the "21-day blocks" title, but the field (`a{s}h{H}Win`, shared/macroRegimes.ts:682) is the share of state *starts* with a positive forward return.

**Persistence:** `perf-regimes`. The sort is local, keyed `c<k><stat>`.

**Duplication:** the CSV (383) gives "Rising Avg", "Rising AvgRel". Validate has two "t" headers.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Ann % | RegimesSection.tsx:95 | **Annualised %** | Annualised return on days that started in this state (vs subind: mean daily excess × 252). |
| Avg 1M / Med 1M | RegimesSection.tsx:95 | **Avg month in state % / Median month in state %** | Mean / median 21-day block return inside this state's spells. |
| Win % (during) | RegimesSection.tsx:95 | **% months up** | Share of those 21-day blocks that were positive. |
| Ep | RegimesSection.tsx:95 | **Spells** | Separate spells of this state (the independent evidence). |
| Avg +{H} / Med +{H} (after) | RegimesSection.tsx:105 | **Avg {H} after start % / Median {H} after start %** | Forward return over {H} after the state starts. |
| Win % (after) | RegimesSection.tsx:95 | **% starts up after {H}** | Share of starts with a positive {H} return. Fix the title. |
| N (after) | RegimesSection.tsx:95 | **Starts** | Starts with the full horizon inside the data. |
| Edge (after) | RegimesSection.tsx:95 | **vs any day {H}** | Avg after a start minus avg from any day. |
| Spread | RegimesSection.tsx:604 | **{A} − {B} gap** | During: annualised A − B. After: avg {H} after an A start minus after a B start. |
| Luck | RegimesSection.tsx:605 | **Chance of gap** | Share of time-shifted regime series with a gap at least this wide. Low = unlikely to be luck. |
| Course +{H} | RegimesSection.tsx:606 | **Regime: on track?** | Of past spells of today's state on the same side by the same day, the share that finished the horizon the usual way. |
| Rest | RegimesSection.tsx:607 | **Rest of horizon** (avg %) | |
| Score (rank) | RegimesSection.tsx:545 | **Regime score** | t of 21-day block returns in today's state, shrunk by √(n/(n+5)). |
| Avg block | RegimesSection.tsx:546 | **Avg month in today's state %** | |
| Blocks | RegimesSection.tsx:547 | **Months in today's state** | Full 21-day blocks (3 needed). |
| IC / IC t / IC > 0 | RegimesSection.tsx:708 | **Rank corr / Rank corr t / % dates corr > 0** | |
| Q1 − Q5 / t | RegimesSection.tsx:708 | **Top − bottom fifth % / Top − bottom t** | Removes the duplicate "t". |
| Placebo \|t\| | RegimesSection.tsx:708 | **Chance \|t\|** | Median \|rank corr t\| on 5 time-shifted regime series: what chance looks like. |
| A ↓ · B → | RegimesSection.tsx:905 | **{Regime A} (rows) × {Regime B} (cols)** | Matrix corner. |
| {row} ↓ · {col} → | RegimesSection.tsx:965 | **{row axis} (rows) × {col axis} (cols)** | Sensitivity grid corner. |

### D8. Event Study — `#/price-action`, `pages/eventlab/StudyFamily.tsx`

The tables are forward stats (512–523), event log (658–660, nested 1776–1778), σ → % (1944–1945), cross-sectional aggregate (1649–1655), per-ticker (1697–1704) and Biggest moves today (2169–2177). About 32 headers are cryptic. None has header help; only a footnote (551) explains them.

**Persistence (by key):**
- `study-events`, `study-pairs-events`, `study-cross-events`, `study-cross`
- `useTableSort("studyfamily-moves")` and `study-moves`

**Duplication:**
- "Trigger value" (659) vs "Trigger" (1777).
- The CSV uses `Fwd_{h}{u}_%` and `Mean_{h}`.
- The Median and P(up) headers lack the rank horizon that "Mean@h" shows.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| N | StudyFamily.tsx:513 | **Events** | Events with a full forward window at this horizon. |
| Mean / Median | StudyFamily.tsx:514–515 | **Avg return % / Median return %** | Close-to-close forward return from the event bar. |
| Std | StudyFamily.tsx:516 | **Std dev %** | |
| P(up) | StudyFamily.tsx:517 | **% up** | Share of events with a positive forward return. |
| Win/Loss | StudyFamily.tsx:518 | **Avg win ÷ avg loss** | \|mean winners\| ÷ \|mean losers\|. Above 1 = wins bigger. |
| p25 / p75 | StudyFamily.tsx:519 | **25th / 75th pct %** | Middle-half range. |
| Min / Max | StudyFamily.tsx:520 | **Min / max %** | |
| Baseline Mean / Baseline P(up) | StudyFamily.tsx:521–522 | **Any-day avg % / Any-day % up** | Unconditional, from every bar. |
| Edge vs. base | StudyFamily.tsx:523 | **vs any day (pp)** | Event mean − any-day mean. |
| Trigger value / Trigger | StudyFamily.tsx:659, 1777 | **Trigger reading** | The signal's value on the event bar (calendar events: that day's % move). |
| +{h}{unit} | StudyFamily.tsx:660, 1778 | **Fwd {h}{unit} %** | Forward return {h} bars after the event. |
| Threshold / {k}σ | StudyFamily.tsx:1944–1945 | **Move size / {k}σ move** | % move equal to μ ± k·σ for this name. |
| Tickers w/ events | StudyFamily.tsx:1650 | **Names with events** | |
| Avg Mean / Median of Means | StudyFamily.tsx:1651–1652 | **Avg of name means % / Median name mean %** | |
| Avg P(up) | StudyFamily.tsx:1653 | **Avg % up** | |
| Avg Edge vs. base | StudyFamily.tsx:1654 | **Avg vs any day (pp)** | |
| % tickers w/ +edge | StudyFamily.tsx:1655 | **% names beating any day** | |
| N / Mean@{h} / Median / P(up) / Baseline Mean / Edge (per ticker) | StudyFamily.tsx:1699–1704 | **Events / Avg fwd {h} % / Median fwd {h} % / % up {h} / Any-day avg {h} % / vs any day (pp)** | At the rank horizon. |
| Sigma | StudyFamily.tsx:2173 | **Move in σ** | Today's move ÷ the name's σ, signed. |
| \|Move\| pctile | StudyFamily.tsx:2174 | **Size rank %** | Percentile of \|today's move\| among its daily moves. |
| Freq | StudyFamily.tsx:2175 | **How often (1 in…)** | Expected frequency: 1 in N days/months/years. |
| Gap % / Gap σ | StudyFamily.tsx:2176–2177 | **Open gap % / Open gap in σ** | |

### D9. Sigma — `#/sigma-move`, `pages/eventlab/SigmaFamily.tsx`, `lib/hints/sigma.ts`

The tables are Live (3274–3294; 16 headers, 10 cryptic), Period (3541–3552; 12 headers, 9 cryptic) and Earnings (3120–3137; 16 headers, 10 cryptic).

**Help:** every header has `hintTitle`.

**Persistence:** `sigma-live`, `sigma-period` and `sigma-earnings`, keyed by column key.

**Duplication:**
- The labels live in 4 places: headers, `sigmaLiveFilterColumns` (515–535), the earnings filters (542–554, 1988–1991) and the hints.
- `SortableHeaderLive` and `SortableHeaderEarnings` (591, 619) are byte-identical.

**Fix:** one `lib/sigmaColumns.ts` catalog covers all 3 tables.

⚠ **Possible unit bug:** "{W}d ago" puts "d" on `periodWindow`, which counts *bars*. Under W/M frequency the header is wrong; "{L}d HV" needs the same check.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| {L}d HV (ann.) | SigmaFamily.tsx:3280 | **Realised vol {L}d (ann.)** | Std dev of 1-bar log returns over the σ lookback, annualised. |
| EWMA HV (ann.) | SigmaFamily.tsx:3281 | **Recent-weighted vol (ann.)** | EWMA vol (λ 0.94). Reacts faster. |
| σ Move | SigmaFamily.tsx:3282 | **Move in σ** | ln(last ÷ prev) ÷ (σ per bar × √N). Below 1 normal, 2+ big, 3+ extreme. |
| σ Move (EWMA) | SigmaFamily.tsx:3283 | **Move in σ (recent vol)** | The same move ÷ EWMA σ. |
| \|σ\| | SigmaFamily.tsx:3284 | **Move size bucket** | normal / 1σ / 2σ / 3σ+. Sorts by \|σ move\|. |
| Pctile | SigmaFamily.tsx:3285 | **Size rank (0–100)** | Rank of this N-bar return among rolling N-bar returns. |
| N | SigmaFamily.tsx:3288 | **Past similar moves** | Past days matching today's move. |
| Next day / +5d / +20d | SigmaFamily.tsx:3289–3291 | **After similar: next day / 5d / 20d** | Median return after past similar moves, with the % that continued. Add a "Past similar moves" group header. |
| {W}d ago | SigmaFamily.tsx:3544 | **Close {W} bars ago** | Close at the window start. |
| Δ $ / Δ % | SigmaFamily.tsx:3545–3546 | **Change $ / Change %** | Over the window. |
| HV … Pctile (Period) | SigmaFamily.tsx:3547–3552 | As in Live (over {W} bars) | Scaled by √W. |
| Close (earnings) | SigmaFamily.tsx:3123 | **Reaction-day close** | |
| HV / EWMA HV (earnings) | SigmaFamily.tsx:3127–3128 | **Pre-print vol (ann.) / Pre-print recent vol (ann.)** | Vol over the lookback ending the day before the print. |
| σ Move / (EWMA) (earnings) | SigmaFamily.tsx:3129–3130 | **Reaction in σ / Reaction in σ (recent vol)** | |
| \|σ\| / Pctile (earnings) | SigmaFamily.tsx:3131–3132 | **Reaction size bucket / Reaction size rank (0–100)** | |
| SPY σ / VNQ σ | SigmaFamily.tsx:3135–3136 | **SPY move in σ / VNQ move in σ** | The index's own σ move on the reaction date. |
| Δσ vs SPY | SigmaFamily.tsx:3137 | **Stock − SPY (σ)** | The stock-specific part. |
| Continues | SigmaAnalogPanel.tsx:73 | **% kept going** | Share of forward moves with today's sign. |
| Base | SigmaAnalogPanel.tsx:74 | **Any-day % same way** | Unconditional share of days moving in today's direction. |
| p25 / p75 | SigmaAnalogPanel.tsx:75 | **25th / 75th pct %** | |
| σ / +{h}d | SigmaAnalogPanel.tsx:102–103 | **Move in σ / Fwd {h}d %** | |

### D10. Earnings — `#/earnings-reaction`, `pages/eventlab/EarningsFamily.tsx`

The tables are Playbook stats (653–654; 9 headers, 5 cryptic), Matched prints (703; 14 headers, 7 cryptic) and Screen (785; 15 headers, 10 cryptic). None has header help.

**Persistence:** `earnings-matched` and `earnings-screen` (sort and filters), keyed by column key.

**Duplication:**
- The header "Surprise" sits over a dynamic filter label (`sLabel`).
- The same concept is called "P(up)" on Playbook, "Hit" on Screen and "hit" in the verdict chip.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| N | EarningsFamily.tsx:653 | **Prints** | Matched prints with this horizon available. |
| P(up) / Hit | EarningsFamily.tsx:653, 785 | **% up {h}d** | Share of matched prints up after {h}d. |
| p25 / p75 | EarningsFamily.tsx:653 | **25th / 75th pct %** | |
| All prints median | EarningsFamily.tsx:654 | **All-prints median %** | Median {h}d return after every print of the name. |
| All days median | EarningsFamily.tsx:654 | **Any-day median %** | |
| Edge vs prints / Edge | EarningsFamily.tsx:654, 785 | **vs all prints (pp)** | Matched median − all-prints median. |
| Report / Reports | EarningsFamily.tsx:703, 785 | **Report date / Last report / Next report** | |
| Timing | EarningsFamily.tsx:703 | **BMO / AMC** | Before / after market (* = inferred). |
| Reaction | EarningsFamily.tsx:703 | **Reaction day %** | Prior close → reaction-bar close (BMO: report day; AMC: next bar). |
| Gap | EarningsFamily.tsx:703 | **Open gap %** | |
| Run-up 10d | EarningsFamily.tsx:703 | **10d before %** | Return over the 10 days into the print. |
| Surprise | EarningsFamily.tsx:703 | **{sLabel}**, e.g. "FY1 revision +5d %" | The surprise on the chosen basis. |
| +{h}d | EarningsFamily.tsx:703 | **Fwd {h}d %** | Return {h} days after the reaction close. |
| Since | EarningsFamily.tsx:785 | **Since reaction %** | Reaction close → last close. |
| n | EarningsFamily.tsx:785 | **Similar prints** | Matched prints (pooled with peers when thin). |
| Median {h}d | EarningsFamily.tsx:785 | **Median fwd {h}d %** | |
| Verdict | EarningsFamily.tsx:785 | **Follow / fade** | Follow = similar prints kept going; Fade = reversed; Noise = no clear read. |
| Score (momentum) | EarningsMomentumPanel.tsx:118 | **Momentum score (0–100)** | Mean percentile of the enabled parts. |
| Print / Days | EarningsMomentumPanel.tsx:119 | **Last report / Days since** | |
| Surprise / Guidance | EarningsMomentumPanel.tsx:120 | **{surprise label} % / Guide vs consensus %** | |
| IC / t / Top − bottom ⅓ / t | EarningsMomentumPanel.tsx:145 | **Rank corr / Rank corr t / Top − bottom third % / Spread t** | |
| Mid vs initial (Guidance) | GuidanceFamily.tsx:155 | **Latest mid vs initial mid %** | *Needs check.* |

### D11. Drivers — `#/fundamental-drivers`, `pages/eventlab/DriversFamily.tsx`

Main table (245): 16 headers, 12 cryptic. Observations table (378): 6 headers, 4 cryptic. None has header help.

**Persistence:** `drivers-rows`, keyed by column key.

⚠ **Key mismatch:** the "t" header sorts by `abst` but filters by the signed `t`. Keep both keys.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| n | DriversFamily.tsx:245 | **Prints** | Prints in the fit. |
| Sign | DriversFamily.tsx:245 | **Direction** | ▲ higher reading → higher reaction; ▼ → lower. |
| Slope %/σ | DriversFamily.tsx:245 | **Reaction per +1σ (%)** | Reaction % per +1σ in the KPI reading. |
| r / ρ | DriversFamily.tsx:245 | **Correlation / Rank correlation** | Pearson / Spearman. |
| t | DriversFamily.tsx:245 | **t-stat** (sorted by \|t\|) | Regression t of the slope. About 5% of rows reach \|t\| ≥ 2 by chance. |
| Hit | DriversFamily.tsx:245 | **% same direction** | Above-median reading ↔ up reaction, and below ↔ down. |
| Partial r | DriversFamily.tsx:245 | **Corr ex-headline surprise** | r after the headline surprise is removed from both. |
| Latest / z / Implied | DriversFamily.tsx:245 | **Latest reading / Latest vs history (z) / Implied reaction %** | Fitted a + b·x for the latest reading. |
| x ({unit}) / z / y % / Residual | DriversFamily.tsx:378 | **KPI reading ({unit}) / Reading z / Reaction % / Unexplained %** | |

### D12. Ratings and Short Interest — `pages/Ratings.tsx:580–601`, `pages/ShortInterest.tsx:458–555`

Ratings: 16 headers, 9 cryptic. Short Interest: 11 headers, 7 cryptic.

**Persistence:** `ratings` / `short-interest` filters and the workspace sortKey, keyed by column key. The SI key `delta1W` means "last report", which is harmless because it is only a key.

**Duplication:** the filter labels match the headers. The Ratings CSV (340–358) differs; the SI CSV (308) is already plain.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Buy% 1Y | Ratings.tsx:588 | **Buy% trend (1Y)** | Sparkline. |
| Δ1M / Δ3M | Ratings.tsx:592–593 | **Buy% chg 1M / 3M (pp)** | Buy% now − 21 / 63 trading days ago. |
| %ile 2Y | Ratings.tsx:594 | **Buy% vs own 2Y (%ile)** | |
| vs Sub | Ratings.tsx:595 | **Buy% vs subind (pp)** | Buy% minus the sub-industry median. |
| # An | Ratings.tsx:598 | **Analysts** | |
| ΔAn 3M | Ratings.tsx:599 | **Analyst chg 3M** | Change in analyst count over 63 trading days. |
| Bull% / Bear% | Ratings.tsx:600–601 | **Bullish % (stored) / Bearish % (stored)** | Buy ÷ total and (Hold + Sell) ÷ total from the stored series. Nearly duplicates Buy%; say so. |
| %ile 3Y | ShortInterest.tsx:491 | **SI vs own 3Y (%ile)** | 100 = most shorted. |
| z 3Y | ShortInterest.tsx:501 | **SI z (3Y)** | |
| vs Sub | ShortInterest.tsx:511 | **SI vs subind (pp)** | |
| 1Y Trend | ShortInterest.tsx:516 | **SI trend (1Y)** | |
| Δ Last Rpt | ShortInterest.tsx:527 | **SI chg last report (pp)** | Vs the prior exchange report (15th / month-end). |
| Δ 1M / 3M / 6M | ShortInterest.tsx:537 / 547 / 557 | **SI chg 1M / 3M / 6M (pp)** | Over the last 2 / 6 / 12 reports. |

### D13. Ratings / SI backtest modals and Response Legs

`RatingsBacktestModal.tsx:208–211` and `SIBacktestModal.tsx:179–182` are copy-paste twins.

⚠ **Header bug:** the header always reads `fwd {h}d`, but in monthly bar mode the horizon counts months. The CSV already says "mo".

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Samples | RatingsBacktestModal.tsx:209; SIBacktestModal.tsx:180 | **Dates in state** | Sample dates (stepped; windows overlap). |
| fwd {h}d — med · hit · t | RatingsBacktestModal.tsx:211; SIBacktestModal.tsx:182 | **Fwd {h}{d\|mo}: median · % up · t** (better: 3 columns) | Median forward log-% return (vs unconditional median in brackets), share positive, t adjusted for overlap (Newey–West; §4b #20). |
| # | ResponseLegsPanel.tsx:288 | **Leg** | ★ = current leg; A1, A2… = past comparable legs. |
| Ind move | ResponseLegsPanel.tsx:291 | **Indicator move** | How far the indicator travelled in the leg. |
| Bars to match | ResponseLegsPanel.tsx:292 | **Bars to reach ★ size** | |
| Price @ match | ResponseLegsPanel.tsx:293 | **Price move at that point %** | |
| Price full leg | ResponseLegsPanel.tsx:294 | **Price move, full leg %** | |
| Fwd 1M / 3M / 6M | ResponseLegsPanel.tsx:295–297 | **Fwd 21 / 63 / 126 bars %** | ⚠ These are bars of the *resampled* frequency, so they are not 1M/3M/6M on weekly or monthly bars. |

**Section notes: reused names that need qualifying.**
- **Edge** has 4 meanings:
  - Study: event − any-day.
  - Earnings: matched − all prints.
  - Regimes: after-start − any-day.
  - Modals: median − unconditional median.
- **Hit** has 3 meanings: % up, % same direction, hit rate.
- **t** has 4 meanings: window t, rank-corr t, long/short t, regression \|t\|.
- **N/n** counts 5 different things: years, events, prints, similar days, state starts.
- **Course** has 2 meanings: seasonal window vs regime spell.

## E. Screeners, technicals, setups and analogs

Persistence across this group:
- Sort and filters are keyed by column key.
- Alerts store `config` (filters by key) plus `spec`. Old inbox hits keep their frozen `label`/`detail` text, so they are unaffected by renames.
- Universal saved screens store no column state.

Three label-derived keys need care:
1. AutoTrendline sorts and filters use the key `"horizon_"+h.label`, and `primaryHorizon` is persisted as the string `"1M"`. Renaming *horizon* labels (not headers) would orphan these.
2. MaSlope `fwd${bars}` is bars-based, so it is safe.
3. GapViews `fwd${k}` / `r${k}` is index-based, so it is safe.

⚠ The probe `verify-detect-pages.mjs:469–470` finds the AutoTrendline column whose header is exactly `'n'`. Switch it to a per-column testid when that header is renamed.

Live Signal Rank (SignalRankPanel) and Level Proximity Rank (LevelRankPanel) are covered in section A (A6, A8).

These have no tables: Research, the Setups shell, WallScanPanel (a hit list) and `lib/universalSignalCatalog.ts`, whose signal names are row labels.

### E1. Universal Screener — `#/universal-screener`, `pages/UniversalScreener.tsx`, `lib/hints/universalScreener.ts`

**Results table:** 13 headers, 8 cryptic.

**Existing help:** `SortHeader title={hintTitle("uhs-col-*")}`. These hints are good definitions.

**Persistence:** `useTableSort("universal-screener")` (752) and `useColumnFilters(UHS_COLUMNS,"universal-screener")` (431), both by key.

**Duplication:** the labels appear in the `<th>` (1378–1389), in `UHS_COLUMNS` (122–134) and in the hint text. The expanded row repeats them (1466–1485). There is no CSV.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Dir | UniversalScreener.tsx:1381 / 125 | **Trade** (Long/Short) | The trade measured after the signal. For a ratio, long = long A / short B. |
| Hit% | UniversalScreener.tsx:1382 / 127 | **Hit target {H}** | % of signals whose move reached Target% at some bar within {H}. Singles qualify on this; green ≥ 60%. |
| Win% | UniversalScreener.tsx:1383 / 128 | **Right sign {H}** | % of signals whose end-of-{H} return had the right sign, whatever its size. Pairs qualify on this. |
| Avg | UniversalScreener.tsx:1384 / 129 | **Avg return {H}** | Mean end-of-{H} return, raw sign (a working short shows negative). |
| Med | UniversalScreener.tsx:1385 / 130 | **Median return {H}** | |
| Occ | UniversalScreener.tsx:1386 / 131 | **Signals tested** | Signals that survived the cooldown and had a full {H} after them. |
| Freq/yr | UniversalScreener.tsx:1387 / 132 | **Signals / yr** | Occurrences per year of history. |
| Firing | UniversalScreener.tsx:1389 / 134 | **Live now** | ON = last signal within Lookback bars; otherwise bars since it fired. |
| (expanded) Hit% / Avg ret / t-stat | UniversalScreener.tsx:1475 / 1481 / 1487 | **Hit target / Avg return / t-stat** | Same definitions, per horizon column. |

### E2. MA Slope Inflections — `#/ma-slope`, `pages/MaSlope.tsx`

There are 5 tables, with 34 cryptic headers in total. About half have a native `title`. There is no Hinted or hintTitle anywhere on the page.

**Persistence:**
- `useTableSort("ma-slope-scan")` (512)
- filters `ma-slope-scan`, `ma-slope-configs` and `ma-slope-events`

All are keyed by column key.

**Duplication:** the filter labels differ from the headers: "Mean %" vs "Mean", "Edge (pp)" vs "Edge", "OOS edge (pp)" vs "OOS".

⚠ **Bug-level:** the scan "Hit%" column is `pUp`, the share of events that *rose* (527, 1318). On a SHORT↓ row a high value is bad. Rename it to "% up" or orient it to the trade.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Ev/yr | MaSlope.tsx:1316, 1524 | **Flips / yr** | Slope-flip events per year. |
| N (scan) | MaSlope.tsx:1317 | **Events** | Events on the ranked side. |
| Hit% | MaSlope.tsx:1318 / 527 | **% up {H}** (or oriented: **% right {H}**) | Share of ranked-side events with a positive {H} return. For SHORT rows, low is good. |
| Mean | MaSlope.tsx:1319 | **Avg return {H}** | Mean forward return after the flip. |
| Edge | MaSlope.tsx:1320, 1526, 412 | **vs normal {H}** (pp) | Event mean − all-bars mean at {H} (train window if holdout is on). |
| t | MaSlope.tsx:1321, 1527, 413 | **t-stat** | |
| Score | MaSlope.tsx:1322, 1528 | **Edge × sample** | Edge shrunk by √(min(n,40)/40). |
| OOS | MaSlope.tsx:1324, 1530 | **Holdout edge** (✓/✗) | Edge on unseen holdout events. ✓ = persists, ✗ = flips. |
| N↑ / N↓ | MaSlope.tsx:1522–1523 | **Up flips / Down flips** | |
| Side | MaSlope.tsx:1525 | **Trade side** | LONG↑ = trade upward flips; SHORT↓ = trade downward flips. |
| Last | MaSlope.tsx:1532 | **Last flip** | |
| N (horizon) | MaSlope.tsx:406 | **Events** | Events with this horizon available. |
| pUp | MaSlope.tsx:409 | **% up** | |
| p25/p75 | MaSlope.tsx:410 | **Middle 50% range** | 25th–75th percentile return. |
| Base | MaSlope.tsx:411 | **Normal avg** | Mean return over all bars. |
| Ranked | MaSlope.tsx:1457 | **Configs ranked** | Configs meeting the min-event bar. |
| OOS ✓ / ✗ | MaSlope.tsx:1458 | **Held / flipped OOS** | |
| Confirm% | MaSlope.tsx:1459 | **% held OOS** | |
| Med OOS edge | MaSlope.tsx:1460 | **Median holdout edge** | |
| Best OOS | MaSlope.tsx:1462 | **Best config's holdout edge** | |
| With / Without | MaSlope.tsx:1681–1682 | **When true / When false** | Events where the condition held or didn't: n · hit% · mean. |
| Δ mean / Δ hit | MaSlope.tsx:1683–1684 | **Avg uplift (train) / Hit uplift (train)** | With − without. |
| OOS Δ | MaSlope.tsx:1685 | **Uplift on holdout** | |
| ✓ | MaSlope.tsx:1686 | **Holds OOS?** | Uplift kept its sign on holdout. |
| horizon cols (events) | MaSlope.tsx:1736 | **Fwd {h}** | Forward return h bars after the event. |

### E3. Gap Analysis — `#/gap-analysis`, `pages/GapAnalysis.tsx`, `components/gapAnalysis/GapViews.tsx`

27 cryptic headers.

**Existing help:** native `title` on most Thresholds headers. The Log and By-name tables have almost none. `lib/hints/gapAnalysis.ts` has **no column hints**.

**Persistence:** `gap-analysis-log` and `gap-analysis-names`, both by key.

**Duplication:** GapViews already builds the `<th>`, the filter chips **and the CSV** from one `c.label` source (343). This is the model to copy across the app.

`hLabel` = `≤${h}${unit}` (22) is shared by three tables.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| ≤5d, ≤10d … | GapViews.tsx:122, 231, 417 | **Filled in 5d** (etc.) | Share of decided gaps filled within N bars. Only gaps with N bars after them count. |
| N (thresholds, conditions) | GapViews.tsx:121, 283 | **Gaps** | Decided gaps in this bucket. |
| Ever | GapViews.tsx:123 | **Filled ever** | Filled at any point in the data (understates recent gaps). |
| Med bars / Med | GapViews.tsx:124, 283 | **Median bars to fill** | Filled gaps only. |
| Avg adverse | GapViews.tsx:126 | **Avg heat before fill** | Avg move away from the fill before it filled (the fade trade's heat). |
| Fwd {h} | GapViews.tsx:127 | **Gap follow-through {h}** | Avg return over h bars from the gap-bar close, signed with the gap: + = kept going, − = faded. |
| Fill | GapViews.tsx:283 | **Filled in {h}** | |
| Lift | GapViews.tsx:283 | **vs all gaps** (pp) | Fill rate minus the all-gaps baseline. |
| Gap bar | GapViews.tsx:314 | **Gap date** | |
| Dir | GapViews.tsx:315 | **Direction** | Up / down gap. |
| Size ×ATR | GapViews.tsx:317 | **Size (ATRs)** | Gap size ÷ ATR(14) on the bar before. |
| Max fill % | GapViews.tsx:320 | **Deepest retrace %** | 100 = filled. |
| Adverse % | GapViews.tsx:321 | **Heat before fill %** | Max move away from the fill vs the gap-bar open. |
| Fwd {h} % | GapViews.tsx:322 | **Follow-through {h}** | |
| ATR rank | GapViews.tsx:326 | **Volatility %ile** | ATR% percentile over the trailing year. |
| %B | GapViews.tsx:327 | **Bollinger %B** | Bollinger(20,2) %B on the bar before the gap. |
| Ret 20 % | GapViews.tsx:328 | **Prior 20-bar return** | |
| Rel vol | GapViews.tsx:329 | **Volume vs 20-bar avg** | |
| Up / Down (names) | GapViews.tsx:415–416 | **Up gaps / Down gaps** | |
| Fill ≤h % / Ever % | GapViews.tsx:417–418 | **Filled in {h} / Filled ever** | Per name. |
| Nearest open % | GapViews.tsx:421 | **To nearest open gap** | Nearest still-open gap's fill level, % from the last close. |
| Avg size % | GapViews.tsx:422 | **Avg gap size** | |
| `≤maxBars` (TTF) | GapViews.tsx:231 | **Filled by {max}** | Kaplan–Meier share filled by that age. |

Remove `whitespace-nowrap` on the `<th>` (352, 436) so headers can wrap.

### E4. Gap Fill (Open gaps tab) — `#/gap-fill`, `pages/GapFillScreener.tsx`

10 headers, 5 cryptic.

**Persistence:** `gapfill` / `gap-fill`, by key.

**Duplication:** the CSV header (302) is separate and **leaves out** the odds column.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Dir | GapFillScreener.tsx:467 / 64 | **Gap direction** | Up = unfilled zone below price; down = above. |
| Current | GapFillScreener.tsx:471 | **Last price** | |
| % to fill | GapFillScreener.tsx:472 | **Move to fill %** | (fill level ÷ price − 1) × 100, signed. |
| Days open | GapFillScreener.tsx:473 | **Bars open** | Trading bars since the gap. |
| Hist fill ≤20d | GapFillScreener.tsx:474 | **Own fill odds (20d)** | This name's past same-direction, same-size gaps that filled within 20 trading days. |

### E5. Fib Analysis — `#/fib-analysis`, `pages/FibScreener.tsx`

13 headers, 10 cryptic.

**Persistence:** `fib` / `fib-screener`, by key.

**Duplication:** the `<th>` (671–682) and `FIB_COLUMNS` (65–76) differ. The CSV (401) is separate. The expanded table (756–762) repeats the labels.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Sym | FibScreener.tsx:671 | **Ticker** | Symbol or A/B. |
| Swing | FibScreener.tsx:672 | **Swing end** | Date of the swing's end point. |
| Nearest | FibScreener.tsx:673 | **Nearest fib** | Fib ratio closest to price. |
| Dist % | FibScreener.tsx:674 | **Price vs level %** | (price − level) ÷ level; + = price above. |
| \|Dist\| | FibScreener.tsx:675 | **Distance (abs) %** | Sort ascending to find names sitting on a level. |
| Bounce % | FibScreener.tsx:677 | **% touches reversed** | Share of touches followed by a confirmed reversal. |
| Avg bnc % | FibScreener.tsx:678 | **Avg bounce %** | Average post-touch move away from the level. |
| Hold % | FibScreener.tsx:679 | **% touches held** | Share of touches with no close through the level. |
| Recent | FibScreener.tsx:681 | **Bounced recently** | A reversing touch within the last 10 bars. |
| Score | FibScreener.tsx:682 | **Level strength** | Composite of touches, bounce rate, hold rate and recency. |

### E6. Trend Template — `#/trend-template`, `pages/TrendTemplate.tsx`, `lib/trendTemplate.ts`

18 headers, 15 cryptic.

**Persistence:** `trend-template`, keyed c1…c8.

**Duplication:** the labels live in 4 places that don't agree:
- the `<th>` (322–335)
- the `COLUMNS` filter labels (44–54)
- the CSV `head` (195)
- the `SHORT` map (35)

There is also `CRITERIA_LABELS` / `criterionLabel` in `lib/trendTemplate.ts:113–136`. That is the right source, because it is frame-aware.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Pass | TrendTemplate.tsx:324 | **Criteria met (of 8)** | Sorts 8/8 first, then by RS. |
| C1 | TrendTemplate.tsx:325 | **Above 150/200d MA** | Price above the mid and slow MAs. |
| C2 | TrendTemplate.tsx:325 | **150d MA > 200d** | |
| C3 | TrendTemplate.tsx:325 | **200d MA rising** | Slow MA up over `slopeMonths`. |
| C4 | TrendTemplate.tsx:325 | **50d MA > 150/200d** | |
| C5 | TrendTemplate.tsx:325 | **Above 50d MA** | |
| C6 | TrendTemplate.tsx:325 | **≥{aboveLowPct}% above 52w low** | |
| C7 | TrendTemplate.tsx:325 | **Within {withinHighPct}% of 52w high** | |
| C8 | TrendTemplate.tsx:325 | **RS ≥ {rsMin}** | |
| RS scope | TrendTemplate.tsx:327 | **RS within scope** | RS ranked within this run's names only. |
| ▲ low | TrendTemplate.tsx:328 | **% above 52w low** | |
| ▼ high | TrendTemplate.tsx:329 | **% below 52w high** | |
| MA slope | TrendTemplate.tsx:330 | **200d MA change %** | Over the C3 window. |
| Mo ↑ | TrendTemplate.tsx:331 | **Months MA rising** | Months in a row the slow MA rose. |
| Since | TrendTemplate.tsx:332 | **Passing since** | First bar of the current C1–C7 run. |

Remove `whitespace-nowrap` (212).

### E7. Levels & Trendlines — `#/levels`, `pages/LevelsAndTrendlines.tsx`, `lib/hints/levelsTrendlines.ts`

The tables are Detector (6), S/R (13), Trendlines (11) and Crossing (12), plus LevelRankPanel (see A8). 35 cryptic headers.

**Existing help:** `hintTitle` exists, but **every hint is phrased "Sort by …"** (lib/hints/levelsTrendlines.ts:233–290). Rewrite them as definitions.

**Persistence:**
- `levels-crossings` sort
- filters `levels-cross`, `-detector`, `-sr` and `-tl`
- local sorts serialized by key

**Duplication:** many labels differ between the headers and the filters:
- "Avg Bounce" vs "Avg Bounce %"
- "B?" vs "Broken"
- "Level" vs "Level @ cross"

The Detector table uses `<div>` cells, not `<th>`.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Best Level / Best Line | LevelsAndTrendlines.tsx:1565, 1567 | **Best level score / Best trendline score** | Score (0–100) of the strongest level / line. |
| # | LevelsAndTrendlines.tsx:1647, 1711 | **Rank** | Strongest first. |
| S/R | LevelsAndTrendlines.tsx:1649 | **Side** | R = above price, S = below. |
| Dist % | LevelsAndTrendlines.tsx:1651 | **Level vs price %** | Signed; + = above. |
| Bounce % | LevelsAndTrendlines.tsx:1653 | **% touches reversed** | Touches followed by a reversal of at least the threshold within lookahead. |
| Avg Bounce | LevelsAndTrendlines.tsx:1654 | **Avg bounce %** | |
| Hold % | LevelsAndTrendlines.tsx:1655 | **% touches held** | Not violated for Hold Bars. |
| Days Since / Days | LevelsAndTrendlines.tsx:1656, 1717 | **Days since touch** | Unify the two spellings. |
| Score (S/R) | LevelsAndTrendlines.tsx:1657 | **Level strength** | Composite of touches, bounce, hold and recency. |
| Kind (TL) | LevelsAndTrendlines.tsx:1712 | **Side** | R = falling resistance, S = rising support. |
| Slope %/yr | LevelsAndTrendlines.tsx:1713 | **Slope % / yr** | % of anchor price per 252 bars. |
| R² | LevelsAndTrendlines.tsx:1715 | **Fit (R²)** | Trendlines v2 reads 100%. |
| Span (b) | LevelsAndTrendlines.tsx:1716 | **Span (bars)** | Bars between anchor pivots (the main score driver). |
| B? | LevelsAndTrendlines.tsx:1718 | **Broken** | Line has been broken (drawn dashed). |
| Score (TL) | LevelsAndTrendlines.tsx:1719 | **Line strength** | Longer span = stronger; a broken line is × 0.7 and decays. |
| Candles ago | LevelsAndTrendlines.tsx:1850 | **Bars since break** | |
| Close @ cross | LevelsAndTrendlines.tsx:1852 | **Close on break bar** | |
| Level | LevelsAndTrendlines.tsx:1853 | **Level at break** | |
| Current | LevelsAndTrendlines.tsx:1854 | **Last price** | |
| Dist from level | LevelsAndTrendlines.tsx:1855 | **Price vs level now %** | |
| Vol× | LevelsAndTrendlines.tsx:1856 | **Break volume vs 20d** | Break-bar volume ÷ prior 20-bar average; ≥ 2 is highlighted. |
| Score (cross) | LevelsAndTrendlines.tsx:1857 | **Break score (0–1)** | |

### E8. Auto Trendline Backtest — `#/auto-trendline-backtest`, `pages/AutoTrendlineBacktest.tsx`, `lib/autoTrendlineEngine.ts`

17 headers, 10 cryptic.

**Persistence:** `sortKey` lives in the workspace; filters are under `auto-trendline`. The horizon key is label-derived (see the top of this section).

⚠ The header `n` (fractal period) collides with `N` (signal count), and a probe depends on `'n'`.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| n | AutoTrendlineBacktest.tsx:1074 / engine :75 | **Pivot period** | Fractal pivot period n used to draw the lines. |
| Cross Kind | AutoTrendlineBacktest.tsx:1080 | **Cross type** | Which line was crossed, and how. |
| Dir | AutoTrendlineBacktest.tsx:1086 | **Trade** (L/S) | Long = upward cross, short = downward. |
| N | AutoTrendlineBacktest.tsx:1092 | **Signals** | Crosses detected. |
| Bars Ago | AutoTrendlineBacktest.tsx:1099 | **Bars since last** | |
| Last Date | AutoTrendlineBacktest.tsx:1105 | **Last signal** | |
| Hit {h} | AutoTrendlineBacktest.tsx:1112 | **% right sign {h}** | Long: fwd > 0. Short: fwd < 0. |
| Avg Ret {h} | AutoTrendlineBacktest.tsx:1119 | **Avg return {h}** | |
| 1W…6M | AutoTrendlineBacktest.tsx:1127 | **{h}: % right · avg** | Sorts by hit. |
| → | AutoTrendlineBacktest.tsx:1136 | **Chart** | Opens Charts with Fractal Trendlines. |

### E9. Setups Screener — `#/setups-screener`, `pages/SetupsScreener.tsx`, `lib/setupsScreenEngine.ts`

17 headers, 15 cryptic. **No help on any header.**

**Persistence:** `sortCol` is serialized by key; filters are under `setups-screener`.

**Duplication:** the `sortHeader` labels (732–748) differ from `allSetupsColumns` (engine :420–435).

⚠ Agreement and SNR always use **3M** medians, whatever horizon is selected (engine :331–337). The header should say so.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Composite | SetupsScreener.tsx:69, 733 | **Setup score {H}** | Median × √matches × (L hit − base)/50. Consensus: median × √n × agreement × SNR. |
| Median (top) | SetupsScreener.tsx:70 | **Median fwd {H}** | Median forward return of matched past setups. |
| L% / S% (top) | SetupsScreener.tsx:71–72 | **% up / % down {H}** | |
| Mean {H} | SetupsScreener.tsx:735 | **Avg fwd {H}** | |
| p25 / p75 {H} | SetupsScreener.tsx:736–737 | **Bad case {H} / Good case {H}** | 25th / 75th percentile forward return. |
| L hit {H} / S hit {H} | SetupsScreener.tsx:738, 740 | **% up {H} / % down {H}** | Weighted share of matches up / down. |
| L edge / S edge | SetupsScreener.tsx:739, 741 | **% up vs normal / % down vs normal** (pp) | Minus the unconditional rate. |
| Agreement | SetupsScreener.tsx:742 | **Preset agreement (3M)** | Share of presets agreeing on the 3M direction. |
| ±sd {H} | SetupsScreener.tsx:743 | **Spread across presets {H}** | Std dev of preset medians (pp). |
| SNR | SetupsScreener.tsx:744 | **Signal ÷ noise (3M)** | \|3M median\| ÷ spread across presets. |
| Presets | SetupsScreener.tsx:745 | **Valid presets** | Presets with enough matches. |
| matches / status | SetupsScreener.tsx:746, 748 | **Matches / Status** | Capitalise. |

### E10. Pattern Screener — `#/pattern-screener`, `pages/PatternScreener.tsx`

10 headers, 7 cryptic, none with help.

**Persistence:** `sortColumn` is serialized by key; filters are under `pattern-screener`.

**Duplication:** the `<th>` (986–994) differs from `HIT_COLUMNS` (153–161).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Scope | PatternScreener.tsx:986 | **Ticker** | Symbol, pair or basket scanned. |
| Dir | PatternScreener.tsx:989 | **Bias** | Expected breakout direction. |
| Conf | PatternScreener.tsx:990 | **Confidence %** | Detector confidence (Min confidence filters on this). |
| R² | PatternScreener.tsx:991 | **Fit (R²)** | How well the boundary lines fit the pivots. |
| Touch | PatternScreener.tsx:992 | **Touches** | Pivots touching the boundaries. |
| Age | PatternScreener.tsx:993 | **Bars since end** | |
| End | PatternScreener.tsx:994 | **Pattern end** | |

### E11. Scanner — `#/scanner`, `pages/Scanner.tsx`, `components/ScannerReplay.tsx`

The tables are bucket, Singles (12), Pairs (13) and Replay (8). 24 cryptic headers.

**Existing help:** a title only on Q and on the Replay headers. The local `SortableHeader` (310) has no title prop.

**Persistence:** `singleSort` / `pairSort` by key; filters `scanner-singles` / `scanner-pairs`.

⚠ **Naming drift:** "Worked" vs "Won" vs "hit" all mean similar things on different tables.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| n (bucket) | Scanner.tsx:203 | **Days in bucket** | |
| {h} avg / hit | Scanner.tsx:204 | **Fwd {h}: avg · hit** | *Needs check:* the hit direction (`scannerSingle.ts:146`). |
| Q | Scanner.tsx:206, 373, 432 | **Quality** | \|20d avg\| × (20d hit − 50) × log10(n+1)/100. |
| Class | Scanner.tsx:368 | **Classification** | Workbook classification. |
| Dir / Setup | Scanner.tsx:372, 431 | **Trade** | Long/short implied by the bucket's 20d average (±0.3%). |
| Exp 20d | Scanner.tsx:374 | **Expected 20d move** | The bucket's average 20-day return. |
| Target $ | Scanner.tsx:375 | **20d target price** | Price × (1 + expected move). |
| Worked | Scanner.tsx:376, 435 | **% worked (20d)** | Share of bucket days where the trade direction paid over 20d. |
| n | Scanner.tsx:377, 436 | **Sample days** | Days in the best bucket. |
| HL | Scanner.tsx:378 | **Mean-revert half-life (d)** | Half-life of the 60-bar z-score. |
| A / B / A/B | Scanner.tsx:426–428 | **Leg A / Leg B / Ratio A÷B** | |
| Ratio 20d | Scanner.tsx:433 | **Expected ratio move 20d** | |
| Tgt ratio | Scanner.tsx:434 | **20d target ratio** | |
| A tgt (B flat) / B tgt (A flat) | Scanner.tsx:435–436 | **A target if B flat / B target if A flat** | |
| t (replay) | ScannerReplay.tsx:159 | **t-stat** | Mean ÷ SE across dates; ≥ 2 = evidence. |
| Won | ScannerReplay.tsx:160 | **% worked** | Share of trades that made money (date-averaged). |
| Early / Late | ScannerReplay.tsx:161–162 | **Next 20d, 1st half / 2nd half** | On the earlier / later half of the dates. |

### E12. MTF Setups — `#/mtf-setups`, `pages/MTFSetups.tsx`, `lib/hints/mtfSetups.ts`

13 headers, 8 cryptic.

**Existing help:** `hintTitle("mtf-col-*")`, but the hints are phrased "Sort by …". Rewrite them as definitions.

**Persistence:** `mtf-setups` (sort and filters), by key.

**Duplication:** the labels appear in the `<th>` (912–922), in `MTF_COLUMNS` (130–141) and in the expanded rows. "Now" here is the same concept as "Firing" on Universal.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Dir | MTFSetups.tsx:914 | **Trade** | Long = the combo preceded up moves. |
| Hit% | MTFSetups.tsx:915 | **Hit target {H}** | Entries whose favourable excursion reached Target% within the horizon. |
| Win% | MTFSetups.tsx:916 | **Right sign {H}** | Entries whose horizon return had the setup's sign. |
| Avg | MTFSetups.tsx:917 | **Avg return {H}** | Signed, not flipped for shorts. |
| t | MTFSetups.tsx:918 | **t-stat** | Entries overlap. |
| N | MTFSetups.tsx:919 | **Entries** | Accepted entries after cooldown. |
| Freq/yr | MTFSetups.tsx:920 | **Entries / yr** | |
| Now | MTFSetups.tsx:922 | **Live now** | Every leg true on the latest bar. |

### E13. Similar Setups — `pages/SimilarSetups.tsx` and `components/ChartsSimilarSetupsPanel.tsx`

19 cryptic headers across the per-ticker, consensus and matches tables and the Charts panel.

**Persistence:** `perTickerSort` and `matchSort` are serialized by key. Filters are under `similar-per-ticker`, `similar-consensus`, `similar-matches` and `charts-similar-setups`.

**Duplication:**
- The same idea is labelled 4 ways: "Hit L 3M %" (169), "L hit %" (181), "L hit% (Δ)" (1228), and "L hit" (Setups Screener).
- `z`/`dist`/`fwd` are written separately in two files.
- The local `SortHeader` function (970) shadows the lib component's name.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| # matches / N (consensus) | SimilarSetups.tsx:1022, 1223 | **Matches** | Past setups matched. |
| Med 1M…1Y / med 1M…1Y | SimilarSetups.tsx:1023–1026, 1224–1227 | **Median fwd 1M…1Y** | |
| Hit L 3M / Hit S 3M | SimilarSetups.tsx:1027–1028 | **% up 3M / % down 3M** | |
| L hit% (Δ) / S hit% (Δ) | SimilarSetups.tsx:1228–1229 | **% up 3M (vs normal) / % down 3M (vs normal)** | Hit rate, with the pp gap to the base rate in brackets. |
| dir 3M | SimilarSetups.tsx:1230 | **3M call** | Arrow from the sign of the 3M median. |
| dist | SimilarSetups.tsx:2875; ChartsSimilarSetupsPanel.tsx:619 | **Similarity distance** | Lower = more similar. |
| wt % | SimilarSetups.tsx:2886 | **Kernel weight %** | This match's weight in the kernel average. |
| fwd 1M…1Y | SimilarSetups.tsx:2896–2926; ChartsSimilarSetupsPanel.tsx:620–623 | **Fwd 1M…1Y** | Return after the matched date. |

### E14. Analogs — `pages/Analogs.tsx`, `components/AnalogPeers.tsx`, `components/AnalogRegime.tsx` (Rank: see A12)

22 cryptic headers, though these are mostly plain English already. Help is in footnote paragraphs. Nothing is persisted.

⚠ **Naming drift:**
- "vs normal" / "vs ordinary" / "Edge"
- "Normal" / "Ordinary day"
- "Up %" / "Hit"
- the luck-odds columns, worded three different ways

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Days (main) | Analogs.tsx:510 | **Matching days** | Days that met every condition. |
| horizon cols | Analogs.tsx:513, 633, 667 | **Median fwd {h} / Fwd {h}** | |
| vs normal | Analogs.tsx:548 | **vs normal** (keep; unify) | Median minus the every-day median. |
| Random did this well | Analogs.tsx:548 | **Luck odds** | How often random dates did this well. Lower = better. |
| After all tests | Analogs.tsx:548 | **Luck odds (adj. for {tests} tests)** | Adjusted for multiple testing. |
| Earlier half / Later half | Analogs.tsx:548 | **1st half vs normal / 2nd half vs normal** | |
| Walk-forward | Analogs.tsx:548 | **Called right (walk-fwd)** | Episodes whose direction prior episodes called correctly. |
| Missed | Analogs.tsx:666 | **Missed condition** | The condition this near-miss date failed. |
| t (by month) | AnalogPeers.tsx:134 | **t-stat (by month)** | Clustered by month. |
| Shifted did this well / After all horizons | AnalogPeers.tsx:134 | **Luck odds (shifted dates) / Luck odds (adj.)** | |
| Today (peers) | AnalogPeers.tsx:170 | **Today's reading** | |
| Gap | AnalogRegime.tsx:108, 175 | **Regime A − B** | How much better it did in A than in B, each vs its own normal. |
| Random split did this well / After all splits | AnalogRegime.tsx:108, 175 | **Luck odds / Luck odds (adj.)** | Share of slid regime series giving a gap this wide. |

### E15. HARSI MTF Deciles — `components/harsi/HarsiDecilesView.tsx`

10 cryptic headers. Nothing is persisted. The CSVs (619, 642) are separate.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| W ↓ · D → | HarsiDecilesView.tsx:216 | **Weekly RSI decile (rows) × Daily (cols)** | |
| W only / D only | HarsiDecilesView.tsx:218, 245 | **Weekly alone / Daily alone** | The decile's result ignoring the other timeframe. |
| Cell (W × D) | HarsiDecilesView.tsx:517 | **Today's cell** | Today's weekly × daily decile. |
| Cell n | HarsiDecilesView.tsx:517 | **Cell sample** | Past events in that cell. |
| Cell avg | HarsiDecilesView.tsx:517 | **Cell avg fwd {H}** | |
| vs baseline | HarsiDecilesView.tsx:517 | **vs normal {H}** | Cell avg − unconditional avg. |
| Hit | HarsiDecilesView.tsx:517 | **% up {H}** | |
| Train excess / Test excess / Test n | HarsiDecilesView.tsx:566 | **vs normal (train) / vs normal (test) / Test sample** | |

### E16. Alerts and Market Hours

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| new | Alerts.tsx:224 | **New hits** | Hits not seen in the previous run. |
| time | Alerts.tsx:224 | **Run time** | Seconds the run took. Capitalise all 6 headers. |
| Pre | MarketHours.tsx:217 | **Pre-market** | The session before the open. |
| Post | MarketHours.tsx:221 | **After-hours** | The closing auction and later session. |

Market Hours `mh-col-*` hints are already good definitions.

## F. Optimizer family and shared analysis panels

**Persistence: renaming is safe.**
- Sort is saved by key, either through `useTableSort` (persist keys `rsiregime`, `momentum-main`, `combooptimizer`, `oscillators`, `rangeoptimizer-bands`, `evaluator-hitconditions`, `signalengine`) or in local state keyed by column key (MA/ROC `runSort`, HARSI `sortState`, DualMA `sortKey`, ZScore `matrixSort`, TVA `sortBy`, Evaluator signal-log `sortKey` = horizon id).
- Presets (`lib/optimizerPresets.tsx`) store control values plus filters by key. Sort and results are stripped.
- No probe matches on header text.

### F0. Shared optimizer columns: one `lib/optimizerColumns.ts` catalog fixes 9 pages

The same columns appear in four kinds of table:
- **Results tables:** MA 2889–2910 (filters 1230–1247), ROC 3107–3128 (1310–1336), RSI 1898–1935 (161–186), Momentum 1834–1848 (781–796), Oscillators 2137–2151 (1145–1173), HARSI 2630–2706 (286–313), SlowStoch 1226–1231 (215–241), TVA 1221–1226 (134–141).
- **Window tables:** MA 3078–3085, ROC 3399–3406, RSI 2196–2203, Momentum 1958–1965, Oscillators 2314–2321.
- **Screen tables:** Momentum 1471–1476, Combo 1855–1860, ZScore 1314.
- **Grid tables:** MA 2598–2607 and 2648–2657, ROC 2806–2814 and 2921–2929.

`WINDOW_HEADER_COLS` in `optimizerCommon.ts` is defined but never used.

| Current (variants) | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Current Signal / Live Signal / Signal / Sig | all results tables | **Signal now** | What the best config says on the last bar. "→" = it fired on that bar. Green = bullish, red = bearish. |
| Side / Best Side / Dir | results | **Long / short** | Long = bullish signals scored as buys; Short = bearish signals scored as shorts. |
| Best Signal / Best Category | results | **Best signal type** | The signal category whose forward returns earned the score. |
| N / Sigs / # Sig / Signals | MA 2894, ROC 3112, HARSI 2681, SlowStoch 1230, TVA 1312, Combo | **Signals (n)** | How many times the best config fired, after min-hold spacing. Under 20 the score is penalised; under 10 treat it as anecdote. |
| Hit 1M…6M / Band 1M… / "1M hit" | results, grid, screen | **Hit target 1M %** (band mode: **In band 1M %**) | Share of signals whose path reached the target at ANY bar within 21/42/63/126 trading days. Band mode counts entries into [min, max]. |
| Avg 1M… / "1M avg" / "1M Ret" | results, grid, screen | **Avg fwd 1M %** | Mean close-to-close return from the signal bar to the horizon end. Raw sign: a good short shows negative. |
| PF 1M… | results, grid | **Profit factor 1M** | Winning returns ÷ losing returns at that horizon. ∞ = no losers. |
| Score | all | **Rank score** | **Needs check:** the scale differs. MA/ROC use the category composite (0–100, MACrossoverOptimizer:1529). Oscillators, HARSI and SlowStoch use ½ × composite + 0.4 × mean hit % (tops out near 90). The `COL_SCORE` hint is wrong for those pages. |
| Hz / Horizon | window tables | **Horizon** | Trading days after the signal: 1W = 5, 2W = 10, 1M = 21, 2M = 42, 3M = 63, 6M = 126. |
| Hit | window | **Hit target %** | Target reached inside the window. |
| Win | window | **Ended up %** | Share whose end-of-horizon return points the trade's way (size ignored). |
| Avg / Med | window | **Avg fwd % / Median fwd %** | Mean / median end-of-horizon return, raw sign. |
| Peak | window | **Avg best run-up %** | Average best running return inside the horizon. |
| Trough | window | **Avg worst dip %** | Average worst running return inside the horizon (the heat taken). |
| PF | window | **Profit factor** | |
| Bars since | screen | **Bars since signal** | Bars since the config last fired, at the run's frequency. |
| Actions / Charts / HC | results | **Actions** (spell out HC in the hover) | HC = open Hit Conditions. |

### F1. MA Crossover — `#/ma-crossover`, `pages/MACrossoverOptimizer.tsx`

About 22 cryptic headers, all from F0. Results and grid have `hintTitle` (lib/hints/maCrossover.ts:247–266). The screen and window tables have no help. The CSV (1536–1554) exports raw keys.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| N | MACrossoverOptimizer.tsx:2894 / 1236 | **Signals (n)** | See F0. |
| Value / "Value %" | MACrossoverOptimizer.tsx:2798 / 1253 | **Signal value now** | Latest value behind the signal: gap to MA, slope or curvature, by family (`lib/maSweep.ts:1101–1113`). *Needs check:* the "%" in the filter label. |
| Detail | MACrossoverOptimizer.tsx:2799 | **Signal detail** | Text description of the current state. |

### F2. ROC — `#/roc-optimizer`, `pages/ROCOptimizer.tsx`

About 25 cryptic headers: the F0 set plus the signal-dates table. The CSV (1683–1700) uses raw keys.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| 1M / 3M / 6M (signal dates) | ROCOptimizer.tsx:340–342 / 306–311 | **Fwd 1M % / Fwd 3M % / Fwd 6M %** | Close-to-close return 21/63/126 trading days after that signal. |

### F3. Dual MA — `#/dual-ma-optimizer`, `pages/DualMAOptimizer.tsx`

About 14 cryptic headers. Only the results table has help (`DUALMA_COL`). `statCols` (144–152) feeds 3 tables, but the `th` text is retyped in each. The CSV (758–771) uses raw keys.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Hit% | DualMAOptimizer.tsx:1023, 1127, 1542 / 145 | **Win rate** | Share of closed trades with a positive return. *This is a trade win rate, NOT the forward-target "Hit" on the other pages.* |
| Mean Ret | DualMAOptimizer.tsx:1026, 1128 / 146 | **Avg trade %** | Mean return per closed trade, sign-adjusted for shorts. |
| PF | DualMAOptimizer.tsx:1032, 1130 | **Profit factor** | Winning trade returns ÷ \|losing trade returns\|. |
| MaxDD | DualMAOptimizer.tsx:1035, 1131 | **Max DD %** | Worst peak-to-trough drop of the compounded equity curve. |
| Total Ret | DualMAOptimizer.tsx:1038, 1132, 1544 | **Total return %** | Compounded return of all trades. |
| vs B&H | DualMAOptimizer.tsx:1041 / 156 | **vs buy & hold** | Total return minus buy-and-hold over the same bars. |
| Entry Bar / Exit Bar | DualMAOptimizer.tsx:1409–1410 / 170–171 | **Entry bar # / Exit bar #** | Bar index. Showing dates would be better (content follow-up). |
| Bars | DualMAOptimizer.tsx:1411 / 172 | **Bars held** | Trade length in bars. |
| Entry Px / Exit Px | DualMAOptimizer.tsx:1412–1413 | **Entry price / Exit price** | |
| Position | DualMAOptimizer.tsx:1540 | **Position now** | Long / short / flat on the last bar. |

### F4. RSI Regime — `#/rsi-regime`, `pages/RSIRegimeOptimizer.tsx`

About 17 cryptic headers, from F0 plus the row below. SortHeader titles use `rsi-col-*`. The CSV (1001–1013) uses raw keys and **leaves out PF**.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| RSI | RSIRegimeOptimizer.tsx:1901 / 166 | **RSI now** | Latest RSI of the best config's period (0–100). Green ≤ 40, red ≥ 60. |

### F5. Momentum — `#/momentum`, `pages/MomentumOptimizer.tsx`

About 18 cryptic headers, all from F0. Rename "Best Category" to **Best signal type** (a class = momentum percentile × revision trend). The CSV (1146–1162) has no PF, and the results table has no Signals (n) column.

### F6. Combo — `#/combo-optimizer`, `pages/ComboOptimizer.tsx`

About 10 cryptic headers. Results have help (`COMBO_COL`); the screen table has none. The CSV (1050–1065) uses raw keys.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Dir | ComboOptimizer.tsx:1487 / 165 | **Long / short** | Buy = bullish trigger events as longs; Sell = bearish ones as shorts. |
| Base {h} | ComboOptimizer.tsx:1490 / 168 | **Trigger-alone hit {h} %** | Hit rate of the trigger with no filters, at the same horizon. |
| Lift / "Lift %" | ComboOptimizer.tsx:1491 / 169 | **Hit lift (pp)** | Hit − Base, in percentage points. The filter's "%" is wrong. *This is a different metric from Range's Lift.* |
| HC | ComboOptimizer.tsx:1494 | **Hit conditions** | Opens the Hit Conditions panel. |

### F7. Oscillators — `#/oscillators`, `pages/Oscillators.tsx`

About 13 cryptic headers. Full `hintTitle` coverage (`osc-col-*`); this is the only window table with help. The value label is computed twice (filter 1146 and `valueColLabel`).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| %K / EWO / EWO % | Oscillators.tsx:2138 / 1146 | **%K now / EWO now** | Latest slow %K (0–100), or EWO in price units or % of the slow average. |

### F8. HARSI — `#/harsi-optimizer`, `pages/HarsiOptimizer.tsx`

About 22 cryptic headers. Best Config and Side (2679–2680) have no help, and neither does the detail table. The CSV (1554–1566) uses camelCase keys.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| RSI | HarsiOptimizer.tsx:2644 / 290 | **HA-RSI now** | Latest centred HA-RSI (0 = RSI 50). |
| K / D | HarsiOptimizer.tsx:2651, 2658 / 291–292 | **HA Stoch %K now / %D now** | Latest HA stochastic, −50 to +50. |
| HA | HarsiOptimizer.tsx:2665 / 293 | **HA close now** | Latest smoothed Heikin-Ashi close. |
| Sigs | HarsiOptimizer.tsx:2681, 362 | **Signals (n)** | See F0. |
| {h} (detail) | HarsiOptimizer.tsx:365 | **Hit target {h} %** | Hit rate per horizon for that config. |
| PF best | HarsiOptimizer.tsx:368 | **Best profit factor** | Highest PF across the horizons. |

### F9. Range — `#/range-optimizer`, `pages/RangeOptimizer.tsx`

About 12 cryptic headers. Every header has `hintTitle` (`range-band-col-*`), but no header names the horizon; insert `horizonLabel` live. The CSV headers (1217–1230) differ from both the filter labels (782–799) and the `th` text (919–938).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Hits | RangeOptimizer.tsx:920 / 784 | **Bars in band** | Bars that fell in this band (in-sample under walk-forward). *Not a target hit.* |
| Win % | RangeOptimizer.tsx:921 | **Up after %** | Share of the band's forward returns above zero. |
| μ Ret | RangeOptimizer.tsx:922 / 786 | **Avg fwd {h} %** | Mean forward return of the band's bars. |
| Med | RangeOptimizer.tsx:923 | **Median fwd {h} %** | |
| σ | RangeOptimizer.tsx:924 / 788 | **Return σ %** | Std dev of the band's forward returns. |
| Lift | RangeOptimizer.tsx:925 | **vs all bars (pp)** | Band mean − baseline mean over all eligible bars. |
| t-stat | RangeOptimizer.tsx:926 | **t-stat** (keep) | Lift ÷ (σ/√bars). Overlapping windows inflate it. |
| OOS Hits | RangeOptimizer.tsx:930 | **Test bars in band** | Out-of-sample bars in the band (walk-forward). |
| OOS μ | RangeOptimizer.tsx:932 | **Test avg fwd %** | Out-of-sample mean forward return. |
| OOS Lift | RangeOptimizer.tsx:933 | **Test vs all bars (pp)** | OOS band mean − OOS baseline. Amber if the sign flipped. |
| OOS Win% | RangeOptimizer.tsx:934 | **Test up after %** | |
| Now | RangeOptimizer.tsx:938 | **In band now** | ● if the last bar is in the band; in pool mode, the tickers in it. |

### F10. Z-Score — `#/z-optimizer`, `pages/ZScoreOptimizer.tsx`

About 30 cryptic headers. Only the heatmap has help, and `Z_COL` has one entry. The inline array (1314) and the filters (237–244) carry separate copies of the labels. The CSV (1076–1086) uses raw keys.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Best (strip, heatmap) | ZScoreOptimizer.tsx:1668, 1606 / 938, 952 | **Best window** | Look-back with the top score (· d = frac-diff order). |
| 21d (1M)… (heatmap) | ZScoreOptimizer.tsx:1598 / 951 | **Score @ 21d (1M)** | Composite score using that z-window. |
| Window | ZScoreOptimizer.tsx:1725 | **Z window** | Look-back the z-score is computed over. |
| Type | ZScoreOptimizer.tsx:1726 | **Breakout / reversion** | BRK = extreme-crossing breakout row; REV = reversion row. |
| Buy Sig / Sell Sig | ZScoreOptimizer.tsx:1727–1728 / 963–964 | **Buy signals (n) / Sell signals (n)** | |
| Buy Hit {h} / Sell Hit {h} | ZScoreOptimizer.tsx:1729, 1731 | **Buy: hit target {h} % / Sell: hit target {h} %** | Hit definition from F0, per side. |
| Buy Avg / Sell Avg {h} | ZScoreOptimizer.tsx:1730, 1732 | **Buy: avg fwd {h} % / Sell: avg fwd {h} %** | |
| PF {h} | ZScoreOptimizer.tsx:1733 / 971–974 | **Profit factor {h} ({side})** | *Ambiguous:* it shows the buy side if there are buys, otherwise the sell side. Name the side or split the column. |

### F11. Slow Stoch — `#/slow-stoch-optimizer`, `pages/SlowStochOptimizer.tsx`

About 19 cryptic headers. The detail table has no help. The labels are copied between the array (1226–1231) and the filters (215–241).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Slow K / Slow D | SlowStochOptimizer.tsx:1227 / 219–220 | **%K now / %D now** | Latest Slow %K / %D of the best config (0–100). |
| Sigs, {h}, PF best | SlowStochOptimizer.tsx:1230, 1394–1396 | As HARSI | |

### F12. TVA — `#/tva-optimizer`, `pages/TVAOptimizer.tsx`

About 16 cryptic headers and **no help at all**. The strip says "Sig" while its filter says "Signal" (1223 vs 136). The CSV (756–758) exports Bull P / Bear P columns that are not on screen.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Sig | TVAOptimizer.tsx:1223 / 136 | **TVA state now** | BULL / BEAR / FLAT = sign of the TVA oscillator on the last bar (`lib/tvaSweep.ts:165`). |
| Dir | TVAOptimizer.tsx:1224, 1311 / 137, 145 | **Long / short** | Best direction (L / S in the config table). |
| # Sig | TVAOptimizer.tsx:1312 / 146 | **Signals (n)** | |
| Score (config table) | TVAOptimizer.tsx:1313 / 147 | **Rank score** | *Needs check:* this is `composite.score` here but `bestScore` in the strip. Are they the same scale? |
| HC | TVAOptimizer.tsx:1314 | **Hit conditions** | |
| {h} Hit / {h} Ret | TVAOptimizer.tsx:1315–1316 / 148–155 | **Hit target {h} % / Avg fwd {h} %** | |

### F13. Evaluator panel (shared by all 12 optimizer pages) — `components/EvaluatorPanel.tsx`

About 15 cryptic headers. Full `hintTitle` coverage (`lib/hints/evaluatorPanel.ts:41–170`). The Hit Conditions labels are written in both `SortHeader` and `hcColumns` (1935–1950).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| N | EvaluatorPanel.tsx:1526 | **Signals (n)** | Signals with an endpoint at this horizon. |
| Hit / Win | EvaluatorPanel.tsx:1532, 1539 | **Hit target % / Ended up %** | Definitions as in F0. |
| Avg / Median | EvaluatorPanel.tsx:1541–1542 | **Avg fwd % / Median fwd %** | Raw sign. |
| Std | EvaluatorPanel.tsx:1548 | **Return σ %** | Sample std dev of endpoint returns. |
| t | EvaluatorPanel.tsx:1555 | **t-stat** | Avg ÷ (Std/√N). \|t\| ≥ 2 ≈ 95%, but overlapping windows flatter it. |
| Max DD | EvaluatorPanel.tsx:1562 | **Avg worst dip %** | *Mislabelled:* this is the AVERAGE worst adverse excursion within the horizon, not an equity max drawdown. |
| 1W…6M (signal log) | EvaluatorPanel.tsx:1779 / 1623–1630 | **Fwd 1W %** (etc.) | Entry close to horizon end. ● = target touched. |
| Entry | EvaluatorPanel.tsx:1767 | **Entry price** | |
| Δ med | EvaluatorPanel.tsx:2137 / 1941 | **Hit − miss median** | Difference of medians, in indicator units. |
| \|d\| | EvaluatorPanel.tsx:2138 | **Effect size** | \|Cohen's d\|: 0.2 small, 0.5 medium, 0.8 large. |
| KS | EvaluatorPanel.tsx:2139 | **Separation (KS)** | Largest gap between the hit and miss distributions, 0–1. |
| AUC | EvaluatorPanel.tsx:2140 | **Hit odds (AUC)** | P(hit value > miss value). 0.5 = none. |
| p / q | EvaluatorPanel.tsx:2141–2142 | **p (raw) / q (FDR-adj.)** | KS p; Benjamini–Hochberg q. Trust q < 0.05. |
| n hit / n miss | EvaluatorPanel.tsx:2143–2144 | **Hits (n) / Misses (n)** | |

### F14. Signal Engine (Charts side panel) — `components/SignalEngineAnalyzer.tsx`

About 9 cryptic headers, none with help.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Now | SignalEngineAnalyzer.tsx:1618 | **Value now** | Latest indicator value. |
| Firing | SignalEngineAnalyzer.tsx:1619 | **Firing now** | LONG / SHORT if today's value is in a signal zone. |
| 20d edge | SignalEngineAnalyzer.tsx:1620 | **Avg fwd 20d %** | Mean 20-day return after past triggers (5+ needed). Raw, with no baseline, so "edge" overstates it. |
| Hit | SignalEngineAnalyzer.tsx:1621 | **Ended up 20d %** | Share of triggers whose 20-day return went the trigger's way (sign only). |
| n | SignalEngineAnalyzer.tsx:1622 | **Bars in current bucket** | History bars in today's value bucket. |
| Trig | SignalEngineAnalyzer.tsx:1623 | **Triggers (n)** | Past trigger events. |
| 5d/10d/20d/60d avg/hit | SignalEngineAnalyzer.tsx:1795–1798 | **Fwd 5d: avg % / up %** (etc.) | For bars in this bucket. |
| Q | SignalEngineAnalyzer.tsx:1799 | **Bucket quality** | \|avg20\| × (hit20 − 50) × log10(n+1) / 100, signed. \|Q\| ≥ 1.5 is highlighted. |

### F15. Quick Analyze and Find Best MA (Charts panels)

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Conditional Y / Full-sample Y | QuickAnalyzePanel.tsx:519–520 | **Y when X is like now / Y, all history** | Y stats over bars where X sat in today's percentile band, vs all bars. |
| Hug | FindBestMAPanel.tsx:227 | **Tracks price** | exp(−mean\|price−MA\|/price). Higher = tighter. |
| S/R | FindBestMAPanel.tsx:228 | **Bounce rate** | Share of touches that bounced without crossing. |
| Trend | FindBestMAPanel.tsx:229 | **Regime split** | Gap between forward returns above vs below the MA, mapped to 0–1. |
| Comp | FindBestMAPanel.tsx:230 | **Overall** | Cube root of hug × S/R × trend. The header and the "Best Overall" button disagree. Reuse `MODE_DESCRIPTIONS` text. |

**Section notes.** The same word means different things across these pages; this is the biggest readability problem in the group:
- **"Hit"** = target touched (optimizers), trade win rate (DualMA), or sign-correct at 20d (Signal Engine).
- **"Hits"** = bars in band (Range).
- **"Win"** = endpoint sign (window tables) vs return > 0 (Range).
- **"Lift"** = hit-rate points (Combo) vs return points (Range).
- **"Max DD"** = average adverse excursion (Evaluator) vs equity drawdown (DualMA).
- **"Score"** is on different scales on different pages.

Data gaps:
- The RSI and Momentum CSVs drop PF.
- The Momentum results table has no Signals (n) column.
- The Z-Score PF column switches sides without saying so.
- DualMA trades show bar indexes, not dates.

## G. Correlation, Macro, Yield Corr, PCA, Fundamentals and data panels

These files have no table headers, so they are out of scope: CorrelationPanel, LeadLagChart, Macro, SensitivityHub, RatesForward, YieldCorrelation (shell and KPI tiles), yieldcorr/SpreadTA, yieldcorr/shared, Scatter, Walls, WallOverview, WallPage, WallInfoPopover, WallLauncher, FundamentalsCoveragePanel, SeriesHealthPanel, TickerRenamesPanel and SupportResistance (a re-export shim).

Nothing in this group is keyed by label. Every sort and filter persists by column key.

### G1. Correlation › Driver scan — `#/correlation`, `pages/Correlation.tsx:489–502`, `lib/hints/correlation.ts:268–287`, CSV `lib/driverScan.ts:463`

11 headers, 6 cryptic.

- **Help:** `hintTitle("driver-col-*")` on every header.
- **Persistence:** `useTableSort(...,"correlation-drivers")` and filters `corr-drivers`, both by key.
- **Duplication:** each label is written 3× (SortHeader, `DRIVER_FILTER_COLUMNS` 439–448, hint text). The filter labels already differ from the headers ("Window (d)", "Lag (d)"). The CSV uses machine names.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Best \|ρ\| | Correlation.tsx:495 (filter :442) | **Peak corr** (\|r\|) | Largest \|correlation\| across 6 windows × 11 lags; the signed value is in brackets. It is the best of 66 tries. |
| Spearman | Correlation.tsx:496 (:443) | **Rank corr** | Spearman at the same window and lag. Close to Peak corr = not outlier-driven. |
| Window | Correlation.tsx:497 (:444) | **Best window (d)** | Lookback in trading days (30–756) where the correlation peaked. |
| Lag | Correlation.tsx:498 (:445) | **Lead / lag (d)** | Offset at the peak. + = factor leads the stock, − = stock leads, 0 = same day. |
| Stability | Correlation.tsx:499 (:446) | **Holds across windows** | Average best correlation at each window. Near Peak corr = holds at every horizon. |
| p-val | Correlation.tsx:500 (:447) | **p-value (optimistic)** | Two-sided p of the peak; green < 0.05. It overstates significance (best of 66, overlapping windows). |

### G2. Correlation › Dislocations › Idio (names vs peers) — `Correlation.tsx:1605–1613`, filters 903–912, CSV `lib/correlationDislocationScan.ts:247`

9 headers, 6 cryptic.

- **Help:** `hintTitle("disloc-idio-col-*")`.
- **Persistence:** `correlation-idio` / `corr-disloc-names`, by key.
- **Duplication:** the filter label is "Rel ret %" while the header is "Rel ret".
- **⚠ Name clash:** "z" here is peer-correlation z, while the sibling pairs table has "Spread z" and "Leg z". `{W}` = the scan window (default 60 bars).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Peers | Correlation.tsx:1608 | **Peers used** | Subindustry peers with enough history (at least 4 needed). |
| Hist ρ̄ | Correlation.tsx:1609 | **Usual peer corr** | Average rolling correlation to peers over its whole history. |
| Now ρ̄ | Correlation.tsx:1610 | **Peer corr now ({W}d)** | Current average rolling correlation to peers over the scan window. |
| z | Correlation.tsx:1611 | **Peer corr z** | How unusual today's peer correlation is (σ). Red at \|z\| ≥ 2; negative = decoupling. |
| Rel ret | Correlation.tsx:1612 | **Return vs peers ({W}d, %)** | Window return minus the subindustry average. |
| Side | Correlation.tsx:1613 | **Long / short** | Candidate side, from the sign of Return vs peers. |

### G3. Correlation › Dislocations › Pairs — `Correlation.tsx:1667–1681`, filters 913–927, hints correlation.ts:369–400, 519

15 headers, 11 cryptic.

- **Help:** `hintTitle("disloc-col-*")`, plus a `HintExplainer` on Type.
- **Persistence:** `correlation-dislocations` / `corr-disloc-pairs`, by key.
- **Duplication:** up to 4 copies. The filter labels differ from the headers ("1H z (of ρ · z)", "Spread z (signed)", "MR half-life (d; blank = not MR)", "Leg z (max \|A\|,\|B\|)").
- **⚠ Name clash:** "Spread" (A−B return) vs "Spread z" (log-price spread z).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Hist ρ (D) | Correlation.tsx:1669 | **Usual corr (daily)** | Mean daily rolling correlation over the pair's whole history. |
| 1H ρ · z | Correlation.tsx:1670 | **Hourly corr · z** | Current hourly rolling correlation and its z vs hourly history. Sorts by z. |
| D ρ · z | Correlation.tsx:1671 | **Daily corr · z** | Same on daily bars. |
| W ρ · z | Correlation.tsx:1672 | **Weekly corr · z** | Same on weekly bars. |
| Gap | Correlation.tsx:1673 | **TF z gap** | \|z of the broken timeframe − z of the calm anchor timeframe\|. |
| Δρ 20d | Correlation.tsx:1674 | **Corr change 20d** | Change in the daily rolling correlation over 20 bars. Red = falling more than 0.05. |
| Spread z | Correlation.tsx:1675 | **Price spread z** | z of the log-price spread A − B (signed; purple at \|z\| ≥ 2). Sorts by \|z\|. |
| MR·HL | Correlation.tsx:1676 | **Reverts? half-life (d)** | Spread mean-reverting (Dickey–Fuller t ≤ −2.86)? If yes, the half-life; ✗ = no basis to revert. |
| Leg z A·B | Correlation.tsx:1677 | **Who moved (z A · B)** | Each leg's window return z-scored vs its own history. |
| Type | Correlation.tsx:1678 | **Signal type** | DECOR = correlation collapsed, HYPER = unusually tight, STRETCH = spread extreme with correlation intact, RECOUPLE = healing. |
| Spread | Correlation.tsx:1679 | **A − B return ({W} bars, %)** | Cumulative A minus B return over the window (signed). |

### G4. Correlation › Pair › TF divergence — `Correlation.tsx:2079–2084`, hints correlation.ts:533–538

6 headers, 5 cryptic. `hintTitle` on each. Not sortable.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| TF | Correlation.tsx:2079 | **Bar size** | Frequency the rolling correlation is computed on (1H/D/W/M). |
| Current ρ | Correlation.tsx:2080 | **Corr now ({window})** | Latest rolling correlation on this bar size. |
| Hist μ ± σ | Correlation.tsx:2081 | **Usual corr (avg ± σ)** | Mean and std dev of that rolling correlation over its history. |
| Z | Correlation.tsx:2082 | **Corr z** | (Now − usual) ÷ σ. \|z\| ≥ 2 = dislocation. |
| Pctile | Correlation.tsx:2083 | **Corr %ile (0–100)** | 0 = most decoupled ever, 100 = most coupled. |

### G5. Correlation › Clusters + HRP weights — `Correlation.tsx:5678`, CSV 5626

3 headers, 2 cryptic. No help. The CSV header (`label,cluster,hrpWeightPct,dailyVolPct`) differs from the display labels.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| name | Correlation.tsx:5678 | **Name** | Series or ticker. |
| HRP wt | Correlation.tsx:5678 | **Risk-parity weight %** | Hierarchical Risk Parity weight over the correlation clusters; sums to 100%. |
| vol/d | Correlation.tsx:5678 | **Daily vol %** | Std dev of daily returns over the window. |

The Universe matrix (2173–2180) headers are dynamic series names with full-spec `title=`. Nothing is cryptic there.

### G6. Sensitivity › Macro sensitivity — `#/macro-sensitivity`, `pages/MacroSensitivity.tsx:724–742`, filters 118–133, CSV 442

16 headers, 14 cryptic.

- **Help:** native `title=` from the column tuples. Sym, Group and N have none.
- **Persistence:** `macro-sens` sort and filters, by key.
- **Duplication:** the headers and filter labels already disagree ("t" vs "t raw", "R²" vs "R² raw %", "Roll β now" vs "Rolling β now").
- **Units:** `{unit}` = "% per +100bp" or "% per +1%".

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Sym | MacroSensitivity.tsx:725 | **Ticker** | |
| β raw | MacroSensitivity.tsx:727 | **Beta to factor** ({unit}) | Return per factor move, factor-only regression. Negative = falls when the factor rises. |
| t | MacroSensitivity.tsx:728 | **t-stat** | OLS t of Beta to factor; bold at \|t\| ≥ 2. |
| R² | MacroSensitivity.tsx:729 | **R² (factor only)** | Variance the factor alone explains. |
| Corr | MacroSensitivity.tsx:730 | **Corr to factor** | Correlation of returns with factor changes over the lookback. |
| β ctrl | MacroSensitivity.tsx:732 | **Beta ex-market** ({unit}) | Factor beta with the {market} return held constant. |
| t ctrl | MacroSensitivity.tsx:733 | **t-stat ex-market** | t of Beta ex-market. |
| β mkt | MacroSensitivity.tsx:734 | **Market beta** | Beta to {market} in the same two-factor regression. |
| R² ctrl | MacroSensitivity.tsx:735 | **R² (factor + market)** | Variance explained by factor plus market. |
| Roll β now | MacroSensitivity.tsx:737 | **Beta now ({N}-period)** | Latest rolling beta over {rollWindow} periods (ex-market if a control is set). |
| Pctile | MacroSensitivity.tsx:738 | **Beta now %ile** | Where today's rolling beta sits in its own history; 0 = most negative. |
| β rising | MacroSensitivity.tsx:740 | **Beta when factor rising** | Beta over periods when the factor rose over the trailing {regimeWindow}. |
| β falling | MacroSensitivity.tsx:741 | **Beta when factor falling** | Same, over falling periods. |
| N | MacroSensitivity.tsx:742 | **Periods** | Observations in the regression. |

### G7. Macro Regime per-ticker table — `#/regime`, `pages/MacroRegime.tsx:1001–1036`, filters 941–948

13 sortable headers: 4 regime groups × 3 sub-headers. 8 cryptic instances.

- **Help:** the local `SortableHeader` (966) has only `title="Sort by …"`.
- **Persistence:** `sortColumn` = `"GOLDILOCKS:annReturn"`-style key, saved in the workspace; filters `macro-regime`. By key.
- **⚠ Name clash:** the aggregate cards call the same stat "Hit Rate" (1480).

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Ann Ret (×4) | MacroRegime.tsx:1018 | **Ann. return in regime** | Geometric annualised return using only the months in this regime. |
| Hit % (×4) | MacroRegime.tsx:1024 | **% up months** | Share of the regime's months with a return ≥ 0. Use the same name on the card. |
| Sharpe (×4) | MacroRegime.tsx:1030 | **Sharpe** (keep; add hover) | (Ann. return − 2%) ÷ annualised monthly vol, regime months only. |

### G8. PCA — `#/pca`, `pages/PCA.tsx`: loadings 427–437, residual table 547–573, filters 478–487

k factor columns plus 3 + k residual headers. No header help.

- **Persistence:** `residSortKey` in useState plus the workspace; filters `pca-residuals`. By key.
- **Compute:** `lib/pcaMath.ts:392–480`.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| PC1…PCk (+ % below) | PCA.tsx:432 | **Factor 1** (explains x%) | Principal component; PC1 is usually the market. Cell = the name's loading. |
| Resid Z | PCA.tsx:559 | **Idio move z (last day)** | Latest-day return the factors don't explain, in σ of its residual. Sorts by \|z\|. |
| Half-life | PCA.tsx:565 | **Revert half-life (d)** | Trading days for half a residual shock to fade (AR(1)); ∞ = not reverting. |
| β1…βk | PCA.tsx:572 | **Beta to F1…Fk** | Regression loading on factor n. |

### G9. Yield Corr — `#/yield-correlation`, `pages/yieldcorr/views.tsx`

**Stat Tests** (192–194): 9 headers, 5 cryptic. No help except a note under the table.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| r | views.tsx:193 | **Corr** | Full-period Pearson of daily returns vs daily yield changes (bp). |
| Raw N | views.tsx:193 | **Days** | Daily observations. |
| Eff. N | views.tsx:193 | **Effective days** | Days after the autocorrelation adjustment N·(1−ρxρy)/(1+ρxρy). |
| Adj. SE | views.tsx:193 | **Std error (adj.)** | Standard error of the correlation using Effective days. |
| Sig. | views.tsx:194 | **Significant (5%)** | Yes if the adjusted two-sided p < 0.05. |

**Curve Ranking** (257–263, `RANK_COLS`; filters 266–277): 11 headers, 6 cryptic. No help. The sort persists through the workspace and the filters through `yc-ranking`, by key. `RANK_COLS` and `RANK_FILTER_COLUMNS` are verbatim copies.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Corr vs Δ(2s10s) | views.tsx:259 | **Corr to 2s10s chg** | Correlation of daily returns with the daily 10Y−2Y spread change. + = benefits from steepening. |
| Beta vs Δ(2s10s) | views.tsx:259 | **Beta to 2s10s** (% per bp) | OLS daily return per 1bp spread change. |
| R² | views.tsx:260 | **R² (2s10s)** | Variance explained by 2s10s changes. |
| 1Y Corr / 3Y Corr | views.tsx:261 | **Corr to 2s10s, 1Y / 3Y** | Same over the last 1/3 years (blank if fewer than 60/180 days). |
| Sig. | views.tsx:262 | **Significant (5%)** | 2s10s correlation p < 0.05 after the effective-N adjustment. |
| Corr vs Δ10Y (optional) | views.tsx:258 | **Corr to 10Y chg** | |

**Regime** (398) and **Sector Map** (504–506): 9 cryptic between them.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Obs | views.tsx:398 | **Days** | Daily observations in this rate regime. |
| vs 2Y / vs 5Y / vs 10Y (Regime) | views.tsx:398 | **Corr to 2Y / 5Y / 10Y chg** | Correlation of daily return vs yield change, on days in this regime (trailing 126-day 10Y change). |
| REITs | views.tsx:505 | **# REITs** | Names averaged in the sector. |
| vs 2Y / 5Y / 10Y (Sector Map) | views.tsx:506 | **Avg corr to 2Y / 5Y / 10Y chg** | Average of member correlations with daily yield changes. |
| vs Curve | views.tsx:506 | **Avg corr to 2s10s chg** | The same against the daily 10Y−2Y change. |

Corr Matrix (152, 163) is clear. Optionally rename "Δ2Y Yield" to **2Y yield chg (bp/day)**.

### G10. Data Management › Fundamentals — `components/FundamentalsPanel.tsx:104–109, 138–144, 466–473`

21 headers, 7 cryptic. The same count is called "Series" in two tables and "Metrics" in the third.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Series | FundamentalsPanel.tsx:107, 142 | **Line items** | Metric rows stored. Match the preview's wording. |
| FYE | FundamentalsPanel.tsx:109, 473 | **FY end** | Fiscal-year-end month and how it was found (sheet / guessed / override). |
| Periods | FundamentalsPanel.tsx:108, 143, 470 | **Period range** | First → last period, with counts. |
| Mode | FundamentalsPanel.tsx:140 | **Merge mode** | How the upload combined with existing data. |
| Qtrs | FundamentalsPanel.tsx:468 | **Quarters** | Quarterly periods found. |
| Yrs | FundamentalsPanel.tsx:469 | **Fiscal years** | Annual periods found. |

### G11. Fundamentals tear sheet — `components/FundamentalsTearSheet.tsx:253–263`

11 headers, 6 cryptic. **⚠ "2Y" reads as the 2-year Treasury** elsewhere in the app.

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| Row | FundamentalsTearSheet.tsx:253 | **Line item** | Metric row from the company's sheet. |
| 2Y | FundamentalsTearSheet.tsx:258 | **vs 2Y ago** | % change vs the same period 2 years earlier (percent rows: points). |
| History | FundamentalsTearSheet.tsx:259 | **Last 8 prints** | Sparkline of the last 8 periods. |
| Low / High | FundamentalsTearSheet.tsx:260–261 | **All-time low / high** | Extremes across every period of this cadence. |
| Concept | FundamentalsTearSheet.tsx:262 | **Maps to** | Cross-company concept this row stands for. |

### G12. Small panels

| Current | file:line | Proposed header | Hover definition |
|---|---|---|---|
| From (concept editor) | FundamentalsConceptEditor.tsx:137 | **Mapped by** | manual (your pick), sheet (workbook tag) or auto (name match). |
| Names (ratio source) | RatioSourcePanel.tsx:54 | **Tickers compared** | Names with both a computed and a reference ratio. |
| Typical gap | RatioSourcePanel.tsx:55 | **Typical gap (%)** | Median of each name's median \|computed ÷ other − 1\|. |

Charts data table (`components/DataTable.tsx`) and FundamentalsTable: their headers are dynamic series and period labels, and none are cryptic. Readability depends on series naming upstream.

**Section notes.** Three hand-rolled sortable headers should move to `SortHeader`: MacroRegime `SortableHeader` (966), PCA (549–573) and YC ranking (339). Optional non-header items: the Scatter KNN/backtest stat labels (Scatter.tsx ~2430–2555) and the YieldCorrelation KPI tiles ("Δ2Y vs Δ5Y").

## 5. Verification

### 5.1 Static check: `scripts/test-columns.ts` (Node, no browser)

- Import every `lib/**/*Columns.ts` catalog. For each one, assert:
  - every entry has a non-empty `help().does`;
  - the `header` is not symbol-only;
  - no two entries on one surface share a header;
  - `key` is not computed from `header`.
- **Static source scan** of `client/src/pages/**` and `client/src/components/**` for remaining raw header text:
  - `<th>…</th>` text nodes
  - `SortHeader label="…"`
  - `label:` inside arrays typed `FilterColumn`
  - CSV `head` arrays

  Flag any label that is:
  - (a) symbol-only (matches `^[\s≥≤↑↓→↔@σΔμρ±⅓×#\/·%*]+$`);
  - (b) 3 characters or fewer, with an alphabetic core not on the allow-list;
  - (c) a stop-list word with no qualifier: `Edge`, `Hit`, `Win`, `N`, `n`, `t`, `IC`, `PF`, `Occ`, `Ep`, `Mv`, `HL`, `OOS`, `WF`, `Score`, `Mean`, `Med`, `Avg`, `Pct`, `Pctile`, `Dir`, `Sig`, `Sigs`, `Q`, `Δ`.

  Allow-list (standard terms): `P/E`, `P/FFO`, `P/AFFO`, `FFO`, `EPS`, `RSI`, `ATR`, `ADV`, `YTD`, `1M`/`3M`/`6M`/`12M`/`1Y`, `z`, `R²`, `Beta`, `Corr`, `Ticker`, `Name`, `Date`, `#` (only when its hover says "Rank").
- Run it in report-only mode in P0 to baseline the offender list (~970 rows). Then make it fail CI for pages already migrated (a per-page "done" list).

### 5.2 Runtime probe: `verify-headers.mjs` (headless Chrome)

Base it on `verify-full-crawl.mjs` / `verify-hints.mjs`.

**For each routed page and each tab or view toggle that shows a table:**
1. Collect every `thead th` (and the Detector `<div>` header grid on Levels): its visible `innerText`, its `data-col` key and any `data-hint`.
2. **Fail** when:
   - the header text is symbol-only, or 3 characters or fewer and not on the allow-list;
   - the header has no `data-hint` (or `data-hint-id` resolving to a catalog entry);
   - two headers in one table have the same text (this keeps the `verify-full-crawl` dupHeaders check green);
   - the header still contains `whitespace-nowrap` and overflows its cell.
3. Hover a sample of headers (e.g. 4 per table). Assert the Radix tooltip mounts with the catalog text and that no native `title` comes along with it.
4. Where a CSV export exists, trigger it and assert its header row matches the catalog's `csv` field (or the visible headers, if the CSV policy says so).
5. Toggle the controls that rewrite headers and re-check:
   - Performance stat toggles (End/Max/Min, Avg/Median/Win/vs Subind/Hit)
   - Heatmap display mode
   - Optimizer Hit/Band
   - Pair Rank aggregation
   - Attribution window
   - Sigma frequency

**Usage, following repo conventions:**
- `node verify-headers.mjs [--only=/ranking,/pair-rank] [--base=…]`
- writes `headers-out/report.json` plus screenshots of failing tables

**Read-only:** reuse `verify-fit.mjs`'s page-level patch that refuses non-GET `/api` calls (except the read-only computation POSTs), so prefs and presets are never written.

### 5.3 Where and how to run (known gotchas)

- **localhost:5001 is a Docker container serving a BAKED build.** Source edits don't reach it until you run `docker build -t reit-viz:editable .` and recreate the container with both `-v reit-viz-data:/app/data -v reit-viz-db:/app/dbdata`.
- To check a *local* change, use the Vite verify server (`vite.verify.config.ts` in `reit-viz/`, untracked; port 5199 may already be running, so reuse it). It proxies `/api` and `/data` to 5001.
- Drive it with globally installed `puppeteer-core` via `createRequire("C:/Users/NickK/AppData/Roaming/npm/node_modules/")` and Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe`.
- **Hash router:** use `/#/ranking`, not `/ranking`. Charts is `/`.
- Research suites must **not** use `?kiosk=1`. Prod runs can leak an `__autosave__` row, so block prefs writes.
- Header text assertions must be **case-insensitive**, because CSS uppercase leaks into `innerText`. Use node-side poll loops rather than one long `waitForFunction`.
- Never `taskkill /IM chrome.exe`; close the browser from the script.
- Run `tsc` from `reit-viz/` only. Running `npx tsc -p reit-viz` from the repo root reports nothing.
- Run `npx tsx scripts/test-hints.ts` after every catalog change.
- **Prod:** `https://45-63-20-126.sslip.io`. The bare IP now lands on a different app. Launch Chrome with both `acceptInsecureCerts: true` and `--ignore-certificate-errors`.
  - Push to `main` auto-runs the full Vultr deploy. Pushing needs explicit user authorisation.
  - After each push, wait for the GH Action (`gh run watch <id> --exit-status`), then run `verify-headers.mjs --base=https://45-63-20-126.sslip.io` on the pages changed. The user wants prod verified after every deploy, without being asked.
- After each phase, also re-run `verify-fit.mjs` (2-line headers change column widths), `verify-tables.mjs` (sort and filter still work by key), `verify-hints.mjs`, and the two probes updated in §4.8.

## 6. Open decisions

1. **CSV headers:** keep machine headers stable (recommended), or switch to the new visible labels?
2. **Section header rows:** on every wide table, or only where a horizon or context is shared across a span (recommended)?
3. **Horizon in header vs section row:** for tables where every column shares one horizon (Universal, MTF, Setups Screener, MA Slope), show `{H}` once in a section row rather than in each header?
4. **Glossary wording:** confirm the §1.1 terms, especially "Hit target" vs "Right sign" vs "% up", "Richness", "vs normal" and "Luck odds".
5. **Bug fixes in §4a:** fold them into the rename commits page by page, or land them separately first? Separate is cleaner for the logic items (pairSignalAnalyzer, MaSlope orientation, Evaluator Max DD).

