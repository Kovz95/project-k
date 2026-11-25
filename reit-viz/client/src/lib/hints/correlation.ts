// Correlation page control hints (docs/control-hints-plan.md §1, §3). Keyed by
// data-testid. The page grew four tabs (Pair / Matrix / Drivers / Disloc) with
// their own testid families, so the prefix list carries all of them; nothing
// was renamed. Templated testids (`disloc-mode-${m}`) are keyed per value when
// the options mean different things, otherwise by their base (`corr-window`).
// Keep text plain; the three parts stack as paragraphs.
import { registerHints, type ExplainerCatalog, type Hint, type HintCatalog, type HintPageSpec } from "./types";
import { helpOf, type ColumnDef } from "../columns/types";
import {
  DEFAULT_CORR_COL_CTX, DISLOC_PAIR_COLUMNS, DRIVER_COLUMNS, IDIO_COLUMNS, TFDIV_COLUMNS,
} from "../correlationColumns";

/** `${prefix}-${kebab(key)}` → hover text, so header hints are keyed by the <th> testids. */
const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
function colHints<C>(prefix: string, defs: ColumnDef<C>[], ctx: C): HintCatalog {
  return Object.fromEntries(defs.map((d) => [`${prefix}-${kebab(d.key)}`, helpOf(d, ctx)]));
}

export const HINT_PAGE: HintPageSpec = {
  routes: ["correlation"],
  name: "Correlation",
  prefix: [
    "corr", "uni", "disloc", "driver", "matrix", "hrp", "acf", "tab",
    "toggle-corr-chart", "methodology-toggle", "run-driver-scan", "run-disloc-scan", "group-matrix",
  ],
  files: ["client/src/pages/Correlation.tsx", "client/src/components/GroupMatrixView.tsx", "client/src/components/DislocRankPanel.tsx", "client/src/components/RegressionPanel.tsx"],
  // Shared components mounted under this page's prefixes (phase T5 catalogs):
  // the matrix metric picker is `MetricPicker`, not a page control.
  exempt: ["uni-corr-metric"],
};

const MODE_LINES =
  "Log Returns: ln(x_t / x_t−1) per bar — stationary, the standard for co-movement and beta.\n" +
  "Simple Changes: x_t − x_t−1 — for series already in rates or points (yields, spreads, RSI).\n" +
  "Levels: raw values — only meaningful for cointegrated pairs; ADF and Engle–Granger diagnostics appear.";

const SENS_LINE =
  "Sensitivity (β units): the Macro Sensitivity convention — prices and multiples as % changes, yields, rates and growth rates as level changes, other macro as % changes, anything that can be negative in its own units, so β reads as % per +100bp, % per +1%, pp per +100bp or bp per +1%. A stock metric can be switched between Change % and Level below the mode.";

