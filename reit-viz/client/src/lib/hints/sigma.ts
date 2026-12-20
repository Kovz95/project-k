// Sigma › Live "Past moves" hints (docs/sigma-analogs-plan.md §1.4, control-hints
// catalog rules in docs/control-hints-plan.md). Keyed by data-testid.
import { THIN_N } from "@/lib/sigmaAnalogs";
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

// Two catalogs, one page: SIGMA_HINTS covers the Past-moves controls (sigma-analog-* /
// sigma-study-*), SIGMA_TAB_HINTS every other control on the Sigma tab (control-hints T5).
// The tab shares `export-csv` / `refresh-quotes` with other pages: the registry scopes
// those by route, so `routes` must stay.
export const HINT_PAGE: HintPageSpec = {
  routes: ["sigma-move", "event-lab"],
  name: "Sigma tab",
  prefix: [
    "sigma-analog", "sigma-study",
    "sigma-mode", "sigma-freq", "sigma-window", "sigma-lookback", "sigma-horizon", "sigma-status", "sigma-stat",
    "sigma-index", "sigma-dist", "sigma-live", "sigma-period", "sigma-earnings", "sigma-metric",
    "btn-lookback", "btn-sigma-lookback", "btn-horizon",
    "input-ticker-search", "btn-clear-ticker-search", "input-custom-ticker", "btn-add-custom-ticker", "btn-remove-custom",
    "refresh-quotes", "reload-earnings", "export-csv",
    "btn-index-group", "btn-hide-indices", "btn-show-indices",
  ],
  // lib/sigmaColumns.ts holds the table headers (hintId: "sigma-*-head-*"), so it is scanned too.
  files: ["client/src/pages/eventlab/SigmaFamily.tsx", "client/src/components/eventlab/SigmaAnalogPanel.tsx", "client/src/lib/sigmaColumns.ts"],
};

const LIVE_NOTE = "σ today is live and unfinished; analogs are close-to-close days, so read them as 'if it closes here'.";

export const SIGMA_HINTS: HintCatalog = {
  "sigma-analog-match": {
    does: "Which past days count as 'this type of move': a band around today's |σ| (±0.5σ, never narrower than 1σ wide) or every day at least this big.",
    read: "Band is what a trader means by 'a 3σ day' — it keeps 6σ crashes out. At-least is the old floor semantics of the study hand-off.",
  },
  "sigma-analog-direction": {
    does: "Same: only past days that moved the way today did. Either: both directions, with continuation still measured against today's sign.",
  },
  "sigma-analog-earnings": {
    does: "Drop past days within ±1 trading day of an earnings date (on by default).",
    read: "Most big REIT days are prints; a non-earnings 3σ day is a different animal. The panel strikes excluded days instead of hiding them when this is off.",
  },
  "sigma-analog-n": {
    does: "How many past days match today's move. Click to open the list, the stats and the average path.",
    read: "Rows under 1σ today show '<1σ': a 0.4σ day is not a move, so nothing is matched.",
    note: `Fewer than ${THIN_N} greys the numbers and drops the row from the analog sorts — read as anecdote, not odds.`,
  },
  "sigma-analog-1": {
    does: "Median next-day return after those past moves, with the share that kept going in today's direction underneath.",
    read: "A high 'kept going' share on a down move means it tended to keep falling; a low one means it tended to snap back. Compare with the Any-day % same way column in the panel.",
    note: LIVE_NOTE,
  },
  "sigma-analog-5": { does: "Median return over the middle horizon after the past moves (5 days on daily bars, 4 weeks on weekly, 3 months on monthly), with the continuation share underneath.", note: LIVE_NOTE },
  "sigma-analog-20": { does: "Median return over the long horizon after the past moves (20 days on daily bars, 13 weeks on weekly, 12 months on monthly), with the continuation share underneath.", note: LIVE_NOTE },
  "sigma-analog-live-note": { does: LIVE_NOTE },
  "sigma-analog-busy": { does: "Past moves are being computed for the rows that have a σ-move; results fill in as each batch returns." },
  "sigma-study": {
    does: "Open the full Event Study for this move: same band (or floor), direction and σ window, auto-run, with distributions, the average path and a 60-day horizon.",
    note: "A pair row opens the study on the A/B ratio. The study cannot exclude earnings days; the Past-moves columns can.",
  },
  "sigma-analog-panel-study": { does: "Open the full Event Study with this panel's band, direction and window." },
};

