// Oscillators (Slow Stochastic / EWO optimizer) control hints — docs/control-hints-plan.md
// §1, §3. Keyed by data-testid. The page predates the `osc-` convention, so a few
// controls keep their original testids (`optimizer-mode-*`, `ewo-display-*`,
// `min-hold`, `export-csv`, `input-results-filter`, `button-clear-results-filter`,
// `plot-on-charts-*`, `screen-config-*`, `eval-firing-*`); those prefixes are listed
// here so the coverage test sees them. `eval-firing-*` are page controls (the
// firing filter), not the shared EvaluatorPanel. Text only, three parts stack.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["oscillators"],
  name: "Oscillators",
  prefix: [
    "osc", "oscillators", "eval-firing", "ewo-display", "optimizer-mode", "min-hold",
    "export-csv", "input-results-filter", "button-clear-results-filter", "plot-on-charts", "screen-config",
  ],
  files: ["client/src/pages/Oscillators.tsx"],
};

// Shared facts (kept in one place so the Optimize and Evaluate copies cannot drift).
const EXIT_BAND = "Exit Band: buy when %K crosses up through the oversold line, sell when it crosses down through the overbought line.";
const KD_ZONE = "K×D in Zone: buy when %K crosses above %D while both sit below the oversold line, sell when %K crosses below %D while both sit above the overbought line.";
const EWO_DEF = "EWO = SMA(fast) − SMA(slow) of each bar's midpoint (high + low) / 2.";
const EWO_SIGNALS = "Buy when EWO crosses up through +threshold, sell when it crosses down through −threshold; threshold 0 = the zero line.";
const HIT_DEF = "Hit = any close inside the horizon moved at least Target in the trade's favour (buy: up, sell: down), not the end-of-horizon return.";
const DATA_GATE = "Needs at least 252 daily bars inside the date range (52 weekly / 24 monthly bars on W / M); thinner names are skipped silently.";
const DATE_RANGE_SHARED = "One date range serves both the Optimize and Evaluate views.";

