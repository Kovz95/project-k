// Reconstructed from recovered-bundle/ROCOptimizer-BRhXmIfg.js on 2026-06-12

import { BarTime } from "@/components/BarTime";
import { formatResearchBar } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { RankMinSignals, useRankMinSignals, useRankWorkspace, rankPresetProps, OPTIMIZER_RANK_BY_VALUES } from "@/components/RankMinSignals";
import { optHeader, optFilterLabel, optHelp } from "@/lib/optimizerColumns";
import { getClassTaxonomy, visibleClassKey } from "@/lib/classTaxonomy";
import { parseInputSelection } from "@/lib/inputSeriesSelector";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import * as React from "react";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState, slimOptimizerRows, slimGridRows } from "@/lib/runResultsState";
import { useBaskets } from "@/lib/useBaskets";
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { BasketPicker } from "@/components/BasketPicker";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import DateInput from "@/components/DateInput";
import { UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { BasketTickerPill } from "@/components/BasketTickerPill";
import { buildBacktestResult as buildBacktestResult, EvaluatorPanelResult, EvaluatorPanelLoader } from "@/components/EvaluatorPanel";
import { computeROC, ROC_SIGNAL_HANDLERS, detectSignals, SIGNAL_META } from "@/lib/rocSignalDetect";
// Sweep kernel + config grid/types now live in lib/rocSweep.ts, shared with
// workers/rocSweep.worker.ts.
import {
  ZERO_CROSS_PERIODS,
  FAST_SLOW_PAIRS,
  THRESHOLD_VALUES,
  SLOPE_LOOKBACKS,
  buildConfigLabel,
  buildShortLabel,
  mapWeeklyToDaily,
  rocWarmup,
  runRocSweep,
  runRocGridSweep,
  BULL_CATEGORIES,
  BEAR_CATEGORIES,
  type GridCombo,
  type RocGridSweepPayload,
  type RocConfig,
  type SignalDate,
  type CategoryResult,
  type ConfigResult,
  type RocSweepPayload,
  type RocSweepResult,
} from "@/lib/rocSweep";
import { createSweepPool } from "@/lib/sweepPool";
import { loadRocWork, rocScreenFiring, firingMatches, weekdaysSince, firingFromDates, downsampleWeeklyLocal, fetchTickerPriceData, MAX_HANDOFF_SIGNALS, type FiringInfo, type FiringFilter } from "@/lib/rocEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { MaPairRankingPanel } from "@/components/MaPairRankingPanel";
import { useUniverseRanking } from "@/lib/useUniverseRanking";
import { categoryEntries, type MaPairRankRow, type RankEntry, type RankSide } from "@/lib/maPairRanking";
import { alertRange, alertPresetKey } from "@/lib/alerts";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency } from "@/lib/useFrequency";
import { HOURLY_BARS_PER_DAY, HOURLY_MAX_NAMES, HOURLY_PLOT_HINT, isHourlyFrequency, loadHourlyOhlc } from "@/lib/hourlyBars";
import { getTickers, getDates, getGroupMedianByIndex } from "@/lib/dataService";
import { filterByDateRange, fetchInputSeries } from "@/lib/optimizerInputSeries";
import { getTickerRaw } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import { defaultInputSelection } from "@/lib/optimizerInputSeries";
import { DATE_PRESETS, createDateRangeFromPreset } from "@/lib/forwardReturns";
import { benchmarkOnBars } from "@/lib/peerBenchmark";
import { downsampleWeekly, mapWeeklyIndexToDaily } from "@/lib/weeklyDownsample";
import { computeForwardProfile, summarizeSignals, computeCompositeScore } from "@/lib/forwardReturns";
import { TARGET_RETURN_OPTIONS, RETURN_BAND_PRESETS } from "@/lib/optimizerConstants";
import { scoreTextColor, hitRateColor, pctSigned, profitFactorColor } from "@/lib/forwardReturns";
import { FORWARD_HORIZONS } from "@/lib/forwardReturns";
import { getScoreWeights, pickBestByRankMode, rankValueByMode, type ScoreWeights } from "@/lib/forwardReturns";
import { isBasketTicker } from "@/lib/basketUtils";
import { refreshTickerData } from "@/lib/dataService";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { InputSeriesPicker } from "@/components/InputSeriesPicker";
import { inputMetricOf, signalNote, metricHandoffSeries } from "@/lib/signalSeries";
import { useUniverse } from "@/lib/universeContext";
import { CLASSIFICATION_DIMENSION_KEYS } from "@/lib/dataService";
import { Button } from "@/components/ui/button";
import { Hinted, HintExplainer, hintTitle } from "@/components/Hinted";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import "@/lib/hints/rocOptimizer";
import { ROC_GRID_SEARCH_HINT } from "@/lib/hints/rocOptimizer";
import { COL_CURRENT_SIGNAL, COL_BEST_CONFIG, COL_BEST_SIGNAL } from "@/lib/hints/optimizerCommon";
import { hintText } from "@/lib/hints/types";
import { Download, LineChart, Filter } from "lucide-react";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import "@/lib/harsi";
import "@/lib/tva";
import "@/lib/globalUniverse";
import "@/components/ClassificationFiltersWithSource";
import { sendConfigToCharts, type HandoffIndicator } from "@/lib/chartIndicatorHandoff";

function handoffFreq(f: string): "weekly" | "monthly" | undefined {
  return f.startsWith("weekly") ? "weekly" : f.startsWith("monthly") ? "monthly" : undefined;
}
function rocConfigIndicators(cfg: RocConfig, freq?: "weekly" | "monthly"): HandoffIndicator[] {
  const out: HandoffIndicator[] = [{ kind: "builtin", key: "roc", params: { period: cfg.period }, freq }];
  if (cfg.signalType === "fast_slow_cross" && cfg.slowPeriod) out.push({ kind: "builtin", key: "roc", params: { period: cfg.slowPeriod }, freq });
  return out;
}
const PLOT_TITLE = "Plot this config on Charts (indicator + entries) — Charts shows ← Back to Research";
const EVAL_STALE_TITLE = "Inputs changed since the last Evaluate — re-run Evaluate to plot";
const SCREEN_TITLE = "Screen the universe for names firing this config now";
// Plot opens the Charts research view: a single ticker's price or a pair's
// A/B ratio. Combined baskets (and pairs with basket legs) have no chartable series.
const canPlotTicker = (t: string) => !!t && !/BASKET:/i.test(t);

// ─── Constants ───────────────────────────────────────────────────────────────



// ─── Types ────────────────────────────────────────────────────────────────────

interface TickerResult {
  ticker: string;
  name: string;
  configs: ConfigResult[];
  bestCategory: string;
  bestScore: number;
  currentSignal: string;
  currentROCByPeriod: Record<number, number>;
  currentSlowROCByPeriod: Record<number, number>;
  priceContext: any;
  /** Last bars of the working date axis — survives the persist slim (priceContext does not) so firing "bars ago" stays exact after a reload. */
  axisTail?: string[];
}

/** One rendered row of the main results table (a ticker's long or short side). */
interface RocMainRow {
  tr: TickerResult;
  side: "long" | "short";
  best: { cfg: ConfigResult; cat: CategoryResult; score: number } | null;
  currentSig: string;
}

interface GridTickerResult {
  ticker: string;
  name: string;
  topCombos: GridCombo[];
}


interface SortState {
  col: string;
  dir: "asc" | "desc";
}

// ─── Helper functions ─────────────────────────────────────────────────────────



function getBestCategoryForSide(cfg: ConfigResult, side: "long" | "short"): CategoryResult | null {
  const validCats = side === "long" ? BULL_CATEGORIES : BEAR_CATEGORIES;
  return cfg.categories.find((c) => validCats.includes(c.category)) ?? null;
}

/** Rank by for the Long/Short rows: Composite ranks by the composite these rows show; the
 *  other choices by their own metric (rankValueByMode). */
function rocSideRank(cat: CategoryResult, side: "long" | "short", w: ScoreWeights): number {
  return w.rankBy === "composite" ? cat.composite.score : rankValueByMode(cat.summary, cat.composite.score, side === "long" ? "buy" : "sell", w);
}

/** Universe ranking: a config's best-scoring category on a side ("sell" direction = short). */
function rocRankSideCategory(cfg: ConfigResult, side: RankSide): CategoryResult | null {
  let best: CategoryResult | null = null;
  for (const cat of cfg?.categories ?? []) {
    const s: RankSide = SIGNAL_META[cat.category]?.direction === "sell" ? "short" : "long";
    if (s !== side || !((cat.summary?.count ?? 0) > 0)) continue;
    if (!best || (Number(cat.composite?.score) || 0) > (Number(best.composite?.score) || 0)) best = cat;
  }
  return best;
}
const rocRankExtract = (row: TickerResult): RankEntry[] => categoryEntries(row, rocRankSideCategory);

function buildConfigsForGridSize(gridSize: string): RocConfig[] {
  const configs: RocConfig[] = [];
  if (gridSize === "quick") {
    for (const p of [5, 10, 14, 20, 30, 50, 100, 200])
      configs.push({ signalType: "zero_cross", period: p });
    for (const [f, s] of [
      [5, 20],
      [10, 30],
      [10, 50],
      [14, 50],
      [20, 50],
      [20, 100],
      [50, 100],
      [50, 200],
    ] as [number, number][])
      configs.push({ signalType: "fast_slow_cross", period: f, slowPeriod: s });
    return configs;
  }
  if (gridSize === "standard") {
    for (let p = 5; p <= 200; p += 5) configs.push({ signalType: "zero_cross", period: p });
    const fastPeriods = [5, 10, 14, 20, 30, 50];
    const slowPeriods = [20, 30, 50, 100, 150, 200];
    for (const f of fastPeriods)
      for (const s of slowPeriods)
        if (s > f) configs.push({ signalType: "fast_slow_cross", period: f, slowPeriod: s });
    for (const p of [5, 10, 14, 20, 30, 50, 100, 200])
      for (const t of [0.02, 0.05, 0.1, 0.15]) {
        configs.push({ signalType: "threshold_cross", period: p, threshold: t });
        configs.push({ signalType: "threshold_reversion", period: p, threshold: t });
      }
    for (const p of [5, 10, 14, 20, 30, 50, 100, 200])
      for (const slb of [5, 10])
        configs.push({ signalType: "slope_curvature", period: p, slopeLookback: slb });
    return configs;
  }
  if (gridSize === "deep") {
    for (let p = 5; p <= 200; p += 2) configs.push({ signalType: "zero_cross", period: p });
    const fastP = [5, 10, 14, 20, 30, 50];
    const slowP = [20, 30, 50, 75, 100, 150, 200];
    for (const f of fastP)
      for (const s of slowP)
        if (s > f) configs.push({ signalType: "fast_slow_cross", period: f, slowPeriod: s });
    const periods2 = [5, 10, 14, 20, 30, 50, 75, 100, 125, 150, 175, 200];
    const thresholds2 = [0.01, 0.02, 0.03, 0.05, 0.07, 0.1, 0.15, 0.2];
    for (const p of periods2)
      for (const t of thresholds2) {
        configs.push({ signalType: "threshold_cross", period: p, threshold: t });
        configs.push({ signalType: "threshold_reversion", period: p, threshold: t });
      }
    for (const p of periods2)
      for (const slb of [3, 5, 10, 20])
        configs.push({ signalType: "slope_curvature", period: p, slopeLookback: slb });
    return configs;
  }
  // exhaustive
  for (let p = 2; p <= 200; p++) configs.push({ signalType: "zero_cross", period: p });
  for (let f = 5; f <= 50; f++)
    for (let s = 20; s <= 200; s += 5)
      if (s > f) configs.push({ signalType: "fast_slow_cross", period: f, slowPeriod: s });
  const ePeriods = [5, 10, 14, 20, 30, 40, 50, 75, 100, 125, 150, 175, 200];
  const eThresholds: number[] = [];
  for (let v = 1; v <= 20; v += 0.5) eThresholds.push(v / 100);
  for (const p of ePeriods)
    for (const t of eThresholds) {
      configs.push({ signalType: "threshold_cross", period: p, threshold: t });
      configs.push({ signalType: "threshold_reversion", period: p, threshold: t });
    }
  for (const p of ePeriods)
    for (const slb of [3, 5, 8, 10, 15, 20])
      configs.push({ signalType: "slope_curvature", period: p, slopeLookback: slb });
  return configs;
}

function getGridComboSortValue(combo: GridCombo, side: "long" | "short", col: string): any {
  const summary = side === "long" ? combo.bullSummary : combo.bearSummary;
  const signals = side === "long" ? combo.bullSignals : combo.bearSignals;
  const score = side === "long" ? combo.bullScore : combo.bearScore;
  switch (col) {
    case "side":
      return side === "long" ? "Long" : "Short";
    case "config":
      return combo.configLabel;
    case "signals":
      return signals;
    case "score":
      return score;
    case "hit-1M":
      return summary?.hitRate?.["1M"] ?? -Infinity;
    case "hit-3M":
      return summary?.hitRate?.["3M"] ?? -Infinity;
    case "hit-6M":
      return summary?.hitRate?.["6M"] ?? -Infinity;
    case "avg-3M":
      return summary?.avgReturn?.["3M"] ?? -Infinity;
    case "pf-3M":
      return summary?.profitFactor?.["3M"] ?? -Infinity;
    default:
      return -Infinity;
  }
}

function sortGridCombos(combos: GridCombo[], side: "long" | "short", sort: SortState): GridCombo[] {
  const sorted = [...combos];
  sorted.sort((a, b) => {
    const va = getGridComboSortValue(a, side, sort.col);
    const vb = getGridComboSortValue(b, side, sort.col);
    let diff = 0;
    if (typeof va === "string" || typeof vb === "string") {
      diff = String(va).localeCompare(String(vb));
    } else {
      diff = va - vb;
    }
    return sort.dir === "asc" ? diff : -diff;
  });
  return sorted;
}

// ─── Column filters (header popovers) ─────────────────────────────────────────
// Filter in DISPLAYED units: hit/avg/return fractions are shown ×100 as %.

const pct100 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v * 100);

function gridComboColumns(side: "long" | "short"): FilterColumn<GridCombo>[] {
  const sum = (c: GridCombo) => (side === "long" ? c.bullSummary : c.bearSummary);
  return [
    { key: "side", type: "cat", label: optFilterLabel("side"), get: () => (side === "long" ? "Long" : "Short") },
    { key: "config", type: "text", label: optFilterLabel("config"), get: (c) => c.configLabel },
    { key: "signals", type: "num", label: optFilterLabel("signals"), get: (c) => (side === "long" ? c.bullSignals : c.bearSignals) },
    { key: "hit-1M", type: "num", label: optFilterLabel("hit", { h: "1M" }), get: (c) => pct100(sum(c)?.hitRate?.["1M"]) },
    { key: "hit-3M", type: "num", label: optFilterLabel("hit", { h: "3M" }), get: (c) => pct100(sum(c)?.hitRate?.["3M"]) },
    { key: "hit-6M", type: "num", label: optFilterLabel("hit", { h: "6M" }), get: (c) => pct100(sum(c)?.hitRate?.["6M"]) },
    { key: "avg-3M", type: "num", label: optFilterLabel("avg", { h: "3M" }), get: (c) => pct100(sum(c)?.avgReturn?.["3M"]) },
    { key: "pf-3M", type: "num", label: optFilterLabel("pf", { h: "3M" }), get: (c) => sum(c)?.profitFactor?.["3M"] ?? null },
    { key: "score", type: "num", label: optFilterLabel("score"), get: (c) => (side === "long" ? c.bullScore : c.bearScore) },
  ];
}
const GRID_LONG_COLUMNS = gridComboColumns("long");
const GRID_SHORT_COLUMNS = gridComboColumns("short");

const SIGNAL_DATE_COLUMNS: FilterColumn<SignalDate>[] = [
  { key: "date", type: "date", label: "Date", get: (d) => d.date },
  { key: "ret1m", type: "num", label: "Fwd 1M %", get: (d) => pct100(d.ret1m) },
  { key: "ret3m", type: "num", label: "Fwd 3M %", get: (d) => pct100(d.ret3m) },
  { key: "ret6m", type: "num", label: "Fwd 6M %", get: (d) => pct100(d.ret6m) },
];

/** Signal-date log (newest first, capped at 50) with its own column filters.
 *  Module-level so the filter popover survives parent re-renders. */