export const SIGMA_EXPLAINERS: ExplainerCatalog = {
  "sigma-analog": {
    title: "Past moves — what happened the last times this name moved like today",
    intro: "Each live row's σ-move is matched against the name's own history on the same trailing-σ definition (no look-ahead). Forward returns are measured from the matching day's close.",
    rows: [
      { label: "N", does: "Number of past days in the band (consecutive big days count once). Only rows at or above 1σ today are matched.", reads: `< ${THIN_N} = thin; greyed and excluded from sorts.` },
      { label: "Median", does: "Median simple return 1, 5 and 20 trading days after those days.", reads: "Size of the typical follow-through." },
      { label: "Continues", does: "Share of those forward moves with today's sign.", reads: "High = momentum, low = snap-back. Judge it against Base." },
      { label: "Base", does: "Unconditional share of all days moving in today's direction over the same history (panel only).", reads: "A 55 % 'continues' on a name that drifts that way 55 % of all days is nothing." },
      { label: "Band vs at-least", does: "Band = today's |σ| ± 0.5σ (min 1σ wide, floor 1σ). At-least = every day ≥ today's |σ| floored to 0.1σ.", reads: "Band is the default; at-least matches the old study hand-off." },
      { label: "Earnings", does: "Days within ±1 bar of an earnings date are dropped (default) or struck through in the panel.", reads: "Keeps prints from masquerading as technical moves." },
    ],
    finding: LIVE_NOTE + " History comes from the workbook close series (extended from the alert price store), so the sample is the full stored history, not the tab's lookback.",
    more: "docs/sigma-analogs-plan.md",
  },
};

registerHints(SIGMA_HINTS, SIGMA_EXPLAINERS, HINT_PAGE);

// ── Sigma tab — every control outside Past-moves (control-hints T5) ─────────
// Text states what SigmaFamily.tsx does: σ-move = log return ÷ (σ per bar × √N);
// RV σ = sample std of the lookback's log returns, EWMA σ = λ 0.94 recursion
// over the same returns; percentile = rank of the N-bar return among the rolling
// N-bar returns inside the lookback. Live quotes: POST /api/quotes/live (Yahoo,
// ~15-min delayed). Under W / M bars the series is one close per week / month
// and the forming week / month is the LAST bar.

const SIGMA_DEF = "σ-move = log return ÷ (σ per bar × √N): the move in units of the name's own trailing volatility. |σ| < 1 = normal, 1–2 = 1σ, 2–3 = 2σ, ≥ 3 = 3σ+.";
const RV_DEF = "RV σ = sample standard deviation of the 1-bar log returns inside the σ lookback. EWMA σ = λ 0.94 recursion over the same returns (seeded on the first 5–20), so recent bars weigh more.";
const PCTILE_DEF = "Percentile = where this N-bar log return ranks among the rolling N-bar returns inside the σ lookback (ties count half), 0–100. An empirical rank for this name, not a normal-curve probability.";
const QUOTES_NOTE = "Quotes come from FMP through POST /api/quotes/live. There is no auto-refresh timer: quotes are pulled when history (re)loads and on Refresh quotes.";
const BARS_NOTE = "Under W / M bars the series is one close per ISO week / calendar month with the current, unfinished week or month as the LAST bar; lookback, horizon and window count those bars.";
const LIVE_UNFINISHED = "Live, so the number is unfinished until the close.";
const HV_HEAD = "Realized vol: sample std of the 1-bar log returns over the σ lookback, annualized (√252 daily, √52 weekly, √12 monthly). Hover a cell for the per-bar σ and the number of returns in the window.";
const EWMA_HEAD = "EWMA vol (λ 0.94) over the same lookback, annualized the same way — reacts faster to the latest bars than the RV column.";
const ABS_HEAD = "Bucket from |σ-move|: normal (< 1), 1σ, 2σ, 3σ+ (≥ 3). Sorts by |σ-move| — the default sort, biggest movers first whatever their sign.";
const PCTILE_HEAD = PCTILE_DEF + " 50 = median move for this name; under 1 or over 99 is printed to two decimals.";