export const OSC_HINTS: HintCatalog = {
  // ── View ──────────────────────────────────────────────────────────────────
  "osc-view-optimize": {
    does: "Sweep every Stoch or EWO parameter combination over the scope and rank each name's best config by forward-return hit rate.",
    read: "Slow Stoch sweeps 162 configs (K period × smooth K × smooth D × OS × OB); EWO sweeps 22,350 (fast × slow × threshold) on a worker pool.",
  },
  "osc-view-evaluate": {
    does: "Score ONE specific oscillator setup on one ticker (or one A/B ratio): its signals, forward-return table and hit conditions.",
    read: "Use it to check a config the sweep surfaced, or to plot a hand-tuned setup on Charts.",
  },

  // ── Evaluate view ─────────────────────────────────────────────────────────
  "osc-eval-mode-single": { does: "Evaluate on one ticker's own OHLC bars (highs / lows feed the stochastic range and the EWO midpoint)." },
  "osc-eval-mode-pair": {
    does: "Evaluate on the A ÷ B price ratio instead of a single name.",
    read: "The ratio has no highs / lows, so the stochastic is close-only (high = low = close) and EWO's midpoint is the ratio itself. Pairs always run on daily bars.",
  },
  "osc-pair-chart": {
    does: "Open the A ÷ B ratio in the shared pair chart overlay with the full indicator suite.",
    note: "Needs two different tickers; combined baskets have no chartable series.",
  },
  "osc-eval-side-long": {
    does: "Evaluate the buy signals: Target is reached when price rises by Target %, and a win is a positive horizon return.",
  },
  "osc-eval-side-short": {
    does: "Evaluate the sell signals: Target is reached when price falls by Target %, and a win is a negative horizon return.",
  },
  "osc-eval-family-stoch": {
    does: "Evaluate a slow stochastic setup: %K over K period highs / lows, smoothed twice, with oversold / overbought lines.",
    read: "Signal definition comes from the Mode select next to it.",
  },
  "osc-eval-family-ewo": {
    does: "Evaluate an Elliott Wave Oscillator setup. " + EWO_DEF,
    read: EWO_SIGNALS,
  },
  "osc-eval-stoch-signal": {
    does: "Which event counts as a stochastic signal.",
    read: EXIT_BAND + "\n" + KD_ZONE,
    note: "Exit Band fires more often (every band exit); K×D in Zone waits for the turn inside the band, so it is rarer and earlier.",
  },
  "osc-eval-stoch-k": {
    does: "K period: how many bars back the highest high and lowest low are taken for raw %K = 100 × (close − lowest low) / (highest high − lowest low).",
    read: "2–100 bars of the chosen frequency; the sweep tries 5, 14 and 21. Blank falls back to 14.",
  },
  "osc-eval-stoch-smooth-k": {
    does: "SMA length applied to raw %K to make slow %K (the plotted line).",
    read: "1 = no smoothing (fast stochastic). The sweep tries 1, 3 and 5. Blank falls back to 3.",
  },
  "osc-eval-stoch-smooth-d": {
    does: "SMA length applied to slow %K to make %D, the signal line used by K×D in Zone.",
    read: "The sweep tries 3 and 5. Blank falls back to 3.",
  },
  "osc-eval-stoch-os": {
    does: "Oversold line (0–100): %K at or below it reads Oversold; Exit Band buys when %K crosses back up through it.",
    read: "1–50; the sweep tries 15, 20, 25. Blank falls back to 20.",
  },
  "osc-eval-stoch-ob": {
    does: "Overbought line (0–100): %K at or above it reads Overbought; Exit Band sells when %K crosses back down through it.",
    read: "50–99; the sweep tries 75, 80, 85. Blank falls back to 80.",
  },
  "osc-eval-ewo-fast": {
    does: "Fast SMA length of the bar midpoint. " + EWO_DEF,
    read: "2–200 bars; 5 / 34 is the classic Elliott Wave Oscillator. Blank falls back to 5.",
  },
  "osc-eval-ewo-slow": {
    does: "Slow SMA length of the bar midpoint; must exceed Fast or the oscillator flips sign.",
    read: "4–400 bars; the sweep tries 4–200. Blank falls back to 34.",
  },
  "osc-eval-ewo-thresh": {
    does: "Signal threshold as a percent of the last close: EWO must cross ±(thresh % × last close). 0 = cross the zero line.",
    read: "The sweep tries 0, 0.25, 0.5, 1, 1.5 and 2 %. Higher = fewer, later signals.",
  },
  "osc-eval-target": {
    does: "The favourable move, in percent, that turns a signal into a hit (5 = 5 %). " + HIT_DEF,
    read: "Steps of 0.5 from 0.5 %. Blank falls back to 5 %. Also the Optimize view's Target when Return Measure is Threshold.",
  },
  "osc-eval-hold": {
    does: "Cooldown in bars: a signal that fires within this many bars of the previous accepted one is dropped before evaluation (one trade at a time).",
    read: "0 = every signal counts. Shares its value with the Optimize view's Min Hold.",
  },
  "osc-eval-date-preset": {
    does: "Trailing window of price history to evaluate on: 1Y, 3Y, 5Y, 10Y, 20Y, everything, or year-to-date.",
    read: "Sets both dates; editing either date switches the preset to custom. " + DATA_GATE,
    note: DATE_RANGE_SHARED,
  },
  "osc-eval-date-start": {
    does: "First date of the price window; bars before it are dropped before the oscillator is computed.",
    read: "Editing it switches the preset to custom. " + DATE_RANGE_SHARED,
  },
  "osc-eval-date-end": {
    does: "Last date of the price window; bars after it are dropped, so forward returns cannot look past it.",
    read: "Editing it switches the preset to custom. " + DATE_RANGE_SHARED,
  },
  "osc-eval-run": {
    does: "Compute the oscillator with the inputs above, detect the chosen side's signals, and score their forward returns at 1W–6M (3M is the headline horizon).",
    read: "Frequency applies (W, M, W/D, M/D compute on coarser bars; W/D and M/D expand them back onto daily bars); pairs always run daily.",
    note: DATA_GATE + " An amber note explains an empty result.",
  },
  "osc-eval-note": { does: "Why the last Evaluate produced nothing: no ticker, same ticker twice, or too little price history." },
  "plot-on-charts-eval": {
    does: "Open the evaluated ticker on Charts in the research view with this setup's indicator and its signal dates as entry markers.",
    read: "Stoch plots the registry slow stochastic with these K / smooth K / smooth D values. EWO has no Charts renderer, so only the dated entries are sent.",
    note: "Disabled for pairs, after inputs change (re-run Evaluate first), and for EWO when there are no signals.",
  },

  // ── Optimize view: header ─────────────────────────────────────────────────
  "osc-refresh-cache": {
    does: "Force-refresh the Yahoo price cache for the selected ticker, then stamp 'Last fetched'.",
    note: "Only the Single-mode ticker is refreshed; a full sweep re-reads whatever is cached.",
  },
  "osc-indicator-stoch": {
    does: "Sweep the slow stochastic: 162 configs per name — K period {5, 14, 21} × smooth K {1, 3, 5} × smooth D {3, 5} × oversold {15, 20, 25} × overbought {75, 80, 85}.",
    read: "Runs in the page thread, one name at a time; the Stoch Signal toggle picks the signal definition.",
  },
  "osc-indicator-ewo": {
    does: "Sweep the Elliott Wave Oscillator: 22,350 configs per name — fast 2–100 × slow 4–200 (step 2, fast < slow) × threshold {0, 0.25, 0.5, 1, 1.5, 2} %.",
    read: EWO_DEF + " " + EWO_SIGNALS + " Runs on a worker pool (2–8 workers).",
  },
  "osc-stoch-signal-cross_out_of_band": {
    does: EXIT_BAND,
    read: "Current Signal shows '→ Exit OS' / '→ Exit OB' when the latest bar crossed.",
  },
  "osc-stoch-signal-k_crosses_d_in_zone": {
    does: KD_ZONE,
    read: "Current Signal shows '→ K×D Buy' / '→ K×D Sell' when the latest bar crossed. Rarer and earlier than Exit Band.",
  },
  "ewo-display-raw": {
    does: "Show EWO in price units (SMA(fast) − SMA(slow)) in the value column, with the % reading in brackets.",
    read: "Also what 'sort by value' and the value column filter use.",
  },
  "ewo-display-pct": {
    does: "Show EWO as a percent of the average close over the slow length, with the raw reading in brackets — comparable across tickers.",
    read: "Also what 'sort by value' and the value column filter use.",
  },
  "optimizer-mode-single": { does: "Sweep one ticker, picked below (or a basket member via the Basket pill)." },
  "optimizer-mode-universe": {
    does: "Sweep every name that passes the classification filter shown below.",
    note: "The slow stochastic sweep is single-threaded, so ~75 names take a while; EWO runs on workers.",
  },
  "optimizer-mode-pair": {
    does: "Sweep the A ÷ B price ratio as if it were a stock.",
    read: "The ratio has no highs / lows, so the stochastic is close-only on the ratio. The frequency toggle is hidden: pairs run on daily bars.",
  },
  "optimizer-mode-pairCombo": {
    does: "Sweep every A ÷ B pair formed from the leg set picked below, one result row per pair.",
  },
  "optimizer-mode-basket": {
    does: "Sweep a basket: each constituent on its own, or one combined series built with the basket's weighting.",
  },
  "osc-date-preset": {
    does: "Trailing window of price history the sweep uses: 1Y, 3Y, 5Y, 10Y, 20Y, everything, or year-to-date.",
    read: "Sets both dates; editing either date switches the preset to custom. " + DATA_GATE,
    note: DATE_RANGE_SHARED + " Nightly alerts re-create the window from the preset, so 'All' and 'YTD' roll forward.",
  },
  "osc-date-start": {
    does: "First date of the price window; bars before it are dropped before the oscillator is computed.",
    read: "Editing it switches the preset to custom. " + DATE_RANGE_SHARED,
  },
  "osc-date-end": {
    does: "Last date of the price window; bars after it are dropped, so forward returns cannot look past it.",
    read: "Editing it switches the preset to custom. " + DATE_RANGE_SHARED,
  },
  "osc-pair-ratio-note": {
    does: "The series the sweep scores: A ÷ B closes.",
    note: "The ratio has no highs / lows, so the stochastic uses high = low = close and EWO's midpoint is the ratio itself.",
  },
  "osc-pair-chart-alt": {
    does: "Open the A ÷ B ratio in the shared pair chart overlay with the full indicator suite.",
    note: "Needs two different tickers.",
  },
  "osc-basket-mode-stocks": { does: "Run the sweep on each basket constituent separately — one result row per member." },
  "osc-basket-mode-combined": {
    does: "Run the sweep once on a single synthetic series built from the members with the basket's weighting scheme.",
    note: "Combined series have no Charts hand-off (Plot is disabled on that row).",
  },
  "osc-return-mode-threshold": {
    does: "Score a signal as a hit when price moves at least Target in its favour at some point inside the horizon.",
    read: HIT_DEF + " Columns read Hit 1M … 6M.",
  },
  "osc-return-mode-band": {
    does: "Score a signal as a hit when its running return enters the [Min, Max] band at some point inside the horizon — a take-profit zone, not just a floor.",
    read: "Columns read Band 1M … 6M; the composite score uses the band rate instead of the plain hit rate.",
    note: "A move that jumps straight past Max without ever closing inside the band is NOT a band hit.",
  },
  "osc-target": {
    does: "The favourable move that counts as a hit: 2, 3, 5, 7, 10, 15 or 20 %.",
    read: HIT_DEF,
  },
  "osc-band": {
    does: "Preset take-profit band for Band mode; sets Min % and Max % together.",
    read: "A buy hits when its running return lands between Min and Max; a sell when it lands between −Max and −Min.",
  },
  "osc-band-min": { does: "Lower edge of the band, in percent (whole numbers). A return path must reach at least this to count." },
  "osc-band-max": { does: "Upper edge of the band, in percent (whole numbers). A path that only ever exceeds this never counts." },
  "min-hold": {
    does: "One trade at a time: after a signal fires, further signals within this many bars are skipped and never scored.",
    read: "0–126 bars of the sweep frequency (126 trading days = half a year). 0 = every signal counts. The results header shows 'min hold Nd'.",
    note: "Only de-duplicates entries; forward returns are still measured from each kept signal at the normal horizons.",
  },
  "osc-cancel": {
    does: "Stop the sweep after the name currently in flight; rows already finished stay in the table and are not persisted.",
  },
  "oscillators-run": {
    does: "Sweep every config of the chosen indicator over the scope and keep each name's results, ranked by the best config's score.",
    read: "Rows stream in as names finish. A full (non-Screen) sweep is persisted so it survives navigation and a reload.",
    note: DATA_GATE,
  },

  // ── Results toolbar ───────────────────────────────────────────────────────
  "input-results-filter": {
    does: "Keep only rows whose ticker or company name contains this text (case-insensitive).",
    read: "Applies before the column filters and the CSV export.",
  },
  "button-clear-results-filter": { does: "Clear the ticker / name text filter." },
  "eval-firing-filter": {
    does: "Keep only names whose screened config fired recently: every row, rows firing on the latest bar, or rows that fired within N bars.",
    read: "Firing dates come from 'Screen this config' (one exact config per name). Rows without Screen data fall back to the → arrow in Current Signal, which only marks a cross on the latest bar.",
  },
  "eval-firing-bars": {
    does: "N for 'Fired within N bars': the screened config's last signal must be at most this many bars old.",
    read: "0–252 bars of the sweep frequency; 0 = today only.",
  },
  "screen-config-label": {
    does: "The one config the last Screen run was restricted to; the table's firing data refer to it.",
    note: "A Screen run never overwrites the persisted full sweep.",
  },
  "osc-sort-score": { does: "Order rows by best-config Score, highest first." },
  "osc-sort-value": { does: "Order rows by the current oscillator value (%K, or EWO in the chosen display unit), highest first." },
  "osc-sort-signal": { does: "Order rows alphabetically by the Current Signal badge, grouping like states together." },
  "osc-sort-ticker": { does: "Order rows alphabetically by ticker." },
  "osc-rank-by": {
    does: "Meant to pick the statistic that re-ranks each name's configs (hit rate, average return, composite, profit factor).",
    note: "In the current build every option resolves to the same fixed weights, so changing it does not alter the ranking.",
  },
  "export-csv": {
    does: "Download the rows currently shown as CSV: ticker, name, current value and %, current signal, best config, best side, score, and hit rate / average return at 1M, 2M, 3M and 6M.",
    read: "Respects the text filter, firing filter and column filters.",
  },

  // ── Results table headers ─────────────────────────────────────────────────
  "osc-col-ticker": { does: "Name, A/B ratio or BASKET: series the row was swept on. Click a row to open its top six configs." },
  "osc-col-value": {
    does: "Latest reading of the best config: slow %K (0–100) for Stoch; for EWO the price-unit value and its percent of the slow average close.",
    read: "Stoch colours: ≤ 20 deep oversold, ≤ 40 leaning oversold, ≥ 80 overbought, ≥ 60 leaning overbought.",
  },
  "osc-col-signal": {
    does: "State of the best config on the latest bar. Stoch: Oversold / Neutral / Overbought by %K vs the lines. EWO: Above +Thr / In Zone / Below −Thr (Above 0 / Below 0 when the threshold is 0).",
    read: "A → prefix (→ Exit OS, → K×D Buy, → Cross Up, → Cross +Thr …) means the signal itself fired on the latest bar.",
  },
  "osc-col-config": { does: "The parameter set that scored highest for this name: Stoch(K, smooth K, smooth D) OS/OB, or EWO(fast, slow) threshold." },
  "osc-col-side": { does: "Long / short: whether the best config's buy signals or its sell signals scored higher; the Hit target / Avg fwd / Profit factor columns describe that side." },
  "osc-col-hit": {
    does: "Share of the best side's signals that reached Target inside this horizon (Threshold mode), or whose return path entered the band (Band mode).",
    read: HIT_DEF + " Green ≥ 75 %, light green ≥ 60 %, yellow ≥ 50 %, orange ≥ 40 %, red below.",
  },
  "osc-col-avg": {
    does: "Mean point-to-point return from the signal bar to the end of this horizon, for the best side's signals.",
    read: "Raw sign, not direction-adjusted: a sell side that worked shows negative numbers (and is coloured red).",
  },
  "osc-col-pf": {
    does: "Profit factor at this horizon: sum of winning returns ÷ absolute sum of losing returns (sells count falls as wins).",
    read: "∞ when there were no losers. Green ≥ 2, light green ≥ 1.5, yellow ≥ 1, orange ≥ 0.5, red below.",
  },
  "osc-col-score": {
    does: "Ranking score of the best config: half its 0–100 composite (hit rate 40 %, avg return 25 %, profit factor 15 %, return / risk 10 %, signal-count penalty 10 %, longer horizons weighted more) plus 0.4 × its mean hit rate across horizons.",
    note: "Higher is better; the scale tops out near 50. Compare scores within one sweep, not across indicators or return measures.",
  },

  // ── Row actions / expanded configs ────────────────────────────────────────
  "plot-on-charts-row": {
    does: "Open this name on Charts in the research view with its best config's indicator and, when the config has been screened, its signal dates as entry markers.",
    read: "Stoch plots the registry slow stochastic (K, smooth K, smooth D). EWO has no Charts renderer: Screen the config first so its dated entries can be sent.",
    note: "Charts shows ← Back to Research to return here. Disabled for combined baskets.",
  },
  "screen-config-row": {
    does: "Copy this row's best config into the Evaluate inputs and re-run the sweep on the current scope with ONLY that config, recording when it last fired for every name.",
    read: "Afterwards the firing filter switches to 'Fired within N bars', a 'Screen:' chip names the config, and 'Alert me' can run the same check nightly.",
    note: "A Screen run never overwrites the persisted full sweep.",
  },
  "osc-hit-conditions": {
    does: "Profile what other indicators looked like on this category's hit bars versus its miss bars (needs at least 10 signals).",
  },
  "osc-cfg-col-hz": { does: "Forward horizon in trading days: 1W = 5, 2W = 10, 1M = 21, 2M = 42, 3M = 63, 6M = 126." },
  "osc-cfg-col-hit": { does: "Share of signals whose favourable move reached Target inside the horizon (Threshold mode)." },
  "osc-cfg-col-win": { does: "Share of signals whose end-of-horizon return had the right sign (up for buys, down for sells) — regardless of size." },
  "osc-cfg-col-avg": { does: "Mean end-of-horizon return across the signals (raw sign, not direction-adjusted)." },
  "osc-cfg-col-med": { does: "Median end-of-horizon return across the signals." },
  "osc-cfg-col-peak": { does: "Avg path high: average highest running return reached inside the horizon (raw sign: the typical maximum favourable excursion for buys, the heat taken for sells)." },
  "osc-cfg-col-trough": { does: "Avg path low: average lowest running return reached inside the horizon (raw sign: the typical drawdown a buy sat through, the favourable run for sells)." },
  "osc-cfg-col-pf": { does: "Profit factor: sum of winning returns ÷ absolute sum of losing returns; ∞ when nothing lost." },

  // ── Input Series / close-only stochastic (docs/metric-expansion-partial-plan.md P4) ──
  "osc-stoch-range-hl": {
    does: "Classic slow stochastic: %K = where the close sits between the lowest LOW and highest HIGH of the last K bars. The default for price runs.",
    note: "Not available on a metric run: a metric has no intrabar high or low.",
  },
  "osc-stoch-range-close": {
    does: "Stochastic (close-only): %K = where the close sits between the lowest and highest CLOSE of the last K bars (no highs or lows). Same smoothing, %D and signals as the classic one.",
    read: "Equals the classic stochastic on a series whose high = low = close. Config labels read 'Stoch close-only(…)' so it's never mistaken for the classic one.",
    note: "Opt-in on price (default off). A metric run always uses it — picked automatically, the classic button disabled.",
  },
};

