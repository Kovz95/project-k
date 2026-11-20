// Shared control-hint text for the optimizer family (docs/control-hints-plan.md §2, T4).
// Plain `Hint` constants only — no HINT_PAGE here, so scripts/test-hints.ts skips this
// module. Each page catalog spreads these under ITS OWN testids. Several optimizer pages
// render identical generic testids (`optimizer-mode-*`, `export-csv`, `sort-header-*`,
// `plot-on-charts-*`, `eval-firing-filter`…); the hint registry is one global map, so
// pages that share a testid MUST share the text — that is what these constants are for.
// Everything here is read from lib/forwardReturns.ts (horizons, hit / band / profit
// factor / composite) and the sweep kernels; keep it true to the code, not the labels.
import type { Hint, HintPageSpec } from "./types";

/** Not a page: empty spec so scripts/test-hints.ts (which requires HINT_PAGE on every
 *  module in this folder) accepts the file without checking any source. */
export const HINT_PAGE: HintPageSpec = { name: "Optimizer shared text (no page)", prefix: [], files: [] };

// ── Forward-return vocabulary (lib/forwardReturns.ts) ───────────────────────
export const HORIZONS_NOTE =
  "Horizons are calendar time after the signal: 1W = 5 trading days, 2W = 10, 1M = 21, 2M = 42, 3M = 63, 6M = 126 — on weekly bars 1M = 4 bars, on monthly bars 1M = 1 bar (horizons shorter than half a bar are blank). Signals too close to the end of the data have no value at the longer horizons and drop out of those columns.";

export const HIT_DEF =
  "Hit = the return path reached the target at ANY bar inside the horizon window (peak for longs, trough for shorts), not just at its end. Band mode counts a hit when the path entered the [min, max] band instead.";

export const COMPOSITE_DEF =
  "Composite score 0–100 = 40 % hit rate + 25 % average return (capped at ±20 %) + 15 % profit factor (PF 3 = full marks) + 10 % return/risk + 10 % sample-size factor, each averaged across horizons with 3M and 6M weighted most (0.30 / 0.35). Fewer than 20 signals is penalised (below 3 the factor is 0.3).";

export const PF_DEF =
  "Profit factor = sum of winning returns ÷ sum of losing returns at that horizon (sign flipped for shorts). ∞ = no losing signal; 0 = no winner.";

/** The shared scorer behind RANK BY on every optimizer except Z-Score (lib/forwardReturns rankValueByMode). */
export const RANK_BY_DOES =
  "Which statistic picks each name's best config and signal: Composite, Hit Rate, Avg Return or Profit Factor.";
export const RANK_BY_NOTE =
  "Composite = the Score (0.6 × composite + 0.4 × mean hit rate, 0–100). Hit Rate = mean hit rate; Avg Return = mean forward return in the signal's direction; Profit Factor = mean profit factor (∞ counted as 10). Each averages every horizon. Under Hit Rate, Avg Return and Profit Factor a config with fewer signals than the Min signals box (default 10) ranks below every config that has enough (if none has, the best thin one is still shown). The Score shown stays the 0–100 blend whatever you pick, so with another choice the picked config is not always the top-Score one. Row order follows the sort you choose.";

// ── Header / tabs ───────────────────────────────────────────────────────────
export const VIEW_OPTIMIZE: Hint = {
  does: "Switch to the sweep view: run many parameter combinations over the scope and rank them by forward-return statistics.",
  read: "Results persist per page until the next run, so you can flip to Evaluate and back without losing them.",
};
export const VIEW_EVALUATE: Hint = {
  does: "Switch to the single-setup view: score one exact configuration on one name (or pair) and inspect every signal date.",
  read: "Pick the config here by hand, or send one across from a results row with Screen / Plot.",
};
export const REFRESH: Hint = {
  does: "Re-download the selected ticker's Yahoo price history, bypassing the server cache, so the next run sees today's bar.",
  note: "Works on the Single-mode ticker only; universe runs use whatever the cache holds (refreshed nightly).",
};

