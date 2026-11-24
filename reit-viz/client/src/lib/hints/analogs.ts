// Analogs control hints (docs/indicator-analogs-plan.md). Keyed by data-testid;
// per-condition testids are keyed by their base.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["analogs", "setups"],
  name: "Analogs", prefix: "analogs", files: ["client/src/pages/Analogs.tsx", "client/src/components/AnalogPeers.tsx", "client/src/components/AnalogRegime.tsx", "client/src/components/AnalogRank.tsx"],
  // The stock picker and saved setups carry their own shared hints.
  exempt: ["analogs-ticker"],
};

export const ANALOGS_HINTS: HintCatalog = {
  // ── Rank the group (lib/analogRank) ──
  "analogs-rank-own": { does: "Rank the anchor stock's own subindustry." },
  "analogs-rank-by": {
    does: "What orders the list, at the horizon picked above: edge vs normal (mean after its matches minus its every-day mean), median or mean after, hit rate, or the t-stat.",
    read: "Edge vs normal is the default: it asks whether looking like this today has meant a better-than-usual stretch for THIS stock, not just a stock that always goes up.",
  },
  "analogs-rank-min": { does: "Names with fewer finished past matches than this at the horizon are listed at the bottom, unranked." },
  "analogs-rank-run": {
    does: "Run the page's conditions on every name in the group, each matched around its own readings today, and rank them by what followed.",
    note: "Macro and workbook-metric conditions are left out here; each name would need its own feed.",
  },
  "analogs-rank-cancel": { does: "Stop the run." },
  "analogs-rank-study": { does: "Open this name's full analog study at the top of the page." },
  "analogs-rank-weekly": { does: "Send the ranked names (best first) to Weekly Ranks as a new list." },
  "analogs-rank-wall": { does: "Make a chart wall of the 12 best-ranked names." },
  "analogs-rank-csv": { does: "Download the table, unranked names included." },
  "analogs-rank-val-years": { does: "How many years of month-end rebalances the walk-forward covers." },
  "analogs-rank-val-run": {
    does: "Rebuild the ranking at each past month-end from the prices up to that date, and measure it against the next horizon's returns (IC, t, top-minus-bottom fifth).",
    read: "The drift row ranks by each name's ordinary-day return instead; if the analog score doesn't beat it, the analogs add nothing over momentum.",
  },
  "analogs-regime-series": {
    does: "Pick a macro series to split the results, and any peer run, into two regimes, or Off. Each regime is judged against ordinary days in that same regime.",
  },
  "analogs-regime-mode": {
    does: "How to divide the dates: the series rising or falling, high or low against its own past, or above or below a level you set.",
  },
  "analogs-regime-months": {
    does: "The window for rising or falling. Dates where the series didn't change count in neither regime.",
  },
  "analogs-regime-level": {
    does: "The line between the two regimes, in the series' own units. For example 20 on the VIX, or 0 on the yield curve.",
  },
  "analogs-pair": {
    does: "Enter a second stock to run everything on the ratio, so returns are the first stock against the second.",
    note: "Alerts work on the ratio too, and Across peers and Rank the group then run on other pairs.",
  },
  "analogs-peers-pairs": {
    does: "Which pairs count as this pair's peers: every group name over your second leg, your first leg over every group name, or every pair in the group. Your own pair is left out.",
    read: "The ranges stay this pair's, so a peer pair matches at the same readings, not at its own today.",
  },
  "analogs-rank-pairs": {
    does: "Which pairs to rank: every group name over your second leg, your first leg over every group name (which hedge for it), or every pair in the group.",
    read: "Every pair in the group lists each pair one way up only: the bottom of the list is the best the other way up.",
    note: "Each leg's prices load once, the way the study above loads them, so your own pair's row matches the study.",
  },
  "analogs-rsi-deciles": {
    does: "Set the conditions to weekly RSI 14 and daily RSI 14, each matched on the decile of its own history it's in today.",
    read: "Answers \"weekly RSI is in decile 2 and daily RSI is in decile 8: what happened next?\" for this stock or pair. Daily bars only.",
  },
  "analogs-freq": { does: "Bar size for the indicators and returns. Weekly and monthly use completed bars." },
  "analogs-asof": {
    does: "Pretend it's this date: readings are taken then, and nothing later is used.",
    note: "Leave it blank for the latest close.",
  },
  "analogs-bench": {
    does: "Measure returns relative to this symbol, such as SPY or VNQ. Blank shows plain returns.",
    note: "Off when the outcome is a metric.",
  },
  "analogs-outcome": {
    does: "What the forward statistics measure: the stock's price return (default) or a workbook metric's change after each match, e.g. what P/FFO FY2 did after setups like today's.",
    read: "On a metric every forward column (median, average, % up, vs normal, worst drop / best rise, luck odds, the path and the histogram) is that metric's change in its own unit: % for multiples, bp for yields (4.00% → 4.40% = +40bp), own units for series that can go below zero; the toggle overrides it. \"Vs normal\" compares with the metric's own every-day change. The metric is read as of each date, never ahead.",
    note: "Conditions are unchanged. Compare with is off on a metric; peers outside the workbook have no metric and are left out; a ratio (pair) run stays on the ratio. Quarterly series are refused.",
  },
  "analogs-add": {
    does: "Add an indicator, a macro series or a workbook metric. Each one is matched on its own and as part of the combination.",
    note: "Macro figures count only from the date they would have been public.",
  },
  "analogs-run": { does: "Find past matches and test them." },
  "analogs-cancel": { does: "Stop this run." },
  "analogs-horizon": {
    does: "Median forward return over this horizon after each row's episodes; the small number is the episodes counted there.",
    read: "Click to show the plain-English reading, detail table and outcome chart at this horizon.",
  },
  "analogs-open-charts": { does: "Open this stock on Charts with every matching date marked." },
  "analogs-cond-param": { does: "This indicator's setting. Today's reading updates as you change it." },
  "analogs-cond-macro": { does: "Which macro series to match, such as the 10-year yield or VIX." },
  "analogs-cond-metric": {
    does: "Which workbook metric to match: valuation, estimates, short interest, ratings and so on.",
    note: "Only the stock itself has these, so a peer run leaves this out.",
  },
  "analogs-cond-mode": {
    does: "How close a past date must be to count.",
    note: "Exact rarely matches, because indicators are seldom identical twice. Percentile compares each date with its own earlier history. Same decile matches dates in the same tenth of that history as today (10th–20th percentile = decile 2).",
  },
  "analogs-cond-tf": {
    does: "Read this indicator on weekly or monthly bars instead of the page's bars, e.g. weekly RSI next to daily RSI.",
    read: "\"Last completed\": each day carries the last finished week's (or month's) value, counted from the next trading day, so on a Friday close it's still the week before. \"Incl. Friday's close\" also counts the week on its own last close (month-end close for monthly), so a Friday reading includes that week. Neither ever uses an unfinished week.",
    note: "Weekly and monthly bars are built like the Charts W and M bars. On a pair they're the ratio's own weekly bars. With Friday's close, a holiday-shortened week counts on its last trading day (e.g. the Thursday before Good Friday) once the next bar is in.",
  },
  "analogs-cond-width": { does: "How far from today's reading still counts as a match." },
  "analogs-cond-lo": { does: "Lowest reading that counts. Blank means no lower limit." },
  "analogs-cond-hi": { does: "Highest reading that counts. Blank means no upper limit." },
  "analogs-cond-direction": {
    does: "Also require the indicator to be rising or falling over the last 5 bars.",
    read: "RSI at 41 and rising can behave differently from RSI at 41 and falling.",
  },
  "analogs-cond-remove": { does: "Remove this indicator." },
  "analogs-peers-own": { does: "Pick this stock's own sub-industry as the peer group." },
  "analogs-peers-run": {
    does: "Test these match ranges on every name in the group, using each name's own history.",
    note: "The ranges come from the stock above, so a peer matches at the same readings, not at its own today.",
  },
  "analogs-peers-cancel": { does: "Stop this run." },
};

