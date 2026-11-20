// Universal Hit-Rate Screener control hints — docs/control-hints-plan.md §1, §3.
// Keyed by data-testid (`uhs-*`; `universal-*` is the page root).
// Definitions come from lib/universalSweep.ts (qualification, bar modes, firing)
// and lib/universalSignalCatalog.ts (detectors). Text only, three parts stack.
import { BAR_MODE_DEFAULTS, DEFAULT_SWEEP_SETTINGS } from "@/lib/universalSweep";
import { UNIVERSAL_SIGNAL_CATALOG, defaultEnabledSignalIds, type SignalFamily } from "@/lib/universalSignalCatalog";
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["universal-screener"],
  name: "Universal Screener",
  prefix: ["uhs", "universal", "sr"],
  files: ["client/src/pages/UniversalScreener.tsx", "client/src/components/SignalRankPanel.tsx"],
};

const countBy = (f: SignalFamily) => UNIVERSAL_SIGNAL_CATALOG.filter((s) => s.family === f).length;
const CATALOG_N = UNIVERSAL_SIGNAL_CATALOG.length;
const DEFAULT_N = defaultEnabledSignalIds().length;
const D = BAR_MODE_DEFAULTS.daily, W = BAR_MODE_DEFAULTS.weekly, M = BAR_MODE_DEFAULTS.monthly;

const HIT_DEF = "Hit target % = share of accepted signals whose favourable close-to-close move reached Target% at some bar inside the horizon (long: up, short: down).";
const WIN_DEF = "Right sign % = share of accepted signals whose end-of-horizon return had the right sign, whatever its size.";
const QUALIFY = "Singles qualify on Hit target %, pairs on Right sign % (ratios are low-vol, so a fixed excursion target either saturates or filters everything).";
const CROSS_VS_EVENT =
  "Zone signals (z-score / RSI / stochastic / valuation extremes, new high-low, drawdown, channel) fire ONCE when the series enters the zone — previous bar outside, this bar inside — and not again while it stays there. Event signals (gap, capitulation day, down-streak, volume spike, trendline / S-R / pattern / MACD-level breaks, TD 9 and 13 completions, fundamental prints) fire on every bar the event completes.";
const COOLDOWN_NOTE = `Before scoring, a signal within ${D.cooldown} bars (daily; ${W.cooldown} weekly, ${M.cooldown} monthly) of the previous accepted one is dropped, so one episode is one trade.`;

