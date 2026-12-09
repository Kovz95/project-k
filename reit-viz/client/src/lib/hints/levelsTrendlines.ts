// Levels & Trendlines control hints (docs/control-hints-plan.md, T4). Keyed by
// data-testid; templated testids (`sr-ma-type-${t}`, `sr-send-charts-${i}`) are
// keyed by their base. Numbers below come from lib/keyTechnicals (KEY_DEFAULTS),
// lib/srLevels (DEFAULT_SR_CONFIG + composite score), lib/tvTrendlines,
// lib/macdSrLevels and lib/levelsScreenEngine — keep them in step.
import { KEY_DEFAULTS } from "@/lib/keyTechnicals";
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

/** lib/levelsScreenEngine MIN_BARS (not imported: that module pulls in page-side loaders). */
const MIN_BARS = 100;

export const HINT_PAGE: HintPageSpec = {
  routes: ["levels"],
  name: "Levels & Trendlines",
  prefix: ["cs", "tl", "sr", "lt", "levels", "macdsr", "lr"],
  files: ["client/src/pages/LevelsAndTrendlines.tsx", "client/src/components/LevelRankPanel.tsx"],
};

const BREAK_RULE = `A break is a close at least Break % beyond the line (default ${KEY_DEFAULTS.breakPct * 100} %); price must then clear the line by the same margin before it can break back, so a close wobbling around a line is one break, not a stream of them.`;
const SR_SCORE = "Level score = 0.3 × min(touches ÷ 10, 1) + 0.3 × bounce rate + 0.2 × hold rate + 0.2 × recency (1 − days since last touch ÷ 365), shown ×100.";

