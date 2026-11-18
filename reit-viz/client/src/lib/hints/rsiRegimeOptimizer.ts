// RSI Regime Optimizer control hints (docs/control-hints-plan.md §1, T4). Keyed
// by data-testid; templated ids (`optimizer-mode-${m}`, `rsi-sort-${s}`) per value,
// column headers (`rsi-col-hit-${h}`) by base. Engine facts: lib/rsiRegimeSweep.ts
// (grid, zones, transitions) and lib/forwardReturns.ts (hit / composite).
import { RSI_CATEGORIES, RSI_PERIODS, OS_LEVELS, OB_LEVELS } from "@/lib/rsiRegimeSweep";
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["rsi-regime"],
  name: "RSI Regime Optimizer",
  prefix: ["rsi", "optimizer-mode", "eval-firing", "plot-on-charts", "screen-config", "export"],
  files: ["client/src/pages/RSIRegimeOptimizer.tsx"],
};

const HIT_RULE =
  "Threshold: a signal is a hit when the forward return reached the target at ANY bar inside the horizon (peak for longs, trough for shorts), not just at the end. Band: a hit when the path entered the min–max band.";
const COMPOSITE_RULE =
  "Composite (0–100) = 40 % hit rate (weighted toward 3M / 6M), 25 % average return, 15 % profit factor, 10 % return/risk, 10 % signal-count factor (fewer than 20 signals is penalised, fewer than 3 heavily).";
const DATE_PRESET_NOTE =
  "Presets subtract 252 calendar days per year from today (not trading days), so 1Y spans roughly eight months; type the dates for an exact span.";
const RANK_BY_NOTE =
  "In the current build every option maps to the same weights (getScoreWeights ignores the choice), so switching it changes nothing; the row score is always 0.6 × composite + 0.4 × mean hit rate (as %), on the composite's 0–100 scale.";
const ZONES =
  "Zones from the OS / OB levels and their midpoint: Oversold ≤ OS; Neutral Low below mid − 5; Neutral within ±5 of mid; Neutral High above mid + 5; Overbought ≥ OB.";
const GRID = `RSI length {${RSI_PERIODS.join(", ")}} × OS {${OS_LEVELS.join(", ")}} × OB {${OB_LEVELS.join(", ")}} = 48 configs per name; each config scores every zone (or transition) separately.`;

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
  "optimizer-mode-single": { does: "Sweep one ticker (or the basket pill's synthetic series) on the chosen input series." },
  "optimizer-mode-universe": { does: "Sweep every ticker that passes the universe source and classification filters; one result row per name." },
  "optimizer-mode-pair": {
    does: "Sweep the A/B price ratio of two tickers as if it were one instrument.",
    note: "Pair modes run on daily bars; the frequency picker narrows or hides accordingly.",
  },
  "optimizer-mode-pairCombo": { does: "Sweep every pair in the leg set; each A/B ratio becomes one row." },
  "optimizer-mode-basket": { does: "Sweep a basket: each constituent on its own, or one combined series, per Basket Run Mode." },
};

const catLine = (k: keyof typeof RSI_CATEGORIES) => `${RSI_CATEGORIES[k].label} (${RSI_CATEGORIES[k].direction === "sell" ? "short" : "long"}): ${RSI_CATEGORIES[k].description}`;

