// Reconstructed from recovered-bundle/HarsiOptimizer-BXuhMFq0.js on 2026-06-11
import { formatEventTime, formatResearchBar } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { RankMinSignals, useRankMinSignals, useRankWorkspace, rankPresetProps, OPTIMIZER_RANK_BY_VALUES } from "@/components/RankMinSignals";
import { optHeader, optFilterLabel, optHelp } from "@/lib/optimizerColumns";
import { parseInputSelection } from "@/lib/inputSeriesSelector";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import React from "react";
import {
  getScoreWeights,
  pickBestByRankMode,
  rankValueByMode,
  scoreTextColor,
  scoreBackgroundColor,
  hitRateColor,
  profitFactorColor,
  pctSigned,
  FORWARD_HORIZONS,
  RETURN_BAND_PRESETS,
  RANK_BY_OPTIONS,
  DATE_PRESETS,
  createDateRangeFromPreset,
} from "@/lib/forwardReturns";
import type { SignalSummary, CompositeScore } from "@/lib/forwardReturns";
import { TARGET_RETURN_OPTIONS } from "@/lib/optimizerConstants";
import { filterByDateRange, defaultInputSelection, resampleWeekly } from "@/lib/optimizerInputSeries";
import { getTickers, getDates, refreshTickerData } from "@/lib/dataService";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { withPriceVariant, priceVariantOf } from "@/lib/priceVariant";
import type { TickerMeta } from "@/lib/dataService";
import { useUniverse } from "@/lib/universeContext";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { usePersistedState } from "@/lib/persistedState";
import { useRunResultsState, slimOptimizerRows } from "@/lib/runResultsState";
import { useUniverseRanking } from "@/lib/useUniverseRanking";
import type { RankEntry, RankSide, MaPairRankRow } from "@/lib/maPairRanking";
import { MaPairRankingPanel } from "@/components/MaPairRankingPanel";
import { useColumnFilters, type FilterColumn, type ColumnFilters } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useBaskets } from "@/lib/useBaskets";
import { buildBasketOhlc as buildBasketOhlcFn, getBasketOhlc as getBasketOhlcFn } from "@/lib/basketOhlc";
const buildBasketOhlc = buildBasketOhlcFn as any;
const getBasketOhlc = getBasketOhlcFn as any;
import { getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { buildFiringInfo, firingMatches, type FiringInfo, type FiringFilter } from "@/lib/screenFiring";
import {
  detectRsiThresholdSignals, detectStochKDCross, detectHaFlip, detectComposite,
  loadHarsiTickerData, loadHarsiPairData, loadHarsiItemData, loadHarsiMetricData, loadHarsiHourlyData, harsiRunMetric, harsiScreenFiring, type HarsiScreenSpec,
} from "@/lib/harsiEngine";
import { HOURLY_BARS_PER_DAY, HOURLY_MAX_NAMES, HOURLY_PLOT_HINT, isHourlyFrequency } from "@/lib/hourlyBars";
import { inputMetricOf, primeSignalMetric, metricHandoffSeries } from "@/lib/signalSeries";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { lazy, Suspense } from "react";
// Weekly × daily HARSI RSI decile study (docs/harsi-decile-plan.md P1), lazy.
const HarsiDecilesView = lazy(() => import("@/components/harsi/HarsiDecilesView"));
import { DEFAULT_DECILES_CFG, normalizeDecilesCfg, type DecilesCfg } from "@/lib/harsiDecilesCfg";
import { alertRange, alertPresetKey } from "@/lib/alerts";
import { useOptimizerClassFilter } from "@/lib/useOptimizerClassFilter";
import { usePairComboPicker } from "@/lib/usePairComboPicker";
import { useFrequency } from "@/lib/useFrequency";
import { weeklyDownsample as weeklyDownsampleFn, weeklyDownsamplePrices } from "@/lib/weeklyDownsample";
// weekly_on_daily helper: (values, dates) -> { prices, weekIndex } — the OHLCV
// weeklyDownsample has a different signature/return shape and silently broke here.
const weeklyDownsampleD = weeklyDownsamplePrices as any;
import { fetchWorkbookSeriesForTicker as fetchWorkbookSeriesForTickerFn } from "@/lib/fetchWorkbookSeriesForTicker";
const fetchWorkbookSeriesForTicker = fetchWorkbookSeriesForTickerFn as any;
const LOAD_LANES = 8;
/** The preset the page opens on: its button is lit, and the range read is that preset's. */
const OPEN_PRESET = "10y";
import { P as PresetBar } from "@/components/PresetBar";
import { useUniversePin } from "@/lib/universePin";
import { useBasketModePin } from "@/lib/basketModePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { U as UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { B as BasketTickerPill } from "@/components/BasketTickerPill";
import {
  e as evaluateSignals,
  E as EvaluatorResultPanel,
  H as HitConditionsPanel,
} from "@/components/EvaluatorPanel";
import { B as BasketPicker } from "@/components/BasketPicker";
import { InputSeriesPicker } from "@/components/InputSeriesPicker";
import { Button } from "@/components/ui/button";
import DateInput from "@/components/DateInput";
import { Hinted, HintExplainer } from "@/components/Hinted";
import type { Hint } from "@/lib/hints/types";
import "@/lib/hints/harsiOptimizer"; // registers the control-hint catalog
import { Download, LineChart, Filter } from "lucide-react";
import "@/lib/harsi";
import "@/lib/tva";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";

// ── Research → Charts / Screen-this-config hand-offs (docs §8.2/§8.3) ──
// HARSI has NO Charts renderer: "Plot" hands off dated entries only (from a
// Screen run or the Evaluate result). "Screen" re-runs the sweep on the
// current Optimize scope with a grid of exactly ONE config (the worker takes
// grid arrays) and records, per ticker, when that config last fired (one
// harsiCompute + detect pass on the same series the worker got) so the table
// can be filtered to names firing now. In-memory only.
// Firing helpers: lib/screenFiring.ts; data load, detectors and the exact-config
// firing pass: lib/harsiEngine.ts (both shared with the nightly alert).
/** Parse a HARSI config's configKey (per-kind axis order from the worker) into a grid-of-one spec. */
function parseHarsiConfig(cfg: { kind: string; configKey: string; configLabel: string } | null | undefined, preset: any): HarsiScreenSpec | null {
  if (!cfg) return null;
  const p = String(cfg.configKey ?? "").split("_").map(Number);
  if (p.length === 0 || p.some((n) => !Number.isFinite(n))) return null;
  const first = (arr: any, fallback: number) => (Array.isArray(arr) && arr.length ? arr[0] : fallback);
  const base = {
    kind: cfg.kind, label: `${cfg.configLabel} · ${cfg.kind}`,
    candleLength: 14, candleSmoothing: null as number | null, rsiLength: first(preset?.rsiLength, 14), stochLength: first(preset?.stochLength, 14),
    smoothK: first(preset?.smoothK, 3), smoothD: first(preset?.smoothD, 3), ob: first(preset?.obThresholds, 20), os: first(preset?.osThresholds, -20),
    confirmation: first(preset?.confirmation, 0), lookback: first(preset?.compositeLookback, 5),
  };
  let spec: HarsiScreenSpec;
  if (cfg.kind === "rsi_threshold" && p.length === 4) spec = { ...base, candleLength: p[0], rsiLength: p[1], ob: p[2], os: p[3] };
  else if (cfg.kind === "stoch_kd_cross" && p.length === 7) spec = { ...base, candleLength: p[0], rsiLength: p[1], stochLength: p[2], smoothK: p[3], smoothD: p[4], ob: p[5], os: p[6] };
  else if (cfg.kind === "ha_flip" && p.length === 3) spec = { ...base, candleLength: p[0], candleSmoothing: p[1], confirmation: p[2] };
  else if (cfg.kind === "composite" && p.length === 8) spec = { ...base, candleLength: p[0], rsiLength: p[1], stochLength: p[2], smoothK: p[3], smoothD: p[4], ob: p[5], os: p[6], lookback: p[7] };
  else return null;
  spec.grid = {
    candleLength: [spec.candleLength], candleSmoothing: [spec.candleSmoothing ?? first(preset?.candleSmoothing, 1)],
    rsiLength: [spec.rsiLength], stochLength: [spec.stochLength], smoothK: [spec.smoothK], smoothD: [spec.smoothD],
    obThresholds: [spec.ob], osThresholds: [spec.os], confirmation: [spec.confirmation], compositeLookback: [spec.lookback],
  };
  return spec;
}
// Hover text for Plot / Screen lives in lib/hints/harsiOptimizer.ts.
// Plot opens the Charts research view: a single ticker's price or a pair's
// A/B ratio. Combined baskets (and pairs with basket legs) have no chartable series.
const canPlotTicker = (t: string) => !!t && !/BASKET:/i.test(t);
/** Open-in-Charts symbol: pairs as upper-case "A/B"; combined baskets (named, no id) have none. */
const chartsSym = (t: string | undefined | null): string | null => (!t || /BASKET:/i.test(t) ? null : t.includes("/") ? t.toUpperCase() : t);

// ── Constants ─────────────────────────────────────────────────────────────────

const SIGNAL_KIND_LABELS: Record<string, string> = {
  rsi_threshold: "RSI OB/OS Cross",
  stoch_kd_cross: "Stoch K-D Cross",
  ha_flip: "HA Color Flip",
  composite: "Composite (RSI + Stoch)",
};

// Signal-kind descriptions moved to the hint catalog (lib/hints/harsiOptimizer.ts).

const GRID_PRESETS: Record<string, any> = {
  quick: {
    candleLength: [14],
    candleSmoothing: [1, 2, 3, 4, 5],
    rsiLength: [7, 14],
    stochLength: [14],
    smoothK: [3],
    smoothD: [3],
    obThresholds: [20, 25],
    osThresholds: [-20, -25],
    confirmation: [0, 1],
    compositeLookback: [3, 5],
  },
  standard: {
    candleLength: [10, 14, 21],
    candleSmoothing: [1, 2, 3, 4, 5, 6, 7, 8],
    rsiLength: [7, 9, 14],
    stochLength: [10, 14, 21],
    smoothK: [3, 5],
    smoothD: [3, 5],
    obThresholds: [15, 20, 25, 30],
    osThresholds: [-15, -20, -25, -30],
    confirmation: [0, 1, 2],
    compositeLookback: [3, 5, 8],
  },
  deep: {
    candleLength: [8, 10, 12, 14, 18, 21, 28],
    candleSmoothing: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    rsiLength: [5, 7, 9, 14],
    stochLength: [10, 14, 21],
    smoothK: [2, 3, 5],
    smoothD: [2, 3, 5],
    obThresholds: [15, 20, 25, 30],
    osThresholds: [-15, -20, -25, -30],
    confirmation: [0, 1, 2],
    compositeLookback: [3, 5, 8],
  },
};

const SIGNAL_KINDS = ["rsi_threshold", "stoch_kd_cross", "ha_flip", "composite"];
const GRID_SIZES = ["quick", "standard", "deep"];
const GRID_SIZE_LABELS: Record<string, string> = { quick: "Quick", standard: "Standard", deep: "Deep" };

// ── Helper: count combos ───────────────────────────────────────────────────────

function countCombos(grid: any, kind: string): number {
  const a = grid.candleLength.length;
  const S = grid.candleSmoothing.length;
  const y = grid.rsiLength.length;
  const c = grid.stochLength.length;
  const x = grid.smoothK.length;
  const l = grid.smoothD.length;
  const s = grid.obThresholds.length;
  const i = grid.osThresholds.length;
  const o = grid.confirmation.length;
  const j = grid.compositeLookback.length;
  switch (kind) {
    case "rsi_threshold":
      return a * y * s * i;
    case "stoch_kd_cross":
      return a * y * c * x * l * s * i;
    case "ha_flip":
      return a * S * o;
    case "composite":
      return a * y * c * x * l * s * i * j;
    default:
      return 0;
  }
}

// ── Signal detection helpers: lib/harsiEngine.ts ──

// ── Worker factory ─────────────────────────────────────────────────────────────

// The original hashed worker chunk was lost with the recovered bundle (the
// stale URL resolved to the SPA's index.html, the worker failed to compile,
// and Run hung forever) — the kernel now lives in
// src/workers/harsiOptimizer.worker.ts, bundled by Vite.
function createHarsiWorker(opts?: { name?: string }): Worker {
  return new Worker(new URL("../workers/harsiOptimizer.worker.ts", import.meta.url), {
    type: "module",
    name: opts?.name,
  });
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface HarsiCategoryResult {
  category: string; // "buy" | "sell"
  summary: SignalSummary;
  composite: CompositeScore;
  profiles?: any[];
}

interface HarsiConfig {
  kind: string;
  configLabel: string;
  configKey: string;
  categories: HarsiCategoryResult[];
  bestScore: number;
}

interface HarsiTickerResult {
  ticker: string;
  name?: string;
  kind: string;
  configs: HarsiConfig[];
  currentSignal: string;
  currentRsi: number | null;
  currentStochK: number | null;
  currentStochD: number | null;
  currentHaClose: number | null;
}

/** Universe ranking adapter: one entry per config per side (category "sell" = short, else long; best-scoring category per side). */
function harsiRankEntries(row: HarsiTickerResult): RankEntry[] {
  const out: RankEntry[] = [];
  for (const cfg of row?.configs ?? []) {
    const best: Record<RankSide, any> = { long: null, short: null };
    for (const cat of (cfg.categories ?? []) as any[]) {
      if (!cat?.summary || !(cat.summary.count > 0)) continue;
      const side: RankSide = cat.category === "sell" ? "short" : "long";
      if (!best[side] || (cat.composite?.score ?? -Infinity) > (best[side].composite?.score ?? -Infinity)) best[side] = cat;
    }
    for (const side of ["long", "short"] as RankSide[]) {
      const cat = best[side];
      if (!cat) continue;
      out.push({ label: cfg.configLabel, config: { configKey: cfg.configKey, kind: cfg.kind }, side, score: cat.composite?.score ?? 0, count: cat.summary.count, avgReturn: cat.summary.avgReturn, hitRate: cat.summary.hitRate });
    }
  }
  return out;
}

interface ProcessedRow {
  tr: HarsiTickerResult;
  longBest: { cfg: HarsiConfig; summary: SignalSummary; score: number; comp: CompositeScore } | null;
  shortBest: { cfg: HarsiConfig; summary: SignalSummary; score: number; comp: CompositeScore } | null;
}

// ── Column filters (header funnels) — filter in the units the cells show ─────

/** The row's displayed "best" side/config (same pick as the table render). */
function bestOfRow(r: ProcessedRow) {
  if (r.longBest && r.shortBest) return r.longBest.score >= r.shortBest.score ? { side: "Long", ...r.longBest } : { side: "Short", ...r.shortBest };
  if (r.longBest) return { side: "Long", ...r.longBest };
  if (r.shortBest) return { side: "Short", ...r.shortBest };
  return null;
}
const pct100 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : v * 100);
function harsiFilterColumns(useBand: boolean): FilterColumn<ProcessedRow>[] {
  const cols: FilterColumn<ProcessedRow>[] = [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.tr.ticker },
    { key: "currentSignal", type: "cat", label: optFilterLabel("signalNow"), get: (r) => r.tr.currentSignal },
    { key: "rsi", type: "num", label: "HA-RSI now", get: (r) => r.tr.currentRsi },
    { key: "k", type: "num", label: "HA Stoch %K now", get: (r) => r.tr.currentStochK },
    { key: "d", type: "num", label: "HA Stoch %D now", get: (r) => r.tr.currentStochD },
    { key: "ha", type: "num", label: "HA close now", get: (r) => r.tr.currentHaClose },
    { key: "score", type: "num", label: optFilterLabel("score"), get: (r) => bestOfRow(r)?.score },
    { key: "config", type: "text", label: optFilterLabel("bestConfig"), get: (r) => bestOfRow(r)?.cfg.configLabel },
    { key: "side", type: "cat", label: optFilterLabel("side"), get: (r) => bestOfRow(r)?.side },
    { key: "sigs", type: "num", label: optFilterLabel("signals"), get: (r) => bestOfRow(r)?.summary.count },
  ];
  for (const h of FORWARD_HORIZONS) {
    cols.push({
      key: "hit_" + h.label, type: "num", label: optFilterLabel("hit", { h: h.label, band: useBand }),
      get: (r) => {
        const b = bestOfRow(r);
        if (!b) return null;
        return pct100(useBand ? (b.summary as any).bandHitRate?.[h.label] ?? b.summary.hitRate[h.label] : b.summary.hitRate[h.label]);
      },
    });
  }
  for (const h of FORWARD_HORIZONS) {
    cols.push({
      key: "avg_" + h.label, type: "num", label: optFilterLabel("avg", { h: h.label }),
      get: (r) => { const b = bestOfRow(r); return b ? pct100(b.summary.avgReturn[h.label] ?? 0) : null; },
    });
  }
  return cols;
}