export const CORR_HINTS: HintCatalog = {
  // ── Regression (lib/metricRegression) ──
  "tab-regression": { does: "If one metric moves this much, how much does another move? Any two metrics, on one name or pooled over a group." },
  "corr-reg-xkind": { does: "Where X comes from: each stock's own metric (its estimate, its multiple, its price), one macro series, or one ticker's price or metric.", note: "With a macro series or one ticker, every name faces the same X, so 'vs peers' can't be used." },
  "corr-reg-macro": { does: "The macro series whose move is X. Rates and spreads move in basis points, other series in %." },
  "corr-reg-move": { does: "How far X moves. The answer updates as you type.", read: "In % for prices, multiples and per-share estimates, in bp for yields and rates, otherwise in the metric's own units." },
  "corr-reg-run": { does: "Load both metrics for the names below and fit the line. Changing the settings after that refits without another click." },
  "corr-reg-cancel": { does: "Stop the run." },
  "corr-reg-window": { does: "Changes are measured over windows this long that never overlap.", read: "Longer windows let slow reactions show but leave fewer observations." },
  "corr-reg-lag": { does: "Compare Y's move with X's move this many windows earlier (+) or later (−). 0 = the same window." },
  "corr-reg-trim": { does: "Leave out the biggest X moves, rises and falls alike.", read: "A few data glitches or near-zero estimates can decide the whole answer. The cutoff used is shown under the size table.", note: "Only X is used to drop points, so the answer isn't picked by how Y did." },
  "corr-reg-side": { does: "Use both directions, or only the windows where X rose or fell." },
  "corr-reg-years": { does: "How much history to use." },
  "corr-reg-peers": { does: "Measure both moves against the group's average that window, so a market or rate move that hit every name isn't credited to X.", note: "Off for one name, or when every name faces the same X." },
  "corr-reg-roll": { does: "Take out the yearly step when FY1 and FY2 move on to the next fiscal year, from estimates and the multiples and yields built on them.", read: "Without this, the roll looks like a big estimate raise and a drop in the multiple every year." },
  "corr-reg-scope": { does: "Pool a group into one answer, or use one name's history alone.", read: "One name is usually too noisy to trust by itself." },
  "corr-reg-focus-clear": { does: "Stop highlighting this name." },
  "corr-reg-csv": { does: "Download the by-name table." },
  // ── Disloc › Reversion rank (lib/dislocRank) ──
  "disloc-rank": {
    does: "Reversion-rank settings: the |z| a spread counts as stretched at, the trailing window its z is measured over, when it counts as reverted, and the fewest past episodes a pair needs to be ranked.",
    read: "z here is trailing (what you'd have seen at the time), not the scan's full-history spread z.",
  },
  "disloc-rank-h": { does: "How long each fade is held: the outcome of a past episode is the spread change over this many trading days." },
  "disloc-rank-by": {
    does: "What orders the list: expected fade (mean return shrunk for few episodes), mean fade, hit rate, how often the spread actually reverted, or the t-stat.",
  },
  "disloc-rank-run": {
    does: "Rank the scan's pairs (after the column filters) by how fading this pair's past dislocations on today's side played out.",
    note: "A correlation breakdown is itself evidence against reversion — the Scan column keeps that context next to the track record.",
  },
  "disloc-rank-cancel": { does: "Stop the run." },
  "disloc-rank-csv": { does: "Download the ranked pairs with every column." },
  "disloc-rank-pin": { does: "Open this pair in the Pairwise tab." },
  "disloc-rank-val-years": { does: "How many years of month-ends the walk-forward covers." },
  "disloc-rank-val-run": {
    does: "At each month-end, score every pair in scope that is stretched that day from its episodes finished by then, and compare with the fade return over the next horizon.",
    read: "Two controls: fading every stretched pair (does fading pay at all here?) and ranking by |z| alone (do bigger stretches revert more?). The track record earns its place only if it beats both.",
  },
  // ── Shell ─────────────────────────────────────────────────────────────────
  "corr-sidebar-expand": { does: "Reopen the sidebar with the tab switcher and the active tab's controls." },
  "corr-sidebar-collapse": {
    does: "Collapse the sidebar to a thin strip so the charts and tables take the width.",
    note: "Remembered across sessions and saved with the workspace.",
  },
  "corr-sidebar-handle": {
    does: "Drag to resize the sidebar between 200 and 520 px; double-click resets it to 250 px.",
  },
  "uni-corr-freq": {
    does: "Daily, weekly or monthly bars for the matrix. Weekly lines every market up on Fridays and monthly on month-ends, so names from different regions (or on different holiday calendars) compare fairly. Weekly / monthly run as a background group run (press Run).",
    read: "The lookback stays in trading days and is converted: 252 days = 50 weekly or 12 monthly bars.",
  },
  "uni-corr-run": {
    does: "Start the group run. Prices load in the background and the page stays usable.",
    note: "Group runs wait for this button so changing filters doesn't restart a large job.",
  },
  "uni-corr-cancel": { does: "Stop this run. Nothing from it is kept, so you can change the group and run again." },
  "group-matrix-find": { does: "Type a symbol to mark its row and column on the heatmap and show its average correlation." },
  "group-matrix-clusters": { does: "Compute hierarchical clusters and HRP weights for this matrix. Large groups can take a while, so it runs on request." },
  "tab-pairwise": {
    does: "Two series head-to-head: Pearson and Spearman ρ, rolling ρ with a confidence band, rolling beta, lead/lag profile, ACF / PACF and cross-timeframe divergence.",
  },
  "tab-matrix": {
    does: "N×N correlation heatmap over the filtered universe, one basket or a hand-picked list, with p-values, HRP clusters and the top pairs.",
    note: "Capped at 80 series — narrow the scope with filters or a basket.",
  },
  "tab-drivers": {
    does: "Scan every cached macro series (and optionally every basket) for the ones most correlated with a ticker or basket, optimising the window and lead/lag per factor.",
  },
  "tab-dislocations": {
    does: "Scan every pair in scope for correlation breaks, stretched spreads, recoupling and names decoupling from their peers — long/short pair idea generation.",
  },

  // ── Pairwise sidebar ──────────────────────────────────────────────────────
  "corr-freq-hourly": {
    does: "Compute on 60-minute bars from the server's intraday store (about 7 per session; ~5 y with the FMP feed, ~2 y on the Yahoo fallback).",
    read: "Windows and lag count hourly bars: 60 bars ≈ 9 sessions. Daily series (macro, workbook metrics) forward-fill with a strict 1-day lag.",
  },
  "corr-freq-daily": {
    does: "Compute on daily closes (default).",
    read: "Windows and lag count trading days: 252 = 1 year.",
  },
  "corr-freq-weekly": {
    does: "Compute on the last value of each ISO week.",
    read: "Windows and lag count weeks: 52 = 1 year.",
  },
  "corr-freq-monthly": {
    does: "Compute on the last value of each calendar month.",
    read: "Windows and lag count months.",
    note: "252 monthly bars is 21 years — use a custom window such as 12, 24 or 36.",
  },
  "corr-freq-quarterly": {
    does: "Compute on the last value of each calendar quarter (the current quarter's value so far).",
    read: "Windows and lag count quarters. For series that update quarterly, and for Macro Sensitivity's quarterly runs.",
    note: "Few periods: 10 years is 40 quarters. Use a short custom window such as 8, 12 or 20.",
  },
  "corr-series-a": {
    does: "Leg A of the pair: a ticker metric, a macro series or a basket's weighted aggregate close, optionally run through an indicator (RSI, SMA, …) first.",
    read: "A is the dependent leg: beta and the scatter regress A on B, and the lag shifts B relative to A.",
  },
  "corr-series-b": {
    does: "Leg B of the pair: a ticker metric, a macro series or a basket's weighted aggregate close, optionally run through an indicator first.",
    read: "B is the explanatory leg: beta is the slope of A on B, and a positive lag means B leads A.",
  },
  "corr-mode": {
    does: "How each leg is transformed before correlating.",
    read: MODE_LINES + "\n" + SENS_LINE,
    note: "Changes in a Yahoo name (SPY, TLT, any name outside the workbook) use its dividend-adjusted closes, as in Matrix, Disloc and Macro Sensitivity; Levels and the Levels chart show the price. Cointegration is only tested in Levels mode or when both legs fail the ADF test. In Log Returns a Pearson–Spearman gap above 0.15 is flagged as outlier-driven.",
  },
  "corr-sample": {
    does: "How much history the cards, scatter, lag profile, ACF, TF Divergence and diagnostics use. Rolling lines and levels always use all of it.",
    read: "All is the default. Opening a row from Macro Sensitivity sets it to that run's lookback, so the beta matches its table; opening a Disloc group-run pair with a Yahoo name sets 10Y, the history that run read.",
  },
  "corr-lag-dec": { does: "Shift the lag one bar lower (towards A leading B)." },
  "corr-lag-input": {
    does: "Lag in bars: correlate A(t) with B(t − lag). Positive = B leads A, negative = A leads B, 0 = contemporaneous. Clamped to ±500.",
    read: "Same series on both legs plus a lag = that series' autocorrelation at the lag. The Corr vs Lag pane shows the whole profile from −20 to +20; click a bar there to set this.",
    note: "Rolling ρ, beta, scatter and the ACFs are computed on the lagged pair; the Corr vs Lag profile and the Levels pane stay unlagged.",
  },
  "corr-lag-inc": { does: "Shift the lag one bar higher (towards B leading A)." },
  "corr-lag-reset": { does: "Back to lag 0 (contemporaneous)." },
  "toggle-corr-chart-levels": {
    does: "Show the Levels pane: both legs after their transforms on a lightweight-charts pane with the full indicators panel.",
  },
  "toggle-corr-chart-rolling": {
    does: "Show the Rolling Corr pane: rolling Pearson ρ for every selected window, plus the 95 % Fisher confidence band of the analysis window.",
    note: "The analysis window is 60 bars unless a Drivers pin set it to the factor's best window.",
  },
  "toggle-corr-chart-rollingBeta": {
    does: "Show the Rolling Beta pane: windowed OLS slope of A on B over the analysis window.",
    read: "A drifting β means the hedge ratio is not stable.",
  },
  "toggle-corr-chart-tfDivergence": {
    does: "Show the TF Divergence pane: the current rolling ρ on hourly, daily, weekly and monthly bars, each z-scored against its own history, with mismatch verdicts.",
    note: "Runs four extra correlations (hourly, daily, weekly, monthly) while on; hourly needs intraday data for both legs; monthly needs years of shared history (the window counts months).",
  },
  "toggle-corr-chart-scatter": {
    does: "Show the Scatter pane: A against B per bar after the mode transform, with the OLS regression line (α + βx).",
  },
  "toggle-corr-chart-crossCorr": {
    does: "Show the Corr vs Lag pane: Pearson ρ at every lag from −20 to +20 bars, computed on the unlagged pair. Click a bar to apply that lag.",
  },
  "toggle-corr-chart-acfA": {
    does: "Show the ACF / PACF pane for leg A: autocorrelation at lags 1–60 after the mode transform, with the ±1.96/√n significance band.",
    read: "High AC(1) inflates significance, which is why Effective N is reduced.",
  },
  "toggle-corr-chart-acfB": {
    does: "Show the ACF / PACF pane for leg B: autocorrelation at lags 1–60 after the mode transform, with the ±1.96/√n significance band.",
  },
  "corr-window": {
    does: "Plot or hide the rolling correlation over this many bars as its own line in the Rolling Corr pane.",
    read: "On daily bars 30 / 60 / 120 / 252 ≈ 6 weeks / 3 months / 6 months / 1 year; the label follows the frequency's unit.",
  },
  "corr-window-custom": { does: "Also plot a custom rolling window (purple line) of the length typed beside it." },
  "corr-window-custom-input": {
    does: "Custom rolling window in bars; must be 5–2520 and its checkbox on to plot.",
  },
  "corr-quick-pair": {
    does: "Load this stock vs macro pair into Series A and Series B; mode, windows, lag and transforms stay as they are.",
  },
  "corr-template-name": {
    does: "Name for saving the current set-up as a template (Enter saves; blank = 'Template N'; same name overwrites).",
  },
  "corr-template-save": {
    does: "Save everything about the analysis except the tickers: metric per leg, transforms, lag, mode, frequency, windows, plots, layout, time range and indicators.",
    note: "Templates are server-synced across computers and reachable from the command palette.",
  },
  "corr-template-apply": {
    does: "Apply this template onto the CURRENT tickers: each leg keeps its ticker and takes the template's metric (macro legs are restored verbatim), then mode, frequency, lag, windows, plots, layout and indicators swap in.",
  },
  "corr-template-delete": { does: "Delete this template (server-synced, no undo)." },
  "corr-export-csv": { does: "Download the rolling correlation of the analysis window as CSV (date, ρ)." },

  // ── Matrix sidebar ────────────────────────────────────────────────────────
  "uni-scope-universe": {
    does: "Scope = the ticker universe as filtered on the Universe page, narrowed further by the chips below; one row per ticker on the chosen metric.",
    note: "Capped at the first 80 names — the N×N table and O(n²) stats would lock the tab otherwise.",
  },
  "uni-scope-basket": { does: "Scope = the members of one basket on the chosen metric." },
  "uni-scope-custom": {
    does: "Scope = a hand-picked list of series — any ticker metric, macro series or basket aggregate — saved as named lists.",
  },
  "matrix-clear": { does: "Remove every series from the custom list to start a new one." },
  "matrix-remove": { does: "Remove this series from the custom list." },
  "matrix-add-series": {
    does: "Pick a series (ticker metric, macro or basket aggregate) and Apply to append it to the custom list.",
    note: "Duplicates are skipped. Mixed metrics keep the full TICKER:metric label in the heatmap.",
  },
  "matrix-add-basket": { does: "Append every member of a basket to the custom list as TICKER:close (duplicates skipped)." },
  "matrix-list-name": {
    does: "Name for saving the custom list (Enter saves; blank = 'List N'; an existing name is overwritten, case-insensitive).",
  },
  "matrix-list-save": {
    does: "Save the current custom series as a named list (server-synced across computers).",
    note: "Disabled while the list is empty.",
  },
  "matrix-list-load": { does: "Replace the custom list with this saved list." },
  "matrix-list-update": { does: "Overwrite this saved list with the current custom series." },
  "matrix-list-delete": { does: "Delete this saved list (no undo)." },
  "matrix-preset": { does: "Replace the custom list with this preset set of REITs and macro series." },
  "uni-corr-mode": {
    does: "How every series is transformed before the matrix is computed.",
    read: MODE_LINES,
    note: "Applies to all three scopes. Sensitivity mode exists only on the Pair tab.",
  },
  "uni-corr-window": {
    does: "Lookback: the matrix uses only the last N trading days on which every series has data (after the lag offset).",
    read: "Shorter = the current regime, noisier; 252 = 1 year. Custom… takes 20–5000 days.",
  },
  "uni-corr-window-custom": { does: "Custom lookback in trading days, 20–5000; an invalid value falls back to 252." },
  "uni-corr-transform": {
    does: "Apply one indicator (RSI, SMA, EMA, ROC %, rolling Z-score or realised vol) to EVERY series before the mode transform and the matrix.",
    read: "None = the raw series. The period beside it is in bars; warm-up bars are dropped.",
  },
  "uni-corr-lag": {
    does: "Lead/lag in bars: cell = corr(row(t), col(t − lag)), so the matrix turns asymmetric and the diagonal shows each series' own autocorrelation at that lag. Clamped to ±250.",
    read: "0 = the usual symmetric matrix with 1.00 on the diagonal.",
  },
  "uni-export-csv": { does: "Download the N×N matrix as CSV (labels as the first row and column)." },

  // ── Drivers panel ─────────────────────────────────────────────────────────
  "driver-source-stock": { does: "Target = one ticker's close (or its N-day return)." },
  "driver-source-basket": {
    does: "Target = a basket's weighted aggregate close (or its N-day return).",
    note: "The target basket is excluded from the Baskets candidates.",
  },
  "driver-ticker-selector": {
    does: "Which ticker's close is the scan target; filter the list with the classification chips or type a custom symbol.",
  },
  "driver-basket-selector": { does: "Which basket's aggregate close is the scan target." },
  "driver-target-mode-price": {
    does: "Correlate factor levels with the price level itself.",
    note: "Trend-dominated: two trending series correlate whatever drives them. Prefer a return horizon.",
  },
  "driver-target-mode-1d": { does: "Target = 1-day simple return (today vs the previous close)." },
  "driver-target-mode-5d": { does: "Target = 5-day (one-week) simple return." },
  "driver-target-mode-21d": {
    does: "Target = 21-day (one-month) simple return.",
    note: "Overlapping windows inflate the p-value's optimism.",
  },
  "driver-target-mode-63d": {
    does: "Target = 63-day (one-quarter) simple return.",
    note: "Overlapping windows inflate the p-value's optimism.",
  },
  "driver-include-macro": {
    does: "Include every cached macro series (FRED and the rest of the catalog), in levels, as a candidate driver.",
    note: "With Macro and Baskets both off there is nothing to scan.",
  },
  "driver-include-baskets": {
    does: "Also scan every saved and auto basket's weighted aggregate close as a candidate driver (the target basket itself excluded).",
    note: "Basket aggregates are built first, six at a time, before the factor scan starts.",
  },
  "driver-min-obs": {
    does: "Minimum overlapping observations a factor needs at a window and lag before it is scored (10–500; default 60).",
    read: "Window and lag combinations that leave fewer points are skipped, so a high value drops the 30-day window on short factors.",
  },
  "run-driver-scan": {
    does: "For every factor, correlate it with the target over 6 windows (30…756 days) × 11 lags (−60…+60 days), keep the window and lag with the largest |Pearson r| and rank the factors by it. Click again while running to cancel.",
    read: "Also reports Spearman at that window and lag, stability (mean of the positive per-window best correlations) and a two-sided t-test p-value.",
    note: "Lag + = the factor leads the target, − = the target leads the factor. Disabled until a ticker or basket is picked.",
  },
  "driver-export-csv": { does: "Download the ranked factor table as CSV (column filters applied)." },
  "driver-show-all": { does: "Toggle between the top 30 factors and the full list; sort and column filters apply first." },
  "driver-pin": {
    does: "Open this factor as Series B against the target on the Pair tab, with the analysis window set to the factor's best window.",
  },
  // Column headers: text lives in lib/correlationColumns.ts (plain-English headers plan §G1).
  ...colHints("driver-col", DRIVER_COLUMNS, undefined),

  // ── Dislocation scanner ───────────────────────────────────────────────────
  "disloc-mode-crosstf": {
    does: "Flag pairs where one timeframe's rolling ρ broke from its own history (|z| ≥ threshold) while another timeframe stays in line (|z| ≤ anchor), across 1H / D / W.",
    read: "DECOR when the broken timeframe's ρ fell, HYPER when it tightened. Timeframe z gap = |z broken − z anchor| ranks the rows.",
    note: "The only mode that loads hourly bars; pairs without intraday data fall back to daily-vs-weekly mismatches.",
  },
  "disloc-mode-breakdown": {
    does: "Daily only: pairs with a typically high ρ whose current rolling ρ collapsed (z ≤ −threshold) and is still falling (Corr change 20 days ≤ 0).",
    read: "Reconvergence framing only when the spread is mean-reverting (Reverts? ✓); otherwise the row points at the leg that moved.",
  },
  "disloc-mode-spreadz": {
    does: "Correlation intact (daily |z| ≤ the intact ceiling) but the log-price spread is at an extreme (|z| ≥ threshold) and the Dickey–Fuller test says it mean-reverts.",
    read: "The earned reconvergence trade: LONG the cheap leg / SHORT the rich leg; the half-life says how long reversion typically takes.",
  },
  "disloc-mode-recoupling": {
    does: "Pairs whose daily ρ is still depressed (z ≤ −threshold) but healing (Corr change 20 days ≥ +0.02) — entry timing for reconvergence.",
    read: "Sized small when the spread has no mean-reversion basis.",
  },
  "disloc-mode-idio": {
    does: "Single names whose average correlation to their subindustry peers collapsed (z ≤ −threshold); groups need at least 4 members.",
    read: "Underperforming the group over the window = SHORT candidate, outperforming = LONG candidate.",
  },
  "disloc-base": {
    does: "Base timeframe of Breakdown, Spread z and Recoupling: the pair's correlation, its change and the spread's mean-reversion test on daily or weekly bars.",
    read: "Weekly reads the slower, cleaner relationship: the window counts weeks, the change spans 4 weeks and half-lives are in weeks.",
  },
  "disloc-scope-universe": {
    does: "Scope = the ticker universe (Universe page filter) narrowed by the chips below; every pair among them is scanned.",
    note: "N names = N(N−1)/2 pairs, so a 500-name universe is slow — filter it.",
  },
  "disloc-scope-basket": { does: "Scope = the members of one basket." },
  "disloc-window": {
    does: "Rolling-correlation window in bars of each timeframe (20–500; default 60); also the window for the spread return and each leg's move z.",
    read: "60 hourly bars ≈ 9 sessions, 60 daily ≈ 3 months, 60 weekly ≈ 14 months.",
  },
  "disloc-zth": {
    does: "Main threshold on |z| of the current rolling ρ against its own history (Spread-Z: |z| of the log spread). Minimum 0.5; default 1.5.",
    read: "Raise it for fewer, more extreme hits.",
  },
  "disloc-anchorth": {
    does: "Cross-TF: the calm timeframe must sit within this |z| of its norm. Spread-Z: the daily ρ must sit within this |z| to count as intact. Minimum 0.1; default 0.75.",
  },
  "disloc-minbase": {
    does: "Pairs whose historical mean daily ρ is below this (|ρ| for Cross-TF) are skipped — only normally-correlated pairs can dislocate. 0–0.9; default 0.3.",
  },
  "disloc-presets": {
    does: "Save and apply named scanner configurations: mode, thresholds, window, scope and its filters, plus the result tables' column filters.",
    note: "The panel also remembers its last configuration automatically; both are server-synced.",
  },
  "disloc-preset-name": { does: "Name for the preset (Enter saves; blank = 'Preset N'; same name overwrites)." },
  "disloc-preset-save": { does: "Save the current scanner configuration under this name." },
  "disloc-preset-apply": {
    does: "Apply this preset's mode, thresholds, window, scope and filters; the scan itself still needs Scan Dislocations.",
  },
  "disloc-preset-delete": { does: "Delete this preset (no undo)." },
  "run-disloc-scan": {
    does: "Load every leg in scope, compute rolling ρ per timeframe, z-score the current value against its own history and keep the pairs (or names) that pass the mode's rules, ranked by score. Click again while running to cancel.",
    read: "Pair score = Timeframe z gap × (0.5 + |Usual corr|). Idio score = |Peer corr z| × (0.5 + Usual peer corr) × (1 + min(1, 4·|Return vs peers|)). Top 50 shown by default.",
    note: "Needs at least 2 tickers in scope.",
  },
  "disloc-export-csv": { does: "Download the result rows as CSV (column filters applied)." },
  "disloc-show-all": { does: "Toggle between the top 50 rows and every row that passed the thresholds." },
  "disloc-pin": {
    does: "Open this pair on the Pair tab (A:close vs B:close) with the Levels, Rolling Corr and TF Divergence panes on, set to the scan's window, history and daily log returns.",
  },
  "disloc-bt": {
    does: "Backtest this spread: enter when |z| ≥ 2, exit at |z| ≤ 0.5 — historical win rate, days to reconverge and drawdown.",
  },
  "disloc-chart": {
    does: "Open the in-page pair detail: price ratio A/B and the expanding log-spread z (the row's Price spread z) with the full indicator suite.",
  },
  "disloc-detail-back": { does: "Close the pair detail and return to the results table." },
  "disloc-detail-pin": { does: "Open this pair on the Pair tab with the TF Divergence pane." },
  // Column headers: text lives in lib/correlationColumns.ts (§G2, §G3). The page
  // passes the live scan window; these registry copies use the default 60.
  ...colHints("disloc-idio-col", IDIO_COLUMNS, DEFAULT_CORR_COL_CTX),
  ...colHints("disloc-col", DISLOC_PAIR_COLUMNS, DEFAULT_CORR_COL_CTX),

  // ── Pair tab main area ────────────────────────────────────────────────────
  "methodology-toggle": {
    does: "Expand the methodology notes: Pearson vs Spearman, Fisher confidence bands, ADF stationarity, Engle–Granger cointegration, rolling beta and when to use which mode.",
  },
  "corr-range": {
    does: "Visible time window of the chart panes: 1Y, 3Y, 5Y, YTD or Max.",
    read: "Data stays loaded, so anything tighter than Max leaves history to pan back through.",
  },
  "corr-panes-visible": { does: "How many panes show at once (1–6 or all); the arrows page through the rest." },
  "corr-pane-page-prev": { does: "Page back to the previous set of panes." },
  "corr-pane-page-next": { does: "Page forward to the next set of panes." },
  "corr-toggle-indicators": {
    does: "Open the indicators panel for the lightweight-charts panes (Levels, Rolling Corr, Rolling Beta) — the same panel as the Charts tab.",
    read: "Leg A's ticker is passed through, so Find Best MA and the autocorrelation helpers work as on Charts.",
  },
  "corr-toggle-axis-labels": {
    does: "Cycle the right-axis series labels: always shown → only while hovering a chart → hidden. A global preference shared by every non-Charts chart surface.",
  },
  "corr-toggle-price-lines": {
    does: "Cycle the dashed current-value lines: always shown → only while hovering a chart → hidden. A global preference shared by every non-Charts chart surface.",
  },
  "corr-open-in-charts": {
    does: "Open the A/B price ratio on the Charts tab: your Charts layout is kept and every pane is remapped to the ratio.",
    note: "Only offered for two distinct plain ticker legs — macro and basket legs have no price ratio.",
  },
  "acf-mode-acf": { does: "Show the autocorrelation function: ρ of the series with itself at each lag 1–60." },
  "acf-mode-pacf": {
    does: "Show the partial autocorrelation: ρ at lag k with lags 1…k−1 partialled out — which lags matter on their own.",
  },
  "corr-pane-maximize": {
    does: "Fill the grid with this pane; click again (or double-click the pane) to restore the layout.",
  },
  "hrp-k": { does: "Number of clusters to cut the average-linkage tree into (2 to N−1; default 5)." },
  "hrp-run": {
    does: "Cluster the matrix (average linkage on d = √(½(1−ρ))) and compute HRP weights by recursive bisection; vols come from the last ~1 y of daily log returns per ticker.",
    note: "Needs at least 3 series. Macro rows have no price history and get the default 2 % daily vol.",
  },
  "hrp-export-csv": { does: "Download label, cluster, HRP weight % and daily vol % as CSV." },
};