export const UHS_HINTS: HintCatalog = {
  // ── Live Signal Rank (lib/signalRank, components/SignalRankPanel) ──
  "uhs-view-rank": {
    does: "Rank stocks that have a live signal today by how the pick-the-best-live-signal strategy has done on that stock walk-forward.",
    read: "The library views pick each setup's stats on all history; this view only ever uses trades that had finished by each decision date.",
  },
  "sr-bars": { does: "Bar size of the rank: daily, or completed weekly bars — every signal is detected on weekly bars (day windows converted to weeks) and returns are weekly closes.", read: "The forming week is left out, so a weekly pick can't appear mid-week and vanish." },
  "sr-h": { does: "How long each pick is held: training trades and walk-forward outcomes are the return over this horizon (calendar time; weeks on a weekly run)." },
  "sr-liveBars": { does: "A signal counts as live when it fired within this many trading days of the decision date (today, or a past month-end); a weekly run converts it to weeks." },
  "sr-minOcc": { does: "Fewest finished training trades a signal setting needs before it can be picked." },
  "sr-maxPerYear": { does: "Drop signal settings that fire more often than this per year: a signal that is live most of the time isn't an event, and would win the pick by default." },
  "sr-minT": { does: "Least training t-stat for a live signal to be picked. Among those that clear it, the highest t wins." },
  "sr-min-rec": {
    does: "Fewest finished walk-forward picks a stock needs before it gets a score (fewer = greyed out, unranked).",
    note: "Ranking by in-sample t ignores this — it's the control, not a walk-forward score.",
  },
  "sr-by": { does: "What orders the list: the walk-forward record (expected = mean shrunk for few picks, mean, hit rate, t) or, as a control, the pick's in-sample training t." },
  "sr-run": {
    does: "For every stock in scope: detect every enabled technical/event signal setting, then walk month-end by month-end picking the best live one from trades finished by then.",
    note: "Only price/volume signals are used — all 44 are causal (scripts/audit-signal-causality.ts); valuation and fundamental signals are left out.",
  },
  "sr-cancel": { does: "Stop the run." },
  "sr-csv": { does: "Download today's ranked list with every column." },
  "sr-val-years": {
    does: "How many years of month-ends Validate covers. It reuses the run — no recompute.",
    read: "Two controls: acting on every pick (does picking the best live signal pay at all?) and ranking by in-sample t (does the walk-forward record beat what an optimizer would rank by?).",
  },
  // ── Universe ──────────────────────────────────────────────────────────────
  "uhs-universe-mode": {
    does: "Which names are screened.",
    read: "All workbook: every workbook ticker.\nClassification: workbook tickers with one value at one classification level (pick level and value next to it).\nBasket: the members of a saved basket; in Pairs mode every pair of members is swept.\nGlobal universe: the Bloomberg global list, optionally one value of a classification level, nation or exchange.",
    note: "The classification chips, search, manual tickers and nation / exchange filters below narrow whatever this picks.",
  },
  "uhs-classify-dim": { does: "Classification level (sector, subindustry, …) whose single value defines the universe." },
  "uhs-classify-val": { does: "The one value at that level to keep; the list shows the values present among workbook tickers." },
  "uhs-basket-select": { does: "The saved basket whose members form the universe (virtual auto-baskets included)." },
  "uhs-global-dim": { does: "Dimension used to narrow the global list: a classification level, nation or exchange." },
  "uhs-global-val": { does: "Keep only global names with this value; All = the whole global list (thousands of names — expect a long sweep)." },
  "uhs-universe-count": {
    does: "Names left after every filter, and (Pairs / Both) how many pairs will be swept.",
    read: "Cohort pairs are counted now, as \"400 of 8,385\" when Max pairs bounds them; cointegrated pairs are resolved by the server at Run, so the count appears afterwards.",
  },
  "uhs-max-pairs": {
    does: "The most pairs one sweep runs. Cohort pairs keep the first N; cointegrated pairs keep the N with the lowest ADF p-value.",
    read: "The count beside Universe shows how many pairs exist, so nothing is dropped unseen.",
  },

  // ── Settings row ──────────────────────────────────────────────────────────
  "uhs-mode-single": { does: "Sweep each ticker's own price (and valuation) series; only single-mode signals run." },
  "uhs-mode-both": { does: "Sweep the tickers AND the A÷B ratio pairs formed from them in one run; the table mixes both subject kinds." },
  "uhs-mode-pair": {
    does: "Sweep only A÷B price ratios; a long is long A / short B.",
    read: "Pairs qualify on Right sign % rather than Hit target %, and the +5 % default target is hard for a ratio — lower Target% when screening pairs.",
  },
  "uhs-family-technical": {
    does: `Include the ${countBy("technical")} technical signals (oscillator and transform extremes, MA / MACD crosses, Donchian, Supertrend, breaks, TD Sequential, HARSI decile cells and pullback flips).`,
    read: "Most are zone crossings that fire once on entry; the break and TD signals fire per event. Costly ones (marked slow) stay off unless ticked in Signals.",
  },
  "uhs-family-event": {
    does: `Include the ${countBy("event")} price-event signals: gaps, new highs / lows, capitulation days, down streaks, volume spikes, drawdown extremes, regression-channel breaks.`,
    read: "Gap, capitulation, streak and spike fire on every day the event occurs; the others fire once when the condition is entered.",
  },
  "uhs-family-valuation": {
    does: `Include the ${countBy("valuation")} valuation signals: 252-bar z-score extremes of P/FFO, EV/EBITDA and FFO yield, the dividend-yield percentile, and the opt-in "Valuation z (any metric)" on a metric you pick in the Signals list (cheap = long, rich = short).`,
    read: "Workbook tickers only. Their frequency floor is the separate 'Val freq' knob and their firing rate is measured over the metric's own history.",
  },
  "uhs-family-fundamental": {
    does: `Include the ${countBy("fundamental")} reported-fundamentals signals: guidance vs consensus, growth and margin inflections, KPI extremes, dividend changes, leverage levels, FY vs guidance, any print.`,
    read: `Prints happen a few times a year, so these use a frequency floor of min(Val freq, 0.3) per year.`,
  },
  "uhs-family-pair": {
    does: `Include the ${countBy("pair")} pair signals on the A÷B ratio: ratio z-score, ratio RSI, ratio distance from its 200-bar MA, OLS spread z-score.`,
    read: "Only run in Pairs or Both mode (Singles mode never forms pairs).",
  },
  "uhs-bar-mode": {
    does: "Bar frequency of the whole sweep: every series (price and valuation) is resampled to COMPLETED period-end bars before detection (the forming week / month waits until it closes), and horizons are counted in those bars. Look-back windows labelled in days (252d z, 200d MA distance, 52-week high) convert to bars (252d = 50 weekly / 12 monthly); indicator lengths (RSI 14, MACD, Stochastic, MA cross, Donchian) stay in bars, as on Charts.",
    read: `D: horizons 1W…1Y = 5…252 daily bars.\nW: 1W = 1 bar, 1M = 4, 3M = 13, 6M = 26, 1Y = 52.\nM: 1M = 1 bar, 3M = 3, 6M = 6, 1Y = 12 (no 1W / 2W).`,
    note: `Switching swaps the bar-denominated knobs (cooldown, Lookback, Freq/yr, Val freq, Min occ) to the new mode's defaults when they still sit at the old mode's defaults — daily ${D.cooldown}/${D.firingLookbackBars}/${D.freqFloorPerYear}/${D.valuationFreqFloorPerYear}/${D.minOccurrences}, weekly ${W.cooldown}/${W.firingLookbackBars}/${W.freqFloorPerYear}/${W.valuationFreqFloorPerYear}/${W.minOccurrences}, monthly ${M.cooldown}/${M.firingLookbackBars}/${M.freqFloorPerYear}/${M.valuationFreqFloorPerYear}/${M.minOccurrences}. A value you changed yourself is kept.`,
  },
  "uhs-horizon": {
    does: "Forward window the qualification reads and the Hit target / Right sign / Avg return / Median return columns show: 1W, 2W, 1M, 3M, 6M or 1Y ahead of each signal.",
    read: "Every horizon is still computed — expand a row for the full table. Default 3M; 1M proved too sparse to qualify much.",
    note: "Monthly bars have no 1W / 2W; the sweep falls back to the shortest horizon available.",
  },
  "uhs-hit-threshold": {
    does: `Qualification bar: a setup is kept only when its Hit target % (singles) or Right sign % (pairs) at the horizon is strictly above this.`,
    read: HIT_DEF + " " + WIN_DEF + " " + QUALIFY,
    note: `Default ${Math.round(DEFAULT_SWEEP_SETTINGS.hitRateThreshold * 100)} %. Raising it to 70 %+ with Min occ 8 leaves few survivors on a 2-year history.`,
  },
  "uhs-target-pct": {
    does: "Favourable move, in percent, that turns a signal into a hit: the trade must see at least this much close-to-close in its direction before the horizon ends.",
    read: `Default ${DEFAULT_SWEEP_SETTINGS.targetPct} %. Only affects Hit target % (and so single-name qualification); Right sign % and the return columns ignore it.`,
    note: "Pairs rarely move 5 %: lower it to 1–2 % when screening ratios, or read Right sign % instead.",
  },
  "uhs-min-occ": {
    does: "Minimum number of signals a setup needs — both raw detections and signals that survived the cooldown with a full horizon of data.",
    read: `Default ${D.minOccurrences} (monthly ${M.minOccurrences}). Fewer than this and the hit rate is noise, so the setup is skipped.`,
  },
  "uhs-freq-floor": {
    does: "Minimum firing frequency: accepted signals per year of history must be at least this for technical, event and pair signals.",
    read: `Default ${D.freqFloorPerYear} / yr daily, ${W.freqFloorPerYear} weekly, ${M.freqFloorPerYear} monthly. Years = span of the price series (min 0.25).`,
    note: "Keeps out setups that look great on three lucky firings; the Signals tested and Signals / yr columns show what passed.",
  },
  "uhs-val-freq": {
    does: "Separate, lower firing floor for valuation signals — a multiple only crosses ±2σ a couple of times a year.",
    read: `Default ${D.valuationFreqFloorPerYear} / yr daily, ${W.valuationFreqFloorPerYear} weekly, ${M.valuationFreqFloorPerYear} monthly, measured over the metric's own history (valuation series start later than prices). Fundamental prints use min(this, 0.3).`,
  },
  "uhs-lookback": {
    does: "A setup is 'firing now' when its most recent raw signal is fewer than this many bars old (5 = one of the last five bars).",
    read: `Default ${D.firingLookbackBars} bars daily, ${W.firingLookbackBars} weekly / monthly. Drives the Live now column, the 'Firing now' view and what a nightly alert reports.`,
    note: "Uses the raw detector date, before cooldown — 'is the condition on today' does not care that a backtest entry was suppressed.",
  },
  "uhs-asof": {
    does: "Replay the screen as of a past date: every subject's series is cut after it before detection, so hit rates, Last fired, Live now and the Charts hand-off are what they were that day.",
    read: "Empty = today. Trendlines v2 on Charts replays the same day when a row is opened from an as-of run.",
    note: "Nightly alerts refuse an as-of library — clear it first.",
  },
  "uhs-asof-clear": { does: "Drop the as-of date and screen on today's data again." },
  "uhs-handoff-chip": { does: "Signals were pre-selected by another page's 'Backtest in Universal' hand-off; Run backtests them over this page's universe." },
  "uhs-handoff-undo": { does: "Restore the signal selection and families that were active before the hand-off." },
  "uhs-handoff-dismiss": { does: "Hide the hand-off chip; the selected signals stay as they are." },
  "uhs-signals-toggle": {
    does: `Open the per-signal picker: which of the ${CATALOG_N} catalog signals (grouped by family) run in the sweep. The count shows enabled / total.`,
    read: CROSS_VS_EVENT,
    note: `Default = every signal not marked slow and not opt-in (${DEFAULT_N} of ${CATALOG_N}; "Valuation z (any metric)" is opt-in). A family that is switched off runs none of its signals even if they are ticked here.`,
  },
  "uhs-signals-reset": {
    does: `Back to the default set: every signal not marked (slow) and not opt-in — ${DEFAULT_N} of ${CATALOG_N}.`,
    note: "Stored as an empty selection, which the sweep reads as 'defaults', so new catalog signals join automatically.",
  },
  "uhs-val-any-metric": {
    does: "The metric \"Valuation z (any metric)\" runs on (default P/FFO FY2). It fires when the metric's z-score against its own last 252 bars crosses ±1.5σ or ±2σ: long when the metric is cheap, short when it is rich. The entries, hit rates and returns are measured on the stock's price, as for every signal.",
    read: "Cheap follows the metric: for a multiple (P/FFO, EV/EBITDA, P/E) LOW is cheap; for a yield or cap rate HIGH is cheap. The note beside the picker says which. The metric is read as of its own dates and carried forward onto the price dates, never earlier.",
    note: "Tick the signal to include it; it is off by default because on P/FFO FY2 it repeats \"P/FFO z-score extreme\". Workbook names that hold the metric only. Each row remembers the metric it was built on, so Refresh firing, alerts and Plot use that metric even after you change this.",
  },
  "uhs-signal": {
    does: "Tick to sweep this signal, untick to skip it. The a×b figure is parameter presets × directions — how many setups it contributes per subject.",
    read: CROSS_VS_EVENT,
    note: "(slow) marks walk-forward signals (trendline / pattern / channel breaks) that re-detect every 20 bars; expect several seconds per name.",
  },
  "uhs-pair-source": {
    does: "Where the pair list comes from.",
    read: "Cohort: every combination of names that share the pair-cohort classification (12 names per cohort, 30 with no cohort), capped at 400 pairs.\nCointegrated: survivors of the server pairs screen (Engle–Granger ADF p < 0.05), ranked by p-value, resolved when you press Run, capped at 400.",
    note: "In cointegration mode the pair list is not part of the cache key; the tickers and settings are.",
  },
  "uhs-pair-cohort": {
    does: "Pairs are formed only between names sharing this classification level; 'all (no cohort)' pairs every name.",
    read: "Per cohort the first 12 names are paired (C(12,2) = 66 pairs); no cohort takes the first 30 (435 pairs); then the 400-pair cap applies.",
  },
  "uhs-pair-cohort-basket": { does: "A basket is its own peer group: every pair of its members is swept, whatever their classification." },

  // ── Saved screens / run ───────────────────────────────────────────────────
  "uhs-screens": {
    does: "Save or apply a named snapshot of the WHOLE screen: universe scope, every filter, nation / exchange, manual tickers, all sweep settings and the column filters.",
    read: "Saved screens sync to the server, so they appear on every computer; the command palette can apply one by name.",
  },
  "uhs-screen-name": { does: "Name for the snapshot; Enter saves. Blank = 'Screen N'. Saving under an existing name replaces it." },
  "uhs-screen-save": { does: "Save the current configuration under the name typed; a same-named screen is overwritten." },
  "uhs-screen-apply": {
    does: "Restore this screen's universe, filters, settings and column filters in one click (does not run the sweep).",
  },
  "uhs-screen-delete": { does: "Delete this saved screen on every computer." },
  "uhs-run": {
    does: "Build the library: for every subject (ticker and / or pair) and every enabled signal × preset × direction, detect signals, score them at the horizon, and keep the setups that pass Min occ, the Hit target / Right sign bar and the frequency floor.",
    read: "Rows stream in as subjects finish (detection runs on a worker pool). The finished library is cached per scope + settings and restored next time you open the page with that scope.",
    note: "While running the button reads Cancel: it stops after the subjects in flight and keeps the partial rows on screen without caching them.",
  },
  "uhs-refresh-firing": {
    does: "Re-detect only the latest firing state (Last fired, Live now, bars ago) for the rows already in the library, without recomputing hit rates.",
    read: "Cheap: one new bar cannot change a hit rate built on years of history. The refreshed time appears next to 'Library built'.",
  },

  // ── Views / status ────────────────────────────────────────────────────────
  "uhs-view-firing": { does: "Show only qualified setups whose last signal is within the Lookback window — what is on today." },
  "uhs-view-library": { does: "Show every qualified setup in the library, firing or not." },
  "uhs-staleness": { does: "When this library was built, when its firing state was last refreshed, and the scope it was built for." },
  "uhs-scope-mismatch": { does: "The universe or settings have changed since this cached library was built; the rows describe the old scope until you Run again." },

  // ── Results table ─────────────────────────────────────────────────────────
  "uhs-col-subject": {
    does: "The ticker, or the A÷B ratio, the setup was detected on. Click a row for every horizon's Hit target %, Avg return % and t‑stat; chips flag seasonal window, valuation, crowding and earnings timing.",
  },
  "uhs-col-family": { does: "Signal family: Technical, Events, Valuation, Fundamentals or Pairs." },
  "uhs-col-signal": { does: "The catalog signal and the parameter preset that qualified; one row per subject × signal × preset × direction." },
  "uhs-col-direction": { does: "The trade measured after the signal: long or short the subject (for a ratio, long = long A / short B)." },
  "uhs-col-hit": {
    does: HIT_DEF,
    read: QUALIFY + " Green ≥ 60 %, red ≤ 40 %.",
    note: COOLDOWN_NOTE,
  },
  "uhs-col-win": {
    does: WIN_DEF,
    read: "Pairs qualify on this column. A high Right sign % with a low Hit target % means small but consistent moves; the reverse means a few large swings.",
  },
  "uhs-col-avg": { does: "Mean end-of-horizon return across the accepted signals, in percent, raw sign — a working short shows a negative average." },
  "uhs-col-med": { does: "Median end-of-horizon return across the accepted signals, in percent (raw sign)." },
  "uhs-col-occ": { does: "Signals that survived the cooldown and had a full horizon of data; the sample the statistics are built on." },
  "uhs-col-freq": {
    does: "Occurrences per year of history (valuation signals: per year of the metric's own history). Must clear the Freq/yr or Val freq floor to qualify.",
  },
  "uhs-col-last": { does: "Date of the most recent raw detection (pre-cooldown)." },
  "uhs-col-firing": {
    does: "ON when the last signal is fewer than Lookback bars old; otherwise how many bars ago it fired.",
    read: "Sorting puts firing rows first, then the most recently fired.",
  },
  "uhs-chart": {
    does: "Open this setup on Charts in the research view: the series it fired on (price, the valuation metric, or the A÷B ratio pane), the matching indicator, and its last 20 signal dates as entry markers.",
    note: "From an as-of run, Trendlines v2 replays that date. Charts shows ← Back to Research to return here.",
  },
  "uhs-refine": {
    does: "Jump to the optimizer page that sweeps this signal's parameters in depth (the row's preset is not carried over).",
  },
};