export const LEVELS_HINTS: HintCatalog = {
  // ── Level Proximity Rank (lib/levelRank, components/LevelRankPanel) ──
  "lr-toggle": { does: "Show the Level Proximity Rank: every single stock in the current scope by how far it is (% and ATRs) from its nearest major support below and resistance above." },
  "lr-mode": {
    does: "Which levels to measure to. Major = prices where the stock made a big turn (5 ATRs on daily bars, 3 on weekly) more than once in 5 years, plus its 1-year and record high and low and the edges of a base it is in. All = the nearest line of any kind this page draws.",
    read: "Major levels are typically 8–9% away; with All, half the stocks have a line within 1.5%. Neither predicts a turn.",
  },
  "lr-min-turns": { does: "How many separate times price must have turned inside a band about one ATR wide for it to count as a major level.", read: "At 2 about 6 in 10 nearest levels are such prices; at 3 only a third are, and the rest are a 1-year or record high or low or a base edge, further away." },
  "lr-kind": {
    does: "Which level sources count: key S/R (pivot clusters), unbroken key trendlines projected to today, Fibonacci retracements of the last 252 bars' swing, and unfilled gaps of at least 1% (the fill price).",
    read: "Levels further than 15% from the close are ignored.",
  },
  "lr-bars": { does: "Bar size of the scan: daily, or weekly OHLC bars — every level and the ATR come from weekly bars (All levels: key S/R on a 2-year window, trendlines, the 1-year Fibonacci swing, open gaps).", read: "Weekly levels are the bigger, slower ones a weekly chart shows; distances are in weekly ATR, so they read smaller." },
  "lr-h": { does: "Validate horizon: the forward return each month-end's level reading is tested against (adjusted closes)." },
  "lr-years": { does: "Years of month-ends Validate re-detects levels for. Each month-end runs the detectors on the bars up to that date only, so it scales the run time." },
  "lr-run": { does: "Load OHLC for every single stock in scope, detect today's levels, and re-detect them point-in-time at each past month-end for Validate." },
  "lr-cancel": { does: "Stop the run." },
  "lr-list-support": { does: "List stocks by distance to the nearest level below, closest first.", read: "Distance is in ATR(14), so 1.0 means one typical day's range away. Click any column header to sort by it instead." },
  "lr-list-resistance": { does: "List stocks by distance to the nearest level above, closest first." },
  "lr-max-atr": { does: "Only stocks within this many ATRs of the level (blank = all)." },
  "lr-csv": { does: "Download the listed stocks with both sides' levels, distances and what makes each one a level." },
  // ── Header ────────────────────────────────────────────────────────────────
  "levels-indicators-toggle": {
    does: "Open the shared Indicators panel for the merged chart of the expanded result row (bands, MAs, Trendlines v2, Fractal Trendlines, patterns off).",
    note: "Nothing to apply to until a Detector row is expanded; pair ratios and basket composites get no OHLC-based tools (Find best MA, best lag).",
  },
  "levels-asof-anchor": {
    does: "Arm as-of anchor mode: the next bar you click on the expanded chart replays its Fractal Trendlines (auto-enabled, n 10 daily) and, when on, its Trendlines v2 as of that date.",
    read: "The button reads 'click a bar…' while armed and disarms after one pick.",
    note: "Clear the anchor date in the Indicators panel to go back to live lines.",
  },

  // ── Source ────────────────────────────────────────────────────────────────
  "cs-source-single": { does: "Scan one name (or one basket composite, picked in the dropdown beside the ticker box)." },
  "cs-source-pair": { does: "Scan one A/B price ratio: levels and trendlines are detected on A ÷ B, so a break is a relative move, not an outright one.", note: "Ratios have no volume, so Vol× is blank and the Min Vol× filter hides every row." },
  "cs-source-pairCombo": {
    does: "Build every unordered A/B pair from a classification-filter selection and scan each ratio (A/B and B/A count once).",
    read: "n legs give n·(n−1)/2 pairs, with no cap. Each pair fetches two series and runs the full detection, so 50+ pairs is a long run.",
  },
  "cs-source-basket": { does: "Scan every member of a saved basket; names outside the workbook are fetched through the Yahoo fallback." },
  "cs-source-universe": { does: "Scan the group chosen below. On Workbook that is the app-wide universe (geo / liquidity filter) narrowed by the levels below; on Global it is any listed name in the chosen levels, with price and volume only." },
  "cs-single-ticker": { does: "Ticker to scan in Single mode; any Yahoo symbol works, upper-cased as you type.", note: "A basket picked beside it writes BASKET:<id> here." },
  "cs-single-basket": {
    does: "Scan a basket's weighted aggregate price as if it were one ticker.",
    note: "Close-only when the basket endpoint carries no aggregate highs / lows, so wick-based touches and MACD S/R wick breaks degrade to closes.",
  },
  "cs-pair-a": { does: "Numerator leg of the ratio (the name the Charts hand-off anchors on)." },
  "cs-pair-b": { does: "Denominator leg of the ratio." },
  "cs-basket-select": { does: "Which saved basket's members to scan (count in parentheses)." },

  // ── Date / timeframe / shared params ──────────────────────────────────────
  "cs-date-preset": {
    does: "History window the detectors see; levels, lines, Fibonacci swings and the squeeze percentile are all measured inside it.",
    read: `Default 3Y. Any item with fewer than ${MIN_BARS} bars in the window is skipped (listed under Skipped tickers).`,
    note: "A preset range is re-measured from each night's date by a nightly alert; a custom range is kept as typed.",
  },
  "cs-asof": {
    does: "Run the detectors as they would have run on this date: the preset's span ending there, breaks within the lookback counted back from it, and the expanded chart / Charts hand-off anchored to it.",
    read: "Empty = today. Click Latest to clear.",
    note: "A nightly alert cannot take an as-of date (it runs on each night's data) — clear it before Alert me.",
  },
  "cs-asof-clear": { does: "Drop the as-of date and run on the latest bars again." },
  "cs-timeframe": {
    does: "Bar size every detector works in: daily closes, or weekly / monthly bars built from them.",
    read: "Lookback, pivot periods, hold bars and projection bars all count bars of this size, so 20 weekly bars is ~5 months.",
  },
  "cs-lookback": {
    does: "How many recent bars the Crossing Screener searches for a break; 1 = only the last bar against the one before it.",
    read: `Default ${KEY_DEFAULTS.lookbackBars}. Wider = more rows, older crosses; the table sorts freshest first. Intact / forming rows ignore it.`,
  },
  "cs-break-pct": {
    does: "Minimum close beyond a level, line or pattern trigger for a cross to count as a break, in % of the line.",
    read: BREAK_RULE + " 0 = any close across the line.",
    note: "Also the Trendlines v2 validity band when TV Tol % is 0: the same number decides both.",
  },
  "cs-topn": {
    does: "Diagonal trendlines kept per side (support and resistance) per ticker, strongest first — the same budget as Charts' Main lines.",
    read: `Default ${KEY_DEFAULTS.maxDiagonals}. Also caps the horizontal / MA / Fib levels listed per ticker. Minor lines flood the screener; raise it only to inspect one name.`,
  },
  "cs-minscore": {
    does: "Drop levels, lines and breakouts whose score (0–1) is below this before they are listed or screened.",
    read: "Scores: " + SR_SCORE + " Trendline score grows with span; Donchian and squeeze scores grow with break distance; pattern score = pattern confidence.",
  },
  "cs-min-volx": {
    does: "Hide screener rows whose cross-bar volume is below this multiple of the trailing 20-bar average volume.",
    read: "0 = off. Vol× ≥ 2 is highlighted green in the table.",
    note: "Rows without volume (pair ratios, some baskets) are hidden whenever the filter is on; intact / forming rows (no cross bar) are kept.",
  },
  "lt-future-bars": {
    does: "Weekday bars to extend horizontal / Fib levels and trendlines past the last bar on the merged chart (dotted).",
    read: "0–500, default 60. Sent levels and lines carry this projection to Charts.",
  },

  // ── Run row ───────────────────────────────────────────────────────────────
  "levels-watch-trendlines": {
    does: "Preset for a trendline watch: only Diagonal trendlines (Trendlines v2) on, lookback 1 bar, Include current off — so Run lists just the lines broken on the last bar, either direction.",
    note: "Then Run, or Alert me to get new breaks every night.",
  },
  "levels-watch-levels": {
    does: "Preset for a levels watch: only Horizontal S/R (clustered pivot levels) on, lookback 1, Include current off — Run lists the levels broken on the last bar.",
    note: "Then Run, or Alert me for nightly new breaks.",
  },
  "levels-watch-macdsr": {
    does: "Preset for a MACD S/R watch: only MACD S/R on, lookback 1, Include current off — Run lists the MACD-cross levels price removed on the last bar.",
    note: "Then Run, or Alert me for nightly new breaks.",
  },
  "cs-run": {
    does: "Detect levels, trendlines and breakouts on every queued ticker with the methods and knobs above, then fill the Detector table and the Crossing Screener in one pass.",
    read: "One ticker at a time with a yield between them; a single-ticker run auto-expands its Detector row and pre-selects the best level and line for the chart.",
    note: "Disabled until at least one method is ticked and at least one ticker is queued.",
  },
  "cs-stop": { does: "Stop after the ticker currently being scanned; rows already found are kept." },

  // ── Methods ───────────────────────────────────────────────────────────────
  "cs-scan-horizontal": {
    does: "Detect horizontal support / resistance: swing pivots (Pivot L / R bars each side) clustered within 1 % of each other, scored by touches, bounces, holds and recency.",
    read: SR_SCORE,
  },
  "cs-scan-ma": {
    does: "Treat each selected moving average (types × periods below) as a dynamic level and score how often price touched, bounced off and held it.",
    note: "The level price is the MA's current value, so its Level vs price % moves every bar.",
  },
  "cs-scan-fib": { does: "Fibonacci retracements of the last 252-bar swing (high to low), each ratio scored as a level like the horizontals." },
  "cs-metric": {
    does: "What the levels are found on: price (default) or a workbook metric, e.g. support and resistance on P/FFO FY2.",
    read: "On a metric, the series is the metric carried onto price dates and read close-only. Horizontal, moving-average and Fibonacci levels, MACD-cross levels and Donchian / squeeze breakouts all run on it; Level, Distance and the bars are in the metric's own values.",
    note: "Diagonal trendlines and chart patterns need price highs, lows and candles, so they're off on a metric. Pairs keep their ratio and baskets their composite. Quarterly / monthly series and series that reach zero or below are skipped. For valuation bands, see Re-rate + Residence. Changing it clears the results.",
  },
  "cs-scan-trendlines": {
    does: "Diagonal trendlines from the TradingView 'Trend Lines v2' port: rising support through the last N confirmed pivot lows and falling resistance through pivot highs, valid only while no close has crossed them.",
    read: "Knobs appear in the Trendlines row below. Breaks follow the shared close-beyond-the-line rule with the Break % hysteresis.",
  },
  "cs-scan-macdsr": {
    does: "MACD S/R levels (ChartPrime 'MACD Support and Resistance'): on each MACD / signal cross a level is set at the 6-bar swing high (cross down → resistance) or low (cross up → support), and removed when price trades through it.",
    read: "The removal is the break event the screener reports. Same levels as the Charts 'MACD S/R levels' overlay; score = 0.5 + 0.5 × min(1, bars held ÷ 60).",
    note: "Off by default so existing nightly Levels alerts keep their row counts.",
  },
  "macdsr-fast": { does: "MACD fast MA length (default 12), in bars of the chosen timeframe." },
  "macdsr-slow": { does: "MACD slow MA length (default 26)." },
  "macdsr-signal": { does: "Signal-line smoothing length (default 9)." },
  "macdsr-osc-ma": { does: "MA type for the two oscillator lines (MACD = MA(fast) − MA(slow)). EMA is the script's default; SMA is smoother and crosses later." },
  "macdsr-sig-ma": { does: "MA type for the signal line (EMA default)." },
  "macdsr-break-rule": {
    does: "What removes a level: a wick through it (low below support / high above resistance — the script's rule) or a close through it.",
    read: "Wick fires earlier and more often; close ignores intrabar spikes.",
  },
  "cs-scan-donchian": {
    does: "Donchian breakouts: a close above the prior N-bar high (or below the prior N-bar low) for each ticked N.",
    read: "Score = min(1, |break distance| × 10 + 0.2 when Vol× ≥ 2). The row's Level at break is the broken extreme.",
  },
  "cs-donchian-20": { does: "Break of the prior 20-bar (about one month, daily) high or low." },
  "cs-donchian-55": { does: "Break of the prior 55-bar high or low (the classic turtle channel)." },
  "cs-donchian-252": { does: "Break of the prior 252-bar (52-week, daily) high or low." },
  "cs-scan-squeeze": {
    does: "Squeeze → expansion: Bollinger (20, 2) bandwidth in the bottom percentile of its trailing 126 bars at some point in the prior 10 bars, followed by a close outside the band.",
    read: "Score = min(1, tightness × 0.5 + |band-break distance| × 10). Only the most recent squeeze break per ticker is listed; needs 60 bars.",
  },
  "cs-squeeze-pctile": {
    does: "Bandwidth percentile (1–50) that counts as a squeeze; lower = tighter and rarer.",
    read: "Default 20 = the bands were in their narrowest fifth of the last 126 bars.",
  },
  "cs-scan-patterns": {
    does: "Chart-pattern breakouts: all 18 patterns (double / triple tops and bottoms, head and shoulders, triangles, wedges, rectangles, flags, cups…), flagging the bar where the close crossed the pattern's trigger line (neckline / boundary) in the pattern's direction.",
    read: "Score = pattern confidence; Level @ cross = the trigger. A pattern that closed through its opposite boundary is listed as Failed. Same detector and sensitivity scale as the Charts Pattern panel.",
  },
  "cs-pattern-sens": {
    does: "Pattern sensitivity 0–100; higher accepts more, looser patterns.",
    read: `Default ${KEY_DEFAULTS.patternSensitivity}, the Charts default.`,
  },
  "cs-include-current": {
    does: "Also list what is still in play per ticker: key horizontal levels (2 support + 2 resistance within 15 % of price) and key trendlines not yet broken (Intact, with distance), key patterns not yet triggered (Forming, with distance to the breakout line) and patterns that broke the wrong way (Failed).",
    read: "Off = Broke rows only. Intact / forming rows have no cross bar, so Bars since break and Break volume are blank.",
    note: "Nightly alerts always run with this off; they report new breaks only.",
  },

  // ── S/R knobs ─────────────────────────────────────────────────────────────
  "sr-ma-type": {
    does: "Toggle this moving-average family in the MA level scan (every ticked type × every ticked period is one candidate level).",
    read: "Default set: SMA, EMA, WMA, HMA, KAMA, FRAMA, T3, ALMA, LSMA, SLSMA.",
  },
  "sr-ma-period": {
    does: "Toggle this MA length in the MA level scan.",
    read: "Default 20 / 50 / 100 / 200.",
  },
  "sr-tolerance": {
    does: "Band around a level, in % of price: a bar touches the level when its close, high or low is within this of it.",
    read: "Default 0.5 %. Wider = more touches on every level, higher touch scores, blurrier levels.",
  },
  "sr-bounce-threshold": {
    does: "Minimum % move away from the level after a touch to count as a clean bounce.",
    read: "Default 1.5 %. Feeds % touches reversed (share of touches that bounced) and Avg bounce %.",
  },
  "sr-bounce-lookahead": { does: "Bars after each touch in which the bounce must happen.", read: "Default 5." },
  "sr-hold-bars": { does: "Bars after each touch during which the level must not be violated for the touch to count as a hold (% touches held).", read: "Default 5." },
  "sr-min-touches": { does: "Levels with fewer touches than this are discarded.", read: "Default 3. 1–2 keeps single-pivot levels, which score low on touches anyway." },
  "sr-pivot-left": { does: "Bars to the left of a swing that it must exceed to be a pivot (horizontal-level candidates).", read: "Default 5." },
  "sr-pivot-right": { does: "Bars to the right a swing must exceed — and therefore how many bars pass before a pivot is confirmed.", read: "Default 5." },

  // ── Trendline knobs ───────────────────────────────────────────────────────
  "tl-tv-period": {
    does: "Pine 'Pivot Period': a bar is a pivot when its high (low) is the extreme of this many bars on each side; it is confirmed that many bars later.",
    read: "Default 20 (the indicator allows 10–50). Smaller = more, shorter lines that react sooner; larger = fewer, longer lines.",
  },
  "tl-tv-count": {
    does: "Pine 'Number of Pivot Points to check': lines are drawn between the last N pivots per side (rising support, falling resistance), up to 3 lines per side.",
    read: "2–6, default 3. The longest valid span among those pivots wins.",
  },
  "tl-tv-tol": {
    does: "Close-beyond-the-line band for Trendlines v2, in %: 0 = the indicator's rule (any crossing close invalidates or breaks a line); higher = a close must be this far past the line, for validity and the break alike.",
    note: "Leave 0 to match the TradingView drawing exactly; the screener's Break % still applies its own hysteresis to the break event.",
  },
  "tl-filter-broken": {
    does: "Hide lines the indicator has already erased (broken within the last 250 bars) from the Detector list and the chart.",
    read: "Off = broken lines are listed dashed with B in the Broken column, scored ×0.7 and decaying with age.",
  },
  "tl-engine": {
    does: "The diagonal engine is Trendlines v2, a port of TradingView 'Trend Lines v2' (LonesomeTheBlue): rising support / falling resistance through the last N confirmed pivots, valid only while no close has crossed; the break stream has no lookahead by construction.",
    note: "Charts' other engine, Fractal Trendlines, is reachable from the Indicators panel on the expanded chart, not from this scan.",
  },

  // ── Detector table ────────────────────────────────────────────────────────
  "cs-detector-collapse": { does: "Collapse or expand the Detector section (per-ticker levels, trendlines and the merged chart)." },
  "lt-outer-sort-ticker": { does: "The ticker, basket composite or pair ratio (A/B) that was scanned." },
  "lt-outer-sort-price": { does: "Last close (or ratio) in the scanned window." },
  "lt-outer-sort-levels": { does: "How many horizontal, MA and Fib levels passed the knobs for this ticker." },
  "lt-outer-sort-best-level": { does: "Strength score (0–100) of this ticker's strongest level.", read: "Green ≥ 70, yellow ≥ 50, orange ≥ 30. " + SR_SCORE },
  "lt-outer-sort-lines": { does: "How many diagonal trendlines were kept for this ticker." },
  "lt-outer-sort-best-line": { does: "Strength score (0–100) of this ticker's strongest trendline.", read: "Longer span = stronger; a broken line is scaled ×0.7 and decays with age." },
  "lt-det-row": { does: "Expand this ticker: its level and trendline tables and the merged chart (candles + selected levels + lines + projection)." },
  "sr-sort-rank": { does: "Detection rank: 1 = the strongest level." },
  "sr-sort-type": { does: "Level type: Horizontal, MA type + period, or Fib ratio." },
  "sr-sort-sr": { does: "Side of the current price: R = resistance above it, S = support below it." },
  "sr-sort-price": { does: "The level's price (an MA level uses the MA's current value)." },
  "sr-sort-dist": { does: "Level minus the current price, as a signed % of the price.", read: "Positive = the level is above the price." },
  "sr-sort-touches": { does: "Touches: bars whose close, high or low came within Tolerance % of the level." },
  "sr-sort-bounce": { does: "Share of touches followed by a reversal of at least Bounce Threshold % within Bounce Lookahead bars." },
  "sr-sort-avgBounce": { does: "Average size of those bounces, in % of the level." },
  "sr-sort-hold": { does: "Share of touches after which the level was not violated for Hold Bars." },
  "sr-sort-days": { does: "Calendar days since the last touch.", read: "Recency is 20 % of the level strength score." },
  "sr-sort-score": { does: "Level strength (0–100): a composite of touches, bounce rate, hold rate and recency.", read: SR_SCORE },
  "sr-level-check": { does: "Plot this level on the merged chart below (several can be selected; the touch markers belong to the first selected horizontal / Fib level)." },
  "sr-send-charts": { does: "Send this one level to the Charts tab as a persistent S/R overlay and open the name there (pairs open as the A/B ratio)." },
  "sr-select-all": { does: "Plot every listed level of this ticker on the merged chart." },
  "sr-clear": { does: "Plot none of this ticker's levels." },
  "sr-send-all-charts": { does: "Send every selected level to Charts as overlays, then open the name (or the A/B ratio) there." },
  "tl-sort-rank": { does: "Detection rank: 1 = the strongest line." },
  "tl-sort-kind": { does: "Side: R = falling resistance, S = rising support." },
  "tl-sort-slope": { does: "Slope of the line, in % of the anchor price per year (252 bars)." },
  "tl-sort-touches": { does: "Touches: pivots the line passes through." },
  "tl-sort-r2": { does: "How well the line fits its pivots (R², %).", read: "Trendlines v2 lines pass exactly through their pivots, so this reads 100 %." },
  "tl-sort-span": { does: "Bars between the line's two anchor pivots — the main driver of its strength score." },
  "tl-sort-days": { does: "Calendar days since the line was last touched." },
  "tl-sort-broken": { does: "B = a close has already crossed the line; broken lines are drawn dashed." },
  "tl-sort-score": { does: "Line strength (0–100): longer span = stronger.", read: "A broken line is scaled ×0.7 and decays with age." },
  "tl-line-check": { does: "Plot this line on the merged chart (history solid, projection dotted; the first selected line also shows its touch markers)." },
  "tl-send-charts": { does: "Send this line to Charts as a persistent trendline (prices converted from adjusted to raw) and open the name there." },
  "tl-select-all": { does: "Plot every listed trendline of this ticker." },
  "tl-clear": { does: "Plot none of this ticker's trendlines." },
  "tl-send-all-charts": { does: "Send every selected trendline to Charts, then open the name (or the A/B ratio) there." },

  // ── Crossing Screener ─────────────────────────────────────────────────────
  "cs-screener-collapse": { does: "Collapse or expand the Crossing Screener (every break, intact level / line and forming pattern found by the run, grouped by method)." },
  "cs-export-csv": { does: "Download the screener rows as shown — after the Vol× filter, column filters and sort — as CSV." },
  "cs-col-ticker": { does: "The ticker scanned (pairs read A/B)." },
  "cs-col-kind": { does: "What was crossed: the level type, Trendline (support / resistance), MACD side, New N-bar High / Low, Squeeze Breakout or the pattern name." },
  "cs-col-status": {
    does: "Where the level or pattern stands now.",
    read: "Broke = closed through it within the lookback. Intact = key level or line still holding. Forming = key pattern not triggered yet. Failed = pattern broke against its expected direction.",
  },
  "cs-col-direction": { does: "Direction of the break: up = the close moved from below to above the level, down = from above to below.", read: "For a Forming pattern it is the expected breakout direction." },
  "cs-col-candles-ago": { does: "Bars since the break bar (1 = the last bar).", read: "Blank for intact / forming rows." },
  "cs-col-cross-date": { does: "Date of the break bar." },
  "cs-col-close-at-cross": { does: "Close on the break bar." },
  "cs-col-level": { does: "The level's value on the break bar.", read: "For intact / forming rows, the level or line's value today." },
  "cs-col-current": { does: "Latest close (or ratio)." },
  "cs-col-dist": { does: "Current price minus the level's value today, as a signed % of the level.", read: "Positive = price is above the level." },
  "cs-col-volx": {
    does: "Break-bar volume ÷ the average volume of the prior 20 bars (needs 5 of them).",
    read: "≥ 2 is highlighted. Blank when there is no volume (pair ratios) or no cross bar.",
  },
  "cs-col-score": { does: "Break score (0–1); how it is built depends on the method.", read: "Hover a score cell for how that row's score was computed." },
  "cs-send": { does: "Send this level, line, pattern boundary or broken extreme to Charts as an overlay and open the name (or A/B ratio) there." },
};

