import { useExpandedSync } from "@/lib/usePersistedExpanded";
import MetricPicker from "@/components/MetricPicker";
import { Hinted } from "@/components/Hinted";
import { PairMaStrip, loadPairMaCfg } from "@/components/pairs/PairMaStrip";
import { normalizePairMaCfg, type PairMaCfg } from "@/lib/pairMaState";
import { ColHead } from "@/components/ColHead";
import type { Hint } from "@/lib/hints/types";
import { PS, PSH } from "@/lib/columns/pairStats";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { loadBasisAlignedAny, buildRollingPath } from "@/lib/attribution";
import { computePremiumDiff } from "@/lib/premiumDiscount";
import { useUniverseDefaults } from "@/lib/universeDefaults";
import { PairReturnDistTile } from "@/components/pairs/PairReturnDist";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useRouterState, PAIRS_HANDOFF_EVENT, pairsHandoffPending, takePairsHandoff, type PairsHandoff } from "@/lib/navigateToPairs";
import { useQuery } from "@tanstack/react-query";
import { getTickers, getPairsData, getMetricSeries, formatMetricValue } from "@/lib/dataService";
import { LineStyle } from "lightweight-charts";
import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Anchor, Download, ArrowRightLeft, Maximize2, Minimize2, TrendingUp, X, Layers, ChevronsUpDown, Check, ChevronDown, ChevronRight, LayoutGrid, ListFilter, Filter, AlertTriangle, Info, Star, Plus } from "lucide-react";
import { analyzePairSignals, signalLabel, signalValueFormat } from "@/lib/pairSignalAnalyzer";
import GridLayoutPicker, { gridContainerStyle, parseGrid } from "@/components/GridLayoutPicker";
import type { GridLayout } from "@/components/GridLayoutPicker";
import GridProminenceToggle from "@/components/GridProminenceToggle";

import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import type { TickerMeta } from "@shared/schema";

import type { ActiveIndicators } from "@/components/ChartPane";
import IndicatorsPanel, { cloneIndicators } from "@/components/IndicatorsPanel";
import { getInstances, setInstances } from "@/lib/indicatorInstances";

import { useChartChrome, cycleLabelsMode, labelsModeLabel, labelsModeTitle, priceLinesModeLabel, priceLinesModeTitle, chromeModeName } from "@/lib/gridPref";

import { useTickerClassFilter, ClassFilterRow } from "@/components/ClassificationFilters";
import { GlobalNamePicker } from "@/components/GlobalNamePicker";
import { SourceToggle } from "@/components/SourceToggle";
import type { ScopeSource } from "@/lib/groupScope";
import { useBaskets } from "@/lib/useBaskets";
import type { Basket } from "@/lib/useBaskets";
import { isBasketTicker, extractBasketId, basketDisplayName } from "@/lib/basketUtils";
import { getBasketMetricSeries, basketMetricCoverage } from "@/lib/basketMetricSeries";
import { REPORTED_PAIR_TEMPLATES } from "@/lib/reportedTemplates";
import { listedBaskets, isAutoBasketId } from "@/lib/autoBaskets";
import { resolveRatioLeg, matchBasketsByName, splitRatioQuery } from "@/lib/ratioLegSearch";
import { alignSeries, computeRollingBetaAdjSpread } from "@/lib/pairMath";
import { useFreshnessAxis, staleSince } from "@/lib/freshness";
import { maxStaleLag } from "@shared/derivedMetrics";
import { type DataPoint, MiniChart, type PairChartFreq, PairsHiddenSubPanes, pairPanelFrequency, usePairChartSync } from "@/components/pairs/MiniChart";
import { BAR_UNIT, parseBarMode, type BarMode } from "@shared/barMode";
import { useResolvedTheme } from "@/lib/theme";
import { chartTheme } from "@/lib/chartTheme";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";

const LOOKBACK_OPTIONS = [
  { label: "20d", value: 20 },
  { label: "60d", value: 60 },
  { label: "120d", value: 120 },
  { label: "250d", value: 250 },
];

// Stable empty indicators object — avoids re-creating {} on every render
const EMPTY_INDICATORS: ActiveIndicators = {};

// Expanding-window mean ± k·σ envelope (used for "expanding" bands on Z charts).
// Emits a point once at least `minPeriods` finite values have accumulated.
function expandingMeanStdBands(
  series: { time: string; value: number }[],
  k: number = 2,
  minPeriods: number = 20,
): { upper: { time: string; value: number }[]; lower: { time: string; value: number }[] } {
  const upper: { time: string; value: number }[] = [];
  const lower: { time: string; value: number }[] = [];
  let count = 0;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < series.length; i++) {
    const v = series[i].value;
    if (Number.isFinite(v)) {
      count += 1;
      sum += v;
      sumSq += v * v;
    }
    if (count >= minPeriods) {
      const mean = sum / count;
      const variance = Math.max(0, sumSq / count - mean * mean);
      const sd = Math.sqrt(variance);
      upper.push({ time: series[i].time, value: mean + k * sd });
      lower.push({ time: series[i].time, value: mean - k * sd });
    }
  }
  return { upper, lower };
}

// Default visible chart IDs (core 6)
// Default to just the A/B ratio chart — the core pairs view. Everything else
// (prices, z-score, percentile, correlation, OLS scatter, residence, signal
// analyzer, …) stays available via the "Visible Charts" picker.
const DEFAULT_VISIBLE_CHARTS = new Set(["ratio"]);
const NO_POINTS: DataPoint[] = [];

// All chart definitions with labels for the picker
const CHART_DEFS: { id: string; label: string; group: string }[] = [
  { id: "prices", label: "Prices", group: "Core" },
  { id: "ratio", label: "Ratio", group: "Core" },
  { id: "logRatio", label: "Log Ratio", group: "Core" },
  { id: "zscore", label: "Raw Z-Score", group: "Z-Scores" },
  { id: "spreadZ", label: "Spread Z", group: "Z-Scores" },
  { id: "olsResidZ", label: "OLS Residual Z", group: "Z-Scores" },
  { id: "percentileRank", label: "Percentile Rank", group: "Z-Scores" },
  { id: "correlation", label: "Correlation", group: "Stats" },
  { id: "spread", label: "Spread", group: "Stats" },
  { id: "rollingBeta", label: "Rolling Beta", group: "Stats" },
  { id: "betaAdjSpread", label: "Beta-Adj Spread", group: "Stats" },
  { id: "rollingR2", label: "Rolling R²", group: "Stats" },
  { id: "olsScatter", label: "OLS Scatter", group: "Stats" },
  { id: "residence", label: "% Residence Days", group: "Stats" },
  { id: "returnDist", label: "Return Distribution", group: "Stats" },
  // Valuation lens (plan X5): the Attribution pair mode's decomposition and the
  // Premium / Discount ticker mode's premium vs growth, as Compare charts.
  { id: "attribution", label: "Ratio Attribution", group: "Valuation" },
  { id: "premiumGrowth", label: "Premium vs Growth", group: "Valuation" },
  { id: "signalAnalyzer", label: "Predictive Signals", group: "Stats" },
];

const PAIRS_TEMPLATES: { label: string; metricA: string; metricB: string }[] = [
  { label: "Price / Price", metricA: "close", metricB: "close" },
  { label: "P/FFO FY2 / P/FFO FY2", metricA: "P/FFO FY2", metricB: "P/FFO FY2" },
  { label: "P/FFO LTM / P/FFO LTM", metricA: "P/FFO LTM", metricB: "P/FFO LTM" },
  { label: "P/AFFO FY2 / P/AFFO FY2", metricA: "P/AFFO FY2", metricB: "P/AFFO FY2" },
  { label: "P/AFFO LTM / P/AFFO LTM", metricA: "P/AFFO LTM", metricB: "P/AFFO LTM" },
  { label: "FFO Yield FY2 / FFO Yield FY2", metricA: "FFO Yield FY2", metricB: "FFO Yield FY2" },
  { label: "AFFO Yield FY2 / AFFO Yield FY2", metricA: "AFFO Yield FY2", metricB: "AFFO Yield FY2" },
  { label: "Div Yield / Div Yield", metricA: "Dividend Yield", metricB: "Dividend Yield" },
  { label: "EV/EBITDA FY2 / EV/EBITDA FY2", metricA: "EV/EBITDA FY2", metricB: "EV/EBITDA FY2" },
  { label: "P/E FY2 / P/E FY2", metricA: "P/E FY2", metricB: "P/E FY2" },
  { label: "Price / P/FFO FY2", metricA: "close", metricB: "P/FFO FY2" },
  { label: "FFO Yield FY2 / Div Yield", metricA: "FFO Yield FY2", metricB: "Dividend Yield" },
  // Reported concepts (uploaded fundamentals): each leg resolves to that company's own row; sparse prints are carried forward before the ratio
  ...REPORTED_PAIR_TEMPLATES,
];

// ── Predictive Signals (pair signal analyzer) ──
const SIGNAL_TYPES = ["raw_z", "ols_z", "spread_z", "pct"];
const SIGNAL_HORIZONS = [
  { key: "5d", label: "5d" },
  { key: "10d", label: "10d" },
  { key: "20d", label: "20d" },
  { key: "60d", label: "60d" },
];

function fmtSignalPct(v: number | null | undefined): string {
  return v == null || !isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}
function fmtSignalHit(v: number | null | undefined): string {
  return v == null || !isFinite(v) ? "—" : `${v.toFixed(0)}%`;
}
function fmtRatioLevel(v: number | null | undefined): string {
  return v == null || !isFinite(v) ? "—" : v >= 100 ? v.toFixed(2) : v >= 1 ? v.toFixed(4) : v.toFixed(5);
}
function avgColorClass(v: number | null | undefined): string {
  return v == null ? "text-muted-foreground" : v > 0.5 ? "text-emerald-400" : v < -0.5 ? "text-rose-400" : "text-muted-foreground";
}
function hitColorClass(v: number | null | undefined): string {
  return v == null
    ? "text-muted-foreground"
    : v >= 65
    ? "text-emerald-400 font-semibold"
    : v >= 55
    ? "text-emerald-400 dark:text-emerald-400/70"
    : v <= 35
    ? "text-rose-400 font-semibold"
    : v <= 45
    ? "text-rose-400 dark:text-rose-400/85"
    : "text-muted-foreground";
}

function SignalAnalyzerHeader({
  tickerA,
  tickerB,
  isMaximized,
  onMaximize,
}: {
  tickerA: string;
  tickerB: string;
  isMaximized: boolean;
  onMaximize: (id: string | null) => void;
}) {
  return (
    <div
      className="flex items-center gap-2 px-3 py-1 bg-card/50 flex-shrink-0"
      onDoubleClick={() => onMaximize(isMaximized ? null : "signalAnalyzer")}
    >
      <AlertTriangle className="w-3 h-3 text-amber-400" />
      <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
        Predictive Signals — {tickerA}/{tickerB}
      </span>
      <div className="flex-1" />
      <Button
        variant="ghost"
        size="sm"
        className="h-5 w-5 p-0"
        onClick={(e) => { e.stopPropagation(); onMaximize(isMaximized ? null : "signalAnalyzer"); }}
        title={isMaximized ? "Restore" : "Maximize"}
      >
        {isMaximized ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
      </Button>
    </div>
  );
}

function SignalStat({ label, value, valueClass }: { label: string; value: any; valueClass?: string }) {
  return (
    <div className="bg-card/30 border border-border/30 rounded px-2 py-1.5">
      <div className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`text-[12px] font-mono font-semibold ${valueClass || "text-foreground"}`}>{value}</div>
    </div>
  );
}

function SignalHorizonCells({ avg, hit }: { avg: number | null; hit: number | null }) {
  return (
    <>
      <td className={`px-2 py-1 text-right ${avgColorClass(avg)}`}>{fmtSignalPct(avg)}</td>
      <td className={`px-2 py-1 text-right ${hitColorClass(hit)}`}>{fmtSignalHit(hit)}</td>
    </>
  );
}