export const ANALOGS_EXPLAINERS: ExplainerCatalog = {
  "analogs-how": {
    title: "How Analogs works",
    intro: "It takes today's indicator readings, finds past dates that matched, and shows what the stock did next.",
    rows: [
      { label: "Episodes", does: "A run of matching days counts once, at its first day.", reads: "Six days in a row near RSI 41 is one event, not six." },
      { label: "Windows", does: "Episodes are spaced so their return windows never overlap.", reads: "That's why the count falls as the horizon lengthens." },
      { label: "Normal", does: "The stock on every day over the same years.", reads: "A result only matters if it beats this." },
      { label: "Luck odds", does: "How often the same number of random dates did as well.", reads: "Lower is better. Around 50% means no edge." },
      { label: "Luck odds (adj. for N tests)", does: "The same figure, allowing for everything checked in the run.", reads: "Testing many things always finds something by luck." },
      { label: "Regime split", does: "The same episodes divided by a macro regime known on each one's first bar.", reads: "Compare each regime's 'vs normal in regime', not its raw return." },
      { label: "Called right (walk-fwd)", does: "At each episode, did the earlier ones call its direction?", reads: "Uses only what was known then." },
    ],
    more: "docs/indicator-analogs-plan.md",
  },
};

registerHints(ANALOGS_HINTS, ANALOGS_EXPLAINERS, HINT_PAGE);
