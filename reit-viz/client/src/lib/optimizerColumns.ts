// Optimizer-family column catalog (docs/plain-english-headers-plan.md §F0, P1.2).
// ONE source for the header text + hover definition of the columns the 12
// optimizer pages, the Evaluator panel and the Universe-ranking panel share:
// Hit target vs In band (replaces the Hit/Band ternary copied into 6 pages),
// Avg fwd, Profit factor, Signals (n), Rank score, the window-table columns…
//
// Rules (lib/columns/types.ts): `key` is a catalog id only — pages keep their
// own persisted sort/filter keys and testids. CSV headers are NOT driven from
// here (CSV policy §1.5: machine headers stay as they are).
//
// Imports are relative so scripts/test-hints.ts (tsx, no path aliases) can
// load hint modules that import this file.
import { catalogIndex, filterLabelOf, headerOf, helpOf, type ColumnDef } from "./columns/types";
import { G, GH } from "./columns/glossary";
import type { Hint } from "./hints/types";

/** What "Score" is on the page (read from the page code — they differ). */
export type OptScoreKind =
  /** forwardReturns.computeCompositeScore, 0–100. */
  | "composite"
  /** pickBestByRankMode: 0.6 × composite + 0.4 × mean hit rate (as %), 0–100 like the composite. */
  | "blend"
  /** Z-Score: mean of the buy / sell (and reversion) composites, 0–100. */
  | "zscore";

export interface OptColCtx {
  /** Horizon label ("3M"); omit when the row or a section names it. */
  h?: string;
  /** Band mode: hit = return entered the [min, max] band. */
  band?: boolean;
  score?: OptScoreKind;
  /** Bar unit word for counts at the run frequency ("bars" default). */
  bars?: string;
  /** Plural noun for what the row's signals came from ("config", "combo", "setup"). */
  what?: string;
}

const HZ_DAYS: Record<string, number> = { "1W": 5, "2W": 10, "1M": 21, "2M": 42, "3M": 63, "6M": 126, "1Y": 252 };
const hzWithin = (h?: string) => (h ? (HZ_DAYS[h] ? `within ${h} (${HZ_DAYS[h]} bars)` : `within ${h}`) : "within the horizon");
const hzAt = (h?: string) => (h ? (HZ_DAYS[h] ? `${h} (${HZ_DAYS[h]} bars) after the signal` : `${h} after the signal`) : "at the end of the horizon");
const sp = (h?: string) => (h ? ` ${h}` : "");

export const HORIZONS_NOTE =
  "Horizons count bars after the signal bar at the run's frequency: 1W = 5, 2W = 10, 1M = 21, 2M = 42, 3M = 63, 6M = 126. Signals too close to the end of the data have no value at the longer horizons and drop out of those columns.";

export const COMPOSITE_TEXT =
  "Composite 0–100 = 40 % hit rate + 25 % average return (capped at ±20 %) + 15 % profit factor (PF 3 = full marks) + 10 % return/risk + 10 % sample-size factor, each averaged across horizons with 3M and 6M weighted most. Fewer than 20 signals is penalised.";

export function scoreHelp(kind: OptScoreKind = "composite", what = "config"): Hint {
  if (kind === "blend") return {
    does: `Score the page ranks by for the best ${what} on this side: 0.6 × the composite score + 0.4 × the mean hit rate across horizons (as a %), so it runs 0–100 like the composite: a 70 composite with a 60% mean hit rate scores 66.`,
    read: COMPOSITE_TEXT,
    note: "Same scale as the composite, so the two can sit side by side; a score above the composite means the hit rate is above it. Compare scores only within this page.",
  };
  if (kind === "zscore") return {
    does: "Average of the buy-side and sell-side composite scores (0–100) for this z-window, over the sides that fired (plus the reversion rows in Breakout + Reversion mode).",
    read: COMPOSITE_TEXT,
  };
  return { does: `Composite score (0–100) of the best ${what} on this side; the default sort.`, read: COMPOSITE_TEXT };
}

