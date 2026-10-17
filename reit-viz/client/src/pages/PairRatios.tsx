// Reconstructed from recovered-bundle/PairRatios-B1PiWPRS.js on 2026-06-11
import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { useAppContext } from "@/lib/appContext";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useRouterState } from "@/lib/navigateToPairs";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ChevronLeft } from "lucide-react";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
} from "@/components/ui/select";
import { groupMetricsByCategory, DERIVED_METRICS } from "@/lib/metricCategories";
import { SlidersHorizontal, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Download, Loader2, ExternalLink, Maximize2 } from "lucide-react";
import { batchGetMetricSeries } from "@/lib/dataService";
import { fetchWorkbookData } from "@/lib/fetchWorkbookData";
import { fetchGlobalDates } from "@/lib/fetchGlobalDates";
import { isFreshAt } from "@shared/derivedMetrics";
import { useUniverseSignature } from "@/lib/universeSignature";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import GridProminenceToggle from "@/components/GridProminenceToggle";
import { MiniChart, PairsHiddenSubPanes, usePairChartSync, pairPanelFrequency, type PairChartFreq } from "@/pages/Pairs";
import IndicatorsPanel, { cloneIndicators } from "@/components/IndicatorsPanel";
import { getInstances, setInstances } from "@/lib/indicatorInstances";
import type { ActiveIndicators } from "@/components/ChartPane";
import { TrendingUp, Star, Plus } from "lucide-react";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { useBaskets } from "@/lib/useBaskets";
import { listedBaskets, isAutoBasketId } from "@/lib/autoBaskets";
import { getBasketMetricSeries } from "@/lib/basketMetricSeries";
import { matchBasketsByName } from "@/lib/ratioLegSearch";
import { useFreshnessAxis, staleSince } from "@/lib/freshness";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
// Per-column filters for the main table — keys match the header sort keys;
// 30d/90d Chg are already stored in percent units.
const RATIO_FILTER_COLUMNS: FilterColumn<RatioPair>[] = [
  { key: "pair", type: "text", label: "Pair", get: (p) => pairLabel(p) },
  { key: "ratio", type: "num", label: "Ratio", get: (p) => p.currentRatio },
  { key: "zscore", type: "num", label: "Z (log)", get: (p) => p.zScore },
  { key: "mean", type: "num", label: "Mean", get: (p) => p.mean },
  { key: "std", type: "num", label: "Std", get: (p) => p.std },
  { key: "chg30", type: "num", label: "30d Chg", get: (p) => p.pctChange30d },
  { key: "chg90", type: "num", label: "90d Chg", get: (p) => p.pctChange90d },
];

interface RatioPair {
  /** Leg keys: a ticker or "BASKET:<id>" (what data lookups / hand-offs use). */
  tickerA: string;
  tickerB: string;
  /** Display names (basket legs show the basket's name). */
  labelA?: string;
  labelB?: string;
  currentRatio: number;
  zScore: number;
  mean: number;
  std: number;
  ratioSeries: { time: string; value: number }[];
  zScoreSeries: { time: string; value: number }[];
  pctChange30d: number;
  pctChange90d: number;
}

/** "A/B" as shown to the user — basket legs by name. */
function pairLabel(p: RatioPair): string {
  return `${p.labelA ?? p.tickerA}/${p.labelB ?? p.tickerB}`;
}