const INDEX_GROUP_MEMBERS: Record<string, string> = {
  broad: "SPY, QQQ, DIA, IWM, MDY, VTI",
  style: "VTV (value), VUG (growth)",
  sector: "XLK, XLF, XLE, XLV, XLI, XLY, XLP, XLU, XLB, XLC, XLRE",
  reit: "VNQ, IYR, SCHH, RWR, REM, MORT",
  sub_industry: "SMH, SOXX, KRE, KBE, ITB, XHB",
  intl: "EFA, EEM",
  rates_bonds: "TLT, IEF, SHY, TIP, LQD, HYG, ^TNX (10Y yield)",
  commodities: "GLD, SLV, USO, UNG, DBA",
  vol_crypto: "^VIX, VXX, BTC-USD, ETH-USD",
};
const INDEX_GROUP_NAMES: Record<string, string> = {
  broad: "Broad Market", style: "Style", sector: "S&P Sectors", reit: "REIT Benchmarks", sub_industry: "Sub-Industry",
  intl: "International", rates_bonds: "Rates & Bonds", commodities: "Commodities", vol_crypto: "Vol & Crypto",
};
const indexGroupHints = (): HintCatalog => Object.fromEntries(Object.keys(INDEX_GROUP_MEMBERS).map((g) => [
  `btn-index-group-${g}`,
  {
    does: `Show or hide the ${INDEX_GROUP_NAMES[g]} benchmarks: ${INDEX_GROUP_MEMBERS[g]}.`,
    read: "Active groups get a chip row here, highlighted rows at the top of the Live table, and (Earnings) feed the SPY / VNQ / Stock − SPY columns when Broad / REITs are on.",
    note: "Benchmark σ is always computed on daily closes from the alert price store, whatever the FREQ setting.",
  },
]));

