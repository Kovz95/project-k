// Indicators panel control hints (docs/control-hints-plan.md §1, phase T5).
// The panel (components/IndicatorsPanel.tsx) is ONE shared component mounted on
// ~22 chart surfaces (Charts, chart walls, Pairs, Levels, Correlation, Macro, …)
// and most of its rows are generated from the indicator registry, so its hints
// are keyed by CONSTANT ids (`shared-ind-…`) rather than by data-testid: one
// generic entry per row kind, with the indicator's own label / value passed in
// through an inline `hint={indHint(id, read)}` on the Hinted. Text must stay
// true on every surface (single chart, wall tile, pair chart).
import { registerHints, type ExplainerCatalog, type Hint, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  name: "Indicators panel",
  prefix: "shared-ind",
  files: ["client/src/components/IndicatorsPanel.tsx", "client/src/stock-alerts/viz/alert-series/AlertExprField.tsx"],
};

const CHROME_MASTER =
  "Override-off only: the pane toolbar's Labels / Px line toggles stay the master and cycle on → hover → off. When the master is off, or in hover mode while the pointer is elsewhere, nothing shows regardless of this button.";

const FREQ_READ =
  "Chart = the pane's own bars. Weekly / Monthly resample the closes first (period-end bars, no look-ahead) and plot the result on the period-end dates of the chart axis, so a weekly RSI 14 can sit on a daily chart.";