interface ValueFilter {
  min: string;
  max: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
// Curated base (with friendly labels); unioned at runtime with the loaded
// universe's metrics. METRIC_LABELS resolves a value to its display label.
const METRIC_OPTIONS_BASE = [
  { value: "close", label: "Stock Price" },
  { value: "P/FFO FY2", label: "P/FFO FY2" },
  { value: "P/AFFO FY2", label: "P/AFFO FY2" },
  { value: "P/FFO LTM", label: "P/FFO LTM" },
  { value: "P/E FY2", label: "P/E FY2" },
  { value: "EV/EBITDA FY2", label: "EV/EBITDA FY2" },
  { value: "Dividend Yield", label: "Div Yield" },
  { value: "FFO Yield FY2", label: "FFO Yield FY2" },
  { value: "AFFO Yield FY2", label: "AFFO Yield FY2" },
  { value: "FFO FY2", label: "FFO FY2" },
  { value: "AFFO FY2", label: "AFFO FY2" },
  { value: "Enterprise Value", label: "Enterprise Value" },
];
const METRIC_LABELS: Record<string, string> = Object.fromEntries(
  METRIC_OPTIONS_BASE.map((o) => [o.value, o.label]),
);

const LOOKBACK_OPTIONS = [
  { value: "60", label: "60d" },
  { value: "120", label: "120d" },
  { value: "252", label: "1Y" },
  { value: "504", label: "2Y" },
  { value: "all", label: "All" },
];

const Z_THRESHOLDS = [1, 1.5, 2, 2.5, 3];

// ---------------------------------------------------------------------------
// Color helpers
// ---------------------------------------------------------------------------
function zScoreColor(z: number): string {
  const abs = Math.abs(z);
  return abs >= 2.5
    ? z > 0 ? "#ef4444" : "#22c55e"
    : abs >= 2
    ? z > 0 ? "#f97316" : "#4ade80"
    : abs >= 1.5
    ? z > 0 ? "#fbbf24" : "#6ee7b7"
    : "#94a3b8";
}

function zScoreBgColor(z: number): string {
  const abs = Math.abs(z);
  return abs >= 2.5
    ? z > 0 ? "rgba(239,68,68,0.12)" : "rgba(34,197,94,0.12)"
    : abs >= 2
    ? z > 0 ? "rgba(249,115,22,0.08)" : "rgba(74,222,128,0.08)"
    : "transparent";
}

// ---------------------------------------------------------------------------
// Compute all pair ratio objects
// ---------------------------------------------------------------------------
function computePairRatios(
  tickers: string[],
  dataMap: Map<string, any>,
  dates: string[],
  metric: string,
  lookback: string,
  /** When set, only pairs with at least one leg in this set (basket-only mode). */
  mustInclude?: Set<string>
): RatioPair[] {
  const results: RatioPair[] = [];
  const cleanMap = new Map<string, Map<number, number>>();

  for (const ticker of tickers) {
    const tickerData = dataMap.get(ticker);
    if (!tickerData) continue;
    const series: [number, number][] = tickerData[metric] || [];
    if (series.length === 0) continue;
    const valueMap = new Map<number, number>();
    for (const [idx, val] of series) {
      if (val != null && isFinite(val) && val !== 0) valueMap.set(idx, val);
    }
    if (valueMap.size > 0) cleanMap.set(ticker, valueMap);
  }

  const validTickers = tickers.filter((t) => cleanMap.has(t));

  for (let i = 0; i < validTickers.length; i++) {
    for (let j = i + 1; j < validTickers.length; j++) {
      const tickerA = validTickers[i];
      const tickerB = validTickers[j];
      if (mustInclude && !mustInclude.has(tickerA) && !mustInclude.has(tickerB)) continue;
      const mapA = cleanMap.get(tickerA)!;
      const mapB = cleanMap.get(tickerB)!;

      const sharedIndices: number[] = [];
      for (const [idx] of mapA) {
        if (mapB.has(idx)) sharedIndices.push(idx);
      }
      sharedIndices.sort((a, b) => a - b);
      if (sharedIndices.length < 30) continue;
      // Ratio whose last joint print is stale has no CURRENT level (shared
      // freshness rule) — skip it rather than rank a years-old ratio/z.
      if (!isFreshAt(metric, sharedIndices[sharedIndices.length - 1], dates.length - 1)) continue;

      let indices = sharedIndices;
      if (lookback !== "all") {
        const n = parseInt(lookback);
        if (indices.length > n) indices = indices.slice(-n);
      }

      const ratioSeries: { time: string; value: number }[] = [];
      for (const idx of indices) {
        if (idx >= dates.length) continue;
        const a = mapA.get(idx)!;
        const b = mapB.get(idx)!;
        if (!(a > 0) || !(b > 0)) continue;
        const ratio = a / b;
        if (isFinite(ratio) && !isNaN(ratio)) {
          ratioSeries.push({ time: dates[idx], value: ratio });
        }
      }
      if (ratioSeries.length < 20) continue;

      const values = ratioSeries.map((p) => p.value);
      const logValues = values.map((v) => Math.log(v));
      const logMean = logValues.reduce((s, v) => s + v, 0) / logValues.length;
      const logVar = logValues.reduce((s, v) => s + (v - logMean) ** 2, 0) / logValues.length;
      const logStd = Math.sqrt(logVar);

      const mean = values.reduce((s, v) => s + v, 0) / values.length;
      const std = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);

      const last = values[values.length - 1];
      const zScore = logStd === 0 ? 0 : (Math.log(last) - logMean) / logStd;
      const zScoreSeries = ratioSeries.map((p) => ({
        time: p.time,
        value: logStd === 0 ? 0 : (Math.log(p.value) - logMean) / logStd,
      }));

      const n = values.length;
      const pctChange30d = n > 30 ? (values[n - 1] / values[n - 31] - 1) * 100 : 0;
      const pctChange90d = n > 90 ? (values[n - 1] / values[n - 91] - 1) * 100 : 0;

      results.push({
        tickerA,
        tickerB,
        currentRatio: last,
        zScore,
        mean,
        std,
        ratioSeries,
        zScoreSeries,
        pctChange30d,
        pctChange90d,
      });
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// PairRatioChart component — the detail view's ratio + z charts are the SAME
// MiniChart the Compare (/pairs) tab uses, so the full Charts-tab indicator
// suite (panel, sub-panes with resize/maximize/hide/close, patterns, fractal,
// registry overlays) works here too. Range/crosshair sync + pan/zoom
// preservation come with MiniChart/usePairChartSync.
// ---------------------------------------------------------------------------
interface PairRatioChartProps {
  ratioSeries: { time: string; value: number }[];
  zScoreSeries: { time: string; value: number | null }[];
  ratioTitle: string;
  zScoreTitle: string;
  /** Lifted to the page + persisted in the workspace (keys: pr-ratio / pr-z). */
  indicatorsMap: Record<string, ActiveIndicators>;
  onChangeIndicatorsMap: (updater: (prev: Record<string, ActiveIndicators>) => Record<string, ActiveIndicators>) => void;
  /** Optional static guides on the TOP chart (e.g. Div Spread's mean/±σ/±2σ). */
  ratioRefLines?: { value: number; color: string; style: number; label?: string }[];
}

const EMPTY_PR_INDICATORS: ActiveIndicators = {};

// Same 0/±2σ dashed guides the old bespoke z chart drew.
const Z_REF_LINES = [
  { value: 0, color: "rgba(148,163,184,0.4)", style: 2 },
  { value: 2, color: "rgba(239,68,68,0.3)", style: 2 },
  { value: -2, color: "rgba(34,197,94,0.3)", style: 2 },
];

// ── Generic full-screen series detail overlay ──
// Heading + Now/z chips + the PairDetailCharts stack, with the rolling-z
// companion computed internally (population σ, min 30 obs; zWindow=Infinity →
// expanding) and indicator picks persisted to localStorage. Lets pages whose
// pair/derived series need the indicator suite (Oscillators, RS Engine) skip
// the overlay plumbing entirely.
export function PairSeriesDetailOverlay({ onBack, heading, subtitle, series, seriesTitle, zWindow = 252, zTitle = "Z-Score (rolling 1Y window)", refLines, storageKey, testid, fmt, metric = "" }: {
  onBack: () => void;
  heading: string;
  subtitle?: string;
  /** undefined = loading, [] = no data */
  series: { time: string; value: number }[] | undefined;
  seriesTitle: string;
  zWindow?: number;
  zTitle?: string;
  refLines?: { value: number; color: string; style: number; label?: string }[];
  storageKey: string;
  testid: string;
  fmt?: (v: number) => string;
  /** Metric behind the series — picks the freshness window ("" = daily). */
  metric?: string;
}) {
  const [indicators, setIndicators] = useState<Record<string, ActiveIndicators>>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) return JSON.parse(raw);
    } catch {}
    return {};
  });
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(indicators)); } catch {}
  }, [storageKey, indicators]);

  const zData = useMemo(() => {
    const s = series ?? [];
    const n = s.length;
    if (n < 30) return { z: [] as { time: string; value: number | null }[], lastZ: null as number | null };
    const pre = new Float64Array(n + 1);
    const pre2 = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      pre[i + 1] = pre[i] + s[i].value;
      pre2[i + 1] = pre2[i] + s[i].value * s[i].value;
    }
    const z = s.map((pt, i) => {
      const lo = Number.isFinite(zWindow) ? Math.max(0, i - zWindow + 1) : 0;
      const cnt = i - lo + 1;
      if (cnt < 30) return { time: pt.time, value: null as number | null };
      const mean = (pre[i + 1] - pre[lo]) / cnt;
      const sd = Math.sqrt(Math.max(0, (pre2[i + 1] - pre2[lo]) / cnt - mean * mean));
      if (sd < 1e-9) return { time: pt.time, value: null as number | null };
      return { time: pt.time, value: (pt.value - mean) / sd };
    });
    let lastZ: number | null = null;
    for (let i = z.length - 1; i >= 0; i--) {
      if (z[i].value != null) { lastZ = z[i].value; break; }
    }
    return { z, lastZ };
  }, [series, zWindow]);

  // A stale last point isn't "Now" (shared freshness rule): show when the
  // data ends instead of an old value and its z.
  const freshAxis = useFreshnessAxis();
  const dataEnds = useMemo(() => staleSince(series, metric, freshAxis), [series, metric, freshAxis]);
  const now = series?.length && !dataEnds ? series[series.length - 1].value : null;
  const fmtVal = fmt ?? ((v: number) => v.toFixed(4));
  return (
    <div className="fixed inset-0 z-[60] bg-background flex flex-col" data-testid={testid}>
      <div className="flex items-center gap-3 px-3 py-2 border-b border-border flex-shrink-0">
        <button
          className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent"
          onClick={onBack}
          data-testid={`${testid}-back`}
        >
          <ChevronLeft className="w-3 h-3" /> Back
        </button>
        <div className="text-sm font-bold font-mono">{heading}</div>
        {subtitle && <span className="text-xs text-muted-foreground">{subtitle}</span>}
        <div className="flex items-center gap-2 ml-auto font-mono text-[10px]">
          {dataEnds && (
            <span className="border border-amber-500/30 rounded px-2 py-1 text-amber-400" title="The last data point is too old to count as current; the charts keep the history." data-testid={`${testid}-stale`}>
              No current data · ends {dataEnds}
            </span>
          )}
          {now != null && (
            <span className="border border-border/30 rounded px-2 py-1">
              <span className="text-muted-foreground">Now </span>
              <span className="font-bold">{fmtVal(now)}</span>
            </span>
          )}
          {zData.lastZ != null && !dataEnds && (
            <span className="border border-border/30 rounded px-2 py-1">
              <span className="text-muted-foreground">z </span>
              <span className={`font-bold ${zData.lastZ >= 0 ? "text-red-400" : "text-emerald-400"}`}>
                {zData.lastZ.toFixed(2)}
              </span>
            </span>
          )}
        </div>
      </div>
      {series === undefined ? (
        <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm">Loading…</div>
      ) : series.length >= 30 ? (
        <PairDetailCharts
          ratioSeries={series}
          zScoreSeries={zData.z}
          ratioTitle={`${seriesTitle} (${series.length} pts)`}
          zScoreTitle={zTitle}
          ratioRefLines={refLines}
          indicatorsMap={indicators}
          onChangeIndicatorsMap={setIndicators}
        />
      ) : (
        <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm">
          Insufficient overlapping history for this pair.
        </div>
      )}
    </div>
  );
}

