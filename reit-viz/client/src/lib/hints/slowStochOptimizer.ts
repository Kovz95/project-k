// Slow Stochastic Optimizer control hints (docs/control-hints-plan.md §1, T4).
// Keyed by data-testid. Templated testids (`slowstoch-mode-${m}`) are keyed per
// value; column headers (`slowstoch-col-${key}`) by their base + column key.
// Engine facts come from lib/slowStochSweep.ts and lib/forwardReturns.ts.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["slow-stoch-optimizer"],
  name: "Slow Stochastic Optimizer",
  prefix: ["slowstoch", "eval-firing", "plot-on-charts", "screen-config"],
  files: ["client/src/pages/SlowStochOptimizer.tsx"],
};

// Shared across the optimizer family (same testids on several pages, so the text
// must hold on every page that registers it).
const HIT_RULE =
  "Threshold: a signal is a hit when the forward return reached the target at ANY bar inside the horizon (peak for longs, trough for shorts), not just at the end. Band: a hit when the path entered the min–max band.";
const COMPOSITE_RULE =
  "Composite (0–100) = 40 % hit rate (weighted toward 3M / 6M), 25 % average return, 15 % profit factor, 10 % return/risk, 10 % signal-count factor (fewer than 20 signals is penalised, fewer than 3 heavily).";
const DATE_PRESET_NOTE =
  "Presets subtract 252 calendar days per year from today (not trading days), so 1Y spans roughly eight months; type the dates for an exact span.";
const RANK_BY_NOTE =
  "In the current build every option maps to the same weights (getScoreWeights ignores the choice), so switching it changes nothing; the row score is always 0.6 × composite + 0.4 × mean hit rate (as %), on the composite's 0–100 scale.";

const PLOT_ROW_HINT = {
  does: "Open this name on Charts as a temporary research view with the row's best-config indicator and, when a Screen run computed them, its dated entries. Charts shows a 'Back to Research' link.",
  note: "HARSI and TVA have no Charts renderer: there the button needs a Screen run (or Evaluate) first and plots the dated entries only. Combined baskets have no chartable series.",
};
const PLOT_EVAL_HINT = {
  does: "Open the Evaluate ticker on Charts with this setup's indicator and the evaluated entries as dated markers.",
  note: "Disabled until Evaluate has been re-run after any input change, and for combined baskets (no chartable series). HARSI and TVA plot the entries only.",
};
const SCREEN_ROW_HINT = {
  does: "Copy this row's best config into the Evaluate inputs and re-run the current scope with ONLY that config, recording when each name last fired it.",
  read: "The firing filter switches to 'Fired within N bars' and an 'Alert me' button appears so the screen can run nightly.",
  note: "A Screen run does not overwrite the saved full sweep; the next normal Run clears it.",
};
const SCREEN_LABEL_HINT = { does: "The one config the last Screen run tested on every name; the firing filter and Alert me refer to it." };
const FIRING_FILTER_HINT = {
  does: "Keep only names that fired the screened config on the latest bar, or within the last N bars.",
  read: "Needs a Screen run for exact-config firing dates; without one the page falls back to its live-signal column (today only), and names with no data at all are hidden.",
};
const FIRING_BARS_HINT = { does: "N for 'Fired within N bars': the most recent bar counts as 0.", note: "Clamped to 0–252." };

const MODE_HINTS: HintCatalog = {
  "slowstoch-mode-single": { does: "Sweep one ticker (or the basket pill's synthetic series) on the chosen input series." },
  "slowstoch-mode-universe": { does: "Sweep every ticker that passes the universe source and classification filters; one result row per name." },
  "slowstoch-mode-pair": {
    does: "Sweep the A/B price ratio of two tickers as if it were one instrument.",
    note: "Pair modes offer D, W and M only (no W/D or M/D).",
  },
  "slowstoch-mode-pairCombo": { does: "Sweep every pair in the leg set; each A/B ratio becomes one row." },
  "slowstoch-mode-basket": { does: "Sweep a basket: each constituent on its own, or one combined series, per Basket Run Mode." },
};

const SIGNAL_KIND_HINTS = {
  kd_cross: {
    does: "Long when Slow %K crosses above %D, short when it crosses below — anywhere on the 0–100 scale.",
    read: "Fires most often; OB/OS thresholds are ignored, so the grid drops them.",
  },
  k_threshold: {
    does: "Long when %K crosses up through the OS level (leaving oversold), short when it crosses down through the OB level (leaving overbought).",
    read: "%D is not used, so Smooth D drops out of the grid.",
  },
  kd_cross_in_zone: {
    does: "Long when %K crosses above %D while both sit below the OS level; short when %K crosses below %D while both sit above the OB level.",
    read: "The most selective mode and the default: a K-D cross that also needs an extreme zone.",
  },
};