// Hints for the sub-controls of the page's own picker components (SeriesPicker,
// TickerClassSelect, BasketSelect, TransformControl, LagControl). Their testids
// are `${testId}-…` templates, so they cannot be catalog keys; the components
// pass these as the Hinted `hint` prop and still emit data-hint-id per instance.
export const CORR_PARTS: Record<string, Hint> = {
  "leg-trigger": { does: "Open the series picker: source, ticker or series, metric and an optional transform; Apply commits." },
  "leg-source-stock": { does: "Source = a ticker's metric (close by default; any workbook metric the name has data for)." },
  "leg-source-macro": { does: "Source = a macro series from the cached catalog, searchable and grouped by category." },
  "leg-source-basket": { does: "Source = a basket's weighted aggregate close (close only — no metric picker)." },
  "leg-ticker": {
    does: "Ticker for this leg: search by symbol or name, narrow with the classification chips, or type a custom symbol.",
  },
  "leg-ticker-filter-clear": { does: "Clear the classification chips in this picker." },
  "leg-ticker-custom": {
    does: "Type any symbol (e.g. LMT) and press Enter to use it even outside the universe; prices load through the Yahoo fallback.",
  },
  "leg-basket": { does: "Which basket's aggregate close this leg uses." },
  "leg-transform": {
    does: "Indicator applied to this leg before correlating: RSI, SMA, EMA, ROC %, rolling Z-score or realised vol of the chosen series.",
    read: "None = the raw series. Oscillators (RSI, Z-score) are usually studied in Levels or Simple Changes mode.",
    note: "Warm-up bars are dropped, so the overlap shortens by the period.",
  },
  "leg-transform-period": {
    does: "Lookback of the transform in bars (2–500). Defaults: RSI 14, SMA / EMA 20, ROC 20, Z-score 60, vol 20.",
  },
  "leg-apply": { does: "Commit the source, series, metric and transform picked above to this leg and recompute." },
  "transform-period": { does: "Lookback of the transform in bars (2–500); the series loses that many warm-up bars." },
  "lag-dec": { does: "Lag one bar lower." },
  "lag-inc": { does: "Lag one bar higher." },
  "lag-reset": { does: "Back to lag 0 (symmetric matrix, 1.00 on the diagonal)." },
  "basket-scope": { does: "Which basket's members form the scope; My Baskets first, then the auto-basket groups." },
  "ticker-select": { does: "Pick a ticker: search by symbol or name, narrow with the classification chips, or type a custom symbol." },
};