export const UHS_EXPLAINERS: ExplainerCatalog = {
  "uhs-mode": {
    title: "Singles, Pairs, Both",
    intro: "What a 'subject' is. Every subject is detected and scored the same way; only the series and the qualifying statistic differ.",
    rows: [
      { label: "Singles", does: "Each ticker's own price series (plus workbook valuation series for the valuation / fundamental families). Qualifies on Hit target %: favourable excursion ≥ Target% inside the horizon.", reads: "Did the stock offer the target move?" },
      { label: "Pairs", does: "The A÷B close ratio for every pair from the cohort or the cointegration screen; long = long A / short B. Only the Pairs family runs. Qualifies on Right sign %: sign of the horizon return.", reads: "Did the spread go the right way?" },
      { label: "Both", does: "Singles and pairs in one run; one library, one table, both statistics shown.", reads: "One sweep for the whole book." },
    ],
    finding: "Ratios are low-vol, so a +5 % excursion target saturates or empties Hit target % for pairs — that is why pairs qualify on Right sign %. Lower Target% to 1–2 % if you want a meaningful pair Hit target %.",
  },
  "uhs-bar-mode": {
    title: "Daily, weekly or monthly bars",
    intro: "Every series is resampled to period-end bars before detection; horizons and the bar-denominated knobs are then counted in those bars.",
    rows: [
      { label: "D", does: `Daily closes. Horizons 1W 2W 1M 3M 6M 1Y = 5 10 21 63 126 252 bars. Defaults: cooldown ${D.cooldown}, lookback ${D.firingLookbackBars}, freq ${D.freqFloorPerYear}/yr, val freq ${D.valuationFreqFloorPerYear}/yr, min occ ${D.minOccurrences}.`, reads: "The finest grain; most signals, shortest history needed." },
      { label: "W", does: `Last close of each week. Horizons 1 2 4 13 26 52 bars. Defaults: cooldown ${W.cooldown}, lookback ${W.firingLookbackBars}, freq ${W.freqFloorPerYear}/yr, val freq ${W.valuationFreqFloorPerYear}/yr, min occ ${W.minOccurrences}.`, reads: "Swing-trade grain; ~5× fewer bars." },
      { label: "M", does: `Last close of each month. Horizons 1M 3M 6M 1Y = 1 3 6 12 bars (no 1W / 2W). Defaults: cooldown ${M.cooldown}, lookback ${M.firingLookbackBars}, freq ${M.freqFloorPerYear}/yr, val freq ${M.valuationFreqFloorPerYear}/yr, min occ ${M.minOccurrences}.`, reads: "Position grain; even 30-year names qualify only a few setups." },
    ],
    finding: "Switching modes swaps only the knobs still sitting at the previous mode's defaults — a 10-bar daily cooldown would be 10 MONTHS on monthly bars and could never qualify anything. Values you set by hand are kept.",
  },
  "uhs-signals-toggle": {
    title: "How signals fire and how they are scored",
    intro: "Every signal is a pure detector returning bar indices; all of them feed one backtest kernel, so Hit target % means the same thing in every family.",
    rows: [
      { label: "Zone crossing", does: "Fires on the bar the series ENTERS the zone (previous bar outside, this bar inside): z-score / RSI / stochastic / Williams / DeMarker / REI extremes, valuation and ratio extremes, % from 200-MA, new high-low, drawdown, regression channel, HARSI weekly × daily decile cell (each preset trades one side only). Never fires while the series stays inside, and a series that starts inside must leave and re-enter.", reads: "One signal per episode by construction." },
      { label: "Line crossing", does: "Fires on the bar one line crosses another: MA crossover, MACD vs signal, Supertrend flip, Donchian break, momentum zero-cross.", reads: "One signal per cross." },
      { label: "Event", does: "Fires on every bar the event completes: gap ≥ X %, capitulation day, Nth down close, volume spike, trendline / S-R / pattern / MACD-level break (walk-forward, no lookahead), TD setup 9 and countdown 13, reported fundamental prints and guidance, HARSI pullback (the Charts HARSI candle flipping inside a hot name).", reads: "Can fire on consecutive bars; the cooldown merges them." },
      { label: "HARSI pullback", does: "Long only. Weekly red flip: the weekly HARSI candle turns red while the weekly HARSI RSI is in its top fifth (own-history decile D9–D10); fires on the first day that completed week is visible. Daily green flip: the daily candle turns green while the daily is cooled (D1–D4) and the weekly is hot (D7–D10). RSI 14 presets match the Charts HARSI candles.", reads: "2026-11-19 study, this app's timing (docs/harsi-mtf-study-results.md §6): weekly red flip beat OTHER REITs by +42 bp / month at RSI 14 (+123 bp / 3 months, t 2.5) and +70 bp at RSI 7, positive since 2021. Daily green flip is weaker: +34 bp (t 1.6), and none at RSI 7, so there's no RSI 7 preset. Hit target % here is absolute, so it mostly reflects the sector's move." },
      { label: "Scoring", does: `Entry at the signal bar's close. Signals within the cooldown (${D.cooldown} daily bars) of the previous accepted one are dropped. Hit target % = favourable close-to-close excursion ≥ Target% inside the horizon; Right sign % = sign of the horizon-end return; Avg / Median return = horizon-end returns; t-stat = mean ÷ standard error.`, reads: "Hit target % asks 'was the target available'; Right sign % asks 'did it end right'." },
    ],
    finding: "Signals marked (slow) re-detect their lines every 20 bars on the trailing two years so history has no lookahead; they are off by default because a subject can take seconds.",
    more: "lib/universalSignalCatalog.ts · lib/universalSweep.ts evaluateBundle",
  },
  "uhs-pair-source": {
    title: "Cohort vs cointegrated pairs",
    rows: [
      { label: "Cohort", does: "All combinations of names sharing the pair-cohort classification level (first 12 names per cohort → 66 pairs; 'all' = first 30 names → 435 pairs), then the 400-pair cap. A basket is its own cohort. Known before Run and part of the cache key.", reads: "Peer pairs: same business, relative value." },
      { label: "Cointegrated", does: "The server pairs screen (/api/pairs-screen) over the universe: Engle–Granger pairs with ADF p < 0.05, ranked by p-value, first 400. Resolved when Run is pressed, so the count shows afterwards and the list is not in the cache key.", reads: "Statistical pairs: mean-reverting spread, any sector." },
    ],
    finding: "The source only decides WHICH ratios are swept; the pair signals' Right sign % on each ratio is the actual test. Cointegration is a candidate filter, not a verdict.",
  },
};

registerHints(UHS_HINTS, UHS_EXPLAINERS, HINT_PAGE);