export const OPT_COLUMNS: ColumnDef<OptColCtx>[] = [
  { key: "rank", header: "Rank", help: { does: "Position in the current sort order." } },
  { key: "signalNow", header: "Signal now",
    help: { does: "What the best config says on the last bar of the data. → = it fired on that bar.", read: "Green = bullish, red = bearish." } },
  { key: "side", header: "Long / short",
    help: { does: "Long = bullish signals scored as buys; Short = bearish signals scored as shorts." } },
  { key: "bestConfig", header: "Best config",
    help: (c) => ({ does: `The parameter set that scored highest for this name and side out of every ${c.what ?? "config"} in the sweep.` }) },
  { key: "config", header: "Config", help: { does: "The exact parameter set this row was evaluated with." } },
  { key: "bestSignal", header: "Best signal type",
    help: { does: "The signal category whose forward returns earned the score." } },
  { key: "signals", header: "Signals (n)",
    help: { does: "How many times the config fired, after min-hold spacing: the sample behind every statistic in the row.", note: "Under 20 the score is penalised; under 10 treat it as anecdote." } },
  { key: "hit", header: (c) => (c.band ? G.inBand(c.h) : G.hitTarget(c.h)), unit: "%",
    help: (c) => c.band
      ? { does: `Share of signals whose return path entered the [min, max] target band at any bar ${hzWithin(c.h)}.`, read: "Path-based: entering the band counts even if price later left it.", note: HORIZONS_NOTE }
      : { does: `Share of signals whose return path reached the target at any bar ${hzWithin(c.h)} (best up-move for longs, best down-move for shorts).`, read: GH.hitTarget(c.h).read, note: HORIZONS_NOTE } },
  { key: "win", header: (c) => `Ended up${sp(c.h)} %`, unit: "%",
    help: (c) => ({ does: `Share of signals whose return ${hzAt(c.h)} pointed the trade's way (> 0 for longs, < 0 for shorts); size ignored.`, read: "A hit can still end as a loss (touched the target, then gave it back)." }) },
  { key: "avg", header: (c) => `Avg fwd${sp(c.h)} %`, unit: "%",
    help: (c) => ({ does: `Mean close-to-close return from the signal bar to ${c.h ? `${hzAt(c.h)}` : "the end of the horizon"}.`, read: "Raw sign, not direction-adjusted: a good short shows a negative value." }) },
  { key: "median", header: (c) => `Median fwd${sp(c.h)} %`, unit: "%",
    help: (c) => ({ does: `Median close-to-close return ${hzAt(c.h)}; robust to one or two outsized moves.`, read: "Raw sign: negative is good for shorts." }) },
  { key: "pf", header: (c) => `Profit factor${sp(c.h)}`, unit: "x",
    help: (c) => ({ does: `Sum of winning returns ÷ sum of losing returns${c.h ? ` at ${c.h}` : ""} (sign flipped for shorts).`, read: "Above 1 = winners outweigh losers. ∞ = no losing signal." }) },
  { key: "pfBest", header: "Best profit factor", unit: "x",
    help: { does: "Highest profit factor across the horizons for this config." } },
  { key: "std", header: (c) => `Return σ${sp(c.h)} %`, unit: "%",
    help: { does: "Sample standard deviation of the signals' end-of-horizon returns: the dispersion around the average." } },
  { key: "tStat", header: G.tStat,
    help: { does: "t‑statistic of the average return against zero: Avg ÷ (σ ÷ √n).", read: "|t| ≥ 2 ≈ 95 % confidence, but overlapping signal windows flatter it." } },
  { key: "peak", header: (c) => `Avg best run-up${sp(c.h)} %`, unit: "%",
    help: { does: "Average best running return inside the horizon (the most the trade was ever up, on average)." } },
  { key: "trough", header: (c) => `Avg worst dip${sp(c.h)} %`, unit: "%",
    help: { does: "Average worst running return inside the horizon: the heat a position typically took before the horizon ended.", read: "Per signal: the most negative close-to-close move against the trade (capped at 0), then averaged. Not an equity-curve max drawdown." } },
  // Window tables (forwardReturns.summarizeSignals): avgPeak / avgTrough are RAW
  // (not direction-adjusted), so for a short the path high is the adverse move.
  { key: "pathHigh", header: (c) => `Avg path high${sp(c.h)} %`, unit: "%",
    help: { does: "Average of each signal's highest running return inside the horizon (0 if price never rose above entry).", read: "Raw sign: for longs this is the best run-up; for shorts it is the heat taken." } },
  { key: "pathLow", header: (c) => `Avg path low${sp(c.h)} %`, unit: "%",
    help: { does: "Average of each signal's lowest running return inside the horizon (0 if price never fell below entry).", read: "Raw sign: for longs this is the heat taken (worst dip); for shorts it is the best run in the trade's favour." } },
  { key: "score", header: "Rank score", help: (c) => scoreHelp(c.score, c.what) },
  { key: "horizon", header: "Horizon",
    help: { does: "Bars after the signal: 1W = 5, 2W = 10, 1M = 21, 2M = 42, 3M = 63, 6M = 126 (at the run's frequency)." } },
  { key: "barsSince", header: (c) => `${c.bars ? c.bars[0].toUpperCase() + c.bars.slice(1) : "Bars"} since signal`,
    help: (c) => ({ does: `${c.bars ? c.bars[0].toUpperCase() + c.bars.slice(1) : "Bars"} since the config last fired, at the run's frequency.` }) },
  { key: "actions", header: "Actions",
    help: { does: "Row actions: Plot on Charts, Screen this config across the scope, HC = open Hit Conditions." } },
  { key: "hc", header: "Hit conditions",
    help: { does: "Opens the Hit Conditions panel: which other indicators separated the hits from the misses." } },
  { key: "entryPrice", header: "Entry price", help: { does: "Close on the signal bar; returns and the hit test are measured from it." } },
  { key: "valueNow", header: "Signal value now",
    help: { does: "Latest value behind the signal (gap to the MA, slope or curvature, by family)." } },
  { key: "detail", header: "Signal detail", help: { does: "Text description of the current signal state." } },
  // Trade backtests (Dual MA): closed trades, not forward-return signals.
  { key: "trades", header: "Trades (n)", help: { does: "Closed trades the parameter set produced over the date range." } },
  { key: "winRate", header: G.winRate, unit: "%",
    help: { does: "Share of closed trades with a positive return.", note: "A trade win rate, NOT the forward-target Hit on the other optimizers." } },
  { key: "avgTrade", header: "Avg trade %", unit: "%", help: { does: "Mean return per closed trade (entry to exit, sign-adjusted for shorts)." } },
  { key: "sharpe", header: "Sharpe", help: { does: "Annualised return ÷ annualised volatility of the trade returns." } },
  { key: "maxDD", header: "Max DD %", unit: "%", help: { does: "Worst peak-to-trough drop of the compounded equity curve." } },
  { key: "totalReturn", header: "Total return %", unit: "%", help: { does: "Compounded return of all trades over the date range." } },
  { key: "vsBH", header: "vs buy & hold %", unit: "pp", help: { does: "Total return minus buy-and-hold over the same bars." } },
  // Universe ranking (MaPairRankingPanel)
  { key: "namesFired", header: "Names fired", help: { does: "Names where this config fired on this side." } },
  { key: "totalSignals", header: "Signals (n)", help: { does: "Total signals across those names." } },
  { key: "avgScore", header: "Avg score",
    help: { does: "Mean of the per-name score across the names where this config fired (the per-name score the optimizer ranks by)." } },
  { key: "medianScore", header: "Median score",
    help: { does: "Median per-name score across names; robust to one outlier name." } },
  { key: "bestFor", header: "Best config for (names)",
    help: { does: "Number of names where this is the single best config on this side." } },
];

export const OPT = catalogIndex(OPT_COLUMNS);
export type OptColKey = (typeof OPT_COLUMNS)[number]["key"];

/** Header text of a catalog column. */
export const optHeader = (key: string, ctx: OptColCtx = {}): string => headerOf(OPT[key], ctx);
/** Column-filter label (FilterColumn.label / chip). */
export const optFilterLabel = (key: string, ctx: OptColCtx = {}): string => filterLabelOf(OPT[key], ctx);
/** Hover definition (Hint) for Hinted / SortHeader `hint`. */
export const optHelp = (key: string, ctx: OptColCtx = {}): Hint => helpOf(OPT[key], ctx);
/** Plain-text hover (for native `title=` on hand-rolled headers). */
export const optTitle = (key: string, ctx: OptColCtx = {}): string => {
  const h = optHelp(key, ctx);
  return [h.does, h.read, h.note].filter(Boolean).join("\n\n");
};