// Exported for the Heatmap Pair Matrix detail overlay (same contract).
export function PairDetailCharts({ ratioSeries, zScoreSeries, ratioTitle, zScoreTitle, indicatorsMap, onChangeIndicatorsMap, ratioRefLines }: PairRatioChartProps) {
  const { registerChart, unregisterChart, registerSeries } = usePairChartSync("pr-ratio", "__pairRatioCharts");
  const setIndicatorsMap = onChangeIndicatorsMap;
  const [indicatorChartId, setIndicatorChartId] = useState("pr-ratio");
  const [showIndicators, setShowIndicators] = useState(false);
  const [maximizedChart, setMaximizedChart] = useState<string | null>(null);
  // Per-chart D/W/M display frequency, lifted so the indicators panel sees it.
  const [chartFreqs, setChartFreqs] = useState<Record<string, PairChartFreq>>({});

  const panelCharts = [
    { id: "pr-ratio", title: "Ratio" },
    { id: "pr-z", title: "Z-Score" },
  ];
  const chartProps = (id: string) => ({
    id,
    color: "#0ea5e9",
    height: 300,
    useFlexHeight: true,
    activeIndicators: indicatorsMap[id] || EMPTY_PR_INDICATORS,
    onMaximize: setMaximizedChart,
    isMaximized: maximizedChart === id,
    onRegisterChart: registerChart,
    onUnregisterChart: unregisterChart,
    onRegisterSeries: registerSeries,
    onChangeIndicators: (i: ActiveIndicators) => setIndicatorsMap((prev) => ({ ...prev, [id]: i })),
    freq: chartFreqs[id] ?? ("chart" as PairChartFreq),
    onFreqChange: (f: PairChartFreq) => setChartFreqs((prev) => ({ ...prev, [id]: f })),
  });

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        <div className="flex justify-end">
          <Button
            variant={showIndicators ? "default" : "outline"}
            size="sm"
            className="h-7 gap-1 text-xs"
            onClick={() => setShowIndicators((v) => !v)}
            data-testid="pair-ratios-indicators-toggle"
          >
            <TrendingUp className="w-3 h-3" /> Indicators
          </Button>
        </div>
        <div className="border border-border/30 rounded overflow-hidden flex flex-col" style={{ height: 380 }}>
          <MiniChart data={ratioSeries} title={ratioTitle} refLines={ratioRefLines} {...chartProps("pr-ratio")} />
        </div>
        <div className="border border-border/30 rounded overflow-hidden flex flex-col" style={{ height: 380 }}>
          <MiniChart data={zScoreSeries} title={zScoreTitle} refLines={Z_REF_LINES} {...chartProps("pr-z")} />
        </div>
      </div>
      {showIndicators && (
        <IndicatorsPanel
          panes={panelCharts.map((c) => ({ id: c.id, label: c.title }))}
          indicatorsMap={indicatorsMap}
          activePaneId={indicatorChartId}
          onSelectPane={setIndicatorChartId}
          onChangeIndicators={(chartId, indicators) =>
            setIndicatorsMap((prev) => ({ ...prev, [chartId]: indicators }))
          }
          onApplyToAllPanes={(indicators) =>
            // Single atomic write; deep-clone per chart (see cloneIndicators).
            setIndicatorsMap((prev) => {
              const next = { ...prev };
              for (const c of panelCharts) next[c.id] = cloneIndicators(indicators);
              return next;
            })
          }
          onCopyIndicatorToPane={(defId, srcId, target) =>
            // Same semantics as ChartArea: merge ONE indicator's full
            // instance list into the target chart(s) atomically.
            setIndicatorsMap((prev) => {
              const src = getInstances(prev[srcId] || {}, defId);
              if (!src.length) return prev;
              const ids = target === "all" ? panelCharts.filter((c) => c.id !== srcId).map((c) => c.id) : [target];
              const next = { ...prev };
              for (const id of ids) {
                next[id] = setInstances(next[id] || {}, defId, JSON.parse(JSON.stringify(src)));
              }
              return next;
            })
          }
          onClose={() => setShowIndicators(false)}
          frequency={pairPanelFrequency(chartFreqs[indicatorChartId])}
          chipsOpts={{ regPrefix: true, haAsOverlay: true }}
          extraSections={
            <PairsHiddenSubPanes
              ind={indicatorsMap[indicatorChartId] || EMPTY_PR_INDICATORS}
              onChange={(i) => setIndicatorsMap((prev) => ({ ...prev, [indicatorChartId]: i }))}
            />
          }
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mini sparkline canvas for table rows
// ---------------------------------------------------------------------------
const SPARK_WIDTH = 160;
const SPARK_HEIGHT = 28;
const SPARK_SAMPLES = 100;

function downsample(arr: { time: string; value: number }[], n: number) {
  if (arr.length <= n) return arr;
  const step = (arr.length - 1) / (n - 1);
  const result = [];
  for (let i = 0; i < n; i++) result.push(arr[Math.round(i * step)]);
  return result;
}

function PairSparkline({ pair }: { pair: RatioPair }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || pair.zScoreSeries.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = SPARK_WIDTH;
    const h = SPARK_HEIGHT;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const samples = downsample(pair.zScoreSeries, SPARK_SAMPLES);
    const maxAbs = Math.max(3, ...samples.map((p) => Math.abs(p.value)));
    const pad = 2;
    const plotW = w - pad * 2;
    const plotH = h - pad * 2;
    const midY = pad + plotH / 2;
    const yPlus2 = midY - (2 / maxAbs) * (plotH / 2);
    const yMinus2 = midY + (2 / maxAbs) * (plotH / 2);

    ctx.fillStyle = "rgba(239,68,68,0.06)";
    ctx.fillRect(pad, pad, plotW, yPlus2 - pad);
    ctx.fillStyle = "rgba(34,197,94,0.06)";
    ctx.fillRect(pad, yMinus2, plotW, h - pad - yMinus2);

    ctx.strokeStyle = "rgba(255,255,255,0.1)";
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    ctx.moveTo(pad, midY);
    ctx.lineTo(w - pad, midY);
    ctx.stroke();

    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(pad, yPlus2);
    ctx.lineTo(w - pad, yPlus2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pad, yMinus2);
    ctx.lineTo(w - pad, yMinus2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = "#0ea5e9";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < samples.length; i++) {
      const x = pad + (i / (samples.length - 1)) * plotW;
      const y = midY - (samples[i].value / maxAbs) * (plotH / 2);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();

    const lastY = midY - (samples[samples.length - 1].value / maxAbs) * (plotH / 2);
    ctx.beginPath();
    ctx.arc(w - pad, lastY, 2, 0, Math.PI * 2);
    ctx.fillStyle = zScoreColor(pair.zScore);
    ctx.fill();
  }, [pair]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: SPARK_WIDTH, height: SPARK_HEIGHT }}
      className="block"
    />
  );
}