export const OSC_EXPLAINERS: ExplainerCatalog = {
  "osc-stoch-range": {
    title: "Stochastic range: High/Low vs close-only",
    intro: "Both compute raw %K over K bars, smooth it by SMA(smooth K) and take %D = SMA(smooth D); they differ only in the range the close is placed in.",
    rows: [
      { label: "High/Low (classic)", does: "%K = 100 × (close − lowest low) / (highest high − lowest low).", reads: "Where the close sits inside the bars' full trading range." },
      { label: "Stochastic (close-only)", does: "%K = 100 × (close − lowest close) / (highest close − lowest close).", reads: "Where the close sits among its own recent closes; less noisy wicks, slightly larger swings." },
    ],
    finding: "Input Series 'Metric…' runs the oscillator on a metric (P/FFO, a yield, short interest…) carried onto trading days with no lookahead; it is always close-only, EWO uses the metric itself, and every hit rate / return stays on the stock's price. Pairs and combined baskets stay on price.",
  },
  "osc-indicator": {
    title: "Slow Stochastic vs Elliott Wave Oscillator",
    intro: "Both families detect crossings on the oscillator and score the same forward-return table; they differ in what is swept and how fast the sweep runs.",
    rows: [
      {
        label: "Slow Stoch",
        does: "Raw %K = 100 × (close − lowest low) / (highest high − lowest low) over K period bars, smoothed by SMA(smooth K); %D = SMA(smooth D) of that. Grid: K {5, 14, 21} × smooth K {1, 3, 5} × smooth D {3, 5} × OS {15, 20, 25} × OB {75, 80, 85} = 162 configs.",
        reads: "Bounded 0–100: where is price inside its recent range?",
      },
      {
        label: "EWO",
        does: "SMA(fast) − SMA(slow) of the bar midpoint (H + L) / 2; signals when it crosses ±threshold (a % of the latest close; 0 = zero line). Grid: fast 2–100 × slow 4–200 (step 2, fast < slow) × threshold {0, 0.25, 0.5, 1, 1.5, 2} % = 22,350 configs, on a worker pool.",
        reads: "Unbounded trend-momentum in price units; the % display normalises it across names.",
      },
    ],
    finding: "Stoch runs in the page thread one name at a time; EWO runs on 2–8 workers. Both need 252 daily bars (52 weekly / 24 monthly) per name.",
  },
  "osc-stoch-signal": {
    title: "Stochastic signal definitions",
    intro: "Signals are bar-to-bar crossings, so each one fires exactly once. Warm-up bars (K + smooth K + smooth D plus a margin) are skipped.",
    rows: [
      { label: "Exit Band", does: "Buy when %K was at or below OS and closes above it; sell when %K was at or above OB and closes below it.", reads: "Momentum leaving an extreme — more frequent, slightly later." },
      { label: "K×D in Zone", does: "Buy when %K crosses above %D with both below OS; sell when %K crosses below %D with both above OB.", reads: "The turn inside the extreme — rarer, earlier, noisier." },
    ],
    finding: "Current Signal marks the latest-bar event as '→ Exit OS / → Exit OB' or '→ K×D Buy / → K×D Sell'; the firing filter's fallback reads that arrow when a config has not been screened.",
  },
  "osc-return-mode": {
    title: "Threshold vs Band",
    intro: "Both look at the running return from the signal bar across each horizon (1W, 2W, 1M, 2M, 3M, 6M); they differ in what counts as a hit.",
    rows: [
      { label: "Threshold", does: "Hit when the favourable move reaches at least Target at any close inside the horizon (buy: +Target, sell: −Target). Columns read Hit.", reads: "Did the trade ever offer Target?" },
      { label: "Band", does: "Hit when the running return lands inside [Min, Max] (sells: [−Max, −Min]) at any close inside the horizon. A jump straight past Max does not count. Columns read Band and the composite uses the band rate.", reads: "Did a take-profit zone get hit without overshooting?" },
    ],
    finding: "Avg and PF are the same in both modes (end-of-horizon returns); only the hit column and the composite change.",
  },
};

registerHints(OSC_HINTS, OSC_EXPLAINERS, HINT_PAGE);