/** Header label + funnel (module-level so the popover survives re-renders). */
/** `hintId` (catalog key) or `hint` (inline) adds the column's hover definition. */
function FH<T>({ label, cf, k, rows, hintId, hint }: { label: React.ReactNode; cf: ColumnFilters<T>; k: string; rows: T[]; hintId?: string; hint?: Hint | string }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {hintId || hint ? <Hinted id={hintId ?? `harsi-opt-col-${k}`} hint={hint} span><span>{label}</span></Hinted> : label}
      <ColumnFilterButton cf={cf} columnKey={k} rows={rows} />
    </span>
  );
}

// ── Sub-components ─────────────────────────────────────────────────────────────

interface HarsiDetailPanelProps {
  tr: HarsiTickerResult;
  horizons: typeof FORWARD_HORIZONS;
  useBand: boolean;
  priceContext: any;
  hitConditionsOpen: Set<string>;
  toggleHitConditions: (key: string) => void;
}

function HarsiDetailPanel({
  tr,
  horizons,
  useBand,
  priceContext,
  hitConditionsOpen,
  toggleHitConditions,
}: HarsiDetailPanelProps) {
  const topConfigs = useMemo(
    () => [...tr.configs].sort((a, b) => b.bestScore - a.bestScore).slice(0, 8),
    [tr.configs]
  );
  return (
    <div className="space-y-2">
      <div className="text-xs text-muted-foreground">
        Top configs for {tr.ticker} · {SIGNAL_KIND_LABELS[tr.kind]}
      </div>
      <table className="w-full text-[11px]">
        <thead>
          <tr className="border-b border-border">
            <th className="text-left px-2 py-1"><Hinted id="harsi-opt-col-config" hint={optHelp("config")} span><span>{optHeader("config")}</span></Hinted></th>
            <th className="text-left px-2 py-1"><Hinted id="harsi-opt-col-side" hint={optHelp("side")} span><span>{optHeader("side")}</span></Hinted></th>
            {/* Composite (0–100) here; the results table's Rank score is the 0.6 composite + 0.4 hit blend, same 0–100 scale. */}
            <th className="text-right px-2 py-1"><Hinted id="harsi-opt-col-score" hint={optHelp("score", { score: "composite" })} span><span>Composite score</span></Hinted></th>
            <th className="text-right px-2 py-1"><Hinted id="harsi-opt-col-signals" hint={optHelp("signals")} span><span>{optHeader("signals")}</span></Hinted></th>
            {horizons.map((h) => (
              <th key={"hh" + h.label} className="text-right px-1.5 py-1">
                <Hinted id="harsi-opt-col-hit" hint={optHelp("hit", { h: h.label, band: useBand })} span><span>{optHeader("hit", { h: h.label, band: useBand })}</span></Hinted>
              </th>
            ))}
            <th className="text-right px-2 py-1"><Hinted id="harsi-opt-col-pfBest" hint={optHelp("pfBest")} span><span>{optHeader("pfBest")}</span></Hinted></th>
          </tr>
        </thead>
        <tbody>
          {topConfigs.map((cfg) => {
            const bestCat = cfg.categories.reduce(
              (a, b) => (a.composite.score > b.composite.score ? a : b)
            );
            const summary = bestCat.summary;
            const bestPF = Math.max(...horizons.map((h) => summary.profitFactor[h.label] ?? 0));
            const expandKey = `${tr.ticker}::${cfg.configLabel}::${bestCat.category}`;
            const isOpen = hitConditionsOpen.has(expandKey);
            const hasProfiles = !!(bestCat.profiles && bestCat.profiles.length >= 10 && priceContext);
            return (
              <React.Fragment key={cfg.configKey}>
                <tr className="border-b border-border/40">
                  <td
                    className="px-2 py-1 truncate max-w-[280px]"
                    title={cfg.configLabel}
                  >
                    {cfg.configLabel}
                  </td>
                  <td className="px-2 py-1">
                    <span
                      className={
                        bestCat.category === "buy" ? "text-emerald-400" : "text-rose-400"
                      }
                    >
                      {bestCat.category === "buy" ? "Long" : "Short"}
                    </span>
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums">
                    <span
                      style={{
                        backgroundColor: scoreBackgroundColor(bestCat.composite.score),
                        color: scoreTextColor(bestCat.composite.score),
                        padding: "1px 5px",
                        borderRadius: 3,
                        fontWeight: 600,
                      }}
                    >
                      {bestCat.composite.score}
                    </span>
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums">{summary.count}</td>
                  {horizons.map((h) => {
                    const val = useBand
                      ? (summary as any).bandHitRate?.[h.label] ?? summary.hitRate[h.label]
                      : summary.hitRate[h.label];
                    return (
                      <td
                        key={"hh" + h.label + cfg.configKey}
                        className={`px-1.5 py-1 text-right tabular-nums ${hitRateColor(val)}`}
                      >
                        {(val * 100).toFixed(0)}%
                      </td>
                    );
                  })}
                  <td className={`px-2 py-1 text-right tabular-nums ${profitFactorColor(bestPF)}`}>
                    {hasProfiles ? (
                      <Hinted id="harsi-hc"><button
                        type="button"
                        data-testid={`harsi-hc-${cfg.configKey}`}
                        onClick={() => toggleHitConditions(expandKey)}
                        className={`mr-2 px-1.5 py-0.5 rounded text-[9px] font-bold border align-middle ${
                          isOpen
                            ? "bg-violet-500/25 text-violet-200 border-violet-400/40"
                            : "bg-card/40 text-muted-foreground border-border/50 hover:bg-violet-500/15 hover:text-violet-300"
                        }`}
                      >
                        {isOpen ? "▾" : "▸"} HC
                      </button></Hinted>
                    ) : null}
                    {bestPF.toFixed(2)}
                  </td>
                </tr>
                {isOpen && hasProfiles && priceContext && bestCat.profiles ? (
                  <tr className="border-b border-border/40 bg-muted/10">
                    <td colSpan={5 + horizons.length} className="px-2 py-2">
                      <HitConditionsPanel
                        ticker={
                          priceContext.mode === "pair" && priceContext.pairLegA
                            ? priceContext.pairLegA
                            : tr.ticker
                        }
                        priceContext={priceContext}
                        signals={bestCat.profiles}
                        direction={bestCat.category === "sell" ? "sell" : "buy"}
                        title={`${cfg.configLabel} — ${bestCat.category === "buy" ? "Long" : "Short"}`}
                        useBand={useBand}
                      />
                    </td>
                  </tr>
                ) : null}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface HarsiRowProps {
  er: ProcessedRow;
  best: { side: string; cfg: HarsiConfig; summary: SignalSummary; score: number; comp: CompositeScore };
  expanded: boolean;
  onToggle: () => void;
  horizons: typeof FORWARD_HORIZONS;
  useBand: boolean;
  priceContext: any;
  hitConditionsOpen: Set<string>;
  toggleHitConditions: (key: string) => void;
  /** Plot / Screen hand-off buttons (rendered in the trailing Actions cell). */
  actions?: React.ReactNode;
}

function HarsiRow({
  er,
  best,
  expanded,
  onToggle,
  horizons,
  useBand,
  priceContext,
  hitConditionsOpen,
  toggleHitConditions,
  actions,
}: HarsiRowProps) {
  const tr = er.tr;
  return (
    <React.Fragment>
      <tr
        className="border-b border-border/50 hover:bg-accent/40 cursor-pointer"
        onClick={onToggle}
      >
        <td className="px-3 py-1.5 font-mono font-semibold whitespace-nowrap">
          {tr.ticker}
          <OpenInChartsButton ticker={chartsSym(tr.ticker)} source="HARSI Optimizer" testId={`harsi-open-charts-${tr.ticker}`} className="ml-1.5" />
        </td>
        <td className="px-2 py-1.5">
          <span
            className={
              tr.currentSignal.startsWith("→ Buy")
                ? "text-emerald-400 font-semibold"
                : tr.currentSignal.startsWith("→ Sell")
                ? "text-rose-400 font-semibold"
                : "text-muted-foreground"
            }
          >
            {tr.currentSignal}
          </span>
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums">
          {tr.currentRsi !== null ? tr.currentRsi.toFixed(1) : "—"}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums">
          {tr.currentStochK !== null ? tr.currentStochK.toFixed(1) : "—"}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums">
          {tr.currentStochD !== null ? tr.currentStochD.toFixed(1) : "—"}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums">
          {tr.currentHaClose !== null ? tr.currentHaClose.toFixed(1) : "—"}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums">
          <span
            style={{
              backgroundColor: scoreBackgroundColor(best.score),
              color: scoreTextColor(best.score),
              padding: "1px 6px",
              borderRadius: 4,
              fontWeight: 600,
            }}
          >
            {typeof best.score === "number" && Number.isFinite(best.score) ? +best.score.toFixed(1) : best.score}
          </span>
        </td>
        <td className="px-2 py-1.5 max-w-[260px] truncate" title={best.cfg.configLabel}>
          {best.cfg.configLabel}
        </td>
        <td className="px-2 py-1.5">
          <span className={best.side === "Long" ? "text-emerald-400" : "text-rose-400"}>
            {best.side}
          </span>
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums">{best.summary.count}</td>
        {horizons.map((h) => {
          const val = useBand
            ? (best.summary as any).bandHitRate?.[h.label] ?? best.summary.hitRate[h.label]
            : best.summary.hitRate[h.label];
          return (
            <td
              key={"hit" + h.label}
              className={`px-1.5 py-1.5 text-right tabular-nums ${hitRateColor(val)}`}
            >
              {(val * 100).toFixed(0)}%
            </td>
          );
        })}
        {horizons.map((h) => (
          <td key={"avg" + h.label} className="px-1.5 py-1.5 text-right tabular-nums">
            {pctSigned(best.summary.avgReturn[h.label] ?? 0)}
          </td>
        ))}
        <td className="px-2 py-1.5">{actions ?? null}</td>
      </tr>
      {expanded && (
        <tr className="border-b border-border/50 bg-muted/20">
          <td colSpan={11 + horizons.length * 2} className="px-3 py-2">
            <HarsiDetailPanel
              tr={tr}
              horizons={horizons}
              useBand={useBand}
              priceContext={priceContext}
              hitConditionsOpen={hitConditionsOpen}
              toggleHitConditions={toggleHitConditions}
            />
          </td>
        </tr>
      )}
    </React.Fragment>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────

export default function HarsiOptimizer() {
  const tv = useTimeView();
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  const [selectedTicker, setSelectedTicker] = useState("");
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [runMode, setRunMode] = useState("single");
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [basketTickers, setBasketTickers] = useState<string[]>([]);
  /** Saved basket the list was loaded from ("" = hand-built); presets re-read it in live mode. */
  const [basketSourceId, setBasketSourceId] = useState("");
  const [basketMode, setBasketMode] = useState("stocks");
  const { baskets } = useBaskets();
  const [signalKind, setSignalKind] = useState("rsi_threshold");
  const [gridSize, setGridSize] = useState("deep");
  const [datePreset, setDatePreset] = useState(OPEN_PRESET);
  // The range of the preset the buttons show as picked. Until 2026-12-25 the page opened with 10Y lit and a range
  // from 2000 to today (createDateRange's own default), so a first run read every bar there was until a preset was pressed.
  const [dateRange, setDateRange] = useState<any>(() => createDateRangeFromPreset(OPEN_PRESET));
  const [rsiSmoothed, setRsiSmoothed] = useState(true);
  const [candleSmoothing, setCandleSmoothing] = useState(1);
  const [stochFit, setStochFit] = useState(80);
  const [returnMode, setReturnMode] = useState("threshold");
  const [targetReturn, setTargetReturn] = useState(0.05);
  const [bandMin, setBandMin] = useState(0.03);
  const [bandMax, setBandMax] = useState(0.07);
  const [minHold, setMinHold] = useState(1);
  const [running, setRunning] = useState(false);
  const [inputSelection, setInputSelection] = usePersistedState(
    "harsi-input-selection",
    defaultInputSelection
  );
  const { frequency, setFrequency, frequencyUI } = useFrequency("harsi", "daily", running,
    // Offer only what runs: pairs and a combined basket load daily bars with no resampling (the
    // worker ignores the frequency there), so they are daily-only; W/D and M/D ran on plain
    // weekly / monthly bars (= W, M), so they are not offered (frequency plan B10, B11).
    runMode === "pair" || runMode === "pairCombo" || (runMode === "basket" && basketMode === "combined") ? ["daily"]
      // Hourly bars (lib/hourlyBars) for single names on price — a metric has no hourly series.
      : inputMetricOf(inputSelection) ? ["daily", "weekly", "monthly"] : ["daily", "weekly", "monthly", "hourly"]);
  const hourlyRun = isHourlyFrequency(frequency);
  const resampleMode = frequency === "weekly" ? "weekly" : frequency === "monthly" ? "monthly" : "daily";
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [workerProgress, setWorkerProgress] = useState<{
    ticker: string;
    done: number;
    total: number;
  } | null>(null);
  const { results, setResults, persistResults, persistedSnapshot } = useRunResultsState<HarsiTickerResult>("harsi:results", (r) => slimOptimizerRows(r as any[], { maxConfigs: 24 }) as HarsiTickerResult[]);
  const rank = useUniverseRanking({ storageKey: "harsi:pairRanking", results, running, extract: harsiRankEntries });
  const [priceContextMap, setPriceContextMap] = useState<Map<string, any>>(new Map());
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [hitConditionsOpen, setHitConditionsOpen] = useState<Set<string>>(new Set());
  useExpandedSync("harsi-hit-conditions", hitConditionsOpen, setHitConditionsOpen);
  const toggleHitConditions = useCallback((key: string) => {
    setHitConditionsOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const [filterText, setFilterText] = useState("");
  const [sortState, setSortState] = useState<{ col: string; dir: string }>({
    col: "score",
    dir: "desc",
  });
  const [rankBy, setRankBy] = useState("composite");
  const [rankMinSignals, setRankMinSignals] = useRankMinSignals("harsi-optimizer");
  const scoreWeights = useMemo(() => ({ ...(getScoreWeights as any)(rankBy), minSignals: rankMinSignals }), [rankBy, rankMinSignals]);
  const [activeTab, setActiveTab] = useState("optimize");
  // MTF Deciles tab settings (persisted; in workspaces and presets).
  const [decilesCfg, setDecilesCfg] = usePersistedState<DecilesCfg>("harsi:deciles-cfg", DEFAULT_DECILES_CFG);
  const [evalSide, setEvalSide] = useState("long");
  const [evalResult, setEvalResult] = usePersistedState<any>("harsi:evalResult", null);
  // Plot-freshness guard: the plot-input key captured when the last Evaluate
  // STARTED (null after a persisted restore → Plot disabled until re-run).
  const [evalRanKey, setEvalRanKey] = useState<string | null>(null);
  const evalPlotKeyRef = useRef<string>("");
  const [evalPriceContext, setEvalPriceContext] = useState<any>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evalSignalKind, setEvalSignalKind] = useState("rsi_threshold");
  const [evalCandleLen, setEvalCandleLen] = useState(14);
  const [evalRsiLen, setEvalRsiLen] = useState(14);
  const [evalStochLen, setEvalStochLen] = useState(14);
  const [evalSmoothK, setEvalSmoothK] = useState(3);
  const [evalSmoothD, setEvalSmoothD] = useState(3);
  const [evalObThreshold, setEvalObThreshold] = useState(20);
  const [evalOsThreshold, setEvalOsThreshold] = useState(-20);
  const [evalConfirmation, setEvalConfirmation] = useState(0);
  const [evalCompositeLookback, setEvalCompositeLookback] = useState(5);
  // Screen-this-config: pending one-config spec + per-ticker firing info (in-memory).
  const screenRef = useRef<HarsiScreenSpec | null>(null);
  // The screen spec of the latest run (screenRef is consumed at run start) — what "Alert me" stores.
  const [lastScreen, setLastScreen] = useState<HarsiScreenSpec | null>(null);
  // The frequency the last screen ran on: its alert re-screens at the live picker, so a changed picker must re-run first.
  const lastScreenFreqRef = useRef("");
  const [screenFiring, setScreenFiring] = useState<Map<string, FiringInfo>>(new Map());
  const [screenLabel, setScreenLabel] = useState<string | null>(null);
  const [firingFilter, setFiringFilter] = useState<FiringFilter>("all");
  const [firingBars, setFiringBars] = useState(5);

  const cancelRef = useRef(false);
  const tickerInitRef = useRef(false);
  const workerPoolRef = useRef<any>(null);
  // Input Series "Metric…" (docs/metric-expansion-partial-plan.md P6): HA-RSI on the metric,
  // outcomes on price. Pairs / combined baskets stay on price.
  const pickedMetric = inputMetricOf(inputSelection);
  const runMetric = harsiRunMetric({ runMode, inputSelection }, runMode === "basket" && basketMode === "combined");
  const runSignalNote = !pickedMetric ? null : !runMetric ? "Pairs and combined baskets run on price" : `Signal on ${pickedMetric} · returns on price`;
  // Metric switch: runs tag themselves; a switch bumps the token so a run / evaluate in flight
  // on the old series can't land under the new one.
  const runTokenRef = useRef(0);
  /** Input Series change: switching to / from / between metrics clears the results and the
   *  Evaluate result and invalidates any run in flight (a handler, so hydration keeps its rows). */
  const onInputSelection = (next: any) => {
    if (inputMetricOf(next) !== inputMetricOf(inputSelection)) {
      runTokenRef.current++;
      cancelRef.current = true;
      setResults([]);
      rank.clear();
      setPriceContextMap(new Map());
      setEvalResult(null);
      setEvalPriceContext(null);
      setScreenFiring(new Map());
    }
    setInputSelection(next);
  };

  const { universeTickers } = useUniverse();
  const filteredByUniverse = useMemo(
    () => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers),
    [allTickers, universeTickers]
  );
  const classFilter = useOptimizerClassFilter(
    filteredByUniverse,
    runMode === "universe",
    "harsi-clf"
  );
  const pairComboPicker = usePairComboPicker(
    allTickers.map((t) => t.ticker),
    runMode === "pairCombo",
    "harsi-pc"
  );
  const universePin = useUniversePin(); // template saved-list pin (lib/universePin)
  // Template saved-list pin: exact mode runs the saved names, taken from the
  // broadest pool so names that have since left the filter come back.
  const pinPool = useMemo(() => {
    const seen = new Set(allTickers.map((t: any) => t.ticker));
    return [...allTickers, ...classFilter.filteredTickers.filter((t: any) => !seen.has(t.ticker))];
  }, [allTickers, classFilter.filteredTickers]);
  const pinnedUniverse = useMemo(
    () => (universePin.exact && runMode === "universe" ? universePin.pick(pinPool, (t: any) => t.ticker) : classFilter.filteredTickers),
    [universePin.exact, universePin.pick, pinPool, classFilter.filteredTickers, runMode],
  );
  // Basket mode: a preset's saved list vs the linked basket's current members (lib/basketModePin).
  const basketPin = useBasketModePin({ active: runMode === "basket", pin: universePin, basketTickers, setBasketTickers, sourceId: basketSourceId });
  const pinLiveTickers = useMemo(() => classFilter.filteredTickers.map((t: any) => t.ticker), [classFilter.filteredTickers]);
  const pinPoolTickers = useMemo(() => pinPool.map((t: any) => t.ticker), [pinPool]);
  const universeTicks = pinnedUniverse;

  useEffect(() => {
    getTickers().then((tickers) => {
      setAllTickers(tickers);
      if (tickers.length > 0 && !tickerInitRef.current) setSelectedTicker(tickers[0].ticker);
      if (tickers.length > 0) {
        setPairTickerA((prev) => prev || tickers[0].ticker);
        setPairTickerB((prev) => prev || (tickers[1]?.ticker ?? tickers[0].ticker));
      }
    });
  }, []);

  useEffect(() => {
    if (filteredByUniverse.length > 0 && selectedTicker && filteredByUniverse.find((t) => t.ticker === selectedTicker)) {
      // no-op, ticker is valid
    }
  }, [filteredByUniverse, selectedTicker]);

  // Last-updated label for the single ticker. Records carry no fetchedAt, so
  // this was always "now" — after downloading the full ~5 MB record for it.
  useEffect(() => {
    if (runMode !== "single" || !selectedTicker) return;
    setLastFetchedAt(Date.now());
  }, [runMode, selectedTicker]);

  const handleRefresh = async () => {
    if (runMode !== "single" || !selectedTicker) return;
    setRefreshing(true);
    try {
      const result = await refreshTickerData(selectedTicker);
      setLastFetchedAt((result as any).fetchedAt ?? Date.now());
    } finally {
      setRefreshing(false);
    }
  };

  const comboCount = useMemo(
    () => countCombos(GRID_PRESETS[gridSize], signalKind),
    [gridSize, signalKind]
  );

  // ── Load data for a ticker ─────────────────────────────────────────────────

  function loadTickerData(ticker: string, freqMode: string, dates: string[], dr: any) {
    return loadHarsiTickerData(ticker, freqMode, dates, dr, priceVariantOf(inputSelection));
  }

  function loadPairData(tickerA: string, tickerB: string, dates: string[], dr: any) {
    return loadHarsiPairData(tickerA, tickerB, dates, dr);
  }

  // The run's name list (also what a nightly alert stores). Empty = nothing to run.
  const buildRunList = (): { tickerList: any[]; combinedBasket: any } => {
    let tickerList: any[];
    if (runMode === "pair") {
      if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) return { tickerList: [], combinedBasket: null };
      const label = `${pairTickerA}/${pairTickerB}`;
      tickerList = [{ ticker: label, name: label }];
    } else if (runMode === "single") {
      if (!selectedTicker) return { tickerList: [], combinedBasket: null };
      const found = filteredByUniverse.find((t) => t.ticker === selectedTicker);
      tickerList = found ? [found] : [{ ticker: selectedTicker, name: selectedTicker }];
    } else if (runMode === "basket") {
      if (basketMode === "combined") {
        if (basketTickers.length === 0) return { tickerList: [], combinedBasket: null };
        const basket = buildBasketOhlc(basketTickers, baskets);
        tickerList = [{ ticker: `BASKET:${basket.name}`, name: `BASKET:${basket.name}` }];
      } else {
        tickerList = basketTickers.map(
          (t) =>
            filteredByUniverse.find((v) => v.ticker.toUpperCase() === t.toUpperCase()) ?? {
              ticker: t,
              name: t,
            }
        );
      }
    } else if (runMode === "pairCombo") {
      if (pairComboPicker.pairs.length === 0) return { tickerList: [], combinedBasket: null };
      tickerList = pairComboPicker.pairs.map((p: any) => ({
        ticker: p.label,
        name: p.label,
        pairA: p.a,
        pairB: p.b,
      }));
    } else {
      tickerList = universeTicks;
    }

    const combinedBasket =
      runMode === "basket" && basketMode === "combined"
        ? buildBasketOhlc(basketTickers, baskets)
        : null;
    return { tickerList, combinedBasket };
  };

  const handleRunOptimizer = useCallback(async () => {
    // Screen-this-config: a pending one-config spec constrains the grid (and
    // signal kind) for THIS run only and records per-ticker firing info; a
    // normal run clears it.
    const screen = screenRef.current;
    screenRef.current = null;
    setLastScreen(screen);
    lastScreenFreqRef.current = String(frequency);
    setScreenFiring(new Map());
    setScreenLabel(screen?.label ?? null);
    const firingMap = new Map<string, FiringInfo>();
    const harsiFiring = (data: { closes: number[]; highs: number[]; lows: number[]; priceDates: string[] }): Promise<FiringInfo | null> =>
      screen ? harsiScreenFiring(screen, data, { candleSmoothing, rsiSmoothed, stochFit }) : Promise.resolve(null);
    setRunning(true);
    setResults([]);
    if (!screen) rank.clear();
    setPriceContextMap(new Map());
    setHitConditionsOpen(new Set());
    setWorkerProgress(null);
    cancelRef.current = false;
    const runToken = ++runTokenRef.current;
    /** Superseded by an Input Series switch — drop whatever this run produces. */
    const stale = () => runToken !== runTokenRef.current;

    const { tickerList, combinedBasket } = buildRunList();
    if (tickerList.length === 0) {
      setRunning(false);
      return;
    }
    if (hourlyRun && tickerList.length > HOURLY_MAX_NAMES) {
      setRunning(false);
      window.alert(`Hourly runs take at most ${HOURLY_MAX_NAMES} names (this scope has ${tickerList.length}). Narrow the scope, or use a daily / weekly frequency.`);
      return;
    }

    setProgress({ current: 0, total: tickerList.length });
    // Universe / basket runs on a metric: load it for every name in ONE batch request.
    if (runMetric && tickerList.length > 1) await primeSignalMetric(tickerList.map((t: any) => t.ticker), runMetric);
    if (stale()) { setRunning(false); return; }

    // Set up worker pool for universe mode
    let pool: any = null;
    if (runMode === "universe" || runMode === "basket" || runMode === "pairCombo") {
      // Real worker pool — the old `{ W }` destructure of lib/workerPool was
      // always undefined (no such export), so universe runs silently no-oped.
      const cores = Math.min(Math.max(2, navigator.hardwareConcurrency || 4), 8);
      try {
        const { RealWorkerPool } = await import("@/lib/realWorkerPool");
        pool = new RealWorkerPool(() => createHarsiWorker(), cores);
        workerPoolRef.current = pool;
      } catch {
        workerPoolRef.current = null;
      }
    } else {
      workerPoolRef.current = null;
    }

    const optimizerParams = {
      kind: screen?.kind ?? signalKind,
      grid: screen?.grid ?? GRID_PRESETS[gridSize],
      rsiSmoothed,
      candleSmoothing,
      stochFit,
      targetReturn,
      returnMode,
      bandMin,
      bandMax,
      minHold,
      ...(hourlyRun ? { barsPerDay: HOURLY_BARS_PER_DAY } : {}),
    };

    const accumulated: HarsiTickerResult[] = [];
    const ctxMap = new Map<string, any>();
    let completedCount = 0;
    const dates = await getDates();

    const runItem = async (ticker: any) => {
      if (cancelRef.current) return;
      try {
        const data: any = await loadHarsiItemData(ticker, {
          runMode, frequency: frequency as string, resampleMode, dateRange, pairTickerA, pairTickerB, variant: priceVariantOf(inputSelection),
          ...(runMetric ? { inputSelection } : {}),
        }, { dates, combinedBasket });
        if (!data || cancelRef.current || stale()) return;
        if (screen) {
          try {
            const info = await harsiFiring(data);
            if (info) firingMap.set(ticker.ticker, info);
          } catch {}
        }

        // Price features (hit conditions) read the traded price: on a metric run, price for all three.
        const px: number[] | undefined = data.priceCloses;
        const priceContext = {
          prices: px ?? data.closes,
          highs: px ?? data.highs,
          lows: px ?? data.lows,
          volumes: data.volumes,
          dates: data.priceDates,
          globalIndices: data.globalIndices,
          benchmarkPrices: null,
          mode: runMode === "pair" || runMode === "pairCombo" ? "pair" : "single",
          pairLegA:
            runMode === "pairCombo" ? ticker.pairA : runMode === "pair" ? pairTickerA : undefined,
          pairLegB:
            runMode === "pairCombo" ? ticker.pairB : runMode === "pair" ? pairTickerB : undefined,
        };

        if (runMode === "single" || runMode === "pair") {
          // single-threaded worker
          const worker = createHarsiWorker();
          const result: HarsiTickerResult = await new Promise((resolve, reject) => {
            const onMsg = (event: MessageEvent) => {
              const msg = event.data;
              if (msg.type === "progress") {
                setWorkerProgress({
                  ticker: ticker.ticker,
                  done: msg.configsDone,
                  total: msg.configsTotal,
                });
              } else if (msg.type === "result") {
                if (msg.result && !stale()) {
                  accumulated.push(msg.result);
                  ctxMap.set(msg.result.ticker, priceContext);
                }
                worker.removeEventListener("message", onMsg);
                worker.terminate();
                resolve(msg.result);
              } else if (msg.type === "error") {
                worker.removeEventListener("message", onMsg);
                worker.terminate();
                reject(new Error(msg.error));
              }
            };
            worker.addEventListener("message", onMsg);
            worker.postMessage({
              type: "run",
              id: 1,
              ticker: ticker.ticker,
              name: ticker.name ?? ticker.ticker,
              closes: data.closes,
              highs: data.highs,
              lows: data.lows,
              ...(px ? { priceCloses: px } : {}),
              params: optimizerParams,
              frequency,
              timeframe: resampleMode,
            });
          });
        } else if (pool) {
          const result = await pool.run({
            type: "run",
            ticker: ticker.ticker,
            name: ticker.name ?? ticker.ticker,
            closes: data.closes,
            highs: data.highs,
            lows: data.lows,
            ...(px ? { priceCloses: px } : {}),
            params: optimizerParams,
            frequency,
            timeframe: resampleMode,
          });
          if (result && !stale()) {
            accumulated.push(result);
            ctxMap.set(result.ticker, priceContext);
          }
        }
      } catch {}
      finally {
        completedCount++;
        setProgress({ current: completedCount, total: tickerList.length });
        if ((completedCount % 3 === 0 || completedCount === tickerList.length) && !stale()) {
          setResults([...accumulated]);
          setPriceContextMap(new Map(ctxMap));
          if (screen) setScreenFiring(new Map(firingMap));
        }
      }
    };

    // A few names in flight at once: a group of thousands must not load together.
    let nextItem = 0;
    await Promise.all(
      Array.from({ length: Math.min(LOAD_LANES, tickerList.length) }, async () => {
        while (nextItem < tickerList.length && !cancelRef.current) await runItem(tickerList[nextItem++]);
      }),
    );
    if (stale()) { pool?.terminate(); if (workerPoolRef.current === pool) workerPoolRef.current = null; setWorkerProgress(null); setRunning(false); return; }
    setResults([...accumulated]);
    // A Screen (grid-of-one) run must not overwrite the persisted full sweep.
    if (!screen) { persistResults(accumulated); rank.finish(accumulated); }
    setPriceContextMap(new Map(ctxMap));
    if (screen) setScreenFiring(new Map(firingMap));
    pool?.terminate();
    workerPoolRef.current = null;
    setWorkerProgress(null);
    setRunning(false);
  }, [rank.clear, rank.finish, inputSelection,
    runMode,
    frequency,
    selectedTicker,
    pairTickerA,
    pairTickerB,
    filteredByUniverse,
    signalKind,
    gridSize,
    rsiSmoothed,
    candleSmoothing,
    stochFit,
    returnMode,
    targetReturn,
    bandMin,
    bandMax,
    minHold,
    dateRange,
    basketTickers,
    basketMode,
    baskets,
    universeTicks,
    pairComboPicker.pairs,
    runMetric,
  ]);
  useOptimizerRunAll(handleRunOptimizer); // unified /optimizers "Run selected" fan-out

  // ── Research → Charts / Screen hand-offs ──
  /** Plot a row's dated entries (HARSI has no Charts indicator; needs a Screen run for this row). */
  const plotRowOnCharts = useCallback((ticker: string, cfg: HarsiConfig | undefined) => {
    const info = screenFiring.get(ticker);
    if (!cfg || !canPlotTicker(ticker) || !info || info.signals.length === 0) return;
    // Metric run: entries were found on the metric — plot that series (single names only).
    const series = runMetric && !ticker.includes("/") ? metricHandoffSeries(inputSelection) : undefined;
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker,
      ...(series ? { series } : {}),
      label: `HARSI ${cfg.configLabel} · ${SIGNAL_KIND_LABELS[cfg.kind] ?? cfg.kind}`,
      source: "research:harsi",
      indicators: [],
      signals: info.signals,
    });
  }, [inputSelection, screenFiring, runMetric]);

  /** Copy a row's best config into the Evaluate inputs and re-run the sweep on the current scope with that ONE config. */
  const screenConfig = useCallback((cfg: HarsiConfig | undefined) => {
    if (running || !cfg) return;
    const spec = parseHarsiConfig(cfg, GRID_PRESETS[gridSize]);
    if (!spec) return;
    setEvalSignalKind(spec.kind);
    setEvalCandleLen(spec.candleLength); setEvalRsiLen(spec.rsiLength); setEvalStochLen(spec.stochLength);
    setEvalSmoothK(spec.smoothK); setEvalSmoothD(spec.smoothD);
    setEvalObThreshold(spec.ob); setEvalOsThreshold(spec.os);
    setEvalConfirmation(spec.confirmation); setEvalCompositeLookback(spec.lookback);
    if (spec.candleSmoothing !== null) setCandleSmoothing(spec.candleSmoothing);
    setFiringFilter("recent");
    screenRef.current = spec;
    void handleRunOptimizer();
  }, [running, gridSize, handleRunOptimizer]);

  /** Universe ranking → Screen: look up the real config in the top name's row by label. */
  const screenFromRanking = (r: MaPairRankRow) => {
    const row = results.find((x) => x.ticker === r.topTicker) ?? results[0];
    const cfg = row?.configs.find((c) => c.configLabel === r.label);
    if (cfg) screenConfig(cfg);
  };

  const evalPlotTicker = useMemo(() => {
    const t = runMode === "pair" ? "" : runMode === "single" ? selectedTicker : runMode === "basket" ? (basketMode === "combined" ? "" : basketTickers[0] ?? "") : filteredByUniverse[0]?.ticker ?? "";
    return canPlotTicker(t) ? t : "";
  }, [runMode, selectedTicker, basketMode, basketTickers, filteredByUniverse]);

  const evalPlotKey = useMemo(
    () => JSON.stringify([evalPlotTicker, evalSide, evalSignalKind, evalCandleLen, evalRsiLen, evalObThreshold, evalOsThreshold, runMetric]),
    [evalPlotTicker, evalSide, evalSignalKind, evalCandleLen, evalRsiLen, evalObThreshold, evalOsThreshold, runMetric]);
  evalPlotKeyRef.current = evalPlotKey;
  const evalPlotStale = evalRanKey !== evalPlotKey;

  const plotEvalOnCharts = useCallback(() => {
    if (!evalResult || !evalPlotTicker || evalPlotStale) return;
    const dir: "up" | "down" = evalSide === "long" ? "up" : "down";
    const signals = ((evalResult.signals ?? []) as Array<{ date?: string }>)
      .filter((s) => typeof s.date === "string" && s.date)
      .map((s) => ({ date: s.date as string, direction: dir }));
    if (signals.length === 0) return;
    const series = runMetric ? metricHandoffSeries(inputSelection) : undefined;
    sendConfigToCharts({
      priceVariant: priceVariantOf(inputSelection),
      ticker: evalPlotTicker,
      ...(series ? { series } : {}),
      label: `HARSI ${SIGNAL_KIND_LABELS[evalSignalKind]} CL${evalCandleLen} RSI${evalRsiLen} OB${evalObThreshold}/OS${evalOsThreshold}`,
      source: "research:harsi",
      indicators: [],
      signals,
    });
  }, [inputSelection, evalResult, evalPlotTicker, evalPlotStale, evalSide, evalSignalKind, evalCandleLen, evalRsiLen, evalObThreshold, evalOsThreshold, runMetric]);

  const handleCancel = () => {
    cancelRef.current = true;
    workerPoolRef.current?.terminate();
    workerPoolRef.current = null;
    setRunning(false);
    setWorkerProgress(null);
  };

  const handleEvaluate = useCallback(async () => {
    setEvaluating(true);
    setEvalResult(null);
    setEvalRanKey(null);
    const startKey = evalPlotKeyRef.current;
    const evalToken = runTokenRef.current;
    setEvalPriceContext(null);
    try {
      const dates = await getDates();
      let data: any;
      if (hourlyRun) {
        const sym = runMode === "basket" ? (basketMode === "combined" ? "" : basketTickers[0] ?? "") : runMode === "single" ? selectedTicker : runMode === "pair" ? "" : filteredByUniverse[0]?.ticker ?? "";
        data = sym ? await loadHarsiHourlyData(sym, dates, dateRange) : null;
      } else if (runMetric) {
        // HA-RSI on the metric, outcomes on price (data.priceCloses).
        const sym = runMode === "basket" ? basketTickers[0] : runMode === "single" ? selectedTicker : filteredByUniverse[0]?.ticker ?? "";
        data = sym ? await loadHarsiMetricData(sym, runMetric, resampleMode, dates, dateRange) : null;
      } else if (runMode === "pair") {
        if (!pairTickerA || !pairTickerB || pairTickerA === pairTickerB) {
          setEvaluating(false);
          return;
        }
        data = await loadPairData(pairTickerA, pairTickerB, dates, dateRange);
      } else if (runMode === "basket") {
        if (basketTickers.length === 0) {
          setEvaluating(false);
          return;
        }
        if (basketMode === "combined") {
          const basket = buildBasketOhlc(basketTickers, baskets);
          const bar = await getBasketOhlc(basket, dateRange);
          if (!bar || bar.closes.length < 252) {
            setEvaluating(false);
            return;
          }
          const dateMap = new Map<string, number>();
          for (let i = 0; i < dates.length; i++) dateMap.set(dates[i], i);
          data = {
            closes: bar.closes,
            highs: bar.highs,
            lows: bar.lows,
            volumes: bar.volumes,
            priceDates: bar.priceDates,
            globalIndices: bar.priceDates.map((d: string) => dateMap.get(d) ?? -1),
          };
        } else {
          const t0 = basketTickers[0];
          data = await loadTickerData(t0, resampleMode, dates, dateRange);
        }
      } else {
        const sym =
          runMode === "single" ? selectedTicker : filteredByUniverse[0]?.ticker ?? "";
        if (!sym) return;
        data = await loadTickerData(sym, resampleMode, dates, dateRange);
      }
      if (!data) {
        setEvaluating(false);
        return;
      }

      // Compute HARSI indicators through the engine's door.
      const { harsiCompute } = await import("@/lib/engine/charts");
      const indicators = harsiCompute(data.closes, data.highs, data.lows, {
        candleLength: evalCandleLen,
        candleSmoothing,
        rsiLength: evalRsiLen,
        rsiSmoothed,
        stochLength: evalStochLen,
        smoothK: evalSmoothK,
        smoothD: evalSmoothD,
        stochFit,
      });

      const warmup = Math.max(evalCandleLen, evalRsiLen, evalStochLen) + 30;
      const evalDir = evalSide === "long" ? "buy" : "sell";
      let signals: { index: number; direction: string }[] = [];

      if (evalSignalKind === "rsi_threshold") {
        signals = detectRsiThresholdSignals(
          indicators.rsi,
          evalObThreshold,
          evalOsThreshold,
          warmup
        );
      } else if (evalSignalKind === "stoch_kd_cross") {
        signals = detectStochKDCross(
          indicators.stochK,
          indicators.stochD,
          evalObThreshold,
          evalOsThreshold,
          warmup
        );
      } else if (evalSignalKind === "ha_flip") {
        signals = detectHaFlip(indicators.haClose, indicators.haOpen, evalConfirmation, warmup);
      } else if (evalSignalKind === "composite") {
        signals = detectComposite(
          indicators.rsi,
          indicators.stochK,
          indicators.stochD,
          evalObThreshold,
          evalOsThreshold,
          evalCompositeLookback,
          warmup
        );
      }

      const filteredIndices = signals
        .filter((s) => s.direction === evalDir)
        .map((s) => s.index)
        .sort((a, b) => a - b);

      // Outcomes on PRICE: on a metric run the metric only decides when a signal fires.
      const px: number[] | undefined = data.priceCloses;
      const evalRes = (evaluateSignals as any)(
        px ?? data.closes,
        data.priceDates,
        filteredIndices,
        evalSide,
        targetReturn,
        minHold,
        null,
        "3M",
        resampleMode === "weekly" || resampleMode === "monthly" ? resampleMode : hourlyRun ? "hourly" : null // horizons stay calendar time on weekly / monthly / hourly bars
      );
      if (evalToken !== runTokenRef.current) return; // Input Series switched: drop the stale result
      setEvalResult(evalRes);
      setEvalRanKey(startKey);
      setEvalPriceContext({
        prices: px ?? data.closes,
        highs: px ?? data.highs,
        lows: px ?? data.lows,
        volumes: data.volumes,
        dates: data.priceDates,
        globalIndices: data.globalIndices,
        benchmarkPrices: null,
        mode: runMode === "pair" ? "pair" : "single",
        pairLegA: runMode === "pair" ? pairTickerA : undefined,
        pairLegB: runMode === "pair" ? pairTickerB : undefined,
      });
    } finally {
      setEvaluating(false);
    }
  }, [
    runMetric,
    runMode,
    resampleMode,
    hourlyRun,
    selectedTicker,
    pairTickerA,
    pairTickerB,
    filteredByUniverse,
    evalSignalKind,
    evalCandleLen,
    evalRsiLen,
    evalStochLen,
    evalSmoothK,
    evalSmoothD,
    evalObThreshold,
    evalOsThreshold,
    evalConfirmation,
    evalCompositeLookback,
    evalSide,
    targetReturn,
    minHold,
    dateRange,
    basketTickers,
    basketMode,
    baskets,
    candleSmoothing,
    rsiSmoothed,
    stochFit,
  ]);

  const evalSetupLabel = useMemo(() => {
    const label = SIGNAL_KIND_LABELS[evalSignalKind];
    if (evalSignalKind === "rsi_threshold")
      return `HARSI ${label} RSI(${evalRsiLen}) OB${evalObThreshold}/OS${evalOsThreshold} [${evalSide}]`;
    if (evalSignalKind === "stoch_kd_cross")
      return `HARSI ${label} Stoch(${evalStochLen},${evalSmoothK},${evalSmoothD}) OB${evalObThreshold}/OS${evalOsThreshold} [${evalSide}]`;
    if (evalSignalKind === "ha_flip")
      return `HARSI ${label} len=${evalCandleLen} sm=${candleSmoothing} conf=${evalConfirmation} [${evalSide}]`;
    return `HARSI ${label} RSI(${evalRsiLen}) Stoch(${evalStochLen},${evalSmoothK},${evalSmoothD}) lb=${evalCompositeLookback} OB${evalObThreshold}/OS${evalOsThreshold} [${evalSide}]`;
  }, [
    evalSignalKind,
    evalCandleLen,
    evalRsiLen,
    evalStochLen,
    evalSmoothK,
    evalSmoothD,
    evalObThreshold,
    evalOsThreshold,
    evalConfirmation,
    evalCompositeLookback,
    evalSide,
    candleSmoothing,
  ]);

  const evalTickerLabel = useMemo(
    () =>
      runMode === "pair"
        ? `${pairTickerA || "A"}/${pairTickerB || "B"}`
        : runMode === "single"
        ? selectedTicker || "—"
        : filteredByUniverse[0]?.ticker || "—",
    [runMode, pairTickerA, pairTickerB, selectedTicker, filteredByUniverse]
  );

  // Column filters on the results grid (only the small filter object persists).
  const harsiColumns = useMemo(() => harsiFilterColumns(returnMode === "band"), [returnMode]);
  const cfResults = useColumnFilters(harsiColumns, { persistKey: "harsi-opt-results" });

  // ── Workspace persistence ─────────────────────────────────────────────────

  const getWorkspaceState = useCallback(
    () => ({
      selectedTicker,
      pairTickerA,
      pairTickerB,
      basketTickers,
      basketSourceId,
      basketMode,
      mode: runMode,
      frequency,
      signalKind,
      gridSize,
      rsiSmoothed,
      candleSmoothing,
      stochFit,
      returnMode,
      targetReturn,
      bandMin,
      bandMax,
      minHold,
      results: persistedSnapshot(),
      expandedTicker,
      runSort: sortState,
      pairCombo: pairComboPicker.serialize(),
      inputSelection,
      colFilters: cfResults.filters,
      activeTab,
      decilesCfg,
      universePin: universePin.serialize(),
    }),
    [
      activeTab,
      decilesCfg,
      selectedTicker,
      pairTickerA,
      pairTickerB,
      basketTickers,
      basketSourceId,
      basketMode,
      runMode,
      frequency,
      signalKind,
      gridSize,
      rsiSmoothed,
      candleSmoothing,
      stochFit,
      returnMode,
      targetReturn,
      bandMin,
      bandMax,
      minHold,
      results,
      expandedTicker,
      sortState,
      pairComboPicker,
      inputSelection,
      cfResults.filters,
      universePin.serialize,
    ]
  );

  const restoreWorkspaceState = useCallback(
    (state: any) => {
      if (!state) return;
      if (state.selectedTicker) {
        setSelectedTicker(state.selectedTicker);
        tickerInitRef.current = true;
      }
      if (
        state.mode === "single" ||
        state.mode === "universe" ||
        state.mode === "pair" ||
        state.mode === "pairCombo" ||
        state.mode === "basket"
      )
        setRunMode(state.mode);
      if (state.pairCombo) pairComboPicker.hydrate(state.pairCombo);
      if (state.pairTickerA) setPairTickerA(state.pairTickerA);
      if (state.pairTickerB) setPairTickerB(state.pairTickerB);
      if (Array.isArray(state.basketTickers))
        setBasketTickers(state.basketTickers.filter((t: any) => typeof t === "string"));
      if (typeof state.basketSourceId === "string") setBasketSourceId(state.basketSourceId);
      if (state.basketMode === "stocks" || state.basketMode === "combined")
        setBasketMode(state.basketMode);
      if (
        state.frequency === "daily" ||
        state.frequency === "weekly" ||
        state.frequency === "monthly" ||
        state.frequency === "weekly_on_daily" || state.frequency === "monthly_on_daily" || state.frequency === "hourly"
      )
        setFrequency(state.frequency);
      else if (
        (state.timeframe === "weekly" && state.frequency === undefined) ||
        (state.barInterval === "weekly" && state.frequency === undefined)
      )
        setFrequency("weekly");
      if (SIGNAL_KINDS.includes(state.signalKind)) setSignalKind(state.signalKind);
      if (GRID_SIZES.includes(state.gridSize)) setGridSize(state.gridSize);
      if (typeof state.rsiSmoothed === "boolean") setRsiSmoothed(state.rsiSmoothed);
      if (typeof state.candleSmoothing === "number") setCandleSmoothing(state.candleSmoothing);
      if (typeof state.stochFit === "number") setStochFit(state.stochFit);
      if (state.returnMode === "threshold" || state.returnMode === "band")
        setReturnMode(state.returnMode);
      if (typeof state.targetReturn === "number") setTargetReturn(state.targetReturn);
      if (typeof state.bandMin === "number") setBandMin(state.bandMin);
      if (typeof state.bandMax === "number") setBandMax(state.bandMax);
      if (typeof state.minHold === "number") setMinHold(state.minHold);
      if (Array.isArray(state.results)) setResults(state.results);
      if (state.expandedTicker !== undefined) setExpandedTicker(state.expandedTicker);
      if (state.runSort && state.runSort.col && state.runSort.dir) setSortState(state.runSort);
      if (state.inputSelection && typeof state.inputSelection === "object") {
        const sel = parseInputSelection(state.inputSelection); // all current + legacy shapes
        if (sel) setInputSelection(sel);
      }
      if (state.colFilters !== undefined) cfResults.setAll(state.colFilters);
      if (state.activeTab === "optimize" || state.activeTab === "evaluate" || state.activeTab === "deciles") setActiveTab(state.activeTab);
      if (state.decilesCfg) setDecilesCfg(normalizeDecilesCfg(state.decilesCfg));
      if ("universePin" in state) universePin.hydrate(state.universePin);
    },
    [setFrequency, setInputSelection, cfResults.setAll, setDecilesCfg, universePin.hydrate]
  );

  // captureInputs / applyInputs for PresetBar (excludes per-run state)
  const captureInputs = useCallback(() => {
    const state = getWorkspaceState();
    // Presets keep the deciles settings but not which tab is open.
    const { selectedTicker: _s, results: _r, expandedTicker: _e, runSort: _rs, activeTab: _t, ...rest } = state;
    return rest;
  }, [getWorkspaceState]);

  const applyInputs = useCallback(
    (state: any) => restoreWorkspaceState(state),
    [restoreWorkspaceState]
  );

  const [wsSave, wsLoad] = useRankWorkspace(getWorkspaceState, restoreWorkspaceState, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals);
  useWorkspaceTab("harsi-optimizer", wsSave, wsLoad);

  // ── Processed rows ─────────────────────────────────────────────────────────

  const processedRows = useMemo<ProcessedRow[]>(
    () =>
      results.map((tr) => {
        const findBest = (side: string) => {
          const category = side;
          let bestScore = -Infinity;
          let bestRank = -Infinity;
          let bestCfg: HarsiConfig | null = null;
          let bestSummary: SignalSummary | null = null;
          let bestComp: CompositeScore | null = null;
          for (const cfg of tr.configs) {
            const cat = cfg.categories.find((c) => c.category === category);
            if (!cat || cat.summary.count === 0) continue;
            // Rank by picks the config; the shown Score stays the 0–100 blend.
            const rank = rankValueByMode(cat.summary, cat.composite.score, category, scoreWeights);
            if (rank > bestRank) {
              bestRank = rank;
              bestScore = (pickBestByRankMode as any)(cat.summary, cat.composite.score, category, scoreWeights);
              bestCfg = cfg;
              bestSummary = cat.summary;
              bestComp = cat.composite;
            }
          }
          return bestCfg && bestSummary && bestComp
            ? { cfg: bestCfg, summary: bestSummary, score: bestScore, comp: bestComp }
            : null;
        };
        return { tr, longBest: findBest("buy"), shortBest: findBest("sell") };
      }),
    [results, scoreWeights]
  );

  // Page-level filters (text box + firing) → baseRows → column filters → sort.
  const baseRows = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return (q
      ? processedRows.filter(
          (r) =>
            r.tr.ticker.toLowerCase().includes(q) ||
            (r.tr.name && r.tr.name.toLowerCase().includes(q))
        )
      : processedRows
    ).filter((r) => firingMatches(screenFiring.get(r.tr.ticker), String(r.tr.currentSignal ?? "").startsWith("→"), firingFilter, firingBars));
  }, [processedRows, filterText, screenFiring, firingFilter, firingBars]);

  const filteredRows = useMemo(() => {
    const filtered = [...cfResults.apply(baseRows)];
    const { col, dir } = sortState;
    const bestOf = (r: (typeof filtered)[number]) => {
      const lb = r.longBest,
        sb = r.shortBest;
      if (lb && sb) return lb.score >= sb.score ? lb : sb;
      return lb ?? sb ?? null;
    };
    const numVal = (r: (typeof filtered)[number], key: string): number | null => {
      switch (key) {
        case "rsi":
          return r.tr.currentRsi;
        case "k":
          return r.tr.currentStochK;
        case "d":
          return r.tr.currentStochD;
        case "ha":
          return r.tr.currentHaClose;
        case "score":
          return Math.max(r.longBest?.score ?? -1, r.shortBest?.score ?? -1);
        default: {
          const best = bestOf(r);
          if (!best) return null;
          if (key === "sigs") return best.summary.count;
          if (key.startsWith("hit_")) {
            const label = key.slice(4);
            return returnMode === "band"
              ? (best.summary as any).bandHitRate?.[label] ??
                  (best.summary.hitRate as Record<string, number>)[label]
              : (best.summary.hitRate as Record<string, number>)[label];
          }
          if (key.startsWith("avg_")) {
            const label = key.slice(4);
            return (best.summary.avgReturn as Record<string, number>)[label];
          }
          return null;
        }
      }
    };
    const isMissing = (v: number | null) =>
      v === null || v === undefined || !Number.isFinite(v);
    filtered.sort((a, b) => {
      let cmp = 0;
      if (col === "ticker") {
        cmp = a.tr.ticker.localeCompare(b.tr.ticker);
        return dir === "asc" ? cmp : -cmp;
      }
      if (col === "currentSignal") {
        cmp = a.tr.currentSignal.localeCompare(b.tr.currentSignal);
        return dir === "asc" ? cmp : -cmp;
      }
      const av = numVal(a, col),
        bv = numVal(b, col);
      const am = isMissing(av),
        bm = isMissing(bv);
      if (am && bm) return 0;
      if (am) return 1;
      if (bm) return -1;
      cmp = (av as number) - (bv as number);
      return dir === "asc" ? cmp : -cmp;
    });
    return filtered;
  }, [baseRows, cfResults.apply, sortState, returnMode]);

  const handleSort = (col: string) => {
    setSortState((prev) =>
      prev.col === col
        ? { col, dir: prev.dir === "desc" ? "asc" : "desc" }
        : { col, dir: col === "ticker" ? "asc" : "desc" }
    );
  };

  const handleExportCsv = () => {
    const horizons = FORWARD_HORIZONS;
    const headers = [
      "ticker",
      "name",
      "side",
      "currentSignal",
      "currentRsi",
      "currentStochK",
      "currentStochD",
      "currentHaClose",
      "kind",
      "bestConfig",
      "score",
      "signals",
    ];
    for (const h of horizons) headers.push(`hit_${h.label}`, `avg_${h.label}`, `pf_${h.label}`);
    const rows = [headers.join(",")];
    for (const row of filteredRows) {
      for (const side of ["long", "short"]) {
        const best = side === "long" ? row.longBest : row.shortBest;
        if (!best) continue;
        const vals: any[] = [
          row.tr.ticker,
          row.tr.name ?? "",
          side,
          row.tr.currentSignal,
          row.tr.currentRsi,
          row.tr.currentStochK,
          row.tr.currentStochD,
          row.tr.currentHaClose,
          best.cfg.kind,
          best.cfg.configLabel,
          best.score,
          best.summary.count,
        ];
        for (const h of horizons) {
          const val =
            returnMode === "band"
              ? (best.summary as any).bandHitRate?.[h.label] ?? best.summary.hitRate[h.label]
              : best.summary.hitRate[h.label];
          vals.push(
            (val * 100).toFixed(1) + "%",
            (best.summary.avgReturn[h.label] * 100).toFixed(2) + "%",
            best.summary.profitFactor[h.label].toFixed(2)
          );
        }
        const escaped = vals.map((v) => {
          if (v == null) return "";
          const s = String(v);
          return s.includes(",") || s.includes('"') || s.includes("\n")
            ? `"${s.replace(/"/g, '""')}"`
            : s;
        });
        rows.push(escaped.join(","));
      }
    }
    const csv = rows.join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `harsi-opt-${signalKind}-${gridSize}-${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const useBand = returnMode === "band";
  const horizons = FORWARD_HORIZONS;

  return (
    <div className="flex flex-col h-full overflow-hidden bg-background text-foreground">
      {/* Header */}
      <div className="flex-shrink-0 px-4 pt-2 pb-1 border-b border-border bg-card flex items-center gap-3">
        <h2 className="text-sm font-bold text-foreground tracking-tight">HARSI Optimizer</h2>
        <div className="flex gap-px">
          <Hinted id="harsi-view-optimize"><button
            data-testid="harsi-view-optimize"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${
              activeTab === "optimize"
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:text-foreground border border-border"
            }`}
            onClick={() => setActiveTab("optimize")}
          >
            Optimize
          </button></Hinted>
          <Hinted id="harsi-view-evaluate"><button
            data-testid="harsi-view-evaluate"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${
              activeTab === "evaluate"
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:text-foreground border border-border"
            }`}
            onClick={() => setActiveTab("evaluate")}
          >
            Evaluate
          </button></Hinted>
          <Hinted id="harsi-view-deciles"><button
            data-testid="harsi-view-deciles"
            className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors ${
              activeTab === "deciles"
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground hover:text-foreground border border-border"
            }`}
            onClick={() => setActiveTab("deciles")}
          >
            MTF Deciles
          </button></Hinted>
        </div>
        <span className="text-[10px] text-muted-foreground">
          {activeTab === "optimize"
            ? "Search parameter space by hit rate"
            : activeTab === "deciles"
            ? "Weekly × daily HARSI RSI deciles → forward returns"
            : "Score one specific setup"}
        </span>
        <div className="flex items-center gap-1">
          <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
            DATE RANGE
          </label>
          <div className="flex items-center gap-0.5">
            {DATE_PRESETS.map((p: any) => (
              <Hinted key={p.value} id={`harsi-date-preset-${p.value}`}><button
                data-testid={`harsi-date-preset-${p.value}`}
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
          <Hinted id="harsi-date-start" span><DateInput
            data-testid="harsi-date-start"
            value={dateRange.start}
            onChange={(v) => {
              setDatePreset("custom");
              setDateRange({ ...dateRange, start: v });
            }}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
          /></Hinted>
          <span className="text-[10px] font-mono text-muted-foreground">→</span>
          <Hinted id="harsi-date-end" span><DateInput
            data-testid="harsi-date-end"
            value={dateRange.end}
            onChange={(v) => {
              setDatePreset("custom");
              setDateRange({ ...dateRange, end: v });
            }}
            className="text-[10px] font-mono bg-background border border-border rounded px-1 py-0.5"
          /></Hinted>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <PresetBar kind="harsi" {...rankPresetProps(captureInputs, applyInputs, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals)} universe={() => (runMode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : runMode === "basket" ? basketTickers : null)} pin={universePin} />
        </div>
      </div>

      {activeTab === "deciles" ? (
        <Suspense fallback={<div className="p-4 text-xs text-muted-foreground">Loading…</div>}>
          <HarsiDecilesView
            tickers={filteredByUniverse.map((t: any) => ({ ticker: t.ticker, name: t.name }))}
            allTickers={allTickers}
            dateRange={dateRange}
            cfg={decilesCfg}
            onCfg={setDecilesCfg}
          />
        </Suspense>
      ) : activeTab === "evaluate" ? (
        <>
          {/* Evaluate toolbar */}
          <div className="flex-shrink-0 px-4 py-3 border-b border-border bg-card">
            <div className="flex items-start gap-4 flex-wrap">
              {/* Mode */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Mode
                </label>
                <div className="flex gap-px">
                  <Hinted id="harsi-eval-mode-single"><button
                    data-testid="harsi-eval-mode-single"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      runMode === "single"
                        ? "bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setRunMode("single")}
                  >
                    Single
                  </button></Hinted>
                  <Hinted id="harsi-eval-mode-pair"><button
                    data-testid="harsi-eval-mode-pair"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      runMode === "pair"
                        ? "bg-primary text-primary-foreground"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setRunMode("pair")}
                  >
                    Pair
                  </button></Hinted>
                </div>
              </div>

              {/* Ticker */}
              {runMode === "single" && (
                <div className="flex items-end gap-2">
                  <div
                    className={
                      selectedTicker.startsWith("BASKET:") ? "opacity-40 pointer-events-none" : ""
                    }
                  >
                    <UnifiedTickerPicker
                      tickers={filteredByUniverse}
                      value={selectedTicker.startsWith("BASKET:") ? "" : selectedTicker}
                      onChange={setSelectedTicker}
                      label="Ticker"
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Basket
                    </label>
                    <BasketTickerPill
                      activeTicker={selectedTicker}
                      onSelectTicker={setSelectedTicker}
                      fallbackTicker={filteredByUniverse[0]?.ticker ?? null}
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Input Series
                    </label>
                    <InputSeriesPicker
                      value={inputSelection}
                      onChange={onInputSelection}
                      family="harsi"
                      label=""
                      symbols={metricCoverageSymbols(selectedTicker)} allowMetric
                    />
                  </div>
                </div>
              )}
              {runMode === "pair" && (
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

              {/* Side */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Side
                </label>
                <div className="flex gap-px">
                  <Hinted id="harsi-eval-side-long"><button
                    data-testid="harsi-eval-side-long"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      evalSide === "long"
                        ? "bg-emerald-700 text-white"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setEvalSide("long")}
                  >
                    Long
                  </button></Hinted>
                  <Hinted id="harsi-eval-side-short"><button
                    data-testid="harsi-eval-side-short"
                    className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                      evalSide === "short"
                        ? "bg-red-600 text-white"
                        : "bg-background text-muted-foreground hover:text-foreground border border-border"
                    }`}
                    onClick={() => setEvalSide("short")}
                  >
                    Short
                  </button></Hinted>
                </div>
              </div>

              {/* Signal Kind */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Signal Kind
                </label>
                <div className="flex items-center gap-px">
                  {SIGNAL_KINDS.map((k) => (
                    <Hinted key={k} id={`harsi-eval-kind-${k}`}><button
                      data-testid={`harsi-eval-kind-${k}`}
                      className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors whitespace-nowrap ${
                        evalSignalKind === k
                          ? "bg-primary text-primary-foreground"
                          : "bg-background text-muted-foreground hover:text-foreground border border-border"
                      }`}
                      onClick={() => setEvalSignalKind(k)}
                    >
                      {SIGNAL_KIND_LABELS[k]}
                    </button></Hinted>
                  ))}
                  <HintExplainer id="harsi-signal" className="ml-1" />
                </div>
              </div>

              {/* Candle Len */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Candle Len
                </label>
                <Hinted id="harsi-eval-candle-len"><input
                  data-testid="harsi-eval-candle-len"
                  type="number"
                  min={2}
                  max={50}
                  value={evalCandleLen}
                  onChange={(e) => setEvalCandleLen(parseInt(e.target.value) || 14)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                /></Hinted>
              </div>

              {/* RSI Len (not for ha_flip) */}
              {evalSignalKind !== "ha_flip" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                    RSI Len
                  </label>
                  <Hinted id="harsi-eval-rsi-len"><input
                    data-testid="harsi-eval-rsi-len"
                    type="number"
                    min={2}
                    max={50}
                    value={evalRsiLen}
                    onChange={(e) => setEvalRsiLen(parseInt(e.target.value) || 14)}
                    className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                  /></Hinted>
                </div>
              )}

              {/* OB / OS thresholds (not for ha_flip) */}
              {evalSignalKind !== "ha_flip" && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      OB Thr
                    </label>
                    <Hinted id="harsi-eval-ob"><input
                      data-testid="harsi-eval-ob"
                      type="number"
                      min={1}
                      max={50}
                      value={evalObThreshold}
                      onChange={(e) => setEvalObThreshold(parseInt(e.target.value) || 20)}
                      className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                    /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      OS Thr
                    </label>
                    <Hinted id="harsi-eval-os"><input
                      data-testid="harsi-eval-os"
                      type="number"
                      min={-50}
                      max={-1}
                      value={evalOsThreshold}
                      onChange={(e) => setEvalOsThreshold(parseInt(e.target.value) || -20)}
                      className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                    /></Hinted>
                  </div>
                </>
              )}

              {/* Stoch params (stoch_kd_cross / composite) */}
              {(evalSignalKind === "stoch_kd_cross" || evalSignalKind === "composite") && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Stoch Len
                    </label>
                    <Hinted id="harsi-eval-stoch-len"><input
                      data-testid="harsi-eval-stoch-len"
                      type="number"
                      min={2}
                      max={50}
                      value={evalStochLen}
                      onChange={(e) => setEvalStochLen(parseInt(e.target.value) || 14)}
                      className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                    /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Smooth K
                    </label>
                    <Hinted id="harsi-eval-smooth-k"><input
                      data-testid="harsi-eval-smooth-k"
                      type="number"
                      min={1}
                      max={20}
                      value={evalSmoothK}
                      onChange={(e) => setEvalSmoothK(parseInt(e.target.value) || 3)}
                      className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                    /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Smooth D
                    </label>
                    <Hinted id="harsi-eval-smooth-d"><input
                      data-testid="harsi-eval-smooth-d"
                      type="number"
                      min={1}
                      max={20}
                      value={evalSmoothD}
                      onChange={(e) => setEvalSmoothD(parseInt(e.target.value) || 3)}
                      className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                    /></Hinted>
                  </div>
                </>
              )}

              {/* HA flip params */}
              {evalSignalKind === "ha_flip" && (
                <>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Open Smooth
                    </label>
                    <Hinted id="harsi-eval-open-smooth"><input
                      data-testid="harsi-eval-open-smooth"
                      type="number"
                      min={1}
                      max={20}
                      value={candleSmoothing}
                      onChange={(e) => setCandleSmoothing(parseInt(e.target.value) || 1)}
                      className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                    /></Hinted>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Confirm
                    </label>
                    <Hinted id="harsi-eval-confirm"><input
                      data-testid="harsi-eval-confirm"
                      type="number"
                      min={0}
                      max={10}
                      value={evalConfirmation}
                      onChange={(e) => setEvalConfirmation(parseInt(e.target.value) || 0)}
                      className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                    /></Hinted>
                  </div>
                </>
              )}

              {/* Composite lookback */}
              {evalSignalKind === "composite" && (
                <div className="flex flex-col gap-0.5">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                    Lookback
                  </label>
                  <Hinted id="harsi-eval-lookback"><input
                    data-testid="harsi-eval-lookback"
                    type="number"
                    min={1}
                    max={20}
                    value={evalCompositeLookback}
                    onChange={(e) => setEvalCompositeLookback(parseInt(e.target.value) || 5)}
                    className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                  /></Hinted>
                </div>
              )}

              {/* Target % */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Target %
                </label>
                <Hinted id="harsi-eval-target"><input
                  data-testid="harsi-eval-target"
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
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Hold
                </label>
                <Hinted id="harsi-eval-hold"><input
                  data-testid="harsi-eval-hold"
                  type="number"
                  min={0}
                  value={minHold}
                  onChange={(e) => setMinHold(parseInt(e.target.value) || 0)}
                  className="text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground w-[60px]"
                /></Hinted>
              </div>

              {/* Evaluate button */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  {" "}
                </label>
                <Hinted id="harsi-eval-run"><button
                  data-testid="harsi-eval-run"
                  className="text-xs font-mono font-bold px-4 py-1 rounded bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  onClick={handleEvaluate}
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
                <Hinted id="plot-on-charts-eval" hint={hourlyRun ? HOURLY_PLOT_HINT : undefined}><button
                  type="button"
                  data-testid="plot-on-charts-eval"
                  disabled={!evalPlotTicker || !(evalResult.signals?.length > 0) || evalPlotStale || hourlyRun}
                  onClick={plotEvalOnCharts}
                  className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                >
                  <LineChart className="w-3 h-3" /> Plot entries on Charts
                </button></Hinted>
              </div>
            )}
            <EvaluatorResultPanel
              result={evalResult}
              loading={evaluating}
              setupLabel={evalSetupLabel}
              tickerLabel={evalTickerLabel}
              signalNote={runSignalNote}
            />
            {evalResult && evalPriceContext && evalResult.profiles.length >= 10 ? (
              <HitConditionsPanel
                ticker={
                  evalPriceContext.mode === "pair"
                    ? evalPriceContext.pairLegA || ""
                    : selectedTicker || filteredByUniverse[0]?.ticker || ""
                }
                priceContext={evalPriceContext}
                signals={evalResult.profiles}
                direction={evalSide === "long" ? "buy" : "sell"}
                title={`Hit Conditions — ${evalSetupLabel} on ${evalTickerLabel}`}
                useBand={false}
              />
            ) : null}
          </div>
        </>
      ) : (
        <>
          {/* Optimize tab */}
          <div className="flex flex-col h-full bg-background text-foreground">
            {/* Optimize sub-header with PresetBar */}
            <div className="flex items-center justify-between gap-3 px-4 py-1 border-b border-border flex-shrink-0">
              <span className="text-[11px] text-muted-foreground">
                Heikin Ashi RSI · {SIGNAL_KIND_LABELS[signalKind]}
              </span>
              <PresetBar kind="harsi" {...rankPresetProps(captureInputs, applyInputs, rankBy, setRankBy, OPTIMIZER_RANK_BY_VALUES, rankMinSignals, setRankMinSignals)} universe={() => (runMode === "universe" ? pinnedUniverse.map((t: any) => t.ticker) : runMode === "basket" ? basketTickers : null)} pin={universePin} />
            </div>

            {/* Optimize toolbar */}
            <div className="flex flex-wrap items-center gap-3 px-4 py-2 border-b border-border bg-card/50 flex-shrink-0 text-xs">
              {/* Run mode */}
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Mode:</span>
                <div className="flex rounded-md overflow-hidden border border-border">
                  {["single", "universe", "pair", "pairCombo", "basket"].map((m) => (
                    <Hinted key={m} id={`optimizer-mode-${m}`}><button
                      onClick={() => setRunMode(m)}
                      disabled={running}
                      data-testid={`optimizer-mode-${m}`}
                      className={`px-2.5 py-1 text-xs ${
                        runMode === m ? "bg-primary text-primary-foreground" : "bg-card hover:bg-accent"
                      }`}
                    >
                      {m === "single"
                        ? "Single"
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

              {/* Pair mode */}
              {runMode === "pair" && (
                <div className="flex items-center gap-2">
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
                  <span className="text-[10px] font-mono text-muted-foreground">
                    Ratio:{" "}
                    <span className="text-foreground font-bold">
                      {pairTickerA || "A"}/{pairTickerB || "B"}
                    </span>
                  </span>
                </div>
              )}

              {/* Basket */}
              {runMode === "basket" && (
                <div className="flex flex-col gap-2">
                  <BasketPicker
                    tickers={filteredByUniverse}
                    value={basketTickers}
                    onChange={setBasketTickers}
                    disabled={running}
                    testIdPrefix="harsi-basket"
                    sourceId={basketSourceId}
                    onSourceChange={setBasketSourceId}
                  />
                  {universePin.state && <UniversePinBanner pin={universePin} liveTickers={basketPin.liveTickers} testIdPrefix="harsi-basket-pin" />}
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                      Basket Run Mode
                    </label>
                    <div className="flex gap-px" data-testid="harsi-basket-mode">
                      {["stocks", "combined"].map((m) => (
                        <Hinted key={m} id={`harsi-basket-mode-${m}`}><button
                          data-testid={`harsi-basket-mode-${m}`}
                          className={`text-[10px] font-mono font-bold px-2 py-1 rounded transition-colors ${
                            basketMode === m
                              ? "bg-primary text-primary-foreground"
                              : "bg-background text-muted-foreground hover:text-foreground border border-border"
                          }`}
                          onClick={() => setBasketMode(m)}
                          disabled={running}
                        >
                          {m === "stocks" ? "Stock by Stock" : "Combined"}
                        </button></Hinted>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Pair combo */}
              {runMode === "pairCombo" && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                    Pair Combo — Leg Set
                  </label>
                  {pairComboPicker.ui}
                </div>
              )}

              {/* Universe classification filter */}
              {runMode === "universe" && classFilter.classFilterUI && (
                <div className="flex flex-col gap-1 w-full">
                  {classFilter.universeSourceUI}
                  <div className="flex items-center gap-1.5 w-full">
                    <span className="text-muted-foreground whitespace-nowrap">Class Filter:</span>
                    <div className="flex-1">{classFilter.classFilterUI}</div>
                  </div>
                  {classFilter.runNote({ running, results, stopped: cancelRef.current, input: inputSelection })}
                </div>
              )}
              {runMode === "universe" && universePin.state && (
                <div className="w-full">
                  <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="harsi-pin" />
                </div>
              )}

              {/* Single ticker */}
              {runMode === "single" && (
                <div className="flex items-center gap-1.5">
                  <UnifiedTickerPicker
                    value={selectedTicker}
                    onChange={(t) => setSelectedTicker(t)}
                    tickers={filteredByUniverse}
                    label="Ticker"
                  />
                  <Hinted id="harsi-refresh"><Button
                    data-testid="harsi-refresh"
                    size="sm"
                    variant="outline"
                    onClick={handleRefresh}
                    disabled={refreshing || !selectedTicker}
                    className="h-7 px-2 text-xs"
                  >
                    {refreshing ? "…" : "↻"}
                  </Button></Hinted>
                  {lastFetchedAt && (
                    <span className="text-[10px] text-muted-foreground">
                      {formatEventTime(lastFetchedAt, tv)}
                    </span>
                  )}
                </div>
              )}

              {/* Input Series on every scope (a metric runs on single / universe / basket names). */}
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                  Input Series
                </label>
                <InputSeriesPicker
                  value={inputSelection}
                  onChange={onInputSelection}
                  family="harsi"
                  label=""
                  symbols={metricCoverageSymbols(selectedTicker)} allowMetric
                />
              </div>

              {/* Frequency UI */}
              {frequencyUI}

              {/* Signal kind */}
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Signal:</span>
                <div className="flex rounded-md overflow-hidden border border-border">
                  {SIGNAL_KINDS.map((k) => (
                    <Hinted key={k} id={`harsi-signal-${k}`}><button
                      onClick={() => setSignalKind(k)}
                      data-testid={`harsi-signal-${k}`}
                      className={`px-2.5 py-1 text-xs whitespace-nowrap ${
                        signalKind === k
                          ? "bg-primary text-primary-foreground"
                          : "bg-card hover:bg-accent"
                      }`}
                    >
                      {SIGNAL_KIND_LABELS[k]}
                    </button></Hinted>
                  ))}
                </div>
                <HintExplainer id="harsi-signal" />
              </div>

              {/* Grid size */}
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Grid:</span>
                <div className="flex rounded-md overflow-hidden border border-border">
                  {GRID_SIZES.map((g) => (
                    <Hinted key={g} id={`harsi-grid-${g}`}><button
                      onClick={() => setGridSize(g)}
                      data-testid={`harsi-grid-${g}`}
                      className={`px-2.5 py-1 text-xs ${
                        gridSize === g ? "bg-primary text-primary-foreground" : "bg-card hover:bg-accent"
                      }`}
                    >
                      {GRID_SIZE_LABELS[g]}
                    </button></Hinted>
                  ))}
                </div>
                <span className="text-[10px] text-muted-foreground ml-1">
                  ~{comboCount.toLocaleString()} combos
                </span>
              </div>

              {/* Target */}
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Target:</span>
                <Hinted id="harsi-return-mode"><select
                  data-testid="harsi-return-mode"
                  value={returnMode}
                  onChange={(e) => setReturnMode(e.target.value)}
                  className="h-7 rounded-md bg-card border border-border px-1.5 text-xs"
                >
                  <option value="threshold">Threshold</option>
                  <option value="band">Band</option>
                </select></Hinted>
                <HintExplainer id="harsi-return-mode" />
                {returnMode === "threshold" ? (
                  <Hinted id="harsi-target"><select
                    data-testid="harsi-target"
                    value={targetReturn}
                    onChange={(e) => setTargetReturn(parseFloat(e.target.value))}
                    className="h-7 rounded-md bg-card border border-border px-1.5 text-xs"
                  >
                    {TARGET_RETURN_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select></Hinted>
                ) : (
                  <Hinted id="harsi-band"><select
                    data-testid="harsi-band"
                    value={`${bandMin}-${bandMax}`}
                    onChange={(e) => {
                      const preset = RETURN_BAND_PRESETS.find(
                        (p) => `${p.band.minReturn}-${p.band.maxReturn}` === e.target.value
                      );
                      if (preset) {
                        setBandMin(preset.band.minReturn);
                        setBandMax(preset.band.maxReturn);
                      }
                    }}
                    className="h-7 rounded-md bg-card border border-border px-1.5 text-xs"
                  >
                    {RETURN_BAND_PRESETS.map((p) => (
                      <option
                        key={p.label}
                        value={`${p.band.minReturn}-${p.band.maxReturn}`}
                      >
                        {p.label}
                      </option>
                    ))}
                  </select></Hinted>
                )}
              </div>

              {/* Min hold */}
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Min hold:</span>
                <Hinted id="harsi-min-hold"><input
                  data-testid="harsi-min-hold"
                  type="number"
                  min={0}
                  max={60}
                  value={minHold}
                  onChange={(e) =>
                    setMinHold(Math.max(0, Math.min(60, parseInt(e.target.value) || 0)))
                  }
                  className="h-7 w-12 rounded-md bg-card border border-border px-1.5 text-xs"
                /></Hinted>
                <span className="text-[10px] text-muted-foreground">d</span>
              </div>

              {/* RSI smoothed */}
              <Hinted id="harsi-rsi-smoothed"><label className="flex items-center gap-1 cursor-pointer">
                <input
                  data-testid="harsi-rsi-smoothed"
                  type="checkbox"
                  checked={rsiSmoothed}
                  onChange={(e) => setRsiSmoothed(e.target.checked)}
                  className="h-3.5 w-3.5"
                />
                <span className="text-muted-foreground">RSI smoothed</span>
              </label></Hinted>

              {/* Stoch fit */}
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Stoch fit:</span>
                <Hinted id="harsi-stoch-fit"><input
                  data-testid="harsi-stoch-fit"
                  type="number"
                  min={5}
                  max={200}
                  step={1}
                  value={stochFit}
                  onChange={(e) =>
                    setStochFit(Math.max(5, Math.min(200, parseInt(e.target.value) || 80)))
                  }
                  className="h-7 w-14 rounded-md bg-card border border-border px-1.5 text-xs"
                /></Hinted>
              </div>

              {/* Candle smooth */}
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">Candle smooth:</span>
                <Hinted id="harsi-candle-smooth"><input
                  data-testid="harsi-candle-smooth"
                  type="number"
                  min={1}
                  max={20}
                  step={1}
                  value={candleSmoothing}
                  onChange={(e) =>
                    setCandleSmoothing(Math.max(1, Math.min(20, parseInt(e.target.value) || 1)))
                  }
                  className="h-7 w-12 rounded-md bg-card border border-border px-1.5 text-xs"
                /></Hinted>
              </div>

              {/* Run / Cancel + Export */}
              <div className="ml-auto flex items-center gap-2">
                {running ? (
                  <Hinted id="harsi-cancel"><Button data-testid="harsi-cancel" onClick={handleCancel} size="sm" variant="destructive" className="h-7 px-3 text-xs">
                    Cancel
                  </Button></Hinted>
                ) : (
                  <Hinted id="harsi-run"><Button
                    onClick={handleRunOptimizer}
                    data-testid="harsi-run"
                    size="sm"
                    disabled={
                      runMode === "single"
                        ? !selectedTicker
                        : runMode === "pair"
                        ? !pairTickerA || !pairTickerB || pairTickerA === pairTickerB
                        : filteredByUniverse.length === 0
                    }
                    className="h-7 px-3 text-xs"
                  >
                    Run Optimizer
                  </Button></Hinted>
                )}
                {results.length > 0 && (
                  <Hinted id="harsi-export-csv"><Button
                    data-testid="harsi-export-csv"
                    onClick={handleExportCsv}
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                  >
                    <Download className="w-3.5 h-3.5 mr-1" />
                    CSV
                  </Button></Hinted>
                )}
              </div>
            </div>

            {/* Progress bar */}
            {running && (
              <div className="px-4 py-1.5 border-b border-border bg-muted/30 flex-shrink-0 text-xs flex items-center gap-3">
                <span>
                  Tickers: {progress.current}/{progress.total}
                </span>
                {workerProgress && (
                  <span className="text-muted-foreground">
                    {workerProgress.ticker}: {workerProgress.done.toLocaleString()}/
                    {workerProgress.total.toLocaleString()} configs
                  </span>
                )}
                <div className="flex-1 h-1.5 bg-muted rounded overflow-hidden max-w-md">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{
                      width: `${
                        progress.total
                          ? Math.round((progress.current / progress.total) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Filter bar */}
            {results.length > 0 && (
              <div className="px-4 py-1.5 border-b border-border flex-shrink-0 text-xs flex items-center gap-2">
                <Hinted id="harsi-filter-text"><input
                  data-testid="harsi-filter-text"
                  type="text"
                  placeholder="Filter ticker or name…"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  className="h-7 w-56 rounded-md bg-card border border-border px-2 text-xs"
                /></Hinted>
                <span className="text-muted-foreground">
                  {filteredRows.length} of {results.length} rows
                </span>
                {runSignalNote && <span data-testid="harsi-signal-note" className="text-[10px] font-mono text-amber-300">{runSignalNote}</span>}
                <ColumnFilterBar cf={cfResults} shown={filteredRows.length} total={baseRows.length} />
                <div className="flex items-center gap-1">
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
                    <Hinted id="screen-config-label"><span data-testid="screen-config-label" className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/30">
                      Screen: {screenLabel}
                    </span></Hinted>
                  )}
                  {screenLabel && lastScreen && (
                    <AlertMeButton
                      screenId="harsi-signal"
                      presetKey={alertPresetKey("harsi")}
                      getConfig={() => captureInputs()}
                      route="/harsi-optimizer"
                      defaultName={`HARSI · ${lastScreen.label}`}
                      getSpec={() => {
                        const { tickerList, combinedBasket } = buildRunList();
                        if (!tickerList.length) return { error: "Nothing in scope to screen." };
                        if (hourlyRun) return { error: "Hourly runs aren't available as nightly alerts — use a daily, weekly or monthly frequency." };
                        if (lastScreenFreqRef.current && lastScreenFreqRef.current !== String(frequency)) return { error: "The frequency changed since this screen ran — re-run the screen first." };
                        return {
                          spec: {
                            tickerList, combinedBasket, ...alertRange(dateRange, datePreset, createDateRangeFromPreset as any),
                            settings: { runMode, frequency: frequency as string, resampleMode, dateRange, pairTickerA, pairTickerB, variant: priceVariantOf(inputSelection) },
                            screen: lastScreen, firing: { candleSmoothing, rsiSmoothed, stochFit },
                            firingFilter: firingFilter === "all" ? "recent" : firingFilter, firingBars,
                            // Optional signal metric (absent = price): HA-RSI on the metric.
                            ...(runMetric ? { metric: runMetric } : {}),
                          },
                          summary: `Every night: check ${tickerList.length} name${tickerList.length === 1 ? "" : "s"} for ${lastScreen.label} firing ${firingFilter === "today" ? "on the latest bar" : `within ${firingBars} bars`}.`,
                        };
                      }}
                      testIdPrefix="harsi-screen-alert"
                    />
                  )}
                </div>
                <div className="flex items-center gap-1 ml-auto">
                  <label className="text-[10px] font-mono text-muted-foreground">RANK BY</label>
                  <Hinted id="harsi-rank-by"><select
                    data-testid="harsi-rank-by"
                    value={rankBy}
                    onChange={(e) => setRankBy(e.target.value)}
                    className="text-[10px] font-mono bg-background border border-border rounded px-1.5 py-0.5"
                  >
                    {RANK_BY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select></Hinted>
<RankMinSignals value={rankMinSignals} onChange={setRankMinSignals} rankBy={rankBy} testId="harsi-rank-min-signals" />
                </div>
              </div>
            )}

            {/* Results table */}
            <div className="flex-1 overflow-auto">
              {results.length === 0 ? (
                rank.view ? (
                  <div className="px-3 pt-2">
                    <MaPairRankingPanel ranking={rank.view.ranking} note={[rank.view.note, runSignalNote].filter(Boolean).join(" · ") || undefined} onScreen={rank.view.hasRows ? screenFromRanking : undefined}
                      configHeader="HARSI setup" what="HARSI config" testIdPrefix="harsi-rank" />
                  </div>
                ) : (
                <div className="flex items-center justify-center h-full text-sm text-muted-foreground">
                  {running
                    ? "Running optimizer…"
                    : `Configure parameters and click Run Optimizer. Estimated ${comboCount.toLocaleString()} combos for ${SIGNAL_KIND_LABELS[signalKind]} (${gridSize}).`}
                </div>
                )
              ) : (
                <>
                {rank.view && (
                  <div className="px-3 pt-2">
                    <MaPairRankingPanel ranking={rank.view.ranking} note={[rank.view.note, runSignalNote].filter(Boolean).join(" · ") || undefined} onScreen={rank.view.hasRows ? screenFromRanking : undefined}
                      configHeader="HARSI setup" what="HARSI config" testIdPrefix="harsi-rank" />
                  </div>
                )}
                <table className="w-full text-xs" data-testid="harsi-results-table">
                  <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card border-b border-border">
                    <tr>
                      <th
                        className="text-left px-3 py-1.5 cursor-pointer hover:bg-accent"
                        onClick={() => handleSort("ticker")}
                        data-testid="harsi-col-ticker"
                      >
                        <FH hintId="harsi-col-ticker" label={<>Ticker{" "}{sortState.col === "ticker" && (sortState.dir === "asc" ? "▲" : "▼")}</>} cf={cfResults} k="ticker" rows={baseRows} />
                      </th>
                      <th
                        className="text-left px-2 py-1.5 cursor-pointer hover:bg-accent"
                        onClick={() => handleSort("currentSignal")}
                        data-testid="harsi-col-live-signal"
                      >
                        <FH hintId="harsi-col-live-signal" label={optHeader("signalNow")} cf={cfResults} k="currentSignal" rows={baseRows} />
                      </th>
                      <th
                        className="text-right px-2 py-1.5 cursor-pointer hover:bg-accent"
                        onClick={() => handleSort("rsi")}
                        data-testid="harsi-col-rsi"
                      >
                        <FH hintId="harsi-col-rsi" label={<>HA-RSI now{" "}{sortState.col === "rsi" && (sortState.dir === "asc" ? "▲" : "▼")}</>} cf={cfResults} k="rsi" rows={baseRows} />
                      </th>
                      <th
                        className="text-right px-2 py-1.5 cursor-pointer hover:bg-accent"
                        onClick={() => handleSort("k")}
                        data-testid="harsi-col-k"
                      >
                        <FH hintId="harsi-col-k" label={<>HA Stoch %K now{" "}{sortState.col === "k" && (sortState.dir === "asc" ? "▲" : "▼")}</>} cf={cfResults} k="k" rows={baseRows} />
                      </th>
                      <th
                        className="text-right px-2 py-1.5 cursor-pointer hover:bg-accent"
                        onClick={() => handleSort("d")}
                        data-testid="harsi-col-d"
                      >
                        <FH hintId="harsi-col-d" label={<>HA Stoch %D now{" "}{sortState.col === "d" && (sortState.dir === "asc" ? "▲" : "▼")}</>} cf={cfResults} k="d" rows={baseRows} />
                      </th>
                      <th
                        className="text-right px-2 py-1.5 cursor-pointer hover:bg-accent"
                        onClick={() => handleSort("ha")}
                        data-testid="harsi-col-ha"
                      >
                        <FH hintId="harsi-col-ha" label={<>HA close now{" "}{sortState.col === "ha" && (sortState.dir === "asc" ? "▲" : "▼")}</>} cf={cfResults} k="ha" rows={baseRows} />
                      </th>
                      <th
                        className="text-right px-2 py-1.5 cursor-pointer hover:bg-accent"
                        onClick={() => handleSort("score")}
                        data-testid="harsi-col-score"
                      >
                        <FH hintId="harsi-col-score" label={<>{optHeader("score")}{" "}{sortState.col === "score" && (sortState.dir === "asc" ? "▲" : "▼")}</>} cf={cfResults} k="score" rows={baseRows} />
                      </th>
                      <th className="text-left px-2 py-1.5"><FH hint={optHelp("bestConfig")} label={optHeader("bestConfig")} cf={cfResults} k="config" rows={baseRows} /></th>
                      <th className="text-left px-2 py-1.5"><FH hint={optHelp("side")} label={optHeader("side")} cf={cfResults} k="side" rows={baseRows} /></th>
                      <th
                        className="text-right px-2 py-1.5 cursor-pointer hover:bg-accent"
                        onClick={() => handleSort("sigs")}
                        data-testid="harsi-col-sigs"
                      >
                        <FH hintId="harsi-col-sigs" label={<>{optHeader("signals")}{" "}{sortState.col === "sigs" && (sortState.dir === "asc" ? "▲" : "▼")}</>} cf={cfResults} k="sigs" rows={baseRows} />
                      </th>
                      {horizons.map((h) => (
                        <th
                          key={h.label}
                          className="text-right px-1.5 py-1.5 cursor-pointer hover:bg-accent"
                          onClick={() => handleSort("hit_" + h.label)}
                          data-testid={`harsi-col-hit-${h.label}`}
                        >
                          <FH hintId="harsi-col-hit" label={<>{optHeader("hit", { h: h.label, band: useBand })}{" "}{sortState.col === "hit_" + h.label && (sortState.dir === "asc" ? "▲" : "▼")}</>} cf={cfResults} k={"hit_" + h.label} rows={baseRows} />
                        </th>
                      ))}
                      {horizons.map((h) => (
                        <th
                          key={"avg" + h.label}
                          className="text-right px-1.5 py-1.5 cursor-pointer hover:bg-accent"
                          onClick={() => handleSort("avg_" + h.label)}
                          data-testid={`harsi-col-avg-${h.label}`}
                        >
                          <FH hintId="harsi-col-avg" label={<>{optHeader("avg", { h: h.label })}{" "}{sortState.col === "avg_" + h.label && (sortState.dir === "asc" ? "▲" : "▼")}</>} cf={cfResults} k={"avg_" + h.label} rows={baseRows} />
                        </th>
                      ))}
                      <th className="text-left px-2 py-1.5"><Hinted id="harsi-opt-col-actions" hint={optHelp("actions")} span><span>{optHeader("actions")}</span></Hinted></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRows.length === 0 && (
                      <tr>
                        <td colSpan={11 + horizons.length * 2} className="px-3 py-3 text-center text-muted-foreground">
                          {cfResults.active.length && baseRows.length ? "No rows match the column filters." : "No rows match the current filters."}
                        </td>
                      </tr>
                    )}
                    {filteredRows.map((row) => {
                      const best =
                        row.longBest && row.shortBest
                          ? row.longBest.score >= row.shortBest.score
                            ? { side: "Long", ...row.longBest }
                            : { side: "Short", ...row.shortBest }
                          : row.longBest
                          ? { side: "Long", ...row.longBest }
                          : row.shortBest
                          ? { side: "Short", ...row.shortBest }
                          : null;

                      if (!best) {
                        return (
                          <tr key={row.tr.ticker} className="border-b border-border/50">
                            <td className="px-3 py-1.5 font-mono whitespace-nowrap">
                              {row.tr.ticker}
                              <OpenInChartsButton ticker={chartsSym(row.tr.ticker)} source="HARSI Optimizer" testId={`harsi-open-charts-${row.tr.ticker}`} className="ml-1.5" />
                            </td>
                            <td
                              colSpan={14}
                              className="px-2 py-1.5 text-muted-foreground italic"
                            >
                              No qualifying signals
                            </td>
                          </tr>
                        );
                      }

                      const isExpanded = expandedTicker === row.tr.ticker;
                      const plottable = canPlotTicker(row.tr.ticker);
                      const firing = screenFiring.get(row.tr.ticker);
                      const canPlotRow = plottable && !!firing && firing.signals.length > 0;
                      const actions = (
                        <div className="flex items-center gap-1 whitespace-nowrap" onClick={(ev) => ev.stopPropagation()}>
                          <Hinted id="plot-on-charts-row" hint={hourlyRun ? HOURLY_PLOT_HINT : undefined}><button
                            type="button"
                            data-testid={`plot-on-charts-row-${row.tr.ticker}`}
                            disabled={!canPlotRow || hourlyRun}
                            onClick={() => plotRowOnCharts(row.tr.ticker, best.cfg)}
                            className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                          ><LineChart className="w-3 h-3" /> Plot</button></Hinted>
                          <Hinted id="screen-config-row"><button
                            type="button"
                            data-testid={`screen-config-row-${row.tr.ticker}`}
                            disabled={running}
                            onClick={() => screenConfig(best.cfg)}
                            className="inline-flex items-center gap-0.5 text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-40"
                          ><Filter className="w-3 h-3" /> Screen</button></Hinted>
                          {firing && (
                            <span className="text-[9px] font-mono text-muted-foreground" title={firing.lastDate ? `Last fired ${formatResearchBar(firing.lastDate, tv)}` : "Never fired"}>
                              {firing.barsAgo === null ? "never" : firing.barsAgo === 0 ? "fires today" : `${firing.barsAgo}b ago`}
                            </span>
                          )}
                        </div>
                      );
                      return (
                        <HarsiRow
                          key={row.tr.ticker}
                          er={row}
                          best={best}
                          expanded={isExpanded}
                          onToggle={() =>
                            setExpandedTicker(isExpanded ? null : row.tr.ticker)
                          }
                          horizons={horizons}
                          useBand={useBand}
                          priceContext={priceContextMap.get(row.tr.ticker)}
                          hitConditionsOpen={hitConditionsOpen}
                          toggleHitConditions={toggleHitConditions}
                          actions={actions}
                        />
                      );
                    })}
                  </tbody>
                </table>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