export const RSI_HINTS: HintCatalog = {
  // ── Header ────────────────────────────────────────────────────────────────
  "rsi-view-optimize": { does: "Show the grid search: sweep RSI length × OS × OB and rank names by the zone or transition whose forward returns scored best." },
  "rsi-view-evaluate": { does: "Show the single-setup tester: score ONE exact RSI configuration and signal mode on one ticker or pair, with a full forward-return table and hit conditions." },
  "rsi-date-preset": {
    does: "Set the history window both tabs run on to a trailing span ending today (All = the whole stored history, YTD = since 1 January).",
    note: DATE_PRESET_NOTE,
  },
  "rsi-date-start": { does: "First date of the history used for signals and forward returns; typing a date switches the preset to custom." },
  "rsi-date-end": { does: "Last date of the history used; forward returns past this date are not measured." },

  // ── Evaluate tab ──────────────────────────────────────────────────────────
  "rsi-eval-mode-single": { does: "Evaluate on one ticker (or a basket from the pill) with the chosen input series." },
  "rsi-eval-mode-pair": { does: "Evaluate on the A/B price ratio of two tickers.", note: "Pairs always run on daily bars." },
  "rsi-eval-side-long": { does: "Score only the long side: a hit is a rise of at least the target within the horizon." },
  "rsi-eval-side-short": { does: "Score only the short side: a hit is a fall of at least the target within the horizon." },
  "rsi-eval-signal-mode": {
    does: "Which RSI event is the entry: entering one of the five zones (signal on the bar the zone changes to it) or one of the four level crossings.",
    read: ZONES,
    note: "Side is chosen separately: an Oversold Zone entry scored Short measures the opposite of its natural direction.",
  },
  "rsi-eval-period": { does: "Wilder RSI lookback in bars.", note: "2–100; default 14. The first length + 126 bars are warm-up and never signal." },
  "rsi-eval-os": { does: "Oversold level (0–100): RSI at or below it is the Oversold zone; the enter / exit oversold transitions cross it.", note: "1–49; default 30." },
  "rsi-eval-ob": { does: "Overbought level (0–100): RSI at or above it is the Overbought zone; the enter / exit overbought transitions cross it.", note: "51–99; default 70. The neutral sub-zones sit ±5 around the OS–OB midpoint." },
  "rsi-eval-target": {
    does: "Favourable move, in %, that makes a signal a hit (reached at any bar inside the horizon).",
    note: "Shared with the Optimize tab's threshold target: changing it here changes the next sweep too.",
  },
  "rsi-eval-hold": {
    does: "Cooldown in bars: a signal within this many bars of the previous accepted signal is skipped.",
    note: "0 = keep every signal. Evaluate only — the grid sweep does not apply a cooldown.",
  },
  "rsi-eval-run": {
    does: "Compute RSI with these exact parameters at the selected frequency, find the chosen event's signals, and measure the chosen side's 1W–6M forward returns (3M is the headline horizon).",
    read: "Fills the result panel below and, with 10+ signals, the Hit Conditions profile. Needs at least 252 bars in the date range (24 monthly / 52 weekly after resampling).",
  },
  "plot-on-charts-eval": PLOT_EVAL_HINT,

  // ── Optimize toolbar ──────────────────────────────────────────────────────
  "rsi-signal-mode-zone": {
    does: "Signal on every bar the RSI zone changes, bucketed by the zone entered; each config reports all five zones and the best one becomes the row's Best Signal.",
    read: ZONES + " Oversold and the neutral zones are scored long, Overbought short.",
  },
  "rsi-signal-mode-transition": {
    does: "Signal on RSI crossing the OS or OB level: Enter / Exit Oversold are scored long, Enter / Exit Overbought short.",
    read: "Four buckets per config instead of five; crossings are rarer than zone changes, so expect fewer signals.",
  },
  ...MODE_HINTS,
  "rsi-basket-mode-stocks": { does: "Sweep each basket constituent on its own; one result row per name." },
  "rsi-basket-mode-combined": {
    does: "Blend the constituents into one synthetic OHLC series with the basket's weighting scheme and sweep it as a single name.",
    note: "Combined series cannot be plotted on Charts.",
  },
  "rsi-return-threshold": { does: "Score hits against a single target: the forward path reached ±target inside the horizon.", read: HIT_RULE },
  "rsi-return-band": {
    does: "Score hits against a return band: the forward path entered [min, max] inside the horizon.",
    read: "The Hit columns switch to the band hit rate and the composite uses it.",
  },
  "rsi-target": { does: "Favourable move, as a fraction of entry price, that makes a signal a hit (5 % default).", read: HIT_RULE, note: "Shared with Evaluate's Target %." },
  "rsi-band": { does: "Preset return band for band mode; Min % and Max % edit the same band by hand.", read: "E.g. 5–10 %: moved at least 5 % but was seen inside 10 % at some bar — the right amount without running away." },
  "rsi-band-min": { does: "Lower edge of the band in % (0–100)." },
  "rsi-band-max": { does: "Upper edge of the band in % (0–100)." },
  "rsi-run": {
    does: "Load every name in scope, sweep the 48-config grid in Web Workers for the selected signal mode, and rank names by their best (config, zone or transition) composite.",
    read: GRID + " Rows stream in every fifth name; each keeps its top 24 configs.",
    note: "Weekly / monthly runs resample first; W/D and M/D compute the RSI on weekly / monthly bars and project it onto daily bars.",
  },
  "rsi-cancel": { does: "Stop the sweep after the names already dispatched finish; completed rows stay." },

  // ── Results bar ───────────────────────────────────────────────────────────
  "eval-firing-filter": FIRING_FILTER_HINT,
  "eval-firing-bars": FIRING_BARS_HINT,
  "screen-config-label": SCREEN_LABEL_HINT,
  "rsi-sort-score": { does: "Order rows by best score, highest first (the default). Clicking a column header overrides this order." },
  "rsi-sort-rsi": { does: "Order rows by the latest RSI value, highest first." },
  "rsi-sort-signal": { does: "Order rows alphabetically by the Current Signal label." },
  "rsi-sort-ticker": { does: "Order rows by ticker, A→Z." },
  "rsi-rank-by": { does: "Intended to choose which statistic picks each name's best config and orders the rows.", note: RANK_BY_NOTE },
  "export-csv": {
    does: "Download the rows currently shown (after filters and sort) as CSV with the row's statistics per horizon.",
    read: "Here: ticker, name, latest RSI, current signal, best signal, score and the best config's hit rate and average return for 1M and longer.",
  },

  // ── Table headers ─────────────────────────────────────────────────────────
  "rsi-col-ticker": { does: "The name. Click a row to expand its top 6 configs with every zone's forward-return table." },
  "rsi-col-rsi": { does: "RSI now: the latest RSI of the row's best config (0–100). Green ≤ 40, red ≥ 60." },
  "rsi-col-current-signal": {
    does: "The live state on the latest bar: the zone the RSI sits in, or a transition arrow (→ entering, ← exiting) when a level was crossed on that bar.",
    note: "Without a Screen run the firing filter uses these arrows.",
  },
  "rsi-col-best-config": { does: "The best config label: RSI(length) with its OS / OB levels." },
  "rsi-col-best-signal": { does: "The zone or transition that scored best for the best config — the event the row's statistics describe." },
  "rsi-col-hit": { does: "The share of the best signal's occurrences that were hits within this horizon (1M and longer are shown).", read: HIT_RULE },
  "rsi-col-avg": { does: "The mean point-to-point return of the best signal's occurrences at this horizon (signed, not direction-adjusted)." },
  "rsi-col-pf": { does: "Profit factor at this horizon: winning returns ÷ losing returns in the signal's direction. ∞ = no losers." },
  "rsi-col-score": { does: "The row score: 0.6 × composite + 0.4 × mean hit rate across the six horizons, on the composite's 0–100 scale (70 composite + 60% hit = 66).", read: COMPOSITE_RULE },
  "plot-on-charts-row": PLOT_ROW_HINT,
  "screen-config-row": SCREEN_ROW_HINT,
  "rsi-hc": {
    does: "Open the Hit Conditions profile for this config and zone: what other indicators looked like on the bars that went on to hit versus the bars that missed.",
    note: "Needs at least 10 signals and the name's price context from this run (not available after a reload).",
  },
};

