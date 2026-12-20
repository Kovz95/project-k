// Consolidated Levels & Trendlines page.
//
// One unified tab (no more Method sub-tab switcher). A single control header +
// method toggles (Horizontal / Moving averages / Fibonacci / Diagonal trendlines)
// with each method's full config, and ONE "Run" that per ticker: detects S/R
// levels + diagonal trendlines AND finds recent crossings. Results show a
// per-ticker Detector (merged chart overlaying all four method types + combined
// levels/trendlines detail tables) on top, and the Crossing Screener table below,
// both filled by the same Run.
import { GlobalPickButton } from "@/components/GlobalTickerPicker";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { useState, useEffect, useMemo, useRef, useCallback, type ReactNode } from "react";
import { useAppContext } from "@/lib/appContext";
import { useUniverse } from "@/lib/universeContext";
import { serializeClassFilters } from "@/lib/classFilterCore";
import type { AlertUniverse } from "@shared/alerts";
import { alertUniverseOfScope } from "@/lib/scopeResolve";
import { useBaskets } from "@/lib/baskets";
import { fetchWorkbookTickers } from "@/lib/fetchWorkbookTickers";
import { getDateRangeFromPreset } from "@/lib/datePresets";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { AlertMeButton } from "@/components/AlertMeButton";
import MetricChangeControl from "@/components/MetricChangeControl";
import { normalizeMetricParam, isPriceMetric } from "@shared/metricChange";
import { primeSignalMetric } from "@/lib/signalSeries";
import { fetchGlobalDates } from "@/lib/fetchGlobalDates";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { sliceDateRange } from "@/lib/sliceDateRange";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { isBasketTicker, extractBasketId, basketDisplayName } from "@/lib/basketUtils";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { DATE_PRESETS } from "@/lib/datePresets";
import { computeAllMAs } from "@/lib/maUtils";
import { D as DEFAULT_SR_CONFIG, d as detectSRLevels } from "@/components/SupportResistance";
import { MA_TYPES } from "@/lib/maEngine";
import { d as detectTrendlines, D as DEFAULT_TRENDLINE_CONFIG } from "@/lib/trendlines";
import { g as getYahooPairsRatio } from "@/lib/yahooPairsRatio";
import { C as ClassificationFiltersWithSource } from "@/components/ClassificationFiltersWithSource";
import { u as useGlobalUniverse } from "@/lib/globalUniverse";
import { filterTickersByClassification } from "@/lib/filterTickersByClassification";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useGroupScope } from "@/lib/useGroupScope";
import { LevelRankPanel } from "@/components/LevelRankPanel";
import { hasScopeFilters, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { TableWindow, SpacerRow } from "@/components/TableWindow";
import { SkippedNames } from "@/components/SkippedNames";
import { forEachBounded, pairCountOf, pairsOf, scopeSymbol, scopeTargets, sessionRows } from "@/lib/boundedRun";
import { displaySymbolOf } from "@shared/priceSymbol";
import { useTableSort, SortHeader } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { futureWeekdays } from "@/lib/futureWeekdays";
import { useGridColor } from "@/lib/gridPref";
import GridProminenceToggle from "@/components/GridProminenceToggle";
import IndicatorsPanel, { cloneIndicators } from "@/components/IndicatorsPanel";
import { renderBandIndicators } from "@/lib/bandIndicators";
import { useAlertStoreRev } from "@/lib/indicatorInstances";
import type { ActiveIndicators } from "@/components/ChartPane";
import { Anchor, ChevronDown, ChevronRight, TrendingUp } from "lucide-react";
import DateInput from "@/components/DateInput";
import { detectChartPatterns } from "@/lib/detectChartPatterns";
import { patternBreakouts, KEY_DEFAULTS, lastCross, selectKeyLevels, selectKeyPatterns, patternBounds, patternTrigger } from "@/lib/keyTechnicals";
import {
  MIN_BARS, scanLevelsItem, sortCrossRows, getLevelSeries, getTrendlineValue, getLevelLabel, volumeRatioAt,
  type LevelsScanParams, type LevelsItemResult, type TickerMeta, type CrossResult, type DetectorBars, type DetectorResult, type SkippedEntry,
} from "@/lib/levelsScreenEngine";
import {
  createChart,
  CandlestickSeries,
  CrosshairMode,
  ColorType,
  LineSeries,
  LineStyle,
} from "lightweight-charts";
import { createThemedChart } from "@/lib/themedChart";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { BacktestInUniversalButton } from "@/components/BacktestInUniversalButton";
import { LEVELS_SIGNALS } from "@/lib/universalHandoff";
import { pairKeyOf } from "@/lib/seedPane";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { getHint } from "@/lib/hints/types";
import "@/lib/hints/levelsTrendlines"; // registers the page's control hints

// ─── Constants ───────────────────────────────────────────────────────────────

const ALL_MA_TYPES: string[] = [...MA_TYPES];
const ALL_MA_PERIODS = [10, 20, 50, 100, 150, 200];

// ─── Types ───────────────────────────────────────────────────────────────────



// ─── Column filters (values in DISPLAYED units: fractions shown as % are ×100) ──

interface LevelRow { level: any; originalIdx: number; dist: number; isResistance: boolean }

/** Rows kept in the session copy. Detector rows carry their bars, so far fewer fit. */
const MAX_SESSION_ROWS = 5000;
const MAX_SESSION_DET_ROWS = 150;
/** Past this many items a run drops each name's bars and reloads them on demand. */
const MAX_RUN_WITH_BARS = 400;
const NO_BARS: DetectorBars = { dates: [], closes: [], highs: [], lows: [] };
interface LineRow { line: any; originalIdx: number }

/** Plain-English column header label with an instant hover definition from the page hint
 *  catalog (lib/hints/levelsTrendlines.ts; docs/plain-english-headers-plan.md §E7). */
function HL({ id, children }: { id: string; children: ReactNode }) {
  return <Hinted id={id} span><span className="whitespace-normal leading-tight">{children}</span></Hinted>;
}

const DET_COLUMNS: FilterColumn<DetectorResult>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "currentPrice", type: "num", label: "Last price", get: (r) => r.currentPrice },
  { key: "totalLevels", type: "num", label: "Levels found", get: (r) => r.totalLevels },
  { key: "levelScore", type: "num", label: "Best level score", get: (r) => (r.topLevels[0] ? r.topLevels[0].compositeScore * 100 : null) },
  { key: "totalLines", type: "num", label: "Trendlines kept", get: (r) => r.totalLines },
  { key: "lineScore", type: "num", label: "Best trendline score", get: (r) => (r.topLines[0] ? r.topLines[0].compositeScore * 100 : null) },
];
const SR_COLUMNS: FilterColumn<LevelRow>[] = [
  { key: "type", type: "cat", label: "Type", get: (r) => levelLabel(r.level) },
  { key: "sr", type: "cat", label: "Side", get: (r) => (r.isResistance ? "R" : "S") },
  { key: "price", type: "num", label: "Level price", get: (r) => r.level.price },
  { key: "dist", type: "num", label: "Level vs price %", get: (r) => r.dist * 100 },
  { key: "touches", type: "num", label: "Touches", get: (r) => r.level.touchCount },
  { key: "bounce", type: "num", label: "% touches reversed", get: (r) => r.level.bounceReverseRate * 100 },
  { key: "avgBounce", type: "num", label: "Avg bounce %", get: (r) => r.level.avgBounceMagnitudePct },
  { key: "hold", type: "num", label: "% touches held", get: (r) => r.level.holdRate * 100 },
  { key: "days", type: "num", label: "Days since touch", get: (r) => r.level.daysSinceLastTouch },
  { key: "score", type: "num", label: "Level strength", get: (r) => r.level.compositeScore * 100 },
];
const TL_COLUMNS: FilterColumn<LineRow>[] = [
  { key: "kind", type: "cat", label: "Side", get: (r) => (r.line.kind === "resistance" ? "R" : "S") },
  { key: "slope", type: "num", label: "Slope % / yr", get: (r) => r.line.slopePctPerYear * 100 },
  { key: "touches", type: "num", label: "Touches", get: (r) => r.line.touchCount },
  { key: "rSquared", type: "num", label: "Fit (R²) %", get: (r) => r.line.rSquared * 100 },
  { key: "span", type: "num", label: "Span (bars)", get: (r) => r.line.spanBars },
  { key: "days", type: "num", label: "Days since touch", get: (r) => r.line.daysSinceLastTouch },
  { key: "broken", type: "bool", label: "Broken", get: (r) => !!r.line.broken },
  { key: "score", type: "num", label: "Line strength", get: (r) => r.line.compositeScore * 100 },
];
const STATUS_LABEL: Record<CrossResult["status"], string> = { broke: "Broke", intact: "Intact", forming: "Forming", failed: "Failed" };
const CROSS_COLUMNS: FilterColumn<CrossResult>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "kind", type: "text", label: "Kind", get: (r) => r.subtype },
  { key: "status", type: "cat", label: "Status", get: (r) => STATUS_LABEL[r.status] },
  { key: "direction", type: "cat", label: "Direction", get: (r) => r.direction },
  { key: "candlesAgo", type: "num", label: "Bars since break", get: (r) => r.candlesAgo },
  { key: "crossDate", type: "date", label: "Break date", get: (r) => r.crossDate },
  { key: "closeAtCross", type: "num", label: "Close on break bar", get: (r) => r.closeAtCross },
  { key: "levelValueAtCross", type: "num", label: "Level at break", get: (r) => r.levelValueAtCross },
  { key: "currentPrice", type: "num", label: "Last price", get: (r) => r.currentPrice },
  { key: "distancePct", type: "num", label: "Price vs level now %", get: (r) => r.distancePct * 100 },
  { key: "volRatio", type: "num", label: "Break vol. vs 20-bar avg (×)", get: (r) => r.volRatio ?? null },
  { key: "score", type: "num", label: "Break score (0–1)", get: (r) => r.score },
];

// ─── Helpers (crossing detection — shared by the run pipeline) ────────────────


// ─── Helpers (presentation — replicated from the SR / Trendlines panels) ──────

function levelLabel(level: any): string {
  if (level.type === "ma") return `${level.maType ?? "MA"} ${level.maPeriod ?? ""}`.trim();
  if (level.type === "fib") return `Fib ${((level.fibLevel ?? 0) * 100).toFixed(1)}%`;
  return "Horizontal";
}

function pctSigned(v: number): string {
  return `${v >= 0 ? "+" : ""}${(v * 100).toFixed(2)}%`;
}

function scoreBg(score: number): string {
  if (score >= 0.7) return "rgba(34,197,94,0.20)";
  if (score >= 0.5) return "rgba(234,179,8,0.20)";
  if (score >= 0.3) return "rgba(249,115,22,0.20)";
  return "rgba(239,68,68,0.15)";
}

// futureWeekdays now lives in @/lib/futureWeekdays (shared with
// SupportResistance + Trendlines).

// ─── Combined chart — overlays candles + horizontal/fib price lines + MA line
//     series + diagonal trendline segments + future projection + touch markers ─

interface CombinedChartProps {
  /** "$" for price (default); "" for a metric's levels (P8), e.g. a P/FFO multiple. */
  unitPrefix?: string;
  bars: DetectorBars;
  levels: any[];
  lines: any[];
  ticker: string;
  height?: number;
  futureBars?: number;
  /** Canonical indicators-panel config for this chart — rendered via the
   *  shared band renderer (lib/bandIndicators, same as Macro). */
  activeIndicators?: ActiveIndicators;
  /** "As-of anchor" pick mode (Charts-tab parity): a bar click reports its date. */
  anchorPickActive?: boolean;
  onAnchorPick?: (date: string) => void;
}

