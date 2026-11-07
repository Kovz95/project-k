// Analogs control hints (docs/indicator-analogs-plan.md). Keyed by data-testid;
// per-condition testids are keyed by their base.
import { registerHints, type ExplainerCatalog, type HintCatalog, type HintPageSpec } from "./types";

export const HINT_PAGE: HintPageSpec = {
  routes: ["analogs", "setups"],
  name: "Analogs", prefix: "analogs", files: ["client/src/pages/Analogs.tsx", "client/src/components/AnalogPeers.tsx", "client/src/components/AnalogRegime.tsx"],
  // The stock picker and saved setups carry their own shared hints.
  exempt: ["analogs-ticker"],
};

export const ANALOGS_HINTS: HintCatalog = {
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
  },
  "analogs-freq": { does: "Bar size for the indicators and returns. Weekly and monthly use completed bars." },
  "analogs-asof": {
    does: "Pretend it's this date: readings are taken then, and nothing later is used.",
    note: "Leave it blank for the latest close.",
  },
  "analogs-bench": {
    does: "Measure returns relative to this symbol, such as SPY or VNQ. Blank shows plain returns.",
  },
  "analogs-add": {
    does: "Add an indicator, a macro series or a workbook metric. Each one is matched on its own and as part of the combination.",
    note: "Macro figures count only from the date they would have been public.",
  },
  "analogs-run": { does: "Find past matches and test them." },
  "analogs-cancel": { does: "Stop this run." },
  "analogs-horizon": { does: "Show the plain-English reading, detail table and outcome chart at this horizon." },
  "analogs-open-charts": { does: "Open this stock on Charts with every matching date marked." },
  "analogs-cond-param": { does: "This indicator's setting. Today's reading updates as you change it." },
  "analogs-cond-macro": { does: "Which macro series to match, such as the 10-year yield or VIX." },
  "analogs-cond-metric": {
    does: "Which workbook metric to match: valuation, estimates, short interest, ratings and so on.",
    note: "Only the stock itself has these, so a peer run leaves this out.",
  },
  "analogs-cond-mode": {
    does: "How close a past date must be to count.",
    note: "Exact rarely matches, because indicators are seldom identical twice. Percentile compares each date with its own earlier history.",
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
      { label: "Random did this well", does: "How often the same number of random dates did as well.", reads: "Lower is better. Around 50% means no edge." },
      { label: "After all tests", does: "The same figure, allowing for everything checked in the run.", reads: "Testing many things always finds something by luck." },
      { label: "Regime split", does: "The same episodes divided by a macro regime known on each one's first bar.", reads: "Compare each regime's 'vs ordinary', not its raw return." },
      { label: "Walk-forward", does: "At each episode, did the earlier ones call its direction?", reads: "Uses only what was known then." },
    ],
    more: "docs/indicator-analogs-plan.md",
  },
};

registerHints(ANALOGS_HINTS, ANALOGS_EXPLAINERS, HINT_PAGE);
