// Range Optimizer control hints (docs/control-hints-plan.md §1, T4). Keyed by
// data-testid; templated ids (`optimizer-mode-${m}`, `range-ind-toggle-${id}`,
// `range-band-col-hits-${side}`) are keyed per value or by base. Indicator-editor
// fields get their ids through the page-local NumberField / SelectField /
// CheckboxField `testId` prop. Engine facts: lib/rangeSearch.ts (bins, lift,
// t-stat, walk-forward) and lib/rangeEngine.ts (features).
// The firing-filter select / N input and the per-band Plot button reuse testids
// shared with other pages (`eval-firing-*`) or computed at runtime, so their text
// is passed inline from RANGE_INLINE instead of registering a shared key.
import { HORIZON_OPTIONS } from "@/lib/rangeEngine";
import { registerHints, type ExplainerCatalog, type Hint, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["range-optimizer"],
  name: "Range Optimizer",
  prefix: ["range", "optimizer-mode"],
  files: ["client/src/pages/RangeOptimizer.tsx"],
};

const FWD = "Forward return = close[t + horizon] / close[t] − 1 on the bars searched (daily, weekly or monthly; pairs always daily).";
const BAND_RULE =
  "A band is one cell of the quantile grid: each selected indicator is cut into Bins quantile buckets (edges from the sample, per ticker in pool mode) and a combo of Combo Size indicators defines Bins^Combo cells. A cell qualifies when it has at least Min Hits bars and |lift| ≥ Min Lift.";
const LIFT = "Lift = mean forward return of the bars in the band − baseline mean over ALL eligible bars at the same horizon. Positive lift → Long Bands, negative → Short Bands.";
const WF =
  "Walk-forward (single-name runs only): the first Train % of eligible bars set the quantile edges and the in-sample columns; the remaining bars are scored out of sample as the Test columns (bars in band / avg fwd / vs all bars / % up), with OOS lift measured against the OOS baseline.";
const WARMUP = "The first 252 daily (52 weekly, 24 monthly) bars are warm-up and never counted.";
const HORIZONS = HORIZON_OPTIONS.map((h) => `${h.label} = ${h.days}d`).join(", ");

export const RANGE_INLINE: Record<"firingN" | "bandPlot", Hint> = {
  firingN: { does: "N for 'Fired within N bars': a band passes when its Last Hit is at most N bars before the run's last bar (0 = the last bar only).", note: "Clamped to 0–500." },
  bandPlot: {
    does: "Open the run's ticker on Charts as a temporary research view with this band's indicators added and its Last Hit date marked as the one entry.",
    note: "Single mode on a workbook ticker only: pools, pairs and baskets have no single chartable series, so the button is disabled.",
  },
};