function CombinedChart({ bars, levels, lines, ticker, height = 480, futureBars = 60, activeIndicators, anchorPickActive, onAnchorPick, unitPrefix = "$" }: CombinedChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<any>(null);
  // Read by the click handler through a ref so arming pick mode never rebuilds the chart.
  const anchorPickRef = useRef({ active: !!anchorPickActive, onPick: onAnchorPick });
  anchorPickRef.current = { active: !!anchorPickActive, onPick: onAnchorPick };
  const candleSeriesRef = useRef<any>(null);
  const priceLineRefs = useRef<any[]>([]);
  const lineSeriesRefs = useRef<any[]>([]);
  const indicatorSeriesRefs = useRef<any[]>([]);
  const gridColor = useGridColor("rgba(75,85,99,0.15)");
  // Stable key so the effect fires only when indicator VALUES change.
  const indicatorsKey = useMemo(() => JSON.stringify(activeIndicators ?? {}), [activeIndicators]);
  const alertRev = useAlertStoreRev(activeIndicators); // the Alert store's server answers

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createThemedChart(el, {
      width: el.clientWidth,
      height,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#9ca3af", fontSize: 11, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" },
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "rgba(75,85,99,0.3)" },
      timeScale: { borderColor: "rgba(75,85,99,0.3)", timeVisible: false, secondsVisible: false, minBarSpacing: 0.05 },
    });
    chartRef.current = chart;
    const cs = chart.addSeries(CandlestickSeries, { upColor: "#22c55e", downColor: "#ef4444", borderVisible: false, wickUpColor: "#22c55e", wickDownColor: "#ef4444", priceFormat: { type: "price", precision: 2, minMove: 0.01 } } as any);
    candleSeriesRef.current = cs;
    chart.subscribeClick((param: any) => {
      const pick = anchorPickRef.current;
      if (pick.active && param?.time != null) pick.onPick?.(String(param.time));
    });
    const ro = new ResizeObserver(() => { if (containerRef.current && chartRef.current) chartRef.current.applyOptions({ width: containerRef.current.clientWidth }); });
    ro.observe(el);
    return () => { ro.disconnect(); chart.remove(); chartRef.current = null; candleSeriesRef.current = null; priceLineRefs.current = []; lineSeriesRefs.current = []; indicatorSeriesRefs.current = []; };
  }, [height]);

  // Indicators (canonical panel config) — the chart persists across effect
  // runs, so remove this effect's own series before re-rendering.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const s of indicatorSeriesRefs.current) { try { chart.removeSeries(s); } catch {} }
    indicatorSeriesRefs.current = [];
    if (!activeIndicators || Object.keys(activeIndicators).length === 0) return;
    const data: { time: string; value: number }[] = [];
    for (let i = 0; i < bars.dates.length; i++) {
      const v = bars.closes[i];
      if (Number.isFinite(v)) data.push({ time: bars.dates[i], value: v });
    }
    try {
      renderBandIndicators(chart, data, activeIndicators, (s) => indicatorSeriesRefs.current.push(s));
    } catch { /* indicators must never blank the levels chart */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, indicatorsKey, height, alertRev]);

  // Grid prominence restyle (rebuilding the chart here would orphan the
  // candle/overlay effects keyed on bars/levels, so restyle in place).
  useEffect(() => {
    chartRef.current?.applyOptions({ grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } } });
  }, [gridColor]);

  // Candlesticks
  useEffect(() => {
    const cs = candleSeriesRef.current;
    if (!cs) return;
    const n = bars.dates.length;
    const data: any[] = [];
    let prev = bars.closes[0] ?? 0;
    for (let i = 0; i < n; i++) {
      const c = bars.closes[i], h = bars.highs[i], lo = bars.lows[i];
      if (!Number.isFinite(c) || !Number.isFinite(h) || !Number.isFinite(lo)) continue;
      data.push({ time: bars.dates[i], open: i === 0 ? c : prev, high: h, low: lo, close: c });
      prev = c;
    }
    cs.setData(data);
    chartRef.current?.timeScale().fitContent();
  }, [bars]);

  // Overlays: SR levels + trendlines
  useEffect(() => {
    const cs = candleSeriesRef.current;
    const chart = chartRef.current;
    if (!cs || !chart) return;
    for (const pl of priceLineRefs.current) { try { cs.removePriceLine(pl); } catch {} }
    priceLineRefs.current = [];
    for (const s of lineSeriesRefs.current) { try { chart.removeSeries(s); } catch {} }
    lineSeriesRefs.current = [];

    const n = bars.dates.length;
    if (n === 0) return;
    const lastClose = bars.closes[bars.closes.length - 1];
    const lastDate = bars.dates[n - 1];

    // ── Horizontal / MA / Fib levels ──
    const safeLevels = (levels || []).filter(Boolean);
    const hasHorizOrFib = safeLevels.some((l) => l.type === "horizontal" || l.type === "fib");
    const levelFutureDates = futureBars > 0 && hasHorizOrFib ? futureWeekdays(lastDate, futureBars) : [];
    safeLevels.forEach((level, idx) => {
      const isAbove = level.price > lastClose;
      const color = isAbove ? "#ef4444" : "#22c55e";
      const futureColor = isAbove ? "#fca5a5" : "#86efac";
      const label = `${levelLabel(level)} @ ${unitPrefix}${level.price.toFixed(2)} · ${(level.compositeScore * 100).toFixed(1)}`;
      if (level.type === "horizontal" || level.type === "fib") {
        const pl = cs.createPriceLine({ price: level.price, color, lineWidth: 2, lineStyle: level.type === "fib" ? LineStyle.Dashed : LineStyle.Solid, axisLabelVisible: idx === 0, title: label });
        priceLineRefs.current.push(pl);
        if (levelFutureDates.length > 0) {
          const futData = [{ time: lastDate, value: level.price }, ...levelFutureDates.map((d: string) => ({ time: d, value: level.price }))];
          try {
            const fs = chart.addSeries(LineSeries, { color: futureColor, lineWidth: 2, lineStyle: LineStyle.Dotted, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null });
            fs.setData(futData);
            lineSeriesRefs.current.push(fs);
          } catch {}
        }
      } else if (level.type === "ma" && level.maType && level.maPeriod) {
        try {
          // The line lib/srLevels found the level on (Charts' MA of this type; the old copy knew no upper-case name).
          const maVals = computeAllMAs(bars.closes, level.maPeriod, level.maType, { highs: bars.highs, lows: bars.lows });
          const maData: any[] = [];
          for (let i = 0; i < maVals.length; i++) {
            const v = maVals[i];
            if (v !== null && Number.isFinite(v)) maData.push({ time: bars.dates[i], value: v });
          }
          const ms = chart.addSeries(LineSeries, { color, lineWidth: 2, priceLineVisible: false, lastValueVisible: idx === 0, title: idx === 0 ? label : "" });
          ms.setData(maData);
          lineSeriesRefs.current.push(ms);
        } catch {
          try {
            const pl = cs.createPriceLine({ price: level.price, color, lineWidth: 2, lineStyle: LineStyle.Dotted, axisLabelVisible: idx === 0, title: label });
            priceLineRefs.current.push(pl);
          } catch {}
        }
      }
    });
    // First horizontal/fib level's touch markers
    const firstHorizOrFib = safeLevels.find((l) => l && l.touches && l.touches.length > 0 && (l.type === "horizontal" || l.type === "fib"));
    if (firstHorizOrFib) {
      try {
        const touchData = firstHorizOrFib.touches.filter((t: any) => t.date).map((t: any) => ({ time: t.date, value: firstHorizOrFib.price }))
          .sort((a: any, b: any) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))
          .filter((t: any, i: number, arr: any[]) => i === 0 || arr[i - 1].time !== t.time);
        if (touchData.length > 0) {
          const ts = chart.addSeries(LineSeries, { color: "rgba(250,204,21,0.9)", lineWidth: 1, lineStyle: LineStyle.Dotted, pointMarkersVisible: true, pointMarkersRadius: 3, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
          ts.setData(touchData);
          lineSeriesRefs.current.push(ts);
        }
      } catch {}
    }

    // ── Diagonal trendlines ──
    const safeLines = (lines || []).filter(Boolean);
    const lineFutureDates = futureBars > 0 ? futureWeekdays(lastDate, futureBars) : [];
    safeLines.forEach((line, idx) => {
      const color = line.kind === "resistance" ? "#ef4444" : "#22c55e";
      const style = line.broken ? LineStyle.Dashed : LineStyle.Solid;
      const histPoints: any[] = [];
      for (let i = line.i1; i < n; i++) {
        const val = line.price1 + line.slope * (i - line.i1);
        if (Number.isFinite(val) && val > 0) histPoints.push({ time: bars.dates[i], value: val });
      }
      const futurePoints: any[] = [];
      for (let fi = 0; fi < lineFutureDates.length; fi++) {
        const barOffset = n - 1 + fi + 1 - line.i1;
        const val = line.price1 + line.slope * barOffset;
        if (Number.isFinite(val) && val > 0) futurePoints.push({ time: lineFutureDates[fi], value: val });
      }
      const label = `${line.kind === "resistance" ? "R" : "S"} ${(line.slopePctPerYear * 100).toFixed(1)}%/yr · ${(line.compositeScore * 100).toFixed(0)}${line.broken ? " · BROKEN" : ""}`;
      if (histPoints.length > 0) {
        const s = chart.addSeries(LineSeries, { color, lineWidth: 2, lineStyle: style, priceLineVisible: false, lastValueVisible: idx === 0, title: idx === 0 && safeLevels.length === 0 ? label : "" });
        s.setData(histPoints);
        lineSeriesRefs.current.push(s);
      }
      if (futurePoints.length > 0) {
        const combined = histPoints.length > 0 ? [histPoints[histPoints.length - 1], ...futurePoints] : futurePoints;
        const futureColor = line.kind === "resistance" ? "#fca5a5" : "#86efac";
        const fs = chart.addSeries(LineSeries, { color: futureColor, lineWidth: 2, lineStyle: LineStyle.Dotted, priceLineVisible: false, lastValueVisible: false, title: "" });
        fs.setData(combined);
        lineSeriesRefs.current.push(fs);
      }
      if (idx === 0 && line.touches && line.touches.length > 0) {
        try {
          const touchData = line.touches
            .filter((t: any) => t.date && Number.isFinite(t.projectedValue))
            .map((t: any) => ({ time: t.date, value: t.projectedValue }))
            .sort((a: any, b: any) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))
            .filter((t: any, i: number, arr: any[]) => i === 0 || arr[i - 1].time !== t.time);
          if (touchData.length > 0) {
            const ts = chart.addSeries(LineSeries, { color: "rgba(250,204,21,0.95)", lineWidth: 1, lineStyle: LineStyle.Dotted, pointMarkersVisible: true, pointMarkersRadius: 4, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
            ts.setData(touchData);
            lineSeriesRefs.current.push(ts);
          }
        } catch {}
      }
    });
  }, [levels, lines, bars, futureBars]);

  const nSel = (levels?.length || 0) + (lines?.length || 0);
  const futureLabel = futureBars > 0 ? ` · projected ${futureBars}b forward` : "";
  return (
    <div className="border border-border rounded bg-card p-2">
      <div className="text-[10px] font-mono text-muted-foreground mb-1">
        {ticker} · {nSel > 0 ? `${levels?.length || 0} level${(levels?.length || 0) === 1 ? "" : "s"} + ${lines?.length || 0} trendline${(lines?.length || 0) === 1 ? "" : "s"} plotted${futureLabel}` : "select levels / trendlines from the tables above"}
      </div>
      <div ref={containerRef} style={{ width: "100%", height: `${height}px` }} data-testid="lt-combined-chart" />
    </div>
  );
}

// ─── Main consolidated component ──────────────────────────────────────────────

export default function LevelsAndTrendlines() {
  const [allTickers, setAllTickers] = useState<TickerMeta[]>([]);
  const { universeTickers, filters, search, manualTickers } = useAppContext();
  // Universe narrowing the nightly alert can't re-resolve (geo / liquidity) → frozen list.
  const { nationFilter, exchangeFilter, advFilter, universeBasketId } = useUniverse();
  const { baskets, getBasket } = useBaskets();

  useEffect(() => {
    fetchWorkbookTickers()
      .then((tickers: any[]) => setAllTickers(tickers as TickerMeta[]))
      .catch(() => {});
  }, []);

  // ── Source / mode ──
  const [source, setSource] = useState("universe");
  const [basketId, setBasketId] = useState("");
  const [singleTicker, setSingleTicker] = useState("");
  const [pairTickerA, setPairTickerA] = useState("");
  const [pairTickerB, setPairTickerB] = useState("");
  const [pcFilters, setPcFilters] = useState(() => ({
    economy: new Set<string>(),
    sector: new Set<string>(),
    subsector: new Set<string>(),
    industryGroup: new Set<string>(),
    industry: new Set<string>(),
    subindustry: new Set<string>(),
  }));
  const [pcClassSearch, setPcClassSearch] = useState("");
  const [pcManualTickers, setPcManualTickers] = useState(() => new Set<string>());
  const [pcSource, setPcSource] = useState("workbook");
  const { metas: universeMetas } = useGlobalUniverse();

  const PC_WARN_PAIRS = 50;
  // The app's universe filter narrows the workbook; the group scope adds source,
  // levels, geography and typed names (docs/group-scope-plan.md).
  const universeWorkbook = useMemo(
    () => (universeTickers ? allTickers.filter((t) => universeTickers.has(t.ticker)) : allTickers),
    [allTickers, universeTickers],
  );
  const group = useGroupScope(universeWorkbook as ScopeRow[], "cs-universe-filter");
  // A template's exact saved list (lib/universePin): replaces the universe /
  // basket run list, or the pair-combo legs. Single and Pair are one name.
  const universePin = useUniversePin();

  const [showLevelRank, setShowLevelRank] = useState(false);
  const [datePreset, setDatePreset] = useState("3y");
  const [dateRange, setDateRange] = useState(() => getDateRangeFromPreset("3y"));
  // "As of": run the detectors on the bars up to this date (the preset's span
  // ending there), so the screen shows what it would have shown that day.
  // Empty = today. Nightly alerts can't take it (they run on each night's data).
  const [asOfDate, setAsOfDate] = useState("");
  const scanDateRange = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) return dateRange;
    const end = new Date(asOfDate + "T23:59:59Z");
    const span = Math.max(1, dateRange.end.getTime() - dateRange.start.getTime());
    return { start: new Date(end.getTime() - span), end };
  }, [asOfDate, dateRange]);
  const [timeframe, setTimeframe] = useState("daily");

  // ── Method toggles ──
  const [scanHorizontal, setScanHorizontal] = useState(true);
  const [scanMA, setScanMA] = useState(true);
  const [scanFib, setScanFib] = useState(true);
  const [scanTrendlines, setScanTrendlines] = useState(true);
  const [scanDonchian, setScanDonchian] = useState(true);
  const [donchianNs, setDonchianNs] = useState<number[]>([20, 55, 252]);
  const [scanSqueeze, setScanSqueeze] = useState(true);
  const [squeezePctile, setSqueezePctile] = useState(20);
  // Chart-pattern breakouts: close through the pattern's trigger (neckline / boundary).
  const [scanPatterns, setScanPatterns] = useState(true);
  // Levels on a metric (P8): "close" = price. Pairs keep their ratio.
  const [levelsMetric, setLevelsMetric] = useState<string>("close");
  const metricSel = isPriceMetric(levelsMetric) || source === "pair" || source === "pairCombo" ? null : levelsMetric;
  /** The metric the shown rows were found on (null = price): Charts hand-offs open that series. */
  const [ranMetric, setRanMetric] = useState<string | null>(null);
  const [patternSens, setPatternSens] = useState(KEY_DEFAULTS.patternSensitivity);
  // MACD S/R levels (lib/macdSrLevels, ChartPrime port) — off by default so
  // existing nightly Levels alerts keep their row counts.
  const [scanMacdSr, setScanMacdSr] = useState(false);
  const [macdSrFast, setMacdSrFast] = useState(12);
  const [macdSrSlow, setMacdSrSlow] = useState(26);
  const [macdSrSignal, setMacdSrSignal] = useState(9);
  const [macdSrOscMa, setMacdSrOscMa] = useState<"EMA" | "SMA">("EMA");
  const [macdSrSigMa, setMacdSrSigMa] = useState<"EMA" | "SMA">("EMA");
  const [macdSrBreakRule, setMacdSrBreakRule] = useState<"wick" | "close">("wick");
  const macdSrConfig = useMemo(() => ({ fast: macdSrFast, slow: macdSrSlow, signal: macdSrSignal, oscMa: macdSrOscMa, sigMa: macdSrSigMa, breakRule: macdSrBreakRule }), [macdSrFast, macdSrSlow, macdSrSignal, macdSrOscMa, macdSrSigMa, macdSrBreakRule]);
  const anyLevelScan = scanHorizontal || scanMA || scanFib;
  const anyBreakoutScan = (scanDonchian && donchianNs.length > 0) || scanSqueeze || scanPatterns;
  const anyDetector = anyLevelScan || scanTrendlines || anyBreakoutScan || scanMacdSr;
  const toggleDonchianN = (n: number) => setDonchianNs((prev) => (prev.includes(n) ? prev.filter((x) => x !== n) : [...prev, n].sort((a, b) => a - b)));

  // ── Shared params ──
  // Crossing-screener window in bars. Defaulted to 1 for a long time, which made
  // "No crossings" the normal first impression on every ticker (verified twice
  // in the detection audit); ~a month of bars is a useful first view. Saved
  // workspaces keep whatever value they persisted (see hydrateState).
  const [lookback, setLookback] = useState(20);
  // A break needs a close at least this % beyond the line (and price must clear the
  // line by the same margin before it can break back) — no whipsaw "breaks".
  const [breakPctUi, setBreakPctUi] = useState(KEY_DEFAULTS.breakPct * 100);
  // Also list what's still in play: key S/R levels + trendlines that haven't
  // broken, key patterns still forming, and patterns that failed.
  const [includeCurrent, setIncludeCurrent] = useState(true);
  const [minScore, setMinScore] = useState(0);
  const [minVolX, setMinVolX] = useState(0);
  // Main lines only (approved budget: top 3 per kind) — minor lines flood the screener.
  const [topN, setTopN] = useState(KEY_DEFAULTS.maxDiagonals);
  const [futureBars, setFutureBars] = useState(60);

  // ── S/R detection knobs ──
  const [srTolerancePct, setSrTolerancePct] = useState(0.5);
  const [srBounceThresholdPct, setSrBounceThresholdPct] = useState(1.5);
  const [srBounceLookahead, setSrBounceLookahead] = useState(5);
  const [srHoldBars, setSrHoldBars] = useState(5);
  const [srMinTouches, setSrMinTouches] = useState(3);
  const [srPivotLeft, setSrPivotLeft] = useState(5);
  const [srPivotRight, setSrPivotRight] = useState(5);
  const [maTypesList, setMaTypesList] = useState<string[]>((DEFAULT_SR_CONFIG as any).maTypes);
  const [maPeriodsList, setMaPeriodsList] = useState<number[]>((DEFAULT_SR_CONFIG as any).maPeriods);
  const toggleMaType = (t: string) => setMaTypesList((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
  const toggleMaPeriod = (p: number) => setMaPeriodsList((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p].sort((a, b) => a - b)));

  // ── Trendline detection knobs ──
  // TradingView "Trend Lines v2" knobs (lib/tvTrendlines): pivot period, pivots to check, tolerance %.
  const [tlTvPeriod, setTlTvPeriod] = useState(20);
  const [tlTvCount, setTlTvCount] = useState(3);
  const [tlTvTolPct, setTlTvTolPct] = useState(0);
  const [tlFilterBroken, setTlFilterBroken] = useState(false);

  const srConfig = useMemo(
    () => ({
      ...(DEFAULT_SR_CONFIG as any),
      tolerancePct: srTolerancePct / 100,
      bounceThresholdPct: srBounceThresholdPct / 100,
      bounceLookahead: srBounceLookahead,
      holdBars: srHoldBars,
      minTouches: srMinTouches,
      pivotLeft: srPivotLeft,
      pivotRight: srPivotRight,
      enableHorizontal: scanHorizontal,
      enableMA: scanMA,
      enableFib: scanFib,
      maTypes: maTypesList,
      maPeriods: maPeriodsList,
    }),
    [srTolerancePct, srBounceThresholdPct, srBounceLookahead, srHoldBars, srMinTouches, srPivotLeft, srPivotRight, scanHorizontal, scanMA, scanFib, maTypesList, maPeriodsList]
  );

  const trendlineConfig = useMemo(
    () => ({
      ...(DEFAULT_TRENDLINE_CONFIG as any),
      tvPivotPeriod: tlTvPeriod,
      tvPivotCount: tlTvCount,
      tvTolPct: tlTvTolPct / 100,
      topN,
      filterBrokenLines: tlFilterBroken,
    }),
    [tlTvPeriod, tlTvCount, tlTvTolPct, topN, tlFilterBroken]
  );

  // ── Run state ──
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [results, setResults] = useState<CrossResult[]>([]);
  const [detResults, setDetResults] = useState<DetectorResult[]>([]);
  const [skipped, setSkipped] = useState<SkippedEntry[]>([]);
  const cancelRef = useRef(false);
  // What the last run scanned with, so a name's bars can be reloaded on demand.
  const lastRun = useRef<{ params: LevelsScanParams; globalDates: string[] } | null>(null);
  const runTokenRef = useRef(0);

  // ── Detector view state ──
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  // Canonical indicators panel: per-ticker indicator configs for the merged
  // chart (rendered via the shared band renderer inside CombinedChart).
  const [indicatorsMap, setIndicatorsMap] = useState<Record<string, ActiveIndicators>>({});
  // "As-of anchor" pick mode (Charts-tab parity): the next bar click on the
  // expanded chart anchors its Fractal Trendlines (auto-enabled, n 10 daily)
  // and, when on, its Trendlines v2 at that date.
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
  const [showIndicators, setShowIndicators] = useState(false);
  const [detectorCollapsed, setDetectorCollapsed] = useState(false);
  const [screenerCollapsed, setScreenerCollapsed] = useState(false);

  const exportScreenerCsv = useCallback((rows: CrossResult[]) => {
    if (rows.length === 0) return;
    const headers = [
      "ticker", "kind", "subtype", "status", "direction", "candles_ago", "cross_date",
      "close_at_cross", "level_at_cross", "current_price", "distance_pct", "vol_ratio", "score",
    ];
    const dataRows = rows.map((r) => [
      r.ticker, r.kind, `"${r.subtype.replace(/"/g, '""')}"`, r.status, r.direction, r.candlesAgo ?? "", r.crossDate,
      Number.isFinite(r.closeAtCross) ? r.closeAtCross : "", r.levelValueAtCross, r.currentPrice, r.distancePct, r.volRatio ?? "", r.score,
    ]);
    const csv = [headers.join(","), ...dataRows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `crossing-screener-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);
  const [selectedLevelIdxs, setSelectedLevelIdxs] = useState<Record<string, Set<number>>>({});
  const [selectedLineIdxs, setSelectedLineIdxs] = useState<Record<string, Set<number>>>({});
  const [levelSort, setLevelSort] = useState({ key: "score", dir: "desc" });
  const [lineSort, setLineSort] = useState({ key: "score", dir: "desc" });
  const [outerSort, setOuterSort] = useState({ key: "bestScore", dir: "desc" });

  const toggleLevelSort = useCallback((key: string) => {
    setLevelSort((prev) => (prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "rank" || key === "type" || key === "sr" ? "asc" : "desc" }));
  }, []);
  const toggleLineSort = useCallback((key: string) => {
    setLineSort((prev) => (prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "rank" || key === "kind" || key === "broken" ? "asc" : "desc" }));
  }, []);
  const toggleOuterSort = useCallback((key: string) => {
    setOuterSort((prev) => (prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "ticker" ? "asc" : "desc" }));
  }, []);
  const levelSI = (k: string) => (levelSort.key === k ? (levelSort.dir === "asc" ? " ↑" : " ↓") : "");
  const lineSI = (k: string) => (lineSort.key === k ? (lineSort.dir === "asc" ? " ↑" : " ↓") : "");
  const outerSI = (k: string) => (outerSort.key === k ? (outerSort.dir === "asc" ? " ↑" : " ↓") : "");

  const toggleLevelSelection = useCallback((ticker: string, idx: number) => {
    setSelectedLevelIdxs((prev) => {
      const cur = prev[ticker] ? new Set(prev[ticker]) : new Set([0]);
      if (cur.has(idx)) cur.delete(idx); else cur.add(idx);
      return { ...prev, [ticker]: cur };
    });
  }, []);
  const toggleLineSelection = useCallback((ticker: string, idx: number) => {
    setSelectedLineIdxs((prev) => {
      const cur = prev[ticker] ? new Set(prev[ticker]) : new Set([0]);
      if (cur.has(idx)) cur.delete(idx); else cur.add(idx);
      return { ...prev, [ticker]: cur };
    });
  }, []);

  // Crossing-screener table sort (header-click; "" keeps candles-ago-then-score order).
  const sort = useTableSort<CrossResult>("", "desc", "desc", "levels-crossings");
  const volFilteredResults = useMemo(
    () => (minVolX > 0 ? results.filter((r) => r.candlesAgo == null || (r.volRatio != null && r.volRatio >= minVolX)) : results),
    [results, minVolX]
  );
  const cfCross = useColumnFilters(CROSS_COLUMNS, { persistKey: "levels-cross" });
  const cfDet = useColumnFilters(DET_COLUMNS, { persistKey: "levels-detector" });
  const cfSr = useColumnFilters(SR_COLUMNS, { persistKey: "levels-sr" });
  const cfTl = useColumnFilters(TL_COLUMNS, { persistKey: "levels-tl" });
  const cfCrossResults = useMemo(() => cfCross.apply(volFilteredResults), [cfCross.apply, volFilteredResults]);
  const sortedResults = sort.apply(cfCrossResults, (row, key) => {
    switch (key) {
      case "ticker": return row.ticker;
      case "kind": return row.subtype;
      case "status": return row.status;
      case "direction": return row.direction;
      case "candlesAgo": return row.candlesAgo;
      case "crossDate": return row.crossDate;
      case "closeAtCross": return row.closeAtCross;
      case "levelValueAtCross": return row.levelValueAtCross;
      case "currentPrice": return row.currentPrice;
      case "distancePct": return row.distancePct;
      case "score": return row.score;
      case "volRatio": return row.volRatio ?? null;
      default: return null;
    }
  });

  const pcGeo = useGeoFilter(pcSource === "global" ? universeMetas : allTickers, "cs-paircombo-filter-geo");

  const livePcLegs = useMemo(() => {
    if (source !== "pairCombo") return [];
    const noFilters =
      (pcFilters.economy.size + pcFilters.sector.size + pcFilters.subsector.size + pcFilters.industryGroup.size + pcFilters.industry.size + pcFilters.subindustry.size + pcManualTickers.size + (pcClassSearch.trim().length > 0 ? 1 : 0) === 0) && !pcGeo.hasActiveGeo;
    if (noFilters) return [];
    const source_ = pcSource === "global" ? universeMetas : allTickers;
    const rows = pcGeo.filterByGeo(filterTickersByClassification(source_, pcFilters, pcClassSearch, pcManualTickers));
    // Listings, not row ids: the leg names are what the table shows.
    return [...new Set<string>(rows.map((t: any) => (pcSource === "global" ? displaySymbolOf(t) : t.ticker).toUpperCase()))];
  }, [source, allTickers, universeMetas, pcSource, pcFilters, pcClassSearch, pcManualTickers, pcGeo.filterByGeo, pcGeo.hasActiveGeo]);
  const pinnable = source === "universe" || source === "basket" || source === "pairCombo";
  const pcLegs = useMemo(
    () => (source === "pairCombo" && universePin.exact && universePin.tickers ? universePin.tickers.map((t) => t.toUpperCase()) : livePcLegs),
    [source, universePin.exact, universePin.tickers, livePcLegs],
  );

  const pcPairCount = pairCountOf(pcLegs.length);

  const liveTickerList = useMemo<TickerMeta[]>(() => {
    if (source === "single") {
      const raw = (singleTicker || "").trim();
      // BASKET:<id> composite leg — keep the id's original case.
      if (isBasketTicker(raw)) {
        return [{ ticker: raw, name: basketDisplayName(raw, baskets as any[]) }];
      }
      const t = raw.toUpperCase();
      return t ? [allTickers.find((x) => x.ticker.toUpperCase() === t) || { ticker: t, name: t }] : [];
    }
    if (source === "pair") {
      const a = (pairTickerA || "").toUpperCase().trim();
      const b = (pairTickerB || "").toUpperCase().trim();
      if (!a || !b || a === b) return [];
      const label = `${a}/${b}`;
      return [{ ticker: label, name: label, pairA: a, pairB: b }];
    }
    // Pair combos grow with the square: walked at run time, see iterRunItems.
    if (source === "pairCombo") return [];
    if (source === "basket") {
      if (!basketId) return [];
      const basket = getBasket(basketId);
      if (!basket) return [];
      const basketSet = new Set(basket.tickers.map((t: string) => t.toUpperCase()));
      const matched = allTickers.filter((t) => basketSet.has(t.ticker.toUpperCase()));
      const matchedSet = new Set(matched.map((t) => t.ticker.toUpperCase()));
      const extras: TickerMeta[] = [];
      for (const t of basket.tickers) {
        if (!matchedSet.has(t.toUpperCase())) extras.push({ ticker: t.toUpperCase(), name: t.toUpperCase() });
      }
      return [...matched, ...extras];
    }
    return scopeTargets(group.members, { inScope: () => true, manual: group.manual });
  }, [source, basketId, singleTicker, pairTickerA, pairTickerB, getBasket, group.members, group.manual, allTickers, baskets]);
  // Exact saved list: every saved name runs on price; rows come from the workbook
  // or the group pool when they hold it (same fallback as basket extras).
  const tickerList = useMemo<TickerMeta[]>(() => {
    if (!universePin.exact || !universePin.tickers || (source !== "universe" && source !== "basket")) return liveTickerList;
    const byUp = new Map<string, TickerMeta>();
    for (const t of allTickers) byUp.set(t.ticker.toUpperCase(), t);
    for (const m of group.pool) {
      const sym = scopeSymbol(m);
      if (!byUp.has(sym.toUpperCase())) byUp.set(sym.toUpperCase(), { ticker: sym, name: m.name || sym });
    }
    return universePin.tickers.map((t) => byUp.get(t.toUpperCase()) ?? { ticker: t.toUpperCase(), name: t.toUpperCase() });
  }, [universePin.exact, universePin.tickers, source, liveTickerList, allTickers, group.pool]);
  /** Level Proximity Rank runs on single names in scope (pair rows are skipped). */
  const levelRankTickers = useMemo(() => [...new Set(tickerList.filter((t: any) => !t.pairA && !String(t.ticker).includes("/")).map((t) => t.ticker))], [tickerList]);
  const liveRunTickers = useMemo(
    () => (source === "pairCombo" ? livePcLegs : liveTickerList.map((t) => t.ticker)),
    [source, livePcLegs, liveTickerList],
  );
  const queuedCount = source === "pairCombo" ? pcPairCount : tickerList.length;
  const iterRunItems = useCallback(function* (): Generator<TickerMeta> {
    if (source !== "pairCombo") { yield* tickerList; return; }
    for (const [a, b] of pairsOf(pcLegs)) {
      const label = `${a}/${b}`;
      yield { ticker: label, name: label, pairA: a, pairB: b };
    }
  }, [source, tickerList, pcLegs]);

  // ── Nightly-alert scope: what the server re-resolves each night, and how the
  // alert is named. Geo / liquidity narrowing can't be replayed in the worker,
  // so those universes stay frozen lists. Pair combo: the legs' class filter is
  // re-applied nightly and the unordered pairs regenerated (server
  // resolveLevelsItems), unless the legs were geo-narrowed.
  const trendlinesOnly = scanTrendlines && !anyLevelScan && !scanDonchian && !scanSqueeze && !scanPatterns && !scanMacdSr;
  const levelsOnly = scanHorizontal && !scanMA && !scanFib && !scanTrendlines && !scanDonchian && !scanSqueeze && !scanPatterns && !scanMacdSr;
  const macdSrOnly = scanMacdSr && !anyLevelScan && !scanTrendlines && !scanDonchian && !scanSqueeze && !scanPatterns;
  const alertUniverse = useMemo<AlertUniverse>(() => {
    // An exact saved list is a frozen list by definition.
    if (universePin.exact && pinnable) return { kind: "list" };
    if (source === "basket" && basketId && getBasket(basketId)) return { kind: "basket", id: basketId };
    if (source === "universe" && nationFilter.size === 0 && exchangeFilter.size === 0 && !advFilter && group.source === "workbook"
      && group.nations.size === 0 && group.exchanges.size === 0 && group.manual.size === 0 && group.limit == null) {
      // One filter set can be replayed nightly; the app's and the page's together can't.
      const pageLevels = hasScopeFilters(group.selection);
      const appLevels = Object.values(filters as Record<string, Set<string>>).some((s) => s.size > 0) || !!search || manualTickers.size > 0;
      if (!pageLevels) return { kind: "class", filters: serializeClassFilters(filters), search, manualTickers: Array.from(manualTickers), basketId: universeBasketId || null };
      if (!appLevels) return { kind: "class", filters: serializeClassFilters(group.filters), search: "", manualTickers: [], basketId: universeBasketId || null };
    }
    if (source === "universe" && nationFilter.size === 0 && exchangeFilter.size === 0 && !advFilter && hasScopeFilters(group.selection)) {
      const live = alertUniverseOfScope(group.serialize());
      if (live.kind === "class") return live;
    }
    if (source === "pairCombo" && !pcGeo.hasActiveGeo && pcLegs.length >= 2) {
      return { kind: "pairCombo", filters: serializeClassFilters(pcFilters), search: pcClassSearch, manualTickers: Array.from(pcManualTickers), source: pcSource === "global" ? "global" : "workbook", maxPairs: Number.MAX_SAFE_INTEGER };
    }
    return { kind: "list" };
  }, [source, basketId, getBasket, nationFilter, exchangeFilter, advFilter, filters, search, manualTickers, universeBasketId, pcGeo.hasActiveGeo, pcLegs.length, pcFilters, pcClassSearch, pcManualTickers, pcSource, group.source, group.nations, group.exchanges, group.manual, group.limit, group.selection, group.filters, group.serialize, universePin.exact, pinnable]);
  const scopeLabel = useMemo(() => {
    if (source === "basket") return getBasket(basketId)?.name ?? "basket";
    if (source === "single") return tickerList[0]?.ticker ?? "name";
    if (source === "pair") return tickerList[0]?.ticker ?? "pair";
    if (source === "pairCombo") {
      const chips = Object.values(pcFilters as Record<string, Set<string>>).flatMap((s) => Array.from(s));
      const legs = chips.length ? chips.slice(0, 2).join(", ") + (chips.length > 2 ? ` +${chips.length - 2}` : "") : `${pcLegs.length}-leg`;
      return `${legs} pairs (${queuedCount})`;
    }
    const chips = [...Object.values(filters as Record<string, Set<string>>), ...Object.values(group.filters as Record<string, Set<string>>)].flatMap((s) => Array.from(s));
    const base = chips.length ? chips.slice(0, 2).join(", ") + (chips.length > 2 ? ` +${chips.length - 2}` : "") : "universe";
    return `${base} (${queuedCount})`;
  }, [source, basketId, getBasket, tickerList, queuedCount, filters, group.filters, pcFilters, pcLegs.length]);

  // ── Workspace state (one consolidated key) ──
  const serializeState = useCallback(
    () => {
      const serSel = (m: Record<string, Set<number>>) => { const o: Record<string, number[]> = {}; for (const [k, v] of Object.entries(m)) o[k] = Array.from(v); return o; };
      return {
        source, basketId, singleTicker, pairTickerA, pairTickerB,
        pcFiltersSer: {
          economy: Array.from(pcFilters.economy), sector: Array.from(pcFilters.sector), subsector: Array.from(pcFilters.subsector),
          industryGroup: Array.from(pcFilters.industryGroup), industry: Array.from(pcFilters.industry), subindustry: Array.from(pcFilters.subindustry),
        },
        pcClassSearch, pcManualTickersSer: Array.from(pcManualTickers), pcSource,
        groupScope: group.serialize(),
        universePin: universePin.serialize(),
        datePreset, dateRange, asOfDate, timeframe,
        scanHorizontal, scanMA, scanFib, scanTrendlines,
        scanMacdSr, macdSrFast, macdSrSlow, macdSrSignal, macdSrOscMa, macdSrSigMa, macdSrBreakRule,
        scanDonchian, donchianNs, scanSqueeze, squeezePctile, scanPatterns, patternSens, breakPctUi, includeCurrent, minVolX,
        lookback, minScore, topN, futureBars,
        srTolerancePct, srBounceThresholdPct, srBounceLookahead, srHoldBars, srMinTouches, srPivotLeft, srPivotRight, maTypesList, maPeriodsList,
        tlTvPeriod, tlTvCount, tlTvTolPct, tlFilterBroken,
        rows: sessionRows(results, MAX_SESSION_ROWS), detRows: sessionRows(detResults, MAX_SESSION_DET_ROWS), skipped, expandedTicker,
        detectorCollapsed, screenerCollapsed,
        selLevels: serSel(selectedLevelIdxs), selLines: serSel(selectedLineIdxs),
        levelSort, lineSort, outerSort,
        indicatorsMap, showIndicators,
        colFiltersDet: cfDet.filters, colFiltersSr: cfSr.filters, colFiltersTl: cfTl.filters, colFiltersCross: cfCross.filters,
        ...(isPriceMetric(levelsMetric) ? {} : { levelsMetric }), ...(ranMetric ? { ranMetric } : {}),
      };
    },
    [levelsMetric, ranMetric, source, basketId, singleTicker, pairTickerA, pairTickerB, pcFilters, pcClassSearch, pcManualTickers, pcSource, group.serialize, universePin.serialize, datePreset, dateRange, timeframe, scanHorizontal, scanMA, scanFib, scanTrendlines, scanDonchian, donchianNs, scanSqueeze, squeezePctile, scanPatterns, patternSens, breakPctUi, includeCurrent, minVolX, lookback, minScore, topN, futureBars, srTolerancePct, srBounceThresholdPct, srBounceLookahead, srHoldBars, srMinTouches, srPivotLeft, srPivotRight, maTypesList, maPeriodsList, tlTvPeriod, tlTvCount, tlTvTolPct, tlFilterBroken, results, detResults, skipped, expandedTicker, detectorCollapsed, screenerCollapsed, selectedLevelIdxs, selectedLineIdxs, levelSort, lineSort, outerSort, indicatorsMap, showIndicators, cfDet.filters, cfSr.filters, cfTl.filters, cfCross.filters]
  );

  const hydrateState = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    const hydrateSel = (o: any): Record<string, Set<number>> => { const out: Record<string, Set<number>> = {}; if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) out[k] = new Set(Array.isArray(v) ? (v as number[]) : []); return out; };
    if (typeof state.source === "string") setSource(state.source);
    // Older saves have neither: they were price runs.
    setLevelsMetric(normalizeMetricParam(state.levelsMetric));
    setRanMetric(typeof state.ranMetric === "string" && !isPriceMetric(state.ranMetric) ? state.ranMetric : null);
    if (typeof state.basketId === "string") setBasketId(state.basketId);
    if (typeof state.singleTicker === "string") setSingleTicker(state.singleTicker);
    if (typeof state.pairTickerA === "string") setPairTickerA(state.pairTickerA);
    if (typeof state.pairTickerB === "string") setPairTickerB(state.pairTickerB);
    if (state.pcFiltersSer && typeof state.pcFiltersSer === "object") {
      const f = state.pcFiltersSer;
      setPcFilters({
        economy: new Set(Array.isArray(f.economy) ? f.economy : []),
        sector: new Set(Array.isArray(f.sector) ? f.sector : []),
        subsector: new Set(Array.isArray(f.subsector) ? f.subsector : []),
        industryGroup: new Set(Array.isArray(f.industryGroup) ? f.industryGroup : []),
        industry: new Set(Array.isArray(f.industry) ? f.industry : []),
        subindustry: new Set(Array.isArray(f.subindustry) ? f.subindustry : []),
      });
    }
    if (typeof state.pcClassSearch === "string") setPcClassSearch(state.pcClassSearch);
    if (Array.isArray(state.pcManualTickersSer)) setPcManualTickers(new Set(state.pcManualTickersSer));
    if (typeof state.pcSource === "string") setPcSource(state.pcSource);
    if (state.groupScope) group.hydrate(state.groupScope);
    if ("universePin" in state) universePin.hydrate(state.universePin);
    if (typeof state.datePreset === "string") setDatePreset(state.datePreset);
    if (state.dateRange) setDateRange(state.dateRange);
    if (typeof state.asOfDate === "string") setAsOfDate(state.asOfDate);
    if (state.timeframe) setTimeframe(state.timeframe);
    if (typeof state.scanHorizontal === "boolean") setScanHorizontal(state.scanHorizontal);
    if (typeof state.scanMA === "boolean") setScanMA(state.scanMA);
    if (typeof state.scanFib === "boolean") setScanFib(state.scanFib);
    if (typeof state.scanTrendlines === "boolean") setScanTrendlines(state.scanTrendlines);
    if (typeof state.scanMacdSr === "boolean") setScanMacdSr(state.scanMacdSr);
    if (typeof state.macdSrFast === "number") setMacdSrFast(state.macdSrFast);
    if (typeof state.macdSrSlow === "number") setMacdSrSlow(state.macdSrSlow);
    if (typeof state.macdSrSignal === "number") setMacdSrSignal(state.macdSrSignal);
    if (state.macdSrOscMa === "EMA" || state.macdSrOscMa === "SMA") setMacdSrOscMa(state.macdSrOscMa);
    if (state.macdSrSigMa === "EMA" || state.macdSrSigMa === "SMA") setMacdSrSigMa(state.macdSrSigMa);
    if (state.macdSrBreakRule === "wick" || state.macdSrBreakRule === "close") setMacdSrBreakRule(state.macdSrBreakRule);
    if (typeof state.scanDonchian === "boolean") setScanDonchian(state.scanDonchian);
    if (Array.isArray(state.donchianNs)) setDonchianNs(state.donchianNs.filter((n: any) => typeof n === "number"));
    if (typeof state.scanSqueeze === "boolean") setScanSqueeze(state.scanSqueeze);
    if (typeof state.squeezePctile === "number") setSqueezePctile(state.squeezePctile);
    if (typeof state.scanPatterns === "boolean") setScanPatterns(state.scanPatterns);
    if (typeof state.patternSens === "number") setPatternSens(state.patternSens);
    if (typeof state.breakPctUi === "number") setBreakPctUi(state.breakPctUi);
    if (typeof state.includeCurrent === "boolean") setIncludeCurrent(state.includeCurrent);
    if (typeof state.minVolX === "number") setMinVolX(state.minVolX);
    if (typeof state.lookback === "number") setLookback(state.lookback);
    if (typeof state.minScore === "number") setMinScore(state.minScore);
    if (typeof state.topN === "number") setTopN(state.topN);
    if (typeof state.futureBars === "number") setFutureBars(state.futureBars);
    if (typeof state.srTolerancePct === "number") setSrTolerancePct(state.srTolerancePct);
    if (typeof state.srBounceThresholdPct === "number") setSrBounceThresholdPct(state.srBounceThresholdPct);
    if (typeof state.srBounceLookahead === "number") setSrBounceLookahead(state.srBounceLookahead);
    if (typeof state.srHoldBars === "number") setSrHoldBars(state.srHoldBars);
    if (typeof state.srMinTouches === "number") setSrMinTouches(state.srMinTouches);
    if (typeof state.srPivotLeft === "number") setSrPivotLeft(state.srPivotLeft);
    if (typeof state.srPivotRight === "number") setSrPivotRight(state.srPivotRight);
    if (Array.isArray(state.maTypesList)) setMaTypesList(state.maTypesList);
    if (Array.isArray(state.maPeriodsList)) setMaPeriodsList(state.maPeriodsList);
    if (typeof state.tlTvPeriod === "number") setTlTvPeriod(state.tlTvPeriod);
    if (typeof state.tlTvCount === "number") setTlTvCount(state.tlTvCount);
    if (typeof state.tlTvTolPct === "number") setTlTvTolPct(state.tlTvTolPct);
    if (typeof state.tlFilterBroken === "boolean") setTlFilterBroken(state.tlFilterBroken);
    if (Array.isArray(state.rows)) setResults(state.rows);
    if (Array.isArray(state.detRows)) setDetResults(state.detRows);
    if (Array.isArray(state.skipped)) setSkipped(state.skipped);
    if (typeof state.expandedTicker === "string" || state.expandedTicker === null) setExpandedTicker(state.expandedTicker);
    if (state.indicatorsMap && typeof state.indicatorsMap === "object") setIndicatorsMap(state.indicatorsMap);
    if (typeof state.showIndicators === "boolean") setShowIndicators(state.showIndicators);
    if (typeof state.detectorCollapsed === "boolean") setDetectorCollapsed(state.detectorCollapsed);
    if (typeof state.screenerCollapsed === "boolean") setScreenerCollapsed(state.screenerCollapsed);
    if (state.selLevels) setSelectedLevelIdxs(hydrateSel(state.selLevels));
    if (state.selLines) setSelectedLineIdxs(hydrateSel(state.selLines));
    if (state.levelSort) setLevelSort(state.levelSort);
    if (state.lineSort) setLineSort(state.lineSort);
    if (state.outerSort) setOuterSort(state.outerSort);
    if (state.colFiltersDet !== undefined) cfDet.setAll(state.colFiltersDet);
    if (state.colFiltersSr !== undefined) cfSr.setAll(state.colFiltersSr);
    if (state.colFiltersTl !== undefined) cfTl.setAll(state.colFiltersTl);
    if (state.colFiltersCross !== undefined) cfCross.setAll(state.colFiltersCross);
  }, [cfDet.setAll, cfSr.setAll, cfTl.setAll, cfCross.setAll, group.hydrate, universePin.hydrate]);

  useWorkspaceState("levels-trendlines", serializeState, hydrateState);

  // ── Saved-workspace snapshot (legacy key "crossing-screener" — this page
  //    absorbed the Crossing Screener and keeps its field names). Settings only:
  //    run results (rows/detRows/skipped) and the result-index row selections
  //    stay in the session-scoped useWorkspaceState above.
  const serializeWorkspace = useCallback(() => {
    const { rows: _r, detRows: _d, skipped: _s, selLevels: _sl, selLines: _sn, ...settings } = serializeState();
    return {
      ...settings,
      crossSortKey: sort.sortKey,
      crossSortDir: sort.sortDir,
      pcGeoNations: [...pcGeo.state.nations],
      pcGeoExchanges: [...pcGeo.state.exchanges],
    };
  }, [serializeState, sort.sortKey, sort.sortDir, pcGeo.state.nations, pcGeo.state.exchanges]);
  const restoreWorkspace = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    const { rows: _r, detRows: _d, skipped: _s, selLevels: _sl, selLines: _sn, ...settings } = state;
    hydrateState(settings);
    if (typeof state.crossSortKey === "string" && (state.crossSortDir === "asc" || state.crossSortDir === "desc")) sort.setSort(state.crossSortKey, state.crossSortDir);
    if (Array.isArray(state.pcGeoNations)) pcGeo.setNations(new Set(state.pcGeoNations));
    if (Array.isArray(state.pcGeoExchanges)) pcGeo.setExchanges(new Set(state.pcGeoExchanges));
  }, [hydrateState, sort.setSort, pcGeo.setNations, pcGeo.setExchanges]);
  useWorkspaceTab("crossing-screener", serializeWorkspace, restoreWorkspace);

  // ── Run: detector + screener in one pass ──
  const handleRun = useCallback(async () => {
    if (!anyDetector || queuedCount === 0 || lookback < 1 || !Number.isFinite(lookback)) return;
    cancelRef.current = false;
    setRunning(true);
    setResults([]);
    setDetResults([]);
    setSkipped([]);
    setExpandedTicker(null);
    setProgress({ current: 0, total: queuedCount });

    let globalDates: string[] = [];
    if (source === "pair" || source === "pairCombo") {
      try { globalDates = await fetchGlobalDates(); } catch {}
    }

    const scanParams: LevelsScanParams = {
      anyLevelScan, scanTrendlines, scanDonchian, donchianNs, scanSqueeze, squeezePctile, scanPatterns, patternSens, breakPctUi,
      includeCurrent, scanHorizontal, scanMacdSr, macdSrConfig, lookback, dateRange: scanDateRange, timeframe, srConfig, trendlineConfig, topN, minScore, source,
      ...(metricSel ? { metric: metricSel } : {}),
    };
    const token = ++runTokenRef.current;
    // A metric run over many names batch-loads the metric once (P8).
    if (metricSel && queuedCount > 1) await primeSignalMetric([...iterRunItems()].map((it) => it.ticker).filter((t) => !t.toUpperCase().startsWith("BASKET:")), metricSel);
    lastRun.current = { params: scanParams, globalDates };
    // A big run can't hold every name's bars; they reload when a row needs them.
    const keepBars = queuedCount <= MAX_RUN_WITH_BARS;
    // Slots keep input order, so the result doesn't depend on which load finishes first.
    const slots: LevelsItemResult[] = new Array(queuedCount);
    let done = 0;
    await forEachBounded(iterRunItems(), async (item, i) => {
      try {
        const r = await scanLevelsItem(item, scanParams, { globalDates, baskets: baskets as any[] });
        slots[i] = !keepBars && r.det ? { ...r, det: { ...r.det, bars: NO_BARS } } : r;
      } catch (err: any) {
        slots[i] = { crossRows: [], skipped: { ticker: item.ticker, reason: err?.message || "error" } };
      }
      setProgress({ current: ++done, total: queuedCount });
      // Yield after every ticker: one ticker's detection (more at Max range / pair
      // combos) is already up to hundreds of ms; batches of 5 stalled for seconds.
      await new Promise((res) => setTimeout(res, 0));
    }, { isCancelled: () => cancelRef.current });
    const crossRows: CrossResult[] = [];
    const detRows: DetectorResult[] = [];
    const resultSkipped: SkippedEntry[] = [];
    for (const s of slots) {
      if (!s) continue;
      for (const row of s.crossRows) crossRows.push(row);
      if (s.det) detRows.push(s.det);
      if (s.skipped) resultSkipped.push(s.skipped);
    }

    if (token !== runTokenRef.current) { setRunning(false); return; } // metric switched mid-run
    sortCrossRows(crossRows);
    setResults(crossRows);
    setDetResults(detRows);
    setSkipped(resultSkipped);
    setRanMetric(metricSel);
    // Auto-expand the detector when exactly one ticker was analyzed.
    if (detRows.length === 1) setExpandedTicker(detRows[0].ticker);
    setSelectedLevelIdxs(Object.fromEntries(detRows.map((r) => [r.ticker, new Set([0])])));
    setSelectedLineIdxs(Object.fromEntries(detRows.map((r) => [r.ticker, new Set([0])])));
    setRunning(false);
  }, [anyDetector, anyLevelScan, scanTrendlines, scanDonchian, donchianNs, scanSqueeze, squeezePctile, scanPatterns, patternSens, breakPctUi, includeCurrent, scanHorizontal, scanMacdSr, macdSrConfig, tickerList, lookback, scanDateRange, timeframe, srConfig, trendlineConfig, topN, minScore, source, baskets, queuedCount, iterRunItems, metricSel]);
  const onLevelsMetric = useCallback((next: string) => {
    const m = normalizeMetricParam(next);
    if (m === levelsMetric) return;
    runTokenRef.current++;
    cancelRef.current = true;
    setLevelsMetric(m);
    setResults([]); setDetResults([]); setSkipped([]); setExpandedTicker(null); setRanMetric(null);
  }, [levelsMetric]); // eslint-disable-line react-hooks/exhaustive-deps
  useOptimizerRunAll(handleRun); // unified /optimizers "Run selected" fan-out

  const handleStop = useCallback(() => { cancelRef.current = true; }, []);

  /** This row with its bars, reloading them if the run didn't keep them. */
  const ensureBars = useCallback(async (det: DetectorResult): Promise<DetectorResult> => {
    if (det.bars.dates.length || !lastRun.current) return det;
    const { params, globalDates } = lastRun.current;
    const r = await scanLevelsItem({ ticker: det.ticker, name: det.name, pairA: det.pairA, pairB: det.pairB }, params, { globalDates, baskets: baskets as any[] });
    if (!r.det) return det;
    const bars = r.det.bars;
    setDetResults((rows) => rows.map((d) => (d.ticker === det.ticker ? { ...d, bars } : d)));
    return { ...det, bars };
  }, [baskets]);
  useEffect(() => {
    const det = expandedTicker ? detResults.find((d) => d.ticker === expandedTicker) : null;
    if (det && !det.bars.dates.length) void ensureBars(det).catch(() => {});
  }, [expandedTicker, detResults, ensureBars]);

  // Research view on Charts: the ticker's price, or the pair's A/B ratio (its
  // pane anchors on leg A, which is where the seeds above are keyed).
  const openLevelsView = useCallback((primary: string, pairA?: string, pairB?: string, label = "Levels & Trendlines") => {
    const isPair = !!(pairA && pairB);
    // A metric run's levels live on the metric, so Charts opens that series (P8).
    const onMetric = !isPair && ranMetric && !primary.toUpperCase().startsWith("BASKET:") ? ranMetric : null;
    sendConfigToCharts({
      ticker: isPair ? `${pairA!.toUpperCase()}/${pairB!.toUpperCase()}` : primary,
      ...(onMetric ? { series: { kind: "metric" as const, metric: onMetric } } : {}),
      label,
      source: "research:levels",
      // With an as-of date, Charts shows Trendlines v2 as of the same day (the page's pivot knobs).
      // The MACD S/R scan always travels: Charts draws the same levels (registry overlay).
      indicators: [
        ...(asOfDate && scanTrendlines ? [{ kind: "autoTrendlines" as const, pivotPeriod: tlTvPeriod, pivotCount: tlTvCount, anchorDate: asOfDate }] : []),
        ...(scanMacdSr ? [{ kind: "registry" as const, id: "macdsr", params: { fast: macdSrConfig.fast, slow: macdSrConfig.slow, signal: macdSrConfig.signal, oscMa: macdSrConfig.oscMa === "SMA" ? 1 : 0, sigMa: macdSrConfig.sigMa === "SMA" ? 1 : 0, breakRule: macdSrConfig.breakRule === "close" ? 1 : 0 } }] : []),
      ],
    });
  }, [asOfDate, scanTrendlines, tlTvPeriod, tlTvCount, scanMacdSr, macdSrConfig, ranMetric]);

  // ── Send levels to Charts (price direct; SR seed keys) ──
  const sendLevelsToCharts = useCallback((ticker: string, levels: any[], pairA?: string, pairB?: string) => {
    if (!levels || levels.length === 0) return;
    try {
      const isPair = !!(pairA && pairB);
      const primary = isPair && pairA ? pairA.toUpperCase() : ticker.toUpperCase();
      const onMetric = !isPair && ranMetric && !primary.startsWith("BASKET:") ? ranMetric : null;
      const payload = levels.map((lvl) => ({ type: lvl.type, price: lvl.price, maType: lvl.maType ?? null, maPeriod: lvl.maPeriod ?? null, fibLevel: lvl.fibLevel ?? null, touchCount: lvl.touchCount, bounceReverseRate: lvl.bounceReverseRate, holdRate: lvl.holdRate, compositeScore: lvl.compositeScore, futureBars, createdAt: Date.now(), metric: isPair ? "ratio" : onMetric ?? "close", pair: pairKeyOf(pairA, pairB) }));
      for (const key of ["reit-viz-srlevel-seeds-v1", "reit-viz-srlevel-persistent-v1"]) {
        const raw = localStorage.getItem(key);
        let store: Record<string, any[]> = {};
        try { store = raw ? JSON.parse(raw) : {}; } catch { store = {}; }
        const existing = Array.isArray(store[primary]) ? store[primary] : [];
        existing.push(...payload);
        store[primary] = existing;
        localStorage.setItem(key, JSON.stringify(store));
      }
      const toast = document.createElement("div");
      toast.textContent = `Sent ${levels.length} level${levels.length === 1 ? "" : "s"} for ${primary} → Charts`;
      toast.className = "fixed top-4 right-4 z-50 px-3 py-2 rounded bg-cyan-500/20 text-cyan-300 text-xs font-mono border border-cyan-500/40 shadow-lg";
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 2500);
      openLevelsView(primary, pairA, pairB, `${levels.length} S/R level${levels.length === 1 ? "" : "s"}`);
    } catch (err) { console.error("[LevelsAndTrendlines] send levels failed", err); }
  }, [futureBars, openLevelsView]);

  // ── Send trendlines to Charts (adj→raw conversion; trendline seed keys) ──
  const sendLinesToCharts = useCallback(async (det0: DetectorResult, lines: any[]) => {
    if (!lines || lines.length === 0) return;
    try {
      const det = await ensureBars(det0);
      const isPair = !!(det.pairA && det.pairB);
      const primary = isPair && det.pairA ? det.pairA.toUpperCase() : det.ticker.toUpperCase();
      const metric = det.metric;
      const rawClosesData = det.bars.rawCloses;
      const datesData = det.bars.dates;
      const hasRaw = Array.isArray(rawClosesData) && Array.isArray(datesData) && rawClosesData.length === datesData.length && rawClosesData.length > 0;
      const dateMap = hasRaw ? (() => { const m = new Map<string, number>(); for (let i = 0; i < datesData.length; i++) m.set(datesData[i], i); return m; })() : null;
      const payload = lines.map((line) => {
        let price1 = line.price1, price2 = line.price2, slope = line.slope, converted = false;
        if (hasRaw && dateMap && rawClosesData) {
          const i1 = dateMap.get(line.date1), i2 = dateMap.get(line.date2);
          if (i1 !== undefined && i2 !== undefined && i2 > i1) {
            const rp1 = rawClosesData[i1], rp2 = rawClosesData[i2];
            if (Number.isFinite(rp1) && Number.isFinite(rp2) && rp1 > 0 && rp2 > 0) { price1 = rp1; price2 = rp2; slope = (rp2 - rp1) / (i2 - i1); converted = true; }
          }
        }
        if (!converted) console.warn(`[LevelsAndTrendlines] adj→raw conversion failed for ${primary} line (${line.date1} → ${line.date2}); sending adj-space coords.`);
        return { kind: line.kind, date1: line.date1, price1, date2: line.date2, price2, slope, slopePctPerYear: line.slopePctPerYear, broken: !!line.broken, compositeScore: line.compositeScore, futureBars, createdAt: Date.now(), pair: pairKeyOf(det.pairA, det.pairB), metric };
      });
      for (const key of ["reit-viz-trendline-seeds-v1", "reit-viz-trendline-persistent-v1"]) {
        const raw = localStorage.getItem(key);
        let store: Record<string, any[]> = {};
        try { store = raw ? JSON.parse(raw) : {}; } catch { store = {}; }
        const existing = Array.isArray(store[primary]) ? store[primary] : [];
        existing.push(...payload);
        store[primary] = existing;
        localStorage.setItem(key, JSON.stringify(store));
      }
      const toast = document.createElement("div");
      toast.textContent = `Sent ${lines.length} trendline${lines.length === 1 ? "" : "s"} for ${primary} → Charts`;
      toast.className = "fixed top-4 right-4 z-50 px-3 py-2 rounded bg-cyan-500/20 text-cyan-300 text-xs font-mono border border-cyan-500/40 shadow-lg";
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 2500);
      openLevelsView(primary, det.pairA, det.pairB, "Levels & Trendlines");
    } catch (err) { console.error("[LevelsAndTrendlines] send lines failed", err); }
  }, [futureBars, openLevelsView]);

  // ── Send a chart pattern to Charts: its breakout line + its failure line as
  // trendline seeds (upper / lower boundary over the pattern's span, extended
  // `futureBars` like any sent line). Prices are rescaled adj→raw by the
  // raw/adj close ratio at each anchor (pattern lines aren't pivot closes).
  const sendPatternToCharts = useCallback(async (det0: DetectorResult, pattern: any) => {
    try {
      const det = await ensureBars(det0);
      const isPair = !!(det.pairA && det.pairB);
      const primary = isPair && det.pairA ? det.pairA.toUpperCase() : det.ticker.toUpperCase();
      const { dates, closes, rawCloses } = det.bars;
      const ratio = (i: number) => (Array.isArray(rawCloses) && rawCloses.length === closes.length && closes[i] > 0 && rawCloses[i] > 0 ? rawCloses[i] / closes[i] : 1);
      const { upper, lower } = patternBounds(pattern);
      const i1 = Math.max(0, pattern.startIdx), i2 = Math.min(dates.length - 1, Math.max(pattern.endIdx, i1 + 1));
      const mk = (f: ((i: number) => number) | null, kind: "resistance" | "support") => {
        if (!f) return null;
        const p1 = f(i1) * ratio(i1), p2 = f(i2) * ratio(i2);
        if (!Number.isFinite(p1) || !Number.isFinite(p2)) return null;
        return { kind, date1: dates[i1], price1: p1, date2: dates[i2], price2: p2, slope: (p2 - p1) / (i2 - i1), slopePctPerYear: 0, broken: false, compositeScore: pattern.confidence ?? 0, futureBars, createdAt: Date.now(), pair: pairKeyOf(det.pairA, det.pairB), metric: det.metric, label: pattern.label };
      };
      const payload = [mk(upper, "resistance"), mk(lower, "support")].filter(Boolean);
      if (!payload.length) return;
      for (const key of ["reit-viz-trendline-seeds-v1", "reit-viz-trendline-persistent-v1"]) {
        const raw = localStorage.getItem(key);
        let store: Record<string, any[]> = {};
        try { store = raw ? JSON.parse(raw) : {}; } catch { store = {}; }
        const existing = Array.isArray(store[primary]) ? store[primary] : [];
        existing.push(...payload);
        store[primary] = existing;
        localStorage.setItem(key, JSON.stringify(store));
      }
      const toast = document.createElement("div");
      toast.textContent = `Sent ${pattern.label} lines for ${primary} → Charts`;
      toast.className = "fixed top-4 right-4 z-50 px-3 py-2 rounded bg-cyan-500/20 text-cyan-300 text-xs font-mono border border-cyan-500/40 shadow-lg";
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 2500);
      openLevelsView(primary, det.pairA, det.pairB, "Levels & Trendlines");
    } catch (err) { console.error("[LevelsAndTrendlines] send pattern failed", err); }
  }, [futureBars, openLevelsView]);

  // ── Send a crossing row to Charts ──
  const handleSendCross = useCallback((row: CrossResult) => {
    if (row.kind === "level" && row.level) sendLevelsToCharts(row.ticker, [row.level], row.pairA, row.pairB);
    else if (row.kind === "trendline" && row.trendline) {
      const det = detResults.find((d) => d.ticker === row.ticker);
      if (det) sendLinesToCharts(det, [row.trendline]);
      else sendLevelsToCharts(row.ticker, [], row.pairA, row.pairB); // fallback: nav only
    } else if (row.kind === "pattern" && row.pattern && detResults.some((d) => d.ticker === row.ticker)) {
      sendPatternToCharts(detResults.find((d) => d.ticker === row.ticker)!, row.pattern);
    } else if (row.kind === "breakout" || row.kind === "pattern") {
      // Send the broken level (prior N-bar extreme / Bollinger band) as a horizontal overlay.
      sendLevelsToCharts(row.ticker, [{ type: "horizontal", price: row.levelValueAtCross, touchCount: 0, bounceReverseRate: 0, holdRate: 0, compositeScore: row.score }], row.pairA, row.pairB);
    }
  }, [detResults, sendLevelsToCharts, sendLinesToCharts, sendPatternToCharts]);

  // ── Sorted detector rows (outer table) ──
  const sortedDetResults = useMemo(() => {
    const arr = [...cfDet.apply(detResults)];
    const dirMult = outerSort.dir === "asc" ? 1 : -1;
    const levelScore = (r: DetectorResult) => r.topLevels[0]?.compositeScore ?? -1;
    const lineScore = (r: DetectorResult) => r.topLines[0]?.compositeScore ?? -1;
    const bestScore = (r: DetectorResult) => Math.max(levelScore(r), lineScore(r));
    arr.sort((a, b) => {
      switch (outerSort.key) {
        case "ticker": return a.ticker.localeCompare(b.ticker) * dirMult;
        case "currentPrice": return (a.currentPrice - b.currentPrice) * dirMult;
        case "totalLevels": return (a.totalLevels - b.totalLevels) * dirMult;
        case "totalLines": return (a.totalLines - b.totalLines) * dirMult;
        case "levelScore": return (levelScore(a) - levelScore(b)) * dirMult;
        case "lineScore": return (lineScore(a) - lineScore(b)) * dirMult;
        default: return (bestScore(a) - bestScore(b)) * dirMult;
      }
    });
    return arr;
  }, [detResults, outerSort, cfDet.apply]);

  const inputCls = "text-[11px] font-mono bg-background border border-border rounded px-2 py-1 text-foreground";

  return (
    <div className="h-full flex overflow-hidden">
    <div className="flex-1 min-w-0 overflow-y-auto">
      <div className="p-3 text-xs font-mono space-y-3">
        {/* Title */}
        <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-base font-bold">Levels &amp; Trendlines</h1>
          <p className="text-[10px] text-muted-foreground">
            One pass detects horizontal S/R pivots, moving-average bounces, Fibonacci retracements, and diagonal
            trendlines for the selected source — drawn together on the merged chart below — and screens the same set
            for recent crossings and breakouts (fresh N-bar high/low breaks, squeeze → expansion moves), each with
            volume-surge confirmation. Configure the source, methods, and detection knobs, then click Run.
          </p>
        </div>
        <Hinted id="levels-indicators-toggle"><button
          type="button"
          onClick={() => setShowIndicators((v) => !v)}
          className={`shrink-0 flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded border ${showIndicators ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:text-foreground"}`}
          data-testid="levels-indicators-toggle"
        >
          <TrendingUp className="w-3 h-3" /> Indicators
        </button></Hinted>
        <Hinted id="levels-asof-anchor"><button
          type="button"
          onClick={() => setAnchorPick((v) => !v)}
          className={`shrink-0 flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded border ${anchorPick ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
          data-testid="levels-asof-anchor"
        >
          <Anchor className="w-3 h-3" /> {anchorPick ? "click a bar…" : "As-of anchor"}
        </button></Hinted>
        </div>

        {/* Source picker */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] uppercase text-muted-foreground tracking-wider">Source</span>
          {["single", "pair", "pairCombo", "basket", "universe"].map((mode) => (
            <Hinted key={mode} id={`cs-source-${mode}`}><button
              data-testid={`cs-source-${mode}`}
              onClick={() => setSource(mode)}
              className={`text-[11px] font-bold px-2 py-0.5 rounded border ${source === mode ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:text-foreground"}`}
            >
              {mode === "single" ? "Single" : mode === "pair" ? "Pair (A/B)" : mode === "pairCombo" ? "Pair combo" : mode === "basket" ? "Basket" : "Universe"}
            </button></Hinted>
          ))}
          <HintExplainer id="cs-source" />

          {source === "single" && (
            <>
              <Hinted id="cs-single-ticker"><input type="text" value={singleTicker} onChange={(e) => setSingleTicker(isBasketTicker(e.target.value) ? e.target.value : e.target.value.toUpperCase())} placeholder="Ticker (e.g. O)" className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 font-mono w-32" data-testid="cs-single-ticker" /></Hinted>
              <GlobalPickButton testId="cs-single-ticker-global" className="h-6" onPick={(sym) => setSingleTicker(sym)} />
              <Hinted id="cs-single-basket"><select
                value={isBasketTicker(singleTicker) ? extractBasketId(singleTicker) ?? "" : ""}
                onChange={(e) => { if (e.target.value) setSingleTicker(`BASKET:${e.target.value}`); }}
                className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 max-w-[180px]"
                data-testid="cs-single-basket"
              >
                <option value="">or basket composite…</option>
                {baskets.map((b: any) => (<option key={b.id} value={b.id}>🧺 {b.name}</option>))}
              </select></Hinted>
            </>
          )}
          {source === "pair" && (
            <>
              <Hinted id="cs-pair-a"><input type="text" value={pairTickerA} onChange={(e) => setPairTickerA(e.target.value.toUpperCase())} placeholder="A" className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 font-mono w-24" data-testid="cs-pair-a" /></Hinted>
              <GlobalPickButton testId="cs-pair-a-global" className="h-6" onPick={(sym) => setPairTickerA(sym)} />
              <span className="text-[11px] text-muted-foreground">/</span>
              <Hinted id="cs-pair-b"><input type="text" value={pairTickerB} onChange={(e) => setPairTickerB(e.target.value.toUpperCase())} placeholder="B" className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 font-mono w-24" data-testid="cs-pair-b" /></Hinted>
              <GlobalPickButton testId="cs-pair-b-global" className="h-6" onPick={(sym) => setPairTickerB(sym)} />
            </>
          )}
          {source === "basket" && (
            <Hinted id="cs-basket-select"><select value={basketId} onChange={(e) => setBasketId(e.target.value)} className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5" data-testid="cs-basket-select">
              <option value="">Pick basket…</option>
              {baskets.map((basket: any) => (<option key={basket.id} value={basket.id}>{basket.name} ({basket.tickers.length})</option>))}
            </select></Hinted>
          )}

          <span className="ml-2 text-[10px] text-muted-foreground">
            {source === "pairCombo" ? `${pcLegs.length} leg${pcLegs.length === 1 ? "" : "s"} → ${queuedCount.toLocaleString()} pair${queuedCount === 1 ? "" : "s"} queued` : `${queuedCount} ticker${queuedCount === 1 ? "" : "s"} queued`}
          </span>
          {source === "pairCombo" && queuedCount >= PC_WARN_PAIRS && (
            <span className="text-[10px] font-bold text-amber-400" title="Heads up: many pairs queued. Each pair fetches two price series and runs full S/R + trendline detection. Larger scans take longer.">⚠ {queuedCount.toLocaleString()} pairs — this may take a while</span>
          )}
        </div>

        {/* Universe filter */}
        {source === "universe" && (
          <GroupScopeControl scope={group} dailySessions={false} />
        )}

        {/* PairCombo filter */}
        {source === "pairCombo" && (
          <div className="space-y-1">
            <ClassificationFiltersWithSource workbookTickers={allTickers} filters={pcFilters} onFiltersChange={setPcFilters} search={pcClassSearch} onSearchChange={setPcClassSearch} manualTickers={pcManualTickers} onManualTickersChange={setPcManualTickers} filteredCount={pcLegs.length} totalCount={allTickers.length} testIdPrefix="cs-paircombo-filter" source={pcSource} onSourceChange={setPcSource} extraFilters={pcGeo.geoFilterUI} />
            <div className="text-[10px] text-muted-foreground">
              {pcLegs.length < 2 ? ("Pick at least two legs to generate pairs. Each selection level intersects with the others.") : (
                <>{pcLegs.length} legs → <span className="font-bold">{pcPairCount}</span> unordered pairs (A/B == B/A)</>
              )}
              {pcLegs.length > 0 && pcLegs.length <= 24 && (<span className="ml-2 text-muted-foreground dark:text-muted-foreground/85">[{pcLegs.join(", ")}]</span>)}
            </div>
          </div>
        )}

        {/* Row: date / timeframe / shared params */}
        <div className="flex flex-wrap items-end gap-3 border border-border rounded p-2 bg-card/40">
          <Hinted id="cs-date-preset"><div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider">Date range</label>
            <select value={datePreset} onChange={(e) => { setDatePreset(e.target.value); setDateRange(getDateRangeFromPreset(e.target.value)); }} className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 mt-0.5" data-testid="cs-date-preset">
              {DATE_PRESETS.map((p: any) => (<option key={p.key} value={p.key}>{p.label}</option>))}
            </select>
          </div></Hinted>
          <div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider">As of</label>
            <div className="flex items-center gap-1 mt-0.5">
              <Hinted id="cs-asof" span><DateInput className="h-6 text-[11px] px-1.5 w-28" value={asOfDate} onChange={(v) => setAsOfDate(v || "")} data-testid="cs-asof" /></Hinted>
              {asOfDate && (<Hinted id="cs-asof-clear"><button type="button" className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => setAsOfDate("")} data-testid="cs-asof-clear">Latest</button></Hinted>)}
            </div>
          </div>
          <Hinted id="cs-timeframe"><div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider">Timeframe</label>
            <select value={timeframe} onChange={(e) => setTimeframe(e.target.value)} className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 mt-0.5" data-testid="cs-timeframe">
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </div></Hinted>
          <Hinted id="cs-lookback"><div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider">Lookback (candles)</label>
            <input type="number" min={1} step={1} value={lookback} onChange={(e) => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v) && v >= 1) setLookback(v); }} className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 mt-0.5 w-20" data-testid="cs-lookback" />
          </div></Hinted>
          <Hinted id="cs-break-pct"><div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider">Break ≥ %</label>
            <input type="number" min={0} max={10} step={0.25} value={breakPctUi} onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v >= 0 && v <= 10) setBreakPctUi(v); }} className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 mt-0.5 w-16" data-testid="cs-break-pct" />
          </div></Hinted>
          <Hinted id="cs-topn"><div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider">Top-N per ticker</label>
            <input type="number" min={1} step={1} value={topN} onChange={(e) => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v) && v >= 1) setTopN(v); }} className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 mt-0.5 w-20" data-testid="cs-topn" />
          </div></Hinted>
          <Hinted id="cs-minscore"><div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider">Min score</label>
            <input type="number" min={0} max={1} step={0.05} value={minScore} onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v >= 0 && v <= 1) setMinScore(v); }} className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 mt-0.5 w-20" data-testid="cs-minscore" />
          </div></Hinted>
          <Hinted id="cs-min-volx"><div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider">Min Vol×</label>
            <input type="number" min={0} step={0.5} value={minVolX} onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v >= 0) setMinVolX(v); }} className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 mt-0.5 w-20" data-testid="cs-min-volx" />
          </div></Hinted>
          <Hinted id="lt-future-bars"><div className="flex flex-col">
            <label className="text-[9px] uppercase text-muted-foreground tracking-wider">Project (bars)</label>
            <input type="number" min={0} max={500} value={futureBars} onChange={(e) => setFutureBars(Math.max(0, Math.min(500, parseInt(e.target.value) || 0)))} className="text-[11px] bg-background border border-border rounded px-1.5 py-0.5 mt-0.5 w-20" data-testid="lt-future-bars" />
          </div></Hinted>

          {/* Run / Stop */}
          <div className="ml-auto flex items-center gap-2">
            <BacktestInUniversalButton signalIds={LEVELS_SIGNALS} from="Levels & Trendlines" testId="levels-backtest-universal" barMode={timeframe}
              title="Backtest the breakout events in the Universal Hit-Rate screener: key trendline and support/resistance breaks (the same lines as this page and Charts' Main lines), chart-pattern, Donchian and channel breakouts — detected walk-forward, no lookahead" />
            <PagePresets storageKey="reit-viz:levels:presets" capture={serializeWorkspace} apply={restoreWorkspace} testIdPrefix="levels-presets"
              universe={() => (source === "pairCombo" ? pcLegs : source === "universe" || source === "basket" ? tickerList.map((t) => t.ticker) : [])} pin={universePin} />
            <GridProminenceToggle />
            <Hinted id="levels-watch-trendlines"><button
              type="button"
              onClick={() => {
                // One click: trendlines only (TradingView engine), both directions, last candle.
                setScanHorizontal(false); setScanMA(false); setScanFib(false);
                setScanDonchian(false); setScanSqueeze(false); setScanPatterns(false);
                setScanTrendlines(true); setLookback(1); setIncludeCurrent(false);
              }}
              className="text-[11px] px-2 py-1 rounded border border-border bg-background text-muted-foreground hover:text-foreground"
              data-testid="levels-watch-trendlines"
            >
              Watch trendlines
            </button></Hinted>
            <Hinted id="levels-watch-levels"><button
              type="button"
              onClick={() => {
                // One click: horizontal S/R levels only (lib/srLevels pivot clusters), both directions, last candle.
                setScanHorizontal(true); setScanMA(false); setScanFib(false);
                setScanTrendlines(false); setScanDonchian(false); setScanSqueeze(false); setScanPatterns(false);
                setLookback(1); setIncludeCurrent(false);
              }}
              className="text-[11px] px-2 py-1 rounded border border-border bg-background text-muted-foreground hover:text-foreground"
              data-testid="levels-watch-levels"
            >
              Watch levels
            </button></Hinted>
            <Hinted id="levels-watch-macdsr"><button
              type="button"
              onClick={() => {
                // One click: MACD S/R levels only (lib/macdSrLevels), removals in either direction on the last candle.
                setScanHorizontal(false); setScanMA(false); setScanFib(false);
                setScanTrendlines(false); setScanDonchian(false); setScanSqueeze(false); setScanPatterns(false);
                setScanMacdSr(true); setLookback(1); setIncludeCurrent(false);
              }}
              className="text-[11px] px-2 py-1 rounded border border-border bg-background text-muted-foreground hover:text-foreground"
              data-testid="levels-watch-macdsr"
            >
              Watch MACD levels
            </button></Hinted>
            <AlertMeButton
              screenId="levels-breakouts"
              route="/levels"
              defaultName={trendlinesOnly ? `Trendline breaks · ${scopeLabel}` : levelsOnly ? `Level breaks · ${scopeLabel}` : macdSrOnly ? `MACD S/R breaks · ${scopeLabel}` : `Levels breakouts · ${scopeLabel}`}
              getSpec={() => (!anyDetector || queuedCount === 0 || asOfDate)
                ? { error: !anyDetector ? "Select at least one detector method first." : asOfDate ? "Clear the as-of date first — a nightly alert runs on each night's data." : "No names in scope." }
                : {
                    spec: {
                      // A pair combo re-resolves nightly, so it needs no frozen list.
                      items: alertUniverse.kind === "pairCombo" ? [] : [...iterRunItems()],
                      // A basket, or a classification-filtered universe, is re-resolved every night
                      // (the alert follows the membership); anything else keeps today's names.
                      universe: alertUniverse,
                      // A preset range (3Y, 5Y…) is re-measured from each night's date; a custom one is kept.
                      datePreset, dateRange: datePreset === "custom" ? dateRange : null,
                      params: {
                        anyLevelScan, scanTrendlines, scanDonchian, donchianNs, scanSqueeze, squeezePctile, scanPatterns, patternSens, breakPctUi,
                        includeCurrent: false, scanHorizontal, scanMacdSr, macdSrConfig, lookback, timeframe, srConfig, trendlineConfig, topN, minScore, source,
                        ...(metricSel ? { metric: metricSel } : {}),
                      },
                    },
                    summary: trendlinesOnly
                      ? `Every night: re-draw the Trendlines v2 lines on ${alertUniverse.kind === "list" ? `${queuedCount} name${queuedCount === 1 ? "" : "s"}` : `${scopeLabel} (${alertUniverse.kind === "pairCombo" ? "legs re-filtered nightly" : "live membership"}, ${queuedCount} today)`} and report NEW breaks — support lines broken down, resistance lines broken up — within ${lookback} bar${lookback === 1 ? "" : "s"}.`
                      : levelsOnly
                      ? `Every night: re-detect the horizontal support / resistance levels on ${alertUniverse.kind === "list" ? `${queuedCount} name${queuedCount === 1 ? "" : "s"}` : `${scopeLabel} (${alertUniverse.kind === "pairCombo" ? "legs re-filtered nightly" : "live membership"}, ${queuedCount} today)`} and report NEW breaks — support broken down, resistance broken up — within ${lookback} bar${lookback === 1 ? "" : "s"}.`
                      : `Every night: run these detectors on ${alertUniverse.kind === "list" ? `${queuedCount} name${queuedCount === 1 ? "" : "s"}` : `${scopeLabel} (${alertUniverse.kind === "pairCombo" ? "legs re-filtered nightly" : "live membership"}, ${queuedCount} today)`} and report NEW breaks (levels, trendlines, Donchian / squeeze breakouts, pattern breakouts) within ${lookback} bars.`,
                  }}
              testIdPrefix="levels-alert"
            />
            {running ? (
              <Hinted id="cs-stop"><button onClick={handleStop} className="text-[11px] font-bold px-3 py-1 rounded bg-destructive text-destructive-foreground" data-testid="cs-stop">Stop</button></Hinted>
            ) : (
              <Hinted id="cs-run"><button onClick={handleRun} disabled={queuedCount === 0 || !anyDetector} className="text-[11px] font-bold px-4 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50" data-testid="cs-run">Run</button></Hinted>
            )}
          </div>
        </div>

        {universePin.state && pinnable && (
          <UniversePinBanner pin={universePin} liveTickers={liveRunTickers} testIdPrefix="levels-pin" />
        )}

        {/* Methods + per-method config */}
        <div className="border border-border rounded p-2 bg-card/40 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[9px] uppercase text-muted-foreground tracking-wider">Methods</span>
            <HintExplainer id="cs-methods" />
            {source !== "pair" && source !== "pairCombo" && (
              <span className="flex items-center gap-1 text-[11px] text-muted-foreground" data-testid="cs-metric-wrap">
                <Hinted id="cs-metric" span><span>Levels on</span></Hinted>
                <MetricChangeControl metric={levelsMetric} onChange={(v) => onLevelsMetric(v.metric)} testIdPrefix="cs-metric" hideChange disabled={running} />
              </span>
            )}
            {ranMetric && (detResults.length > 0 || skipped.length > 0) && (
              <span className="text-[10px] text-amber-300" data-testid="cs-metric-note">
                Found on {ranMetric} (close-only): Level and Distance are in its values; trendlines and patterns are off.{skipped.length ? ` ${skipped.length} skipped.` : ""}
              </span>
            )}
            <Hinted id="cs-scan-horizontal"><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={scanHorizontal} onChange={(e) => setScanHorizontal(e.target.checked)} data-testid="cs-scan-horizontal" />Horizontal</label></Hinted>
            <Hinted id="cs-scan-ma"><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={scanMA} onChange={(e) => setScanMA(e.target.checked)} data-testid="cs-scan-ma" />Moving averages</label></Hinted>
            <Hinted id="cs-scan-fib"><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={scanFib} onChange={(e) => setScanFib(e.target.checked)} data-testid="cs-scan-fib" />Fibonacci</label></Hinted>
            <Hinted id="cs-scan-trendlines"><label className={`flex items-center gap-1 text-[11px] ${metricSel ? "opacity-50" : ""}`}><input type="checkbox" checked={scanTrendlines && !metricSel} disabled={!!metricSel} onChange={(e) => setScanTrendlines(e.target.checked)} data-testid="cs-scan-trendlines" />Diagonal trendlines{metricSel ? " (price only)" : ""}</label></Hinted>
            <Hinted id="cs-scan-macdsr"><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={scanMacdSr} onChange={(e) => setScanMacdSr(e.target.checked)} data-testid="cs-scan-macdsr" />MACD S/R</label></Hinted>
            {scanMacdSr && (
              <span className="flex items-center gap-1 text-[10px] text-muted-foreground" data-testid="cs-macdsr-config">
                <Hinted id="macdsr-fast"><input type="number" min={1} max={200} value={macdSrFast} onChange={(e) => setMacdSrFast(Math.max(1, Math.min(200, parseInt(e.target.value) || 12)))} className="w-10 text-[10px] bg-background border border-border rounded px-1 py-0.5" data-testid="macdsr-fast" /></Hinted>
                <span>/</span>
                <Hinted id="macdsr-slow"><input type="number" min={1} max={400} value={macdSrSlow} onChange={(e) => setMacdSrSlow(Math.max(1, Math.min(400, parseInt(e.target.value) || 26)))} className="w-10 text-[10px] bg-background border border-border rounded px-1 py-0.5" data-testid="macdsr-slow" /></Hinted>
                <span>/</span>
                <Hinted id="macdsr-signal"><input type="number" min={1} max={100} value={macdSrSignal} onChange={(e) => setMacdSrSignal(Math.max(1, Math.min(100, parseInt(e.target.value) || 9)))} className="w-10 text-[10px] bg-background border border-border rounded px-1 py-0.5" data-testid="macdsr-signal" /></Hinted>
                <Hinted id="macdsr-osc-ma"><select value={macdSrOscMa} onChange={(e) => setMacdSrOscMa(e.target.value === "SMA" ? "SMA" : "EMA")} className="text-[10px] bg-background border border-border rounded px-1 py-0.5" data-testid="macdsr-osc-ma"><option value="EMA">EMA</option><option value="SMA">SMA</option></select></Hinted>
                <Hinted id="macdsr-sig-ma"><select value={macdSrSigMa} onChange={(e) => setMacdSrSigMa(e.target.value === "SMA" ? "SMA" : "EMA")} className="text-[10px] bg-background border border-border rounded px-1 py-0.5" data-testid="macdsr-sig-ma"><option value="EMA">EMA</option><option value="SMA">SMA</option></select></Hinted>
                <Hinted id="macdsr-break-rule"><select value={macdSrBreakRule} onChange={(e) => setMacdSrBreakRule(e.target.value === "close" ? "close" : "wick")} className="text-[10px] bg-background border border-border rounded px-1 py-0.5" data-testid="macdsr-break-rule"><option value="wick" title="Removed the first bar whose low (support) / high (resistance) trades through the level — the script's rule">wick through</option><option value="close" title="Removed only when a close is through the level">close through</option></select></Hinted>
              </span>
            )}
            <Hinted id="cs-scan-donchian"><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={scanDonchian} onChange={(e) => setScanDonchian(e.target.checked)} data-testid="cs-scan-donchian" />N-bar high/low</label></Hinted>
            {scanDonchian && (
              <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                {[{ n: 20, lbl: "20 (1mo)" }, { n: 55, lbl: "55" }, { n: 252, lbl: "252 (52wk)" }].map(({ n, lbl }) => (
                  <Hinted key={n} id={`cs-donchian-${n}`}><label className="flex items-center gap-0.5"><input type="checkbox" checked={donchianNs.includes(n)} onChange={() => toggleDonchianN(n)} data-testid={`cs-donchian-${n}`} />{lbl}</label></Hinted>
                ))}
              </span>
            )}
            <Hinted id="cs-scan-squeeze"><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={scanSqueeze} onChange={(e) => setScanSqueeze(e.target.checked)} data-testid="cs-scan-squeeze" />Squeeze breakout</label></Hinted>
            {scanSqueeze && (
              <Hinted id="cs-squeeze-pctile"><span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                pctile ≤ <input type="number" min={1} max={50} step={1} value={squeezePctile} onChange={(e) => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v) && v >= 1 && v <= 50) setSqueezePctile(v); }} className="text-[10px] bg-background border border-border rounded px-1 py-0.5 w-12" data-testid="cs-squeeze-pctile" />
              </span></Hinted>
            )}
            <Hinted id="cs-scan-patterns"><label className={`flex items-center gap-1 text-[11px] ${metricSel ? "opacity-50" : ""}`}><input type="checkbox" checked={scanPatterns && !metricSel} disabled={!!metricSel} onChange={(e) => setScanPatterns(e.target.checked)} data-testid="cs-scan-patterns" />Chart patterns{metricSel ? " (price only)" : ""}</label></Hinted>
            {scanPatterns && (
              <Hinted id="cs-pattern-sens"><span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                sens <input type="number" min={0} max={100} step={5} value={patternSens} onChange={(e) => { const v = parseInt(e.target.value, 10); if (Number.isFinite(v) && v >= 0 && v <= 100) setPatternSens(v); }} className="text-[10px] bg-background border border-border rounded px-1 py-0.5 w-12" data-testid="cs-pattern-sens" />
              </span></Hinted>
            )}
            <Hinted id="cs-include-current"><label className="flex items-center gap-1 text-[11px] ml-2 pl-2 border-l border-border"><input type="checkbox" checked={includeCurrent} onChange={(e) => setIncludeCurrent(e.target.checked)} data-testid="cs-include-current" />Include current (intact / forming)</label></Hinted>
            <span className="text-[10px] text-muted-foreground ml-1" data-testid="cs-detect-summary">
              {[scanHorizontal && "Horizontal", scanMA && "MA", scanFib && "Fib", scanTrendlines && "Trendlines", scanPatterns && "Patterns", scanDonchian && donchianNs.length > 0 && `Donchian ${donchianNs.join("/")}`, scanSqueeze && "Squeeze"].filter(Boolean).join(" · ") || <span className="text-amber-400">none selected</span>}
            </span>
          </div>

          {/* Horizontal / MA / Fib knobs */}
          {anyLevelScan && (
            <div className="flex flex-wrap items-end gap-3 border-t border-border/50 pt-2">
              <span className="text-[9px] uppercase text-muted-foreground tracking-wider self-center">S/R</span>
              {scanMA && (
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">MA Types</label>
                    {ALL_MA_TYPES.map((t) => (<Hinted key={t} id="sr-ma-type"><button type="button" data-testid={`sr-ma-type-${t.toLowerCase()}`} onClick={() => toggleMaType(t)} disabled={running} className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${maTypesList.includes(t) ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`}>{t}</button></Hinted>))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">MA Periods</label>
                    {ALL_MA_PERIODS.map((p) => (<Hinted key={p} id="sr-ma-period"><button type="button" data-testid={`sr-ma-period-${p}`} onClick={() => toggleMaPeriod(p)} disabled={running} className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${maPeriodsList.includes(p) ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground border border-border hover:text-foreground"}`}>{p}</button></Hinted>))}
                  </div>
                </div>
              )}
              <Hinted id="sr-tolerance"><div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Tolerance %</label>
                <input type="number" data-testid="sr-tolerance" value={srTolerancePct} min={0.1} max={5} step={0.1} onChange={(e) => setSrTolerancePct(parseFloat(e.target.value) || 0.5)} disabled={running} className={`${inputCls} w-[70px]`} />
              </div></Hinted>
              <Hinted id="sr-bounce-threshold"><div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Bounce Threshold %</label>
                <input type="number" data-testid="sr-bounce-threshold" value={srBounceThresholdPct} min={0.5} max={10} step={0.1} onChange={(e) => setSrBounceThresholdPct(parseFloat(e.target.value) || 1.5)} disabled={running} className={`${inputCls} w-[70px]`} />
              </div></Hinted>
              <Hinted id="sr-bounce-lookahead"><div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Bounce Lookahead</label>
                <input type="number" data-testid="sr-bounce-lookahead" value={srBounceLookahead} min={1} max={20} step={1} onChange={(e) => setSrBounceLookahead(parseInt(e.target.value) || 5)} disabled={running} className={`${inputCls} w-[60px]`} />
              </div></Hinted>
              <Hinted id="sr-hold-bars"><div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Hold Bars</label>
                <input type="number" data-testid="sr-hold-bars" value={srHoldBars} min={1} max={20} step={1} onChange={(e) => setSrHoldBars(parseInt(e.target.value) || 5)} disabled={running} className={`${inputCls} w-[60px]`} />
              </div></Hinted>
              <Hinted id="sr-min-touches"><div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Min Touches</label>
                <input type="number" data-testid="sr-min-touches" value={srMinTouches} min={1} max={10} step={1} onChange={(e) => setSrMinTouches(parseInt(e.target.value) || 3)} disabled={running} className={`${inputCls} w-[60px]`} />
              </div></Hinted>
              <div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Pivot L / R</label>
                <div className="flex gap-1">
                  <Hinted id="sr-pivot-left"><input type="number" data-testid="sr-pivot-left" value={srPivotLeft} min={1} max={50} step={1} onChange={(e) => setSrPivotLeft(parseInt(e.target.value) || 5)} disabled={running} className={`${inputCls} w-[52px]`} /></Hinted>
                  <Hinted id="sr-pivot-right"><input type="number" data-testid="sr-pivot-right" value={srPivotRight} min={1} max={50} step={1} onChange={(e) => setSrPivotRight(parseInt(e.target.value) || 5)} disabled={running} className={`${inputCls} w-[52px]`} /></Hinted>
                </div>
              </div>
            </div>
          )}

          {/* Trendline knobs */}
          {scanTrendlines && (
            <div className="flex flex-wrap items-end gap-3 border-t border-border/50 pt-2">
              <span className="text-[9px] uppercase text-muted-foreground tracking-wider self-center">Trendlines</span>
              <Hinted id="tl-tv-period"><div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Pivot Period</label>
                <input type="number" data-testid="tl-tv-period" value={tlTvPeriod} min={2} max={100} step={1} onChange={(e) => setTlTvPeriod(Math.max(2, parseInt(e.target.value) || 20))} className="w-14 px-1 py-0.5 text-[10px] bg-background border border-border rounded" />
              </div></Hinted>
              <Hinted id="tl-tv-count"><div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Pivots</label>
                <input type="number" data-testid="tl-tv-count" value={tlTvCount} min={2} max={6} step={1} onChange={(e) => setTlTvCount(Math.min(6, Math.max(2, parseInt(e.target.value) || 3)))} className="w-12 px-1 py-0.5 text-[10px] bg-background border border-border rounded" />
              </div></Hinted>
              <Hinted id="tl-tv-tol"><div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">TV Tol %</label>
                <input type="number" data-testid="tl-tv-tol" value={tlTvTolPct} min={0} step={0.1} onChange={(e) => setTlTvTolPct(Math.max(0, Number(e.target.value) || 0))} className="w-14 px-1 py-0.5 text-[10px] bg-background border border-border rounded" />
              </div></Hinted>
              <Hinted id="tl-filter-broken"><div className="flex flex-col gap-0.5">
                <label className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">Broken Lines</label>
                <label className="flex items-center gap-1 text-[10px]"><input type="checkbox" data-testid="tl-filter-broken" checked={tlFilterBroken} onChange={(e) => setTlFilterBroken(e.target.checked)} />Hide broken</label>
              </div></Hinted>
              <Hinted id="tl-engine"><span className="text-[9px] text-muted-foreground self-center" data-testid="tl-engine">Trendlines v2</span></Hinted>
            </div>
          )}
        </div>

        {/* Progress */}
        {running && (<div className="text-[10px] text-muted-foreground">Scanning {progress.current} / {progress.total}…</div>)}

        {/* ── Level Proximity Rank (lib/levelRank) ── */}
        <div className="border border-border rounded" data-testid="lr-section">
          <Hinted id="lr-toggle"><button type="button" onClick={() => setShowLevelRank((v) => !v)} className="w-full flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-left hover:bg-muted/40" data-testid="lr-toggle">
            {showLevelRank ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} Level Proximity Rank
            <span className="font-normal text-[10px] text-muted-foreground">— every stock in scope by distance to its nearest support / resistance</span>
          </button></Hinted>
          {showLevelRank && <div className="px-2 pb-2"><LevelRankPanel tickers={levelRankTickers} /></div>}
        </div>

        {/* ── Detector results ── */}
        <div className="border border-border rounded">
          <Hinted id="cs-detector-collapse" side="top"><button
            type="button"
            onClick={() => setDetectorCollapsed((c) => !c)}
            className={`w-full flex items-center justify-between px-2 py-1 bg-card/50 hover:bg-card/80 transition-colors ${detectorCollapsed ? "" : "border-b border-border"}`}
            data-testid="cs-detector-collapse"
          >
            <span className="text-[11px] font-bold flex items-center gap-1.5">
              <span className="font-mono text-muted-foreground">{detectorCollapsed ? "▸" : "▾"}</span>
              Detector: {sortedDetResults.length} ticker{sortedDetResults.length === 1 ? "" : "s"}{sortedDetResults.length !== detResults.length ? ` (of ${detResults.length})` : ""}
            </span>
            <span className="text-[10px] text-muted-foreground">{detectorCollapsed ? "click to expand" : "Expand a ticker to see levels, trendlines & the merged chart"}</span>
          </button></Hinted>
          {!detectorCollapsed && (detResults.length === 0 && !running ? (
            <div className="p-3 text-[11px] text-muted-foreground">No detections yet. Configure the source and methods above, then click Run.</div>
          ) : (
            <>
              <ColumnFilterBar cf={cfDet} shown={sortedDetResults.length} total={detResults.length} className="px-3 py-1 border-b border-border" />
              <div className="grid grid-cols-[1fr_1fr_1fr_1fr_1fr_1fr_auto] gap-2 px-3 py-1.5 bg-muted/30 text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
                <div className="cursor-pointer hover:text-foreground select-none" onClick={() => toggleOuterSort("ticker")} data-testid="lt-outer-sort-ticker" data-col="ticker"><span className="inline-flex items-center gap-0.5"><HL id="lt-outer-sort-ticker">Ticker</HL>{outerSI("ticker")}<ColumnFilterButton cf={cfDet} columnKey="ticker" rows={detResults} /></span></div>
                <div className="cursor-pointer hover:text-foreground select-none" onClick={() => toggleOuterSort("currentPrice")} data-testid="lt-outer-sort-price" data-col="currentPrice"><span className="inline-flex items-center gap-0.5"><HL id="lt-outer-sort-price">Last price</HL>{outerSI("currentPrice")}<ColumnFilterButton cf={cfDet} columnKey="currentPrice" rows={detResults} /></span></div>
                <div className="cursor-pointer hover:text-foreground select-none" onClick={() => toggleOuterSort("totalLevels")} data-testid="lt-outer-sort-levels" data-col="totalLevels"><span className="inline-flex items-center gap-0.5"><HL id="lt-outer-sort-levels">Levels found</HL>{outerSI("totalLevels")}<ColumnFilterButton cf={cfDet} columnKey="totalLevels" rows={detResults} /></span></div>
                <div className="cursor-pointer hover:text-foreground select-none" onClick={() => toggleOuterSort("levelScore")} data-testid="lt-outer-sort-best-level" data-col="levelScore"><span className="inline-flex items-center gap-0.5"><HL id="lt-outer-sort-best-level">Best level score</HL>{outerSI("levelScore")}<ColumnFilterButton cf={cfDet} columnKey="levelScore" rows={detResults} /></span></div>
                <div className="cursor-pointer hover:text-foreground select-none" onClick={() => toggleOuterSort("totalLines")} data-testid="lt-outer-sort-lines" data-col="totalLines"><span className="inline-flex items-center gap-0.5"><HL id="lt-outer-sort-lines">Trendlines kept</HL>{outerSI("totalLines")}<ColumnFilterButton cf={cfDet} columnKey="totalLines" rows={detResults} /></span></div>
                <div className="cursor-pointer hover:text-foreground select-none" onClick={() => toggleOuterSort("lineScore")} data-testid="lt-outer-sort-best-line" data-col="lineScore"><span className="inline-flex items-center gap-0.5"><HL id="lt-outer-sort-best-line">Best trendline score</HL>{outerSI("lineScore")}<ColumnFilterButton cf={cfDet} columnKey="lineScore" rows={detResults} /></span></div>
                <div />
              </div>
              {sortedDetResults.length === 0 && detResults.length > 0 && (
                <div className="px-3 py-2 text-[11px] text-muted-foreground border-t border-border" data-testid="lt-det-cf-empty">No rows match the column filters.</div>
              )}
              <TableWindow count={sortedDetResults.length} rowHeight={38} testId="lt-det-window">{(w) => (<>
              {w.padTop > 0 && <div style={{ height: w.padTop }} />}
              {sortedDetResults.slice(w.start, w.end).map((item) => {
                const isExpanded = expandedTicker === item.ticker;
                const bestLevel = item.topLevels[0];
                const bestLine = item.topLines[0];
                const selLevelSet = selectedLevelIdxs[item.ticker] ?? new Set([0]);
                const selLineSet = selectedLineIdxs[item.ticker] ?? new Set([0]);
                const selectedLevels = Array.from(selLevelSet).sort((a, b) => a - b).map((i) => item.topLevels[i]).filter(Boolean);
                const selectedLines = Array.from(selLineSet).sort((a, b) => a - b).map((i) => item.topLines[i]).filter(Boolean);
                const lineRowsAll: LineRow[] = item.topLines.map((line: any, originalIdx: number) => ({ line, originalIdx }));
                const lineRowsShown = cfTl.apply(lineRowsAll);
                return (
                  <div key={item.ticker} className="border-t border-border">
                    {/* A div acting as the row button (not a <button>) so the Charts icon can sit inside it. */}
                    <Hinted id="lt-det-row" side="top"><div role="button" tabIndex={0} aria-expanded={isExpanded}
                      className="w-full grid grid-cols-[1fr_1fr_1fr_1fr_1fr_1fr_auto] gap-2 px-3 py-2 hover:bg-accent/30 text-left items-center cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-primary"
                      onClick={() => setExpandedTicker(isExpanded ? null : item.ticker)}
                      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setExpandedTicker(isExpanded ? null : item.ticker); } }}
                      data-testid={`lt-det-row-${item.ticker}`}>
                      <span className="font-mono text-xs font-bold whitespace-nowrap">
                        {item.ticker}
                        <OpenInChartsButton ticker={item.pairA && item.pairB ? `${String(item.pairA).toUpperCase()}/${String(item.pairB).toUpperCase()}` : item.ticker} source="Levels & Trendlines" testId={`lt-det-open-charts-${item.ticker}`} className="ml-1.5" />
                      </span>
                      <span className="font-mono text-[11px]">{ranMetric && !item.pairA && !String(item.ticker).toUpperCase().startsWith("BASKET:") ? "" : "$"}{item.currentPrice.toFixed(2)}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">{item.totalLevels}{bestLevel ? ` · ${levelLabel(bestLevel)}` : ""}</span>
                      <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded w-fit" style={{ backgroundColor: scoreBg(bestLevel?.compositeScore ?? 0) }}>{bestLevel ? (bestLevel.compositeScore * 100).toFixed(1) : "—"}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">{item.totalLines}{bestLine ? ` · ${bestLine.kind === "resistance" ? "R" : "S"}` : ""}</span>
                      <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded w-fit" style={{ backgroundColor: scoreBg(bestLine?.compositeScore ?? 0) }}>{bestLine ? (bestLine.compositeScore * 100).toFixed(1) : "—"}</span>
                      <span className="text-[10px] font-mono text-muted-foreground w-6 text-center">{isExpanded ? "▾" : "▸"}</span>
                    </div></Hinted>

                    {isExpanded && (
                      <div className="px-4 pb-3 bg-card/20 space-y-3">
                        {/* Levels detail */}
                        {item.topLevels.length > 0 && (
                          <div>
                            <div className="text-[9px] font-mono text-muted-foreground mb-1 pt-1">Levels — top {item.topLevels.length} of {item.totalLevels}:</div>
                            {(() => {
                              const allRows: LevelRow[] = item.topLevels.map((level: any, originalIdx: number) => ({ level, originalIdx, dist: item.currentPrice > 0 ? (level.price - item.currentPrice) / item.currentPrice : 0, isResistance: level.price > item.currentPrice }));
                              const shownRows = [...cfSr.apply(allRows)];
                              const dirMult = levelSort.dir === "asc" ? 1 : -1;
                              shownRows.sort((a: any, b: any) => {
                                switch (levelSort.key) {
                                  case "rank": return (a.originalIdx - b.originalIdx) * dirMult;
                                  case "type": return levelLabel(a.level).localeCompare(levelLabel(b.level)) * dirMult;
                                  case "sr": return ((a.isResistance ? 1 : 0) - (b.isResistance ? 1 : 0)) * dirMult;
                                  case "price": return (a.level.price - b.level.price) * dirMult;
                                  case "dist": return (a.dist - b.dist) * dirMult;
                                  case "touches": return (a.level.touchCount - b.level.touchCount) * dirMult;
                                  case "bounce": return (a.level.bounceReverseRate - b.level.bounceReverseRate) * dirMult;
                                  case "avgBounce": return (a.level.avgBounceMagnitudePct - b.level.avgBounceMagnitudePct) * dirMult;
                                  case "hold": return (a.level.holdRate - b.level.holdRate) * dirMult;
                                  case "days": { const ad = a.level.daysSinceLastTouch ?? Number.POSITIVE_INFINITY, bd = b.level.daysSinceLastTouch ?? Number.POSITIVE_INFINITY; return (ad - bd) * dirMult; }
                                  case "score": return (a.level.compositeScore - b.level.compositeScore) * dirMult;
                                  default: return 0;
                                }
                              });
                              // Groups exist by the unfiltered rows so headers (and their filter
                              // funnels) stay reachable when column filters empty a group.
                              const groups = [
                                { key: "horizontal", label: "Horizontal levels", all: allRows.filter((r: any) => r.level.type === "horizontal"), rows: shownRows.filter((r: any) => r.level.type === "horizontal") },
                                { key: "ma", label: "Moving averages", all: allRows.filter((r: any) => r.level.type === "ma"), rows: shownRows.filter((r: any) => r.level.type === "ma") },
                                { key: "fib", label: "Fibonacci retracements", all: allRows.filter((r: any) => r.level.type === "fib"), rows: shownRows.filter((r: any) => r.level.type === "fib") },
                              ].filter((g) => g.all.length > 0);
                              return (<>
                                <ColumnFilterBar cf={cfSr} shown={shownRows.length} total={allRows.length} className="py-0.5" />
                                {groups.map((g) => (
                                <details key={g.key} open className="mb-1" data-testid={`lt-levels-group-${g.key}`}>
                                  <summary className="cursor-pointer select-none text-[10px] font-mono font-bold text-muted-foreground hover:text-foreground py-0.5">{g.label} ({g.rows.length !== g.all.length ? `${g.rows.length} of ${g.all.length}` : g.rows.length})</summary>
                                  <table className="w-full text-[10px] font-mono border-collapse">
                                    <thead>
                                      <tr className="border-b border-border text-muted-foreground text-[9px] uppercase tracking-wider">
                                        <th className="py-1 px-1 w-6" />
                                        <th className="text-left py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLevelSort("rank")} data-testid={`sr-sort-rank-${g.key}`} data-col="rank"><span className="inline-flex items-center gap-0.5"><HL id="sr-sort-rank">Rank</HL>{levelSI("rank")}</span></th>
                                        <th className="text-left py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLevelSort("type")} data-testid={`sr-sort-type-${g.key}`} data-col="type"><span className="inline-flex items-center gap-0.5"><HL id="sr-sort-type">Type</HL>{levelSI("type")}<ColumnFilterButton cf={cfSr} columnKey="type" rows={allRows} /></span></th>
                                        <th className="text-left py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLevelSort("sr")} data-testid={`sr-sort-sr-${g.key}`} data-col="sr"><span className="inline-flex items-center gap-0.5"><HL id="sr-sort-sr">Side</HL>{levelSI("sr")}<ColumnFilterButton cf={cfSr} columnKey="sr" rows={allRows} /></span></th>
                                        <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLevelSort("price")} data-testid={`sr-sort-price-${g.key}`} data-col="price"><span className="inline-flex items-center gap-0.5"><HL id="sr-sort-price">Level price</HL>{levelSI("price")}<ColumnFilterButton cf={cfSr} columnKey="price" rows={allRows} /></span></th>
                                        <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLevelSort("dist")} data-testid={`sr-sort-dist-${g.key}`} data-col="dist"><span className="inline-flex items-center gap-0.5"><HL id="sr-sort-dist">Level vs price %</HL>{levelSI("dist")}<ColumnFilterButton cf={cfSr} columnKey="dist" rows={allRows} /></span></th>
                                        <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLevelSort("touches")} data-testid={`sr-sort-touches-${g.key}`} data-col="touches"><span className="inline-flex items-center gap-0.5"><HL id="sr-sort-touches">Touches</HL>{levelSI("touches")}<ColumnFilterButton cf={cfSr} columnKey="touches" rows={allRows} /></span></th>
                                        <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLevelSort("bounce")} data-testid={`sr-sort-bounce-${g.key}`} data-col="bounce"><span className="inline-flex items-center gap-0.5"><HL id="sr-sort-bounce">% touches reversed</HL>{levelSI("bounce")}<ColumnFilterButton cf={cfSr} columnKey="bounce" rows={allRows} /></span></th>
                                        <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLevelSort("avgBounce")} data-testid={`sr-sort-avgBounce-${g.key}`} data-col="avgBounce"><span className="inline-flex items-center gap-0.5"><HL id="sr-sort-avgBounce">Avg bounce %</HL>{levelSI("avgBounce")}<ColumnFilterButton cf={cfSr} columnKey="avgBounce" rows={allRows} /></span></th>
                                        <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLevelSort("hold")} data-testid={`sr-sort-hold-${g.key}`} data-col="hold"><span className="inline-flex items-center gap-0.5"><HL id="sr-sort-hold">% touches held</HL>{levelSI("hold")}<ColumnFilterButton cf={cfSr} columnKey="hold" rows={allRows} /></span></th>
                                        <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLevelSort("days")} data-testid={`sr-sort-days-${g.key}`} data-col="days"><span className="inline-flex items-center gap-0.5"><HL id="sr-sort-days">Days since touch</HL>{levelSI("days")}<ColumnFilterButton cf={cfSr} columnKey="days" rows={allRows} /></span></th>
                                        <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLevelSort("score")} data-testid={`sr-sort-score-${g.key}`} data-col="score"><span className="inline-flex items-center gap-0.5"><HL id="sr-sort-score">Level strength</HL>{levelSI("score")}<ColumnFilterButton cf={cfSr} columnKey="score" rows={allRows} /></span></th>
                                        <th className="py-1 px-1 text-right">Action</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {g.rows.length === 0 && (
                                        <tr><td colSpan={13} className="py-1 px-1 text-muted-foreground" data-testid={`sr-cf-empty-${g.key}`}>No rows match the column filters.</td></tr>
                                      )}
                                      {g.rows.map(({ level, originalIdx, dist, isResistance }: any) => {
                                        const isSelected = selLevelSet.has(originalIdx);
                                        return (
                                          <tr key={originalIdx} className={`border-b border-border/30 cursor-pointer transition-colors ${isSelected ? "bg-cyan-500/15 ring-1 ring-cyan-400/40" : "hover:bg-accent/10"}`} onClick={() => toggleLevelSelection(item.ticker, originalIdx)} data-testid={`sr-level-row-${originalIdx}`}>
                                            <td className="py-1 px-1 text-center" onClick={(e) => { e.stopPropagation(); toggleLevelSelection(item.ticker, originalIdx); }}><Hinted id="sr-level-check"><input type="checkbox" checked={isSelected} readOnly className="cursor-pointer" data-testid={`sr-level-check-${originalIdx}`} /></Hinted></td>
                                            <td className="py-1 px-1 text-muted-foreground">{originalIdx + 1}</td>
                                            <td className="py-1 px-1"><span className={`px-1 py-0.5 rounded text-[9px] font-bold ${level.type === "horizontal" ? "bg-blue-500/20 text-blue-400" : level.type === "ma" ? "bg-violet-500/20 text-violet-400" : "bg-amber-500/20 text-amber-800 dark:text-amber-400"}`}>{levelLabel(level)}</span></td>
                                            <td className="py-1 px-1"><span className={`px-1 py-0.5 rounded text-[9px] font-bold ${isResistance ? "bg-red-500/20 text-red-800 dark:text-red-400" : "bg-green-500/20 text-green-800 dark:text-green-400"}`}>{isResistance ? "R" : "S"}</span></td>
                                            <td className="py-1 px-1 text-right">{ranMetric && !item.pairA && !String(item.ticker).toUpperCase().startsWith("BASKET:") ? "" : "$"}{level.price.toFixed(2)}</td>
                                            <td className={`py-1 px-1 text-right ${dist >= 0 ? "text-green-400" : "text-red-400"}`}>{pctSigned(dist)}</td>
                                            <td className="py-1 px-1 text-right">{level.touchCount}</td>
                                            <td className="py-1 px-1 text-right">{(level.bounceReverseRate * 100).toFixed(1)}%</td>
                                            <td className="py-1 px-1 text-right">{level.avgBounceMagnitudePct.toFixed(2)}%</td>
                                            <td className="py-1 px-1 text-right">{(level.holdRate * 100).toFixed(1)}%</td>
                                            <td className="py-1 px-1 text-right text-muted-foreground">{level.daysSinceLastTouch !== null ? `${level.daysSinceLastTouch}d` : "—"}</td>
                                            <td className="py-1 px-1 text-right"><span className="px-1 py-0.5 rounded font-bold" style={{ backgroundColor: scoreBg(level.compositeScore) }}>{(level.compositeScore * 100).toFixed(1)}</span></td>
                                            <td className="py-1 px-1 text-right"><Hinted id="sr-send-charts"><button onClick={(e) => { e.stopPropagation(); sendLevelsToCharts(item.ticker, [level], item.pairA, item.pairB); }} className="px-1.5 py-0.5 rounded text-[9px] bg-cyan-500/20 text-cyan-800 dark:text-cyan-400 hover:bg-cyan-500/30 hover:text-cyan-300" data-testid={`sr-send-charts-${originalIdx}`}>→ Charts</button></Hinted></td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </details>
                              ))}
                              </>);
                            })()}
                            <div className="flex items-center gap-2 text-[10px] mt-1 flex-wrap">
                              <span className="text-muted-foreground">Plotting {selectedLevels.length} of {item.topLevels.length} levels</span>
                              <Hinted id="sr-select-all"><button onClick={() => setSelectedLevelIdxs((prev) => ({ ...prev, [item.ticker]: new Set(item.topLevels.map((_: any, i: number) => i)) }))} className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground hover:text-foreground" data-testid={`sr-select-all-${item.ticker}`}>Select all</button></Hinted>
                              <Hinted id="sr-clear"><button onClick={() => setSelectedLevelIdxs((prev) => ({ ...prev, [item.ticker]: new Set() }))} className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground hover:text-foreground" data-testid={`sr-clear-${item.ticker}`}>Clear</button></Hinted>
                              <Hinted id="sr-send-all-charts"><button onClick={() => sendLevelsToCharts(item.ticker, selectedLevels, item.pairA, item.pairB)} disabled={selectedLevels.length === 0} className={`px-2 py-0.5 rounded ${selectedLevels.length === 0 ? "bg-muted text-muted-foreground dark:text-muted-foreground/90 cursor-not-allowed" : "bg-cyan-500/20 text-cyan-800 dark:text-cyan-400 hover:bg-cyan-500/30"}`} data-testid={`sr-send-all-charts-${item.ticker}`}>Send {selectedLevels.length} → Charts</button></Hinted>
                            </div>
                          </div>
                        )}

                        {/* Trendlines detail */}
                        {item.topLines.length > 0 && (
                          <div>
                            <div className="text-[9px] font-mono text-muted-foreground mb-1 pt-1">Trendlines — top {item.topLines.length} of {item.totalLines}:</div>
                            <details open data-testid="lt-lines-group-diagonal">
                            <summary className="cursor-pointer select-none text-[10px] font-mono font-bold text-muted-foreground hover:text-foreground py-0.5">Diagonal trendlines ({lineRowsShown.length !== lineRowsAll.length ? `${lineRowsShown.length} of ${lineRowsAll.length}` : lineRowsAll.length})</summary>
                            <ColumnFilterBar cf={cfTl} shown={lineRowsShown.length} total={lineRowsAll.length} className="py-0.5" />
                            <table className="w-full text-[10px] font-mono border-collapse">
                              <thead>
                                <tr className="border-b border-border text-muted-foreground text-[9px] uppercase tracking-wider">
                                  <th className="py-1 px-1 w-6" />
                                  <th className="text-left py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLineSort("rank")} data-testid="tl-sort-rank" data-col="rank"><span className="inline-flex items-center gap-0.5"><HL id="tl-sort-rank">Rank</HL>{lineSI("rank")}</span></th>
                                  <th className="text-left py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLineSort("kind")} data-testid="tl-sort-kind" data-col="kind"><span className="inline-flex items-center gap-0.5"><HL id="tl-sort-kind">Side</HL>{lineSI("kind")}<ColumnFilterButton cf={cfTl} columnKey="kind" rows={lineRowsAll} /></span></th>
                                  <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLineSort("slope")} data-testid="tl-sort-slope" data-col="slope"><span className="inline-flex items-center gap-0.5"><HL id="tl-sort-slope">Slope % / yr</HL>{lineSI("slope")}<ColumnFilterButton cf={cfTl} columnKey="slope" rows={lineRowsAll} /></span></th>
                                  <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLineSort("touches")} data-testid="tl-sort-touches" data-col="touches"><span className="inline-flex items-center gap-0.5"><HL id="tl-sort-touches">Touches</HL>{lineSI("touches")}<ColumnFilterButton cf={cfTl} columnKey="touches" rows={lineRowsAll} /></span></th>
                                  <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLineSort("rSquared")} data-testid="tl-sort-r2" data-col="rSquared"><span className="inline-flex items-center gap-0.5"><HL id="tl-sort-r2">Fit (R²)</HL>{lineSI("rSquared")}<ColumnFilterButton cf={cfTl} columnKey="rSquared" rows={lineRowsAll} /></span></th>
                                  <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLineSort("span")} data-testid="tl-sort-span" data-col="span"><span className="inline-flex items-center gap-0.5"><HL id="tl-sort-span">Span (bars)</HL>{lineSI("span")}<ColumnFilterButton cf={cfTl} columnKey="span" rows={lineRowsAll} /></span></th>
                                  <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLineSort("days")} data-testid="tl-sort-days" data-col="days"><span className="inline-flex items-center gap-0.5"><HL id="tl-sort-days">Days since touch</HL>{lineSI("days")}<ColumnFilterButton cf={cfTl} columnKey="days" rows={lineRowsAll} /></span></th>
                                  <th className="text-left py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLineSort("broken")} data-testid="tl-sort-broken" data-col="broken"><span className="inline-flex items-center gap-0.5"><HL id="tl-sort-broken">Broken</HL>{lineSI("broken")}<ColumnFilterButton cf={cfTl} columnKey="broken" rows={lineRowsAll} /></span></th>
                                  <th className="text-right py-1 px-1 cursor-pointer hover:text-foreground select-none" onClick={() => toggleLineSort("score")} data-testid="tl-sort-score" data-col="score"><span className="inline-flex items-center gap-0.5"><HL id="tl-sort-score">Line strength</HL>{lineSI("score")}<ColumnFilterButton cf={cfTl} columnKey="score" rows={lineRowsAll} /></span></th>
                                  <th className="py-1 px-1 text-right">Action</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(() => {
                                  const dirMult = lineSort.dir === "asc" ? 1 : -1;
                                  const rows = [...lineRowsShown];
                                  if (rows.length === 0) return (<tr><td colSpan={11} className="py-1 px-1 text-muted-foreground" data-testid="tl-cf-empty">No rows match the column filters.</td></tr>);
                                  rows.sort((a: any, b: any) => {
                                    switch (lineSort.key) {
                                      case "rank": return (a.originalIdx - b.originalIdx) * dirMult;
                                      case "kind": return a.line.kind.localeCompare(b.line.kind) * dirMult;
                                      case "slope": return (a.line.slopePctPerYear - b.line.slopePctPerYear) * dirMult;
                                      case "touches": return (a.line.touchCount - b.line.touchCount) * dirMult;
                                      case "rSquared": return (a.line.rSquared - b.line.rSquared) * dirMult;
                                      case "span": return (a.line.spanBars - b.line.spanBars) * dirMult;
                                      case "days": { const ad = a.line.daysSinceLastTouch ?? Number.POSITIVE_INFINITY, bd = b.line.daysSinceLastTouch ?? Number.POSITIVE_INFINITY; return (ad - bd) * dirMult; }
                                      case "broken": return ((a.line.broken ? 1 : 0) - (b.line.broken ? 1 : 0)) * dirMult;
                                      case "score": return (a.line.compositeScore - b.line.compositeScore) * dirMult;
                                      default: return 0;
                                    }
                                  });
                                  return rows.map(({ line, originalIdx }: any) => {
                                    const isSelected = selLineSet.has(originalIdx);
                                    return (
                                      <tr key={originalIdx} className={`border-b border-border/30 cursor-pointer transition-colors ${isSelected ? "bg-cyan-500/15 ring-1 ring-cyan-400/40" : "hover:bg-accent/10"}`} onClick={() => toggleLineSelection(item.ticker, originalIdx)} data-testid={`tl-line-row-${originalIdx}`}>
                                        <td className="py-1 px-1 text-center" onClick={(e) => { e.stopPropagation(); toggleLineSelection(item.ticker, originalIdx); }}><Hinted id="tl-line-check"><input type="checkbox" checked={isSelected} readOnly className="cursor-pointer" data-testid={`tl-line-check-${originalIdx}`} /></Hinted></td>
                                        <td className="py-1 px-1 text-muted-foreground">{originalIdx + 1}</td>
                                        <td className="py-1 px-1"><span className={`px-1 py-0.5 rounded text-[9px] font-bold ${line.kind === "resistance" ? "bg-red-500/20 text-red-800 dark:text-red-400" : "bg-green-500/20 text-green-800 dark:text-green-400"}`}>{line.kind === "resistance" ? "R" : "S"}</span></td>
                                        <td className={`py-1 px-1 text-right ${line.slopePctPerYear >= 0 ? "text-green-400" : "text-red-400"}`}>{line.slopePctPerYear >= 0 ? "+" : ""}{(line.slopePctPerYear * 100).toFixed(1)}%</td>
                                        <td className="py-1 px-1 text-right">{line.touchCount}</td>
                                        <td className="py-1 px-1 text-right">{(line.rSquared * 100).toFixed(1)}%</td>
                                        <td className="py-1 px-1 text-right">{line.spanBars}</td>
                                        <td className="py-1 px-1 text-right text-muted-foreground">{line.daysSinceLastTouch !== null ? `${line.daysSinceLastTouch}d` : "—"}</td>
                                        <td className="py-1 px-1">{line.broken ? <span className="px-1 py-0.5 rounded text-[9px] font-bold bg-orange-500/20 text-orange-800 dark:text-orange-400">B</span> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}</td>
                                        <td className="py-1 px-1 text-right"><span className="px-1 py-0.5 rounded font-bold" style={{ backgroundColor: scoreBg(line.compositeScore) }}>{(line.compositeScore * 100).toFixed(1)}</span></td>
                                        <td className="py-1 px-1 text-right"><Hinted id="tl-send-charts"><button onClick={(e) => { e.stopPropagation(); sendLinesToCharts(item, [line]); }} className="px-1.5 py-0.5 rounded text-[9px] bg-cyan-500/20 text-cyan-800 dark:text-cyan-400 hover:bg-cyan-500/30 hover:text-cyan-300" data-testid={`tl-send-charts-${originalIdx}`}>→ Charts</button></Hinted></td>
                                      </tr>
                                    );
                                  });
                                })()}
                              </tbody>
                            </table>
                            </details>
                            <div className="flex items-center gap-2 text-[10px] mt-1 flex-wrap">
                              <span className="text-muted-foreground">Plotting {selectedLines.length} of {item.topLines.length} trendlines</span>
                              <Hinted id="tl-select-all"><button onClick={() => setSelectedLineIdxs((prev) => ({ ...prev, [item.ticker]: new Set(item.topLines.map((_: any, i: number) => i)) }))} className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground hover:text-foreground" data-testid={`tl-select-all-${item.ticker}`}>Select all</button></Hinted>
                              <Hinted id="tl-clear"><button onClick={() => setSelectedLineIdxs((prev) => ({ ...prev, [item.ticker]: new Set() }))} className="px-1.5 py-0.5 rounded bg-muted text-muted-foreground hover:text-foreground" data-testid={`tl-clear-${item.ticker}`}>Clear</button></Hinted>
                              <Hinted id="tl-send-all-charts"><button onClick={() => sendLinesToCharts(item, selectedLines)} disabled={selectedLines.length === 0} className={`px-2 py-0.5 rounded ${selectedLines.length === 0 ? "bg-muted text-muted-foreground dark:text-muted-foreground/90 cursor-not-allowed" : "bg-cyan-500/20 text-cyan-800 dark:text-cyan-400 hover:bg-cyan-500/30"}`} data-testid={`tl-send-all-charts-${item.ticker}`}>Send {selectedLines.length} → Charts</button></Hinted>
                            </div>
                          </div>
                        )}

                        {item.topLevels.length === 0 && item.topLines.length === 0 && (
                          <div className="py-2 text-[10px] font-mono text-muted-foreground">No levels or trendlines detected with current settings.</div>
                        )}

                        {/* Merged chart */}
                        {item.bars.dates.length === 0 ? <div className="py-2 text-[10px] font-mono text-muted-foreground">Loading chart…</div> : <CombinedChart ticker={item.ticker} unitPrefix={item.metric && item.metric !== "close" && item.metric !== "ratio" ? "" : "$"} bars={item.bars} levels={selectedLevels} lines={selectedLines} height={480} futureBars={futureBars} activeIndicators={indicatorsMap[item.ticker]} anchorPickActive={anchorPick} onAnchorPick={(date) => handleAnchorPick(item.ticker, date)} />}
                      </div>
                    )}
                  </div>
                );
              })}
              {w.padBottom > 0 && <div style={{ height: w.padBottom }} />}
              </>)}</TableWindow>
            </>
          ))}
        </div>

        {/* ── Crossing Screener results ── */}
        <div className="border border-border rounded">
          <div className={`flex items-center bg-card/50 ${screenerCollapsed ? "" : "border-b border-border"}`}>
            <Hinted id="cs-screener-collapse" side="top"><button
              type="button"
              onClick={() => setScreenerCollapsed((c) => !c)}
              className="flex-1 flex items-center justify-between px-2 py-1 hover:bg-card/80 transition-colors"
              data-testid="cs-screener-collapse"
            >
              <span className="text-[11px] font-bold flex items-center gap-1.5">
                <span className="font-mono text-muted-foreground">{screenerCollapsed ? "▸" : "▾"}</span>
                Crossing Screener: {cfCrossResults.length} signal{cfCrossResults.length === 1 ? "" : "s"}{cfCrossResults.length !== volFilteredResults.length ? ` (of ${volFilteredResults.length})` : ""}
                {minVolX > 0 && results.length > volFilteredResults.length && (<span className="ml-2 text-[10px] text-amber-400">({results.length - volFilteredResults.length} hidden by Vol× ≥ {minVolX})</span>)}
                {skipped.length > 0 && (<span className="ml-2 text-[10px] text-muted-foreground">({skipped.length} skipped)</span>)}
              </span>
              <span className="text-[10px] text-muted-foreground">{screenerCollapsed ? "click to expand" : "Crossings + breakouts · sorted by candles ago, then score"}</span>
            </button></Hinted>
            <Hinted id="cs-export-csv"><button
              type="button"
              onClick={() => exportScreenerCsv(sortedResults)}
              disabled={sortedResults.length === 0}
              className="mx-2 px-2 py-0.5 rounded text-[10px] border border-border text-muted-foreground hover:text-foreground hover:bg-card/80 disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="cs-export-csv"
            >
              CSV
            </button></Hinted>
          </div>
          {!screenerCollapsed && (results.length === 0 && !running ? (
            <div className="p-3 text-[11px] text-muted-foreground">No crossings or breakouts yet. Configure source, lookback, and methods, then click Run.</div>
          ) : (
            <div className="overflow-x-auto p-1 space-y-1">
              <ColumnFilterBar cf={cfCross} shown={cfCrossResults.length} total={volFilteredResults.length} className="px-1 py-0.5" />
              {(() => {
                const categoryOf = (row: CrossResult): string =>
                  row.kind === "trendline" ? "Diagonal trendlines"
                    : row.kind === "pattern" ? "Chart pattern breakouts"
                    : row.kind === "breakout" ? (row.subtype.startsWith("New") ? "Donchian breakouts" : "Squeeze breakouts")
                    : row.subtype.startsWith("MA") ? "Moving averages"
                    : row.subtype.startsWith("Fib") ? "Fibonacci"
                    : "Horizontal levels";
                const ORDER = ["Horizontal levels", "Moving averages", "Fibonacci", "Diagonal trendlines", "Chart pattern breakouts", "Donchian breakouts", "Squeeze breakouts"];
                // Groups exist by the pre-column-filter rows so a fully filtered group
                // keeps its header (and filter funnels) reachable.
                const grouped = new Map<string, CrossResult[]>();
                for (const r of volFilteredResults) { const c = categoryOf(r); if (!grouped.has(c)) grouped.set(c, []); }
                for (const r of sortedResults) grouped.get(categoryOf(r))?.push(r);
                return ORDER.filter((c) => grouped.has(c)).map((c) => {
                  const rows = grouped.get(c)!;
                  const slug = c.toLowerCase().replace(/[^a-z]+/g, "-");
                  return (
                    <details key={c} open data-testid={`cs-group-${slug}`}>
                      <summary className="cursor-pointer select-none text-[10px] font-mono font-bold text-muted-foreground hover:text-foreground py-0.5">{c} ({rows.length})</summary>
                      <TableWindow count={rows.length} testId={`cs-window-${slug}`}>{(w) => (
                      <table className="w-full text-[11px]">
                        <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                          <tr>
                            <th className="text-left px-2 py-1 font-mono" data-testid="cs-col-ticker"><SortHeader label="Ticker" columnKey="ticker" sort={sort} hint={getHint("cs-col-ticker")} hintId="cs-col-ticker" filter={<ColumnFilterButton cf={cfCross} columnKey="ticker" rows={volFilteredResults} />} /></th>
                            <th className="text-left px-2 py-1 font-mono" data-testid="cs-col-kind"><SortHeader label="Kind" columnKey="kind" sort={sort} hint={getHint("cs-col-kind")} hintId="cs-col-kind" filter={<ColumnFilterButton cf={cfCross} columnKey="kind" rows={volFilteredResults} />} /></th>
                            <th className="text-left px-2 py-1 font-mono" data-testid="cs-col-status"><SortHeader label="Status" columnKey="status" sort={sort} hint={getHint("cs-col-status")} hintId="cs-col-status" filter={<ColumnFilterButton cf={cfCross} columnKey="status" rows={volFilteredResults} />} /></th>
                            <th className="text-left px-2 py-1 font-mono" data-testid="cs-col-direction"><SortHeader label="Direction" columnKey="direction" sort={sort} hint={getHint("cs-col-direction")} hintId="cs-col-direction" filter={<ColumnFilterButton cf={cfCross} columnKey="direction" rows={volFilteredResults} />} /></th>
                            <th className="text-right px-2 py-1 font-mono" data-testid="cs-col-candles-ago"><SortHeader label="Bars since break" columnKey="candlesAgo" sort={sort} hint={getHint("cs-col-candles-ago")} hintId="cs-col-candles-ago" filter={<ColumnFilterButton cf={cfCross} columnKey="candlesAgo" rows={volFilteredResults} />} align="right" /></th>
                            <th className="text-left px-2 py-1 font-mono" data-testid="cs-col-cross-date"><SortHeader label="Break date" columnKey="crossDate" sort={sort} hint={getHint("cs-col-cross-date")} hintId="cs-col-cross-date" filter={<ColumnFilterButton cf={cfCross} columnKey="crossDate" rows={volFilteredResults} />} /></th>
                            <th className="text-right px-2 py-1 font-mono" data-testid="cs-col-close-at-cross"><SortHeader label="Close on break bar" columnKey="closeAtCross" sort={sort} hint={getHint("cs-col-close-at-cross")} hintId="cs-col-close-at-cross" filter={<ColumnFilterButton cf={cfCross} columnKey="closeAtCross" rows={volFilteredResults} />} align="right" /></th>
                            <th className="text-right px-2 py-1 font-mono" data-testid="cs-col-level"><SortHeader label="Level at break" columnKey="levelValueAtCross" sort={sort} hint={getHint("cs-col-level")} hintId="cs-col-level" filter={<ColumnFilterButton cf={cfCross} columnKey="levelValueAtCross" rows={volFilteredResults} />} align="right" /></th>
                            <th className="text-right px-2 py-1 font-mono" data-testid="cs-col-current"><SortHeader label="Last price" columnKey="currentPrice" sort={sort} hint={getHint("cs-col-current")} hintId="cs-col-current" filter={<ColumnFilterButton cf={cfCross} columnKey="currentPrice" rows={volFilteredResults} />} align="right" /></th>
                            <th className="text-right px-2 py-1 font-mono" data-testid="cs-col-dist"><SortHeader label="Price vs level now %" columnKey="distancePct" sort={sort} hint={getHint("cs-col-dist")} hintId="cs-col-dist" filter={<ColumnFilterButton cf={cfCross} columnKey="distancePct" rows={volFilteredResults} />} align="right" /></th>
                            <th className="text-right px-2 py-1 font-mono" data-testid="cs-col-volx"><SortHeader label="Break vol. vs 20-bar avg (×)" columnKey="volRatio" sort={sort} hint={getHint("cs-col-volx")} hintId="cs-col-volx" filter={<ColumnFilterButton cf={cfCross} columnKey="volRatio" rows={volFilteredResults} />} align="right" /></th>
                            <th className="text-right px-2 py-1 font-mono" data-testid="cs-col-score"><SortHeader label="Break score (0–1)" columnKey="score" sort={sort} hint={getHint("cs-col-score")} hintId="cs-col-score" filter={<ColumnFilterButton cf={cfCross} columnKey="score" rows={volFilteredResults} />} align="right" /></th>
                            <th className="px-2 py-1" />
                          </tr>
                        </thead>
                        <tbody>
                          {rows.length === 0 && (
                            <tr><td colSpan={13} className="px-2 py-2 text-muted-foreground" data-testid={`cs-cf-empty-${slug}`}>No rows match the column filters.</td></tr>
                          )}
                          <SpacerRow height={w.padTop} colSpan={13} />
                          {rows.slice(w.start, w.end).map((row, k) => { const idx = w.start + k; return (
                            <tr key={`${row.ticker}-${row.kind}-${idx}`} className="border-t border-border hover:bg-card/40" data-testid={`cs-row-${row.ticker}-${slug}-${idx}`}>
                              <td className="px-2 py-1 font-bold whitespace-nowrap">
                                {row.ticker}
                                <OpenInChartsButton ticker={row.pairA && row.pairB ? `${row.pairA.toUpperCase()}/${row.pairB.toUpperCase()}` : row.ticker} source="Levels & Trendlines" testId={`lt-open-charts-${row.ticker}`} className="ml-1.5" />
                              </td>
                              <td className="px-2 py-1">{row.subtype}</td>
                              <td className="px-2 py-1" data-testid={`cs-status-${row.ticker}-${slug}-${idx}`}>
                                <span className={row.status === "broke" ? "font-bold" : row.status === "failed" ? "text-amber-400" : "text-muted-foreground"}>{STATUS_LABEL[row.status]}</span>
                              </td>
                              <td className="px-2 py-1">
                                {row.direction === "none"
                                  ? <span className="text-muted-foreground">—</span>
                                  : <span className={`${row.direction === "up" ? "text-emerald-400" : "text-rose-400"} ${row.status === "broke" || row.status === "failed" ? "font-bold" : ""}`} title={row.status === "forming" ? "Expected breakout direction" : row.direction === "up" ? "Close moved from below to above the level" : "Close moved from above to below the level"}>{row.direction === "up" ? "▲ up" : "▼ down"}</span>}
                              </td>
                              <td className="px-2 py-1 text-right">{row.candlesAgo ?? "—"}</td>
                              <td className="px-2 py-1">{row.crossDate || "—"}</td>
                              <td className="px-2 py-1 text-right">{Number.isFinite(row.closeAtCross) ? row.closeAtCross.toFixed(2) : "—"}</td>
                              <td className="px-2 py-1 text-right">{row.levelValueAtCross.toFixed(2)}</td>
                              <td className="px-2 py-1 text-right">{row.currentPrice.toFixed(2)}</td>
                              <td className="px-2 py-1 text-right">{(row.distancePct * 100).toFixed(2)}%</td>
                              <td className={`px-2 py-1 text-right ${row.volRatio != null && row.volRatio >= 2 ? "text-emerald-400 font-bold" : ""}`}>{row.volRatio != null ? `${row.volRatio.toFixed(1)}×` : "—"}</td>
                              <td className="px-2 py-1 text-right" title={row.scoreNote}>{row.score.toFixed(2)}</td>
                              <td className="px-2 py-1">
                                <Hinted id="cs-send"><button onClick={() => handleSendCross(row)} className="text-[10px] px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/30" data-testid={`cs-send-${row.ticker}-${slug}-${idx}`}>→ Charts</button></Hinted>
                              </td>
                            </tr>
                          ); })}
                          <SpacerRow height={w.padBottom} colSpan={13} />
                        </tbody>
                      </table>
                      )}</TableWindow>
                    </details>
                  );
                });
              })()}
            </div>
          ))}
        </div>

        {/* Skipped */}
        <SkippedNames skipped={skipped} testId="cs-skipped" />
      </div>
    </div>

    {/* Canonical indicators panel — targets the expanded row's merged chart.
        Pane ticker is passed only for plain symbols (pair ratios / basket
        composites have no OHLC endpoint for Find-Best-MA / best-lag). */}
    {showIndicators && (() => {
      const plainTicker = expandedTicker && !expandedTicker.includes("/") && !expandedTicker.includes(":") ? expandedTicker : undefined;
      const panelPanes = expandedTicker ? [{ id: expandedTicker, label: expandedTicker, ticker: plainTicker }] : [];
      return (
        <IndicatorsPanel
          panes={panelPanes}
          indicatorsMap={indicatorsMap}
          activePaneId={expandedTicker}
          onSelectPane={(id) => setExpandedTicker(id)}
          onChangeIndicators={(id, ind) => setIndicatorsMap((prev) => ({ ...prev, [id]: ind }))}
          onApplyToAllPanes={(ind) =>
            setIndicatorsMap((prev) => (expandedTicker ? { ...prev, [expandedTicker]: cloneIndicators(ind) } : prev))
          }
          onClose={() => setShowIndicators(false)}
          frequency={timeframe}
          supportsPatterns={false}
        />
      );
    })()}
    </div>
  );
}