// ── Evaluate controls ───────────────────────────────────────────────────────
export const EVAL_MODE_SINGLE: Hint = { does: "Evaluate on one ticker's own series (the input series chosen below)." };
export const EVAL_MODE_PAIR: Hint = {
  does: "Evaluate on the ratio A/B of two tickers: signals are detected on the ratio and forward returns are the ratio's own moves.",
  note: "Pairs cannot be plotted on Charts with indicators and never screen.",
};
export const EVAL_MODE_BASKET: Hint = {
  does: "Evaluate a basket: either its first constituent (stock by stock) or one synthetic series built with the basket's weighting scheme (combined).",
};
export const EVAL_SIDE_LONG: Hint = {
  does: "Score the bullish signals of this setup as long entries: a hit is the price rising by the target % within the horizon.",
};
export const EVAL_SIDE_SHORT: Hint = {
  does: "Score the bearish signals of this setup as short entries: a hit is the price falling by the target % within the horizon.",
};
export const EVAL_TARGET: Hint = {
  does: "Hit-rate threshold for Evaluate, in percent: 5 = the move must reach +5 % (longs) or −5 % (shorts) at some bar inside the horizon.",
  read: HIT_DEF,
};
export const EVAL_HOLD: Hint = {
  does: "Minimum bars between two counted signals: a new signal inside the hold window of the previous one is dropped, so the sample is one position at a time.",
  note: "0 = every signal counts.",
};
export const EVAL_RUN: Hint = {
  does: "Score the one configuration set above on the selected name: detect its signals over the date range, then measure hit rate, win rate, average, median, peak, trough and profit factor at every horizon.",
  read: "The result panel lists each signal with its dated forward path; Hit Conditions (10+ signals) profiles what other indicators looked like at hits vs misses.",
  note: HORIZONS_NOTE,
};
export const EVAL_BASKET_MODE_STOCKS: Hint = { does: "Evaluate the basket's first constituent as a single stock." };
export const EVAL_BASKET_MODE_COMBINED: Hint = { does: "Evaluate one synthetic price series built from every constituent with the basket's weighting scheme." };

// ── Optimize scope ──────────────────────────────────────────────────────────
export const MODE_SINGLE: Hint = { does: "Run the sweep on one ticker (or one basket constituent) using the input series chosen below." };
export const MODE_UNIVERSE: Hint = {
  does: "Run the sweep on every ticker in the current universe, optionally narrowed by the classification filter that appears.",
  note: "Runs are per ticker × config, so a deep grid over a large universe can take minutes; Cancel keeps what finished.",
};
export const MODE_PAIR: Hint = {
  does: "Run the sweep on the ratio A/B of two tickers: signals come from the ratio and forward returns are the ratio's moves.",
  note: "Frequency is fixed to the ratio's daily bars; Relative return basis does not apply.",
};
export const MODE_PAIRCOMBO: Hint = {
  does: "Run the sweep on every A/B ratio formed from the leg set below, one row per pair.",
};
export const MODE_BASKET: Hint = {
  does: "Run the sweep on a basket: each constituent separately (stock by stock) or one combined synthetic series.",
};
export const BASKET_MODE_STOCKS: Hint = { does: "One sweep per basket constituent, each ranked as its own row." };
export const BASKET_MODE_COMBINED: Hint = {
  does: "One sweep on a single synthetic series built from all constituents with the basket's weighting scheme.",
  note: "A combined basket has no chartable series, so Plot and Screen are disabled on its row.",
};
export const RETURN_BASIS_ABSOLUTE: Hint = { does: "Forward returns are the name's own price change over each horizon." };
export const RETURN_BASIS_RELATIVE: Hint = {
  does: "Forward returns are measured against peers: at each horizon the median return of every ticker sharing the name's value at the peer level is subtracted first.",
  read: "A hit then means 'beat the peer median by the target %', so sector-wide moves cannot create hits.",
};
export const PEER_LEVEL: Hint = {
  does: "Classification level that defines the peer group for Relative returns: names with the same value at this level form one group whose median is subtracted.",
};
export const RETURN_MODE_THRESHOLD: Hint = {
  does: "Hit = the forward path reached at least the target % (peak for longs, trough for shorts) inside the horizon.",
};
export const RETURN_MODE_BAND: Hint = {
  does: "Hit = the forward path entered the [min %, max %] band inside the horizon — a bounded move, so runaway trends do not count as hits.",
  read: "Columns switch from Hit to Band and the composite uses the band hit rate.",
};
export const TARGET_SELECT: Hint = {
  does: "Target move for the hit test: the signal counts as a hit when the forward path reaches this % in the trade's direction at any bar inside the horizon.",
  read: HIT_DEF,
};
export const BAND_SELECT: Hint = { does: "Preset [min, max] band for the band hit test; Min % and Max % beside it hold the current values and can be edited freely." };
export const BAND_MIN: Hint = { does: "Lower edge of the band, in percent: the path must reach at least this far in the trade's direction." };
export const BAND_MAX: Hint = { does: "Upper edge of the band, in percent: a path that first reaches beyond this without having been inside the band still counts only if some bar landed inside [min, max]." };
export const MIN_HOLD: Hint = {
  does: "Minimum spacing between counted signals, in bars: after a signal, new signals of the same config are suppressed for this many bars (one position at a time).",
  note: "Despite the old label, hit / peak / trough detection still starts the bar after entry — only the signal spacing changes. 0 = off.",
};
export const RUN: Hint = {
  does: "Sweep every configuration in the grid over every name in scope, measure each signal's forward returns, and rank names by their best config's score.",
  read: "The table shows one row per name and side (long / short) with its best config, current signal, hit rates, averages and profit factors per horizon, and the composite score. Click a row for the per-config detail.",
  note: COMPOSITE_DEF,
};
export const CANCEL: Hint = { does: "Stop the sweep after the ticker in flight; names already finished stay in the table." };