export const RANGE_HINTS: HintCatalog = {
  // ── Mode ──────────────────────────────────────────────────────────────────
  "optimizer-mode-single": { does: "Learn bands from one ticker's own history (or the basket pill's synthetic series). The only mode with walk-forward and Plot." },
  "optimizer-mode-pool": {
    does: "Learn bands cross-sectionally from up to Pool Size tickers of the filtered universe: every ticker contributes its bars, quantile edges are per ticker, and the Now column lists the tickers sitting in each band today.",
    read: "Bands read 'Q3/5 (per-ticker)' because the cut-offs differ by name.",
  },
  "optimizer-mode-pair": { does: "Learn bands from the A/B price ratio of two tickers, treated as one series.", note: "Pairs run on daily bars; the frequency picker is hidden." },
  "optimizer-mode-pairCombo": { does: "Learn bands across every pair in the leg set, pooled like Pool Universe (each ratio is one dataset).", note: "Daily bars only." },
  "optimizer-mode-basket": { does: "Learn bands from a basket: each constituent pooled (Stock by Stock) or one combined series (Combined), per Basket Run Mode." },
  "range-basket-mode-stocks": { does: "Pool the basket's constituents: each ticker contributes its own bars with per-ticker quantile edges, and Now lists the names in each band." },
  "range-basket-mode-combined": {
    does: "Blend the constituents into one synthetic series with the basket's weighting scheme and search it like a single name.",
    note: "Combined series cannot be plotted on Charts.",
  },

  // ── Controls bar ──────────────────────────────────────────────────────────
  "range-pool-size": {
    does: "Optional: search only this many tickers of the filtered pool (the first N in universe order; the N largest by market cap in Global).",
    note: "Empty runs every name, and the label below says what will run. Each name adds a price fetch and a feature pass, so bigger pools run slower.",
  },
  "range-combo-size": {
    does: "How many indicators each band combines: 2 → pairs of indicators, 3 → triples.",
    read: "The search tries every combination of the selected indicators (the combo count is shown beside Run) and Bins^Combo cells per combination; triples need far more hits per cell to qualify.",
  },
  "range-bins": {
    does: "Quantile buckets per indicator: terciles, quartiles, quintiles or deciles, edges taken from the sample (the train portion with walk-forward on).",
    read: "A feature needs at least 4 × Bins eligible bars or the combo is skipped. More bins = narrower, rarer bands.",
  },
  "range-horizon": {
    does: "Forward-return horizon every band is judged on, in trading days (" + HORIZONS + ").",
    read: FWD + " Weekly / monthly runs still count the horizon in daily bars of the resampled series' index, so 21 'days' means 21 weekly bars on W.",
  },
  "range-min-hits": { does: "Minimum bars inside a cell for it to become a band.", note: "Minimum 5; default 30. Low values let noisy cells through — watch the t-stat." },
  "range-min-lift": {
    does: "Minimum |mean band return − baseline mean|, in percentage points, for a cell to become a band.",
    read: LIFT,
    note: "Default 1.5 %. Lower it when nothing qualifies; the empty-table message says so.",
  },
  "range-walk-forward": {
    does: "Split the history chronologically: fit edges and in-sample statistics on the first Train % of eligible bars, then report the rest as OOS columns.",
    read: WF,
    note: "Single mode only; pooled runs have no per-ticker split.",
  },
  "range-train-pct": { does: "Share of eligible bars (chronological) used as the in-sample training window; the remainder is out of sample.", note: "30–95 %; default 70 %." },
  "range-run": {
    does: "Fetch prices for the scope, compute every selected indicator, then search all indicator combinations × quantile cells in a Web Worker and list the qualifying long and short bands.",
    read: BAND_RULE + " " + WARMUP,
    note: "Disabled until at least Combo Size indicators are selected and the mode has a valid target.",
  },
  "range-cancel": { does: "Terminate the search worker; no result is kept from this run." },

  // ── Indicator panel ───────────────────────────────────────────────────────
  "range-ind-panel-toggle": { does: "Collapse or expand the list of custom indicators (the features bands are built from)." },
  "range-ind-toggle": { does: "Include this indicator in the next search; only ticked indicators are combined into bands." },
  "range-ind-edit": { does: "Open the parameter editor for this indicator (period, MA family, HARSI options…); the label updates when saved." },
  "range-ind-remove": { does: "Delete this indicator from the list (and from the selection)." },
  "range-ind-add": {
    does: "Pick an indicator family to add as a new feature with default parameters; it is selected and its editor opens.",
    read: "Oscillators: RSI, Rate of Change, Stochastic %K / %D / %K−%D. Moving averages: MA slope, Price vs MA, MA spread. HARSI: RSI line, HA close, Stoch %K / %D / %K−%D.",
  },
  "range-ind-kind": { does: "Add this indicator family as a new feature with default parameters, select it for the next search and open its editor." },

  // ── Indicator editor ──────────────────────────────────────────────────────
  "range-ind-close": { does: "Close the editor without saving." },
  "range-ind-cancel": { does: "Discard the edits and close." },
  "range-ind-save": { does: "Apply the edits to this indicator, rebuild its label and close; the next Run uses the new parameters." },
  "range-ind-timeframe": {
    does: "Compute this feature on weekly bars (built from the run's daily bars) instead of the run's own bars. Each day gets the value of the last COMPLETED week, so there is no lookahead: Monday–Friday of a week all see the prior week's close.",
    read: "Pair a weekly feature with the same indicator on daily bars (e.g. HARSI RSI [W] + HARSI RSI) and set the bucket combo size to 2 to see every weekly-decile × daily-decile cell. With a weekly run frequency the two are identical.",
  },
  "range-ind-period": { does: "Lookback in bars: Wilder RSI length, or Rate of Change = close / close[period bars ago] − 1.", note: "RSI default 14, ROC default 10 (the stock indicator uses 20)." },
  "range-ind-stoch-k": { does: "Stochastic lookback in bars: %K = 100 × (close − lowest low) / (highest high − lowest low)." },
  "range-ind-stoch-d": { does: "Simple-moving-average length applied to %K to make %D; %K − %D uses the same D." },
  "range-ind-ma-type": { does: "Moving-average family the feature is built on (SMA, EMA, WMA, HMA, T3, ALMA, FRAMA, LSMA…); some families expose extra parameters below." },
  "range-ind-ma-period": { does: "Moving-average length in bars." },
  "range-ind-slope-lookback": { does: "Bars between the two MA values compared: slope = MA[t] / MA[t − lookback] − 1, in %." },
  "range-ind-t3-vf": { does: "Tillson T3 volume factor (0–1): higher = smoother but laggier.", note: "Default 0.7." },
  "range-ind-t3-source": { does: "Price the T3 is computed on: close, or (H + L + 2C) / 4 as in the Pine original." },
  "range-ind-alma-offset": { does: "ALMA Gaussian offset (0–1): higher weights recent bars more.", note: "Default 0.85." },
  "range-ind-alma-sigma": { does: "ALMA Gaussian width: smaller = sharper weighting around the offset.", note: "Default 6." },
  "range-ind-frama-fc": { does: "FRAMA fastest EMA period the adaptive alpha can reach.", note: "Default 1." },
  "range-ind-frama-sc": { does: "FRAMA slowest EMA period the adaptive alpha can reach.", note: "Default 198." },
  "range-ind-lsma-offset": { does: "Bars the least-squares regression line is projected forward (0 = current bar)." },
  "range-ind-fast-type": { does: "MA family of the fast leg of the spread." },
  "range-ind-fast-period": { does: "Length in bars of the fast leg; spread = fast / slow − 1, in %." },
  "range-ind-slow-type": { does: "MA family of the slow leg of the spread." },
  "range-ind-slow-period": { does: "Length in bars of the slow leg." },
  "range-ind-harsi-candle-len": { does: "Heikin-Ashi candle length the HA stochastic's highest high / lowest low are taken over." },
  "range-ind-harsi-open-smooth": { does: "EMA period applied to the Heikin-Ashi open / close / high / low before the RSI and stochastic (1 = raw)." },
  "range-ind-harsi-rsi-len": { does: "RSI lookback on the HA close; the result is centred and rescaled to ±Stoch Scaling %." },
  "range-ind-harsi-rsi-smoothed": { does: "On = Wilder (exponential) RSI; off = simple average of gains and losses." },
  "range-ind-harsi-stoch-len": { does: "Lookback for the HA stochastic's raw %K (−50 to +50)." },
  "range-ind-harsi-smooth-k": { does: "EMA period applied to raw %K." },
  "range-ind-harsi-smooth-d": { does: "EMA period applied to %K to make %D." },
  "range-ind-harsi-stoch-fit": { does: "Scale of the centred HARSI RSI: 0–100 RSI mapped to −fit … +fit so it overlays the ±50 stochastic (a percentage, not a length).", note: "Default 80." },

  // ── Band tables ───────────────────────────────────────────────────────────
  "range-band-limit": { does: "How many of the qualifying bands to list, after the firing and column filters and the current sort." },
  "range-band-col-band": { does: "Sort by the band's definition: one line per indicator with its value range and quantile (pool mode shows the quantile only, since cut-offs are per ticker)." },
  "range-band-col-hits": { does: "Bars in band: the number of bars that fell in the band (in-sample bars when walk-forward is on).", note: "Must be at least Min Hits." },
  "range-band-col-win": { does: "% up: share of the band's forward returns above zero (not above the baseline). Not a target hit." },
  "range-band-col-mean": { does: "Sort by the mean forward return of the band's bars at the horizon.", read: FWD },
  "range-band-col-median": { does: "Sort by the median forward return of the band's bars." },
  "range-band-col-std": { does: "Sort by the sample standard deviation of the band's forward returns." },
  "range-band-col-lift": { does: "vs all bars (pp): band mean minus the baseline mean over all eligible bars, in percentage points.", read: LIFT + " Must be at least Min Lift in size." },
  "range-band-col-tstat": { does: "Sort by t-stat = lift / (σ / √hits): how many standard errors the band's mean sits from the baseline.", read: "|t| ≥ 2 is the usual bar; overlapping forward windows inflate it, so treat it as a ranking aid, not a p-value." },
  "range-band-col-oos-hits": { does: "Test bars in band: the number of out-of-sample bars that fell in the band (walk-forward only).", read: WF },
  "range-band-col-oos-mean": { does: "Sort by the mean out-of-sample forward return of the band." },
  "range-band-col-oos-lift": { does: "Test vs all bars: out-of-sample lift (OOS band mean − OOS baseline mean). Green when its sign agrees with the in-sample lift, amber when it flipped." },
  "range-band-col-oos-win": { does: "Sort by the share of out-of-sample band returns above zero." },
  "range-band-col-last-hit": { does: "Last in band: the most recent bar date that fell in the band." },
  "range-band-col-now": { does: "In band now: whether the band is live: ● when the last bar sits in it (single), or the tickers currently in it (pool / basket)." },

  // ── Result panel ──────────────────────────────────────────────────────────
  "range-firing-filter": {
    does: "Keep only bands that are live now (a ticker sits in them on the last bar) or whose Last Hit is within N bars of the run's last bar.",
    read: "Range has no Screen run: the Now and Last Hit columns are the screen.",
  },
  "range-export-csv": { does: "Download both band tables (rows passing the column filters) as CSV: side, band, hits, win %, μ, median, σ, lift, t-stat, last hit, currently-in, OOS columns and, in pool mode, the tickers now in the band." },
};