export const IND_HINTS: HintCatalog = {
  // ── Header / shell ────────────────────────────────────────────────────────
  "shared-ind-collapse-all": {
    does: "Collapse or expand every section of this panel at once.",
    read: "Collapse state is per panel session, not saved with the workspace.",
  },
  "shared-ind-close": {
    does: "Close the indicators sidebar. Indicators already on the chart stay as they are.",
  },
  "shared-ind-section": {
    does: "Show or hide this section's controls. Indicators inside a collapsed section keep running on the chart.",
  },

  // ── Pane selector / apply scope ──────────────────────────────────────────
  "shared-ind-pane-select": {
    does: "Choose which pane (chart) the controls below edit. Every switch and row in this panel reads and writes that pane's indicator set.",
    read: "On a single-chart surface there is only one entry. Wall / multi-pane hosts list every tile.",
  },
  "shared-ind-copy-all": {
    does: "Copy this pane's whole indicator set onto every other pane once (one atomic write; each pane gets its own deep copy).",
    note: "One-time copy — later edits here do not follow. Use the Apply-to-all switch for live mirroring.",
  },
  "shared-ind-copy-to": {
    does: "Copy this pane's whole indicator set onto one chosen pane (deep copy, overwrites that pane's set).",
  },
  "shared-ind-apply-all": {
    does: "While on, every indicator change made in this panel is written to ALL panes at once instead of only the selected one.",
    read: "Live mirroring: the pane selector still picks which pane the panel displays, but each edit fans out. Turns itself off with a single pane.",
    note: "Applying a saved set while this is on also writes it to every pane.",
  },

  // ── Hover lookback-window lines ──────────────────────────────────────────
  "shared-ind-lookback-master": {
    does: "Master switch for the hover lookback-window lines: while the crosshair is on the chart, a dashed vertical line is drawn N bars behind it for every period indicator (RSI 14 marks the 14 bars feeding the value under the cursor).",
    read: "The count shows how many lines are currently on out of how many the active indicators could draw. Per-row W buttons turn single lines off; all / none flip them together.",
    note: "Weekly / monthly compute-frequency instances count resampled bars, so their line sits further back on a daily chart (labelled with a W / M suffix).",
  },
  "shared-ind-lookback-all": {
    does: "Clear every per-indicator W override so all lookback lines draw again (MA lines, instances, rolling Mean and pane overlays).",
  },
  "shared-ind-lookback-none": {
    does: "Set the W override on every current indicator so no lookback line draws, while the master switch stays on.",
    read: "New indicators added afterwards draw their line until you turn it off.",
  },
  "shared-ind-lookback-mirror": {
    does: "Also draw each sub-pane indicator's lookback line on its own sub-chart (RSI's 14-bar window on the RSI pane), not only on the price pane.",
    read: "Default on. Off keeps the lines on the price pane only.",
  },
  "shared-ind-lookback-w": {
    does: "Hide or show the hover lookback-window line of just this line / instance.",
    note: "Override-off: the master switch above stays in charge — when it is off nothing draws regardless. Greyed out when the indicator has no window (OBV, PSAR, TD …).",
  },
  "shared-ind-ovl-lookback": {
    does: "Hide or show this overlay's hover lookback-window line, drawn on the source indicator's sub-pane.",
    read: "Only overlay types with a window of their own (RSI, ROC, MACD, autocorrelation, Z-score, percentile rank) have this button.",
  },
  "shared-ind-ovl-line": {
    does: "Which line of the source indicator the overlay computes on, for indicators that draw several (ADX / DMI: ADX, +DI, −DI; MACD: MACD, Signal, Histogram).",
    read: "Defaults to the main line. Only shown when the source has more than one line.",
  },
  "shared-ind-ovl-reg-param": {
    does: "Setting of the indicator being applied to the source line — same meaning as on the indicator's own row.",
    read: "Blank/unchanged = the indicator's default.",
  },
  "shared-ind-ovl-line-edit": {
    does: "Switch the line this overlay computes on (e.g. from ADX to +DI) without re-adding it.",
  },
  "shared-ind-ovl-line-fix": {
    does: "This overlay was saved before you could choose a line, so it computes on the source's FIRST line (e.g. +DI on ADX / DMI). Click to switch it to the main line (ADX).",
    read: "New overlays already use the main line. Leaving it as-is keeps the old result.",
  },

  // ── Indicator Sets ───────────────────────────────────────────────────────
  "shared-ind-set-name": {
    does: "Name for the set you are about to save; Enter saves. Blank = 'Set N'.",
    read: "Saving under an existing name replaces that set.",
  },
  "shared-ind-set-save": {
    does: "Save the selected pane's current indicators (params, frequencies, pane layout, styling flags) as a named set.",
    read: "Sets live in the server prefs store, so the same list appears on every computer; localStorage is only a boot cache.",
  },
  "shared-ind-set-apply": {
    does: "Replace the selected pane's indicators with this saved set.",
    note: "An empty set clears the pane's indicators. With Apply-to-all on, every pane gets the set.",
  },
  "shared-ind-set-delete": {
    does: "Delete this saved set everywhere (server-synced). Charts already using it are unaffected.",
  },

  // ── Line styling (colour / width / style / opacity / gradient) ──────────
  "shared-ind-color": {
    does: "Pick this indicator's line colour. Opens the browser colour picker; the override applies on every chart surface and is saved with the workspace.",
  },
  "shared-ind-color-reset": {
    does: "Drop the colour override and return this indicator to its default colour.",
  },
  "shared-ind-width": {
    does: "Cycle this indicator's line thickness 1 → 2 → 3 → 4 → 1 px. The bar previews the current thickness in the line's colour.",
    read: "Saved with the workspace; drives the same store as the Colors section.",
  },
  "shared-ind-style": {
    does: "Cycle this indicator's dash pattern: solid → dashed → dotted → large dashed → sparse dotted.",
  },
  "shared-ind-opacity": {
    does: "Cycle this indicator's line opacity 100 → 75 → 50 → 25 → 100 %. The swatch shows the colour at that alpha over a checkerboard.",
  },
  "shared-ind-gradient": {
    does: "Toggle value-gradient colouring: the line fades from a faint tint at its lowest values to the full colour at its highest.",
    read: "Highlighted ring = gradient on.",
  },
  "shared-ind-colors-open": {
    does: "Show or hide the full colour grid for every indicator line, band and candle colour.",
  },
  "shared-ind-colors-reset-all": {
    does: "Remove every colour, thickness, style, opacity and gradient override at once and return to the defaults.",
  },

  // ── Indicator rows (MA lines and instances) ──────────────────────────────
  "shared-ind-toggle": {
    does: "Turn this indicator on or off for the selected pane.",
    note: "Turning it back on restores the lines / instances it had before (periods, frequencies, pane layout), not the defaults.",
  },
  "shared-ind-ma-period": {
    does: "Period (bars) of this moving-average line. Any value above 0; the line recomputes as you type.",
  },
  "shared-ind-freq": {
    does: "Bars this line / instance is computed on.",
    read: FREQ_READ,
  },
  "shared-ind-pane": {
    does: "Where this instance draws: its own sub-pane, or merged into another instance's pane of the same indicator.",
    read: "Panes are numbered in first-appearance order. Merging shares one y-axis, so RSI 14 and RSI 28 can be compared in one strip.",
  },
  "shared-ind-labels-off": {
    does: "Hide or show the right-axis label (name / value badge) of just this line or instance.",
    note: CHROME_MASTER,
  },
  "shared-ind-pxline-off": {
    does: "Hide or show the dashed current-value price line of just this line or instance.",
    note: CHROME_MASTER,
  },
  "shared-ind-row-remove": {
    does: "Remove this line / instance. The indicator switches off when its last one goes.",
  },
  "shared-ind-row-duplicate": {
    does: "Add a copy of this instance with the same params and frequency, in its own new sub-pane.",
    read: "Then change one thing (period or frequency) to compare the two side by side.",
  },
  "shared-ind-row-add": {
    does: "Add another line / instance of this indicator with its own period and compute frequency (instances land in their own sub-pane).",
    read: "The new row copies the last row's params, so the same period can run at two frequencies at once (SMA 200 daily and weekly).",
  },
  "shared-ind-row-preset": {
    does: "Add a line / instance with this period at the chart's own frequency (instances in their own pane).",
  },
  "shared-ind-param": {
    does: "Parameter of this instance; recomputes as you type. Each instance keeps its own value.",
    read: "The default shown for a fresh instance already reflects the chart's bar frequency where the indicator declares one.",
  },
  "shared-ind-alert-expr": {
    does: "Any alert-engine expression (mfi(14), vidya(), zscore(rsi(14), lookback=20)), computed by the alert engine itself on this chart's bars: the numbers a scan or an alert would get. Press Enter to draw it; the list offers the engine's functions Charts has no indicator of its own for.",
    read: "Under the box: the engine's name for the line, or why it has none (a typo, another timeframe's bars, volume these bars don't have).",
  },
  "shared-ind-component": {
    does: "Show or hide this part of the indicator (one line or fill of a multi-line indicator such as Ichimoku) for this instance only.",
    read: "Eye = shown, crossed eye = hidden; the dot is the part's colour.",
  },

  // ── Multi-value parameter (PeriodMultiSelect) ───────────────────────────
  "shared-ind-multi-preset": {
    does: "Toggle this value in the list: several values can be active at once, one line per value, in this instance's pane.",
    read: "Clicking a value while the indicator is off turns it on with just that value.",
  },
  "shared-ind-multi-chip": {
    does: "Remove this value from the list (one line fewer).",
  },
  "shared-ind-multi-input": {
    does: "Type a value and press Enter to ADD it to the list — the instance then renders N lines, one per value (shaded colours), shown as an N× chip.",
    read: "Values below the parameter's minimum are ignored.",
  },

  // ── Heikin-Ashi ──────────────────────────────────────────────────────────
  "shared-ind-ha-smooth": {
    does: "Smoothing applied to the Heikin-Ashi candles: Off = plain HA; SMA / EMA / WMA smooth the OHLC inputs with the period below before the HA transform.",
    read: "Takes effect immediately while Heikin-Ashi is on, and is remembered for the next time it is switched on. HA Signals use the same smoothing.",
  },
  "shared-ind-ha-period": {
    does: "Smoothing period (bars) for the Heikin-Ashi input smoothing.",
  },
  "shared-ind-ha-period-input": {
    does: "Custom smoothing period (2 or more); applies as you type.",
  },

  // ── Autocorrelation best-lag helper ──────────────────────────────────────
  "shared-ind-acf-run": {
    does: "Run a full-sample autocorrelation sweep over lags 1–30 of the chosen source (returns, RSI level or RSI change, honouring the instance's RSI period and weekly / monthly frequency) and rank the lags by |AC|.",
    read: "Needs at least 60 bars. ● marks lags outside the 95 % significance band.",
    note: "Hourly charts sweep on daily bars — there is no intraday sweep.",
  },
  "shared-ind-acf-row": {
    does: "Apply this lag to the Autocorrelation indicator. With a multi-lag list active it is ADDED as another line; with a single lag it replaces it.",
  },

  // ── Registry section ─────────────────────────────────────────────────────
  "shared-ind-search": {
    does: "Filter the More Indicators list by name, id or category as you type (kurtosis, vortex, winsor …). Enabled indicators that do not match are hidden from the list but keep running.",
  },
  "shared-ind-copy-indicator": {
    does: "Copy just this indicator (all its instances, params and pane layout) to another pane, leaving that pane's other indicators alone.",
  },
  "shared-ind-copy-indicator-target": {
    does: "Copy the indicator onto this pane (or every other pane). Existing settings of the same indicator there are replaced; other indicators are kept.",
  },

  // ── Overlays / trend tools ───────────────────────────────────────────────
  "shared-ind-vwap": {
    does: "Draw the alert engine's VWAP on the price chart: the average of (high + low + close) / 3 over the last 20 bars, weighted by volume.",
    note: "Needs the stock's volume through the last bar. The stored volume stops at the workbook's last day, so until the next upload a daily chart weighs each bar the same and the line says (no volume); on a metric or pair line it averages the line itself (close only).",
  },
  "shared-ind-ha-signals": {
    does: "Mark ▲ / ▼ on the price series where the Heikin-Ashi candle colour flips (uses the Heikin-Ashi smoothing above when set).",
  },
  "shared-ind-fractal": {
    does: "Draw Fractal Trendlines: a resistance line through the last two fractal highs and a support line through the last two fractal lows (DojiEmoji port, lib/fractalTrendlines).",
    read: "A fractal pivot is a bar that is the extreme of n bars on each side. Separate engine from Trendlines v2.",
  },
  "shared-ind-fractal-period": {
    does: "Fractal period n: a pivot must be the highest / lowest of n bars on each side. Larger = fewer, older pivots.",
  },
  "shared-ind-fractal-period-input": {
    does: "Custom fractal period, 2–100; applies as you type.",
  },
  "shared-ind-fractal-tf": {
    does: "Bars the fractal pivots are detected on: the chart's daily bars, or weekly / monthly resampled bars (lines still draw on the daily chart).",
  },
  "shared-ind-asof-date": {
    does: "As-of replay: draw the lines as they stood on this date — only pivots confirmed by then, projected forward — so you can see what the indicator would have shown that day.",
    read: "Empty = latest bar (live). A later close across a Trendlines v2 line ends its solid part and marks the break.",
    note: "The As-of Anchor draw tool sets this date by clicking a candle (anchors both Fractal Trendlines and Trendlines v2).",
  },
  "shared-ind-asof-latest": {
    does: "Clear the as-of date and go back to the live lines (latest bar). Disabled when no date is set.",
  },
  "shared-ind-key-lines": {
    does: "Main lines only (default on): limit Trendlines v2 to 3 support + 3 resistance lines, S/R Levels to the 2 support + 2 resistance levels nearest price, and patterns to 2, with ▲ / ▼ where price broke one recently.",
    read: "Off = every detected line (up to 6 + 6) and patterns up to the Pattern panel's maximum.",
  },
  "shared-ind-key-lookback": {
    does: "How many recent bars count as a 'recent break': break markers are drawn, and recently broken lines / patterns stay on the chart, only within this window.",
    read: "1–500; default 20; 1 = last candle only. Commits on Enter / blur or as soon as the typed value is valid.",
  },
  "shared-ind-scan-link": {
    does: "Go to Levels & Trendlines → Crossing Screener: every stock that broke a trendline, S/R level or chart pattern within the last N candles.",
  },
  "shared-ind-tl2": {
    does: "Draw Trendlines v2 (port of TradingView 'Trend Lines v2', lib/tvTrendlines): rising support / falling resistance lines through the last few pivots, kept only while no close has crossed them.",
    read: "A broken line stays as a dashed stub with a ▲ / ▼ marker for the 'breaks in last N bars' window.",
  },
  "shared-ind-tl2-pivot-period": {
    does: "Pine 'Pivot Period': a pivot is the extreme of this many bars on each side.",
    read: "2–100; 20 = the indicator's default. Commits on Enter / blur or as soon as valid.",
  },
  "shared-ind-tl2-pivot-count": {
    does: "Pine 'Number of Pivot Points to check': lines are drawn between the last N pivots per side.",
    read: "2–6; default 3.",
  },
  "shared-ind-sr": {
    does: "Detect and draw horizontal support / resistance zones from clustered pivot highs and lows (lib/srLevels; same engine as the Levels page).",
    read: "With Main lines only on, just the 2 support + 2 resistance levels nearest price show.",
  },
  "shared-ind-fib": {
    does: "Draw Fibonacci retracements (0–100 %) of the most recent swing over the last 252 bars, plus 127.2 / 161.8 / 261.8 % extensions projected in the swing's direction.",
  },

  // ── Mean ± σ bands ───────────────────────────────────────────────────────
  "shared-ind-mean": {
    does: "Draw a mean line with ±1σ and ±2σ bands on the price chart — full-sample (Static) or rolling over the chosen period.",
  },
  "shared-ind-mean-static": {
    does: "Static: one flat mean and σ over the whole loaded series.",
    read: "Takes effect immediately while the bands are on; otherwise remembered for the next switch-on.",
  },
  "shared-ind-mean-rolling": {
    does: "Rolling: mean and σ recomputed over the trailing period at every bar (an envelope that follows price).",
    read: "Rolling mode adds the shade option and a W lookback button.",
  },
  "shared-ind-mean-period": {
    does: "Rolling window (bars) for the mean and σ. Ignored in Static mode.",
  },
  "shared-ind-mean-period-input": {
    does: "Custom rolling window, 10 bars or more; applies as you type.",
  },
  "shared-ind-mean-opacity": {
    does: "Opacity of the band lines (±1σ at this value, ±2σ a little fainter). Default 80 %.",
    read: "Only applies while the bands are on.",
  },
  "shared-ind-mean-shade": {
    does: "Fill the ±1σ / ±2σ areas of the rolling envelope so it reads at a glance (default on).",
  },

  // ── Indicator Overlays (indicator on indicator) ─────────────────────────
  "shared-ind-ovl-remove": {
    does: "Remove this overlay from its source pane.",
  },
  "shared-ind-ovl-source": {
    does: "Which sub-pane indicator the overlay is computed on and drawn over (one entry per instance pane: RSI 14, RSI 14W …).",
    read: "Only enabled sub-pane indicators are listed — switch one on first.",
  },
  "shared-ind-ovl-type": {
    does: "What to compute on the source: one of the 12 moving averages, Bollinger bands or a rolling mean ± σ drawn on the source pane, or an indicator-of-indicator (Stochastic, RSI, ROC, MACD, autocorrelation, Z-score, percentile rank) that opens its own pane under the source.",
    read: "Switching between short-window (MA / RSI) and long-window (Z-score / percentile) families snaps the period to that family's default.",
  },
  "shared-ind-ovl-period": {
    does: "Window (bars of the source series) for the overlay. Z-score / percentile rank offer longer presets.",
    read: "For autocorrelation the period is the trailing window (63 ≈ 3 months of daily bars).",
  },
  "shared-ind-ovl-period-input": {
    does: "Custom window, 2 bars or more.",
  },
  "shared-ind-ovl-mult": {
    does: "Band width in standard deviations for the Bollinger / mean-band overlay.",
  },
  "shared-ind-ovl-lag": {
    does: "Lag (bars) for the autocorrelation overlay: correlation of the source with itself this many bars earlier, over the trailing window.",
    read: "Tiny windows are nudged up to lag + 10 so there are enough pairs to correlate.",
  },
  "shared-ind-ovl-lag-input": {
    does: "Custom autocorrelation lag, 1 bar or more.",
  },
  "shared-ind-ovl-stoch-d": {
    does: "%D smoothing (bars) for the Stochastic-on-indicator overlay (StochRSI-style).",
  },
  "shared-ind-ovl-macd-slow": {
    does: "Slow EMA length for the MACD-on-indicator overlay; the period above is the fast length.",
  },
  "shared-ind-ovl-macd-signal": {
    does: "Signal EMA length for the MACD-on-indicator overlay.",
  },
  "shared-ind-ovl-add": {
    does: "Add the overlay described on the button to the selected pane's indicator set. It is listed as a chip above and can be removed there.",
  },
};