// ── Date range ──────────────────────────────────────────────────────────────
export const DATE_PRESET: Hint = {
  does: "Set the history window the sweep and Evaluate run on: 1Y / 3Y / 5Y / 10Y / 20Y back from today, All = every bar on file, YTD = since 1 January.",
  read: "Signals are detected and forward returns measured inside this window; a short window means few signals and a weak composite (sample-size penalty).",
  note: "Editing either date box switches the preset to custom.",
};

// ── Results toolbar ─────────────────────────────────────────────────────────
export const RANK_BY: Hint = {
  does: RANK_BY_DOES,
  note: RANK_BY_NOTE,
};
export const RESULTS_FILTER: Hint = { does: "Type to keep only rows whose ticker or company name contains this text (case-insensitive); the header count shows kept of total." };
export const RESULTS_FILTER_CLEAR: Hint = { does: "Empty the ticker / name filter and show every row again." };
export const EXPORT_CSV: Hint = {
  does: "Download the results table as CSV: one row per name (and side) with its best config, signal count, hit rate, average return and profit factor per horizon, and the score.",
  note: "Column filters and the text filter are applied first — what you see is what you get.",
};
export const GRID_ROW: Hint = {
  does: "Expand or collapse this name's grid-search results: the top 25 long combos (bull signals) and top 25 short combos (bear signals), each with hit rates, 3M average, 3M profit factor and score.",
};

// ── Result-table column headers ─────────────────────────────────────────────
export const COL_TICKER: Hint = { does: "Sort by ticker. Each name shows up to two rows: its best long config and its best short config." };
export const COL_CURRENT_SIGNAL: Hint = {
  does: "What the best config says about this name on the LAST bar of the data: the signal label, its latest indicator value and, where the engine knows it, how many bars ago it fired.",
  read: "Green rows are currently bullish, red currently bearish. Sorting groups the names that are firing now.",
};
export const COL_SIDE: Hint = { does: "Long = the config's bullish signals scored as buys; Short = its bearish signals scored as shorts. Sort to group one side." };
export const COL_BEST_CONFIG: Hint = { does: "The parameter set that scored highest for this name and side out of every config in the sweep. Sort alphabetically to group identical configs." };
export const COL_BEST_SIGNAL: Hint = { does: "The signal category (e.g. Golden Cross, Price Cross Above, ROC Cross Above 0) whose forward returns earned the score." };
export const COL_SIGNALS: Hint = {
  does: "Signals (n) = how many times the best config fired over the date range (after min-hold spacing) — the sample size behind every statistic in the row.",
  note: "Under 20 signals the composite is penalised; under 10 treat the hit rates as anecdote.",
};
export const COL_HIT: Hint = {
  does: "Share of this config's signals whose forward path reached the target (or entered the band) within this horizon.",
  read: HIT_DEF,
  note: HORIZONS_NOTE,
};
export const COL_AVG: Hint = {
  does: "Mean point-to-point return from the signal bar to the end of this horizon, over all of the config's signals (not direction-adjusted: a good short shows negative).",
};
export const COL_PF: Hint = { does: "Profit factor of the config's signals at this horizon.", read: PF_DEF };
export const COL_SCORE: Hint = {
  does: "Composite score of the best config and category for this name and side; the default sort.",
  read: COMPOSITE_DEF,
};
export const GRID_COL_SIDE: Hint = { does: "Long (bull signals scored as buys) or Short (bear signals scored as shorts); each grid table holds one side." };
export const GRID_COL_CONFIG: Hint = { does: "The exact parameter set this row was evaluated with. Sort alphabetically to group a family." };
export const GRID_COL_LEG_A: Hint = { does: "Leg A of the combo: price above / below one moving average (type and period). Sort alphabetically to group a leg." };
export const GRID_COL_LEG_B: Hint = { does: "Leg B of the combo: a fast MA above / below a slow MA (the two types may differ). Sort alphabetically to group a leg." };
export const GRID_COL_SIGNALS: Hint = { does: "How many times this combo fired on this side over the date range — the sample behind the row." };
export const GRID_COL_HIT_1M: Hint = { does: "Share of the combo's signals whose path reached the target within 21 trading days.", read: HIT_DEF };
export const GRID_COL_HIT_3M: Hint = { does: "Share of the combo's signals whose path reached the target within 63 trading days.", read: HIT_DEF };
export const GRID_COL_HIT_6M: Hint = { does: "Share of the combo's signals whose path reached the target within 126 trading days.", read: HIT_DEF };
export const GRID_COL_AVG_3M: Hint = { does: "Mean point-to-point return 63 trading days after the signal, over the combo's signals." };
export const GRID_COL_PF_3M: Hint = { does: "Profit factor of the combo's signals at 63 trading days.", read: PF_DEF };
export const GRID_COL_SCORE: Hint = { does: "Composite score of this combo on this side; the default sort.", read: COMPOSITE_DEF };