export const RANGE_EXPLAINERS: ExplainerCatalog = {
  "range-stats": {
    title: "How a band is scored",
    intro: BAND_RULE + " " + FWD + " " + WARMUP,
    rows: [
      { label: "Baseline", does: "Mean and σ of the forward return over every eligible bar of every dataset in the run (the summary bar).", reads: "What a random bar did." },
      { label: "Bars in band", does: "Bars inside the cell.", reads: "Sample size; ≥ Min Hits." },
      { label: "vs all bars (pp)", does: "Cell mean − baseline mean. Positive → Long Bands, negative → Short Bands; tables sort by |lift|.", reads: "Edge per trade over doing nothing." },
      { label: "% up", does: "Share of the cell's forward returns above zero.", reads: "Consistency, independent of the baseline." },
      { label: "t-stat", does: "lift / (sample σ / √hits).", reads: "|t| ≥ 2 is the usual bar; overlapping windows inflate it." },
      { label: "In band now / Last in band", does: "Whether the last bar sits in the band (which tickers, in pool mode) and the last date any bar did.", reads: "Today's screen." },
    ],
    more: "lib/rangeSearch.ts",
  },
  "range-walk-forward": {
    title: "Walk-forward IS / OOS",
    intro: WF,
    rows: [
      { label: "In-sample columns", does: "Bars in band, % up, Avg fwd, vs all bars, t-stat from the first Train % of eligible bars; quantile edges come from the same bars.", reads: "What the search fitted." },
      { label: "OOS columns", does: "The same cell (same edges) applied to the remaining bars: Test bars in band, Test avg fwd, Test vs all bars (vs the OOS baseline), Test % up.", reads: "Did the edge survive unseen data?" },
      { label: "Colour", does: "Test vs all bars is green when its sign matches the in-sample lift, amber when it flipped.", reads: "Amber = weak or lucky band." },
    ],
    finding: "Only single-name runs (and Combined baskets) support it: pooled searches share edges across tickers and have no per-ticker split.",
  },
};

registerHints(RANGE_HINTS, RANGE_EXPLAINERS, HINT_PAGE);