/** Catalog entry with a runtime `read` (and optional `note`) — for the
 *  registry-generated rows whose label / value only exists at render time. */
export function indHint(id: string, read?: string, note?: string): Hint {
  const base = IND_HINTS[id] ?? { does: id };
  return { ...base, ...(read !== undefined ? { read } : {}), ...(note !== undefined ? { note } : {}) };
}

export const IND_EXPLAINERS: ExplainerCatalog = {
  "shared-ind-rows": {
    title: "Indicator rows: instances, N× lists and per-line chrome",
    intro:
      "Every indicator in this panel is a LIST of instances (RSI 14 daily and RSI 14 weekly can run at once). Each row owns its params, compute frequency and pane; the switch on the right turns the whole indicator on or off.",
    rows: [
      { label: "Switch", does: "On / off for the selected pane. Switching back on restores the previous rows, not the defaults.", reads: "nothing is lost by toggling" },
      { label: "Add / +N", does: "Add another row (copying the last row's params) or one with the preset period. New instances get their own sub-pane.", reads: "same indicator, several settings" },
      { label: "N× list", does: "Multi-value params (autocorr lag, percentile window …): presets toggle membership; type a value in the +# box and press Enter to add it. The instance renders one line per value.", reads: "chip shows N×" },
      { label: "Freq", does: "Chart = the pane's bars; W / M resample first and plot on period-end dates.", reads: "weekly RSI on a daily chart" },
      { label: "Pane", does: "Own pane, or merge into another instance's pane of the same indicator (shared y-axis).", reads: "Pane 1…N in first-appearance order" },
      { label: "L / P", does: "Hide this row's axis label / dashed current-value line. Override-off only: the pane toolbar's Labels and Px line toggles are the master and cycle on → hover → off.", reads: "struck through = hidden for this row" },
      { label: "W", does: "Hide this row's hover lookback-window line (the master switch at the top of the panel stays in charge). Greyed when the indicator has no window.", reads: "struck through = hidden" },
      { label: "Copy / ×", does: "Duplicate the instance into its own new pane, or remove it.", reads: "" },
    ],
    more: "lib/indicatorInstances.ts · components/ChartPane.tsx (buildLookbackEntries)",
  },
  "shared-ind-pane-select": {
    title: "Which pane the panel edits",
    intro: "Everything below the selector reads and writes ONE pane's indicator set unless you widen the scope.",
    rows: [
      { label: "Apply to pane", does: "Select the pane the controls edit. Single-chart surfaces have one entry; walls and multi-pane hosts list every tile.", reads: "the pane the chips row describes" },
      { label: "All", does: "One-time copy of this pane's whole set onto every other pane (deep copies, one atomic write).", reads: "snapshot — later edits do not follow" },
      { label: "To…", does: "One-time copy onto one chosen pane, overwriting its set.", reads: "snapshot" },
      { label: "Apply to all panes", does: "Live mirroring: while on, every change in this panel is written to all panes at once, including applied saved sets.", reads: "auto-off with a single pane" },
      { label: "Copy (per indicator)", does: "The copy icon beside an enabled More-Indicators row copies just that indicator to another pane, leaving the rest of that pane alone.", reads: "surgical, not whole-set" },
    ],
  },
  "shared-ind-lookback-master": {
    title: "Hover lookback-window lines",
    intro:
      "While the crosshair is on the chart, each period indicator draws a dashed vertical line N bars behind the cursor — the window feeding the value you are reading. The count is lines on / lines possible.",
    rows: [
      { label: "Master switch", does: "Turns every lookback line on or off for this pane (default on).", reads: "off = nothing draws, W buttons ignored" },
      { label: "W per row", does: "Override-off for one MA line, instance, the rolling Mean or a pane overlay.", reads: "struck through = that line hidden" },
      { label: "all / none", does: "Clear or set the W override on every current indicator at once; the master stays on.", reads: "new indicators draw until turned off" },
      { label: "Also on sub-panes", does: "Mirror each sub-pane indicator's line onto its own sub-chart as well as the price pane (default on).", reads: "RSI 14 window on the RSI pane" },
      { label: "W / M suffix", does: "Weekly / monthly compute-frequency instances count resampled bars, so their line sits further back on a daily chart.", reads: "RSI W −70 next to RSI −14" },
    ],
    more: "components/ChartPane.tsx · lookbackWindowsForInstance / buildLookbackEntries / setAllLookbackOff",
  },
};

registerHints(IND_HINTS, IND_EXPLAINERS, HINT_PAGE);