export const SIGMA_TAB_HINTS: HintCatalog = {
  // ── Mode ──────────────────────────────────────────────────────────────────
  "sigma-mode-live": {
    does: "Score every name's move right now: ln(last ÷ previous close) from FMP's live quote, divided by its trailing σ per bar (× √N for a longer horizon).",
    read: "Only this mode has live quotes, the Past-moves columns and the study flask. Added symbols and A/B pairs get rows too.",
    note: QUOTES_NOTE + " " + LIVE_UNFINISHED,
  },
  "sigma-mode-earnings": {
    does: "One row per earnings print in the lookback: the reaction-day move ln(close on the reaction day ÷ close the day before) in σ units, with σ measured over the lookback that ENDS the day before the print.",
    read: "Reaction day = the first trading day on or after the ticker's stored earnings date; a longer horizon ends N trading days later. Bars are forced to daily. Added symbols and pairs are not shown (no earnings dates).",
    note: "Dates come from the ticker's stored events calendar; a date that falls on a weekend or holiday rolls forward to the next session (the date cell's hover shows both).",
  },
  "sigma-mode-period": {
    does: "Trailing-window move from stored closes only: ln(last stored close ÷ close W bars earlier) divided by σ per bar × √W. No live quotes.",
    read: "Pick W with the Window buttons (the Horizon buttons hide: W replaces N). The last close is the latest stored bar — extended past the workbook from the alert price store, and the forming week / month under W / M.",
    note: BARS_NOTE,
  },

  // ── Period window ─────────────────────────────────────────────────────────
  "sigma-window-label": {
    does: "Trailing window W for the Period move, in bars of the chosen frequency: σ-move = ln(close_t ÷ close_t−W) ÷ (σ × √W).",
    read: "The percentile ranks that W-bar return among the rolling W-bar returns inside the σ lookback.",
  },
  "sigma-window-Daily": {
    does: "W = 1 bar: the last stored close against the one before it.",
    note: "Stored closes, not today's live print — on daily bars that is yesterday vs the day before once the day's close has been stored.",
  },
  "sigma-window-Weekly": { does: "W = 5 bars: one trading week on daily bars (5 weeks under W, 5 months under M)." },
  "sigma-window-Monthly": { does: "W = 21 bars: about one calendar month on daily bars." },
  "sigma-window-2mo": { does: "W = 42 bars: about two months on daily bars." },
  "sigma-window-3mo": { does: "W = 63 bars: about one quarter on daily bars." },
  "sigma-window-custom": {
    does: "Type any window of 1 or more bars; the denominator scales by √W and the percentile re-ranks against rolling W-bar returns.",
    note: "The box is blank while a preset is selected. Windows longer than the loaded history leave the row empty.",
  },

  // ── Earnings lookback (years of prints) ───────────────────────────────────
  "btn-lookback": {
    does: "Keep prints dated on or after 1 January of (this year − N years), then recompute.",
    read: "So 1Y reaches back to last New Year, not a rolling 12 months; 5Y is the default.",
    note: "Each print needs at least lookback + horizon + 5 (minimum 90) stored closes; older prints with thinner history are dropped.",
  },
  "btn-lookback-All": {
    does: "Keep every stored earnings date for every ticker, then recompute.",
    note: "Each print still needs lookback + horizon + 5 (minimum 90) stored closes before it; the earliest prints in a series are dropped.",
  },

  // ── Bar frequency ─────────────────────────────────────────────────────────
  "sigma-freq-label": {
    does: "Bar frequency for σ, moves and distributions. The σ lookback, horizon and window are counted in bars of this frequency.",
    note: "Earnings mode studies the daily reaction and forces Daily. Benchmark (index) rows always use daily bars.",
  },
  "sigma-freq-daily": { does: "Daily closes (default). HV annualizes by √252; the Past-moves columns need this setting." },
  "sigma-freq-weekly": {
    does: "Collapse history to one close per ISO week — the current, unfinished week last — and compute σ, horizon and percentile on those bars. HV annualizes by √52.",
    note: "Live mode still divides today's 1-bar move (last vs yesterday's close) by the WEEKLY σ, so live σ-moves read small; use Horizon ≥ 5 for a true multi-week move. Past-moves hide (daily only). Index rows stay daily.",
  },
  "sigma-freq-monthly": {
    does: "Collapse history to one close per calendar month — the current, unfinished month last — and compute σ, horizon and percentile on those bars. HV annualizes by √12.",
    note: "A 90-bar lookback is 7.5 years of monthly closes; names with shorter history return no σ. Live σ-moves read small (today's move ÷ a monthly σ). Past-moves hide. Index rows stay daily.",
  },

  // ── σ lookback ────────────────────────────────────────────────────────────
  "sigma-lookback-label": {
    does: "Trailing σ lookback in bars: the window of 1-bar log returns behind RV σ, EWMA σ and the percentile distribution.",
    read: RV_DEF,
  },
  "btn-sigma-lookback": {
    does: "Set the trailing σ window: 30d / 60d / 90d / 180d / 1Y / 2Y = 30 / 60 / 90 / 180 / 252 / 504 bars of the chosen frequency (so 1Y is 252 WEEKLY bars under W).",
    read: "Shorter: σ follows the latest regime and the percentile has few observations to rank against. Longer: steadier σ, more history. Default 90.",
    note: "Changing it reloads history and re-pulls quotes. In Earnings mode the window ends the day before each print.",
  },

  // ── Horizon ───────────────────────────────────────────────────────────────
  "sigma-horizon-label": {
    does: "Return horizon N in bars: the move is measured over the last N bars and the σ denominator scales by √N.",
    read: "Hidden in Period mode, where the Window plays this role.",
  },
  "btn-horizon": {
    does: "Measure the move over N bars instead of 1. Live: ln(last ÷ stored close N bars back). Earnings: the close N−1 sessions after the reaction day vs the close before it. Denominator: σ × √N.",
    read: "The percentile then ranks the N-bar return among rolling N-bar sums inside the σ lookback, so the ranking set shrinks by N−1.",
    note: "1d / 5d / 10d / 21d are labelled in days but count bars of the chosen frequency.",
  },

  // ── Status ────────────────────────────────────────────────────────────────
  "sigma-status-market": {
    does: "Market state sent with the quotes, worked out from the exchange's session hours (REGULAR pulses green; PRE / POST / CLOSED amber).",
    note: "While REGULAR, every live σ-move is a partial-day number.",
  },
  "sigma-status-quotes": {
    does: "Clock time of the last successful live-quote batch.",
    note: QUOTES_NOTE,
  },
  "sigma-status-count": {
    does: "Tickers passing the classification, geo and basket filters out of the rows loaded (Earnings: prints computed, then filtered ÷ universe tickers).",
    read: "Added symbols and pairs always count as passing — the filters have no classification for them.",
  },

  // ── Search / add ──────────────────────────────────────────────────────────
  "input-ticker-search": {
    does: "Show only rows whose ticker or name contains the text. Several terms separated by spaces or commas match ANY of them.",
    read: "Applies in all three modes and feeds the cross-section histogram and the CSV; the stat chips ignore it in Live and Earnings.",
  },
  "btn-clear-ticker-search": { does: "Clear the search text and show every row again." },
  "input-custom-ticker": {
    does: "Type any symbol and press Enter (or Add) to give it its own row: daily history from the alert price store, quotes in the same live batch, identical σ and Past-moves math.",
    read: "Live and Period only — Earnings needs stored earnings dates. Added names bypass the classification filters and are remembered in this browser.",
  },
  "btn-add-custom-ticker": {
    does: "Add the typed symbol as a row (uppercased; a duplicate is ignored). History is fetched on the fly; an unknown symbol shows an error chip and no row.",
  },
  "btn-remove-custom": { does: "Remove this added symbol and drop its cached history." },
  // The Pair trigger (AddPairControl, testid sigma-pair-open) is hinted by the shared-widgets catalog.

  // ── Actions ───────────────────────────────────────────────────────────────
  "refresh-quotes": {
    does: "Re-pull live quotes for every row — pair legs included — in one POST /api/quotes/live batch and recompute $ / % change, σ-moves and percentiles.",
    note: QUOTES_NOTE + " Disabled while history or quotes are loading.",
  },
  "reload-earnings": {
    does: "Recompute every print: refetch each ticker's close series and earnings dates (8 tickers at a time) and rebuild the table and the benchmark averages.",
    note: "Runs by itself when the mode, lookback years, universe or index groups change.",
  },
  "export-csv": {
    does: "Download the rows currently shown (after search, page filters and column filters) as CSV with the σ inputs: per-bar and annualized RV σ, EWMA σ, both σ-moves, percentile and its sample size, HV window. Earnings adds earnings / reaction / prior dates.",
    read: "A comment header records the mode, σ lookback, horizon or window, bar frequency and — in Live — the quote fetch time and market state.",
  },

  // ── Stat chips ────────────────────────────────────────────────────────────
  "sigma-stat-ge1": {
    does: "Rows whose move is at least 1 std dev (σ) in either direction, out of every row that has a σ-move.",
    read: "Live and Earnings count ALL loaded rows / prints, ignoring the page filters; Period counts filtered rows only. Under a normal curve ~32 % of days clear 1σ — a far higher share means a broad move.",
  },
  "sigma-stat-ge2": {
    does: "Rows whose move is at least 2 std dev (σ) in either direction, out of every row that has a σ-move.",
    read: "~4.6 % of days under a normal curve. Same counting scope as the 1 std dev chip.",
  },
  "sigma-stat-ge3": {
    does: "Rows whose move is at least 3 std dev (σ) in either direction, out of every row that has a σ-move.",
    read: "~0.3 % of days under a normal curve; several in one session is a tail event for the universe. Same counting scope as the 1 std dev chip.",
  },
  "sigma-stat-up": { does: "Rows with a positive σ-move. Up + down can fall short of the total: exactly-flat rows count for neither." },
  "sigma-stat-down": { does: "Rows with a negative σ-move. Up + down can fall short of the total: exactly-flat rows count for neither." },
  "sigma-stat-avg-abs": {
    does: "Mean |σ-move| across every print in the table: how big a typical earnings reaction is, in σ units, for this universe and lookback.",
    read: "Compare with the Index avg |σ| chips: SPY ≈ 1σ on the same dates means the prints landed on wild market days too.",
  },

  // ── Index banner ──────────────────────────────────────────────────────────
  "sigma-index-label": {
    does: "Benchmark ETFs and indices on the same σ definition, in groups. Live: today's σ-move per benchmark. Earnings: each benchmark's average |σ| and share ≥ 1σ across the universe's reaction dates.",
    note: "Benchmark σ is always computed on daily closes from the alert price store with the σ lookback and horizon above, whatever the FREQ setting.",
  },
  ...indexGroupHints(),
  "btn-hide-indices": { does: "Hide the benchmark banner, the benchmark rows at the top of the Live table and the SPY / VNQ / Stock − SPY columns in Earnings mode." },
  "btn-show-indices": { does: "Bring back the benchmark banner, the Live-table benchmark rows and the Earnings SPY / VNQ / Stock − SPY columns." },

  // ── Distributions ─────────────────────────────────────────────────────────
  "sigma-dist-toggle": {
    does: "Show or hide two histograms of σ-moves on a −4σ…+4σ axis (40 bins, tails clamped): the cross-section of the rows currently shown, and the selected ticker's own history.",
  },
  "sigma-dist-lb-label": {
    does: "Lookback for the per-ticker histogram only — independent of the σ lookback. The σ that scales those bars is measured over this same window.",
  },
  "sigma-dist-lb": {
    does: "Use the last 6mo / 1Y / 2Y / 5Y = 126 / 252 / 504 / 1260 bars for the selected ticker's distribution.",
    note: "A longer pick than the σ lookback reloads more history (and re-pulls quotes); default 1Y.",
  },
  "sigma-dist-lb-custom": { does: "Any lookback of 20 or more bars for the per-ticker histogram. Blank while a preset is selected." },
  "sigma-dist-xsection": {
    does: "Distribution of the current σ-move across the rows shown in the active mode (page and column filters applied): how broad today's — or the window's, or the prints' — move is.",
    read: "A hump far from 0 is a market or sector day; a wide, centred spread is idiosyncratic noise.",
  },
  "sigma-dist-ticker": {
    does: "Click any ticker row in the table to plot that name's own σ-move history here: every rolling window-move in the Dist LB, scaled by the σ measured over that same lookback, with a marker at the current move.",
    read: "Window = the horizon N in Live, the Period window in Period, 1 day in Earnings. The selected row is tinted amber; the selection persists across modes.",
  },

  // ── Live table headers ────────────────────────────────────────────────────
  "sigma-live-head-ticker": { does: "The symbol: a workbook ticker, an added symbol or an A/B pair (the ratio of the two). Benchmark rows stay pinned above when sorted." },
  "sigma-live-head-name": { does: "Company name from the workbook (hover a cell for the full text). Filter only — not sortable." },
  "sigma-live-head-last": { does: "Live last price from FMP's quote; pairs show lastA ÷ lastB. Dashes until the first quote batch lands." },
  "sigma-live-head-prev": { does: "The quote's previous close — the base of today's 1-bar move. Filter only." },
  "sigma-live-head-dollar": { does: "Last − previous close, in price units." },
  "sigma-live-head-pct": { does: "(Last − previous close) ÷ previous close: the simple % version of the move the σ columns rescale." },
  "sigma-live-head-hv": { does: HV_HEAD },
  "sigma-live-head-ewma-hv": { does: EWMA_HEAD },
  "sigma-live-head-sigma": { does: "σ-move = ln(last ÷ previous close) ÷ (RV σ per bar × √N). " + SIGMA_DEF, note: LIVE_UNFINISHED },
  "sigma-live-head-sigma-ewma": { does: "The same move divided by the EWMA σ instead. Reads lower than the RV column when volatility has just picked up, higher when it has calmed." },
  "sigma-live-head-abs": { does: ABS_HEAD },
  "sigma-live-head-pctile": { does: PCTILE_HEAD },
  "sigma-live-head-study": { does: "Flask per row: open the Event Study pre-set to this move (band, direction, σ window)." },

  // ── Period table headers ──────────────────────────────────────────────────
  "sigma-period-head-ticker": { does: "The symbol: a workbook ticker, an added symbol or an A/B pair (the ratio of the two)." },
  "sigma-period-head-name": { does: "Company name from the workbook (hover a cell for the full text). Filter only — not sortable." },
  "sigma-period-head-last": { does: "Latest stored close — historical, not live. Under W / M it is the forming week's / month's latest close." },
  "sigma-period-head-ago": { does: "The stored close W bars before the last one — the start of the window. W counts bars of the chosen frequency, so under W / M it is W weeks / months ago. Filter only." },
  "sigma-period-head-dollar": { does: "Last close − close W bars ago, in price units." },
  "sigma-period-head-pct": { does: "Simple return over the W-bar window: exp(log return) − 1." },
  "sigma-period-head-hv": { does: HV_HEAD },
  "sigma-period-head-ewma-hv": { does: EWMA_HEAD },
  "sigma-period-head-sigma": { does: "σ-move = ln(close_t ÷ close_t−W) ÷ (RV σ per bar × √W). " + SIGMA_DEF },
  "sigma-period-head-sigma-ewma": { does: "The same W-bar move divided by the EWMA σ × √W instead." },
  "sigma-period-head-abs": { does: ABS_HEAD },
  "sigma-period-head-pctile": { does: "Where this W-bar log return ranks among the rolling W-bar returns inside the σ lookback (ties count half), 0–100. 50 = a median window for this name." },

  // ── Earnings table headers ────────────────────────────────────────────────
  "sigma-earnings-head-date": { does: "Stored earnings date, oldest or newest first. Hover a cell to see the reaction day when it differs (a date on a non-trading day rolls forward)." },
  "sigma-earnings-head-ticker": { does: "The symbol. A name has one row per print in the lookback." },
  "sigma-earnings-head-name": { does: "Company name from the workbook. Filter only — not sortable." },
  "sigma-earnings-head-close": { does: "Close on the reaction day — or N−1 sessions later when the horizon is longer than 1." },
  "sigma-earnings-head-prior": { does: "Close the trading day before the reaction day: the base of the move and the last day of the σ window. Filter only." },
  "sigma-earnings-head-dollar": { does: "Close − prior close, in price units." },
  "sigma-earnings-head-pct": { does: "(Close − prior close) ÷ prior close: the simple % reaction." },
  "sigma-earnings-head-hv": { does: "RV σ over the σ lookback ENDING the day before the print, annualized by √252 — the volatility the market priced going into the print. Hover a cell for the per-bar σ and the window's last date." },
  "sigma-earnings-head-ewma-hv": { does: "EWMA σ (λ 0.94) over the same pre-print window, annualized by √252." },
  "sigma-earnings-head-sigma": { does: "σ-move = ln(close ÷ prior close) ÷ (pre-print RV σ × √N). " + SIGMA_DEF },
  "sigma-earnings-head-sigma-ewma": { does: "The same reaction divided by the pre-print EWMA σ instead." },
  "sigma-earnings-head-abs": { does: ABS_HEAD },
  "sigma-earnings-head-pctile": { does: "Where the reaction ranks among the rolling N-day returns inside the pre-print lookback (ties count half), 0–100. Near 0 or 100 = the biggest move of the window." },
  "sigma-earnings-head-spy": { does: "SPY's own σ-move on the same reaction date (daily bars, same σ lookback and horizon) — market context for the print.", note: "Needs the Broad benchmark group on; otherwise dashes." },
  "sigma-earnings-head-vnq": { does: "VNQ's σ-move on the same reaction date — REIT-sector context.", note: "Needs the REITs benchmark group on; otherwise dashes." },
  "sigma-earnings-head-delta-spy": { does: "Stock σ-move − SPY σ-move on the reaction date: the idiosyncratic part. Positive = the stock moved more than the market in σ terms (or against it)." },
  // ── Metric run (docs/metric-expansion-plan.md §3.6) ─────────────────────────
  "sigma-metric": {
    does: "Run the Sigma tab on any metric instead of price: a multiple (P/FFO, EV/EBITDA), a yield or cap rate, an estimate, short interest. σ is the σ of that metric's change; Live, Period, Earnings and Past moves all follow it.",
    read: "Price is the default. Multiples use the log change (like price); yields and other percent metrics use the level change in bp, so vol is annualised bp vol (the toggle next to the picker overrides it). On a metric, Live is the latest stored value vs the bar before (no live quotes) and Earnings shows how far the metric moved on each print. A rise reads Cheapening / Richening on valuation metrics (green on the cheapening side) and Rising / Falling otherwise.",
    note: "σ needs real moves: a series that updates quarterly or less often, or has fewer than 60 non-zero changes in the σ lookback, shows \"—\" with the reason (try a longer lookback). Names outside the workbook (added tickers, pairs, group names) have price only and show \"no <metric>\". SPY / VNQ and the index rows stay on price, and the Study flask is price only.",
  },
  "sigma-metric-summary": { does: "What the table measures on this metric run: the metric, how its change is measured and what an up / down move is called." },
  "sigma-metric-gate": {
    does: "Names whose σ cannot be measured on this metric: no series for it (price-only names), or a series too step-held for σ in the lookback (quarterly updates, or fewer than 60 non-zero changes).",
    read: "Their σ cells read \"—\" with a short reason; hover the cell for the full one.",
  },
};