function SignalAnalyzerChart({
  priceA,
  priceB,
  tickerA,
  tickerB,
  metricA,
  metricB,
  isMaximized,
  onMaximize,
}: {
  priceA: DataPoint[];
  priceB: DataPoint[];
  tickerA: string;
  tickerB: string;
  metricA: string;
  metricB: string;
  isMaximized: boolean;
  onMaximize: (id: string | null) => void;
}) {
  // Leg levels are raw stored values of metricA/metricB (not always price) —
  // shared formatter, "$" only when the leg really is a price.
  const fmtLegA = (v: number) => (metricA === "close" ? "$" : "") + formatMetricValue(v, metricA);
  const fmtLegB = (v: number) => (metricB === "close" ? "$" : "") + formatMetricValue(v, metricB);
  const [activeSignal, setActiveSignal] = useState("raw_z");
  // Analog matching granularity: daily bars (5/20/60d fwd) or month-end
  // sampling (distinct months, 1/3/6mo fwd) — see computeSignalAnalogsMonthly.
  const [analogBarMode, setAnalogBarMode] = useState<"daily" | "monthly">("daily");
  const analysis = useMemo(() => {
    if (!priceA || !priceB || priceA.length < 200 || priceB.length < 200) return null;
    try {
      return analyzePairSignals(priceA, priceB, tickerA, tickerB);
    } catch (err) {
      console.warn("[PairSignalAnalyzer]", err);
      return null;
    }
  }, [priceA, priceB, tickerA, tickerB]);

  if (!analysis) {
    return (
      <div
        className={`flex flex-col ${
          isMaximized ? "fixed inset-0 z-50 bg-background" : "w-full h-full border border-border/30 min-h-0 overflow-hidden"
        }`}
      >
        <SignalAnalyzerHeader tickerA={tickerA} tickerB={tickerB} isMaximized={isMaximized} onMaximize={onMaximize} />
        <div className="flex items-center justify-center h-full text-muted-foreground text-xs px-3">
          Need at least 200 overlapping trading days to run signal analysis.
        </div>
      </div>
    );
  }

  const best = analysis.bestNow;
  const buckets = (analysis.buckets as any)[activeSignal];
  const currentValue = analysis.currentSignals.find((s: any) => s.signal === activeSignal)?.value;
  const activeBucketIdx = buckets.findIndex(
    (b: any) => currentValue != null && currentValue >= b.low && currentValue < b.high
  );

  return (
    <div
      className={`flex flex-col ${
        isMaximized ? "fixed inset-0 z-50 bg-background" : "w-full h-full border border-border/30 min-h-0 overflow-hidden"
      }`}
    >
      <SignalAnalyzerHeader tickerA={tickerA} tickerB={tickerB} isMaximized={isMaximized} onMaximize={onMaximize} />
      <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3 text-xs">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-[11px]">
          <SignalStat label="Pair" value={`${tickerA}/${tickerB}`} />
          <SignalStat label={`${tickerA}`} value={fmtLegA(analysis.currentA)} />
          <SignalStat label={`${tickerB}`} value={fmtLegB(analysis.currentB)} />
          <SignalStat label="Ratio" value={analysis.currentRatio.toFixed(4)} />
          <SignalStat label="Half-life (days)" value={analysis.halfLifeDays ? `${analysis.halfLifeDays.toFixed(1)}d` : "—"} />
        </div>
        {best ? (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
            <div className="flex items-center gap-2 text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span className="text-[11px] font-semibold uppercase tracking-wider">Best signal right now</span>
              <span className="text-[10px] text-muted-foreground ml-auto">
                quality {best.bucket.quality.toFixed(2)} · n={best.bucket.n}
              </span>
            </div>
            <div className="text-[12px] text-foreground/90 leading-snug">
              {best.bucket.label} on <span className="font-semibold">{signalLabel(best.signal)}</span> (
              {signalValueFormat(best.signal, best.currentSignalValue)})
            </div>
            <div className="text-[11px] text-muted-foreground leading-snug">{best.rationale}</div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-1 pt-2 border-t border-amber-500/20">
              <SignalStat
                label="20d expected"
                value={`${best.expectedMove20dPct >= 0 ? "+" : ""}${best.expectedMove20dPct.toFixed(2)}%`}
                valueClass={best.expectedMove20dPct < 0 ? "text-rose-400" : "text-emerald-400"}
              />
              <SignalStat label="Ratio target" value={best.expectedRatio20d.toFixed(4)} />
              <SignalStat label={`${tickerA} target (${tickerB} flat)`} value={fmtLegA(best.expectedAPrice20dIfBHolds)} />
              <SignalStat label={`${tickerB} target (${tickerA} flat)`} value={fmtLegB(best.expectedBPrice20dIfAHolds)} />
            </div>
            <div className="text-[10px] text-muted-foreground dark:text-muted-foreground/85 pt-1 border-t border-amber-500/10">
              {best.direction === "short_ratio"
                ? `Setup: short ${tickerA} / long ${tickerB} (sell the ratio)`
                : best.direction === "long_ratio"
                ? `Setup: long ${tickerA} / short ${tickerB} (buy the ratio)`
                : "No clear bias — the bucket is statistically flat."}
            </div>
          </div>
        ) : (
          <div className="rounded-md border border-border/40 bg-card/30 p-3 text-[11px] text-muted-foreground">
            <Info className="inline w-3 h-3 mr-1.5 -mt-0.5" />
            All four current signals sit in low-edge / neutral buckets (n &lt; 20 or |hit−50%| small). Wait for a stronger setup.
          </div>
        )}
        <div className="flex items-center gap-1 flex-wrap pt-1">
          {SIGNAL_TYPES.map((sig) => {
            const v = analysis.currentSignals.find((s: any) => s.signal === sig)?.value;
            return (
              <button
                key={sig}
                onClick={() => setActiveSignal(sig)}
                data-testid={`btn-signal-${sig}`}
                className={`px-2 py-1 rounded text-[10px] font-medium border transition-colors ${
                  activeSignal === sig
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card/30 text-muted-foreground border-border/40 hover:border-border"
                }`}
              >
                {signalLabel(sig)}
                {v != null && <span className="ml-1.5 opacity-80">({signalValueFormat(sig, v)})</span>}
              </button>
            );
          })}
        </div>
        <div className="overflow-x-auto border border-border/30 rounded">
          <table className="w-full text-[10px] font-mono">
            <thead className="bg-card/40 text-muted-foreground">
              <tr>
                <th className="text-left px-2 py-1.5"><ColHead col="band" label="Signal band" hint={{ does: "Range of the selected signal (z, RSI, percentile …) that defines this row.", read: "▶ marks the band the pair is in today." }} /></th>
                <th className="text-right px-2 py-1.5"><ColHead col="n" align="right" label="Days in band" hint={{ does: "Historical trading days on which the signal sat in this band.", read: "Grey when under 20: too few days to trust the averages." }} /></th>
                {SIGNAL_HORIZONS.map((hz) => (
                  <th key={hz.key} className="text-right px-2 py-1.5" colSpan={2}>
                    <ColHead col={`fwd-${hz.key}`} align="right" label={`Fwd ${hz.label}: avg % / % reverted`}
                      hint={{ does: `Left: mean % change of the ${tickerA}/${tickerB} ratio ${hz.label} after days in this band. Right: share of those days on which the ratio moved back TOWARD the centre (down from above-centre bands, up from below-centre ones).`, read: "Above 50% = the stretch tended to revert; below 50% = it tended to keep going." }} />
                  </th>
                ))}
                <th className="text-right px-2 py-1.5"><ColHead col="ratio-range" align="right" label="Ratio range in band" hint={{ does: "The A ÷ B ratio levels that match this band's edges today." }} /></th>
                <th className="text-right px-2 py-1.5">
                  <ColHead col="tgt-a" align="right" label={`${tickerA} ${metricA === "close" ? "price" : "level"} if ${tickerB} flat`} hint={{ does: `${tickerA}'s level at the middle of this band if ${tickerB} stays where it is now.` }} />
                </th>
                <th className="text-right px-2 py-1.5">
                  <ColHead col="tgt-b" align="right" label={`${tickerB} ${metricB === "close" ? "price" : "level"} if ${tickerA} flat`} hint={{ does: `${tickerB}'s level at the middle of this band if ${tickerA} stays where it is now.` }} />
                </th>
                <th className="text-right px-2 py-1.5">
                  <ColHead col="quality" align="right" label="Setup quality" hint={{ does: "|20d avg| × (20d % reverted − 50) × log10(days in band + 1) ÷ 100.", read: "Higher = a stronger, better-sampled reversion edge; negative = the ratio tended to keep going from this band." }} />
                </th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((b: any, idx: number) => {
                const isActive = idx === activeBucketIdx;
                return (
                  <tr
                    key={b.label}
                    className={`border-t border-border/20 ${isActive ? "bg-amber-500/10" : ""}`}
                    data-testid={`signal-bucket-${activeSignal}-${idx}`}
                  >
                    <td className="px-2 py-1 text-foreground/90">
                      {isActive && <span className="text-amber-800 dark:text-amber-400 mr-1">▶</span>}
                      {b.label}
                    </td>
                    <td className={`px-2 py-1 text-right ${b.n < 20 ? "text-muted-foreground dark:text-muted-foreground/85" : "text-foreground/80"}`}>
                      {b.n}
                    </td>
                    {SIGNAL_HORIZONS.map((hz) => (
                      <SignalHorizonCells key={hz.key} avg={b[`avg_${hz.key}`]} hit={b[`hit_${hz.key}`]} />
                    ))}
                    <td className="px-2 py-1 text-right text-foreground/70">
                      {fmtRatioLevel(b.ratioLevelLow)} – {fmtRatioLevel(b.ratioLevelHigh)}
                    </td>
                    <td className="px-2 py-1 text-right text-foreground/85">
                      {b.ratioLevelLow != null && b.ratioLevelHigh != null && analysis.currentB > 0
                        ? fmtLegA(((b.ratioLevelLow + b.ratioLevelHigh) / 2) * analysis.currentB)
                        : "—"}
                    </td>
                    <td className="px-2 py-1 text-right text-foreground/85">
                      {b.ratioLevelLow != null && b.ratioLevelHigh != null && analysis.currentA > 0
                        ? fmtLegB(analysis.currentA / ((b.ratioLevelLow + b.ratioLevelHigh) / 2))
                        : "—"}
                    </td>
                    <td
                      className={`px-2 py-1 text-right ${
                        b.quality >= 1.5
                          ? "text-emerald-400 font-semibold"
                          : b.quality >= 0.5
                          ? "text-emerald-400 dark:text-emerald-400/70"
                          : b.quality <= -0.5
                          ? "text-rose-400 dark:text-rose-400/85"
                          : "text-muted-foreground"
                      }`}
                    >
                      {b.quality.toFixed(2)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="text-[9.5px] text-muted-foreground dark:text-muted-foreground/85 leading-snug px-1">
          <span className="font-semibold">avg</span> = mean forward % change in {tickerA}/{tickerB} ratio.{" "}
          <span className="font-semibold">% reverted</span> = % of observations where the ratio moved back toward the
          centre (the mean-reversion direction). <span className="font-semibold">Q</span> = quality score on the 20-day
          horizon (size × edge × sample reliability). All of this is history: replayed from 2013 on today's names, these
          buckets showed no edge over the next 20 days.  Highlighted row = bucket the pair is currently sitting in.  Sample:{" "}
          {analysis.firstDate} → {analysis.lastDate} ({analysis.n.toLocaleString()} days).
        </div>
        {(() => {
          const monthly = analogBarMode === "monthly";
          const an = monthly
            ? (analysis as any).analogsMonthly?.[activeSignal] ?? (analysis as any).analogs?.[activeSignal]
            : (analysis as any).analogs?.[activeSignal];
          if (!an) return null;
          const isMo = monthly && (analysis as any).analogsMonthly?.[activeSignal];
          const hzLabels = isMo ? ["1mo", "3mo", "6mo"] : ["5d", "20d", "60d"];
          const horizons: Array<[string, any]> = [[hzLabels[0], an.h5d], [hzLabels[1], an.h20d], [hzLabels[2], an.h60d]];
          const midLabel = hzLabels[1];
          return (
            <div className="rounded-md border border-border/40 bg-card/30 p-3 space-y-2" data-testid={`analog-panel-${activeSignal}`}>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">Analog episodes</span>
                <div className="inline-flex rounded border border-border/50 overflow-hidden">
                  {(["daily", "monthly"] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => setAnalogBarMode(m)}
                      data-testid={`analog-bars-${m}`}
                      title={m === "monthly" ? "Match distinct historical MONTHS (month-end readings) with 1/3/6-month forward returns" : "Match daily bars with 5/20/60-day forward returns"}
                      className={`px-1.5 py-0.5 text-[9px] font-mono font-bold ${m === "monthly" ? "border-l border-border/50" : ""} ${analogBarMode === m ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      {m === "daily" ? "D" : "M"}
                    </button>
                  ))}
                </div>
                <span className="text-[10px] text-muted-foreground">
                  {an.matches.length} closest historical {isMo ? "month-end readings" : "matches"} to today's {signalLabel(activeSignal)} ({signalValueFormat(activeSignal, an.todayValue)})
                  · {isMo ? "min 2mo apart · last 6mo excluded" : "min 21d apart · last 60d excluded"}{an.droppedByGap ? ` · ${an.droppedByGap} dropped by spacing` : ""}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                {horizons.map(([hz, s]) => (
                  <div key={hz} className="bg-card/40 border border-border/30 rounded px-2 py-1.5" data-testid={`analog-h${hz}`}>
                    <div className="text-[9px] uppercase tracking-wider text-muted-foreground mb-0.5">Forward {hz}</div>
                    {s ? (
                      <>
                        <div className="text-[12px] font-mono">
                          <span className={s.median > 0 ? "text-emerald-400" : s.median < 0 ? "text-rose-400" : "text-muted-foreground"}>
                            {fmtSignalPct(s.median)}
                          </span>
                          <span className="text-muted-foreground text-[10px]"> median · </span>
                          <span className={hitColorClass(s.hitRate)}>{s.hitRate.toFixed(0)}%</span>
                          <span className="text-muted-foreground text-[10px]"> reverted</span>
                        </div>
                        <div className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/85">
                          p25 {fmtSignalPct(s.p25)} · p75 {fmtSignalPct(s.p75)} · n={s.n}
                        </div>
                      </>
                    ) : (
                      <span className="text-[10px] text-muted-foreground">too few matches</span>
                    )}
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-1">
                {an.matches.map((m: any) => (
                  <span
                    key={m.date}
                    className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                      m.fwd20d == null ? "border-border/30 text-muted-foreground dark:text-muted-foreground/85"
                        : (an.isLong ? m.fwd20d >= 0 : m.fwd20d < 0)
                        ? "border-emerald-500/30 text-emerald-300 dark:text-emerald-300/90 bg-emerald-500/5"
                        : "border-rose-500/30 text-rose-300 dark:text-rose-300/90 bg-rose-500/5"
                    }`}
                    title={`${signalLabel(activeSignal)} ${signalValueFormat(activeSignal, m.value)} · fwd ${midLabel} ${fmtSignalPct(m.fwd20d)}`}
                  >
                    {m.date}
                  </span>
                ))}
              </div>
              <div className="text-[9.5px] text-muted-foreground dark:text-muted-foreground/85 leading-snug">
                Forward % change in the {tickerA}/{tickerB} ratio after each matched date. "Reverted" = moved in the
                mean-reversion direction implied by today's reading ({an.isLong ? "ratio up" : "ratio down"}). Chip color = {midLabel} outcome.
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}

// ── % Residence Days (how long the pair sits in each z / percentile band) ──
// For a mean-reverting pair, the ratio's z-score (or rolling percentile) is the
// natural coordinate. This panel answers "what fraction of trading days has
// A/B spent stretched vs. mean-reverted?" and, for the extreme tails, how long
// each excursion typically lasts (median dwell in days).
type ResidenceBasis = "zscore" | "percentile";

interface ResBand {
  label: string;
  lo: number; // inclusive
  hi: number; // exclusive (use Infinity for the top band)
  color: string;
}

// Z-score bands: both tails are "stretched" (reversion setups); centre is calm.
const Z_RES_BANDS: ResBand[] = [
  { label: "≤ −2σ", lo: -Infinity, hi: -2, color: "#0ea5e9" },
  { label: "−2 to −1σ", lo: -2, hi: -1, color: "#38bdf8" },
  { label: "−1 to 0σ", lo: -1, hi: 0, color: "#475569" },
  { label: "0 to +1σ", lo: 0, hi: 1, color: "#475569" },
  { label: "+1 to +2σ", lo: 1, hi: 2, color: "#fb7185" },
  { label: "≥ +2σ", lo: 2, hi: Infinity, color: "#f43f5e" },
];

// Percentile bands mirror the app-wide Residence tab (richness 0–100).
const PCT_RES_BANDS: ResBand[] = [
  { label: "0–10", lo: -Infinity, hi: 10, color: "#0ea5e9" },
  { label: "10–25", lo: 10, hi: 25, color: "#38bdf8" },
  { label: "25–50", lo: 25, hi: 50, color: "#475569" },
  { label: "50–75", lo: 50, hi: 75, color: "#475569" },
  { label: "75–90", lo: 75, hi: 90, color: "#fb7185" },
  { label: "90–100", lo: 90, hi: Infinity, color: "#f43f5e" },
];

function resMedian(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Count + median duration (trading days) of consecutive runs where pred holds.
function resExcursions(values: number[], pred: (v: number) => boolean) {
  const durations: number[] = [];
  let run = 0;
  for (const v of values) {
    if (Number.isFinite(v) && pred(v)) run++;
    else if (run > 0) { durations.push(run); run = 0; }
  }
  if (run > 0) durations.push(run);
  return { count: durations.length, medDur: resMedian(durations) };
}

function bandIndexOf(v: number, bands: ResBand[]): number {
  for (let i = 0; i < bands.length; i++) {
    if (v >= bands[i].lo && v < bands[i].hi) return i;
  }
  return -1;
}

function PairResidenceChart({
  zScore,
  percentileRank,
  tickerA,
  tickerB,
  zWindow,
  unit = "d",
  isMaximized,
  onMaximize,
}: {
  zScore: DataPoint[];
  percentileRank: DataPoint[];
  tickerA: string;
  tickerB: string;
  zWindow: number;
  /** Bar unit of the z window ("d" / "w" / "mo") — the page's Stats-on frequency. */
  unit?: string;
  isMaximized: boolean;
  onMaximize: (id: string | null) => void;
}) {
  const [basis, setBasis] = useState<ResidenceBasis>("zscore");

  const res = useMemo(() => {
    const bands = basis === "zscore" ? Z_RES_BANDS : PCT_RES_BANDS;
    const src = basis === "zscore" ? zScore : percentileRank;
    const values = src.map((d) => d.value).filter((v) => Number.isFinite(v));
    const n = values.length;
    if (n === 0) return null;

    const counts = new Array(bands.length).fill(0);
    for (const v of values) {
      const bi = bandIndexOf(v, bands);
      if (bi >= 0) counts[bi]++;
    }
    const pct = counts.map((c) => (c / n) * 100);

    // Tail dwell: extreme low band (index 0) and extreme high band (last).
    const lowBand = bands[0];
    const highBand = bands[bands.length - 1];
    const lowEx = resExcursions(values, (v) => v >= lowBand.lo && v < lowBand.hi);
    const highEx = resExcursions(values, (v) => v >= highBand.lo && v < highBand.hi);

    const current = values[values.length - 1];
    const currentIdx = bandIndexOf(current, bands);

    return { bands, counts, pct, n, current, currentIdx, lowEx, highEx };
  }, [basis, zScore, percentileRank]);

  const fmtPct = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)}%` : "—");
  const fmtDur = (v: number) => (Number.isFinite(v) ? `${v.toFixed(0)}${unit}` : "—");
  const barWord = unit === "w" ? "weeks" : unit === "mo" ? "months" : "trading days";
  const BarWord = unit === "w" ? "Weeks" : unit === "mo" ? "Months" : "Days";
  const fmtCur = (v: number) =>
    Number.isFinite(v) ? (basis === "zscore" ? `${v >= 0 ? "+" : ""}${v.toFixed(2)}σ` : `${v.toFixed(0)}`) : "—";

  return (
    <div
      className={`flex flex-col ${
        isMaximized ? "fixed inset-0 z-50 bg-background" : "w-full h-full border border-border/30 min-h-0 overflow-hidden"
      }`}
      onDoubleClick={() => onMaximize(isMaximized ? null : "residence")}
    >
      <div className="flex items-center gap-2 px-3 py-1 bg-card/50 flex-shrink-0">
        <Layers className="w-3 h-3 text-emerald-400" />
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
          % Residence {BarWord} — {tickerA}/{tickerB}
        </span>
        <div className="flex items-center gap-0.5 ml-2">
          {(["zscore", "percentile"] as ResidenceBasis[]).map((b) => (
            <button
              key={b}
              onClick={(e) => { e.stopPropagation(); setBasis(b); }}
              data-testid={`pairs-residence-basis-${b}`}
              className={`px-1.5 py-0.5 rounded text-[9px] font-medium border transition-colors ${
                basis === b
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-card/30 text-muted-foreground border-border/40 hover:border-border"
              }`}
            >
              {b === "zscore" ? `Z (${zWindow}${unit})` : "Pctile"}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <Button
          variant="ghost" size="sm" className="h-5 w-5 p-0"
          onClick={(e) => { e.stopPropagation(); onMaximize(isMaximized ? null : "residence"); }}
          title={isMaximized ? "Restore" : "Maximize"}
        >
          {isMaximized ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
        </Button>
      </div>

      {!res ? (
        <div className="flex items-center justify-center h-full text-muted-foreground text-xs px-3">
          No overlapping history to compute residence.
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-auto p-3 space-y-3 text-xs">
          {/* Segmented occupancy bar */}
          <div className="space-y-1">
            <div className="flex h-6 w-full rounded overflow-hidden border border-border/40">
              {res.pct.map((p, i) =>
                p > 0 ? (
                  <div
                    key={i}
                    className="h-full flex items-center justify-center overflow-hidden"
                    style={{ width: `${p}%`, backgroundColor: res.bands[i].color, opacity: i === res.currentIdx ? 1 : 0.72 }}
                    title={`${res.bands[i].label}: ${fmtPct(p)} (${res.counts[i]}${unit})`}
                  >
                    {p >= 8 && <span className="text-[9px] font-mono text-white/90">{p.toFixed(0)}%</span>}
                  </div>
                ) : null,
              )}
            </div>
            <div className="text-[10px] text-muted-foreground">
              Currently{" "}
              <span className="font-semibold text-foreground">{fmtCur(res.current)}</span>
              {res.currentIdx >= 0 && (
                <> · band <span className="font-semibold" style={{ color: res.bands[res.currentIdx].color }}>{res.bands[res.currentIdx].label}</span></>
              )}{" "}
              · {res.n.toLocaleString()} {barWord}
            </div>
          </div>

          {/* Per-band table */}
          <div className="overflow-x-auto border border-border/30 rounded">
            <table className="w-full text-[10px] font-mono">
              <thead className="bg-card/40 text-muted-foreground">
                <tr>
                  <th className="text-left px-2 py-1.5">
                    <ColHead col="res-band" label={basis === "zscore" ? `z band (${zWindow}${unit})` : "Percentile band"}
                      hint={basis === "zscore"
                        ? { does: `Range of the ratio's ${zWindow}${unit} z-score that defines this row.`, read: "▶ marks the band the ratio is in today." }
                        : { does: "Range of the ratio's rolling percentile (0–100) that defines this row.", read: "▶ marks the band the ratio is in today." }} />
                  </th>
                  <th className="text-right px-2 py-1.5"><ColHead col="res-days" align="right" label={`${BarWord} in band`} hint={{ does: `${barWord[0].toUpperCase()}${barWord.slice(1)} on which the ratio sat in this band.` }} /></th>
                  <th className="text-right px-2 py-1.5"><ColHead col="res-pct" align="right" label="% of history" hint={{ does: `${BarWord} in band ÷ all ${barWord} with a value.`, read: "A mean-reverting pair spends little time in the outer bands." }} /></th>
                </tr>
              </thead>
              <tbody>
                {res.bands.map((b, i) => (
                  <tr
                    key={b.label}
                    className={`border-t border-border/20 ${i === res.currentIdx ? "bg-emerald-500/10" : ""}`}
                    data-testid={`pairs-residence-row-${i}`}
                  >
                    <td className="px-2 py-1 text-foreground/90">
                      <span className="inline-block w-2 h-2 rounded-sm mr-1.5 align-middle" style={{ backgroundColor: b.color }} />
                      {i === res.currentIdx && <span className="text-emerald-400 mr-1">▶</span>}
                      {b.label}
                    </td>
                    <td className="px-2 py-1 text-right text-foreground/80">{res.counts[i].toLocaleString()}</td>
                    <td className="px-2 py-1 text-right text-foreground/90">{fmtPct(res.pct[i])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Tail dwell */}
          <div className="grid grid-cols-2 gap-2">
            <SignalStat
              label={`Time in ${res.bands[0].label}: median spell × count`}
              value={`${fmtDur(res.lowEx.medDur)} × ${res.lowEx.count}`}
              valueClass="text-sky-400"
            />
            <SignalStat
              label={`Time in ${res.bands[res.bands.length - 1].label}: median spell × count`}
              value={`${fmtDur(res.highEx.medDur)} × ${res.highEx.count}`}
              valueClass="text-rose-400"
            />
          </div>

          <div className="text-[9.5px] text-muted-foreground dark:text-muted-foreground/85 leading-snug px-1">
            % of {barWord} the {tickerA}/{tickerB} ratio spent in each{" "}
            {basis === "zscore" ? `${zWindow}${unit} z-score` : "rolling-percentile"} band. <span className="font-semibold">Dwell</span> ={" "}
            median run length × number of excursions into that tail. A pair that spends little time in the middle and reverts
            quickly from the tails is a cleaner mean-reversion candidate.
          </div>
        </div>
      )}
    </div>
  );
}

interface PairsData {
  priceA: DataPoint[];
  priceB: DataPoint[];
  ratio: DataPoint[];
  logRatio: DataPoint[];
  spread: DataPoint[];
  zScore: DataPoint[];
  spreadZ: DataPoint[];
  olsResidZ: DataPoint[];
  percentileRank: DataPoint[];
  correlation: DataPoint[];
  rollingBeta: DataPoint[];
  betaAdjSpread: DataPoint[];
  rollingR2: DataPoint[];
  cointStats: {
    adfStat: number;
    pValue: number;
    halfLife: number;
    hedgeRatio: number;
  } | null;
}

// ── OLS Scatter Chart (returns of A vs B with regression line) ──
function OlsScatterChart({
  priceA,
  priceB,
  tickerA,
  tickerB,
  isMaximized,
  onMaximize,
}: {
  priceA: DataPoint[];
  priceB: DataPoint[];
  tickerA: string;
  tickerB: string;
  isMaximized: boolean;
  onMaximize: (id: string | null) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [resizeKey, setResizeKey] = useState(0);
  const theme = useResolvedTheme();

  // Resize observer to trigger re-render
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setResizeKey(k => k + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Compute log returns and OLS
  const scatter = useMemo(() => {
    if (priceA.length < 3 || priceB.length < 3) return null;
    const retA: number[] = [];
    const retB: number[] = [];
    for (let i = 1; i < priceA.length; i++) {
      if (priceA[i].value > 0 && priceA[i - 1].value > 0 &&
          priceB[i].value > 0 && priceB[i - 1].value > 0) {
        retA.push(Math.log(priceA[i].value / priceA[i - 1].value));
        retB.push(Math.log(priceB[i].value / priceB[i - 1].value));
      }
    }
    if (retA.length < 10) return null;
    // OLS: retA = alpha + beta * retB
    const n = retA.length;
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (let i = 0; i < n; i++) {
      sx += retB[i]; sy += retA[i];
      sxy += retB[i] * retA[i]; sxx += retB[i] * retB[i];
    }
    const mx = sx / n;
    const my = sy / n;
    const ssxx = sxx - n * mx * mx;
    const ssxy = sxy - n * mx * my;
    const beta = ssxx === 0 ? 0 : ssxy / ssxx;
    const alpha = my - beta * mx;
    // R²
    let ssRes = 0, ssTot = 0;
    for (let i = 0; i < n; i++) {
      const pred = alpha + beta * retB[i];
      ssRes += (retA[i] - pred) ** 2;
      ssTot += (retA[i] - my) ** 2;
    }
    const r2 = ssTot === 0 ? 0 : 1 - ssRes / ssTot;
    return { retA, retB, alpha, beta, r2, n };
  }, [priceA, priceB]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || !scatter) return;

    const dpr = window.devicePixelRatio || 1;
    const w = container.clientWidth;
    const h = container.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    const t = chartTheme(theme);

    // Clear
    ctx.fillStyle = t.theme === "dark" ? "#0d1117" : t.bg;
    ctx.fillRect(0, 0, w, h);

    const { retA, retB, alpha, beta, r2, n } = scatter;
    const margin = { top: 30, right: 20, bottom: 35, left: 55 };
    const pw = w - margin.left - margin.right;
    const ph = h - margin.top - margin.bottom;

    // Compute ranges
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      if (retB[i] < minX) minX = retB[i];
      if (retB[i] > maxX) maxX = retB[i];
      if (retA[i] < minY) minY = retA[i];
      if (retA[i] > maxY) maxY = retA[i];
    }
    // Pad
    const padX = (maxX - minX) * 0.05 || 0.01;
    const padY = (maxY - minY) * 0.05 || 0.01;
    minX -= padX; maxX += padX;
    minY -= padY; maxY += padY;

    const toX = (v: number) => margin.left + ((v - minX) / (maxX - minX)) * pw;
    const toY = (v: number) => margin.top + ph - ((v - minY) / (maxY - minY)) * ph;

    // Grid lines
    ctx.strokeStyle = t.ink(0.06);
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= 4; i++) {
      const y = margin.top + (ph / 4) * i;
      ctx.beginPath(); ctx.moveTo(margin.left, y); ctx.lineTo(w - margin.right, y); ctx.stroke();
      const x = margin.left + (pw / 4) * i;
      ctx.beginPath(); ctx.moveTo(x, margin.top); ctx.lineTo(x, margin.top + ph); ctx.stroke();
    }

    // Zero lines
    ctx.strokeStyle = t.ink(0.15);
    ctx.lineWidth = 0.5;
    if (minX < 0 && maxX > 0) {
      const x0 = toX(0);
      ctx.beginPath(); ctx.moveTo(x0, margin.top); ctx.lineTo(x0, margin.top + ph); ctx.stroke();
    }
    if (minY < 0 && maxY > 0) {
      const y0 = toY(0);
      ctx.beginPath(); ctx.moveTo(margin.left, y0); ctx.lineTo(w - margin.right, y0); ctx.stroke();
    }

    // Scatter points
    ctx.fillStyle = "rgba(14, 165, 233, 0.5)";
    for (let i = 0; i < n; i++) {
      ctx.beginPath();
      ctx.arc(toX(retB[i]), toY(retA[i]), 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Regression line
    const rLineY1 = alpha + beta * minX;
    const rLineY2 = alpha + beta * maxX;
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(toX(minX), toY(rLineY1));
    ctx.lineTo(toX(maxX), toY(rLineY2));
    ctx.stroke();

    // Axis labels
    ctx.fillStyle = t.text;
    ctx.font = "10px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText(`${tickerB} Log Returns`, margin.left + pw / 2, h - 5);
    ctx.save();
    ctx.translate(12, margin.top + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(`${tickerA} Log Returns`, 0, 0);
    ctx.restore();

    // Tick labels
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let i = 0; i <= 4; i++) {
      const v = minX + (maxX - minX) * (i / 4);
      ctx.fillText((v * 100).toFixed(1) + "%", toX(v), margin.top + ph + 4);
    }
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let i = 0; i <= 4; i++) {
      const v = minY + (maxY - minY) * (i / 4);
      ctx.fillText((v * 100).toFixed(1) + "%", margin.left - 5, toY(v));
    }

    // Stats text
    ctx.fillStyle = t.theme === "dark" ? "#e0e0e0" : t.textStrong;
    ctx.font = "bold 10px 'JetBrains Mono', monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(`OLS: β = ${beta.toFixed(4)}, α = ${alpha.toFixed(6)}, R² = ${r2.toFixed(4)}, n = ${n}`, margin.left + 5, margin.top + 5);
  }, [scatter, tickerA, tickerB, resizeKey, theme]);

  return (
    <div
      className={`flex flex-col ${
        isMaximized
          ? "fixed inset-0 z-50 bg-background"
          : "w-full h-full border border-border/30 min-h-0 overflow-hidden"
      }`}
      onDoubleClick={() => onMaximize(isMaximized ? null : "olsScatter")}
    >
      <div className="flex items-center gap-2 px-3 py-1 bg-card/50 flex-shrink-0">
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
          OLS Scatter — {tickerA} vs {tickerB} Log Returns
        </span>
        <div className="flex-1" />
        <Button
          variant="ghost" size="sm" className="h-5 w-5 p-0"
          onClick={(e) => { e.stopPropagation(); onMaximize(isMaximized ? null : "olsScatter"); }}
          title={isMaximized ? "Restore" : "Maximize"}
        >
          {isMaximized ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
        </Button>
      </div>
      <div ref={containerRef} className="flex-1 min-h-0 relative">
        {scatter ? (
          <canvas ref={canvasRef} className="absolute inset-0" />
        ) : (
          <div className="flex items-center justify-center h-full text-muted-foreground text-xs">
            Insufficient data for OLS scatter
          </div>
        )}
      </div>
    </div>
  );
}

// ── Extra OLS Residual Z chart (per user-added metric pair) ──
interface ExtraOlsZRow {
  id: string;
  metricA: string;
  metricB: string;
}

function ExtraOlsZChart({
  row,
  tickerA,
  tickerB,
  zWindow,
  betaLookback,
  spreadZWindow,
  olsResidWindow,
  bandsMode,
  height,
  isMaximized,
  onMaximize,
  onRegisterChart,
  onUnregisterChart,
  onRegisterSeries,
  onCrosshairMove,
  onRemove,
  indicatorsForChart,
  anchorPickActive,
  onAnchorPick,
  onChangeIndicators,
  freq,
  onFreqChange,
  statsFreq = "daily",
}: {
  row: ExtraOlsZRow;
  tickerA: string;
  tickerB: string;
  zWindow: number;
  betaLookback: number;
  spreadZWindow: number;
  olsResidWindow: number;
  bandsMode: "static" | "expanding";
  height: number;
  isMaximized: boolean;
  onMaximize: (id: string | null) => void;
  onRegisterChart: (id: string, chart: IChartApi, dataLength?: number) => void;
  onUnregisterChart: (id: string) => void;
  onRegisterSeries: (id: string, series: ISeriesApi<any>) => void;
  onCrosshairMove?: (id: string, data: { time: string; values: Record<string, number> } | null) => void;
  onRemove: () => void;
  indicatorsForChart: ActiveIndicators;
  anchorPickActive?: boolean;
  onAnchorPick?: (date: string) => void;
  onChangeIndicators?: (i: ActiveIndicators) => void;
  freq?: PairChartFreq;
  onFreqChange?: (f: PairChartFreq) => void;
  /** The page's Stats-on bar size; windows count these bars. */
  statsFreq?: BarMode;
}) {
  const chartId = `olsResidZ_extra_${row.id}`;
  const { data, isLoading } = useQuery({
    queryKey: ["pairs-extra-olsz", tickerA, tickerB, row.metricA, row.metricB, zWindow, betaLookback, spreadZWindow, olsResidWindow, statsFreq],
    queryFn: () =>
      getPairsData(tickerA, tickerB, row.metricA, row.metricB, zWindow, betaLookback, spreadZWindow, olsResidWindow, undefined, null, statsFreq),
    enabled: !!tickerA && !!tickerB,
  });
  // Stable empty fallback: a fresh [] while the query has no data re-ran the
  // bands memo every render → new refBands → MiniChart rebuilt its chart.
  const olsResidZ = data?.olsResidZ ?? NO_POINTS;

  const bands = useMemo(() => {
    if (bandsMode === "expanding") {
      const b2 = expandingMeanStdBands(olsResidZ, 2, 20);
      const b1 = expandingMeanStdBands(olsResidZ, 1, 20);
      const mid: DataPoint[] = [];
      for (let i = 0; i < b2.upper.length; i++) {
        mid.push({
          time: b2.upper[i].time,
          value: (b2.upper[i].value + b2.lower[i].value) / 2,
        });
      }
      return {
        refLines: undefined,
        refBands: [
          { data: b2.upper, color: "rgba(244,63,94,0.55)", style: LineStyle.Dashed, label: "+2σ" },
          { data: b1.upper, color: "rgba(255,255,255,0.18)", style: LineStyle.Dotted },
          { data: mid, color: "rgba(255,255,255,0.3)", style: LineStyle.Dashed },
          { data: b1.lower, color: "rgba(255,255,255,0.18)", style: LineStyle.Dotted },
          { data: b2.lower, color: "rgba(34,197,94,0.55)", style: LineStyle.Dashed, label: "-2σ" },
        ],
      };
    }
    return {
      refLines: [
        { value: 2, color: "rgba(244,63,94,0.45)", style: LineStyle.Dashed, label: "+2σ" },
        { value: 1, color: "rgba(255,255,255,0.12)", style: LineStyle.Dotted },
        { value: 0, color: "rgba(255,255,255,0.25)", style: LineStyle.Dashed },
        { value: -1, color: "rgba(255,255,255,0.12)", style: LineStyle.Dotted },
        { value: -2, color: "rgba(34,197,94,0.45)", style: LineStyle.Dashed, label: "-2σ" },
      ],
      refBands: undefined as { data: DataPoint[]; color: string; style: number; label?: string }[] | undefined,
    };
  }, [olsResidZ, bandsMode]);

  const title = `OLS Residual Z — ${row.metricA === row.metricB ? row.metricA : `${row.metricA} / ${row.metricB}`} (${olsResidWindow}${BAR_UNIT[statsFreq]})`;

  if (isLoading && olsResidZ.length === 0) {
    return (
      <div className="flex flex-col border-b border-border/30" style={{ minHeight: height }}>
        <div className="flex items-center gap-2 px-3 py-1 bg-card/50 flex-shrink-0">
          <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
            {title}
          </span>
          <div className="flex-1" />
          <Button
            variant="ghost"
            size="sm"
            className="h-5 w-5 p-0 text-muted-foreground hover:text-red-400"
            onClick={onRemove}
            title="Remove plot"
            data-testid={`pairs-chart-${chartId}-remove`}
          >
            <X className="w-3 h-3" />
          </Button>
        </div>
        <div className="flex items-center justify-center text-[10px] text-muted-foreground" style={{ height: height }}>
          Loading…
        </div>
      </div>
    );
  }

  return (
    <MiniChart
      id={chartId}
      nativeBars={statsFreq}
      data={olsResidZ}
      title={title}
      color="#a78bfa"
      height={height}
      useFlexHeight={true}
      refLines={bands.refLines}
      refBands={bands.refBands}
      activeIndicators={indicatorsForChart}
      onMaximize={onMaximize}
      isMaximized={isMaximized}
      onRegisterChart={onRegisterChart}
      onUnregisterChart={onUnregisterChart}
      onRegisterSeries={onRegisterSeries}
      onCrosshairMove={onCrosshairMove}
      onRemove={onRemove}
      onChangeIndicators={onChangeIndicators}
      anchorPickActive={anchorPickActive}
      onAnchorPick={onAnchorPick}
      freq={freq}
      onFreqChange={onFreqChange}
    />
  );
}

export default function Pairs() {
  // Legs handed over by navigateToPairs (Heatmap matrix cells, Ranking pair rows, …).
  // Without this the hand-off silently dropped and every caller landed on ESS/MAA.
  // Read the cache for a cold mount, and listen for the event for the common case
  // where this page is already mounted when the hand-off happens.
  const handoff = useRouterState().getCachedState("pairs");
  const [tickerA, setTickerA] = useState(() => handoff?.tickerA || "ESS");
  const [tickerB, setTickerB] = useState(() => handoff?.tickerB || "MAA");
  const [metricA, setMetricA] = useState(() => handoff?.metricA || "close");
  const [metricB, setMetricB] = useState(() => handoff?.metricB || "close");

  const [zWindow, setZWindow] = useState(60);
  const [betaLookback, setBetaLookback] = useState(52);
  const [spreadZWindow, setSpreadZWindow] = useState(8);
  const [olsResidWindow, setOlsResidWindow] = useState(52);
  // Stats on D / W / M (frequency plan F3 #5): z, β, correlation, spread-z, OLS-z, percentile and
  // cointegration recompute on that bar size, every window counting its bars. The Signal Analyzer,
  // legs-vs-MA strip and Return Distribution (own D/W/M) keep the daily rows.
  const [statsFreq, setStatsFreq] = useState<BarMode>("daily");
  const u = BAR_UNIT[statsFreq];
  const unitWord = statsFreq === "weekly" ? "weeks" : statsFreq === "monthly" ? "months" : "days";
  // Additional OLS Residual Z plots, each with its own metric pair
  const [extraOlsZPlots, setExtraOlsZPlots] = useState<{ id: string; metricA: string; metricB: string }[]>([]);
  // Bands mode (static vs expanding) for mean/std bands rendering
  const [bandsMode, setBandsMode] = useState<"static" | "expanding">("static");
  // EG-spread β mode (rolling/OOS-clean vs full-sample in-sample) for Beta-Adjusted Spread chart
  const [egBetaMode, setEgBetaMode] = useState<"rolling" | "insample">("rolling");

  const [search, setSearch] = useState("");
  const [maximizedChart, setMaximizedChart] = useState<string | null>(null);
  const [showIndicators, setShowIndicators] = useState(false);
  // "As-of anchor" pick mode: the next bar click anchors that chart's Fractal
  // Trendlines (auto-enabled, n 10 daily) and, when on, its Trendlines v2 (Charts-tab parity).
  const [anchorPick, setAnchorPick] = useState(false);
  const handleAnchorPick = useCallback((chartId: string, date: string) => {
    setIndicatorsMap((prev) => {
      const cur = prev[chartId] || {};
      const fl = cur.fractalLines ?? { n: 10, timeframe: "daily" as const };
      const next: ActiveIndicators = { ...cur, fractalLines: { ...fl, anchorDate: date } };
      if (cur.autoTrendlines) next.autoTrendlineCfg = { ...(cur.autoTrendlineCfg ?? {}), anchorDate: date };
      return { ...prev, [chartId]: next };
    });
    setAnchorPick(false);
  }, []);
  const [pageChrome, setPageChrome] = useChartChrome();
  // Per-chart indicator state: chartId → ActiveIndicators
  const [indicatorsMap, setIndicatorsMap] = useState<Record<string, ActiveIndicators>>({});
  // MA used by the "legs vs MA" strip — saved with the workspace.
  const [pairMaCfg, setPairMaCfg] = useState<PairMaCfg>(loadPairMaCfg);
  // Per-chart display frequency, lifted out of MiniChart so the indicators
  // panel can label freq dropdowns / resolve param defaults for the active
  // chart. Missing key = "chart" (native daily).
  const [chartFreqs, setChartFreqs] = useState<Record<string, PairChartFreq>>({});
  const [indicatorChartId, setIndicatorChartId] = useState<string>("prices");
  const [pairsLayout, setPairsLayout] = useState<GridLayout>("1x1");
  // Which chart IDs are toggled on
  const [visibleChartIds, setVisibleChartIds] = useState<Set<string>>(() => new Set(DEFAULT_VISIBLE_CHARTS));

  // Saved baskets (for BASKET: pair tokens + quick presets)
  const { baskets } = useBaskets();

  // Display labels: raw leg tokens ("BASKET:<id>") stay in state / data fetches,
  // but everything user-facing shows the basket's name instead.
  const dispA = useMemo(() => basketDisplayName(tickerA, baskets), [tickerA, baskets]);
  const dispB = useMemo(() => basketDisplayName(tickerB, baskets), [tickerB, baskets]);

  const serializePairs = useCallback(() => ({
    tickerA,
    tickerB,
    metricA,
    metricB,
    zWindow,
    betaLookback,
    spreadZWindow,
    olsResidWindow,
    statsFreq,
    extraOlsZPlots,
    pairsLayout,
    visibleChartIds: [...visibleChartIds],
    indicatorsMap,
    pairMa: pairMaCfg,
  }), [tickerA, tickerB, metricA, metricB, zWindow, betaLookback, spreadZWindow, olsResidWindow, statsFreq, extraOlsZPlots, pairsLayout, visibleChartIds, indicatorsMap, pairMaCfg]);

  const restorePairs = useCallback((state: any) => {
    // A pair the user just clicked through to beats the legs saved in the workspace.
    if (!pairsHandoffPending()) {
      if (state.tickerA !== undefined) setTickerA(state.tickerA);
      if (state.tickerB !== undefined) setTickerB(state.tickerB);
      if (state.metricA !== undefined) setMetricA(state.metricA);
      if (state.metricB !== undefined) setMetricB(state.metricB);
    }
    if (state.zWindow !== undefined) setZWindow(state.zWindow);
    if (state.betaLookback !== undefined) setBetaLookback(state.betaLookback);
    if (state.spreadZWindow !== undefined) setSpreadZWindow(state.spreadZWindow);
    if (state.olsResidWindow !== undefined) setOlsResidWindow(state.olsResidWindow);
    setStatsFreq(parseBarMode(state.statsFreq));
    if (state.extraOlsZPlots !== undefined) setExtraOlsZPlots(state.extraOlsZPlots);
    if (state.pairsLayout !== undefined) setPairsLayout(state.pairsLayout);
    if (state.visibleChartIds) {
      // Migration: saved sets identical to the OLD 8-chart default were never
      // customized by the user — give them the new single-ratio-chart default
      // instead of resurrecting the old wall of charts. Genuine custom picks
      // (any other combination) are preserved.
      const OLD_DEFAULT = ["correlation", "olsScatter", "percentileRank", "prices", "ratio", "residence", "signalAnalyzer", "zscore"].join(",");
      const savedSig = [...state.visibleChartIds].sort().join(",");
      if (savedSig !== OLD_DEFAULT) setVisibleChartIds(new Set(state.visibleChartIds));
    }
    if (state.indicatorsMap !== undefined) setIndicatorsMap(state.indicatorsMap);
    if (state.pairMa && typeof state.pairMa === "object") setPairMaCfg(normalizePairMaCfg(state.pairMa));
  }, []);

  useWorkspaceTab("pairs", serializePairs, restorePairs);

  // Declared AFTER useWorkspaceTab on purpose: effects run in declaration order, so
  // this claims the hand-off once restorePairs has had its turn. Both are needed —
  // the guard in restorePairs stops it clobbering, this puts the clicked legs in.
  useEffect(() => {
    const apply = (d: PairsHandoff | null) => {
      if (!d) return;
      if (d.tickerA) setTickerA(d.tickerA);
      if (d.tickerB) setTickerB(d.tickerB);
      if (d.metricA) setMetricA(d.metricA);
      if (d.metricB) setMetricB(d.metricB);
      // As-of hand-off (Pairs Screener "As of"): anchor the ratio chart's Fractal
      // Trendlines (auto-enabled) and, when on, its Trendlines v2 at that date.
      if (d.anchorDate && /^\d{4}-\d{2}-\d{2}$/.test(d.anchorDate)) {
        const date = d.anchorDate;
        setIndicatorsMap((prev) => {
          const cur = prev.ratio || {};
          const fl = cur.fractalLines ?? { n: 10, timeframe: "daily" as const };
          const next: ActiveIndicators = { ...cur, fractalLines: { ...fl, anchorDate: date } };
          if (cur.autoTrendlines) next.autoTrendlineCfg = { ...(cur.autoTrendlineCfg ?? {}), anchorDate: date };
          return { ...prev, ratio: next };
        });
      }
    };
    apply(takePairsHandoff());
    const onHandoff = (e: Event) => {
      apply((e as CustomEvent<PairsHandoff>).detail);
      takePairsHandoff();
    };
    window.addEventListener(PAIRS_HANDOFF_EVENT, onHandoff);
    return () => window.removeEventListener(PAIRS_HANDOFF_EVENT, onHandoff);
  }, []);

  const chartScrollRef = useRef<HTMLDivElement>(null);

  // ── Crosshair value aggregation ──
  // Latest crosshair values per chart. Kept in a ref only: an aggregated copy
  // used to be set into state once per animation frame while hovering, which
  // re-rendered this whole page every frame — and nothing ever read it.
  const pairsCrosshairValuesRef = useRef<Map<string, { time: string; values: Record<string, number> }>>(new Map());

  const handlePairsCrosshairMove = useCallback((chartId: string, data: { time: string; values: Record<string, number> } | null) => {
    if (data) {
      pairsCrosshairValuesRef.current.set(chartId, data);
    } else {
      pairsCrosshairValuesRef.current.delete(chartId);
    }
  }, []);

  // ── Sync infrastructure ──
  // Chart registry + range/crosshair sync (shared hook — also used by the
  // Pair Ratios detail view).
  const { registerChart, unregisterChart, registerSeries } = usePairChartSync("prices", "__pairCharts");

  // Ticker list
  const { data: tickers } = useQuery<TickerMeta[]>({
    queryKey: ["tickers"],
    queryFn: getTickers,
  });

  // A leg the workbook doesn't hold has Yahoo price and volume only, so the pair
  // compares close, and the valuation panels have nothing to read.
  const isPriceOnly = useCallback((t: string) => !!tickers && !!t && !isBasketTicker(t) && !tickers.some((m) => m.ticker === t.toUpperCase()), [tickers]);
  const priceOnlyLegs = [tickerA, tickerB].filter(isPriceOnly);
  const hasPriceOnly = priceOnlyLegs.length > 0;
  const effMetricA = hasPriceOnly ? "close" : metricA;
  const effMetricB = hasPriceOnly ? "close" : metricB;

  // Basket legs resolve to the basket's series for THAT leg's metric — the
  // weighted price index for close, a weighted member average for P/FFO etc.
  // (lib/basketMetricSeries, same numbers as the Charts tab); the basket
  // contents are part of the query key so editing a basket refetches.
  const basketLegSig = useCallback((tk: string): string => {
    if (!isBasketTicker(tk)) return tk;
    const b = baskets.find((x) => x.id === extractBasketId(tk));
    return b ? `${tk}:${b.tickers.join("|")}:${b.weighting ?? ""}` : tk;
  }, [baskets]);

  // Pairs data
  const fetchPairs = useCallback(async (mode: BarMode): Promise<PairsData> => {
      const resolveLeg = async (tk: string, metric: string) => {
        if (!isBasketTicker(tk)) return null;
        const id = extractBasketId(tk);
        const b = baskets.find((x) => x.id === id);
        if (!b) throw new Error(`Basket not found for ${tk} — it may have been deleted.`);
        if (b.tickers.length === 0) throw new Error(`Basket "${b.name}" is empty.`);
        const series = await getBasketMetricSeries(b, metric);
        if (series.length === 0) throw new Error(`No ${metric} data for basket "${b.name}".`);
        return { dates: series.map((p) => p.time), values: series.map((p) => p.value) };
      };
      const [ovA, ovB] = await Promise.all([resolveLeg(tickerA, effMetricA), resolveLeg(tickerB, effMetricB)]);
      return getPairsData(tickerA, tickerB, effMetricA, effMetricB, zWindow, betaLookback, spreadZWindow, olsResidWindow, { a: ovA, b: ovB }, null, mode);
  }, [baskets, tickerA, tickerB, effMetricA, effMetricB, zWindow, betaLookback, spreadZWindow, olsResidWindow]);
  const pairsKey = ["pairs", basketLegSig(tickerA), basketLegSig(tickerB), effMetricA, effMetricB, zWindow, betaLookback, spreadZWindow, olsResidWindow];
  // Daily rows always (Signal Analyzer, legs-vs-MA, Return Distribution); the coarse run only
  // when Stats on is W / M.
  const dailyQ = useQuery<PairsData>({ queryKey: pairsKey, queryFn: () => fetchPairs("daily"), enabled: !!tickerA && !!tickerB });
  const coarseQ = useQuery<PairsData>({
    queryKey: [...pairsKey, statsFreq],
    queryFn: () => fetchPairs(statsFreq),
    enabled: !!tickerA && !!tickerB && statsFreq !== "daily",
  });
  const pairsDaily = dailyQ.data;
  const pairsData = statsFreq === "daily" ? dailyQ.data : coarseQ.data;
  const isLoading = dailyQ.isLoading || (statsFreq !== "daily" && coarseQ.isLoading);
  const pairsError = dailyQ.error ?? (statsFreq !== "daily" ? coarseQ.error : null);

  // Swap tickers
  const handleSwap = useCallback(() => {
    setTickerA(tickerB);
    setTickerB(tickerA);
  }, [tickerA, tickerB]);

  // A pair whose last joint print is stale (shared freshness rule, the
  // stricter of the two legs' windows) has no CURRENT ratio/z/corr — the
  // stats bar shows "—" and when the data ends instead of old values.
  const freshAxis = useFreshnessAxis();
  const pairDataEnds = useMemo(() => {
    const m = maxStaleLag(metricA) <= maxStaleLag(metricB) ? metricA : metricB;
    return staleSince(pairsData?.ratio, m, freshAxis);
  }, [pairsData, metricA, metricB, freshAxis]);

  // Stats summary
  const stats = useMemo(() => {
    if (!pairsData) return null;
    const { ratio, logRatio, zScore, spreadZ, olsResidZ, correlation, percentileRank } = pairsData;
    if (ratio.length === 0) return null;

    const lastRatio = ratio[ratio.length - 1]?.value;
    const lastLogRatio = logRatio[logRatio.length - 1]?.value;
    const lastZScore = zScore[zScore.length - 1]?.value;
    const lastSpreadZ = spreadZ.length > 0 ? spreadZ[spreadZ.length - 1]?.value : undefined;
    const lastOlsResidZ = olsResidZ.length > 0 ? olsResidZ[olsResidZ.length - 1]?.value : undefined;
    const lastCorr = correlation[correlation.length - 1]?.value;
    const lastPctRank = percentileRank.length > 0 ? percentileRank[percentileRank.length - 1]?.value : undefined;

    const ratioVals = ratio.map((d) => d.value);
    const ratioMean = ratioVals.reduce((s, v) => s + v, 0) / ratioVals.length;
    const ratioStd = Math.sqrt(
      ratioVals.reduce((s, v) => s + (v - ratioMean) ** 2, 0) / ratioVals.length
    );
    const ratioMin = Math.min(...ratioVals);
    const ratioMax = Math.max(...ratioVals);

    const lastBeta = pairsData.rollingBeta.length > 0 ? pairsData.rollingBeta[pairsData.rollingBeta.length - 1]?.value : undefined;
    const lastR2 = pairsData.rollingR2.length > 0 ? pairsData.rollingR2[pairsData.rollingR2.length - 1]?.value : undefined;

    if (pairDataEnds) {
      return {
        lastRatio: undefined, lastLogRatio: undefined, lastZScore: undefined, lastSpreadZ: undefined,
        lastOlsResidZ: undefined, lastCorr: undefined, lastBeta: undefined, lastR2: undefined, lastPctRank: undefined,
        ratioMean, ratioStd, ratioMin, ratioMax,
        dataPoints: ratio.length,
        cointStats: pairsData.cointStats,
      };
    }
    return {
      lastRatio, lastLogRatio, lastZScore, lastSpreadZ, lastOlsResidZ, lastCorr,
      lastBeta, lastR2, lastPctRank,
      ratioMean, ratioStd, ratioMin, ratioMax,
      dataPoints: ratio.length,
      cointStats: pairsData.cointStats,
    };
  }, [pairsData, pairDataEnds]);

  // Export CSV
  const exportCSV = useCallback(() => {
    if (!pairsData) return;
    const { priceA, priceB, ratio, logRatio, zScore, spreadZ, olsResidZ, correlation, rollingBeta, betaAdjSpread, rollingR2, percentileRank } = pairsData;
    const dateMap = new Map<string, any>();
    const addSeries = (series: DataPoint[], key: string) => {
      for (const d of series) {
        const row = dateMap.get(d.time) || { date: d.time };
        row[key] = d.value;
        dateMap.set(d.time, row);
      }
    };
    addSeries(priceA, "priceA");
    addSeries(priceB, "priceB");
    addSeries(ratio, "ratio");
    addSeries(logRatio, "logRatio");
    addSeries(zScore, "zScore");
    addSeries(spreadZ, "spreadZ");
    addSeries(olsResidZ, "olsResidZ");
    addSeries(correlation, "correlation");
    addSeries(rollingBeta, "rollingBeta");
    addSeries(betaAdjSpread, "betaAdjSpread");
    addSeries(rollingR2, "rollingR2");
    addSeries(percentileRank, "percentileRank");

    const rows = Array.from(dateMap.values()).sort((a, b) => a.date.localeCompare(b.date));
    const header = `Date,${dispA} ${metricA},${dispB} ${metricB},Ratio,Log Ratio,Z-Score (${zWindow}${u}),Spread Z (${betaLookback}/${spreadZWindow}${u}),OLS Resid Z (${olsResidWindow}${u}),Pct Rank,Correlation (${zWindow}${u}),Rolling Beta,Beta-Adj Spread,Rolling R2`;
    const fmt = (v: number | undefined, dp: number) => v !== undefined ? v.toFixed(dp) : "";
    const lines = rows.map(
      (r) =>
        `${r.date},${fmt(r.priceA, 4)},${fmt(r.priceB, 4)},${fmt(r.ratio, 6)},${fmt(r.logRatio, 6)},${fmt(r.zScore, 4)},${fmt(r.spreadZ, 4)},${fmt(r.olsResidZ, 4)},${fmt(r.percentileRank, 2)},${fmt(r.correlation, 4)},${fmt(r.rollingBeta, 4)},${fmt(r.betaAdjSpread, 6)},${fmt(r.rollingR2, 4)}`
    );
    const csv = [header, ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pairs_${dispA}_${dispB}${statsFreq === "daily" ? "" : `_${statsFreq}`}.csv`.replace(/[^\w.-]+/g, "_");
    a.click();
    URL.revokeObjectURL(url);
  }, [pairsData, dispA, dispB, metricA, metricB, zWindow, betaLookback, spreadZWindow, olsResidWindow, statsFreq, u]);

  // Chart heights
  const priceH = 180;
  const ratioH = 160;
  const zH = 140;
  const corrH = 120;

  // Chart configs
  // Rolling-β (OOS-clean) beta-adjusted spread for the EG-Spread β toggle.
  const rollingBetaAdjSpread = useMemo(() => {
    if (!pairsData?.priceA?.length || !pairsData?.priceB?.length) return [] as DataPoint[];
    try { return computeRollingBetaAdjSpread(alignSeries(pairsData.priceA as any, pairsData.priceB as any), betaLookback) as DataPoint[]; } catch { return [] as DataPoint[]; }
  }, [pairsData, betaLookback]);

  // ── Valuation lens charts (plan X5) ──────────────────────────────────────
  // "attribution": the Attribution page's pair decomposition (lib/attribution —
  // ratio ΔlnP = ΔlnM + ΔlnE on the auto basis, FY2) as a trailing-1Y rolling
  // split; "premiumGrowth": the Premium / Discount ticker mode's A-vs-B premium
  // (%) and growth differential (pp, right scale) on the universe's default
  // valuation / growth metrics (lib/premiumDiscount). Loaded only while shown.
  const { valuationMetric: pgValMetric, growthMetric: pgGrowthMetric } = useUniverseDefaults();
  const wantAttribution = visibleChartIds.has("attribution") && !hasPriceOnly;
  const wantPremiumGrowth = visibleChartIds.has("premiumGrowth") && !hasPriceOnly;
  const legsOk = !!tickerA && !!tickerB && tickerA !== tickerB;
  const { data: attrData } = useQuery({
    queryKey: ["pairs-attribution", tickerA, tickerB],
    enabled: wantAttribution && legsOk,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const res = await loadBasisAlignedAny(`${tickerA}/${tickerB}`, "auto", "FY2", undefined, (id) => baskets.find((b) => b.id === id) as any);
      if (!res) return null;
      const path = buildRollingPath(res.aligned, 0, 252);
      return {
        basis: res.basis,
        mult: path.map((p) => ({ time: p.date, value: p.mult })),
        est: path.map((p) => ({ time: p.date, value: p.est })),
      };
    },
  });
  const { data: pgData } = useQuery({
    queryKey: ["pairs-premium-growth", tickerA, tickerB, pgValMetric, pgGrowthMetric],
    enabled: wantPremiumGrowth && legsOk,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const leg = async (t: string, m: string): Promise<{ time: string; value: number }[]> => {
        if (isBasketTicker(t)) {
          const b = baskets.find((x) => x.id === extractBasketId(t));
          return b ? getBasketMetricSeries(b, m).catch(() => []) : [];
        }
        return getMetricSeries(t, m, { slim: true }).catch(() => []);
      };
      const [aVal, bVal, aG, bG] = await Promise.all([leg(tickerA, pgValMetric), leg(tickerB, pgValMetric), leg(tickerA, pgGrowthMetric), leg(tickerB, pgGrowthMetric)]);
      const finite = (xs: any[]) => (xs as { time: string; value: number }[]).filter((p) => p && Number.isFinite(p.value));
      return {
        premium: finite(computePremiumDiff(aVal, bVal, "pct") as any[]),
        growth: finite(computePremiumDiff(aG, bG, "abs") as any[]),
      };
    },
  });

  const chartConfigs = useMemo(() => {
    if (!pairsData || pairsData.ratio.length === 0) return [];
    return [
      {
        id: "prices",
        data: pairsData.priceA,
        secondaryData: pairsData.priceB,
        title: `${dispA} vs ${dispB} — ${metricA === metricB ? metricA : metricA + " / " + metricB}`,
        secondaryLabel: `${dispA} (blue) · ${dispB} (orange)`,
        color: "#0ea5e9",
        secondaryColor: "#f59e0b",
        height: priceH,
        refLines: undefined,
      },
      {
        id: "ratio",
        data: pairsData.ratio,
        title: `Ratio (${dispA} / ${dispB})`,
        color: "#22c55e",
        height: ratioH,
      },
      {
        id: "logRatio",
        data: pairsData.logRatio,
        title: `Log Ratio — ln(${dispA} / ${dispB})`,
        color: "#a855f7",
        height: ratioH,
        refLines: [{ value: 0, color: "rgba(255,255,255,0.2)", style: LineStyle.Dashed }],
      },
      ...(wantAttribution && attrData ? [{
        id: "attribution",
        data: attrData.mult,
        secondaryData: attrData.est,
        title: `Ratio Attribution — trailing 1Y Δln(${dispA}/${dispB}): multiple (blue) vs estimates (orange) · ${attrData.basis} FY2, log-%`,
        secondaryLabel: "multiple (blue) · estimates (orange)",
        color: "#38bdf8",
        secondaryColor: "#fbbf24",
        height: zH,
        refLines: [{ value: 0, color: "rgba(255,255,255,0.15)", style: LineStyle.Dashed }],
      }] : []),
      ...(wantPremiumGrowth && pgData ? [{
        id: "premiumGrowth",
        data: pgData.premium,
        secondaryData: pgData.growth,
        title: `Premium vs Growth — ${dispA} vs ${dispB}: ${pgValMetric} premium % (blue) · ${pgGrowthMetric} diff pp (orange, right)`,
        secondaryLabel: "premium % (blue) · growth diff pp (orange)",
        color: "#38bdf8",
        secondaryColor: "#fbbf24",
        height: zH,
        refLines: [{ value: 0, color: "rgba(255,255,255,0.15)", style: LineStyle.Dashed }],
      }] : []),
      {
        id: "zscore",
        data: pairsData.zScore,
        title: `Raw Ratio Z (${zWindow}${u})`,
        color: "#0ea5e9",
        height: zH,
        refLines: [
          { value: 0, color: "rgba(255,255,255,0.15)", style: LineStyle.Dashed },
        ],
      },
      {
        id: "spreadZ",
        data: pairsData.spreadZ,
        title: `Spread Z (\u03B2=${betaLookback}${u}, z=${spreadZWindow}${u})`,
        color: "#f43f5e",
        height: zH,
        refLines: [
          { value: 0, color: "rgba(255,255,255,0.15)", style: LineStyle.Dashed },
        ],
      },
      {
        id: "olsResidZ",
        data: pairsData.olsResidZ,
        title: `OLS Residual Z (${olsResidWindow}${u})`,
        color: "#a78bfa",
        height: zH,
        refLines: [
          { value: 0, color: "rgba(255,255,255,0.15)", style: LineStyle.Dashed },
        ],
      },
      {
        id: "percentileRank",
        data: pairsData.percentileRank,
        title: `Ratio Percentile Rank (${dispA} / ${dispB})`,
        color: "#10b981",
        height: zH,
        refLines: [
          { value: 50, color: "rgba(255,255,255,0.15)", style: LineStyle.Dashed },
          { value: 25, color: "rgba(255,255,255,0.08)", style: LineStyle.Dotted },
          { value: 75, color: "rgba(255,255,255,0.08)", style: LineStyle.Dotted },
        ],
      },
      {
        id: "correlation",
        data: pairsData.correlation,
        title: `Rolling Correlation (${zWindow}${u}${statsFreq === "daily" ? "" : ` ${statsFreq} returns`})`,
        color: "#f97316",
        height: corrH,
        refLines: [
          { value: 1, color: "rgba(255,255,255,0.1)", style: LineStyle.Dotted },
          { value: 0, color: "rgba(255,255,255,0.15)", style: LineStyle.Dashed },
          { value: -1, color: "rgba(255,255,255,0.1)", style: LineStyle.Dotted },
          { value: 0.5, color: "rgba(255,255,255,0.06)", style: LineStyle.Dotted },
          { value: -0.5, color: "rgba(255,255,255,0.06)", style: LineStyle.Dotted },
        ],
      },
      {
        id: "spread",
        data: pairsData.spread,
        title: `Spread (${dispA} − ${dispB})`,
        color: "#14b8a6",
        height: ratioH,
        refLines: [{ value: 0, color: "rgba(255,255,255,0.15)", style: LineStyle.Dashed }],
      },
      {
        id: "rollingBeta",
        data: pairsData.rollingBeta,
        title: `Rolling Beta (${dispA} vs ${dispB}, ${zWindow}${u})`,
        color: "#ec4899",
        height: corrH,
        refLines: [
          { value: 1, color: "rgba(255,255,255,0.15)", style: LineStyle.Dashed },
          { value: 0, color: "rgba(255,255,255,0.1)", style: LineStyle.Dotted },
        ],
      },
      {
        id: "betaAdjSpread",
        // EG-Spread β toggle (was inert — nothing consumed egBetaMode): rolling
        // = OOS-clean β re-estimated each bar over betaLookback; insample = the
        // single full-sample β that matches the ADF test.
        data: egBetaMode === "rolling" ? rollingBetaAdjSpread : pairsData.betaAdjSpread,
        title: `Beta-Adjusted Spread (EG Residual, ${egBetaMode === "rolling" ? `rolling β ${betaLookback}` : "in-sample β"})`,
        color: "#06b6d4",
        height: ratioH,
        refLines: [{ value: 0, color: "rgba(255,255,255,0.15)", style: LineStyle.Dashed }],
      },
      {
        id: "rollingR2",
        data: pairsData.rollingR2,
        title: `Rolling R² (${zWindow}${u})`,
        color: "#8b5cf6",
        height: corrH,
        refLines: [
          { value: 1, color: "rgba(255,255,255,0.1)", style: LineStyle.Dotted },
          { value: 0.5, color: "rgba(255,255,255,0.06)", style: LineStyle.Dotted },
          { value: 0, color: "rgba(255,255,255,0.1)", style: LineStyle.Dotted },
        ],
      },
    ];
  }, [attrData, pgData, wantAttribution, wantPremiumGrowth, pgValMetric, pgGrowthMetric, pairsData, dispA, dispB, metricA, metricB, zWindow, betaLookback, spreadZWindow, olsResidWindow, egBetaMode, rollingBetaAdjSpread, u, statsFreq]);

  return (
    <div className="flex flex-col h-full bg-background" data-testid="pairs-page">
      {/* Controls */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-border bg-card flex-wrap">
        <span className="text-xs font-semibold text-muted-foreground">A</span>
        <TickerPicker value={tickerA} onChange={setTickerA} tickers={tickers || []} baskets={baskets} testId="pairs-ticker-a" onPair={(a, b) => { setTickerA(a); setTickerB(b); }} />

        <Button variant="ghost" size="sm" className="h-7 w-7 p-0"
          onClick={handleSwap} data-testid="pairs-swap" title="Swap tickers">
          <ArrowRightLeft className="w-3.5 h-3.5" />
        </Button>

        <span className="text-xs font-semibold text-muted-foreground">B</span>
        <TickerPicker value={tickerB} onChange={setTickerB} tickers={tickers || []} baskets={baskets} testId="pairs-ticker-b" onPair={(a, b) => { setTickerA(a); setTickerB(b); }} />
        {/* A basket leg on a reported metric: how many members actually back it (the others drop out of the average) */}
        {([["a", tickerA, metricA], ["b", tickerB, metricB]] as const).map(([leg, tk, m]) => {
          if (!isBasketTicker(tk) || !pairsData) return null;
          const cov = basketMetricCoverage(extractBasketId(tk) ?? "", m);
          if (!cov || cov.missing.length === 0) return null;
          return (
            <span key={leg} className="text-[10px] font-mono px-1 rounded bg-amber-500/15 text-amber-800 dark:text-amber-400" title={`${m}: ${cov.covered.length} of ${cov.covered.length + cov.missing.length} members have it — missing ${cov.missing.join(", ")}`} data-testid={`pairs-basket-coverage-${leg}`}>
              {leg.toUpperCase()} {cov.covered.length}/{cov.covered.length + cov.missing.length} members
            </span>
          );
        })}

        <div className="h-5 w-px bg-border mx-1" />

        {/* Basket quick presets */}
        {baskets.length >= 2 && (
          <BasketQuickPresets
            baskets={baskets}
            onPick={(aId, bId) => {
              setTickerA(`BASKET:${aId}`);
              setTickerB(`BASKET:${bId}`);
            }}
          />
        )}

        {baskets.length >= 2 && <div className="h-5 w-px bg-border mx-1" />}

        {/* Template presets */}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 px-2 text-[10px] gap-1" data-testid="pairs-template-btn">
              <ListFilter className="w-3 h-3" />
              Templates
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[240px] p-0" align="start">
            <div className="px-3 py-2 border-b border-border">
              <span className="text-[11px] font-semibold">Metric Presets</span>
            </div>
            <div className="py-1 max-h-[300px] overflow-y-auto">
              {PAIRS_TEMPLATES.map((tpl, i) => {
                const isActive = metricA === tpl.metricA && metricB === tpl.metricB;
                return (
                  <button
                    key={i}
                    className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-[11px] hover:bg-accent/50 transition-colors ${
                      isActive ? "bg-accent/30 text-foreground font-medium" : "text-muted-foreground"
                    }`}
                    onClick={() => {
                      setMetricA(tpl.metricA);
                      setMetricB(tpl.metricB);
                    }}
                    data-testid={`pairs-template-${i}`}
                  >
                    {isActive && <Check className="w-3 h-3 text-primary flex-shrink-0" />}
                    {!isActive && <div className="w-3 flex-shrink-0" />}
                    <span className="font-mono">{tpl.label}</span>
                  </button>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>

        <div className="h-5 w-px bg-border mx-0.5" />

        <span className="text-xs font-semibold text-muted-foreground">Metric A</span>
        <MetricPicker value={metricA} onChange={setMetricA} testId="pairs-metric-a" symbols={[tickerA]} triggerClassName={LEG_METRIC_TRIGGER} />

        <span className="text-xs font-semibold text-muted-foreground">Metric B</span>
        <MetricPicker value={metricB} onChange={setMetricB} testId="pairs-metric-b" symbols={[tickerB]} triggerClassName={LEG_METRIC_TRIGGER} />
        <ValuationAsOfChip metrics={[metricA, metricB]} tickers={[tickerA, tickerB]} testId="pairs-asof-chip" />

        <div className="h-5 w-px bg-border mx-1" />

        <span className="text-xs font-semibold text-muted-foreground" title="Bar size the pair statistics run on: z, β, correlation, spread-z, OLS-z, percentile rank and cointegration recompute on daily, weekly or monthly closes (each period's last joint close; the current period's bar is its latest day). Every window counts these bars. The Signal Analyzer and legs-vs-MA strip stay daily.">Stats on</span>
        <div className="flex items-center gap-0.5">
          {(["daily", "weekly", "monthly"] as const).map((f) => (
            <Button key={f} variant={statsFreq === f ? "default" : "ghost"} size="sm" className="h-6 px-2 text-[10px]"
              onClick={() => setStatsFreq(f)} data-testid={`pairs-stats-freq-${f}`}>
              {f === "daily" ? "D" : f === "weekly" ? "W" : "M"}
            </Button>
          ))}
        </div>

        <div className="h-5 w-px bg-border mx-1" />

        <span className="text-xs font-semibold text-muted-foreground">Raw Z</span>
        <div className="flex items-center gap-0.5">
          {LOOKBACK_OPTIONS.map((opt) => (
            <Button key={opt.value}
              variant={zWindow === opt.value ? "default" : "ghost"}
              size="sm" className="h-6 px-2 text-[10px]"
              onClick={() => setZWindow(opt.value)} data-testid={`pairs-z-${opt.value}`}>
              {`${opt.value}${u}`}
            </Button>
          ))}
          <Input
            type="number" min={2} max={1000} step={1}
            value={zWindow}
            onChange={(e) => {
              const v = parseInt(e.target.value);
              if (!isNaN(v) && v >= 2) setZWindow(v);
            }}
            className="h-6 w-[52px] text-[10px] font-mono px-1.5 text-center"
            data-testid="pairs-z-custom"
          />
        </div>

        <div className="h-5 w-px bg-border mx-1" />

        <span className="text-xs font-semibold text-muted-foreground">Bands</span>
        <div className="flex items-center gap-0.5">
          <Button
            variant={bandsMode === "static" ? "default" : "ghost"}
            size="sm"
            className="h-6 px-2 text-[10px]"
            onClick={() => setBandsMode("static")}
            data-testid="pairs-bands-static"
          >
            Static
          </Button>
          <Button
            variant={bandsMode === "expanding" ? "default" : "ghost"}
            size="sm"
            className="h-6 px-2 text-[10px]"
            onClick={() => setBandsMode("expanding")}
            data-testid="pairs-bands-expanding"
          >
            Expanding
          </Button>
        </div>

        <div className="h-5 w-px bg-border mx-1" />

        <span className="text-xs font-semibold text-muted-foreground" title="Beta-Adjusted Spread chart β mode">EG-Spread β</span>
        <div className="flex items-center gap-0.5">
          <Button
            variant={egBetaMode === "rolling" ? "default" : "ghost"}
            size="sm"
            className="h-6 px-2 text-[10px]"
            onClick={() => setEgBetaMode("rolling")}
            data-testid="pairs-eg-rolling"
            title="Rolling-window β (OOS-clean): β estimated using only past data at each bar. Eliminates look-ahead bias in the visualized spread."
          >
            Rolling
          </Button>
          <Button
            variant={egBetaMode === "insample" ? "default" : "ghost"}
            size="sm"
            className="h-6 px-2 text-[10px]"
            onClick={() => setEgBetaMode("insample")}
            data-testid="pairs-eg-insample"
            title="Full-sample β (in-sample): matches the ADF cointegration test exactly, but the chart shows residuals computed from β that uses future data."
          >
            In-sample
          </Button>
        </div>

        <div className="h-5 w-px bg-border mx-1" />

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-6 px-2 text-[10px] gap-1" data-testid="pairs-z-models-btn">
              Z-Models
              <ChevronsUpDown className="w-2.5 h-2.5 opacity-60" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[260px] p-3 space-y-3" align="start">
            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-foreground">Spread Z (dual-window)</div>
              <div className="flex items-center gap-2">
                <Label className="text-[10px] text-muted-foreground w-[50px] flex-shrink-0">{"\u03B2 lookback"}</Label>
                <Input
                  type="number" min={5} max={500} step={1}
                  value={betaLookback}
                  onChange={(e) => setBetaLookback(Math.max(5, parseInt(e.target.value) || 52))}
                  className="h-6 text-[10px] w-[60px] font-mono"
                  data-testid="pairs-beta-lookback"
                />
                <span className="text-[9px] text-muted-foreground">{unitWord}</span>
              </div>
              <div className="flex items-center gap-2">
                <Label className="text-[10px] text-muted-foreground w-[50px] flex-shrink-0">Z window</Label>
                <Input
                  type="number" min={2} max={200} step={1}
                  value={spreadZWindow}
                  onChange={(e) => setSpreadZWindow(Math.max(2, parseInt(e.target.value) || 8))}
                  className="h-6 text-[10px] w-[60px] font-mono"
                  data-testid="pairs-spread-z-window"
                />
                <span className="text-[9px] text-muted-foreground">{unitWord}</span>
              </div>
            </div>
            <div className="border-t border-border pt-2 space-y-2">
              <div className="text-[11px] font-semibold text-foreground">OLS Residual Z</div>
              <div className="flex items-center gap-2">
                <Label className="text-[10px] text-muted-foreground w-[50px] flex-shrink-0">Window</Label>
                <Input
                  type="number" min={5} max={500} step={1}
                  value={olsResidWindow}
                  onChange={(e) => setOlsResidWindow(Math.max(5, parseInt(e.target.value) || 52))}
                  className="h-6 text-[10px] w-[60px] font-mono"
                  data-testid="pairs-ols-resid-window"
                />
                <span className="text-[9px] text-muted-foreground">{unitWord}</span>
              </div>
            </div>
            <div className="border-t border-border pt-2 space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-[11px] font-semibold text-foreground">Extra OLS Z Plots</div>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-5 px-1.5 text-[9px] gap-1"
                  onClick={() => {
                    const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
                    setExtraOlsZPlots((prev) => [...prev, { id, metricA: "P/FFO FY2", metricB: "P/FFO FY2" }]);
                  }}
                  data-testid="pairs-add-extra-olsz"
                >
                  <Plus className="w-2.5 h-2.5" />
                  Add
                </Button>
              </div>
              {extraOlsZPlots.length === 0 ? (
                <div className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 leading-tight">
                  Add additional OLS Residual Z plots with different metric pairs (e.g., P/FFO FY2, EV/EBITDA, FFO Yield).
                </div>
              ) : (
                <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
                  {extraOlsZPlots.map((row, u) => (
                    <div key={row.id} className="flex items-center gap-1" data-testid={`pairs-extra-olsz-row-${u}`}>
                      <span className="text-[9px] text-muted-foreground w-[10px]">{u + 1}</span>
                      <MetricPicker
                        value={row.metricA}
                        onChange={(v) =>
                          setExtraOlsZPlots((prev) => prev.map((p) => (p.id === row.id ? { ...p, metricA: v } : p)))
                        }
                        testId={`pairs-extra-olsz-${u}-a`}
                        symbols={[tickerA]}
                        triggerClassName={LEG_METRIC_TRIGGER}
                      />
                      <span className="text-[9px] text-muted-foreground">/</span>
                      <MetricPicker
                        value={row.metricB}
                        onChange={(v) =>
                          setExtraOlsZPlots((prev) => prev.map((p) => (p.id === row.id ? { ...p, metricB: v } : p)))
                        }
                        testId={`pairs-extra-olsz-${u}-b`}
                        symbols={[tickerB]}
                        triggerClassName={LEG_METRIC_TRIGGER}
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-5 w-5 p-0 text-muted-foreground hover:text-red-400 flex-shrink-0"
                        onClick={() => setExtraOlsZPlots((prev) => prev.filter((p) => p.id !== row.id))}
                        title="Remove"
                        data-testid={`pairs-extra-olsz-${u}-remove`}
                      >
                        <X className="w-2.5 h-2.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 leading-tight">
              Spread Z: log(A) - {"\u03B2"}*log(B), {"\u03B2"} from rolling OLS, then z-scored.<br />
              OLS Resid Z: residual from rolling OLS with intercept, then z = resid / {"\u03C3"}.
            </div>
          </PopoverContent>
        </Popover>

        <div className="flex-1" />

        {stats && (
          <span className="text-[10px] text-muted-foreground font-mono">
            {pairsData?.ratio.length ?? 0} pts
          </span>
        )}

        {/* Chart picker */}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="h-6 px-2 text-[10px] gap-1" data-testid="pairs-chart-picker-btn">
              <LayoutGrid className="w-3 h-3" />
              Charts ({visibleChartIds.size})
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[220px] p-0" align="end">
            <div className="px-3 py-2 border-b border-border flex items-center justify-between">
              <span className="text-[11px] font-semibold">Visible Charts</span>
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" className="h-5 px-1.5 text-[9px]"
                  onClick={() => setVisibleChartIds(new Set(CHART_DEFS.map(d => d.id)))}
                  data-testid="pairs-chart-picker-all"
                >All</Button>
                <Button variant="ghost" size="sm" className="h-5 px-1.5 text-[9px]"
                  onClick={() => setVisibleChartIds(new Set(DEFAULT_VISIBLE_CHARTS))}
                  data-testid="pairs-chart-picker-reset"
                >Reset</Button>
              </div>
            </div>
            <div className="py-1">
              {["Core", "Z-Scores", "Stats", ...(hasPriceOnly ? [] : ["Valuation"])].map(group => (
                <div key={group}>
                  <div className="px-3 pt-1.5 pb-0.5 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">{group}</div>
                  {CHART_DEFS.filter(d => d.group === group).map(def => (
                    <label key={def.id} className="flex items-center gap-2 px-3 py-1 hover:bg-accent/50 cursor-pointer">
                      <Checkbox
                        checked={visibleChartIds.has(def.id)}
                        onCheckedChange={(checked) => {
                          setVisibleChartIds(prev => {
                            const next = new Set(prev);
                            if (checked) next.add(def.id);
                            else next.delete(def.id);
                            return next;
                          });
                        }}
                        className="h-3.5 w-3.5"
                        data-testid={`pairs-chart-toggle-${def.id}`}
                      />
                      <span className="text-[11px]">{def.label}</span>
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </PopoverContent>
        </Popover>

        <GridLayoutPicker
          value={pairsLayout}
          onChange={setPairsLayout}
          testId="pairs-grid-picker"
        />

        <div className="h-5 w-px bg-border mx-0.5" />

        <Button
          variant={showIndicators ? "default" : "ghost"}
          size="sm" className="h-7 gap-1 text-xs"
          onClick={() => setShowIndicators(!showIndicators)}
          data-testid="pairs-indicators-toggle"
        >
          <TrendingUp className="w-3 h-3" />
          Indicators
        </Button>

        {/* As-of anchor (Charts-tab "As-of Anchor" tool parity): click a bar on a
            chart to anchor its Fractal Trendlines (auto-enabled) and, when on,
            Trendlines v2 at that date. */}
        <Button
          variant={anchorPick ? "default" : "ghost"}
          size="sm" className="h-7 gap-1 text-xs"
          onClick={() => setAnchorPick((v) => !v)}
          title="As-of anchor: click a bar on a chart to replay its Fractal Trendlines and Trendlines v2 as of that date (clear the date in the Indicators panel or press Latest to go live)."
          data-testid="pairs-asof-anchor"
        >
          <Anchor className="w-3 h-3" />
          {anchorPick ? "click a bar…" : "As-of anchor"}
        </Button>

        {/* Axis labels + current-value lines (Charts parity — global pref) */}
        <Button
          variant="ghost" size="sm"
          className={`h-7 gap-1 text-xs ${pageChrome.axisLabels === false ? "text-muted-foreground dark:text-muted-foreground/85" : pageChrome.axisLabels === "hover" ? "text-primary" : ""}`}
          onClick={() => setPageChrome({ axisLabels: cycleLabelsMode(pageChrome.axisLabels) })}
          title={labelsModeTitle(pageChrome.axisLabels)}
          data-testid="pairs-toggle-axis-labels"
          data-mode={pageChrome.axisLabels === false ? "off" : pageChrome.axisLabels === "hover" ? "hover" : "on"}
        >
          {labelsModeLabel(pageChrome.axisLabels)}
        </Button>
        <Button
          variant="ghost" size="sm"
          className={`h-7 gap-1 text-xs ${pageChrome.priceLines === false ? "text-muted-foreground dark:text-muted-foreground/85" : pageChrome.priceLines === "hover" ? "text-primary" : ""}`}
          onClick={() => setPageChrome({ priceLines: cycleLabelsMode(pageChrome.priceLines) })}
          title={priceLinesModeTitle(pageChrome.priceLines)}
          data-testid="pairs-toggle-price-lines"
          data-mode={chromeModeName(pageChrome.priceLines)}
        >
          {priceLinesModeLabel(pageChrome.priceLines)}
        </Button>

        <Button variant="outline" size="sm" className="h-7 gap-1 text-xs"
          onClick={exportCSV} data-testid="pairs-csv">
          <Download className="w-3 h-3" />
          CSV
        </Button>

        {/* Hand-off: remap the Charts tab's current layout onto this pair. */}
        <Button variant="outline" size="sm" className="h-7 gap-1 text-xs"
          onClick={() => {
            try { sessionStorage.setItem("reit-viz:pair-remap-to-charts", `${tickerA}/${tickerB}`); } catch {}
            window.location.hash = "#/";
          }}
          title={`Open ${tickerA}/${tickerB} on the Charts tab — keeps your Charts layout, remaps every pane to the ratio`}
          data-testid="pairs-open-in-charts">
          <TrendingUp className="w-3 h-3" />
          Open in Charts
        </Button>

        <div className="h-5 w-px bg-border mx-0.5" />

        <GridProminenceToggle />
      </div>

      {/* Stats bar */}
      {stats && (
        <div className="flex items-center gap-4 px-4 py-1.5 border-b border-border/50 bg-card/30 flex-wrap">
          {pairDataEnds && (
            <span
              className="text-[11px] font-mono text-amber-400"
              title="The pair's last joint data point is too old to count as current — values below are blank; the charts keep the history."
              data-testid="pairs-stale"
            >
              No current data · ends {pairDataEnds}
            </span>
          )}
          <StatChip id="ratio" label={PS.ratioNow} hint={PSH.ratioNow()} value={stats.lastRatio?.toFixed(4)} />
          <StatChip id="log-ratio" label={PS.logRatioNow} hint={PSH.logRatioNow()} value={stats.lastLogRatio?.toFixed(4)} />
          <StatChip
            id="z-log"
            label={PS.z("logRatio", `${zWindow}${u}`)}
            hint={PSH.z("logRatio", `${zWindow} ${unitWord}`)}
            value={stats.lastZScore?.toFixed(3)}
            highlight={
              stats.lastZScore !== undefined
                ? Math.abs(stats.lastZScore) > 2 ? "red"
                : Math.abs(stats.lastZScore) > 1 ? "yellow"
                : "green"
                : undefined
            }
          />
          <StatChip
            id="z-spread"
            label={PS.z("hedgedSpread", `${spreadZWindow}${u}`)}
            hint={{ ...PSH.z("hedgedSpread", `${spreadZWindow} ${unitWord}`), note: `β from a ${betaLookback}-${unitWord.slice(0, -1)} rolling regression of ln A on ln B.` }}
            value={stats.lastSpreadZ?.toFixed(3)}
            highlight={
              stats.lastSpreadZ !== undefined
                ? Math.abs(stats.lastSpreadZ) > 2 ? "red"
                : Math.abs(stats.lastSpreadZ) > 1 ? "yellow"
                : "green"
                : undefined
            }
          />
          <StatChip
            id="z-ols"
            label={PS.z("olsResid", `${olsResidWindow}${u}`)}
            hint={PSH.z("olsResid", `${olsResidWindow} ${unitWord}`)}
            value={stats.lastOlsResidZ?.toFixed(3)}
            highlight={
              stats.lastOlsResidZ !== undefined
                ? Math.abs(stats.lastOlsResidZ) > 2 ? "red"
                : Math.abs(stats.lastOlsResidZ) > 1 ? "yellow"
                : "green"
                : undefined
            }
          />
          <StatChip
            id="ratio-pctile"
            label={PS.ratioPctile}
            hint={PSH.ratioPctile()}
            value={stats.lastPctRank !== undefined ? `${stats.lastPctRank.toFixed(1)}%` : undefined}
            highlight={
              stats.lastPctRank !== undefined
                ? stats.lastPctRank > 90 || stats.lastPctRank < 10 ? "red"
                : stats.lastPctRank > 75 || stats.lastPctRank < 25 ? "yellow"
                : "green"
                : undefined
            }
          />
          <StatChip id="corr" label={PS.corr(`${zWindow}${u}`)} hint={PSH.corr(`${zWindow} ${unitWord}`)} value={stats.lastCorr?.toFixed(3)} />
          <div className="h-4 w-px bg-border" />
          <StatChip id="ratio-avg" label={PS.avgRatio()} hint={PSH.avgRatio()} value={stats.ratioMean?.toFixed(4)} />
          <StatChip id="ratio-sd" label={PS.ratioSd()} hint={PSH.ratioSd()} value={stats.ratioStd?.toFixed(4)} />
          <StatChip id="ratio-range" label={PS.ratioRange} hint={PSH.ratioRange()} value={`${stats.ratioMin?.toFixed(3)} – ${stats.ratioMax?.toFixed(3)}`} />
          <div className="h-4 w-px bg-border" />
          <StatChip id="beta" label={PS.beta(`${zWindow}${u}`)} hint={PSH.beta(`${zWindow} ${unitWord}`)} value={stats.lastBeta?.toFixed(3)} />
          <StatChip id="r2" label={PS.r2(`${zWindow}${u}`)} hint={PSH.r2(`${zWindow} ${unitWord}`)} value={stats.lastR2?.toFixed(3)} />
          {stats.cointStats && (
            <>
              <div className="h-4 w-px bg-border" />
              <StatChip id="adf" label={PS.adf} hint={PSH.adf()} value={stats.cointStats.adfStat.toFixed(3)} />
              <StatChip
                id="coint-p"
                label={PS.cointP}
                hint={PSH.cointP()}
                value={stats.cointStats.pValue < 0.01 ? "<0.01" : stats.cointStats.pValue.toFixed(3)}
                highlight={stats.cointStats.pValue < 0.05 ? "green" : stats.cointStats.pValue < 0.10 ? "yellow" : "red"}
              />
              <StatChip id="hedge" label={PS.hedgeRatio} hint={PSH.hedgeRatio()} value={stats.cointStats.hedgeRatio.toFixed(3)} />
              <StatChip id="half-life" label={PS.halfLife(statsFreq === "daily" ? "days" : "bars")} hint={PSH.halfLife(statsFreq === "daily" ? "days" : "bars", `AR(1) fit on the full-history regression residual of ln A on ln B, in ${unitWord} (Stats on). N/A = not mean-reverting.`)} value={stats.cointStats.halfLife > 0 && stats.cointStats.halfLife < 9999 ? `${stats.cointStats.halfLife.toFixed(1)}${u}` : "N/A"} />
            </>
          )}
          {/* Crosshair values now render inside each plot (per-chart readout),
              matching the Charts tab — the merged top-strip readout is gone. */}
        </div>
      )}

      {/* Legs vs MA: each leg and the ratio against their own MA + distance percentile */}
      {pairsDaily && (
        <PairMaStrip
          labelA={dispA}
          labelB={dispB}
          a={pairsDaily.priceA}
          b={pairsDaily.priceB}
          cfg={pairMaCfg}
          onCfg={setPairMaCfg}
          testid="pairs-ma-strip"
          className="px-4 py-1 border-b border-border/50 bg-card/20"
        />
      )}

      {/* Charts + indicators panel */}
      <div className="flex flex-1 overflow-hidden relative min-h-0">
        {(() => {
          // Filter chartConfigs by visibleChartIds
          const enabledCharts = chartConfigs.filter(c => visibleChartIds.has(c.id));
          const visibleCharts = maximizedChart
            ? enabledCharts.filter(c => c.id === maximizedChart)
            : enabledCharts;
          const isMaxMode = maximizedChart !== null;
          const showOlsScatter = visibleChartIds.has("olsScatter") && (maximizedChart === null || maximizedChart === "olsScatter");
          const showResidence = visibleChartIds.has("residence") && (maximizedChart === null || maximizedChart === "residence");
          const showSignalAnalyzer = visibleChartIds.has("signalAnalyzer") && (maximizedChart === null || maximizedChart === "signalAnalyzer");
          const showReturnDist = visibleChartIds.has("returnDist") && (maximizedChart === null || maximizedChart === "returnDist");
          const visibleExtraOlsZ = extraOlsZPlots.filter(
            (row) => maximizedChart === null || maximizedChart === `olsResidZ_extra_${row.id}`,
          );
          const totalItems = visibleCharts.length + (showOlsScatter ? 1 : 0) + (showResidence ? 1 : 0) + (showSignalAnalyzer ? 1 : 0) + (showReturnDist ? 1 : 0) + visibleExtraOlsZ.length;
          // In maximized mode, fill the entire container
          // Otherwise use a scrollable grid with minimum chart heights
          const containerStyle: React.CSSProperties = isMaxMode
            ? { display: "grid", gridTemplateColumns: "1fr", gridTemplateRows: "1fr" }
            : (() => {
                const base = gridContainerStyle(pairsLayout, totalItems);
                // Override rows: use minmax(200px, 1fr) so charts have a minimum height
                // and the grid can exceed container height, enabling scrolling
                const { cols } = parseGrid(pairsLayout);
                const actualRows = Math.ceil(totalItems / cols);
                return {
                  ...base,
                  gridTemplateRows: `repeat(${actualRows}, 1fr)`,
                };
              })();
          return (
            <div
              ref={chartScrollRef}
              className="flex-1 min-h-0 overflow-hidden"
              style={containerStyle}
            >
              {isLoading ? (
                <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
                  Loading pairs data...
                </div>
              ) : pairsError ? (
                <div className="flex items-center justify-center h-full text-rose-400 text-sm px-6 text-center" data-testid="pairs-error">
                  {(pairsError as Error)?.message || "Failed to load pairs data"}
                </div>
              ) : chartConfigs.length === 0 ? (
                <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
                  Select two tickers to analyze their spread relationship
                </div>
              ) : (
                <>
                  {visibleCharts.map((c) => (
                    <MiniChart
                      key={c.id}
                      id={c.id}
                      nativeBars={statsFreq}
                      data={c.data}
                      title={c.title}
                      color={c.color}
                      height={c.height}
                      useFlexHeight={true}
                      refLines={c.refLines}
                      secondaryData={(c as any).secondaryData}
                      secondaryColor={(c as any).secondaryColor}
                      secondaryLabel={(c as any).secondaryLabel}
                      activeIndicators={indicatorsMap[c.id] || EMPTY_INDICATORS}
                      onMaximize={setMaximizedChart}
                      isMaximized={maximizedChart === c.id}
                      onRegisterChart={registerChart}
                      onUnregisterChart={unregisterChart}
                      onRegisterSeries={registerSeries}
                      onCrosshairMove={handlePairsCrosshairMove}
                      onChangeIndicators={(i) => setIndicatorsMap(prev => ({ ...prev, [c.id]: i }))}
                      freq={chartFreqs[c.id] ?? "chart"}
                      onFreqChange={(f) => setChartFreqs(prev => ({ ...prev, [c.id]: f }))}
                      anchorPickActive={anchorPick}
                      onAnchorPick={(date) => handleAnchorPick(c.id, date)}
                    />
                  ))}
                  {/* OLS Scatter chart */}
                  {pairsData && showOlsScatter && (
                    <OlsScatterChart
                      priceA={pairsData.priceA}
                      priceB={pairsData.priceB}
                      tickerA={dispA}
                      tickerB={dispB}
                      isMaximized={maximizedChart === "olsScatter"}
                      onMaximize={setMaximizedChart}
                    />
                  )}
                  {/* % Residence Days panel */}
                  {pairsData && showResidence && (
                    <PairResidenceChart
                      zScore={pairsData.zScore}
                      percentileRank={pairsData.percentileRank}
                      tickerA={dispA}
                      tickerB={dispB}
                      zWindow={zWindow}
                      unit={u}
                      isMaximized={maximizedChart === "residence"}
                      onMaximize={setMaximizedChart}
                    />
                  )}
                  {/* Predictive Signals chart */}
                  {pairsDaily && showSignalAnalyzer && (
                    <SignalAnalyzerChart
                      priceA={pairsDaily.priceA}
                      priceB={pairsDaily.priceB}
                      tickerA={dispA}
                      tickerB={dispB}
                      metricA={metricA}
                      metricB={metricB}
                      isMaximized={maximizedChart === "signalAnalyzer"}
                      onMaximize={setMaximizedChart}
                    />
                  )}
                  {/* Return distribution of the ratio's daily log-returns (the retired Distributions page's pair card) */}
                  {pairsDaily && showReturnDist && (
                    <PairReturnDistTile
                      ratio={pairsDaily.ratio}
                      initialBars={statsFreq}
                      tickerA={dispA}
                      tickerB={dispB}
                      isMaximized={maximizedChart === "returnDist"}
                      onMaximize={setMaximizedChart}
                    />
                  )}
                  {/* Extra OLS Residual Z plots */}
                  {visibleExtraOlsZ.map((row) => {
                    const extraId = `olsResidZ_extra_${row.id}`;
                    return (
                      <ExtraOlsZChart
                        key={row.id}
                        row={row}
                        tickerA={tickerA}
                        tickerB={tickerB}
                        zWindow={zWindow}
                        betaLookback={betaLookback}
                        spreadZWindow={spreadZWindow}
                        olsResidWindow={olsResidWindow}
                        bandsMode={bandsMode}
                        height={zH}
                        isMaximized={maximizedChart === extraId}
                        onMaximize={setMaximizedChart}
                        onRegisterChart={registerChart}
                        onUnregisterChart={unregisterChart}
                        onRegisterSeries={registerSeries}
                        onCrosshairMove={handlePairsCrosshairMove}
                        onRemove={() => setExtraOlsZPlots((prev) => prev.filter((p) => p.id !== row.id))}
                        indicatorsForChart={indicatorsMap[extraId] || EMPTY_INDICATORS}
                        anchorPickActive={anchorPick}
                        onAnchorPick={(date) => handleAnchorPick(extraId, date)}
                        onChangeIndicators={(i) => setIndicatorsMap(prev => ({ ...prev, [extraId]: i }))}
                        freq={chartFreqs[extraId] ?? "chart"}
                        onFreqChange={(f) => setChartFreqs(prev => ({ ...prev, [extraId]: f }))}
                        statsFreq={statsFreq}
                      />
                    );
                  })}
                </>
              )}
            </div>
          );
        })()}

        {showIndicators && (() => {
          // Only offer charts that are actually on screen (visibility picker +
          // user-added OLS plots) — hidden charts can't show indicators anyway.
          const panelCharts = [
            ...chartConfigs.filter(c => visibleChartIds.has(c.id)).map(c => ({ id: c.id, title: c.title })),
            ...extraOlsZPlots.map(r => ({
              id: `olsResidZ_extra_${r.id}`,
              title: `OLS Residual Z — ${r.metricA === r.metricB ? r.metricA : `${r.metricA} / ${r.metricB}`}`,
            })),
          ];
          const effectiveChartId = panelCharts.some(c => c.id === indicatorChartId)
            ? indicatorChartId
            : (panelCharts[0]?.id ?? indicatorChartId);
          return (
          <IndicatorsPanel
            panes={panelCharts.map(c => ({ id: c.id, label: c.title }))}
            indicatorsMap={indicatorsMap}
            activePaneId={effectiveChartId}
            onSelectPane={setIndicatorChartId}
            onChangeIndicators={(chartId, indicators) =>
              setIndicatorsMap(prev => ({ ...prev, [chartId]: indicators }))
            }
            onApplyToAllPanes={(indicators) =>
              // Single atomic write; deep-clone per chart (see cloneIndicators).
              setIndicatorsMap(prev => {
                const next = { ...prev };
                for (const c of panelCharts) next[c.id] = cloneIndicators(indicators);
                return next;
              })
            }
            onCopyIndicatorToPane={(defId, srcId, target) =>
              // Same semantics as ChartArea: merge ONE indicator's full
              // instance list into the target chart(s) atomically.
              setIndicatorsMap(prev => {
                const src = getInstances(prev[srcId] || {}, defId);
                if (!src.length) return prev;
                const ids = target === "all" ? panelCharts.filter(c => c.id !== srcId).map(c => c.id) : [target];
                const next = { ...prev };
                for (const id of ids) {
                  next[id] = setInstances(next[id] || {}, defId, JSON.parse(JSON.stringify(src)));
                }
                return next;
              })
            }
            onClose={() => setShowIndicators(false)}
            frequency={(() => {
              // "chart" = the bars the stats run on; a display chip only coarsens.
              const f = pairPanelFrequency(chartFreqs[effectiveChartId]);
              return f === "monthly" || statsFreq === "daily" || (f === "weekly" && statsFreq === "weekly") ? f : statsFreq;
            })()}
            chipsOpts={{ regPrefix: true, haAsOverlay: true }}
            extraSections={
              <PairsHiddenSubPanes
                ind={indicatorsMap[effectiveChartId] || {}}
                onChange={(i) => setIndicatorsMap(prev => ({ ...prev, [effectiveChartId]: i }))}
              />
            }
          />
          );
        })()}
      </div>
    </div>
  );
}

// Basket quick presets: every basket-vs-basket pair, filterable, in a large popover
function BasketQuickPresets({
  baskets,
  onPick,
}: {
  baskets: Basket[];
  onPick: (aId: string, bId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const pairs = useMemo(() => {
    const out: { a: Basket; b: Basket }[] = [];
    baskets.forEach((a, u) => {
      baskets.slice(u + 1).forEach((b) => out.push({ a, b }));
    });
    const q = filter.trim().toLowerCase();
    if (!q) return out;
    return out.filter(
      ({ a, b }) => a.name.toLowerCase().includes(q) || b.name.toLowerCase().includes(q)
    );
  }, [baskets, filter]);
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setFilter("");
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 px-3 text-xs gap-1.5" data-testid="pairs-basket-presets-btn">
          <Star className="w-3.5 h-3.5 text-amber-400" />
          Quick Pairs
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[400px] p-0" align="start">
        <div className="px-3 py-2 border-b border-border flex items-center justify-between">
          <span className="text-xs font-semibold">Basket Quick Presets</span>
          <span className="text-[10px] text-muted-foreground">{pairs.length} pairs</span>
        </div>
        <div className="px-2 py-1.5 border-b border-border/50">
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter baskets..."
            className="h-7 text-xs"
            data-testid="pairs-basket-presets-filter"
          />
        </div>
        <div className="py-1 max-h-[60vh] overflow-y-auto">
          {pairs.length === 0 && (
            <div className="px-3 py-3 text-xs text-muted-foreground">No matching pairs.</div>
          )}
          {pairs.map(({ a, b }) => (
            <button
              key={`${a.id}_${b.id}`}
              className="w-full flex items-center gap-2 px-3 py-2 text-left text-xs hover:bg-accent/50 transition-colors text-muted-foreground"
              onClick={() => {
                onPick(a.id, b.id);
                setOpen(false);
              }}
              data-testid={`pair-spec-a-basket-${a.id}`}
            >
              <Star className="w-3.5 h-3.5 flex-shrink-0 text-amber-400" />
              <span className="font-mono text-foreground text-left min-w-0 [overflow-wrap:anywhere]">{a.name}</span>
              <span className="text-muted-foreground flex-shrink-0">/</span>
              <span className="font-mono text-foreground text-left min-w-0 [overflow-wrap:anywhere]">{b.name}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

// Ticker picker with searchable combobox
function TickerPicker({
  value,
  onChange,
  onPair,
  tickers,
  baskets = [],
  testId,
}: {
  value: string;
  onChange: (v: string) => void;
  /** Typed "A/B" sets BOTH legs at once (each leg a ticker or a basket by name). */
  onPair?: (a: string, b: string) => void;
  tickers: TickerMeta[];
  baskets?: Basket[];
  testId: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [pool, setPool] = useState<ScopeSource>("workbook");
  // Same six-level classification chips as the Charts-tab ticker carousel.
  const { classFilters, setClassFilters, classOptions, filtered: filteredTickers, anyActive } =
    useTickerClassFilter(tickers);
  // Your own baskets are always listed; auto baskets (one per classification
  // value — dozens) sit behind a toggle so the ticker list stays reachable
  // without scrolling. Expansion is remembered across sessions.
  const [basketsOpen, setBasketsOpen] = useState<boolean>(() => {
    try { return localStorage.getItem("reit-viz:pairs-picker-baskets-open") === "1"; } catch { return false; }
  });
  useExpandedSync("pairs-picker-baskets", basketsOpen, setBasketsOpen);
  const toggleBaskets = () => {
    setBasketsOpen((v) => {
      try { localStorage.setItem("reit-viz:pairs-picker-baskets-open", v ? "0" : "1"); } catch {}
      return !v;
    });
  };
  const isBasket = value.startsWith("BASKET:");
  const basketId = isBasket ? value.slice(7) : null;
  const shownBaskets = useMemo(() => listedBaskets(baskets, basketId ?? undefined), [baskets, basketId]);
  const userBaskets = useMemo(() => shownBaskets.filter((b) => !isAutoBasketId(b.id)), [shownBaskets]);
  const autoBaskets = useMemo(() => shownBaskets.filter((b) => isAutoBasketId(b.id)), [shownBaskets]);
  const q = query.trim();
  const ratio = onPair ? splitRatioQuery(q) : null;
  const searching = q.length > 0 && !ratio;
  // Name-substring match (cmdk's fuzzy match would light up most auto baskets).
  const matchedBaskets = useMemo(
    () => (searching ? matchBasketsByName(q, [...userBaskets, ...autoBaskets]) : []),
    [searching, q, userBaskets, autoBaskets]
  );
  const selectedBasket = basketId ? baskets.find((b) => b.id === basketId) : null;
  const displayValue = selectedBasket ? selectedBasket.name : value || "Select...";
  const isTk = (up: string) => tickers.some((t) => t.ticker === up);
  const pick = (v: string) => { onChange(v); setOpen(false); };
  const pickPair = (a: string, b: string) => { onPair?.(a, b); setOpen(false); };

  const basketItem = (b: Basket, forceMount = false) => (
    <CommandItem
      key={b.id}
      value={`BASKET:${b.id}`}
      forceMount={forceMount}
      onSelect={() => pick(`BASKET:${b.id}`)}
      className="text-xs"
      data-testid={`${testId}-basket`}
    >
      <Check className={`w-3 h-3 mr-1.5 flex-shrink-0 ${value === `BASKET:${b.id}` ? "opacity-100" : "opacity-0"}`} />
      <Star className="w-3 h-3 mr-1 text-amber-400 flex-shrink-0" />
      <span className="font-mono font-bold mr-1.5 text-amber-300 whitespace-nowrap">{b.name}</span>
      <span className="text-muted-foreground text-[10px] truncate">
        {b.tickers.length} · {b.tickers.slice(0, 4).join(", ")}
        {b.tickers.length > 4 ? "…" : ""}
      </span>
    </CommandItem>
  );

  // "A/B" mode: the resolved pair, plus basket suggestions for the open leg
  // ("WELL/" or "WELL/heal" → WELL ÷ <basket>; "heal/WELL" for the A leg).
  const ratioBlock = (() => {
    if (!ratio || !ratio.a) return null;
    const A = resolveRatioLeg(ratio.a, isTk, baskets);
    const B = resolveRatioLeg(ratio.b, isTk, baskets);
    const ok = !!A && !!B;
    let fixedLeg: "A" | "B" | null = null;
    let fixed = "";
    let options: Basket[] = [];
    if (isTk(ratio.a.toUpperCase()) && !isTk(ratio.b.toUpperCase())) {
      fixedLeg = "A"; fixed = ratio.a.toUpperCase(); options = matchBasketsByName(ratio.b, shownBaskets, 40);
    } else if (ratio.b && isTk(ratio.b.toUpperCase()) && !isTk(ratio.a.toUpperCase())) {
      fixedLeg = "B"; fixed = ratio.b.toUpperCase(); options = matchBasketsByName(ratio.a, shownBaskets, 40);
    }
    return (
      <>
        {ratio.b && (
          <CommandGroup heading="Ratio" forceMount>
            <CommandItem
              value="__ratio__"
              forceMount
              disabled={!ok}
              onSelect={() => ok && pickPair(A!.token, B!.token)}
              className="text-xs"
              data-testid={`${testId}-pair-ratio`}
            >
              <span className="font-mono font-semibold mr-2">{A?.name ?? ratio.a} ÷ {B?.name ?? ratio.b}</span>
              <span className="text-muted-foreground">
                {ok ? "set both legs" : `no ticker or basket matches "${!A ? ratio.a : ratio.b}"`}
              </span>
            </CommandItem>
          </CommandGroup>
        )}
        {fixedLeg && options.length > 0 && (
          <CommandGroup heading="Ratio with a basket" forceMount>
            {options.map((b) => (
              <CommandItem
                key={b.id}
                value={`__ratio-basket__${b.id}`}
                forceMount
                onSelect={() =>
                  fixedLeg === "A" ? pickPair(fixed, `BASKET:${b.id}`) : pickPair(`BASKET:${b.id}`, fixed)
                }
                className="text-xs"
                data-testid={`${testId}-ratio-basket`}
              >
                <Star className="w-3 h-3 mr-1 text-amber-400 flex-shrink-0" />
                <span className="font-mono font-semibold whitespace-nowrap">
                  {fixedLeg === "A" ? `${fixed} ÷ ${b.name}` : `${b.name} ÷ ${fixed}`}
                </span>
                <span className="text-muted-foreground text-[10px] ml-2 whitespace-nowrap">{b.tickers.length} names</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </>
    );
  })();

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={`h-7 w-[140px] justify-between px-2 font-mono font-bold text-xs ${
            isBasket ? "text-amber-300 border-amber-500/40" : ""
          }`}
          data-testid={testId}
          title={displayValue}
        >
          <span className="truncate">{displayValue}</span>
          <span className="flex items-center gap-0.5 ml-1 flex-shrink-0">
            {anyActive && <Filter className="w-2.5 h-2.5 text-primary" />}
            <ChevronsUpDown className="w-3 h-3 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto min-w-[440px] max-w-[560px] p-0" align="start">
        <div className="p-1.5 border-b border-border">
          <SourceToggle scope={{ source: pool, setSource: setPool, testIdPrefix: `${testId}-pool` }} />
        </div>
        {pool === "global" ? <GlobalNamePicker onPick={pick} testId={testId} /> : <>
        <ClassFilterRow
          filters={classFilters}
          onChange={setClassFilters}
          options={classOptions}
          testIdPrefix={testId}
        />
        <Command>
          <CommandInput
            placeholder={onPair ? "Search ticker or basket… or A/B for both legs" : "Search ticker or basket..."}
            className="h-8 text-xs"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList className="max-h-[300px]">
            {/* cmdk's empty state ignores forceMount rows (ratio / basket matches) */}
            {!ratio && matchedBaskets.length === 0 && (
              <CommandEmpty>No match found.{onPair ? " Tip: type WELL/health for WELL ÷ a basket." : ""}</CommandEmpty>
            )}
            {ratioBlock}
            {searching && matchedBaskets.length > 0 && (
              <CommandGroup heading="Baskets" forceMount>
                {matchedBaskets.map((b) => basketItem(b, true))}
              </CommandGroup>
            )}
            {!q && userBaskets.length > 0 && (
              <CommandGroup heading="Your baskets">{userBaskets.map((b) => basketItem(b))}</CommandGroup>
            )}
            {!q && autoBaskets.length > 0 && (
              <>
                <button
                  type="button"
                  className="w-full flex items-center gap-1.5 px-2 py-1.5 text-[11px] font-semibold text-muted-foreground hover:bg-accent/50 transition-colors border-b border-border/50"
                  onClick={toggleBaskets}
                  data-testid={`${testId}-baskets-toggle`}
                >
                  {basketsOpen ? (
                    <ChevronDown className="w-3 h-3 flex-shrink-0" />
                  ) : (
                    <ChevronRight className="w-3 h-3 flex-shrink-0" />
                  )}
                  <Star className="w-3 h-3 text-amber-400 flex-shrink-0" />
                  Auto baskets ({autoBaskets.length})
                </button>
                {basketsOpen && <CommandGroup>{autoBaskets.map((b) => basketItem(b))}</CommandGroup>}
              </>
            )}
            {!ratio && (
              <CommandGroup heading="Tickers">
                {filteredTickers.map((t) => (
                  <CommandItem
                    key={t.ticker}
                    value={`${t.ticker} ${t.name}`}
                    onSelect={() => pick(t.ticker)}
                    className="text-xs"
                  >
                    <Check
                      className={`w-3 h-3 mr-1.5 flex-shrink-0 ${
                        value === t.ticker ? "opacity-100" : "opacity-0"
                      }`}
                    />
                    <span className="font-mono font-bold mr-1.5 whitespace-nowrap">{t.ticker}</span>
                    <span className="text-muted-foreground flex-1 min-w-0 truncate text-[10px]" title={t.name}>
                      {t.name}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
        </>}
      </PopoverContent>
    </Popover>
  );
}

// Leg metric pickers: the app-wide searchable picker (components/MetricPicker),
// scoped to the metrics the leg has current data for.
const LEG_METRIC_TRIGGER = "h-7 text-xs min-w-[180px] max-w-[280px]";

// Stat chip
function StatChip({
  id,
  label,
  hint,
  value,
  highlight,
}: {
  /** Stable id: the hover carries data-hint-id="pairs-stat-<id>". */
  id: string;
  label: string;
  /** Plain-English definition shown on hover (lib/columns/pairStats). */
  hint: Hint;
  value?: string;
  highlight?: "green" | "yellow" | "red";
}) {
  const colorClass =
    highlight === "red"
      ? "text-red-400"
      : highlight === "yellow"
      ? "text-amber-400"
      : highlight === "green"
      ? "text-emerald-400"
      : "text-foreground";

  return (
    <div className="flex items-center gap-1.5 text-[11px]" data-col={id}>
      <Hinted id={`pairs-stat-${id}`} hint={hint} span><span className="text-muted-foreground cursor-help">{label}:</span></Hinted>
      <span className={`font-mono font-semibold ${colorClass}`}>{value ?? "—"}</span>
    </div>
  );
}