export const SLOWSTOCH_HINTS: HintCatalog = {
  // ── Header ────────────────────────────────────────────────────────────────
  "slowstoch-view-optimize": { does: "Show the grid search: sweep many K / smoothing / threshold combinations and rank names by how their best config's signals performed." },
  "slowstoch-view-evaluate": { does: "Show the single-setup tester: score ONE exact Slow Stochastic configuration on one ticker or pair, with a full forward-return table and hit conditions." },
  "slowstoch-date-preset": {
    does: "Set the history window both tabs run on to a trailing span ending today (All = the whole stored history, YTD = since 1 January).",
    note: DATE_PRESET_NOTE,
  },
  "slowstoch-date-start": { does: "First date of the history used for signals and forward returns; typing a date switches the preset to custom." },
  "slowstoch-date-end": { does: "Last date of the history used; forward returns past this date are not measured." },

  // ── Evaluate tab ──────────────────────────────────────────────────────────
  "slowstoch-eval-mode-single": { does: "Evaluate on one ticker (or a basket from the pill) with the chosen input series." },
  "slowstoch-eval-mode-pair": { does: "Evaluate on the A/B price ratio of two tickers.", note: "Pairs always run on daily bars here." },
  "slowstoch-eval-side-long": { does: "Score only the long (buy) signals: a hit is a rise of at least the target within the horizon." },
  "slowstoch-eval-side-short": { does: "Score only the short (sell) signals: a hit is a fall of at least the target within the horizon." },
  "slowstoch-eval-kind-kd_cross": SIGNAL_KIND_HINTS.kd_cross,
  "slowstoch-eval-kind-k_threshold": SIGNAL_KIND_HINTS.k_threshold,
  "slowstoch-eval-kind-kd_cross_in_zone": SIGNAL_KIND_HINTS.kd_cross_in_zone,
  "slowstoch-eval-klength": {
    does: "Lookback in bars for the raw %K: 100 × (close − lowest low) / (highest high − lowest low) over this many bars.",
    note: "2–50; default 14. The first K + Smooth K + Smooth D + 20 bars are warm-up and never signal.",
  },
  "slowstoch-eval-smoothk": { does: "Simple-moving-average length applied to raw %K to make Slow %K.", note: "1–20; default 3. 1 = fast stochastic." },
  "slowstoch-eval-smoothd": { does: "Simple-moving-average length applied to Slow %K to make %D (the signal line).", note: "1–20; default 3. Not used by K OB/OS Cross." },
  "slowstoch-eval-ob": { does: "Overbought level on the 0–100 scale: K OB/OS Cross shorts when %K drops back through it; K-D Cross in Zone needs both K and D above it to short.", note: "50–99; default 80." },
  "slowstoch-eval-os": { does: "Oversold level on the 0–100 scale: K OB/OS Cross goes long when %K rises back through it; K-D Cross in Zone needs both K and D below it to go long.", note: "1–49; default 20." },
  "slowstoch-eval-target": {
    does: "Favourable move, in %, that makes a signal a hit (reached at any bar inside the horizon).",
    note: "Shared with the Optimize tab's threshold target: changing it here changes the next sweep too.",
  },
  "slowstoch-eval-hold": {
    does: "Cooldown in bars: a signal that fires within this many bars of the previous accepted signal is skipped, so overlapping entries do not double count.",
    note: "0 = keep every signal. Shared with the Optimize tab's Min hold.",
  },
  "slowstoch-eval-run": {
    does: "Compute Slow %K / %D with these exact parameters on the selected ticker or pair, find the chosen side's signals, and measure their 1W–6M forward returns (3M is the headline horizon).",
    read: "Fills the result panel below and, with 10+ signals, the Hit Conditions profile.",
  },
  "plot-on-charts-eval": PLOT_EVAL_HINT,

  // ── Optimize toolbar ──────────────────────────────────────────────────────
  ...MODE_HINTS,
  "slowstoch-basket-mode-stocks": { does: "Sweep each basket constituent on its own; one result row per name." },
  "slowstoch-basket-mode-combined": {
    does: "Blend the constituents into one synthetic OHLC series with the basket's weighting scheme and sweep it as a single name.",
    note: "Combined series cannot be plotted on Charts.",
  },
  "slowstoch-refresh": { does: "Re-download this ticker's price record from the server and update the fetched-at time." },
  "slowstoch-signal-kd_cross": SIGNAL_KIND_HINTS.kd_cross,
  "slowstoch-signal-k_threshold": SIGNAL_KIND_HINTS.k_threshold,
  "slowstoch-signal-kd_cross_in_zone": SIGNAL_KIND_HINTS.kd_cross_in_zone,
  "slowstoch-grid-quick": { does: "One config only: K 14, Smooth K 3, Smooth D 3, OB 80 / OS 20 — a sanity check, not a search." },
  "slowstoch-grid-standard": { does: "K {9, 14, 21} × Smooth K 3 × Smooth D {3, 5} × OB {75, 80, 85} × OS {15, 20, 25}; up to 54 configs depending on the signal kind." },
  "slowstoch-grid-deep": {
    does: "K {5, 9, 14, 21, 28} × Smooth K {1, 3, 5} × Smooth D {3, 5, 9} × OB {70–85} × OS {15–30}; up to 720 configs for K-D Cross in Zone.",
    note: "The default. Runs in Web Workers; the combo count beside the buttons is per name.",
  },
  "slowstoch-return-mode": {
    does: "What counts as a hit: Threshold = the forward path reached the target %, Band = the forward path entered a min–max return band.",
    read: HIT_RULE,
    note: "Band mode scores and ranks on the band hit rate; the hit columns switch to it.",
  },
  "slowstoch-target": { does: "Favourable move that makes a signal a hit, as a fraction of the entry price (5 % default).", read: HIT_RULE },
  "slowstoch-band": {
    does: "Return band a signal's forward path must enter to count as a band hit (e.g. 3–7 %: moved at least 3 % but was seen inside 7 % at some bar).",
    read: "Bands separate 'moved the right amount' from 'ran away'; the composite then uses the band hit rate.",
  },
  "slowstoch-min-hold": {
    does: "Cooldown in bars after an accepted signal; later signals inside it are skipped so entries do not overlap.",
    note: "Units are bars at the run frequency (weekly bars when W is selected) despite the 'd' label. 0–60; default 1. Shared with Evaluate's Hold.",
  },
  "slowstoch-run": {
    does: "Load every name in scope, sweep the selected grid for the selected signal kind in Web Workers, and rank names by their best long or short config.",
    read: "Rows stream in every third name. Each row keeps its top 24 configs for the expand view.",
    note: "Disabled until the mode has a valid target (ticker, two different pair legs, or a non-empty universe).",
  },
  "slowstoch-cancel": { does: "Stop the sweep after the names already dispatched finish; completed rows stay." },
  "slowstoch-export-csv": {
    does: "Download the rows currently shown as CSV: one line per name and side (long, short) with its best config, score, signal count and per-horizon hit %, average return and profit factor.",
  },

  // ── Filter / rank bar ─────────────────────────────────────────────────────
  "slowstoch-filter-text": { does: "Keep only rows whose ticker or company name contains this text (case-insensitive)." },
  "eval-firing-filter": FIRING_FILTER_HINT,
  "eval-firing-bars": FIRING_BARS_HINT,
  "screen-config-label": SCREEN_LABEL_HINT,
  "slowstoch-rank-by": {
    does: "Intended to choose which statistic picks each name's best config and orders the rows.",
    note: RANK_BY_NOTE,
  },

  // ── Results table headers ─────────────────────────────────────────────────
  "slowstoch-col-ticker": { does: "The name. Click a row to expand its top configs." },
  "slowstoch-col-currentSignal": { does: "The live state of the best config on the latest bar: '→ Buy' / '→ Sell' when it fired on that bar, otherwise the current zone." },
  "slowstoch-col-slowK": { does: "%K now: the latest Slow %K of the best config (0–100)." },
  "slowstoch-col-slowD": { does: "%D now: the latest %D of the best config (0–100)." },
  "slowstoch-col-score": {
    does: "The row score of the displayed side: 0.6 × composite + 0.4 × mean hit rate across the six horizons, on the composite's 0–100 scale (70 composite + 60% hit = 66).",
    read: COMPOSITE_RULE,
  },
  "slowstoch-col-bestConfig": { does: "The best config's label: kind(K, Smooth K, Smooth D) and, where used, OB/OS levels." },
  "slowstoch-col-side": { does: "Which side (Long or Short) scored higher for the name; the row shows that side's statistics." },
  "slowstoch-col-sigs": { does: "Signals (n): the number of signals the best config produced on that side after the min-hold cooldown.", note: "Fewer than 20 signals lowers the composite; fewer than 10 noticeably." },
  "slowstoch-col-hit": { does: "The share of the best config's signals that were hits within this horizon.", read: HIT_RULE },
  "slowstoch-col-avg": { does: "The mean point-to-point return of the best config's signals at this horizon (signed, not direction-adjusted)." },
  "plot-on-charts-row": PLOT_ROW_HINT,
  "screen-config-row": SCREEN_ROW_HINT,
  "slowstoch-hc": {
    does: "Open the Hit Conditions profile for this config: what other indicators looked like on the bars that went on to hit versus the bars that missed.",
    note: "Needs at least 10 signals and the name's price context from this run (not available after a reload).",
  },
  // Input Series / close-only stochastic (docs/metric-expansion-partial-plan.md P5).
  "slowstoch-range-hl": {
    does: "Classic slow stochastic: %K = where the close sits between the lowest LOW and highest HIGH of the last K bars. The default for price runs.",
    note: "Not available on a metric run: a metric has no intrabar high or low.",
  },
  "slowstoch-range-close": {
    does: "Stochastic (close-only): %K = where the close sits between the lowest and highest CLOSE of the last K bars (no highs or lows). Same smoothing, %D and signal kinds as the classic one.",
    read: "Equals the classic stochastic on a series whose high = low = close. The results caption and Evaluate label say 'close-only'.",
    note: "Opt-in on price (default off). A metric run always uses it — picked automatically, the classic button disabled.",
  },
};