export const LEVELS_EXPLAINERS: ExplainerCatalog = {
  "cs-source": {
    title: "Source — what gets scanned",
    intro: "Every item (ticker, ratio or composite) runs the same detectors over the date range; the nightly alert re-resolves baskets, class-filtered universes and pair-combo legs each night, anything else stays a frozen list.",
    rows: [
      { label: "Single", does: "One ticker, or one basket composite (weighted aggregate price).", reads: "Auto-expands the Detector row after Run." },
      { label: "Pair (A/B)", does: "Levels and lines on the ratio A ÷ B.", reads: "A break = relative move; no volume, no Vol×." },
      { label: "Pair combo", does: "All unordered pairs from a class-filter selection.", reads: "n legs → n·(n−1)/2 ratios; slow past ~50." },
      { label: "Basket", does: "Every member of a saved basket.", reads: "Membership re-resolved nightly by alerts." },
      { label: "Universe", does: "Every name in the chosen source and levels, plus the app-wide universe filter on Workbook.", reads: "Workbook class filters re-resolved nightly; Global, geo or liquidity narrowing freezes the list." },
    ],
    more: "lib/levelsScreenEngine.ts · server resolveLevelsItems",
  },
  "cs-methods": {
    title: "Methods — what each detector finds",
    intro: "All methods share one break rule from lib/keyTechnicals: the close changes side of the line with Break % hysteresis. Vol× is reported, never required.",
    rows: [
      { label: "Horizontal", does: "Pivot swings clustered within 1 %, scored on touches / bounces / holds / recency.", reads: "Score ≥ 70 green; 2 S + 2 R near price count as key." },
      { label: "Moving averages", does: "Each ticked MA type × period as a dynamic level.", reads: "Level = the MA's value today." },
      { label: "Fibonacci", does: "Retracements of the last 252-bar swing.", reads: "Dashed on the chart." },
      { label: "Diagonal trendlines", does: "Trendlines v2: lines through the last N confirmed pivots, valid until a close crosses.", reads: "Up to 3 per side; score = span." },
      { label: "MACD S/R", does: "Level at the 6-bar swing on every MACD / signal cross; removed when price trades through it.", reads: "Removal = the break; off by default." },
      { label: "N-bar high/low", does: "Close beyond the prior 20 / 55 / 252-bar extreme.", reads: "Score = break distance × 10 (+0.2 on Vol× ≥ 2)." },
      { label: "Squeeze breakout", does: "BB(20,2) bandwidth in its bottom percentile, then a close outside the band.", reads: "Most recent squeeze per ticker only." },
      { label: "Chart patterns", does: "18 patterns; the bar the close crossed the trigger line.", reads: "Score = confidence; Failed = broke the wrong way." },
    ],
    more: "lib/keyTechnicals.ts · lib/srLevels.ts · lib/tvTrendlines.ts · lib/macdSrLevels.ts",
  },
};

registerHints(LEVELS_HINTS, LEVELS_EXPLAINERS, HINT_PAGE);