// ---------------------------------------------------------------------------
// Main PairRatios page
// ---------------------------------------------------------------------------
export default function PairRatios() {
  const [metric, setMetric] = useState("close");
  const [lookback, setLookback] = useState("252");
  const [zThreshold, setZThreshold] = useState(2);
  const [sortBy, setSortBy] = useState("zscore");
  const headerSort = useTableSort<RatioPair>("", "desc", "desc", "pairratios"); // click-to-sort headers; "" = defer to sortBy dropdown
  const cf = useColumnFilters(RATIO_FILTER_COLUMNS, { persistKey: "pair-ratios" });
  const [showZScore, setShowZScore] = useState(true);
  const [selectedPair, setSelectedPair] = useState<RatioPair | null>(null);
  const [filterMode, setFilterMode] = useState("all");
  const [page, setPage] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  // Baskets added as ratio legs: each in-scope ticker ÷ basket, plus basket ÷
  // basket among the chosen ones (basket series = lib/basketMetricSeries, the
  // same numbers the Charts tab plots for a basket).
  const [basketLegIds, setBasketLegIds] = useState<string[]>([]);
  const [basketPairsOnly, setBasketPairsOnly] = useState(false);
  const [basketLegFilter, setBasketLegFilter] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const emptyFilter = (): ValueFilter => ({ min: "", max: "" });
  const [vfZScore, setVfZScore] = useState<ValueFilter>(emptyFilter());
  const [vfRatio, setVfRatio] = useState<ValueFilter>(emptyFilter());
  const [vfChg30, setVfChg30] = useState<ValueFilter>(emptyFilter());
  const [vfChg90, setVfChg90] = useState<ValueFilter>(emptyFilter());
  const [vfMean, setVfMean] = useState<ValueFilter>(emptyFilter());
  const [vfStd, setVfStd] = useState<ValueFilter>(emptyFilter());

  const hasActiveValueFilters = [vfZScore, vfRatio, vfChg30, vfChg90, vfMean, vfStd].some(
    (f) => f.min.trim() !== "" || f.max.trim() !== ""
  );

  const clearValueFilters = () => {
    setVfZScore(emptyFilter());
    setVfRatio(emptyFilter());
    setVfChg30(emptyFilter());
    setVfChg90(emptyFilter());
    setVfMean(emptyFilter());
    setVfStd(emptyFilter());
  };

  const {
    universeTickers,
    isFiltered,
    filteredTickersList,
    allTickers,
    filteredCount,
    totalCount,
  } = useAppContext();

  // Union curated metrics + the loaded universe's metrics + derived, grouped.
  const metricGroups = useMemo(() => {
    const s = new Set<string>([...METRIC_OPTIONS_BASE.map((o) => o.value), ...DERIVED_METRICS]);
    for (const t of (allTickers as any[]) || []) for (const m of (t.metrics || [])) s.add(m);
    return groupMetricsByCategory([...s]);
  }, [allTickers]);
  const metricLabel = useCallback((v: string) => METRIC_LABELS[v] ?? v, []);

  // Detail-view indicator selections (per chart id: pr-ratio / pr-z) — lifted
  // here so they persist in the workspace like the Compare tab's.
  const [detailIndicatorsMap, setDetailIndicatorsMap] = useState<Record<string, ActiveIndicators>>({});

  const getState = useCallback(
    () => ({
      metric,
      lookback,
      zThreshold,
      sortBy,
      showZScore,
      filterMode,
      searchQuery,
      vfZScore,
      vfRatio,
      vfChg30,
      vfChg90,
      vfMean,
      vfStd,
      detailIndicators: detailIndicatorsMap,
      colFilters: cf.filters,
      basketLegIds,
      basketPairsOnly,
    }),
    [metric, lookback, zThreshold, sortBy, showZScore, filterMode, searchQuery, vfZScore, vfRatio, vfChg30, vfChg90, vfMean, vfStd, detailIndicatorsMap, cf.filters, basketLegIds, basketPairsOnly]
  );

  const restoreState = useCallback((saved: any) => {
    if (saved?.metric) setMetric(saved.metric);
    if (saved?.lookback) setLookback(saved.lookback);
    if (saved?.zThreshold) setZThreshold(saved.zThreshold);
    if (saved?.sortBy) setSortBy(saved.sortBy);
    if (saved?.showZScore !== undefined) setShowZScore(saved.showZScore);
    if (saved?.filterMode) setFilterMode(saved.filterMode);
    if (saved?.searchQuery !== undefined) setSearchQuery(saved.searchQuery);
    if (saved?.vfZScore) setVfZScore(saved.vfZScore);
    if (saved?.vfRatio) setVfRatio(saved.vfRatio);
    if (saved?.vfChg30) setVfChg30(saved.vfChg30);
    if (saved?.vfChg90) setVfChg90(saved.vfChg90);
    if (saved?.vfMean) setVfMean(saved.vfMean);
    if (saved?.vfStd) setVfStd(saved.vfStd);
    if (saved?.detailIndicators) setDetailIndicatorsMap(saved.detailIndicators);
    if (saved?.colFilters !== undefined) cf.setAll(saved.colFilters);
    if (Array.isArray(saved?.basketLegIds)) setBasketLegIds(saved.basketLegIds.filter((x: unknown) => typeof x === "string"));
    if (typeof saved?.basketPairsOnly === "boolean") setBasketPairsOnly(saved.basketPairsOnly);
  }, [cf.setAll]);

  const universeSig = useUniverseSignature();
  useWorkspaceState("pair-ratios", getState, restoreState, {
    universeSig,
    resultFields: ["searchQuery"],
  });

  const VALID_RATIO_METRICS = new Set([
    "close","P/E LTM","P/E FY2","P/S LTM","P/S FY2","EV/EBITDA LTM","EV/EBITDA FY2",
    "P/FFO LTM","P/FFO FY2","P/AFFO LTM","P/AFFO FY2","Implied Cap Rate",
    "FFO Yield LTM","FFO Yield FY2","AFFO Yield LTM","AFFO Yield FY2","Dividend Yield",
    "FFO FY1","FFO FY2","AFFO FY1","AFFO FY2","EPS FY1","EPS FY2","EBITDA FY1",
    "EBITDA FY2","FY1 FFO Growth","FY2 FFO Growth","FY1 AFFO Growth","FY2 AFFO Growth",
    "FY1 EPS Growth","FY2 EPS Growth",
  ]);

  const routerState = useRouterState();
  const [, navigate] = useLocation();

  const navigateToPairsDetail = useCallback(
    (tickerA: string, tickerB: string, m: string) => {
      const resolvedMetric = VALID_RATIO_METRICS.has(m) ? m : "close";
      const cached = routerState.getCachedState("pairs") || {};
      routerState.pushState("pairs", {
        ...cached,
        tickerA,
        tickerB,
        metricA: resolvedMetric,
        metricB: resolvedMetric,
      });
      navigate("/pairs");
    },
    [routerState, navigate]
  );

  // Clicking a pair row jumps to the Charts tab with the A/B ratio loaded —
  // stash the pair in sessionStorage (mirrors the Re-Rating → Charts hand-off)
  // and let Dashboard drain it on mount.
  const openPairOnCharts = useCallback(
    (tickerA: string, tickerB: string, m: string) => {
      try {
        sessionStorage.setItem(
          "reit-viz:pair-to-charts",
          JSON.stringify({ tickerA, tickerB, metric: m }),
        );
      } catch {}
      navigate("/");
    },
    [navigate]
  );

  const basketScope = useBasketScope("reit-viz:basket-scope:pair-ratios");

  // Saved-workspace snapshot: the page settings above + basket scope and
  // header click-sort (selectedPair carries full series — left out).
  const serializeWorkspace = useCallback(() => ({
    ...getState(),
    basketId: basketScope.basketId,
    headerSortKey: headerSort.sortKey,
    headerSortDir: headerSort.sortDir,
  }), [getState, basketScope.basketId, headerSort.sortKey, headerSort.sortDir]);
  const restoreWorkspace = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    restoreState(state);
    if (typeof state.basketId === "string") basketScope.setBasketId(state.basketId);
    if (typeof state.headerSortKey === "string") {
      headerSort.setSort(state.headerSortKey, state.headerSortDir === "asc" ? "asc" : "desc");
    }
  }, [restoreState, basketScope.setBasketId, headerSort.setSort]);
  useWorkspaceTab("pair-ratios", serializeWorkspace, restoreWorkspace);
  const tickerList = useMemo(
    () =>
      ((isFiltered ? filteredTickersList : allTickers) as { ticker: string }[])
        .filter((t) => t.ticker !== "TEST" && t.ticker !== "TST2")
        .filter((t) => basketScope.inScope(t.ticker))
        .map((t) => t.ticker)
        .sort(),
    [isFiltered, filteredTickersList, allTickers, basketScope.members, basketScope.inScope]
  );

  const { baskets } = useBaskets();
  // Picker list: your baskets first, then auto baskets (duplicate BICS levels hidden).
  const legOptions = useMemo(
    () => listedBaskets(baskets).sort((x, y) => Number(isAutoBasketId(x.id)) - Number(isAutoBasketId(y.id)) || x.name.localeCompare(y.name)),
    [baskets]
  );
  // Chosen baskets that still exist (a deleted basket just drops out).
  const legBaskets = useMemo(
    () => basketLegIds.map((id) => baskets.find((b) => b.id === id)).filter((b): b is NonNullable<typeof b> => !!b && b.tickers.length > 0),
    [basketLegIds, baskets]
  );
  const legKeys = useMemo(() => legBaskets.map((b) => `BASKET:${b.id}`), [legBaskets]);
  // Basket contents/weighting are part of the data key so editing a basket refetches.
  const legSig = useMemo(() => legBaskets.map((b) => `${b.id}:${b.weighting}:${b.tickers.join("|")}`).join(","), [legBaskets]);
  const labelOf = useMemo(() => {
    const names = new Map(legBaskets.map((b) => [`BASKET:${b.id}`, b.name]));
    return (k: string) => names.get(k) ?? k;
  }, [legBaskets]);
  const toggleBasketLeg = (id: string) =>
    setBasketLegIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const { data: globalDates } = useQuery<string[]>({
    queryKey: ["global-dates"],
    queryFn: fetchGlobalDates,
  });

  // Only the selected metric is read (computePairRatios / detail chart use
  // data[metric]) — one /api/batch-series request for every ticker instead of
  // each ticker's full record (73 downloads, ~26 s). Per-ticker only if the
  // batch endpoint is unavailable.
  const { data: workbookData, isLoading: isLoadingWorkbook, isPlaceholderData: refreshingLegs } = useQuery<Map<string, any>>({
    queryKey: ["pair-ratio-data", tickerList.join(","), metric, legSig],
    // Adding/removing a basket leg keeps the current table up (and the legs
    // popover open) while the new legs load; a metric change still shows the
    // loading state rather than another metric's numbers.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === metric ? prev : undefined),
    queryFn: async () => {
      // Basket legs: dated series -> the same [dateIndex, value] pairs the
      // batch endpoint returns, keyed "BASKET:<id>".
      const addBasketLegs = async (m: Map<string, any>) => {
        if (!legBaskets.length) return m;
        const dates = await fetchGlobalDates();
        const idx = new Map(dates.map((d, i) => [d, i]));
        await Promise.all(legBaskets.map(async (b) => {
          const series = await getBasketMetricSeries(b, metric).catch(() => []);
          const pairs: [number, number][] = [];
          for (const p of series) { const i = idx.get(p.time); if (i !== undefined) pairs.push([i, p.value]); }
          if (pairs.length) m.set(`BASKET:${b.id}`, { [metric]: pairs });
        }));
        return m;
      };
      const batch = await batchGetMetricSeries([metric]);
      if (batch) {
        const m = new Map<string, any>();
        for (const t of tickerList) { const pairs = batch[t]?.[metric]; if (pairs?.length) m.set(t, { [metric]: pairs }); }
        return addBasketLegs(m);
      }
      const map = new Map<string, any>();
      const batchSize = 20;
      for (let i = 0; i < tickerList.length; i += batchSize) {
        const batch = tickerList.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (ticker: string) => {
            try {
              const data = await fetchWorkbookData(ticker);
              if (data) map.set(ticker, data);
            } catch {}
          })
        );
      }
      return addBasketLegs(map);
    },
    enabled: tickerList.length >= 2,
  });

  const allPairs = useMemo(
    () =>
      !workbookData || workbookData.size < 2 || !globalDates || globalDates.length === 0
        ? []
        : computePairRatios(
            [...tickerList, ...legKeys], workbookData, globalDates, metric, lookback,
            basketPairsOnly && legKeys.length ? new Set(legKeys) : undefined
          ).map((p) => (legKeys.length ? { ...p, labelA: labelOf(p.tickerA), labelB: labelOf(p.tickerB) } : p)),
    [tickerList, legKeys, basketPairsOnly, labelOf, workbookData, globalDates, metric, lookback, zThreshold]
  );

  const filteredPairs = useMemo(() => {
    let list = [...allPairs];
    if (filterMode === "extreme") {
      list = list.filter((p) => Math.abs(p.zScore) >= zThreshold);
    }

    const applyFilter = (
      arr: RatioPair[],
      vf: ValueFilter,
      getter: (p: RatioPair) => number
    ) => {
      const min = vf.min.trim() !== "" ? parseFloat(vf.min) : null;
      const max = vf.max.trim() !== "" ? parseFloat(vf.max) : null;
      if (min === null && max === null) return arr;
      return arr.filter((p) => {
        const val = getter(p);
        return !(
          (min !== null && !isNaN(min) && val < min) ||
          (max !== null && !isNaN(max) && val > max)
        );
      });
    };

    list = applyFilter(list, vfZScore, (p) => p.zScore);
    list = applyFilter(list, vfRatio, (p) => p.currentRatio);
    list = applyFilter(list, vfChg30, (p) => p.pctChange30d);
    list = applyFilter(list, vfChg90, (p) => p.pctChange90d);
    list = applyFilter(list, vfMean, (p) => p.mean);
    list = applyFilter(list, vfStd, (p) => p.std);

    switch (sortBy) {
      case "zscore":
        list.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));
        break;
      case "name":
        list.sort((a, b) => pairLabel(a).localeCompare(pairLabel(b)));
        break;
      case "change30":
        list.sort((a, b) => Math.abs(b.pctChange30d) - Math.abs(a.pctChange30d));
        break;
      case "change90":
        list.sort((a, b) => Math.abs(b.pctChange90d) - Math.abs(a.pctChange90d));
        break;
    }
    return list;
  }, [allPairs, filterMode, sortBy, zThreshold, vfZScore, vfRatio, vfChg30, vfChg90, vfMean, vfStd]);

  const searchFilteredPairs = useMemo(() => {
    if (!searchQuery.trim()) return filteredPairs;
    // "A/B" splits on the slash only (basket names contain spaces — "WELL/health
    // care"); without a slash, whitespace/commas separate the two legs.
    const q = searchQuery.trim().toUpperCase();
    const parts = (q.includes("/") ? q.split("/") : q.split(/[\s,]+/)).map((x) => x.trim()).filter(Boolean);
    if (parts.length === 0) return filteredPairs;
    const legA = (p: RatioPair) => (p.labelA ?? p.tickerA).toUpperCase();
    const legB = (p: RatioPair) => (p.labelB ?? p.tickerB).toUpperCase();
    if (parts.length === 1) {
      return filteredPairs.filter(
        (p) => legA(p).includes(parts[0]) || legB(p).includes(parts[0])
      );
    }
    return filteredPairs.filter(
      (p) =>
        (legA(p).includes(parts[0]) && legB(p).includes(parts[1])) ||
        (legA(p).includes(parts[1]) && legB(p).includes(parts[0]))
    );
  }, [filteredPairs, searchQuery]);
  // Per-column header filters, applied after every page-level filter, before sort/paging.
  const colFilteredPairs = useMemo(() => cf.apply(searchFilteredPairs), [cf.apply, searchFilteredPairs]);

  useEffect(() => {
    setPage(0);
  }, [filterMode, sortBy, headerSort.sortKey, headerSort.sortDir, metric, lookback, zThreshold, searchQuery, vfZScore, vfRatio, vfChg30, vfChg90, vfMean, vfStd, cf.filters]);

  // Header click-sort applied to the FULL filtered list before paging; "" keeps
  // the dropdown (sortBy) order until a column header is clicked.
  const headerSortedPairs = headerSort.apply(colFilteredPairs, (p, key) => {
    switch (key) {
      case "pair": return pairLabel(p);
      case "ratio": return p.currentRatio;
      case "zscore": return p.zScore;
      case "mean": return p.mean;
      case "std": return p.std;
      case "chg30": return p.pctChange30d;
      case "chg90": return p.pctChange90d;
      default: return null;
    }
  });

  const totalPages = Math.max(1, Math.ceil(headerSortedPairs.length / 100));
  const pagedPairs = useMemo(
    () => headerSortedPairs.slice(page * 100, (page + 1) * 100),
    [headerSortedPairs, page]
  );

  const extremeCount = useMemo(
    () => allPairs.filter((p) => Math.abs(p.zScore) >= zThreshold).length,
    [allPairs, zThreshold]
  );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        !e.ctrlKey &&
        !e.metaKey &&
        document.activeElement?.tagName !== "INPUT"
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === "Escape" && document.activeElement === searchRef.current) {
        setSearchQuery("");
        searchRef.current?.blur();
      }
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);

  const handleExportCsv = useCallback(() => {
    const header = "Pair,Current Ratio,Z-Score (log ratio),Mean (ratio),Std Dev (ratio),30d Chg%,90d Chg%";
    const rows = cf.apply(filteredPairs).map(
      (p) =>
        `"${pairLabel(p)}",${p.currentRatio.toFixed(4)},${p.zScore.toFixed(3)},${p.mean.toFixed(4)},${p.std.toFixed(4)},${p.pctChange30d.toFixed(2)},${p.pctChange90d.toFixed(2)}`
    );
    const csv = [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pair_ratios_${metric}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [filteredPairs, metric, cf.apply]);

  const detailChartData = useMemo(() => {
    if (!selectedPair || !workbookData || !globalDates) return null;
    const dataA = workbookData.get(selectedPair.tickerA);
    const dataB = workbookData.get(selectedPair.tickerB);
    if (!dataA || !dataB) return null;

    const seriesA: [number, number][] = dataA[metric] || [];
    const seriesB: [number, number][] = dataB[metric] || [];

    const mapA = new Map<number, number>();
    for (const [idx, val] of seriesA) {
      if (val != null && isFinite(val) && val !== 0) mapA.set(idx, val);
    }
    const mapB = new Map<number, number>();
    for (const [idx, val] of seriesB) {
      if (val != null && isFinite(val) && val !== 0) mapB.set(idx, val);
    }

    const sharedIndices: number[] = [];
    for (const [idx] of mapA) if (mapB.has(idx)) sharedIndices.push(idx);
    sharedIndices.sort((a, b) => a - b);

    const ratioSeries: { time: string; value: number }[] = [];
    for (const idx of sharedIndices) {
      if (idx >= globalDates.length) continue;
      const a = mapA.get(idx)!;
      const b = mapB.get(idx)!;
      if (!(a > 0) || !(b > 0)) continue;
      const ratio = a / b;
      if (isFinite(ratio) && !isNaN(ratio)) {
        ratioSeries.push({ time: globalDates[idx], value: ratio });
      }
    }
    if (ratioSeries.length === 0) return null;

    // Rolling log-z over the page's lookback window — same methodology as the
    // table/sparkline (computePairRatios: z of log-ratio vs window mean/σ), so
    // the chart's last value matches the row's Z chip. Warm-up bars are
    // whitespace to keep both charts on one time axis for synced pan/zoom.
    const logVals = ratioSeries.map((p) => Math.log(p.value));
    const n = logVals.length;
    const win = lookback === "all" ? n : Math.min(parseInt(lookback), n);
    const prefix = new Float64Array(n + 1);
    const prefixSq = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      prefix[i + 1] = prefix[i] + logVals[i];
      prefixSq[i + 1] = prefixSq[i] + logVals[i] * logVals[i];
    }
    const zScoreSeries: { time: string; value: number | null }[] = ratioSeries.map((p, i) => {
      if (i < win - 1) return { time: p.time, value: null };
      const sum = prefix[i + 1] - prefix[i + 1 - win];
      const sumSq = prefixSq[i + 1] - prefixSq[i + 1 - win];
      const winMean = sum / win;
      const winStd = Math.sqrt(Math.max(0, sumSq / win - winMean * winMean));
      return { time: p.time, value: winStd === 0 ? 0 : (logVals[i] - winMean) / winStd };
    });

    return { fullRatio: ratioSeries, fullZ: zScoreSeries };
  }, [selectedPair, workbookData, globalDates, metric, lookback]);

  const valueFilterDefs = [
    { label: "Z-Score", vf: vfZScore, set: setVfZScore },
    { label: "Ratio", vf: vfRatio, set: setVfRatio },
    { label: "30d Chg%", vf: vfChg30, set: setVfChg30 },
    { label: "90d Chg%", vf: vfChg90, set: setVfChg90 },
    { label: "Mean", vf: vfMean, set: setVfMean },
    { label: "Std", vf: vfStd, set: setVfStd },
  ];

  // ---- Detail view ----
  if (selectedPair) {
    return (
      <div className="flex h-full bg-background" data-testid="pair-ratios-page">
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="flex items-center gap-3 px-4 py-2 border-b border-border bg-card/50">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs gap-1"
              onClick={() => setSelectedPair(null)}
              data-testid="pair-detail-back"
            >
              <ChevronLeft className="w-3 h-3" /> Back
            </Button>
            <div className="text-sm font-bold font-mono">
              {selectedPair.labelA ?? selectedPair.tickerA} / {selectedPair.labelB ?? selectedPair.tickerB}
            </div>
            <div className="text-[11px] text-muted-foreground">
              Metric: {metricLabel(metric)}
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px] gap-1"
              title={`Open ${pairLabel(selectedPair)} in the Pairs deep-dive (13 charts: prices, log ratio, OLS residual Z, rolling β, beta-adj spread, etc.)`}
              onClick={() => navigateToPairsDetail(selectedPair.tickerA, selectedPair.tickerB, metric)}
              data-testid="open-in-pairs"
            >
              <ExternalLink className="w-3 h-3" /> Open in Pairs
            </Button>
            <div className="flex items-center gap-2 ml-auto">
              <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                <span className="text-muted-foreground">Ratio: </span>
                <span className="font-mono font-bold">{selectedPair.currentRatio.toFixed(4)}</span>
              </div>
              <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                <span className="text-muted-foreground">
                  Z ({LOOKBACK_OPTIONS.find((o) => o.value === lookback)?.label}):{" "}
                </span>
                <span
                  className="font-mono font-bold"
                  style={{ color: zScoreColor(selectedPair.zScore) }}
                >
                  {selectedPair.zScore.toFixed(3)}
                </span>
              </div>
              <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                <span className="text-muted-foreground">μ: </span>
                <span className="font-mono">{selectedPair.mean.toFixed(4)}</span>
              </div>
              <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                <span className="text-muted-foreground">σ: </span>
                <span className="font-mono">{selectedPair.std.toFixed(4)}</span>
              </div>
              {detailChartData && (
                <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                  <span className="text-muted-foreground">Pts: </span>
                  <span className="font-mono">{detailChartData.fullRatio.length}</span>
                </div>
              )}
              <GridProminenceToggle />
            </div>
          </div>
          {detailChartData ? (
            <PairDetailCharts
              ratioSeries={detailChartData.fullRatio}
              zScoreSeries={detailChartData.fullZ}
              indicatorsMap={detailIndicatorsMap}
              onChangeIndicatorsMap={setDetailIndicatorsMap}
              ratioTitle={`Ratio: ${pairLabel(selectedPair)} — ${metricLabel(metric)} (${detailChartData.fullRatio.length} pts)`}
              zScoreTitle={`Z-Score (±2σ bands — ${lookback === "all" ? "full-history" : `rolling ${LOOKBACK_OPTIONS.find((o) => o.value === lookback)?.label}`} log-z, matches table)`}
            />
          ) : (
            <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
              Loading chart data...
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---- List view ----
  return (
    <div className="flex h-full bg-background" data-testid="pair-ratios-page">
      {/* Sidebar */}
      <div className="w-[240px] border-r border-border bg-card flex flex-col flex-shrink-0 overflow-y-auto">
        <div className="px-3 py-2 border-b border-border">
          <div className="text-xs font-bold tracking-tight">Pair Ratios</div>
          <div className="text-[10px] text-muted-foreground mt-0.5">
            {isFiltered ? `${filteredCount} tickers (filtered)` : `${totalCount} tickers (all)`}
          </div>
        </div>
        <div className="p-3 space-y-3 flex-1">
          {/* Metric */}
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Ratio Metric
            </div>
            <Select value={metric} onValueChange={setMetric}>
              <SelectTrigger className="h-7 text-[11px]" data-testid="ratio-metric">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {metricGroups.map(({ category, metrics }) => (
                  <SelectGroup key={category}>
                    <SelectLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">{category}</SelectLabel>
                    {metrics.map((m) => (
                      <SelectItem key={m} value={m}>{metricLabel(m)}</SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </div>
          {/* Lookback */}
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Lookback
            </div>
            <Select value={lookback} onValueChange={setLookback}>
              <SelectTrigger className="h-7 text-[11px]" data-testid="ratio-lookback">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LOOKBACK_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {/* Z-Score Threshold */}
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Z-Score Threshold
            </div>
            <Select
              value={String(zThreshold)}
              onValueChange={(v) => setZThreshold(parseFloat(v))}
            >
              <SelectTrigger className="h-7 text-[11px]" data-testid="ratio-z-thresh">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Z_THRESHOLDS.map((t) => (
                  <SelectItem key={t} value={String(t)}>±{t}σ</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {/* Sort By */}
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Sort By
            </div>
            <Select
              value={sortBy}
              onValueChange={(v) => {
                setSortBy(v);
                // A header click-sort overrides the dropdown (and persists);
                // picking a Sort By must clear it or the dropdown looks dead.
                headerSort.setSort("", "desc");
              }}
            >
              <SelectTrigger className="h-7 text-[11px]" data-testid="ratio-sort">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="zscore">|Z-Score| (extreme first)</SelectItem>
                <SelectItem value="name">Name (A-Z)</SelectItem>
                <SelectItem value="change30">|30d Change|</SelectItem>
                <SelectItem value="change90">|90d Change|</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {/* Show: All / Extreme */}
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Show
            </div>
            <div className="flex gap-1">
              <Button
                variant={filterMode === "all" ? "default" : "secondary"}
                size="sm"
                className="flex-1 h-6 text-[10px]"
                onClick={() => setFilterMode("all")}
              >
                All ({allPairs.length})
              </Button>
              <Button
                variant={filterMode === "extreme" ? "default" : "secondary"}
                size="sm"
                className="flex-1 h-6 text-[10px]"
                onClick={() => setFilterMode("extreme")}
              >
                Extreme ({extremeCount})
              </Button>
            </div>
          </div>
          {/* Value Filters */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider flex items-center gap-1">
                <SlidersHorizontal className="w-3 h-3" /> Value Filters
              </div>
              {hasActiveValueFilters && (
                <button
                  onClick={clearValueFilters}
                  className="text-[9px] text-muted-foreground hover:text-foreground flex items-center gap-0.5 transition-colors"
                  title="Clear all value filters"
                >
                  <X className="w-2.5 h-2.5" /> Reset
                </button>
              )}
            </div>
            {valueFilterDefs.map(({ label, vf, set }) => (
              <div key={label} className="flex items-center gap-1">
                <span
                  className="text-[9px] text-muted-foreground w-[52px] flex-shrink-0 truncate"
                  title={label}
                >
                  {label}
                </span>
                <Input
                  type="text"
                  inputMode="decimal"
                  placeholder="Min"
                  value={vf.min}
                  onChange={(e) => set({ ...vf, min: e.target.value })}
                  className="h-5 text-[10px] font-mono px-1.5 flex-1 min-w-0"
                />
                <Input
                  type="text"
                  inputMode="decimal"
                  placeholder="Max"
                  value={vf.max}
                  onChange={(e) => set({ ...vf, max: e.target.value })}
                  className="h-5 text-[10px] font-mono px-1.5 flex-1 min-w-0"
                />
              </div>
            ))}
            {hasActiveValueFilters && (
              <div className="text-[9px] text-muted-foreground">
                {filteredPairs.length.toLocaleString()} pairs match filters
              </div>
            )}
          </div>
          {/* Summary */}
          <div className="border border-border/30 rounded p-2 bg-card/30 space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Summary
            </div>
            <div className="text-[11px] font-mono space-y-0.5">
              <div>
                Total pairs: <span className="font-bold">{allPairs.length}</span>
              </div>
              <div>
                Above +{zThreshold}σ:{" "}
                <span className="font-bold text-red-400">
                  {allPairs.filter((p) => p.zScore >= zThreshold).length}
                </span>
              </div>
              <div>
                Below -{zThreshold}σ:{" "}
                <span className="font-bold text-green-400">
                  {allPairs.filter((p) => p.zScore <= -zThreshold).length}
                </span>
              </div>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="w-full h-7 text-xs gap-1.5"
            onClick={handleExportCsv}
            disabled={filteredPairs.length === 0}
          >
            <Download className="w-3 h-3" /> Export CSV
          </Button>
        </div>
      </div>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden min-h-0">
        {isLoadingWorkbook ? (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-muted-foreground text-sm">
            <Loader2 className="w-5 h-5 animate-spin" />
            Loading ticker data...
          </div>
        ) : tickerList.length < 2 ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
            Apply a Universe filter with at least 2 tickers to see pair ratios
          </div>
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden min-h-0">
            {/* Search bar */}
            <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border bg-card/50 flex-shrink-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
              <Input
                ref={searchRef}
                type="text"
                placeholder='Search pairs — e.g. "AMT", "AMT/SBAC", "PLD REXR", "WELL/health"'
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-6 text-[11px] font-mono bg-transparent border-none shadow-none focus-visible:ring-0 px-0 placeholder:text-muted-foreground/50"
                data-testid="pair-search"
              />
              {searchQuery && (
                <button
                  onClick={() => {
                    setSearchQuery("");
                    searchRef.current?.focus();
                  }}
                  className="text-muted-foreground hover:text-foreground transition-colors flex-shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              {searchQuery.trim() && (
                <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                  {searchFilteredPairs.length.toLocaleString()} match
                  {searchFilteredPairs.length !== 1 ? "es" : ""}
                </span>
              )}
              {/* Basket legs — add baskets as one side of the ratio */}
              <div className="ml-auto flex-shrink-0 flex items-center gap-1.5">
                <Popover onOpenChange={(o) => { if (!o) setBasketLegFilter(""); }}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className={`h-6 px-2 text-[10px] font-mono gap-1 ${legKeys.length ? "text-amber-300 border-amber-500/40" : ""}`}
                      title="Add baskets as ratio legs: every name ÷ each chosen basket, plus basket ÷ basket"
                      data-testid="ratio-basket-legs"
                    >
                      {refreshingLegs ? <Loader2 className="w-3 h-3 animate-spin" /> : legKeys.length ? <Star className="w-3 h-3 text-amber-400" /> : <Plus className="w-3 h-3" />}
                      {legKeys.length ? `Basket legs (${legKeys.length})` : "Basket legs"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[340px] p-0" align="end">
                    <div className="p-2 border-b border-border space-y-1.5">
                      <div className="text-[11px] font-semibold">Baskets as ratio legs</div>
                      <div className="text-[10px] text-muted-foreground">
                        Each name ÷ each chosen basket, plus basket ÷ basket. Basket values use the basket's own weighting (same as Charts).
                      </div>
                      <Input
                        value={basketLegFilter}
                        onChange={(e) => setBasketLegFilter(e.target.value)}
                        placeholder="Filter baskets…"
                        className="h-6 text-[11px]"
                        data-testid="ratio-basket-legs-filter"
                      />
                      <label className="flex items-center gap-1.5 text-[10px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={basketPairsOnly}
                          onChange={(e) => setBasketPairsOnly(e.target.checked)}
                          data-testid="ratio-basket-pairs-only"
                        />
                        Only show pairs with a basket leg
                      </label>
                    </div>
                    <div className="max-h-[300px] overflow-y-auto py-1">
                      {matchBasketsByName(basketLegFilter, legOptions).map((b) => (
                        <label
                          key={b.id}
                          className="flex items-center gap-1.5 px-2 py-1 text-[11px] hover:bg-accent/50 cursor-pointer"
                          data-testid="ratio-basket-leg-option"
                        >
                          <input type="checkbox" checked={basketLegIds.includes(b.id)} onChange={() => toggleBasketLeg(b.id)} />
                          <span className="font-mono truncate">{b.name}</span>
                          <span className="ml-auto text-[10px] text-muted-foreground whitespace-nowrap">{b.tickers.length} names</span>
                        </label>
                      ))}
                      {legOptions.length === 0 && (
                        <div className="px-2 py-1 text-[11px] text-muted-foreground">No baskets yet — create one on the Baskets page.</div>
                      )}
                    </div>
                    {basketLegIds.length > 0 && (
                      <div className="p-1.5 border-t border-border">
                        <button
                          onClick={() => setBasketLegIds([])}
                          className="text-[10px] text-muted-foreground hover:text-destructive flex items-center gap-1"
                          data-testid="ratio-basket-legs-clear"
                        >
                          <X className="w-2.5 h-2.5" /> Clear basket legs
                        </button>
                      </div>
                    )}
                  </PopoverContent>
                </Popover>
                {/* Basket scope — restricts the pair universe to a basket's members */}
                <BasketScopeSelect scope={basketScope} className="h-6 w-[150px] text-[10px] font-mono" />
              </div>
            </div>
            {/* Table */}
            <ColumnFilterBar cf={cf} shown={colFilteredPairs.length} total={searchFilteredPairs.length} className="px-3 py-1 border-b border-border bg-card/30" />
            <div className="flex-1 overflow-auto">
              <table className="w-full table-fixed text-[11px] font-mono">
                <thead className="sticky top-0 z-10 bg-card border-b border-border">
                  <tr>
                    <th className={`text-left px-3 py-2 font-semibold text-muted-foreground ${legKeys.length ? "w-[260px]" : "w-[140px]"}`}><SortHeader label="Pair (A/B)" columnKey="pair" sort={headerSort} filter={<ColumnFilterButton cf={cf} columnKey="pair" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground w-[90px]"><SortHeader label="Ratio" columnKey="ratio" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="ratio" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground w-[70px]" title="Z of ln(ratio) over the lookback: (ln ratio − mean of ln ratio) ÷ σ of ln ratio. Mean / Std columns are the plain ratio's, so they won't reproduce this Z exactly."><SortHeader label="Z (log)" columnKey="zscore" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="zscore" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground w-[60px]" title="Mean of the ratio (A ÷ B) over the lookback"><SortHeader label="Mean" columnKey="mean" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="mean" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground w-[60px]" title="Standard deviation of the ratio (A ÷ B) over the lookback"><SortHeader label="Std" columnKey="std" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="std" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground w-[65px]"><SortHeader label="30d Chg" columnKey="chg30" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="chg30" rows={searchFilteredPairs} />} /></th>
                    <th className="text-right px-2 py-2 font-semibold text-muted-foreground w-[65px]"><SortHeader label="90d Chg" columnKey="chg90" sort={headerSort} align="right" filter={<ColumnFilterButton cf={cf} columnKey="chg90" rows={searchFilteredPairs} />} /></th>
                    <th className="px-2 py-2 font-semibold text-muted-foreground w-[180px] min-w-[180px] max-w-[180px]">Ratio Z-Score Chart</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedPairs.map((pair, idx) => (
                    <tr
                      key={`${pair.tickerA}-${pair.tickerB}`}
                      className="border-b border-border/20 hover:bg-accent/30 cursor-pointer group"
                      style={{ backgroundColor: zScoreBgColor(pair.zScore) }}
                      onClick={() => openPairOnCharts(pair.tickerA, pair.tickerB, metric)}
                      data-testid={`pair-row-${idx}`}
                    >
                      <td className="px-3 py-1.5 font-bold">
                        <div className="flex items-center">
                          <span className="truncate min-w-0" title={pairLabel(pair)}>
                            <span className={pair.tickerA.startsWith("BASKET:") ? "text-amber-300" : "text-foreground"}>{pair.labelA ?? pair.tickerA}</span>
                            <span className="text-muted-foreground/60">/</span>
                            <span className={pair.tickerB.startsWith("BASKET:") ? "text-amber-300" : "text-foreground"}>{pair.labelB ?? pair.tickerB}</span>
                          </span>
                          <button
                            className="ml-auto pl-1 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-foreground transition-opacity"
                            title="View ratio + z-score detail charts"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedPair(pair);
                            }}
                            data-testid={`pair-detail-btn-${idx}`}
                          >
                            <Maximize2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                      <td className="text-right px-2 py-1.5">{pair.currentRatio.toFixed(3)}</td>
                      <td className="text-right px-2 py-1.5">
                        <span className="font-bold" style={{ color: zScoreColor(pair.zScore) }}>
                          {pair.zScore >= 0 ? "+" : ""}{pair.zScore.toFixed(2)}
                        </span>
                      </td>
                      <td className="text-right px-2 py-1.5 text-muted-foreground">{pair.mean.toFixed(3)}</td>
                      <td className="text-right px-2 py-1.5 text-muted-foreground">{pair.std.toFixed(3)}</td>
                      <td className="text-right px-2 py-1.5">
                        <span
                          style={{
                            color:
                              pair.pctChange30d > 0
                                ? "#22c55e"
                                : pair.pctChange30d < 0
                                ? "#ef4444"
                                : "#94a3b8",
                          }}
                        >
                          {pair.pctChange30d >= 0 ? "+" : ""}{pair.pctChange30d.toFixed(1)}%
                        </span>
                      </td>
                      <td className="text-right px-2 py-1.5">
                        <span
                          style={{
                            color:
                              pair.pctChange90d > 0
                                ? "#22c55e"
                                : pair.pctChange90d < 0
                                ? "#ef4444"
                                : "#94a3b8",
                          }}
                        >
                          {pair.pctChange90d >= 0 ? "+" : ""}{pair.pctChange90d.toFixed(1)}%
                        </span>
                      </td>
                      <td
                        className="px-2 py-0.5 w-[180px] min-w-[180px] max-w-[180px] cursor-zoom-in"
                        title="View ratio + z-score detail charts"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedPair(pair);
                        }}
                        data-testid={`pair-spark-${idx}`}
                      >
                        <PairSparkline pair={pair} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {/* Pagination */}
              {colFilteredPairs.length > 100 && (
                <div className="flex items-center justify-between px-3 py-2 border-t border-border bg-card/50 text-xs">
                  <span className="text-muted-foreground">
                    Showing {page * 100 + 1}–{Math.min((page + 1) * 100, colFilteredPairs.length)} of{" "}
                    {colFilteredPairs.length.toLocaleString()} pairs
                  </span>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" disabled={page === 0} onClick={() => setPage(0)}>First</Button>
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Prev</Button>
                    <span className="px-2 font-mono text-muted-foreground">{page + 1} / {totalPages}</span>
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" disabled={page >= totalPages - 1} onClick={() => setPage((p) => p + 1)}>Next</Button>
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" disabled={page >= totalPages - 1} onClick={() => setPage(totalPages - 1)}>Last</Button>
                  </div>
                </div>
              )}
              {colFilteredPairs.length === 0 && (
                <div className="flex items-center justify-center h-[200px] text-muted-foreground text-sm">
                  {searchFilteredPairs.length > 0
                    ? "No pairs match the column filters"
                    : searchQuery.trim()
                    ? `No pairs matching "${searchQuery.trim()}"`
                    : filterMode === "extreme"
                    ? `No pairs beyond ±${zThreshold}σ`
                    : "No valid pairs found"}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