export const RSI_EXPLAINERS: ExplainerCatalog = {
  "rsi-signal-mode": {
    title: "Zone Entry vs Transition",
    intro: GRID + " " + ZONES,
    rows: [
      { label: "Zone Entry", does: "Signal on the bar the zone changes; bucketed by the zone entered. Five buckets: " + (["oversold", "neutral_low", "neutral", "neutral_high", "overbought"] as const).map((k) => RSI_CATEGORIES[k].label).join(", ") + ".", reads: "Where is RSI now, and what happened after it got there?" },
      { label: "Transition", does: "Signal on crossing a level. Four buckets: " + (["enter_oversold", "exit_oversold", "enter_overbought", "exit_overbought"] as const).map((k) => RSI_CATEGORIES[k].label).join(", ") + ".", reads: "Classic momentum turns; fewer signals." },
      { label: "Direction", does: "Oversold, the neutral zones and the oversold transitions are scored long; Overbought and the overbought transitions short.", reads: "Hits and PF follow that direction." },
    ],
    finding: COMPOSITE_RULE + " " + HIT_RULE,
    more: "lib/rsiRegimeSweep.ts",
  },
  "rsi-eval-signal-mode": {
    title: "Evaluate signal modes",
    intro: ZONES,
    rows: (Object.keys(RSI_CATEGORIES) as (keyof typeof RSI_CATEGORIES)[]).map((k) => ({
      label: RSI_CATEGORIES[k].label,
      does: catLine(k),
      reads: RSI_CATEGORIES[k].direction === "sell" ? "Natural side: Short" : "Natural side: Long",
    })),
    finding: "Evaluate scores whichever Side you pick; the natural side above is only what the grid sweep assumes.",
  },
};

registerHints(RSI_HINTS, RSI_EXPLAINERS, HINT_PAGE);