// ── Row actions / hand-offs (docs/screeners-optimizers-merge-plan.md §8.2 / §8.3) ─
export const PLOT_ROW: Hint = {
  does: "Open Charts in the temporary research view on this name with this row's config drawn as indicators and its signal dates as entry markers; Charts shows a '← Back to Research' link.",
  note: "Disabled for combined baskets (no chartable series) and for configs Charts has no renderer for.",
};
export const PLOT_EVAL: Hint = {
  does: "Open Charts on the evaluated name with the evaluated config drawn as indicators and every signal from the last Evaluate run as entry markers.",
  note: "Disabled until Evaluate has run with the current inputs; changing any input makes the result stale and disables Plot until you re-run.",
};
export const PLOT_SCREEN: Hint = {
  does: "Open Charts on this screened name with the screened config drawn as indicators and its signal dates as entry markers.",
};
export const PLOT_GRID: Hint = {
  does: "Open Charts on this name with the screened grid config drawn as indicators and its dated signals as entry markers.",
};
export const SCREEN_ROW: Hint = {
  does: "Screen this exact config across the run's scope: every name is re-read for the config's current signal and the list is narrowed to those firing it now, with an Alert-me button to re-run it nightly.",
  note: "Needs a single-ticker scope (Universe, Basket stock by stock or Single); pairs and combined baskets cannot be screened.",
};
export const EVAL_SCREEN_RUN: Hint = {
  does: "Run the configuration set in Evaluate across the Optimize view's scope and list the names whose last signal passes the firing filter, with each one's signal count and 3M hit / average.",
  note: "Needs a single-ticker scope on the Optimize view (Universe, Basket stock by stock or Single).",
};
export const FIRING_FILTER: Hint = {
  does: "Narrow the screen (and flag the Evaluate result) by how recently the config last fired: All = every name; Fires today = the signal is on the latest bar; Fired within N bars = at most N bars ago (N in the box beside).",
  read: "Bars are at the run's frequency: weekly runs count weeks.",
};
export const FIRING_N: Hint = { does: "N for 'fired within N bars': names whose last signal is older than this drop out of the screen." };
export const HIT_CONDITIONS: Hint = {
  does: "Open the Hit Conditions panel for this signal set: for every other indicator, how its value at hit bars differed from miss bars, so you can see which conditions separate the winners.",
  note: "Needs at least 10 signals with price context.",
};
export const WINDOW_HEADER_COLS = "Horizon; Hit target % = target reached inside the window; Ended up % = point-to-point return in the trade's direction; Avg fwd / Median fwd % = mean / median point-to-point return (raw sign); Avg path high / low % = average highest and lowest running return inside the window (raw sign); Profit factor.";

// ── Shared signal-type keys (MA Cross and ROC both render `signal-type-slope_curvature`) ─
export const SIGNAL_TYPE_SLOPE_CURVATURE: Hint = {
  does: "Slope / curvature family: instead of a cross, the signal is the indicator line's slope flipping sign, or that slope's own change (curvature) flipping sign. Which line = the page's indicator: the moving average on MA Cross, the ROC line on ROC.",
  read: "Slope = line[i] − line[i − lookback] (MA Cross uses the ratio form line[i] / line[i − L] − 1); curvature = slope[i] − slope[i − 1]. The Family / Slope LB controls choose which sub-signals and the lookback.",
  note: "Slope signals report the current slope sign only, so 'firing now' has no freshness on this family.",
};