export const SIGMA_TAB_EXPLAINERS: ExplainerCatalog = {
  "sigma-mode": {
    title: "Live / Earnings days / Period — what a row's σ-move means",
    intro: SIGMA_DEF + "\n" + RV_DEF,
    rows: [
      { label: "Live (today)", does: "ln(live last ÷ the quote's previous close) ÷ (σ per bar × √N). Horizon N > 1 uses the stored close N bars back. Quotes from FMP; no auto-refresh timer.", reads: "How unusual today is for this name, so far." },
      { label: "Earnings days", does: "One row per stored earnings date in the lookback. Reaction day = first trading day on or after the date; move = ln(close on day N−1 after it ÷ close the day before) with σ measured over the lookback ending the day BEFORE the print. Daily bars forced.", reads: "How violent each print was relative to the vol going in." },
      { label: "Period", does: "ln(last stored close ÷ close W bars earlier) ÷ (σ × √W) from stored closes only — no live quotes. W from the Window buttons.", reads: "Is the trailing week / month / quarter a big move for this name?" },
      { label: "Percentile", does: PCTILE_DEF, reads: "50 = median; under 1 or over 99 = the window's extreme." },
      { label: "W / M bars", does: BARS_NOTE + " Live still divides today's 1-bar move by the weekly / monthly σ.", reads: "Live σ-moves read small under W / M; Period and Horizon ≥ 5 are the honest multi-week reads." },
    ],
    finding: "σ today is live and unfinished; the Past-moves analogs and the study are close-to-close, so read a live σ as 'if it closes here'.",
    more: "docs/sigma-analogs-plan.md §0",
  },
  "sigma-lookback": {
    title: "σ, lookback, horizon and percentile",
    rows: [
      { label: "RV σ", does: "Sample standard deviation of the 1-bar log returns inside the σ lookback (needs at least 5 returns; otherwise the row has no σ).", reads: "The name's typical bar, equal-weighted over the window." },
      { label: "EWMA σ", does: "√ of a λ 0.94 variance recursion over the same returns, seeded with the plain variance of the first 5–20 of them. No mean subtraction.", reads: "Recent bars weigh more: tighter after calm stretches, bigger right after a shock." },
      { label: "σ lookback", does: "30d…2Y = 30…504 bars of the chosen frequency. Also the sample the percentile ranks against. Default 90.", reads: "Shorter = reactive σ, thin percentile; longer = steadier σ." },
      { label: "Horizon √N", does: "Move over N bars; denominator σ × √N (independent-bar scaling). The percentile then ranks N-bar rolling sums, so the sample shrinks by N−1.", reads: "A 5-bar 2σ move is rarer than five 1σ bars." },
      { label: "Realised vol (ann.)", does: "σ per bar × √252 (daily), √52 (weekly) or √12 (monthly). Benchmark rows always √252 on daily closes.", reads: "The familiar annualized-vol number." },
      { label: "Percentile", does: PCTILE_DEF, reads: "Where this move sits in the name's own recent history." },
    ],
    finding: "Sigma-tab σ-move = log return ÷ σ with no mean subtraction; the Past-moves detector uses (r − μ) ÷ σ. On daily REIT returns μ ≈ 0, so the two agree to the first decimal.",
    more: "docs/sigma-analogs-plan.md §0",
  },
  "sigma-index": {
    title: "Index σ groups — benchmark context on the same σ definition",
    intro: "Each chip is a benchmark on the same math as the universe: daily closes from the alert price store, the σ lookback and horizon above. Live: today's σ-move. Earnings: average |σ| across the universe's reaction dates and the share of those dates at or above 1σ.",
    rows: Object.keys(INDEX_GROUP_MEMBERS).map((g) => ({ label: INDEX_GROUP_NAMES[g], does: INDEX_GROUP_MEMBERS[g], reads: g === "broad" ? "SPY also feeds the Earnings \"SPY move in σ\" and \"Stock − SPY (σ)\" columns." : g === "reit" ? "VNQ also feeds the Earnings \"VNQ move in σ\" column." : g === "rates_bonds" ? "^TNX is a yield level, so its σ-move is a move in yield, not price." : undefined })),
    finding: "Benchmark rows ignore the FREQ setting (always daily bars, √252), so under W / M they are not on the same bar basis as the universe rows. Default groups: Broad, REITs, Rates.",
  },
};

registerHints(SIGMA_TAB_HINTS, SIGMA_TAB_EXPLAINERS, HINT_PAGE);