/** Catalog entry with runtime additions (e.g. a preset's own settings as `read`). */
export function corrHint(id: string, extra?: Partial<Hint>): Hint {
  const base = CORR_HINTS[id] ?? { does: id };
  return extra ? { ...base, ...extra } : base;
}

// ── Explainers ("?" popovers) ───────────────────────────────────────────────
export const CORR_EXPLAINERS: ExplainerCatalog = {
  "corr-reg-how": {
    title: "How Regression works",
    intro: "It measures how Y has moved when X moved, over windows that never overlap, and turns that into an answer for the move you type.",
    rows: [
      { label: "Pooling", does: "Every name's windows go into one line.", reads: "One name's history is usually too noisy to answer this alone." },
      { label: "vs peers", does: "Each window's moves are measured against the group's average that window.", reads: "A rate or market move that hit every name isn't credited to X." },
      { label: "Likely range", does: "95% range. Errors are clustered by window and by name.", reads: "If it crosses zero there's no clear link." },
      { label: "Arithmetic and the rest", does: "When Y is built from X, such as P/FFO and FFO, part of the move is certain by construction.", reads: "Only the rest tells you how the market reacted." },
      { label: "By size", does: "The same line fitted on small, medium and large X moves.", reads: "If it fades, a big move does less per step than a small one." },
      { label: "Pulled slope", does: "A name's own slope, moved toward the group by how noisy it is.", reads: "The better single-name number." },
      { label: "Placebo and slid dates", does: "The same test with another name's X, and with the dates shifted out of line.", reads: "Both should find nothing. If they do, don't trust the answer." },
    ],
    more: "docs/metric-regression-plan.md",
  },
  "corr-mode": {
    title: "Correlation modes",
    intro: "Each leg is transformed bar by bar before anything is correlated. The mode decides what question the ρ answers; Sensitivity exists only on the Pair tab.",
    rows: [
      { label: "Log Returns", does: "ln(x_t / x_t−1). Removes trend and makes the series stationary.", reads: "Do they move together day to day? The standard for co-movement and beta." },
      { label: "Simple Changes", does: "x_t − x_t−1. For series already in rates or points: yields, spreads, RSI, occupancy.", reads: "A 10 bp move, not a 2.5 % move." },
      { label: "Levels", does: "Raw values. ADF tests each leg for a unit root; Engle–Granger tests the pair for cointegration.", reads: "Only meaningful when the pair is cointegrated — otherwise two trends correlate for no reason." },
      { label: "Sensitivity (β units)", does: "Prices and multiples as % changes, yields, rates and growth rates as level changes, other macro as % changes, anything that can be negative in its own units. A stock metric can be switched between Change % and Level.", reads: "β = % move per +100 bp or per +1 % (pp or bp for a yield), matching the Macro Sensitivity page." },
    ],
    finding: "Diagnostics follow the mode: in Levels a non-stationary leg or a failed cointegration test is flagged as possibly spurious; in Log Returns a Pearson–Spearman gap above 0.15 is flagged as outlier-driven. Effective N shrinks with AC(1) in every mode.",
  },
  "disloc-mode": {
    title: "The five scan modes",
    intro: "Every mode first z-scores a pair's (or name's) current rolling ρ against its own history; the mode decides which pattern passes and how the row is framed.",
    rows: [
      { label: "Cross-TF", does: "One timeframe's ρ broke (|z| ≥ threshold) while another stays in line (|z| ≤ anchor), across 1H / D / W.", reads: "DECOR or HYPER; Timeframe z gap ranks how far apart the timeframes are." },
      { label: "Breakdown", does: "Daily ρ collapsed below its norm (z ≤ −threshold) and is still falling (Corr change 20 days ≤ 0).", reads: "DECOR; reconvergence only when Reverts? ✓, otherwise 'who moved'." },
      { label: "Spread-Z", does: "Daily ρ intact (|z| ≤ ceiling) but the log spread is extreme (|z| ≥ threshold) and Dickey–Fuller confirms mean reversion.", reads: "STRETCH: LONG cheap / SHORT rich, half-life as the horizon." },
      { label: "Recoupling", does: "Daily ρ still depressed (z ≤ −threshold) but healing (Corr change 20 days ≥ +0.02).", reads: "RECOUPLE: entry timing for a reconvergence." },
      { label: "Idio", does: "A name's average correlation to its subindustry peers collapsed (z ≤ −threshold); groups of 4+.", reads: "SHORT candidate when it lagged the group, LONG when it led." },
    ],
    finding: "Min hist |ρ| gates every mode: pairs that were never correlated cannot dislocate. Only Cross-TF loads hourly bars; the rest run on daily closes.",
  },
  "driver-target-mode": {
    title: "What the factors are correlated with",
    intro: "Factors are always in levels; the target is the ticker's or basket's close, raw or as an N-day simple return.",
    rows: [
      { label: "Price", does: "The close itself.", reads: "Trend vs trend — expect high but spurious |ρ|." },
      { label: "1d Ret", does: "(close_t − close_t−1) / close_t−1.", reads: "Day-to-day co-movement; the least overlap bias." },
      { label: "5d Ret", does: "5-day simple return.", reads: "Weekly co-movement." },
      { label: "21d Ret", does: "21-day simple return.", reads: "Monthly; overlapping windows make p-values optimistic." },
      { label: "63d Ret", does: "63-day simple return.", reads: "Quarterly; smooth, strongly overlapping." },
    ],
    finding: "Each factor is tested over 6 windows (30…756 days) × 11 lags (−60…+60 days) and reported at its best |Pearson r|; with 66 combinations per factor, read Holds across windows and Spearman corr before trusting a single number.",
  },
  "disloc-col-kind": {
    title: "Result types",
    rows: [
      { label: "DECOR", does: "The pair's ρ fell well below its norm (Cross-TF with a negative z, or Breakdown).", reads: "Reconvergence only with Reverts? ✓; otherwise the row names the leg that moved." },
      { label: "HYPER", does: "The pair's ρ is unusually tight against its norm (Cross-TF with a positive z).", reads: "Crowding or a regime shift to watch, not a trade by itself." },
      { label: "STRETCH", does: "ρ intact, log spread at a multi-sigma extreme, Dickey–Fuller confirms mean reversion (Spread-Z).", reads: "LONG the cheap leg / SHORT the rich leg." },
      { label: "RECOUPLE", does: "Broken pair whose ρ is turning back up (Recoupling).", reads: "Timing for a reconvergence entry; size small without Reverts? ✓." },
    ],
    finding: "Evidence columns on every row: Price spread z, Reverts? ✓/✗ with half-life, and Who moved (each leg's move z) — the trade idea is built from them, not from the type alone.",
  },
};

/** Timeframe-divergence table inside a correlation chart pane: rolling ρ per timeframe vs its own history. */
export const CORR_TFDIV_HINTS: HintCatalog = colHints("corr-tfdiv-col", TFDIV_COLUMNS, DEFAULT_CORR_COL_CTX);

registerHints(CORR_HINTS, CORR_EXPLAINERS, HINT_PAGE);
registerHints(CORR_TFDIV_HINTS, undefined, HINT_PAGE);