export const SLOWSTOCH_EXPLAINERS: ExplainerCatalog = {
  "slowstoch-range": {
    title: "Stochastic range: High/Low vs close-only",
    intro: "Both compute raw %K over K bars, smooth it by SMA(smooth K) and take %D = SMA(smooth D); they differ only in the range the close is placed in.",
    rows: [
      { label: "High/Low (classic)", does: "%K = 100 × (close − lowest low) / (highest high − lowest low).", reads: "Where the close sits inside the bars' full trading range." },
      { label: "Stochastic (close-only)", does: "%K = 100 × (close − lowest close) / (highest close − lowest close).", reads: "Where the close sits among its own recent closes." },
    ],
    finding: "Input Series 'Metric…' runs the stochastic on a metric (P/FFO, a yield, short interest…) carried onto trading days with no lookahead; it is always close-only and every hit rate / return stays on the stock's price. Pairs and combined baskets stay on price.",
  },
  "slowstoch-signal": {
    title: "Slow Stochastic signal kinds",
    intro: "Raw %K = 100 × (close − lowest low) / (highest high − lowest low) over K bars; Slow %K = SMA(raw %K, Smooth K); %D = SMA(Slow %K, Smooth D). Every kind fires on the bar the condition first becomes true; the forward return is measured from that bar's close.",
    rows: [
      { label: "K-D Cross", does: "Slow %K crosses %D: up = long, down = short. OB/OS levels unused.", reads: "Most signals, least selective." },
      { label: "K OB/OS Cross", does: "%K crosses up through OS = long (leaving oversold); crosses down through OB = short (leaving overbought). %D unused.", reads: "Classic exit-from-extreme timing." },
      { label: "K-D Cross in Zone", does: "K crosses above D with BOTH below OS = long; K crosses below D with BOTH above OB = short.", reads: "Fewest signals; the default." },
    ],
    finding: "Grid size changes with the kind: Deep is 45 configs for K-D Cross, 240 for K OB/OS Cross and 720 for K-D Cross in Zone.",
  },
  "slowstoch-return-mode": {
    title: "Threshold vs Band — what 'hit' means",
    rows: [
      { label: "Threshold", does: "Hit when the forward path reached +target (long) or −target (short) at ANY bar inside the horizon window.", reads: "Did it get there at all?" },
      { label: "Band", does: "Hit when the forward path was seen inside [min, max] (sign-flipped for shorts) at any bar inside the horizon.", reads: "Did it move the right amount without running away?" },
      { label: "Avg / PF columns", does: "Always point-to-point returns at the horizon's end, independent of the mode.", reads: "Size and consistency." },
    ],
    finding: COMPOSITE_RULE + " Band mode feeds the band hit rate into the composite in place of the threshold hit rate.",
  },
};

registerHints(SLOWSTOCH_HINTS, SLOWSTOCH_EXPLAINERS, HINT_PAGE);