function SignalDatesTable({ dates, persistKey, variant }: { dates: SignalDate[]; persistKey: string; variant: "grid" | "detail" }) {
  const cf = useColumnFilters(SIGNAL_DATE_COLUMNS, { persistKey });
  const filtered = cf.apply(dates);
  const shown = filtered.slice(-50).reverse();
  const extra = filtered.length > 50 ? filtered.length - 50 : 0;
  const grid = variant === "grid";
  const retCls = (v: number | null) => (v !== null ? (v >= 0 ? "text-green-400" : "text-red-400") : "text-muted-foreground dark:text-muted-foreground/85");
  const cellPad = grid ? "pr-4 py-0.5" : "px-2 py-0.5";
  const SIG_DATE_HINT: Record<string, string> = {
    date: "Date of the signal bar.",
    ret1m: "Close-to-close return from the signal bar to 1M (21 bars) later, raw sign.",
    ret3m: "Close-to-close return from the signal bar to 3M (63 bars) later, raw sign.",
    ret6m: "Close-to-close return from the signal bar to 6M (126 bars) later, raw sign.",
  };
  const th = (key: string, label: string, right: boolean) => (
    <th className={`${right ? "text-right" : "text-left"} ${cellPad}`}>
      <span className="inline-flex items-center gap-0.5"><Hinted id={`roc-sigdate-col-${key}`} hint={SIG_DATE_HINT[key]} span><span>{label}</span></Hinted><ColumnFilterButton cf={cf} columnKey={key} rows={dates} /></span>
    </th>
  );
  const body = (
    <>
      <ColumnFilterBar cf={cf} shown={filtered.length} total={dates.length} className={grid ? "py-0.5" : "px-2 py-0.5"} />
      {extra > 0 && (
        <div className={grid ? "text-[8px] font-mono text-muted-foreground mb-0.5" : "px-2 py-0.5 text-[8px] font-mono text-muted-foreground bg-card/50"}>
          + {extra} older signals not shown
        </div>
      )}
      <table className={grid ? "text-[9px] font-mono" : "w-full text-[9px] font-mono"}>
        <thead className={grid ? undefined : "bg-card"}>
          <tr className="text-muted-foreground">
            {th("date", "Date", false)}
            {th("ret1m", "Fwd 1M %", true)}
            {th("ret3m", "Fwd 3M %", true)}
            {th("ret6m", "Fwd 6M %", true)}
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 && dates.length > 0 && (
            <tr><td colSpan={4} className={`${cellPad} text-muted-foreground`}>No rows match the column filters.</td></tr>
          )}
          {shown.map((d, di) => (
            <tr key={di} className={grid ? undefined : "border-t border-border/20"}>
              <td className={`${cellPad} text-foreground`}><BarTime at={d.date} /></td>
              <td className={`${cellPad} text-right ${retCls(d.ret1m)}`}>{d.ret1m !== null ? pctSigned(d.ret1m) : "—"}</td>
              <td className={`${cellPad} text-right ${retCls(d.ret3m)}`}>{d.ret3m !== null ? pctSigned(d.ret3m) : "—"}</td>
              <td className={`${cellPad} text-right ${retCls(d.ret6m)}`}>{d.ret6m !== null ? pctSigned(d.ret6m) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
  return grid ? body : <div className="mt-1 border border-border/40 rounded overflow-hidden">{body}</div>;
}

function getCurrentSignalLabel(signalType: string): string {
  return signalType === "zero_cross"
    ? "ROC Above 0 (Bull)"
    : signalType.includes("Bear")
    ? "ROC Below 0 (Bear)"
    : "None";
}

function classifyCurrentSignal(label: string): "buy" | "short" | "neutral" {
  if (!label || label.includes("Neutral") || label.includes("in band") || label === "None")
    return "neutral";
  if (
    label.includes("Bounce Long") ||
    label.includes("Bull") ||
    label.includes("Above") ||
    label.includes("Up") ||
    label.includes("Breakout")
  )
    return "buy";
  if (
    label.includes("Fade Short") ||
    label.includes("Bear") ||
    label.includes("Below") ||
    label.includes("Down") ||
    label.includes("Breakdown")
  )
    return "short";
  return "neutral";
}

function getSignalLabelClass(label: string): string {
  if (
    label.includes("Bull") ||
    label.includes("Above") ||
    label.includes("Up") ||
    label.includes("Breakout")
  )
    return "bg-emerald-600/20 text-emerald-800 dark:text-emerald-400 border-emerald-600/30";
  if (
    label.includes("Bear") ||
    label.includes("Below") ||
    label.includes("Down") ||
    label.includes("Breakdown")
  )
    return "bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30";
  if (label.includes("Bullish") || label.includes("Acceleration"))
    return "bg-blue-600/20 text-blue-800 dark:text-blue-400 border-blue-600/30";
  if (label.includes("Bearish") || label.includes("Deceleration"))
    return "bg-orange-600/20 text-orange-800 dark:text-orange-400 border-orange-600/30";
  return "bg-muted text-muted-foreground border-border";
}

function getTickerCurrentSignal(
  ticker: TickerResult,
  cfg: RocConfig | undefined,
  signalType: string
): string {
  if (!cfg) return "None";
  const roc = ticker.currentROCByPeriod?.[cfg.period];
  if (!Number.isFinite(roc)) return "None";
  if (signalType === "zero_cross") return roc > 0 ? "ROC Above 0 (Bull)" : "ROC Below 0 (Bear)";
  if (signalType === "threshold_cross") {
    const t = cfg.threshold ?? 0.05;
    return roc > t
      ? `ROC > +${pctSigned(t)} (Bull)`
      : roc < -t
      ? `ROC < -${pctSigned(t)} (Bear)`
      : "ROC in band (Neutral)";
  }
  if (signalType === "threshold_reversion") {
    const t = cfg.threshold ?? 0.05;
    return roc > t
      ? `ROC > +${pctSigned(t)} (Fade Short)`
      : roc < -t
      ? `ROC < -${pctSigned(t)} (Bounce Long)`
      : "ROC in band (Neutral)";
  }
  if (signalType === "fast_slow_cross") {
    const slow = cfg.slowPeriod ?? 50;
    const slowRoc = ticker.currentSlowROCByPeriod?.[slow];
    return Number.isFinite(slowRoc)
      ? roc > slowRoc
        ? "Fast ROC > Slow (Bull)"
        : "Fast ROC < Slow (Bear)"
      : "None";
  }
  return ticker.currentSignal;
}

function getTickerCurrentROCFormatted(ticker: TickerResult, cfg: RocConfig | undefined): string | null {
  if (!cfg) return null;
  const roc = ticker.currentROCByPeriod?.[cfg.period];
  return Number.isFinite(roc) ? pctSigned(roc) : null;
}

// ─── Downsample weekly helper ─────────────────────────────────────────────────

// ─── Fetch price data ─────────────────────────────────────────────────────────

// ─── Main component ───────────────────────────────────────────────────────────

export default function ROCOptimizer() {
  const tv = useTimeView();
  const [tickers, setTickers] = useState<any[]>([]);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [inputSelection, setInputSelection] = usePersistedState("roc-input-selection", defaultInputSelection);
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [returnMode, setReturnMode] = useState<"threshold" | "band">("threshold");
  const [targetReturn, setTargetReturn] = useState(0.05);
  const [bandMin, setBandMin] = useState(0.03);
  const [bandMax, setBandMax] = useState(0.07);
  const [minHold, setMinHold] = useState(1);
  const [minSignals, setMinSignals] = useState(0);
  const [returnBasis, setReturnBasis] = useState<"absolute" | "relative">("absolute");
  const [peerLevel, setPeerLevel] = useState("subsector");
  const [signalType, setSignalType] = useState("zero_cross");
  const [period, setPeriod] = useState(14);
  const [slowPeriod, setSlowPeriod] = useState(50);
  const [threshold, setThreshold] = useState(0.05);
  const [slopeLookback, setSlopeLookback] = useState(5);
  const [mode, setMode] = useState<"single" | "universe" | "pair" | "pairCombo" | "basket">("single");
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  const [basketMode, setBasketMode] = usePersistedState<"stocks" | "combined">("roc-basket-mode", "stocks");
  const { baskets: userBaskets } = useBaskets();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const { results, setResults, persistResults, persistedSnapshot } = useRunResultsState<TickerResult>("roc:results", (r) =>
    slimOptimizerRows((r as TickerResult[]).map((x) => (x?.priceContext?.dates ? { ...x, axisTail: (x.priceContext.dates as string[]).slice(-300) } : x)), { maxConfigs: 24 }) as TickerResult[]);
  const rank = useUniverseRanking({ storageKey: "roc:pairRanking", results, running, extract: rocRankExtract, partialNote: "from the saved run (each name's top 24 configs only): re-run for the full ranking" });
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [expandedSignals, setExpandedSignals] = usePersistedExpanded<Set<string>>("roc-signals", new Set<string>());
  const toggleExpandedSignal = useCallback((key: string) => {
    setExpandedSignals((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }, []);
  const [datePreset, setDatePreset] = useState("10y");
  const [dateRange, setDateRange] = useState<any>(() => createDateRangeFromPreset("10y"));
  const [sortBy, setSortBy] = useState("score");
  const [rankBy, setRankBy] = useState("composite");
  const [rankMinSignals, setRankMinSignals] = useRankMinSignals("roc-optimizer");
  const scoreWeights = useMemo(() => ({ ...getScoreWeights(rankBy), minSignals: rankMinSignals }), [rankBy, rankMinSignals]);
  const [filterText, setFilterText] = useState("");
  const [runSort, setRunSort] = useState<SortState>({ col: "score", dir: "desc" });
  const [gridLongSort, setGridLongSort] = useState<SortState>({ col: "score", dir: "desc" });
  const [gridShortSort, setGridShortSort] = useState<SortState>({ col: "score", dir: "desc" });
  const { results: gridResults, setResults: setGridResults, persistResults: persistGridResults, persistedSnapshot: gridSnapshot } = useRunResultsState<GridTickerResult>("roc:gridResults", (r) => slimGridRows(r as any[]) as GridTickerResult[]);
  const [expandedGridTicker, setExpandedGridTicker] = useState<string | null>(null);
  const [gridSize, setGridSize] = useState("standard");
  const cancelRef = useRef(false);
  const gridRunRef = useRef(false);
  // Bumped when the Input Series metric changes (M5): runs tagged with an older token drop
  // their results, so a price run never lands under a metric caption or vice versa.
  const inputRunRef = useRef(0);
  const tickerSetRef = useRef(false);
  const [expandedSignalsSet, setExpandedSignalsSet] = usePersistedExpanded<Set<string>>("roc-signals-set", new Set<string>());
  const [activeTab, setActiveTab] = useState<"optimize" | "evaluate">("optimize");
  const [evalSide, setEvalSide] = useState<"long" | "short">("long");
  const [evalResult, setEvalResult] = usePersistedState<any>("roc:evalResult", null);
  // Plot-freshness guard: the plot-input key captured when the last Evaluate
  // STARTED (null after a persisted restore → Plot disabled until re-run).
  const [evalRanKey, setEvalRanKey] = useState<string | null>(null);
  const evalPlotKeyRef = useRef<string>("");
  const [evalPriceContext, setEvalPriceContext] = useState<any>(null);
  const [evaluating, setEvaluating] = useState(false);
  // Screen-this-config: pending one-config grid spec + per-ticker firing info (in-memory).
  const screenRef = useRef<{ config: RocConfig; label: string } | null>(null);
  // The screen spec of the latest run (screenRef is consumed at run start) — what "Alert me" stores.
  const [lastScreen, setLastScreen] = useState<{ config: RocConfig; label: string } | null>(null);
  // The frequency the last screen ran on: its alert re-screens at the live picker, so a changed picker must re-run first.
  const lastScreenFreqRef = useRef("");
  const [screenFiring, setScreenFiring] = useState<Map<string, FiringInfo>>(new Map());
  const [screenLabel, setScreenLabel] = useState<string | null>(null);
  const [firingFilter, setFiringFilter] = useState<FiringFilter>("all");
  const [firingBars, setFiringBars] = useState(5);

  const { universeTickers: globalUniverseTickers, isFiltered: universeIsFiltered } = useUniverse();
  const filteredByUniverse = useMemo(
    () => (globalUniverseTickers ? tickers.filter((t) => globalUniverseTickers.has(t.ticker)) : tickers),
    [tickers, globalUniverseTickers]
  );

  const classFilterState = useOptimizerClassFilter(filteredByUniverse, mode === "universe", "roc-clf");
  const pairComboState = usePairComboPicker(
    filteredByUniverse.map((t) => t.ticker),
    mode === "pairCombo",
    "roc-pc"
  );
  const universePin = useUniversePin(); // template saved-list pin (lib/universePin)
  // Template saved-list pin: exact mode runs the saved names, taken from the
  // broadest pool so names that have since left the filter come back.
  const pinPool = useMemo(() => {
    const seen = new Set(tickers.map((t: any) => t.ticker));
    return [...tickers, ...classFilterState.filteredTickers.filter((t: any) => !seen.has(t.ticker))];
  }, [tickers, classFilterState.filteredTickers]);
  const pinnedUniverse = useMemo(
    () => (universePin.exact && mode === "universe" ? universePin.pick(pinPool, (t: any) => t.ticker) : classFilterState.filteredTickers),
    [universePin.exact, universePin.pick, pinPool, classFilterState.filteredTickers, mode],
  );
  // Basket mode: a preset's saved list vs the linked basket's current members (lib/basketModePin).
  const basketPin = useBasketModePin({ active: mode === "basket", pin: universePin, basketTickers, setBasketTickers, sourceId: basketSourceId });
  const pinLiveTickers = useMemo(() => classFilterState.filteredTickers.map((t: any) => t.ticker), [classFilterState.filteredTickers]);
  const pinPoolTickers = useMemo(() => pinPool.map((t: any) => t.ticker), [pinPool]);
  const classFilteredTickers = pinnedUniverse;
  const { frequency, setFrequency, frequencyUI } = useFrequency("roc", "daily", running,
    // Pair modes run on daily bars only (the engine forces it) — offer only what runs. Hourly
    // bars (lib/hourlyBars) for single names on price: no combined basket, no metric input.
    mode === "pair" || mode === "pairCombo" ? ["daily"]
      : (mode === "basket" && basketMode === "combined") || inputMetricOf(inputSelection) ? undefined
      : ["daily", "weekly", "monthly", "weekly_on_daily", "monthly_on_daily", "hourly"]);
  const hourlyRun = isHourlyFrequency(frequency);
  const timeframeMode = frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";

  useEffect(() => {
    getTickers().then((t) => {
      setTickers(t);
      if (t.length > 0 && !tickerSetRef.current) {
        setSelectedTicker(t[0].ticker);
      }
      if (t.length > 0) {
        setPairTickerA((prev) => prev || t[0].ticker);
        setPairTickerB((prev) => prev || (t[1]?.ticker ?? t[0].ticker));
      }
    });
  }, []);

  useEffect(() => {
    if (
      filteredByUniverse.length > 0 &&
      selectedTicker &&
      tickers.some((t) => t.ticker === selectedTicker) &&
      !filteredByUniverse.find((t) => t.ticker === selectedTicker)
    ) {
      setSelectedTicker(filteredByUniverse[0].ticker);
    }
  }, [filteredByUniverse, selectedTicker, tickers]);

  // ── Optimize run ────────────────────────────────────────────────────────────

  const runOptimize = useCallback(async () => {
    gridRunRef.current = false;
    const runToken = inputRunRef.current;
    setRunning(true);
    setResults([]);
    rank.clear();
    cancelRef.current = false;

    const dates = await getDates();
    let tickersToRun: any[];

    if (mode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) {
        setRunning(false);
        return;
      }
      tickersToRun = [{ ticker: `${pairTickerA}/${pairTickerB}` }];
    } else if (mode === "pairCombo") {
      if (pairComboState.pairs.length === 0) {
        setRunning(false);
        return;
      }
      tickersToRun = pairComboState.pairs.map((p: any) => ({
        ticker: p.label,
        name: p.label,
        pairA: p.a,
        pairB: p.b,
      }));
    } else if (mode === "single") {
      const ticker = selectedTicker;
      if (ticker) {
        const found = filteredByUniverse.find((t) => t.ticker === ticker);
        tickersToRun = found ? [found] : [{ ticker, name: ticker }];
      } else {
        tickersToRun = [];
      }
    } else if (mode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) {
          setRunning(false);
          return;
        }
        const bkt = buildBasketOhlc(basketTickers, userBaskets);
        tickersToRun = [{ ticker: `BASKET:${bkt.name}`, name: `BASKET:${bkt.name}` }];
      } else {
        tickersToRun = basketTickers.map(
          (t) =>
            filteredByUniverse.find((u) => u.ticker.toUpperCase() === t.toUpperCase()) ?? {
              ticker: t,
              name: t,
            }
        );
      }
    } else {
      tickersToRun = classFilteredTickers;
    }

    if (tickersToRun.length === 0) {
      setRunning(false);
      return;
    }
    if (hourlyRun && tickersToRun.length > HOURLY_MAX_NAMES) {
      setRunning(false);
      window.alert(`Hourly runs take at most ${HOURLY_MAX_NAMES} names (this scope has ${tickersToRun.length}). Narrow the scope, or use a daily / weekly frequency.`);
      return;
    }

    setProgress({ current: 0, total: tickersToRun.length });
    const combinedBasket =
      mode === "basket" && basketMode === "combined" ? buildBasketOhlc(basketTickers, userBaskets) : null;
    // Sweeps run in Web Workers (HARSI/Oscillators pattern); slots keep the
    // results table in input order regardless of completion order.
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/rocSweep.worker.ts", import.meta.url), { type: "module" }));
    const slots: (TickerResult | null)[] = new Array(tickersToRun.length).fill(null);
    let completed = 0;
    // A metric switch mid-run bumps inputRunRef (M5): this run's rows are then stale.
    const flush = () => { if (runToken === inputRunRef.current) setResults(slots.filter((r): r is TickerResult => r != null)); };

    const runItem = async (i: number) => {
      const ticker = tickersToRun[i];
      const legA = mode === "pairCombo" ? ticker.pairA : pairTickerA;
      const legB = mode === "pairCombo" ? ticker.pairB : pairTickerB;

      try {
        let closes: number[], highs: number[], lows: number[];
        let volumes: number[] | null = null;
        let priceDates: string[];
        let globalIndexMap: number[];
        let px: number[] | null = null; // metric input (M5): daily traded price aligned with closes

        if (hourlyRun) {
          // Hourly path (lib/hourlyBars): the name's adjusted 60-minute bars, labelled "YYYY-MM-DD HH:MM".
          if (combinedBasket || mode === "pair" || mode === "pairCombo") return;
          const h = await loadHourlyOhlc(ticker.ticker, dateRange);
          if (!h || h.closes.length < 700) return;
          closes = h.closes; highs = h.highs; lows = h.lows; volumes = h.volumes; priceDates = h.labels;
          const dateIdxMap = new Map(dates.map((d, j) => [d, j] as const));
          globalIndexMap = h.sessionDates.map((d) => dateIdxMap.get(d) ?? -1);
        } else if (mode === "pair" || mode === "pairCombo") {
          const ratio = await getYahooPairsRatio(legA, legB, dates);
          if (!ratio || ratio.indices.length < 252) return;
          const idxMap = new Map<number, number>();
          for (let j = 0; j < ratio.indices.length; j++) idxMap.set(ratio.indices[j], ratio.prices[j]);
          const validIdxs: number[] = [];
          for (let j = 0; j < dates.length; j++) if (idxMap.has(j)) validIdxs.push(j);
          if (validIdxs.length < 252) return;
          closes = validIdxs.map((j) => idxMap.get(j)!);
          priceDates = validIdxs.map((j) => dates[j]);
          globalIndexMap = validIdxs;
          highs = closes.slice();
          lows = closes.slice();
        } else {
          const priceData = combinedBasket
            ? await getBasketOhlc(combinedBasket, dateRange)
            : await fetchTickerPriceData(ticker.ticker, dates, dateRange, inputSelection);
          if (!priceData || priceData.closes.length < 252) return;
          closes = priceData.closes;
          priceDates = priceData.priceDates;
          highs =
            priceData.highs.length === closes.length ? priceData.highs : closes.slice();
          lows = priceData.lows.length === closes.length ? priceData.lows : closes.slice();
          volumes = priceData.volumes ?? null;
          px = !combinedBasket ? ((priceData as any).priceCloses ?? null) : null;
          const dateIdxMap = new Map<string, number>();
          for (let j = 0; j < dates.length; j++) dateIdxMap.set(dates[j], j);
          globalIndexMap = priceDates.map((d) => dateIdxMap.get(d) ?? -1);
        }

        const effectiveFreq =
          mode === "pair" || mode === "pairCombo" ? "daily" : timeframeMode;
        const downsampled = downsampleWeekly(
          {
            dates: priceDates,
            highs,
            lows,
            closes,
            adjCloses: closes,
            volumes: volumes ?? undefined,
          },
          effectiveFreq
        );
        const rawCloses = closes;
        const minBars = effectiveFreq === "weekly" ? 52 : effectiveFreq === "monthly" ? 24 : 252;
        if (downsampled.closes.length < minBars) return;

        let workingCloses: number[];
        let workingDates: string[];
        let weeklyData: { prices: number[]; weekIndex: number[] } | null = null;

        if (effectiveFreq === "weekly" || effectiveFreq === "monthly") {
          workingCloses = downsampled.closes;
          workingDates = downsampled.dates;
        } else if (frequency.endsWith("_on_daily")) {
          workingCloses = closes;
          workingDates = priceDates;
          weeklyData = downsampleWeeklyLocal(closes, priceDates, frequency === "monthly_on_daily" ? "monthly" : undefined);
          if (weeklyData.prices.length < (frequency === "monthly_on_daily" ? 24 : 60)) return;
        } else {
          workingCloses = closes;
          workingDates = priceDates;
        }

        const barMultiplier = effectiveFreq === "monthly" ? 21 : effectiveFreq === "weekly" || frequency === "weekly" ? 5 : 1;

        // Two axes: `benchmarkSeries` on the working bars (the price context), `benchmarkBase` on rawCloses' daily
        // bars, which the sweep reads forward returns on in every frequency (lib/peerBenchmark).
        let benchmarkSeries: number[] | null = null;
        let benchmarkBase: number[] | null = null;
        // The peer median is daily — hourly runs stay absolute.
        if (returnBasis === "relative" && ticker[peerLevel] && !hourlyRun) {
          try {
            const peerMedian = await getGroupMedianByIndex(peerLevel, ticker[peerLevel], ticker.ticker, "median");
            benchmarkBase = benchmarkOnBars(peerMedian, globalIndexMap);
            const peerMapped = globalIndexMap.map((gi) => {
              if (gi < 0) return NaN;
              const v = peerMedian[gi];
              return Number.isFinite(v) ? v : NaN;
            });
            if (frequency === "weekly" || frequency === "monthly") {
              const wl: number[] = [];
              let lastWk = "";
              let lastVal = NaN;
              let started = false;
              for (let j = 0; j < peerMapped.length; j++) {
                const wk = frequency === "monthly" ? (priceDates[j] || "").slice(0, 7) : (() => {
                  const dt = new Date(priceDates[j] + "T00:00:00Z");
                  if (isNaN(dt.getTime())) return priceDates[j];
                  const thu = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
                  thu.setUTCDate(thu.getUTCDate() + 4 - (thu.getUTCDay() || 7));
                  const jan1 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 1));
                  const wn = Math.ceil(((thu.getTime() - jan1.getTime()) / 864e5 + 1) / 7);
                  return `${thu.getUTCFullYear()}-W${String(wn).padStart(2, "0")}`;
                })();
                if (wk !== lastWk) {
                  if (started) wl.push(lastVal);
                  lastWk = wk;
                  started = true;
                }
                if (Number.isFinite(peerMapped[j])) lastVal = peerMapped[j];
              }
              if (started) wl.push(lastVal);
              benchmarkSeries = wl;
            } else {
              benchmarkSeries = peerMapped;
            }
            if (benchmarkSeries) {
              let lastFinite = NaN;
              for (let j = 0; j < benchmarkSeries.length; j++) {
                if (Number.isFinite(benchmarkSeries[j])) lastFinite = benchmarkSeries[j];
                else benchmarkSeries[j] = lastFinite;
              }
            }
          } catch {
            benchmarkSeries = null;
            benchmarkBase = null;
          }
        }

        const payload: RocSweepPayload = {
          workingCloses, workingDates, rawCloses, downsampled, weeklyData, benchmarkSeries, benchmarkBase,
          effectiveFreq, frequency: frequency as string, barMultiplier, signalType,
          returnMode, bandMin, bandMax, targetReturn, minHold,
          ...(px ? { priceCloses: px } : {}), // outcomes on price (M5), rawCloses' daily axis
          ...(hourlyRun ? { barsPerDay: HOURLY_BARS_PER_DAY } : {}),
        };
        const sweep = await sweepPool.run<RocSweepResult>(
          { type: "run", payload },
          () => runRocSweep(payload),
        );
        if (!sweep) return;
        const { configs: allConfigs, bestCategoryKey, bestScore: sweepBestScore,
          currentSignal, currentROCByPeriod, currentSlowROCByPeriod } = sweep;

        const pxWork = px && (effectiveFreq === "weekly" || effectiveFreq === "monthly")
          ? (downsampled.dailyIndexMap as number[]).map((j) => (px as number[])[j]) : px;
        const priceContext = {
          prices: pxWork ?? workingCloses,
          highs: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? downsampled.highs : highs,
          lows: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? downsampled.lows : lows,
          volumes: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? (downsampled.volumes ?? null) : volumes,
          dates: workingDates,
          globalIndices: globalIndexMap,
          benchmarkPrices: benchmarkSeries,
          mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
          pairLegA: mode === "pair" || mode === "pairCombo" ? legA : undefined,
          pairLegB: mode === "pair" || mode === "pairCombo" ? legB : undefined,
        };

        slots[i] = {
          ticker: ticker.ticker,
          name: ticker.name,
          configs: allConfigs,
          bestCategory: SIGNAL_META[bestCategoryKey]?.label ?? bestCategoryKey,
          bestScore: sweepBestScore,
          currentSignal,
          currentROCByPeriod,
          currentSlowROCByPeriod,
          priceContext,
        };
      } catch {} finally {
        completed++;
        setProgress({ current: completed, total: tickersToRun.length });
        if (completed % 5 === 0 || completed === tickersToRun.length) flush();
      }
    };

    let nextIdx = 0;
    await Promise.all(
      Array.from({ length: Math.min(sweepPool.size, tickersToRun.length) }, async () => {
        while (nextIdx < tickersToRun.length && !cancelRef.current) {
          await runItem(nextIdx++);
        }
      })
    );
    // Only after the lanes drain — terminating with a task in flight leaves
    // its pool.run promise unsettled forever.
    sweepPool.terminate();

    flush();
    if (runToken !== inputRunRef.current) { setRunning(false); return; }
    persistResults(slots.filter(Boolean) as any);
    rank.finish(slots.filter(Boolean));
    setRunning(false);
  }, [
    rank.clear,
    rank.finish,
    classFilteredTickers,
    filteredByUniverse,
    selectedTicker,
    pairTickerA,
    pairTickerB,
    pairComboState.pairs,
    mode,
    signalType,
    period,
    slowPeriod,
    threshold,
    slopeLookback,
    returnBasis,
    returnMode,
    bandMin,
    bandMax,
    minHold,
    frequency,
    peerLevel,
    timeframeMode,
    dateRange,
    basketTickers,
    basketMode,
    userBaskets,
    inputSelection, // was missing: a switched input series ran on the stale one
  ]);
  useOptimizerRunAll(runOptimize); // unified /optimizers "Run selected" fan-out

  // ── Evaluate function ───────────────────────────────────────────────────────

  const runEvaluate = useCallback(async () => {
    const runToken = inputRunRef.current;
    setEvaluating(true);
    setEvalResult(null);
    setEvalRanKey(null);
    const startKey = evalPlotKeyRef.current;
    setEvalPriceContext(null);

    try {
      const dates = await getDates();
      let closes: number[], highs: number[], lows: number[];
      let volumes: number[] | null = null;
      let priceDates: string[];
      let globalIndexMap: number[];
      let px: number[] | null = null; // metric input (M5): traded price aligned with closes

      if (hourlyRun) {
        const tickerSymbol = mode === "single" ? selectedTicker : mode === "basket" ? (basketMode === "combined" ? "" : basketTickers[0] ?? "") : mode === "pair" ? "" : filteredByUniverse[0]?.ticker ?? "";
        const h = tickerSymbol ? await loadHourlyOhlc(tickerSymbol, dateRange) : null;
        if (!h || h.closes.length < 700) {
          setEvaluating(false);
          return;
        }
        closes = h.closes; highs = h.highs; lows = h.lows; volumes = h.volumes; priceDates = h.labels;
        const dateIdxMap = new Map(dates.map((d, j) => [d, j] as const));
        globalIndexMap = h.sessionDates.map((d) => dateIdxMap.get(d) ?? -1);
      } else if (mode === "pair") {
        if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) {
          setEvaluating(false);
          return;
        }
        const ratio = await getYahooPairsRatio(pairTickerA, pairTickerB, dates);
        if (!ratio || ratio.indices.length < 252) {
          setEvaluating(false);
          return;
        }
        closes = ratio.prices;
        highs = ratio.prices.slice();
        lows = ratio.prices.slice();
        priceDates = ratio.indices.map((i: number) => dates[i] ?? "");
        globalIndexMap = ratio.indices.slice();
      } else if (mode === "basket") {
        if (basketTickers.length === 0) {
          setEvaluating(false);
          return;
        }
        if (basketMode === "combined") {
          const bkt = buildBasketOhlc(basketTickers, userBaskets);
          const data = await getBasketOhlc(bkt, dateRange);
          if (!data || data.closes.length < 252) {
            setEvaluating(false);
            return;
          }
          closes = data.closes;
          highs = data.highs;
          lows = data.lows;
          volumes = data.volumes;
          priceDates = data.priceDates;
          const dateIdxMap = new Map<string, number>();
          for (let j = 0; j < dates.length; j++) dateIdxMap.set(dates[j], j);
          globalIndexMap = priceDates.map((d) => dateIdxMap.get(d) ?? -1);
        } else {
          const firstTicker = basketTickers[0];
          const data = await fetchTickerPriceData(firstTicker, dates, dateRange, inputSelection);
          if (!data || data.closes.length < 252) {
            setEvaluating(false);
            return;
          }
          closes = data.closes;
          highs = data.highs.length === closes.length ? data.highs : closes.slice();
          lows = data.lows.length === closes.length ? data.lows : closes.slice();
          volumes = data.volumes;
          priceDates = data.priceDates;
          px = data.priceCloses ?? null;
          const dateIdxMap = new Map<string, number>();
          for (let j = 0; j < dates.length; j++) dateIdxMap.set(dates[j], j);
          globalIndexMap = priceDates.map((d) => dateIdxMap.get(d) ?? -1);
        }
      } else {
        const tickerSymbol = mode === "single" ? selectedTicker : filteredByUniverse[0]?.ticker ?? "";
        if (!tickerSymbol) {
          setEvaluating(false);
          return;
        }
        const data = await fetchTickerPriceData(tickerSymbol, dates, dateRange, inputSelection);
        if (!data || data.closes.length < 252) {
          setEvaluating(false);
          return;
        }
        closes = data.closes;
        highs = data.highs.length === closes.length ? data.highs : closes.slice();
        lows = data.lows.length === closes.length ? data.lows : closes.slice();
        volumes = data.volumes;
        priceDates = data.priceDates;
        px = data.priceCloses ?? null;
        const dateIdxMap = new Map<string, number>();
        for (let j = 0; j < dates.length; j++) dateIdxMap.set(dates[j], j);
        globalIndexMap = priceDates.map((d) => dateIdxMap.get(d) ?? -1);
      }

      const effectiveFreq = mode === "pair" ? "daily" : timeframeMode;
      const downsampled = downsampleWeekly(
        {
          dates: priceDates,
          highs,
          lows,
          closes,
          adjCloses: closes,
          volumes: volumes ?? undefined,
        },
        effectiveFreq
      );

      let workingCloses: number[], workingDates: string[];
      let workPx: number[] | null = px;
      // W/D + M/D: the ROC runs on weekly / monthly closes and is expanded onto daily bars,
      // as the grid does (Evaluate used to run plain daily ROC for both).
      let evalWeekly: { prices: number[]; weekIndex: number[] } | null = null;
      if (effectiveFreq === "daily" && (frequency as string).endsWith("_on_daily")) {
        evalWeekly = downsampleWeeklyLocal(closes, priceDates, frequency === "monthly_on_daily" ? "monthly" : undefined);
      }
      if (effectiveFreq === "weekly" || effectiveFreq === "monthly") {
        workingCloses = downsampled.closes;
        workingDates = downsampled.dates;
        if (px) { const p0 = px; workPx = (downsampled.dailyIndexMap as number[]).map((j) => p0[j]); }
        globalIndexMap = downsampled.dailyIndexMap.map((j: number) => globalIndexMap[j] ?? -1);
      } else {
        workingCloses = closes;
        workingDates = priceDates;
      }

      const handler = ROC_SIGNAL_HANDLERS[signalType];
      const opts: any = { period };
      if (signalType === "threshold_cross" || signalType === "threshold_reversion")
        opts.threshold = threshold;
      if (signalType === "fast_slow_cross") opts.slowPeriod = slowPeriod;
      if (signalType === "slope_curvature") opts.slopeLookback = slopeLookback;
      if (evalWeekly) {
        opts.precomputedROC = mapWeeklyToDaily(period, evalWeekly.prices, evalWeekly.weekIndex, workingCloses.length);
        if (signalType === "fast_slow_cross") opts.precomputedSlowROC = mapWeeklyToDaily(slowPeriod, evalWeekly.prices, evalWeekly.weekIndex, workingCloses.length);
      }

      const startIdx = rocWarmup(
        signalType === "fast_slow_cross"
          ? Math.max(period, slowPeriod)
          : signalType === "slope_curvature"
          ? period + slopeLookback
          : period,
        frequency as string, effectiveFreq);

      const detected = detectSignals(workingCloses, handler, opts, startIdx);
      const direction = evalSide === "long" ? "buy" : "sell";
      const signalIndices: number[] = [];
      for (const cat of handler) {
        if (SIGNAL_META[cat]?.direction === direction) {
          for (const idx of detected[cat]) signalIndices.push(idx);
        }
      }
      signalIndices.sort((a, b) => a - b);

      if (runToken !== inputRunRef.current) return; // metric switched mid-evaluate: stale
      // Signal on the metric, outcomes on price (M5); price runs: workingCloses as before.
      // Horizons stay calendar time on weekly / monthly bars (1M = 4 weeks / 1 month).
      const evalResultData = buildBacktestResult(workPx ?? workingCloses, workingDates, signalIndices, evalSide, targetReturn, minHold, undefined, "3M",
        effectiveFreq === "weekly" || effectiveFreq === "monthly" ? effectiveFreq : hourlyRun ? "hourly" : undefined);
      setEvalResult(evalResultData);
      setEvalRanKey(startKey);
      setEvalPriceContext({
        prices: workPx ?? workingCloses,
        highs: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? downsampled.highs : highs,
        lows: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? downsampled.lows : lows,
        volumes: (effectiveFreq === "weekly" || effectiveFreq === "monthly") ? (downsampled.volumes ?? null) : volumes,
        dates: workingDates,
        globalIndices: globalIndexMap,
        benchmarkPrices: null,
        mode: mode === "pair" || mode === "pairCombo" ? "pair" : "single",
        pairLegA: mode === "pair" || mode === "pairCombo" ? pairTickerA : undefined,
        pairLegB: mode === "pair" || mode === "pairCombo" ? pairTickerB : undefined,
      });
    } finally {
      setEvaluating(false);
    }
  }, [
    mode,
    pairTickerA,
    pairTickerB,
    selectedTicker,
    filteredByUniverse,
    signalType,
    period,
    slowPeriod,
    threshold,
    slopeLookback,
    returnBasis,
    targetReturn,
    minHold,
    evalSide,
    frequency,
    timeframeMode,
    dateRange,
    basketTickers,
    basketMode,
    userBaskets,
    inputSelection, // was missing (stale input series)
  ]);

  // ── Grid search ─────────────────────────────────────────────────────────────

  // Grid Search's name list (also what a nightly alert stores). Empty = nothing to run.
  const buildGridRunList = (): { tickersToRun: any[]; combinedBasket: any } => {
    let tickersToRun: any[];
    if (mode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) return { tickersToRun: [], combinedBasket: null };
      tickersToRun = [{ ticker: `${pairTickerA}/${pairTickerB}` }];
    } else if (mode === "pairCombo") {
      if (pairComboState.pairs.length === 0) return { tickersToRun: [], combinedBasket: null };
      tickersToRun = pairComboState.pairs.map((p: any) => ({
        ticker: p.label,
        name: p.label,
        pairA: p.a,
        pairB: p.b,
      }));
    } else if (mode === "single") {
      const sym = selectedTicker;
      const found = filteredByUniverse.find((t) => t.ticker === sym);
      tickersToRun = found ? [found] : sym ? [{ ticker: sym, name: sym }] : [];
    } else if (mode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) return { tickersToRun: [], combinedBasket: null };
        const bkt = buildBasketOhlc(basketTickers, userBaskets);
        tickersToRun = [{ ticker: `BASKET:${bkt.name}`, name: `BASKET:${bkt.name}` }];
      } else {
        tickersToRun = basketTickers.map(
          (t) =>
            filteredByUniverse.find((u) => u.ticker.toUpperCase() === t.toUpperCase()) ?? {
              ticker: t,
              name: t,
            }
        );
      }
    } else {
      tickersToRun = classFilteredTickers;
    }
    const combinedBasket =
      mode === "basket" && basketMode === "combined" ? buildBasketOhlc(basketTickers, userBaskets) : null;
    return { tickersToRun, combinedBasket };
  };

  const runGridSearch = useCallback(async () => {
    // Screen-this-config: a pending spec makes THIS grid search a grid of
    // exactly one config and records per-ticker firing info; a normal grid
    // search clears it.
    const screen = screenRef.current;
    screenRef.current = null;
    setLastScreen(screen);
    lastScreenFreqRef.current = String(frequency);
    setScreenFiring(new Map());
    setScreenLabel(screen?.label ?? null);
    const firingMap = new Map<string, FiringInfo>();

    if (!screen && mode === "universe" && (gridSize === "deep" || gridSize === "exhaustive")) {
      const n = buildConfigsForGridSize(gridSize).length;
      if (
        !window.confirm(
          `Grid Search (${gridSize}) will evaluate ${n} configs × ${filteredByUniverse.length} tickers. This may take several minutes. Continue?`
        )
      )
        return;
    }

    gridRunRef.current = true;
    const runToken = inputRunRef.current;
    setRunning(true);
    setGridResults([]);
    cancelRef.current = false;
    const dates = await getDates();

    const { tickersToRun, combinedBasket } = buildGridRunList();
    if (tickersToRun.length === 0) {
      setRunning(false);
      return;
    }
    if (hourlyRun && tickersToRun.length > HOURLY_MAX_NAMES) {
      setRunning(false);
      window.alert(`Hourly runs take at most ${HOURLY_MAX_NAMES} names (this scope has ${tickersToRun.length}). Narrow the scope, or use a daily / weekly frequency.`);
      return;
    }

    const gridConfigs = screen ? [screen.config] : buildConfigsForGridSize(gridSize);
    const totalWork = tickersToRun.length * gridConfigs.length;
    setProgress({ current: 0, total: totalWork });

    // Grid sweeps run in Web Workers (same rocSweep worker, "grid" message);
    // slots keep results in input order regardless of completion order.
    const sweepPool = createSweepPool(() =>
      new Worker(new URL("../workers/rocSweep.worker.ts", import.meta.url), { type: "module" }));
    const slots: (GridTickerResult | null)[] = new Array(tickersToRun.length).fill(null);
    let completed = 0;
    const flush = () => { if (runToken === inputRunRef.current) setGridResults(slots.filter((r): r is GridTickerResult => r != null)); };

    const runItem = async (i: number) => {
      const ticker = tickersToRun[i];
      const legA = mode === "pairCombo" ? ticker.pairA : pairTickerA;
      const legB = mode === "pairCombo" ? ticker.pairB : pairTickerB;

      try {
        const w = await loadRocWork(ticker, {
          mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency: frequency as string, returnBasis, peerLevel,
        }, { dates, combinedBasket });
        if (!w) return;
        const { workingCloses, workingDates, rawCloses, downsampled, weeklyData, benchmarkSeries, benchmarkBase, effectiveFreq } = w;

        const payload: RocGridSweepPayload = {
          workingCloses, workingDates, rawCloses, downsampled, weeklyData, benchmarkSeries, benchmarkBase,
          effectiveFreq, frequency: frequency as string, gridConfigs,
          returnMode, bandMin, bandMax, targetReturn, minHold,
          ...(w.priceCloses ? { priceCloses: w.priceCloses } : {}), // outcomes on price (M5)
          ...(hourlyRun ? { barsPerDay: HOURLY_BARS_PER_DAY } : {}),
        };
        const top50 = (await sweepPool.run<GridCombo[]>(
          { type: "grid", payload },
          () => runRocGridSweep(payload, (done) => {
            setProgress({ current: i * gridConfigs.length + done, total: totalWork });
          }),
          (m) => setProgress({ current: i * gridConfigs.length + m.done, total: totalWork }),
        )) ?? [];

        slots[i] = { ticker: ticker.ticker, name: ticker.name, topCombos: top50 };
        if (screen) {
          // Grid-of-one: the combo's bull/bear dates ARE the screened config's entries.
          firingMap.set(ticker.ticker, rocScreenFiring(top50, workingDates));
        }
      } catch {
      } finally {
        completed++;
        setProgress({ current: completed * gridConfigs.length, total: totalWork });
        flush();
        if (screen && runToken === inputRunRef.current) setScreenFiring(new Map(firingMap));
      }
    };

    let nextIdx = 0;
    await Promise.all(
      Array.from({ length: Math.min(sweepPool.size, tickersToRun.length) }, async () => {
        while (nextIdx < tickersToRun.length && !cancelRef.current) {
          await runItem(nextIdx++);
        }
      })
    );
    // Only after the lanes drain — terminating with a task in flight leaves
    // its pool.run promise unsettled forever.
    sweepPool.terminate();

    flush();
    if (runToken !== inputRunRef.current) { setRunning(false); return; } // metric switched: stale
    // A Screen (grid-of-one) run must not overwrite the persisted full sweep.
    if (!screen) persistGridResults(slots.filter(Boolean) as any);
    if (screen) setScreenFiring(new Map(firingMap));
    setRunning(false);
  }, [
    filteredByUniverse,
    selectedTicker,
    pairTickerA,
    pairTickerB,
    pairComboState.pairs,
    mode,
    gridSize,
    returnBasis,
    returnMode,
    bandMin,
    bandMax,
    minHold,
    frequency,
    peerLevel,
    timeframeMode,
    dateRange,
    basketTickers,
    basketMode,
    userBaskets,
    classFilteredTickers,
    inputSelection, // was missing (stale input series)
  ]);

  // ── Input Series metric (docs/metric-expansion-plan.md M5) ──
  const onInputSelectionChange = (next: any) => {
    if (inputMetricOf(next) !== inputMetricOf(inputSelection)) {
      inputRunRef.current++;
      setResults([]);
      setGridResults([]);
      rank.clear();
      setScreenFiring(new Map());
      setEvalResult(null);
      setEvalPriceContext(null);
    }
    setInputSelection(next);
  };
  const runOnPriceMode = mode === "pair" || mode === "pairCombo" || (mode === "basket" && basketMode === "combined");
  const inputMetric = runOnPriceMode ? null : inputMetricOf(inputSelection);
  const metricNote: string | null = !signalNote(inputSelection) ? null
    : runOnPriceMode ? `${inputMetricOf(inputSelection)} ignored: pairs/baskets run on price`
    : signalNote(inputSelection);
  /** Metric runs plot on the metric (the signal series); price runs unchanged. */
  const metricSeriesFor = (ticker: string) => (inputMetric && !ticker.includes("/") ? metricHandoffSeries(inputSelection) : undefined);

  // ── Research → Charts / Screen hand-offs ──
  const rowFiring = useCallback((tr: TickerResult, cat: CategoryResult | null | undefined): FiringInfo | undefined => {
    if (!cat?.signalDates) return undefined;
    const dir: "up" | "down" = SIGNAL_META[cat.category]?.direction === "sell" ? "down" : "up";
    return firingFromDates(cat.signalDates.map((d) => ({ date: d.date, direction: dir })), tr.priceContext?.dates ?? tr.axisTail ?? null);
  }, []);

  /** Plot a result row's best config for one side: roc indicator(s) + the row's dated entries. */
  const plotRowOnCharts = useCallback((tr: TickerResult, best: { cfg: ConfigResult; cat: CategoryResult } | null) => {
    if (!best || !canPlotTicker(tr.ticker)) return;
    const info = rowFiring(tr, best.cat);
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: tr.ticker,
      series: metricSeriesFor(tr.ticker),
      label: `${best.cfg.configLabel} · ${best.cat.label}`,
      source: "research:roc",
      indicators: rocConfigIndicators(best.cfg.config, handoffFreq(frequency as string)),
      signals: info?.signals,
    });
  }, [inputSelection, rowFiring, frequency, inputMetric]);

  /** Plot a Screen (grid-of-one) row: the screened config + its bull/bear dates. */
  const plotGridRowOnCharts = useCallback((gr: GridTickerResult) => {
    const combo = gr.topCombos[0];
    if (!combo || !canPlotTicker(gr.ticker)) return;
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: gr.ticker,
      series: metricSeriesFor(gr.ticker),
      label: combo.configLabel,
      source: "research:roc",
      indicators: rocConfigIndicators(combo.config, handoffFreq(frequency as string)),
      signals: screenFiring.get(gr.ticker)?.signals,
    });
  }, [inputSelection, frequency, screenFiring, inputMetric]);

  /** Copy a row's best config into the Evaluate inputs and grid-search the current scope with that ONE config. */
  const screenConfig = useCallback((cfg: ConfigResult | undefined) => {
    if (running || !cfg) return;
    const c = cfg.config;
    setSignalType(c.signalType); setPeriod(c.period);
    if (typeof c.slowPeriod === "number") setSlowPeriod(c.slowPeriod);
    if (typeof c.threshold === "number") setThreshold(c.threshold);
    if (typeof c.slopeLookback === "number") setSlopeLookback(c.slopeLookback);
    setFiringFilter("recent");
    screenRef.current = { config: { ...c }, label: cfg.configLabel };
    void runGridSearch();
  }, [running, runGridSearch]);
  /** Universe ranking → Screen: the real config from the name where it scored best. */
  const screenFromRanking = (r: MaPairRankRow) => {
    const row = results.find((x) => x.ticker === r.topTicker) ?? results[0];
    const cfg = row?.configs?.find((c) => c.configLabel === r.label);
    if (cfg) screenConfig(cfg);
  };

  const evalPlotTicker = useMemo(() => {
    const t = mode === "pair" ? "" : mode === "single" ? selectedTicker : mode === "basket" ? (basketMode === "combined" ? "" : basketTickers[0] ?? "") : filteredByUniverse[0]?.ticker ?? "";
    return canPlotTicker(t) ? t : "";
  }, [mode, selectedTicker, basketMode, basketTickers, filteredByUniverse]);

  const evalPlotKey = useMemo(
    () => JSON.stringify([evalPlotTicker, evalSide, signalType, period, slowPeriod, threshold, slopeLookback, frequency]),
    [evalPlotTicker, evalSide, signalType, period, slowPeriod, threshold, slopeLookback, frequency]);
  evalPlotKeyRef.current = evalPlotKey;
  const evalPlotStale = evalRanKey !== evalPlotKey;

  const plotEvalOnCharts = useCallback(() => {
    if (!evalResult || !evalPlotTicker || evalPlotStale) return;
    const dir: "up" | "down" = evalSide === "long" ? "up" : "down";
    const signals = ((evalResult.signals ?? []) as Array<{ date?: string }>)
      .filter((s) => typeof s.date === "string" && s.date)
      .map((s) => ({ date: s.date as string, direction: dir }));
    const cfg: RocConfig = { signalType, period, slowPeriod, threshold, slopeLookback };
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: evalPlotTicker,
      series: metricSeriesFor(evalPlotTicker),
      label: buildConfigLabel(cfg),
      source: "research:roc",
      indicators: rocConfigIndicators(cfg, handoffFreq(frequency as string)),
      signals,
    });
  }, [inputSelection, evalResult, evalPlotTicker, evalPlotStale, evalSide, signalType, period, slowPeriod, threshold, slopeLookback, frequency, inputMetric]);

  // ── Column filters (header popovers) ────────────────────────────────────────
  const mainColumns = useMemo<FilterColumn<RocMainRow>[]>(() => {
    const sum = (r: RocMainRow) => r.best?.cat.summary ?? null;
    const hz = FORWARD_HORIZONS.filter((_: any, i: number) => i >= 2);
    return [
      { key: "ticker", type: "text", label: "Ticker", get: (r) => r.tr.ticker },
      { key: "currentSignal", type: "cat", label: optFilterLabel("signalNow"), get: (r) => (r.best ? r.currentSig : null) },
      { key: "side", type: "cat", label: optFilterLabel("side"), get: (r) => (r.side === "long" ? "Long" : "Short") },
      { key: "bestConfig", type: "text", label: optFilterLabel("bestConfig"), get: (r) => r.best?.cfg.configLabel ?? null },
      { key: "bestSignal", type: "cat", label: optFilterLabel("bestSignal"), get: (r) => r.best?.cat.label ?? null },
      { key: "signals", type: "num", label: optFilterLabel("signals"), get: (r) => sum(r)?.count ?? null },
      ...hz.map((h: any): FilterColumn<RocMainRow> => ({
        key: `hit-${h.label}`, type: "num", label: optFilterLabel("hit", { h: h.label, band: returnMode === "band" }),
        get: (r) => {
          const s = sum(r);
          if (!s) return null;
          return pct100(returnMode === "band" ? s.bandHitRate?.[h.label] ?? s.hitRate[h.label] : s.hitRate[h.label]);
        },
      })),
      ...hz.map((h: any): FilterColumn<RocMainRow> => ({
        key: `avg-${h.label}`, type: "num", label: optFilterLabel("avg", { h: h.label }), get: (r) => pct100(sum(r)?.avgReturn[h.label]),
      })),
      ...hz.map((h: any): FilterColumn<RocMainRow> => ({
        key: `pf-${h.label}`, type: "num", label: optFilterLabel("pf", { h: h.label }), get: (r) => sum(r)?.profitFactor[h.label] ?? null,
      })),
      { key: "score", type: "num", label: optFilterLabel("score"), get: (r) => (r.best ? r.best.score : null) },
    ];
  }, [returnMode]);
  const cfMain = useColumnFilters(mainColumns, { persistKey: "roc-opt-results" });
  const cfGridLong = useColumnFilters(GRID_LONG_COLUMNS, { persistKey: "roc-opt-grid-long" });
  const cfGridShort = useColumnFilters(GRID_SHORT_COLUMNS, { persistKey: "roc-opt-grid-short" });

  // ── Workspace tab serialization ─────────────────────────────────────────────

  const captureInputs = useCallback(
    () => ({
      selectedTicker,
      targetReturn,
      signalType,
      period,
      slowPeriod,
      threshold,
      slopeLookback,
      mode,
      results: persistedSnapshot(),
      expandedTicker,
      sortBy,
      runSort,
      gridLongSort,
      gridShortSort,
      returnMode,
      bandMin,
      bandMax,
      minHold,
      minSignals,
      gridResults: gridSnapshot(),
      expandedGridTicker,
      frequency,
      returnBasis,
      peerLevel,
      gridSize,
      timeframe: timeframeMode,
      pairTickerA,
      pairTickerB,
      basketTickers,
      basketSourceId,
      basketMode,
      pairCombo: pairComboState.serialize(),
      inputSelection,
      colFiltersMain: cfMain.filters,
      colFiltersGridLong: cfGridLong.filters,
      colFiltersGridShort: cfGridShort.filters,
      universePin: universePin.serialize(),
    }),
    [
      selectedTicker,
      targetReturn,
      signalType,
      period,
      slowPeriod,
      threshold,
      slopeLookback,
      mode,
      results,
      expandedTicker,
      sortBy,
      runSort,
      gridLongSort,
      gridShortSort,
      returnMode,
      bandMin,
      bandMax,
      minHold,
      minSignals,
      gridResults,
      expandedGridTicker,
      frequency,
      returnBasis,
      peerLevel,
      gridSize,
      timeframeMode,
      pairTickerA,
      pairTickerB,
      basketTickers,
      basketSourceId,
      basketMode,
      pairComboState,
      inputSelection,
      cfMain.filters,
      cfGridLong.filters,
      cfGridShort.filters,
      universePin.serialize,
    ]
  );

  const applyInputs = useCallback(
    (data: any) => {
      if (!data) return;
      if (data.selectedTicker) {
        setSelectedTicker(data.selectedTicker);
        tickerSetRef.current = true;
      }
      if (typeof data.targetReturn === "number") setTargetReturn(data.targetReturn);
      if (data.returnMode) setReturnMode(data.returnMode);
      if (typeof data.bandMin === "number") setBandMin(data.bandMin);
      if (typeof data.bandMax === "number") setBandMax(data.bandMax);
      if (typeof data.minHold === "number") setMinHold(data.minHold);
      if (typeof data.minSignals === "number") setMinSignals(Math.max(0, data.minSignals | 0));
      if (data.signalType) setSignalType(data.signalType);
      if (
        data.frequency === "daily" ||
        data.frequency === "weekly" ||
        data.frequency === "monthly" ||
        data.frequency.endsWith("_on_daily") || data.frequency === "monthly_on_daily" || data.frequency === "hourly"
      )
        setFrequency(data.frequency);
      else if (data.timeframe === "weekly" && data.frequency === undefined)
        setFrequency("weekly");
      if (typeof data.period === "number") setPeriod(data.period);
      if (typeof data.slowPeriod === "number") setSlowPeriod(data.slowPeriod);
      if (typeof data.threshold === "number") setThreshold(data.threshold);
      if (typeof data.slopeLookback === "number") setSlopeLookback(data.slopeLookback);
      if (
        data.mode === "single" ||
        data.mode === "universe" ||
        data.mode === "pair" ||
        data.mode === "pairCombo" ||
        data.mode === "basket"
      )
        setMode(data.mode);
      if (data.pairCombo) pairComboState.hydrate(data.pairCombo);
      if (typeof data.pairTickerA === "string") setPairTickerA(data.pairTickerA);
      if (typeof data.pairTickerB === "string") setPairTickerB(data.pairTickerB);
      if (Array.isArray(data.basketTickers))
        setBasketTickers(data.basketTickers.filter((t: any) => typeof t === "string"));
      if (typeof data.basketSourceId === "string") setBasketSourceId(data.basketSourceId);
      if (data.basketMode === "stocks" || data.basketMode === "combined")
        setBasketMode(data.basketMode);
      if (Array.isArray(data.results)) setResults(data.results);
      if (data.expandedTicker !== undefined) setExpandedTicker(data.expandedTicker);
      if (data.sortBy) setSortBy(data.sortBy);
      if (data.runSort?.col && data.runSort?.dir) setRunSort(data.runSort);
      if (data.gridLongSort?.col && data.gridLongSort?.dir) setGridLongSort(data.gridLongSort);
      if (data.gridShortSort?.col && data.gridShortSort?.dir) setGridShortSort(data.gridShortSort);
      if (Array.isArray(data.gridResults)) setGridResults(data.gridResults);
      if (data.expandedGridTicker !== undefined) setExpandedGridTicker(data.expandedGridTicker);
      if (data.returnBasis === "absolute" || data.returnBasis === "relative")
        setReturnBasis(data.returnBasis);
      if (typeof data.peerLevel === "string" && CLASSIFICATION_DIMENSION_KEYS.includes(data.peerLevel))
        setPeerLevel(data.peerLevel);
      if (
        data.gridSize === "quick" ||
        data.gridSize === "standard" ||
        data.gridSize === "deep" ||
        data.gridSize === "exhaustive"
      )
        setGridSize(data.gridSize);
      if (data.inputSelection && typeof data.inputSelection === "object") {
        const sel = parseInputSelection(data.inputSelection); // all current + legacy shapes
        if (sel) setInputSelection(sel);
      }
      if (data.colFiltersMain !== undefined) cfMain.setAll(data.colFiltersMain);
      if (data.colFiltersGridLong !== undefined) cfGridLong.setAll(data.colFiltersGridLong);
      if (data.colFiltersGridShort !== undefined) cfGridShort.setAll(data.colFiltersGridShort);
      if ("universePin" in data) universePin.hydrate(data.universePin);
    },
    [pairComboState, cfMain.setAll, cfGridLong.setAll, cfGridShort.setAll, universePin.hydrate]
  );

  const [wsSave, wsLoad] = useRankWorkspace(captureInputs, applyInputs, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals);
  useWorkspaceTab("roc-optimizer", wsSave, wsLoad);

  const captureInputsForPreset = useCallback(() => {
    const all = captureInputs();
    const {
      selectedTicker: _s,
      pairTickerA: _a,
      pairTickerB: _b,
      results: _r,
      gridResults: _g,
      expandedTicker: _et,
      expandedGridTicker: _egt,
      sortBy: _sb,
      runSort: _rs,
      gridLongSort: _gls,
      gridShortSort: _gss,
      evalResult: _er,
      evalTriggerKey: _etk,
      evalFilterKeys: _efk,
      ...rest
    } = all as any;
    return rest;
  }, [captureInputs]);

  const applyInputsFromPreset = useCallback((data: any) => applyInputs(data), [applyInputs]);

  // ── Derived sorted results ──────────────────────────────────────────────────

  const resultsWithBest = useMemo(
    () =>
      results.map((tr) => ({
        ...tr,
        configs: tr.configs.map((cfg) => {
          let bestScore = -Infinity, bestRank = -Infinity;
          let bestCat = cfg.categories[0];
          for (const cat of cfg.categories) {
            const dir = SIGNAL_META[cat.category]?.direction === "sell" ? "sell" : "buy";
            const rk = rankValueByMode(cat.summary, cat.composite.score, dir, scoreWeights);
            if (rk > bestRank) {
              bestRank = rk;
              bestScore = pickBestByRankMode(cat.summary, cat.composite.score, dir, scoreWeights);
              bestCat = cat;
            }
          }
          return { ...cfg, bestScore, bestRank, bestCategory: bestCat.category };
        }),
      })),
    [results, scoreWeights]
  );

  const resultsWithLongShortBest = useMemo(
    () =>
      resultsWithBest.map((tr) => {
        const getBest = (side: "long" | "short") => {
          let bestScore = -1, bestRank = -Infinity;
          let bestCfg: ConfigResult | null = null;
          let bestCat: CategoryResult | null = null;
          for (const cfg of tr.configs) {
            const cat = getBestCategoryForSide(cfg, side);
            if (!cat || cat.summary.count === 0) continue;
            // Rank by picks the config; the shown score stays the composite.
            const rk = rocSideRank(cat, side, scoreWeights);
            if (rk > bestRank) {
              bestRank = rk;
              bestScore = cat.composite.score;
              bestCfg = cfg as any;
              bestCat = cat;
            }
          }
          return bestCfg && bestCat ? { cfg: bestCfg, cat: bestCat, score: bestScore } : null;
        };
        return { tr, longBest: getBest("long"), shortBest: getBest("short") };
      }),
    [resultsWithBest, scoreWeights]
  );

  const getSortValue = (row: (typeof resultsWithLongShortBest)[0], col: string): any => {
    const { tr, longBest, shortBest } = row;
    const best = longBest && shortBest ? (longBest.score >= shortBest.score ? longBest : shortBest) : longBest ?? shortBest;
    const summary = best?.cat.summary ?? null;
    switch (col) {
      case "ticker":
        return tr.ticker;
      case "currentSignal":
        return tr.currentSignal;
      case "side":
        return best === longBest ? "Long" : "Short";
      case "bestConfig":
        return best?.cfg.configLabel ?? "";
      case "bestSignal":
        return best?.cat.label ?? "";
      case "signals":
        return best?.cat.summary.count ?? -1;
      case "score":
        return Math.max(longBest?.score ?? -1, shortBest?.score ?? -1);
      default: {
        const m = col.match(/^(hit|avg|pf)-(1M|2M|3M|6M)$/);
        if (!m || !summary) return -Infinity;
        const [, type, hz] = m;
        return type === "hit"
          ? returnMode === "band"
            ? summary.bandHitRate?.[hz] ?? summary.hitRate[hz]
            : summary.hitRate[hz]
          : type === "avg"
          ? summary.avgReturn[hz]
          : type === "pf"
          ? summary.profitFactor[hz]
          : -Infinity;
      }
    }
  };

  const sortedResults = useMemo(() => {
    const filterLower = filterText.trim().toLowerCase();
    const filtered = filterLower
      ? resultsWithLongShortBest.filter(
          (r) =>
            r.tr.ticker.toLowerCase().includes(filterLower) ||
            (r.tr.name && r.tr.name.toLowerCase().includes(filterLower))
        )
      : [...resultsWithLongShortBest];
    const { col, dir } = runSort;
    filtered.sort((a, b) => {
      const va = getSortValue(a, col);
      const vb = getSortValue(b, col);
      let diff = 0;
      if (typeof va === "string" || typeof vb === "string") {
        diff = String(va).localeCompare(String(vb));
      } else {
        diff = va - vb;
      }
      return dir === "asc" ? diff : -diff;
    });
    return filtered;
  }, [resultsWithLongShortBest, runSort, filterText, returnMode]);

  // Side-level rows (long + short per ticker, in ticker sort order) after the page-level
  // firing filter → column filters. Order is preserved, so the ticker sort still holds.
  const mainBaseRows = useMemo<RocMainRow[]>(() => {
    const out: RocMainRow[] = [];
    for (const { tr, longBest, shortBest } of sortedResults) {
      for (const [side, best] of [["long", longBest], ["short", shortBest]] as const) {
        if (firingFilter !== "all" && !firingMatches(rowFiring(tr, best?.cat), false, firingFilter, firingBars)) continue;
        out.push({ tr, side, best: best as RocMainRow["best"], currentSig: getTickerCurrentSignal(tr, best?.cfg.config, signalType) });
      }
    }
    return out;
  }, [sortedResults, firingFilter, firingBars, rowFiring, signalType]);
  const mainRows = useMemo(() => cfMain.apply(mainBaseRows), [cfMain.apply, mainBaseRows]);
  const mainTickerCount = useMemo(() => new Set(mainRows.map((r) => r.tr.ticker)).size, [mainRows]);

  const handleRunSortColumn = (col: string) => {
    setRunSort((prev) =>
      prev.col === col
        ? { col, dir: prev.dir === "desc" ? "asc" : "desc" }
        : {
            col,
            dir:
              col === "ticker" ||
              col === "currentSignal" ||
              col === "side" ||
              col === "bestConfig" ||
              col === "bestSignal"
                ? "asc"
                : "desc",
          }
    );
  };

  const exportCsv = () => {
    const horizons = FORWARD_HORIZONS.filter((_: any, i: number) => i >= 2);
    const rows: any[] = [];
    // Export exactly the rows shown (firing filter + column filters applied).
    for (const row of mainRows) {
      const { tr, side } = row;
      {
        let bestCfg: ConfigResult | null = null;
        let bestCat: CategoryResult | null = null;
        let bestScore = -1, bestRank = -Infinity;
        for (const cfg of tr.configs) {
          const cat = getBestCategoryForSide(cfg as any, side);
          if (!cat || cat.summary.count === 0) continue;
          const rk = rocSideRank(cat, side, scoreWeights);
          if (rk > bestRank) {
            bestRank = rk;
            bestScore = cat.composite.score;
            bestCfg = cfg as any;
            bestCat = cat;
          }
        }
        const summary = bestCat?.summary;
        const rowData: any = {
          ticker: tr.ticker,
          name: tr.name,
          side: side === "long" ? "Long" : "Short",
          currentSignal: tr.currentSignal,
          bestConfig: bestCfg?.configLabel ?? "",
          bestSignal: bestCat?.label ?? "",
          score: bestScore < 0 ? null : bestScore,
        };
        horizons.forEach((h: any) => {
          rowData[`hitRate_${h.label}`] = summary?.hitRate[h.label] ?? null;
          rowData[`avgReturn_${h.label}`] = summary?.avgReturn[h.label] ?? null;
          rowData[`pf_${h.label}`] = summary?.profitFactor[h.label] ?? null;
        });
        rows.push(rowData);
      }
    }
    const keys = Object.keys(rows[0] || {});
    const csv = [
      keys.join(","),
      ...rows.map((r) =>
        keys
          .map((k) => `"${String(r[k] ?? "").replace(/"/g, '""')}"`)
          .join(",")
      ),
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = "roc_optimizer.csv";
    a.click();
  };

  // ── Config count for current signal type ────────────────────────────────────

  const configCountForSignalType =
    signalType === "zero_cross"
      ? ZERO_CROSS_PERIODS.length
      : signalType === "threshold_cross" || signalType === "threshold_reversion"
      ? ZERO_CROSS_PERIODS.length * THRESHOLD_VALUES.length
      : signalType === "fast_slow_cross"
      ? FAST_SLOW_PAIRS.length
      : ZERO_CROSS_PERIODS.length * SLOPE_LOOKBACKS.length;

  const gridConfigCount = useMemo(() => buildConfigsForGridSize(gridSize).length, [gridSize]);

  const evalLabel = useMemo(() => {
    let paramsStr = `(${period})`;
    if (signalType === "fast_slow_cross") paramsStr = `(${period},${slowPeriod})`;
    else if (signalType === "threshold_cross" || signalType === "threshold_reversion")
      paramsStr = `(${period}, t=${(threshold * 100).toFixed(1)}%)`;
    else if (signalType === "slope_curvature") paramsStr = `(${period}, slb=${slopeLookback})`;
    return `ROC ${signalType}${paramsStr} [${evalSide}]`;
  }, [signalType, period, slowPeriod, threshold, slopeLookback, evalSide]);

  const evalTickerLabel = useMemo(
    () =>
      mode === "pair"
        ? `${pairTickerA || "A"}/${pairTickerB || "B"}`
        : mode === "single"
        ? selectedTicker || "—"
        : filteredByUniverse[0]?.ticker || "—",
    [mode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse]
  );

  // ── Render ──────────────────────────────────────────────────────────────────

  const horizonsFiltered = FORWARD_HORIZONS.filter((_: any, i: number) => i >= 2);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header / tab bar */}
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card flex items-center gap-3">
        <h2 className="text-sm font-bold text-foreground tracking-tight">ROC</h2>
        <div className="flex gap-px">
          <Hinted id="roc-view-optimize"><button
            data-testid="roc-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${
              activeTab === "optimize"
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:text-foreground border border-border"
            }`}
            onClick={() => setActiveTab("optimize")}
          >
            Optimize
          </button></Hinted>
          <Hinted id="roc-view-evaluate"><button
            data-testid="roc-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${
              activeTab === "evaluate"
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:text-foreground border border-border"
            }`}
            onClick={() => setActiveTab("evaluate")}
          >
            Evaluate
          </button></Hinted>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {activeTab === "optimize"
            ? "Search ROC parameter space by hit rate"
            : "Score one specific ROC setup"}
        </span>
      </div>

      {activeTab === "evaluate" ? (
        <>
          {/* Evaluate controls */}
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              {/* Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  <Hinted id="roc-eval-mode-single"><button data-testid="roc-eval-mode-single"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      mode === "single"
                        ? "bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setMode("single")}
                  >
                    Single
                  </button></Hinted>
                  <Hinted id="roc-eval-mode-pair"><button data-testid="roc-eval-mode-pair"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      mode === "pair"
                        ? "bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setMode("pair")}
                  >
                    Pair
                  </button></Hinted>
                </div>
              </div>
              {/* Ticker pickers */}
              {mode === "single" && (
                <div className="flex items-end gap-2">
                  <div className={isBasketTicker(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                    <UnifiedTickerPicker
                      tickers={filteredByUniverse}
                      value={isBasketTicker(selectedTicker) ? "" : selectedTicker}
                      onChange={setSelectedTicker}
                      label="Ticker"
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket</label>
                    <BasketTickerPill
                      activeTicker={selectedTicker}
                      onSelectTicker={setSelectedTicker}
                      fallbackTicker={filteredByUniverse[0]?.ticker ?? null}
                    />
                  </div>
                </div>
              )}
              {mode === "pair" && (
                <>
                  <UnifiedTickerPicker
                    tickers={filteredByUniverse}
                    value={pairTickerA}
                    onChange={setPairTickerA}
                    label="Ticker A"
                  />
                  <UnifiedTickerPicker
                    tickers={filteredByUniverse}
                    value={pairTickerB}
                    onChange={setPairTickerB}
                    label="Ticker B"
                  />
                </>
              )}
              {(mode === "single" || mode === "universe" || (mode === "basket" && basketMode !== "combined")) && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input Series</label>
                  <InputSeriesPicker value={inputSelection} onChange={onInputSelectionChange} family="roc-eval" label="" symbols={mode === "single" ? metricCoverageSymbols(selectedTicker) : undefined} allowMetric />
                </div>
              )}
              {/* Side */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Side</label>
                <div className="flex gap-px">
                  <Hinted id="roc-eval-side-long"><button data-testid="roc-eval-side-long"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      evalSide === "long" ? "bg-emerald-700 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setEvalSide("long")}
                  >
                    Long
                  </button></Hinted>
                  <Hinted id="roc-eval-side-short"><button data-testid="roc-eval-side-short"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      evalSide === "short" ? "bg-red-600 text-white" : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setEvalSide("short")}
                  >
                    Short
                  </button></Hinted>
                </div>
              </div>
              {/* Signal */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Signal</label>
                <Hinted id="roc-eval-signal-type"><select data-testid="roc-eval-signal-type"
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground"
                  value={signalType}
                  onChange={(e) => setSignalType(e.target.value)}
                >
                  <option value="zero_cross">Zero Cross</option>
                  <option value="threshold_cross">Threshold Cross</option>
                  <option value="threshold_reversion">Threshold Reversion</option>
                  <option value="fast_slow_cross">Fast/Slow Cross</option>
                  <option value="slope_curvature">Slope/Curvature</option>
                </select></Hinted>
                <HintExplainer id="roc-eval-signal-type" />
              </div>
              {/* Period */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Period</label>
                <Hinted id="roc-eval-period"><input data-testid="roc-eval-period"
                  type="number"
                  min={2}
                  max={400}
                  value={period}
                  onChange={(e) => setPeriod(parseInt(e.target.value) || 14)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]"
                /></Hinted>
              </div>
              {signalType === "fast_slow_cross" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Slow</label>
                  <Hinted id="roc-eval-slow-period"><input data-testid="roc-eval-slow-period"
                    type="number"
                    min={3}
                    max={400}
                    value={slowPeriod}
                    onChange={(e) => setSlowPeriod(parseInt(e.target.value) || 50)}
                    className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]"
                  /></Hinted>
                </div>
              )}
              {(signalType === "threshold_cross" || signalType === "threshold_reversion") && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Threshold</label>
                  <Hinted id="roc-eval-threshold"><input data-testid="roc-eval-threshold"
                    type="number"
                    step={0.01}
                    min={0.01}
                    value={threshold}
                    onChange={(e) => setThreshold(parseFloat(e.target.value) || 0.05)}
                    className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]"
                  /></Hinted>
                </div>
              )}
              {signalType === "slope_curvature" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Slope LB</label>
                  <Hinted id="roc-eval-slope-lb"><input data-testid="roc-eval-slope-lb"
                    type="number"
                    min={2}
                    max={50}
                    value={slopeLookback}
                    onChange={(e) => setSlopeLookback(parseInt(e.target.value) || 5)}
                    className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]"
                  /></Hinted>
                </div>
              )}
              {/* Target % */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target %</label>
                <Hinted id="roc-eval-target"><input data-testid="roc-eval-target"
                  type="number"
                  step={0.5}
                  min={0.5}
                  value={+(targetReturn * 100).toFixed(4)}
                  onChange={(e) => setTargetReturn((parseFloat(e.target.value) || 5) / 100)}
                 
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[70px]"
                /></Hinted>
              </div>
              {/* Hold */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Hold</label>
                <Hinted id="roc-eval-hold"><input data-testid="roc-eval-hold"
                  type="number"
                  min={0}
                  value={minHold}
                  onChange={(e) => setMinHold(parseInt(e.target.value) || 0)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                /></Hinted>
              </div>
              {/* Date range */}
              <div className="flex items-center gap-1">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
                <div className="flex items-center gap-0.5">
                  {DATE_PRESETS.map((p: any) => (
                    <Hinted key={p.value} id={`roc-eval-date-preset-${p.value}`}><button
                     
                      data-testid={`roc-eval-date-preset-${p.value}`}
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                        datePreset === p.value
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground border border-border hover:text-foreground"
                      }`}
                      onClick={() => {
                        setDatePreset(p.value);
                        setDateRange(createDateRangeFromPreset(p.value));
                      }}
                    >
                      {p.label}
                    </button></Hinted>
                  ))}
                </div>
                <DateInput
                  data-testid="roc-eval-date-start"
                  value={dateRange.start}
                  onChange={(v) => {
                    setDatePreset("custom");
                    setDateRange({ ...dateRange, start: v });
                  }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
                />
                <span className="text-[10px] font-mono text-muted-foreground">→</span>
                <DateInput
                  data-testid="roc-eval-date-end"
                  value={dateRange.end}
                  onChange={(v) => {
                    setDatePreset("custom");
                    setDateRange({ ...dateRange, end: v });
                  }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
                />
              </div>
              {/* Run */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"> </label>
                <Hinted id="roc-eval-run"><button
                  data-testid="roc-eval-run"
                  className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  onClick={runEvaluate}
                  disabled={evaluating}
                >
                  {evaluating ? "Evaluating…" : "Evaluate"}
                </button></Hinted>
              </div>
            </div>
          </div>
          {/* Evaluate results */}
          <div className="flex-1 overflow-auto p-4 space-y-3">
            {evalResult && (
              <div className="flex items-center gap-2">
                <Hinted id="plot-on-charts-eval" hint={hourlyRun ? HOURLY_PLOT_HINT : !evalPlotTicker ? { does: "Combined baskets have no chartable series" } : evalPlotStale ? { does: EVAL_STALE_TITLE } : undefined}><button
                  type="button"
                  data-testid="plot-on-charts-eval"
                  disabled={!evalPlotTicker || evalPlotStale || hourlyRun}
                  onClick={plotEvalOnCharts}
                 
                  className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                >
                  <LineChart className="w-3 h-3" /> Plot on Charts
                </button></Hinted>
              </div>
            )}
            <EvaluatorPanelResult
              result={evalResult}
              loading={evaluating}
              setupLabel={evalLabel}
              tickerLabel={evalTickerLabel}
              signalNote={metricNote}
            />
            {evalResult && evalPriceContext && evalResult.profiles.length >= 10 ? (
              <EvaluatorPanelLoader
                ticker={
                  evalPriceContext.mode === "pair"
                    ? evalPriceContext.pairLegA || ""
                    : selectedTicker || filteredByUniverse[0]?.ticker || ""
                }
                priceContext={evalPriceContext}
                signals={evalResult.profiles}
                direction={evalSide === "long" ? "buy" : "sell"}
                title={`Hit Conditions — ${evalLabel} on ${evalTickerLabel}`}
                useBand={false}
              />
            ) : null}
          </div>
        </>
      ) : (
        <>
          {/* PresetBar */}
          <PresetBar kind="roc" {...rankPresetProps(captureInputsForPreset, applyInputsFromPreset, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals)} universe={() => (mode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : mode === "basket" ? basketTickers : null)} pin={universePin} />

          {/* Optimize controls */}
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-center gap-4 flex-wrap">
              {/* Info bar */}
              <div className="flex items-center gap-2">
                <p className="text-[10px] text-muted-foreground">Rate of Change momentum signals</p>
                <span className="inline-flex items-center gap-1 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                  <svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="12" cy="12" r="10" />
                  </svg>
                  Alert price store
                </span>
                {lastFetchedAt && (
                  <span className="text-[9px] font-mono text-muted-foreground">
                    Last fetched: {Math.round((Date.now() - lastFetchedAt) / 60000)}m ago
                  </span>
                )}
                <Hinted id="roc-refresh"><button data-testid="roc-refresh"
                  onClick={async () => {
                    const t = selectedTicker;
                    if (t) {
                      setRefreshing(true);
                      try {
                        await refreshTickerData(t);
                        setLastFetchedAt(Date.now());
                      } catch {} finally {
                        setRefreshing(false);
                      }
                    }
                  }}
                  disabled={refreshing}
                 
                  className="text-[9px] font-mono px-1.5 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                >
                  {refreshing ? "…" : "↻"}
                </button></Hinted>
              </div>

              {/* Signal type */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Signal Type</label>
                <div className="flex gap-px">
                  {["zero_cross", "threshold_cross", "threshold_reversion", "fast_slow_cross", "slope_curvature"].map(
                    (t) => (
                      <Hinted key={t} id={`signal-type-${t}`}><button
                       
                        data-testid={`signal-type-${t}`}
                        className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                          signalType === t
                            ? "bg-primary text-primary-foreground"
                            : "bg-background text-muted-foreground hover:text-foreground border border-border"
                        }`}
                        onClick={() => setSignalType(t)}
                        disabled={running}
                      >
                        {t === "zero_cross"
                          ? "Zero Cross"
                          : t === "threshold_cross"
                          ? "Threshold"
                          : t === "threshold_reversion"
                          ? "Thresh Rev"
                          : t === "fast_slow_cross"
                          ? "Fast/Slow"
                          : "Slope/Curv"}
                      </button></Hinted>
                    )
                  )}
                </div>
              </div>

              {/* Period */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  {signalType === "fast_slow_cross" ? "Fast Period" : "Period"}
                </label>
                <Hinted id="roc-period"><input
                  type="number"
                  min={2}
                  max={400}
                  step={1}
                  data-testid="roc-period"
                  className="text-xs font-mono bg-background border border-border rounded px-1.5 py-1 w-14"
                  value={period}
                  onChange={(e) => setPeriod(Math.max(2, Math.min(400, Math.floor(Number(e.target.value) || 2))))}
                  disabled={running}
                 
                /></Hinted>
              </div>

              {signalType === "fast_slow_cross" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Slow Period</label>
                  <Hinted id="roc-slow-period"><input
                    type="number"
                    min={2}
                    max={400}
                    step={1}
                    data-testid="roc-slow-period"
                    className="text-xs font-mono bg-background border border-border rounded px-1.5 py-1 w-14"
                    value={slowPeriod}
                    onChange={(e) => setSlowPeriod(Math.max(2, Math.min(400, Math.floor(Number(e.target.value) || 2))))}
                    disabled={running}
                   
                  /></Hinted>
                </div>
              )}

              {(signalType === "threshold_cross" || signalType === "threshold_reversion") && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Threshold %</label>
                  <Hinted id="roc-threshold"><input
                    type="number"
                    min={0.1}
                    max={50}
                    step={0.1}
                    data-testid="roc-threshold"
                    className="text-xs font-mono bg-background border border-border rounded px-1.5 py-1 w-16"
                    value={(threshold * 100).toFixed(1)}
                    onChange={(e) => setThreshold(Math.max(0.001, Math.min(0.5, Number(e.target.value) / 100)))}
                    disabled={running}
                   
                  /></Hinted>
                </div>
              )}

              {signalType === "slope_curvature" && (
                <div className="flex flex-col gap-0.5">
                  <label
                    className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"
                  >
                    Slope LB
                  </label>
                  <Hinted id="roc-slope-lookback"><input
                    type="number"
                    min={1}
                    max={100}
                    step={1}
                    data-testid="roc-slope-lookback"
                    className="text-xs font-mono bg-background border border-border rounded px-1.5 py-1 w-12"
                    value={slopeLookback}
                    onChange={(e) => setSlopeLookback(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
                    disabled={running}
                   
                  /></Hinted>
                </div>
              )}

              {/* Frequency UI */}
              {frequencyUI}

              {/* Date range */}
              <div className="flex items-center gap-1">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">DATE RANGE</label>
                <div className="flex items-center gap-0.5">
                  {DATE_PRESETS.map((p: any) => (
                    <Hinted key={p.value} id={`roc-date-preset-${p.value}`}><button
                     
                      data-testid={`roc-date-preset-${p.value}`}
                      className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                        datePreset === p.value
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground border border-border hover:text-foreground"
                      }`}
                      onClick={() => {
                        setDatePreset(p.value);
                        setDateRange(createDateRangeFromPreset(p.value));
                      }}
                    >
                      {p.label}
                    </button></Hinted>
                  ))}
                </div>
                <DateInput
                  data-testid="roc-date-start"
                  value={dateRange.start}
                  onChange={(v) => {
                    setDatePreset("custom");
                    setDateRange({ ...dateRange, start: v });
                  }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
                />
                <span className="text-[10px] font-mono text-muted-foreground">→</span>
                <DateInput
                  data-testid="roc-date-end"
                  value={dateRange.end}
                  onChange={(v) => {
                    setDatePreset("custom");
                    setDateRange({ ...dateRange, end: v });
                  }}
                  className="h-6 w-[130px] text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
                />
              </div>

              {/* Return basis */}
              <div
                className="flex flex-col gap-0.5"
              >
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Return Basis</label>
                <div className="flex gap-px">
                  {["absolute", "relative"].map((b) => (
                    <Hinted key={b} id={`return-basis-${b}`}><button
                     
                      data-testid={`return-basis-${b}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                        returnBasis === b
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:text-foreground border border-border"
                      }`}
                      onClick={() => setReturnBasis(b as any)}
                      disabled={running}
                    >
                      {b === "absolute" ? "Absolute" : "Relative"}
                    </button></Hinted>
                  ))}
                </div>
              </div>

              {returnBasis === "relative" && (
                <div
                  className="flex flex-col gap-0.5"
                >
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Peer Level</label>
                  <Hinted id="peer-level"><select
                    data-testid="peer-level"
                    className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-1"
                    value={visibleClassKey(peerLevel)}
                    onChange={(e) => setPeerLevel(e.target.value)}
                    disabled={running}
                  >
                    {getClassTaxonomy().isVisible("economy") && <option value="economy">{getClassTaxonomy().label("economy")}</option>}
                    {getClassTaxonomy().isVisible("sector") && <option value="sector">{getClassTaxonomy().label("sector")}</option>}
                    {getClassTaxonomy().isVisible("subsector") && <option value="subsector">{getClassTaxonomy().label("subsector")}</option>}
                    {getClassTaxonomy().isVisible("industryGroup") && <option value="industryGroup">{getClassTaxonomy().label("industryGroup")}</option>}
                    {getClassTaxonomy().isVisible("industry") && <option value="industry">{getClassTaxonomy().label("industry")}</option>}
                    {getClassTaxonomy().isVisible("subindustry") && <option value="subindustry">{getClassTaxonomy().label("subindustry")}</option>}
                  </select></Hinted>
                </div>
              )}

              {/* Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Mode</label>
                <div className="flex gap-px">
                  {(["single", "universe", "pair", "pairCombo", "basket"] as const).map((m) => (
                    <Hinted key={m} id={`optimizer-mode-${m}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                        mode === m
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:text-foreground border border-border"
                      }`}
                      onClick={() => setMode(m)}
                      disabled={running}
                      data-testid={`optimizer-mode-${m}`}
                    >
                      {m === "single"
                        ? "Single Ticker"
                        : m === "universe"
                        ? "Universe"
                        : m === "pair"
                        ? "Pair (A/B)"
                        : m === "pairCombo"
                        ? "Pair Combo"
                        : "Basket"}
                    </button></Hinted>
                  ))}
                </div>
              </div>

              {/* Universe class filter */}
              {mode === "universe" && classFilterState.classFilterUI && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                    Classification Filter
                  </label>
                  {classFilterState.universeSourceUI}
                  {classFilterState.classFilterUI}
                  {classFilterState.runNote({ running, results: gridRunRef.current ? gridResults : results, stopped: cancelRef.current, input: inputSelection })}
                </div>
              )}
              {mode === "universe" && universePin.state && (
                <div className="w-full">
                  <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="roc-pin" />
                </div>
              )}

              {/* Single ticker */}
              {mode === "single" && (
                <div className="flex items-end gap-2">
                  <div className="flex items-end gap-2">
                    <div className={isBasketTicker(selectedTicker) ? "opacity-40 pointer-events-none" : ""}>
                      <UnifiedTickerPicker
                        tickers={filteredByUniverse}
                        value={isBasketTicker(selectedTicker) ? "" : selectedTicker}
                        onChange={setSelectedTicker}
                        disabled={running}
                        label="Ticker"
                      />
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Basket</label>
                      <BasketTickerPill
                        activeTicker={selectedTicker}
                        onSelectTicker={setSelectedTicker}
                        fallbackTicker={filteredByUniverse[0]?.ticker ?? null}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Pair */}
              {mode === "pair" && (
                <div className="flex items-end gap-2">
                  <UnifiedTickerPicker
                    tickers={filteredByUniverse}
                    value={pairTickerA}
                    onChange={setPairTickerA}
                    disabled={running}
                    label="A"
                  />
                  <UnifiedTickerPicker
                    tickers={filteredByUniverse}
                    value={pairTickerB}
                    onChange={setPairTickerB}
                    disabled={running}
                    label="B"
                  />
                  <span className="text-[10px] font-mono text-muted-foreground pb-1">
                    Ratio:{" "}
                    <span className="text-foreground font-bold">
                      {pairTickerA || "A"}/{pairTickerB || "B"}
                    </span>
                  </span>
                </div>
              )}

              {/* Pair combo */}
              {mode === "pairCombo" && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                    Pair Combo — Leg Set
                  </label>
                  {pairComboState.ui}
                </div>
              )}

              {/* Basket */}
              {mode === "basket" && (
                <div className="flex flex-col gap-2">
                  <BasketPicker
                    tickers={filteredByUniverse}
                    value={basketTickers}
                    onChange={setBasketTickers}
                    disabled={running}
                    testIdPrefix="roc-basket"
                    sourceId={basketSourceId}
                    onSourceChange={setBasketSourceId}
                  />
                  {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="roc-basket-pin" />}
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Basket Run Mode
                    </label>
                    <div className="flex gap-px" data-testid="roc-basket-mode">
                      {(["stocks", "combined"] as const).map((bm) => (
                        <Hinted key={bm} id={`roc-basket-mode-${bm}`}><button
                         
                          data-testid={`roc-basket-mode-${bm}`}
                          className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                            basketMode === bm
                              ? "bg-primary text-primary-foreground"
                              : "bg-background text-muted-foreground hover:text-foreground border border-border"
                          }`}
                          onClick={() => setBasketMode(bm)}
                          disabled={running}
                         
                        >
                          {bm === "stocks" ? "Stock by Stock" : "Combined"}
                        </button></Hinted>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Return measure */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Return Measure</label>
                <div className="flex gap-px">
                  {(["threshold", "band"] as const).map((rm) => (
                    <Hinted key={rm} id={`roc-return-mode-${rm}`}><button
                     
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                        returnMode === rm
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:text-foreground border border-border"
                      }`}
                      onClick={() => setReturnMode(rm)}
                      disabled={running}
                      data-testid={`roc-return-mode-${rm}`}
                    >
                      {rm === "threshold" ? "Threshold" : "Band"}
                    </button></Hinted>
                  ))}
                </div>
              </div>

              {returnMode === "threshold" ? (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Target</label>
                  <Hinted id="roc-target"><select data-testid="roc-target"
                    className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[70px]"
                    value={targetReturn}
                    onChange={(e) => setTargetReturn(Number(e.target.value))}
                    disabled={running}
                  >
                    {TARGET_RETURN_OPTIONS.map((o: any) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select></Hinted>
                </div>
              ) : (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Band</label>
                    <Hinted id="roc-band"><select data-testid="roc-band"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[80px]"
                      value={`${bandMin}-${bandMax}`}
                      onChange={(e) => {
                        const [lo, hi] = e.target.value.split("-").map(Number);
                        setBandMin(lo);
                        setBandMax(hi);
                      }}
                      disabled={running}
                    >
                      {RETURN_BAND_PRESETS.map((p: any) => (
                        <option key={p.label} value={`${p.band.minReturn}-${p.band.maxReturn}`}>
                          {p.label}
                        </option>
                      ))}
                    </select></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Min %</label>
                    <Hinted id="roc-band-min"><input data-testid="roc-band-min"
                      type="number"
                      step="1"
                      min="0"
                      max="100"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                      value={Math.round(bandMin * 100)}
                      onChange={(e) => setBandMin(Number(e.target.value) / 100)}
                      disabled={running}
                    /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Max %</label>
                    <Hinted id="roc-band-max"><input data-testid="roc-band-max"
                      type="number"
                      step="1"
                      min="0"
                      max="100"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                      value={Math.round(bandMax * 100)}
                      onChange={(e) => setBandMax(Number(e.target.value) / 100)}
                      disabled={running}
                    /></Hinted>
                  </div>
                </>
              )}

              {/* Min hold */}
              <div className="flex flex-col gap-0.5">
                <label
                  className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"
                >
                  Min Hold
                </label>
                <Hinted id="min-hold"><input
                  type="number"
                  step="1"
                  min="0"
                  max="126"
                  data-testid="min-hold"
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                  value={minHold}
                  onChange={(e) => setMinHold(Math.max(0, Math.min(126, Math.floor(Number(e.target.value) || 0))))}
                  disabled={running}
                 
                /></Hinted>
              </div>

              {/* Min signals */}
              <div className="flex flex-col gap-0.5">
                <label
                  className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"
                >
                  Min Signals
                </label>
                <Hinted id="min-signals"><input
                  type="number"
                  step="1"
                  min="0"
                  max="500"
                  data-testid="min-signals"
                  className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-14"
                  value={minSignals}
                  onChange={(e) => setMinSignals(Math.max(0, Math.min(500, Math.floor(Number(e.target.value) || 0))))}
                 
                /></Hinted>
              </div>

              {/* Run / Cancel button */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"> </label>
                {running ? (
                  <Hinted id="roc-cancel"><button data-testid="roc-cancel"
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-red-600 text-white hover:bg-red-700"
                    onClick={() => {
                      cancelRef.current = true;
                    }}
                  >
                    Cancel ({progress.current}/{progress.total})
                  </button></Hinted>
                ) : (
                  <Hinted id="roc-run"><button
                    className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90"
                    onClick={runOptimize}
                    data-testid="roc-run"
                  >
                    Run Optimizer
                  </button></Hinted>
                )}
                {metricNote && <span className="text-[9px] font-mono text-amber-300" data-testid="roc-signal-note">{metricNote}</span>}
              </div>

              {/* Grid search controls */}
              {!running && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Grid Size</label>
                    <Hinted id="grid-size"><select
                      data-testid="grid-size"
                      className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-1"
                      value={gridSize}
                      onChange={(e) => setGridSize(e.target.value)}
                      disabled={running}
                    >
                      <option value="quick">Quick (~16)</option>
                      <option value="standard">Standard (~150)</option>
                      <option value="deep">Deep (~370)</option>
                      <option value="exhaustive">Exhaustive (~2k+)</option>
                    </select></Hinted>
                    <HintExplainer id="grid-size" />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider"> </label>
                    <Hinted id="grid-search-btn" hint={ROC_GRID_SEARCH_HINT}><button
                      data-testid="grid-search-btn"
                      className="text-xs font-mono font-bold px-4 py-1 rounded bg-emerald-700 text-white hover:bg-emerald-800"
                      onClick={runGridSearch}
                     
                    >
                      Grid Search ({gridConfigCount})
                    </button></Hinted>
                  </div>
                </>
              )}

              {/* Input series */}
              {(mode === "single" || mode === "universe" || (mode === "basket" && basketMode !== "combined")) && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Input</label>
                  <InputSeriesPicker value={inputSelection} onChange={onInputSelectionChange} family="roc" label="" symbols={mode === "single" ? metricCoverageSymbols(selectedTicker) : undefined} allowMetric />
                </div>
              )}
            </div>
          </div>

          {/* Results area */}
          <div className="flex-1 overflow-auto px-4 py-3">
            {/* Empty state */}
            {results.length === 0 && gridResults.length === 0 && !running && (
              <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
                Tests ROC zero-cross, threshold-cross, fast/slow ROC cross, and slope/curvature signals against forward returns
              </div>
            )}
            {/* Firing-now filter (Screen this config / dated signals) — shared by the grid list and the main table */}
            {(results.length > 0 || gridResults.length > 0) && (
              <div className="flex items-center gap-1 mb-2 text-[10px] font-mono">
                <Filter className="w-3 h-3 text-muted-foreground" />
                <Hinted id="eval-firing-filter"><select
                  data-testid="eval-firing-filter"
                  value={firingFilter}
                  onChange={(e) => setFiringFilter(e.target.value as FiringFilter)}
                  className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5"
                >
                  <option value="all">All</option>
                  <option value="today">Fires today</option>
                  <option value="recent">Fired within N bars</option>
                </select></Hinted>
                {firingFilter === "recent" && (
                  <Hinted id="eval-firing-bars"><input
                    type="number" min={0} max={252}
                    data-testid="eval-firing-bars"
                    value={firingBars}
                    onChange={(e) => setFiringBars(Math.max(0, Math.min(252, parseInt(e.target.value) || 0)))}
                    className="h-6 w-12 text-[10px] font-mono bg-background border border-border rounded px-1"
                  /></Hinted>
                )}
                {screenLabel && (
                  <span data-testid="screen-config-label" className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/30">
                    Screen: {screenLabel}
                  </span>
                )}
                {screenLabel && lastScreen && (
                  <AlertMeButton
                    screenId="roc-signal"
                    presetKey={alertPresetKey("roc")}
                    getConfig={() => captureInputsForPreset()}
                    route="/roc-optimizer"
                    defaultName={`ROC · ${lastScreen.label}`}
                    getSpec={() => {
                      const { tickersToRun, combinedBasket } = buildGridRunList();
                      if (!tickersToRun.length) return { error: "Nothing in scope to screen." };
                      if (hourlyRun) return { error: "Hourly runs aren't available as nightly alerts — use a daily, weekly or monthly frequency." };
                      if (lastScreenFreqRef.current && lastScreenFreqRef.current !== String(frequency)) return { error: "The frequency changed since this screen ran — re-run the screen first." };
                      return {
                        spec: {
                          tickersToRun, combinedBasket, ...alertRange(dateRange, datePreset, createDateRangeFromPreset as any),
                          settings: { mode, pairTickerA, pairTickerB, dateRange, inputSelection, timeframeMode, frequency: frequency as string, returnBasis, peerLevel },
                          screen: lastScreen, sweep: { returnMode, bandMin, bandMax, targetReturn, minHold },
                          firingFilter: firingFilter === "all" ? "recent" : firingFilter, firingBars,
                          ...(inputMetric ? { metric: inputMetric } : {}),
                        },
                        summary: `Every night: check ${tickersToRun.length} name${tickersToRun.length === 1 ? "" : "s"} for ${lastScreen.label} firing ${firingFilter === "today" ? "on the latest bar" : `within ${firingBars} bars`}.`,
                      };
                    }}
                    testIdPrefix="roc-screen-alert"
                  />
                )}
              </div>
            )}
            {/* Grid results */}
            {gridResults.length > 0 && (
              <div className="mb-6" data-testid="grid-results">
                <h3 className="text-xs font-bold text-foreground uppercase tracking-wider mb-2">
                  Grid Search Results — {gridResults.length} tickers
                </h3>
                {gridResults.filter((gr) => screenFiring.size === 0 || firingMatches(screenFiring.get(gr.ticker), false, firingFilter, firingBars)).map((gr) => {
                  const gridFiring = screenFiring.get(gr.ticker);
                  const minSig = Math.max(0, minSignals | 0);
                  // min-signals filter → column filters → top 25 by score → header sort
                  const bullBase = gr.topCombos.filter((c) => c.bullSignals > 0 && c.bullSignals >= minSig);
                  const bearBase = gr.topCombos.filter((c) => c.bearSignals > 0 && c.bearSignals >= minSig);
                  const bullFiltered = cfGridLong.apply(bullBase);
                  const bearFiltered = cfGridShort.apply(bearBase);
                  const bullCombos = [...bullFiltered]
                    .sort((a, b) => b.bullScore - a.bullScore)
                    .slice(0, 25);
                  const bearCombos = [...bearFiltered]
                    .sort((a, b) => b.bearScore - a.bearScore)
                    .slice(0, 25);
                  const sortedBull = sortGridCombos(bullCombos, "long", gridLongSort);
                  const sortedBear = sortGridCombos(bearCombos, "short", gridShortSort);
                  const isExpanded = expandedGridTicker === gr.ticker;
                  return (
                    <div key={gr.ticker} data-testid={`grid-row-${gr.ticker}`} className="border border-border rounded mb-2">
                      <div className="flex items-center">
                      <Hinted id={`grid-row-${gr.ticker}`}><div role="button" tabIndex={0} aria-expanded={isExpanded}
                        className="flex-1 min-w-0 flex items-center gap-2 px-3 py-2 text-left hover:bg-accent/30 cursor-pointer"
                        onClick={() => setExpandedGridTicker(isExpanded ? null : gr.ticker)}
                        onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setExpandedGridTicker(isExpanded ? null : gr.ticker); } }}
                        data-testid={`grid-row-${gr.ticker}`}
                      >
                        <span className="font-bold text-sm text-foreground whitespace-nowrap">{gr.ticker}<OpenInChartsButton ticker={canPlotTicker(gr.ticker) ? gr.ticker : null} source="ROC Optimizer" testId={`roc-grid-open-charts-${gr.ticker}`} className="ml-1.5" /></span>
                        <span className="text-[10px] font-mono text-muted-foreground">{gr.name}</span>
                        <span className="ml-auto text-[10px] font-mono text-muted-foreground">
                          {gr.topCombos.length} combos {isExpanded ? "▾" : "▸"}
                        </span>
                      </div></Hinted>
                      {/* Screen (grid-of-one) hand-offs — sibling of the row button, no nested buttons */}
                      {gridFiring && (
                        <div className="flex items-center gap-1 px-2 whitespace-nowrap">
                          <Hinted id={`plot-on-charts-grid-${gr.ticker}`} hint={hourlyRun ? HOURLY_PLOT_HINT : canPlotTicker(gr.ticker) ? undefined : { does: "Combined baskets have no chartable series" }}><button
                            type="button"
                            data-testid={`plot-on-charts-grid-${gr.ticker}`}
                            disabled={!canPlotTicker(gr.ticker) || gr.topCombos.length === 0 || hourlyRun}
                            onClick={() => plotGridRowOnCharts(gr)}
                           
                            className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                          ><LineChart className="w-3 h-3" /> Plot</button></Hinted>
                          <span className="text-[9px] font-mono text-muted-foreground" title={gridFiring.lastDate ? `Last fired ${formatResearchBar(gridFiring.lastDate, tv)}` : "Never fired"}>
                            {gridFiring.barsAgo === null ? "never" : gridFiring.barsAgo === 0 ? "fires today" : `${gridFiring.barsAgo}b ago`}
                          </span>
                        </div>
                      )}
                      </div>
                      {isExpanded && (
                        <div data-scroll-table="" className="border-t border-border overflow-auto max-h-[70vh]">
                          {/* Long table */}
                          {bullBase.length > 0 && (
                            <>
                              <div className="px-3 py-1.5 bg-emerald-600/10 border-b border-emerald-600/20">
                                <span className="text-[10px] font-bold font-mono text-emerald-400 uppercase tracking-wider">
                                  Top Long Configs — Bull Signals
                                </span>
                              </div>
                              <ColumnFilterBar cf={cfGridLong} shown={bullFiltered.length} total={bullBase.length} className="px-3 py-1 border-b border-border" />
                              <table className="w-full text-[10px] font-mono">
                                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card border-b border-border">
                                  <tr className="text-muted-foreground">
                                    {(() => {
                                      const thCls = (col: string, base: string) =>
                                        `${base} cursor-pointer select-none hover:text-foreground ${gridLongSort.col === col ? "text-foreground" : ""}`;
                                      const arrow = (col: string) =>
                                        gridLongSort.col === col
                                          ? gridLongSort.dir === "desc"
                                            ? " ▼"
                                            : " ▲"
                                          : "";
                                      const onSort = (col: string) =>
                                        setGridLongSort((prev) =>
                                          prev.col === col
                                            ? { col, dir: prev.dir === "desc" ? "asc" : "desc" }
                                            : {
                                                col,
                                                dir:
                                                  col === "config" || col === "side" ? "asc" : "desc",
                                              }
                                        );
                                      return (
                                        <>
                                          <th className="text-left px-2 py-1 font-medium"><Hinted id="roc-col-rank" hint={optHelp("rank")} span><span>{optHeader("rank")}</span></Hinted></th>
                                          <th className={thCls("side", "text-left px-2 py-1 font-medium")} onClick={() => onSort("side")} data-testid={`sort-grid-long-${gr.ticker}-side`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-side" span><span>{optHeader("side")}</span></Hinted>{arrow("side")}<ColumnFilterButton cf={cfGridLong} columnKey="side" rows={bullBase} /></span></th>
                                          <th className={thCls("config", "text-left px-2 py-1 font-medium")} onClick={() => onSort("config")} data-testid={`sort-grid-long-${gr.ticker}-config`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-config" span><span>{optHeader("config")}</span></Hinted>{arrow("config")}<ColumnFilterButton cf={cfGridLong} columnKey="config" rows={bullBase} /></span></th>
                                          <th className={thCls("signals", "text-right px-2 py-1 font-medium")} onClick={() => onSort("signals")} data-testid={`sort-grid-long-${gr.ticker}-signals`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-signals" span><span>{optHeader("signals")}</span></Hinted>{arrow("signals")}<ColumnFilterButton cf={cfGridLong} columnKey="signals" rows={bullBase} /></span></th>
                                          <th className={thCls("hit-1M", "text-right px-2 py-1 font-medium")} onClick={() => onSort("hit-1M")} data-testid={`sort-grid-long-${gr.ticker}-hit-1M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-hit-1M" span><span>{optHeader("hit", { h: "1M" })}</span></Hinted>{arrow("hit-1M")}<ColumnFilterButton cf={cfGridLong} columnKey="hit-1M" rows={bullBase} /></span></th>
                                          <th className={thCls("hit-3M", "text-right px-2 py-1 font-medium")} onClick={() => onSort("hit-3M")} data-testid={`sort-grid-long-${gr.ticker}-hit-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-hit-3M" span><span>{optHeader("hit", { h: "3M" })}</span></Hinted>{arrow("hit-3M")}<ColumnFilterButton cf={cfGridLong} columnKey="hit-3M" rows={bullBase} /></span></th>
                                          <th className={thCls("hit-6M", "text-right px-2 py-1 font-medium")} onClick={() => onSort("hit-6M")} data-testid={`sort-grid-long-${gr.ticker}-hit-6M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-hit-6M" span><span>{optHeader("hit", { h: "6M" })}</span></Hinted>{arrow("hit-6M")}<ColumnFilterButton cf={cfGridLong} columnKey="hit-6M" rows={bullBase} /></span></th>
                                          <th className={thCls("avg-3M", "text-right px-2 py-1 font-medium")} onClick={() => onSort("avg-3M")} data-testid={`sort-grid-long-${gr.ticker}-avg-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-avg-3M" span><span>{optHeader("avg", { h: "3M" })}</span></Hinted>{arrow("avg-3M")}<ColumnFilterButton cf={cfGridLong} columnKey="avg-3M" rows={bullBase} /></span></th>
                                          <th className={thCls("pf-3M", "text-right px-2 py-1 font-medium")} onClick={() => onSort("pf-3M")} data-testid={`sort-grid-long-${gr.ticker}-pf-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-pf-3M" span><span>{optHeader("pf", { h: "3M" })}</span></Hinted>{arrow("pf-3M")}<ColumnFilterButton cf={cfGridLong} columnKey="pf-3M" rows={bullBase} /></span></th>
                                          <th className={thCls("score", "text-right px-2 py-1 font-medium")} onClick={() => onSort("score")} data-testid={`sort-grid-long-${gr.ticker}-score`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-long-score" span><span>{optHeader("score")}</span></Hinted>{arrow("score")}<ColumnFilterButton cf={cfGridLong} columnKey="score" rows={bullBase} /></span></th>
                                        </>
                                      );
                                    })()}
                                  </tr>
                                </thead>
                                <tbody>
                                  {sortedBull.length === 0 && (
                                    <tr><td colSpan={10} className="px-2 py-1 text-muted-foreground">No rows match the column filters.</td></tr>
                                  )}
                                  {sortedBull.map((combo, idx) => {
                                    const s = combo.bullSummary;
                                    const expandKey = `${gr.ticker}:${combo.configLabel}:long`;
                                    const isExpSig = expandedSignalsSet.has(expandKey);
                                    const dates = combo.bullDates ?? [];
                                    return (
                                      <React.Fragment key={`l-frag-${idx}`}>
                                        <tr className="border-b border-border/50 hover:bg-accent/30">
                                          <td className="px-2 py-1 text-muted-foreground">{idx + 1}</td>
                                          <td className="px-2 py-1">
                                            <span className="px-1.5 py-0.5 rounded border text-[9px] font-bold bg-emerald-600/20 text-emerald-800 dark:text-emerald-400 border-emerald-600/30">
                                              Long
                                            </span>
                                          </td>
                                          <td className="px-2 py-1">
                                            <span>{combo.configLabel}</span>
                                            <Hinted id={`roc-grid-signals-${expandKey}`}><button
                                              data-testid={`roc-grid-signals-${expandKey}`}
                                              className="ml-2 text-[8px] font-mono px-1 py-0 rounded border border-border bg-background text-muted-foreground hover:text-foreground"
                                              onClick={() =>
                                                setExpandedSignalsSet((prev) => {
                                                  const next = new Set(prev);
                                                  next.has(expandKey) ? next.delete(expandKey) : next.add(expandKey);
                                                  return next;
                                                })
                                              }
                                            >
                                              {isExpSig ? "▾" : "▸"} Signals ({dates.length})
                                            </button></Hinted>
                                          </td>
                                          <td className="px-2 py-1 text-right text-muted-foreground">{combo.bullSignals}</td>
                                          <td className={`px-2 py-1 text-right ${s?.hitRate["1M"] != null ? hitRateColor(s.hitRate["1M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>
                                            {s?.hitRate["1M"] != null ? pctSigned(s.hitRate["1M"]) : "—"}
                                          </td>
                                          <td className={`px-2 py-1 text-right ${s?.hitRate["3M"] != null ? hitRateColor(s.hitRate["3M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>
                                            {s?.hitRate["3M"] != null ? pctSigned(s.hitRate["3M"]) : "—"}
                                          </td>
                                          <td className={`px-2 py-1 text-right ${s?.hitRate["6M"] != null ? hitRateColor(s.hitRate["6M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>
                                            {s?.hitRate["6M"] != null ? pctSigned(s.hitRate["6M"]) : "—"}
                                          </td>
                                          <td className="px-2 py-1 text-right">
                                            {s?.avgReturn["3M"] != null ? pctSigned(s.avgReturn["3M"]) : "—"}
                                          </td>
                                          <td className={`px-2 py-1 text-right ${s?.profitFactor["3M"] != null ? profitFactorColor(s.profitFactor["3M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>
                                            {s?.profitFactor["3M"] != null ? s.profitFactor["3M"].toFixed(2) : "—"}
                                          </td>
                                          <td className={`px-2 py-1 text-right font-bold ${scoreTextColor(combo.bullScore)}`}>
                                            {combo.bullScore.toFixed(0)}
                                          </td>
                                        </tr>
                                        {isExpSig && (
                                          <tr className="border-b border-border/50 bg-emerald-600/5">
                                            <td colSpan={10} className="px-3 py-1">
                                              <SignalDatesTable dates={dates} persistKey={`roc-opt-grid-signals-${expandKey}`} variant="grid" />
                                            </td>
                                          </tr>
                                        )}
                                      </React.Fragment>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </>
                          )}
                          {/* Short table */}
                          {bearBase.length > 0 && (
                            <>
                              <div className="px-3 py-1.5 bg-red-600/10 border-b border-t border-red-600/20">
                                <span className="text-[10px] font-bold font-mono text-red-400 uppercase tracking-wider">
                                  Top Short Configs — Bear Signals
                                </span>
                              </div>
                              <ColumnFilterBar cf={cfGridShort} shown={bearFiltered.length} total={bearBase.length} className="px-3 py-1 border-b border-border" />
                              <table className="w-full text-[10px] font-mono">
                                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card border-b border-border">
                                  <tr className="text-muted-foreground">
                                    {(() => {
                                      const thCls = (col: string, base: string) =>
                                        `${base} cursor-pointer select-none hover:text-foreground ${gridShortSort.col === col ? "text-foreground" : ""}`;
                                      const arrow = (col: string) =>
                                        gridShortSort.col === col
                                          ? gridShortSort.dir === "desc"
                                            ? " ▼"
                                            : " ▲"
                                          : "";
                                      const onSort = (col: string) =>
                                        setGridShortSort((prev) =>
                                          prev.col === col
                                            ? { col, dir: prev.dir === "desc" ? "asc" : "desc" }
                                            : {
                                                col,
                                                dir: col === "config" || col === "side" ? "asc" : "desc",
                                              }
                                        );
                                      return (
                                        <>
                                          <th className="text-left px-2 py-1 font-medium"><Hinted id="roc-col-rank" hint={optHelp("rank")} span><span>{optHeader("rank")}</span></Hinted></th>
                                          <th className={thCls("side", "text-left px-2 py-1 font-medium")} onClick={() => onSort("side")} data-testid={`sort-grid-short-${gr.ticker}-side`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-side" span><span>{optHeader("side")}</span></Hinted>{arrow("side")}<ColumnFilterButton cf={cfGridShort} columnKey="side" rows={bearBase} /></span></th>
                                          <th className={thCls("config", "text-left px-2 py-1 font-medium")} onClick={() => onSort("config")} data-testid={`sort-grid-short-${gr.ticker}-config`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-config" span><span>{optHeader("config")}</span></Hinted>{arrow("config")}<ColumnFilterButton cf={cfGridShort} columnKey="config" rows={bearBase} /></span></th>
                                          <th className={thCls("signals", "text-right px-2 py-1 font-medium")} onClick={() => onSort("signals")} data-testid={`sort-grid-short-${gr.ticker}-signals`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-signals" span><span>{optHeader("signals")}</span></Hinted>{arrow("signals")}<ColumnFilterButton cf={cfGridShort} columnKey="signals" rows={bearBase} /></span></th>
                                          <th className={thCls("hit-1M", "text-right px-2 py-1 font-medium")} onClick={() => onSort("hit-1M")} data-testid={`sort-grid-short-${gr.ticker}-hit-1M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-hit-1M" span><span>{optHeader("hit", { h: "1M" })}</span></Hinted>{arrow("hit-1M")}<ColumnFilterButton cf={cfGridShort} columnKey="hit-1M" rows={bearBase} /></span></th>
                                          <th className={thCls("hit-3M", "text-right px-2 py-1 font-medium")} onClick={() => onSort("hit-3M")} data-testid={`sort-grid-short-${gr.ticker}-hit-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-hit-3M" span><span>{optHeader("hit", { h: "3M" })}</span></Hinted>{arrow("hit-3M")}<ColumnFilterButton cf={cfGridShort} columnKey="hit-3M" rows={bearBase} /></span></th>
                                          <th className={thCls("hit-6M", "text-right px-2 py-1 font-medium")} onClick={() => onSort("hit-6M")} data-testid={`sort-grid-short-${gr.ticker}-hit-6M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-hit-6M" span><span>{optHeader("hit", { h: "6M" })}</span></Hinted>{arrow("hit-6M")}<ColumnFilterButton cf={cfGridShort} columnKey="hit-6M" rows={bearBase} /></span></th>
                                          <th className={thCls("avg-3M", "text-right px-2 py-1 font-medium")} onClick={() => onSort("avg-3M")} data-testid={`sort-grid-short-${gr.ticker}-avg-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-avg-3M" span><span>{optHeader("avg", { h: "3M" })}</span></Hinted>{arrow("avg-3M")}<ColumnFilterButton cf={cfGridShort} columnKey="avg-3M" rows={bearBase} /></span></th>
                                          <th className={thCls("pf-3M", "text-right px-2 py-1 font-medium")} onClick={() => onSort("pf-3M")} data-testid={`sort-grid-short-${gr.ticker}-pf-3M`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-pf-3M" span><span>{optHeader("pf", { h: "3M" })}</span></Hinted>{arrow("pf-3M")}<ColumnFilterButton cf={cfGridShort} columnKey="pf-3M" rows={bearBase} /></span></th>
                                          <th className={thCls("score", "text-right px-2 py-1 font-medium")} onClick={() => onSort("score")} data-testid={`sort-grid-short-${gr.ticker}-score`}><span className="inline-flex items-center gap-0.5"><Hinted id="sort-grid-short-score" span><span>{optHeader("score")}</span></Hinted>{arrow("score")}<ColumnFilterButton cf={cfGridShort} columnKey="score" rows={bearBase} /></span></th>
                                        </>
                                      );
                                    })()}
                                  </tr>
                                </thead>
                                <tbody>
                                  {sortedBear.length === 0 && (
                                    <tr><td colSpan={10} className="px-2 py-1 text-muted-foreground">No rows match the column filters.</td></tr>
                                  )}
                                  {sortedBear.map((combo, idx) => {
                                    const s = combo.bearSummary;
                                    const expandKey = `${gr.ticker}:${combo.configLabel}:short`;
                                    const isExpSig = expandedSignalsSet.has(expandKey);
                                    const dates = combo.bearDates ?? [];
                                    return (
                                      <React.Fragment key={`s-frag-${idx}`}>
                                        <tr className="border-b border-border/50 hover:bg-accent/30">
                                          <td className="px-2 py-1 text-muted-foreground">{idx + 1}</td>
                                          <td className="px-2 py-1">
                                            <span className="px-1.5 py-0.5 rounded border text-[9px] font-bold bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30">
                                              Short
                                            </span>
                                          </td>
                                          <td className="px-2 py-1">
                                            <span>{combo.configLabel}</span>
                                            <Hinted id={`roc-grid-signals-${expandKey}`}><button
                                              data-testid={`roc-grid-signals-${expandKey}`}
                                              className="ml-2 text-[8px] font-mono px-1 py-0 rounded border border-border bg-background text-muted-foreground hover:text-foreground"
                                              onClick={() =>
                                                setExpandedSignalsSet((prev) => {
                                                  const next = new Set(prev);
                                                  next.has(expandKey) ? next.delete(expandKey) : next.add(expandKey);
                                                  return next;
                                                })
                                              }
                                            >
                                              {isExpSig ? "▾" : "▸"} Signals ({dates.length})
                                            </button></Hinted>
                                          </td>
                                          <td className="px-2 py-1 text-right text-muted-foreground">{combo.bearSignals}</td>
                                          <td className={`px-2 py-1 text-right ${s?.hitRate["1M"] != null ? hitRateColor(s.hitRate["1M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>
                                            {s?.hitRate["1M"] != null ? pctSigned(s.hitRate["1M"]) : "—"}
                                          </td>
                                          <td className={`px-2 py-1 text-right ${s?.hitRate["3M"] != null ? hitRateColor(s.hitRate["3M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>
                                            {s?.hitRate["3M"] != null ? pctSigned(s.hitRate["3M"]) : "—"}
                                          </td>
                                          <td className={`px-2 py-1 text-right ${s?.hitRate["6M"] != null ? hitRateColor(s.hitRate["6M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>
                                            {s?.hitRate["6M"] != null ? pctSigned(s.hitRate["6M"]) : "—"}
                                          </td>
                                          <td className="px-2 py-1 text-right">
                                            {s?.avgReturn["3M"] != null ? pctSigned(s.avgReturn["3M"]) : "—"}
                                          </td>
                                          <td className={`px-2 py-1 text-right ${s?.profitFactor["3M"] != null ? profitFactorColor(s.profitFactor["3M"]) : "text-muted-foreground dark:text-muted-foreground/85"}`}>
                                            {s?.profitFactor["3M"] != null ? s.profitFactor["3M"].toFixed(2) : "—"}
                                          </td>
                                          <td className={`px-2 py-1 text-right font-bold ${scoreTextColor(combo.bearScore)}`}>
                                            {combo.bearScore.toFixed(0)}
                                          </td>
                                        </tr>
                                        {isExpSig && (
                                          <tr className="border-b border-border/50 bg-red-600/5">
                                            <td colSpan={10} className="px-3 py-1">
                                              <SignalDatesTable dates={dates} persistKey={`roc-opt-grid-signals-${expandKey}`} variant="grid" />
                                            </td>
                                          </tr>
                                        )}
                                      </React.Fragment>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Computing indicator */}
            {running && results.length === 0 && gridResults.length === 0 && (
              <div className="flex items-center justify-center h-full">
                <div className="text-center">
                  <div className="text-sm text-muted-foreground mb-2">Computing ROC signals...</div>
                  <div className="text-xs font-mono text-muted-foreground">
                    {progress.current}/{progress.total} tickers × {configCountForSignalType} configs
                  </div>
                  <div className="w-48 h-1 bg-border rounded-full mt-2 mx-auto overflow-hidden">
                    <div
                      className="h-full bg-primary rounded-full transition-all duration-300"
                      style={{ width: `${progress.total > 0 ? (progress.current / progress.total) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Optimize results table */}
            {results.length === 0 && rank.view && (
              <MaPairRankingPanel ranking={rank.view.ranking} note={rank.view.note} configHeader="ROC setup" what="ROC config" testIdPrefix="roc-rank" />
            )}
            {results.length > 0 && (
              <div>
                {/* Table header controls */}
                <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
                  <h3 className="text-xs font-bold text-foreground uppercase tracking-wider">
                    {mainTickerCount}
                    {filterText || cfMain.active.length > 0 || firingFilter !== "all" ? ` of ${results.length}` : ""} tickers — ROC{" "}
                    {signalType.replace(/_/g, " ")} —{" "}
                    {returnMode === "band"
                      ? `band ${pctSigned(bandMin)}–${pctSigned(bandMax)}`
                      : `target ${pctSigned(targetReturn)}`}
                    {returnBasis === "relative" ? ` — vs ${peerLevel} median` : ""}
                  </h3>
                  <div className="flex items-center gap-1">
                    <div className="flex items-center gap-1">
                      <label className="text-[10px] font-mono text-muted-foreground">RANK BY</label>
                      <Hinted id="roc-rank-by"><select
                        data-testid="roc-rank-by"
                        value={rankBy}
                        onChange={(e) => setRankBy(e.target.value)}
                        className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5"
                      >
                        <option value="composite">Composite</option>
                        <option value="hitRate">Hit Rate</option>
                        <option value="avgReturn">Avg Return</option>
                        <option value="profitFactor">Profit Factor</option>
                      </select></Hinted>
<RankMinSignals value={rankMinSignals} onChange={setRankMinSignals} rankBy={rankBy} testId="roc-rank-min-signals" />
                    </div>
                    <Hinted id="input-results-filter"><input
                      type="text"
                      placeholder="Filter ticker / name…"
                      value={filterText}
                      onChange={(e) => setFilterText(e.target.value)}
                      data-testid="input-results-filter"
                      className="text-xs font-mono bg-background border border-border rounded px-2 py-1 w-[180px] focus:outline-none focus:ring-1 focus:ring-primary"
                    /></Hinted>
                    {filterText && (
                      <Hinted id="button-clear-results-filter"><button
                        onClick={() => setFilterText("")}
                        data-testid="button-clear-results-filter"
                        className="text-[10px] font-mono px-2 py-1 rounded border border-border bg-background text-muted-foreground hover:text-foreground"
                      >
                        Clear
                      </button></Hinted>
                    )}
                    <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85 mx-1">
                      click column to sort
                    </span>
                    <Hinted id="export-csv"><Button
                      variant="outline"
                      size="sm"
                      className="h-6 gap-1 text-[11px]"
                      onClick={exportCsv}
                      data-testid="export-csv"
                    >
                      <Download className="w-3 h-3" />
                    </Button></Hinted>
                  </div>
                </div>

                {/* Main results table */}
                {rank.view && <MaPairRankingPanel ranking={rank.view.ranking} note={[rank.view.note, metricNote].filter(Boolean).join(" · ") || undefined} onScreen={rank.view.hasRows ? screenFromRanking : undefined} configHeader="ROC setup" what="ROC config" testIdPrefix="roc-rank" />}
                <ColumnFilterBar cf={cfMain} shown={mainRows.length} total={mainBaseRows.length} className="mb-1" />
                <div className="border border-border rounded mb-4">
                  <table className="w-full text-[10px] font-mono">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                      <tr className="bg-card text-muted-foreground shadow-[0_1px_0_0_hsl(var(--border))]">
                        {(() => {
                          const thCls = (col: string, base: string) =>
                            `${base} cursor-pointer select-none hover:text-foreground ${runSort.col === col ? "text-foreground" : ""}`;
                          const arrow = (col: string) =>
                            runSort.col === col ? (runSort.dir === "desc" ? " ▼" : " ▲") : "";
                          return (
                            <>
                              <th className={thCls("ticker", "text-left px-2 py-1 font-bold sticky left-0 bg-card z-30 border-r border-border")} onClick={() => handleRunSortColumn("ticker")} data-testid="sort-header-ticker"><span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-ticker" span><span>Ticker</span></Hinted>{arrow("ticker")}<ColumnFilterButton cf={cfMain} columnKey="ticker" rows={mainBaseRows} /></span></th>
                              <th className={thCls("currentSignal", "text-center px-2 py-1 font-bold bg-card")} onClick={() => handleRunSortColumn("currentSignal")} data-testid="sort-header-currentSignal"><span className="inline-flex items-center gap-0.5"><Hinted id="roc-col-col_current_signal" hint={COL_CURRENT_SIGNAL} span><span>{optHeader("signalNow")}</span></Hinted>{arrow("currentSignal")}<ColumnFilterButton cf={cfMain} columnKey="currentSignal" rows={mainBaseRows} /></span></th>
                              <th className={thCls("side", "text-center px-2 py-1 font-bold bg-card")} onClick={() => handleRunSortColumn("side")} data-testid="sort-header-side"><span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-side" span><span>{optHeader("side")}</span></Hinted>{arrow("side")}<ColumnFilterButton cf={cfMain} columnKey="side" rows={mainBaseRows} /></span></th>
                              <th className={thCls("bestConfig", "text-center px-2 py-1 font-bold bg-card")} onClick={() => handleRunSortColumn("bestConfig")} data-testid="sort-header-bestConfig"><span className="inline-flex items-center gap-0.5"><Hinted id="roc-col-col_best_config" hint={COL_BEST_CONFIG} span><span>{optHeader("bestConfig")}</span></Hinted>{arrow("bestConfig")}<ColumnFilterButton cf={cfMain} columnKey="bestConfig" rows={mainBaseRows} /></span></th>
                              <th className={thCls("bestSignal", "text-center px-2 py-1 font-bold bg-card")} onClick={() => handleRunSortColumn("bestSignal")} data-testid="sort-header-bestSignal"><span className="inline-flex items-center gap-0.5"><Hinted id="roc-col-col_best_signal" hint={COL_BEST_SIGNAL} span><span>{optHeader("bestSignal")}</span></Hinted>{arrow("bestSignal")}<ColumnFilterButton cf={cfMain} columnKey="bestSignal" rows={mainBaseRows} /></span></th>
                              <th className={thCls("signals", "text-center px-2 py-1 font-bold bg-card")} onClick={() => handleRunSortColumn("signals")} data-testid="sort-header-signals"><span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-signals" span><span>{optHeader("signals")}</span></Hinted>{arrow("signals")}<ColumnFilterButton cf={cfMain} columnKey="signals" rows={mainBaseRows} /></span></th>
                              {horizonsFiltered.map((h: any) => (
                                <th key={h.label} className={thCls(`hit-${h.label}`, "text-center px-2 py-1 font-bold bg-card")} onClick={() => handleRunSortColumn(`hit-${h.label}`)} data-testid={`sort-header-hit-${h.label}`}>
                                  <span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-hit" hint={optHelp("hit", { h: h.label, band: returnMode === "band" })} span><span>{optHeader("hit", { h: h.label, band: returnMode === "band" })}</span></Hinted>{arrow(`hit-${h.label}`)}<ColumnFilterButton cf={cfMain} columnKey={`hit-${h.label}`} rows={mainBaseRows} /></span>
                                </th>
                              ))}
                              {horizonsFiltered.map((h: any) => (
                                <th key={`avg-${h.label}`} className={thCls(`avg-${h.label}`, "text-center px-2 py-1 font-bold bg-card")} onClick={() => handleRunSortColumn(`avg-${h.label}`)} data-testid={`sort-header-avg-${h.label}`}>
                                  <span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-avg" span><span>{optHeader("avg", { h: h.label })}</span></Hinted>{arrow(`avg-${h.label}`)}<ColumnFilterButton cf={cfMain} columnKey={`avg-${h.label}`} rows={mainBaseRows} /></span>
                                </th>
                              ))}
                              {horizonsFiltered.map((h: any) => (
                                <th key={`pf-${h.label}`} className={thCls(`pf-${h.label}`, "text-center px-2 py-1 font-bold bg-card")} onClick={() => handleRunSortColumn(`pf-${h.label}`)} data-testid={`sort-header-pf-${h.label}`}>
                                  <span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-pf" span><span>{optHeader("pf", { h: h.label })}</span></Hinted>{arrow(`pf-${h.label}`)}<ColumnFilterButton cf={cfMain} columnKey={`pf-${h.label}`} rows={mainBaseRows} /></span>
                                </th>
                              ))}
                              <th className={thCls("score", "text-center px-2 py-1 font-bold bg-card")} onClick={() => handleRunSortColumn("score")} data-testid="sort-header-score"><span className="inline-flex items-center gap-0.5"><Hinted id="sort-header-score" span><span>{optHeader("score")}</span></Hinted>{arrow("score")}<ColumnFilterButton cf={cfMain} columnKey="score" rows={mainBaseRows} /></span></th>
                              <th className="text-left px-2 py-1 font-bold bg-card"><Hinted id="roc-col-actions" hint={optHelp("actions")} span><span>{optHeader("actions")}</span></Hinted></th>
                            </>
                          );
                        })()}
                      </tr>
                    </thead>
                    <tbody>
                      {mainRows.length === 0 && (
                        <tr className="border-t border-border">
                          <td colSpan={8 + horizonsFiltered.length * 3} className="px-2 py-2 text-muted-foreground">
                            {mainBaseRows.length > 0 ? "No rows match the column filters." : "No rows."}
                          </td>
                        </tr>
                      )}
                      {mainRows.map((mrow, mIdx) => {
                          const { tr, side, best, currentSig } = mrow;
                          const isExpanded = expandedTicker === tr.ticker;
                          const isLong = side === "long";
                          const sideLabel = isLong ? "Long" : "Short";
                          const sideFiring = rowFiring(tr, best?.cat);
                          const plottable = canPlotTicker(tr.ticker);
                          const sideCls = isLong
                            ? "bg-emerald-600/20 text-emerald-800 dark:text-emerald-400 border-emerald-600/30"
                            : "bg-red-600/20 text-red-800 dark:text-red-400 border-red-600/30";
                          const summary = best?.cat.summary ?? null;
                          const score = best?.score ?? 0;
                          const isFirst = mIdx === 0 || mainRows[mIdx - 1].tr.ticker !== tr.ticker;
                          const currentROCFmt = getTickerCurrentROCFormatted(tr, best?.cfg.config);
                          const sigClass = classifyCurrentSignal(currentSig);
                          const rowBg = isExpanded
                            ? "bg-primary/10"
                            : sigClass === "buy"
                            ? "bg-emerald-600/10 hover:bg-emerald-600/15"
                            : sigClass === "short"
                            ? "bg-red-600/10 hover:bg-red-600/15"
                            : "hover:bg-ink/5";
                          return (
                            <tr
                              key={`${tr.ticker}-${side}`}
                              className={`${rowBg} cursor-pointer ${isFirst ? "border-t border-border" : "border-t border-border/30"}`}
                              onClick={() => setExpandedTicker(isExpanded ? null : tr.ticker)}
                              data-testid={`row-${tr.ticker}-${side}`}
                            >
                              <td className="px-2 py-1 font-bold text-foreground sticky left-0 bg-card z-10 border-r border-border whitespace-nowrap">
                                {isFirst ? tr.ticker : ""}
                                {isFirst && plottable && <OpenInChartsButton ticker={tr.ticker} source="ROC Optimizer" testId={`roc-open-charts-${tr.ticker}`} className="ml-1.5" />}
                              </td>
                              <td className="text-center px-2 py-1">
                                {best ? (
                                  <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                    <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold border ${getSignalLabelClass(currentSig)}`}>
                                      {currentSig}
                                    </span>
                                    {currentROCFmt && (
                                      <span className={`text-[10px] font-bold tabular-nums ${(tr.currentROCByPeriod?.[best.cfg.config.period] ?? 0) >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                                        {currentROCFmt}
                                      </span>
                                    )}
                                  </div>
                                ) : null}
                              </td>
                              <td className="text-center px-2 py-1">
                                <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold border ${sideCls}`}>
                                  {sideLabel}
                                </span>
                              </td>
                              <td className="text-center px-2 py-1 text-muted-foreground">
                                {best ? best.cfg.configLabel : "–"}
                              </td>
                              <td className="text-center px-2 py-1 text-foreground">
                                {best ? best.cat.label : "–"}
                              </td>
                              <td className="text-center px-2 py-1 text-muted-foreground tabular-nums">
                                {summary ? summary.count : "–"}
                              </td>
                              {horizonsFiltered.map((h: any) => {
                                const hitVal = summary
                                  ? returnMode === "band"
                                    ? summary.bandHitRate?.[h.label] ?? summary.hitRate[h.label]
                                    : summary.hitRate[h.label]
                                  : 0;
                                return (
                                  <td key={h.label} className={`text-center px-2 py-1 ${summary ? hitRateColor(hitVal) : ""}`}>
                                    {summary ? pctSigned(hitVal) : "–"}
                                  </td>
                                );
                              })}
                              {horizonsFiltered.map((h: any) => (
                                <td key={`avg-${h.label}`} className={`text-center px-2 py-1 ${summary ? (summary.avgReturn[h.label] >= 0 ? "text-green-400" : "text-red-400") : ""}`}>
                                  {summary ? pctSigned(summary.avgReturn[h.label]) : "–"}
                                </td>
                              ))}
                              {horizonsFiltered.map((h: any) => (
                                <td key={`pf-${h.label}`} className={`text-center px-2 py-1 ${summary ? profitFactorColor(summary.profitFactor[h.label]) : ""}`}>
                                  {summary
                                    ? summary.profitFactor[h.label] >= 99
                                      ? "∞"
                                      : summary.profitFactor[h.label].toFixed(2)
                                    : "–"}
                                </td>
                              ))}
                              <td className="text-center px-2 py-1">
                                {best ? (
                                  <span
                                    className="inline-block px-1.5 py-0.5 rounded font-bold"
                                    style={{
                                      backgroundColor: (() => {
                                        // scoreBackground color computed inline
                                        const s = score;
                                        if (s >= 80) return "rgba(34,197,94,0.3)";
                                        if (s >= 60) return "rgba(132,204,22,0.25)";
                                        if (s >= 40) return "rgba(234,179,8,0.25)";
                                        if (s >= 20) return "rgba(249,115,22,0.25)";
                                        return "rgba(239,68,68,0.25)";
                                      })(),
                                      color: scoreTextColor(score),
                                    }}
                                  >
                                    {score.toFixed(0)}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground dark:text-muted-foreground/85">–</span>
                                )}
                              </td>
                              <td className="px-2 py-1">
                                {best ? (
                                  <div className="flex items-center gap-1 whitespace-nowrap" onClick={(ev) => ev.stopPropagation()}>
                                    <Hinted id={`plot-on-charts-row-${tr.ticker}${isLong ? "" : "-short"}`} hint={hourlyRun ? HOURLY_PLOT_HINT : plottable ? undefined : { does: "Combined baskets have no chartable series" }}><button
                                      type="button"
                                      data-testid={`plot-on-charts-row-${tr.ticker}${isLong ? "" : "-short"}`}
                                      disabled={!plottable || hourlyRun}
                                      onClick={() => plotRowOnCharts(tr, best)}
                                     
                                      className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                                    ><LineChart className="w-3 h-3" /> Plot</button></Hinted>
                                    <Hinted id={`screen-config-row-${tr.ticker}${isLong ? "" : "-short"}`}><button
                                      type="button"
                                      data-testid={`screen-config-row-${tr.ticker}${isLong ? "" : "-short"}`}
                                      disabled={running}
                                      onClick={() => screenConfig(best.cfg)}
                                     
                                      className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                                    ><Filter className="w-3 h-3" /> Screen</button></Hinted>
                                    {sideFiring && (
                                      <span className="text-[9px] font-mono text-muted-foreground" title={sideFiring.lastDate ? `Last fired ${formatResearchBar(sideFiring.lastDate, tv)}` : "Never fired"}>
                                        {sideFiring.barsAgo === null ? "never" : sideFiring.barsAgo === 0 ? "fires today" : `${sideFiring.barsAgo}b ago`}
                                      </span>
                                    )}
                                  </div>
                                ) : null}
                              </td>
                            </tr>
                          );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Expanded ticker detail */}
                {expandedTicker &&
                  (() => {
                    const tickerData = resultsWithBest.find((t) => t.ticker === expandedTicker);
                    if (!tickerData) return null;
                    const sortedConfigs = [...tickerData.configs].sort(
                      (a, b) => b.bestRank - a.bestRank
                    );
                    return (
                      <div className="border border-border rounded p-3 bg-card/50 mb-4">
                        <h4 className="text-xs font-bold text-foreground mb-1">
                          {tickerData.ticker} — {tickerData.name}
                        </h4>
                        <p className="text-[9px] text-muted-foreground mb-3">
                          {sortedConfigs.length} configurations tested — showing top results
                        </p>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          {sortedConfigs.slice(0, 6).map((cfg, cfgIdx) => {
                            const bestCatForCfg = cfg.categories.reduce(
                              (best, cur) => (best.composite.score > cur.composite.score ? best : cur),
                              cfg.categories[0]
                            );
                            return (
                              <div key={cfgIdx} className="border border-border/50 rounded p-2">
                                <div className="flex items-center gap-2 mb-1">
                                  <span className="text-[10px] font-mono font-bold text-foreground">
                                    {cfg.configLabel}
                                  </span>
                                  <span className="text-[9px] text-muted-foreground">
                                    → {bestCatForCfg.label}
                                  </span>
                                  <span
                                    className="ml-auto inline-block px-1.5 py-0.5 rounded text-[9px] font-bold"
                                    style={{
                                      backgroundColor: (() => {
                                        const s = cfg.bestScore;
                                        if (s >= 80) return "rgba(34,197,94,0.3)";
                                        if (s >= 60) return "rgba(132,204,22,0.25)";
                                        if (s >= 40) return "rgba(234,179,8,0.25)";
                                        if (s >= 20) return "rgba(249,115,22,0.25)";
                                        return "rgba(239,68,68,0.25)";
                                      })(),
                                      color: scoreTextColor(cfg.bestScore),
                                    }}
                                  >
                                    {cfg.bestScore}
                                  </span>
                                </div>
                                {cfg.categories
                                  .filter((cat) => cat.summary.count > 0)
                                  .map((cat) => {
                                    const expandKey = `${tickerData.ticker}:${cfg.configLabel}:${cat.category}`;
                                    const isExpSig = expandedSignalsSet.has(expandKey);
                                    const signalKey = `${tickerData.ticker}::${cfg.configLabel}::${cat.category}`;
                                    const isExpHitCond = expandedSignals.has(signalKey);
                                    const catDates = cat.signalDates ?? [];
                                    const hasHitCond =
                                      !!(cat.profiles && cat.profiles.length >= 10 && tickerData.priceContext);
                                    const direction =
                                      SIGNAL_META[cat.category]?.direction === "sell" ? "sell" : "buy";
                                    return (
                                      <div key={cat.category} className="mt-1">
                                        <div className="flex items-center gap-1 mb-0.5">
                                          <span
                                            className={`text-[9px] font-bold ${getSignalLabelClass(cat.label)
                                              .split(" ")
                                              .filter((c) => c.startsWith("text-"))
                                              .join(" ")}`}
                                          >
                                            {cat.label}
                                          </span>
                                          <span className="text-[8px] text-muted-foreground">
                                            {cat.summary.count} signals
                                          </span>
                                          <Hinted id={`roc-detail-signals-${expandKey}`}><button
                                            data-testid={`roc-detail-signals-${expandKey}`}
                                            className="text-[8px] font-mono px-1 py-0 rounded border border-border bg-background text-muted-foreground hover:text-foreground ml-1"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setExpandedSignalsSet((prev) => {
                                                const next = new Set(prev);
                                                next.has(expandKey)
                                                  ? next.delete(expandKey)
                                                  : next.add(expandKey);
                                                return next;
                                              });
                                            }}
                                          >
                                            Signals ({catDates.length}) {isExpSig ? "▾" : "▸"}
                                          </button></Hinted>
                                          {hasHitCond ? (
                                            <Hinted id="roc-hit-conditions"><button data-testid="roc-hit-conditions"
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                toggleExpandedSignal(signalKey);
                                              }}
                                              className={`ml-auto px-1.5 py-0.5 rounded text-[8px] font-bold border ${
                                                isExpHitCond
                                                  ? "bg-violet-500/25 text-violet-200 border-violet-400/40"
                                                  : "bg-card/40 text-muted-foreground border-border/50 hover:bg-violet-500/15 hover:text-violet-300"
                                              }`}
                                             
                                            >
                                              {isExpHitCond ? "▾" : "▸"} Hit Conditions
                                            </button></Hinted>
                                          ) : null}
                                        </div>
                                        {/* Summary stats table */}
                                        <table className="w-full text-[9px] font-mono">
                                          <thead>
                                            <tr className="text-muted-foreground">
                                              <th className="text-left px-1 py-0.5"><Hinted id="roc-col-horizon" hint={optHelp("horizon")} span><span>{optHeader("horizon")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="roc-col-hit" hint={optHelp("hit")} span><span>{optHeader("hit")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="roc-col-win" hint={optHelp("win")} span><span>{optHeader("win")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="roc-col-avg" hint={optHelp("avg")} span><span>{optHeader("avg")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="roc-col-median" hint={optHelp("median")} span><span>{optHeader("median")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="roc-col-pathHigh" hint={optHelp("pathHigh")} span><span>{optHeader("pathHigh")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="roc-col-pathLow" hint={optHelp("pathLow")} span><span>{optHeader("pathLow")}</span></Hinted></th>
                                              <th className="text-center px-1 py-0.5"><Hinted id="roc-col-pf" hint={optHelp("pf")} span><span>{optHeader("pf")}</span></Hinted></th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {FORWARD_HORIZONS.map((h: any) => (
                                              <tr key={h.label}>
                                                <td className="px-1 py-0.5 text-foreground font-bold">{h.label}</td>
                                                <td className={`text-center px-1 py-0.5 ${hitRateColor(cat.summary.hitRate[h.label])}`}>
                                                  {pctSigned(cat.summary.hitRate[h.label])}
                                                </td>
                                                <td className={`text-center px-1 py-0.5 ${hitRateColor(cat.summary.winRate[h.label])}`}>
                                                  {pctSigned(cat.summary.winRate[h.label])}
                                                </td>
                                                <td className={`text-center px-1 py-0.5 ${cat.summary.avgReturn[h.label] >= 0 ? "text-green-400" : "text-red-400"}`}>
                                                  {pctSigned(cat.summary.avgReturn[h.label])}
                                                </td>
                                                <td className={`text-center px-1 py-0.5 ${cat.summary.medianReturn[h.label] >= 0 ? "text-green-400" : "text-red-400"}`}>
                                                  {pctSigned(cat.summary.medianReturn[h.label])}
                                                </td>
                                                <td className="text-center px-1 py-0.5 text-green-400">
                                                  {pctSigned(cat.summary.avgPeak[h.label])}
                                                </td>
                                                <td className="text-center px-1 py-0.5 text-red-400">
                                                  {pctSigned(cat.summary.avgTrough[h.label])}
                                                </td>
                                                <td className={`text-center px-1 py-0.5 ${profitFactorColor(cat.summary.profitFactor[h.label])}`}>
                                                  {cat.summary.profitFactor[h.label] >= 99
                                                    ? "∞"
                                                    : cat.summary.profitFactor[h.label].toFixed(2)}
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                        {/* Signal dates table */}
                                        {isExpSig && (
                                          <SignalDatesTable dates={catDates} persistKey={`roc-opt-detail-signals-${expandKey}`} variant="detail" />
                                        )}
                                        {/* Hit conditions evaluator */}
                                        {isExpHitCond && tickerData.priceContext && cat.profiles ? (
                                          <div className="mt-2">
                                            <EvaluatorPanelLoader
                                              ticker={
                                                tickerData.priceContext.mode === "pair" && tickerData.priceContext.pairLegA
                                                  ? tickerData.priceContext.pairLegA
                                                  : tickerData.ticker
                                              }
                                              priceContext={tickerData.priceContext}
                                              signals={cat.profiles}
                                              direction={direction}
                                              title={`${cfg.configLabel} — ${cat.label}`}
                                              useBand={returnMode === "band"}
                                            />
                                          </div>
                                        ) : null}
                                      </div>
                                    );
                                  })}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
