// Attribution lens of the Valuation Workbench (docs/valuation-pairs-consolidation-plan.md X3):
// the Single / Side-by-Side / Table panels, their synced lightweight-charts and the
// Δln(P) = Δln(M) + Δln(E) view helpers. The page shell is pages/ValuationWorkbench.tsx.
// (Body reconstructed from recovered-bundle/Attribution-DFOfL3Ra.js on 2026-06-11.)
import { usePersistedExpanded } from "@/lib/usePersistedExpanded";
import { useBasisFamilies } from "@/lib/useBasisFamilies";
import { ctrlWheelZoom } from "@/lib/ctrlWheelZoom";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { createChart, ColorType, CrosshairMode, LineSeries, HistogramSeries, LineStyle } from "lightweight-charts";
import { createThemedChart } from "@/lib/themedChart";
import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { makeSplitViewPreserver } from "@/lib/chartView";
import { RefreshCw, Info, SortAsc, SortDesc, Maximize2, Minimize2, ExternalLink, CopyPlus, X, Plus } from "lucide-react";
import { VerticalLinePrimitive } from "@/lib/verticalLinePrimitive";
import { setSeriesAxisLabels } from "@/components/ChartPane";
import type { ActiveIndicators } from "@/components/ChartPane";
import { renderBandIndicators } from "@/lib/bandIndicators";
import { useAlertStoreRev } from "@/lib/indicatorInstances";
import { fixedNoNegZero } from "@/lib/dataService";
import { ArrowUpDown } from "@/components/ui/icons";
import { useGridColor, labelsOnFor, type LabelsMode } from "@/lib/gridPref";
import { type FilterColumn, type ColumnFilters } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { Hinted } from "@/components/Hinted";
import { ColHead } from "@/components/ColHead";
import { ATTR_HEAD, ATTR_HELP } from "@/lib/attributionColumns";
import type { ColHelp } from "@/lib/columns/types";
import { multipleContext, multipleName, richCheap, ordinal, fmtX, lookbackLabel, ValuationStrip, type MultipleContext } from "@/components/AttributionValuation";
import { WINDOW_OPTIONS, BASIS_FAMILIES, BASIS_PERIODS, getBasisDef, getStartIndex, loadBasisAlignedAny, resampleAlignedWeekly, buildRollingPath, type RollingPoint, type BasisMode, type BasisFamily, type BasisPeriod, type AlignedData, type AttributionRow } from "@/lib/attribution";

import { useRollAdjust } from "@/lib/useRollAdjust";

// ── Types ─────────────────────────────────────────────────────────────────────
import { type TickerOption, TickerSearchSelect } from "@/components/TickerSearchSelect";
import { useDataRev } from "@/lib/dataRefresh";

interface CumPoint { date: string; total: number; mult: number; est: number }

interface AttributionSummary {
  total: number;
  mult: number;
  est: number;
  multShare: number;
  estShare: number;
  totalSimple: number;
  startDate: string;
  endDate: string;
}

// ── Constants ─────────────────────────────────────────────────────────────────

export const ROLLING_OPTIONS = [
  { label: "5d", days: 5 }, { label: "21d", days: 21 }, { label: "63d", days: 63 }, { label: "126d", days: 126 },
];

// Chart options shared across both charts
const CHART_OPTIONS_BASE = {
  layout: {
    background: { type: ColorType.Solid, color: "transparent" },
    textColor: "#7a8a9e",
    fontSize: 11,
    fontFamily: "'JetBrains Mono', 'SF Mono', monospace",
  },
  grid: { vertLines: { color: "rgba(255,255,255,0.04)" }, horzLines: { color: "rgba(255,255,255,0.04)" } },
  crosshair: {
    mode: CrosshairMode.Normal,
    vertLine: { color: "rgba(14, 165, 233, 0.3)", width: 1 as const, style: LineStyle.Dashed, labelBackgroundColor: "#0ea5e9" },
    horzLine: { color: "rgba(14, 165, 233, 0.3)", width: 1 as const, style: LineStyle.Dashed, labelBackgroundColor: "#0ea5e9" },
  },
  rightPriceScale: { borderColor: "rgba(255,255,255,0.08)", scaleMargins: { top: 0.1, bottom: 0.1 }, minimumWidth: 70 },
  timeScale: { borderColor: "rgba(255,255,255,0.08)", timeVisible: false, rightOffset: 5, barSpacing: 3, minBarSpacing: 0.05 },
  // Wheel scrolls the PAGE (these charts span the full width, so a zooming
  // wheel left only a thin side strip to scroll from); Ctrl/⌘+wheel zooms
  // via ctrlWheelZoom, drag pans, pinch zooms.
  handleScroll: { mouseWheel: false, pressedMouseMove: true },
  handleScale: { mouseWheel: false, pinch: true },
};

// ── Cross-chart sync (cumulative ↔ rolling) ──────────────────────────────────
// Both charts carry an invisible spacer series over the SAME union-of-dates
// axis, so mirroring the visible LOGICAL range keeps them aligned without the
// clamp-echo feedback that time-range syncing causes on trimmed data.
// Crosshair mirroring gates on param.sourceEvent so programmatic echoes never
// bounce back (see the Pairs/Charts sync fixes).

function createChartSyncGroup() {
  const members = new Map<IChartApi, { series: ISeriesApi<any> }>();
  let syncing = false;
  return {
    attach(chart: IChartApi, series: ISeriesApi<any>, el: HTMLElement) {
      members.set(chart, { series });
      const onRange = (range: { from: number; to: number } | null) => {
        if (syncing || !range) return;
        syncing = true;
        for (const [other] of members) {
          if (other === chart) continue;
          try { other.timeScale().setVisibleLogicalRange(range); } catch {}
        }
        requestAnimationFrame(() => { syncing = false; });
      };
      const onCross = (param: any) => {
        if (!param.sourceEvent) return;
        for (const [other, m] of members) {
          if (other === chart) continue;
          try {
            if (param.time != null) other.setCrosshairPosition(NaN, param.time, m.series);
            else other.clearCrosshairPosition();
          } catch {}
        }
      };
      const onLeave = () => {
        for (const [other] of members) {
          if (other === chart) continue;
          try { other.clearCrosshairPosition(); } catch {}
        }
      };
      chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
      chart.subscribeCrosshairMove(onCross);
      el.addEventListener("mouseleave", onLeave);
      return () => {
        members.delete(chart);
        el.removeEventListener("mouseleave", onLeave);
      };
    },
  };
}
type ChartSyncGroup = ReturnType<typeof createChartSyncGroup>;

const COLOR_TOTAL = "#e5e7eb";
const COLOR_MULT = "#38bdf8";
const COLOR_EST = "#fbbf24";
// Same colours for DOM text (tooltip labels) via the theme-aware palette vars:
// identical in dark, the readable 700 shades on light.
const CSS_TOTAL = "rgb(var(--c-gray-200))";
const CSS_MULT = "rgb(var(--c-sky-400))";
const CSS_EST = "rgb(var(--c-amber-400))";

// Fired by the header Auto-size button; SinglePanel resets chart heights and
// every chart refits its time scale (same pattern as reit-viz-reset-subcharts).
export const ATTR_AUTOSIZE_EVENT = "reit-viz-attr-autosize";

/** Refit the chart's time scale when the Auto-size button fires. */
function useAutosizeRefit(chartRef: { current: IChartApi | null }) {
  useEffect(() => {
    // Double-rAF so the height reset has rendered before the refit.
    const onFit = () => requestAnimationFrame(() => requestAnimationFrame(() => {
      try { chartRef.current?.timeScale().fitContent(); } catch {}
    }));
    window.addEventListener(ATTR_AUTOSIZE_EVENT, onFit);
    return () => window.removeEventListener(ATTR_AUTOSIZE_EVENT, onFit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

// ── Utility functions ─────────────────────────────────────────────────────────

function parseDate(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number);
  return { year: y, month: m, day: d };
}

function buildCumulativePath(data: AlignedData, startIdx: number): CumPoint[] {
  const result: CumPoint[] = [];
  const c0 = data.close[startIdx], m0 = data.multiple[startIdx], e0 = data.estimate[startIdx];
  if (!Number.isFinite(c0) || !Number.isFinite(m0) || !Number.isFinite(e0)) return result;
  for (let i = startIdx; i < data.dates.length; i++) {
    result.push({
      date: data.dates[i],
      total: Math.log(data.close[i] / c0) * 100,
      mult: Math.log(data.multiple[i] / m0) * 100,
      est: Math.log(data.estimate[i] / e0) * 100,
    });
  }
  return result;
}

export function downloadCsv(content: string, filename: string) {
  const blob = new Blob([content], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// ── Format helpers ────────────────────────────────────────────────────────────

export const fmtPct = (v: number, dp = 2) => Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(dp)}%` : "—";
export const fmtShare = (v: number) => Number.isFinite(v) ? `${(v * 100).toFixed(0)}%` : "—";
export const colorForValue = (v: number) => !Number.isFinite(v) || v === 0 ? "text-muted-foreground" : v > 0 ? "text-emerald-700 dark:text-emerald-500" : "text-rose-700 dark:text-rose-500";

// ── Earnings vertical-line helper (same idea as the Charts tab markers) ──────

function useEarningsLines(
  seriesRef: { current: ISeriesApi<any> | null },
  earningsDates: string[],
  deps: unknown[]
) {
  const primRef = useRef<VerticalLinePrimitive | null>(null);
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    if (primRef.current) {
      // setLines([]) fires requestUpdate so the removal actually repaints.
      try { primRef.current.setLines([]); series.detachPrimitive(primRef.current); } catch {}
      primRef.current = null;
    }
    if (earningsDates.length > 0) {
      const prim = new VerticalLinePrimitive([]);
      try {
        series.attachPrimitive(prim);
        // setLines AFTER attach so its requestUpdate triggers the initial paint.
        prim.setLines(earningsDates.map(d => ({ time: d, color: "#f59e0b", label: "E" })));
        primRef.current = prim;
      } catch {}
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [earningsDates, ...deps]);
}

// ── Canonical-panel indicators on a persistent attribution chart ─────────────
// Removes its own series then renders via the shared band renderer. `pick`
// maps a deduped point to the primary value the indicators compute on. The
// `data`/`gridColor` deps re-apply after the [gridColor] chart recreate, same
// convention as the axis-label effects.
function useBandIndicatorsOn<P extends { date: string }>(
  chartRef: React.RefObject<IChartApi | null>,
  data: P[],
  pick: (p: P) => number,
  activeIndicators: ActiveIndicators | undefined,
  gridColor: string,
) {
  const seriesRefs = useRef<ISeriesApi<any>[]>([]);
  const indicatorsKey = JSON.stringify(activeIndicators ?? {});
  const alertRev = useAlertStoreRev(activeIndicators); // the Alert store's server answers
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const s of seriesRefs.current) { try { chart.removeSeries(s); } catch {} }
    seriesRefs.current = [];
    if (!activeIndicators || Object.keys(activeIndicators).length === 0 || data.length < 2) return;
    const seen = new Set<string>();
    const vals = data
      .filter((p) => { const k = p.date.slice(0, 10); return seen.has(k) ? false : (seen.add(k), true); })
      .map((p) => ({ time: p.date.slice(0, 10), value: pick(p) }))
      .filter((p) => Number.isFinite(p.value));
    try { renderBandIndicators(chart, vals, activeIndicators, (s) => seriesRefs.current.push(s)); } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indicatorsKey, data, gridColor, alertRev]);
}

// ── Cumulative Chart Component ────────────────────────────────────────────────

interface CumulativeChartProps { data: CumPoint[]; earningsDates?: string[]; spacerTimes?: string[]; sync?: ChartSyncGroup; height?: number; fill?: boolean; showAxisLabels?: LabelsMode; activeIndicators?: ActiveIndicators }

function CumulativeChart({ data, earningsDates = [], spacerTimes = [], sync, height = 280, fill = false, showAxisLabels = true, activeIndicators }: CumulativeChartProps) {
  const [hov, setHov] = useState(false);
  const labelsNow = labelsOnFor(showAxisLabels, hov);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const viewRef = useRef(makeSplitViewPreserver());
  const totalSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const multSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const estSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const spacerSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const detachSyncRef = useRef<(() => void) | null>(null);
  const [tooltip, setTooltip] = useState<{ x: number; y: number; date: string; total: number; mult: number; est: number } | null>(null);
  const gridColor = useGridColor("rgba(255,255,255,0.04)");

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const init = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) { requestAnimationFrame(init); return; }
      const chart = createThemedChart(el, { ...CHART_OPTIONS_BASE, grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } }, width: rect.width, height: rect.height });
      ctrlWheelZoom(el, chart);
      chartRef.current = chart;
      viewRef.current.markRecreated();
      const pf = { type: "price" as const, precision: 2, minMove: 0.01 };
      spacerSeriesRef.current = chart.addSeries(LineSeries, { color: "transparent", priceScaleId: "attr-spacer", lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
      estSeriesRef.current = chart.addSeries(LineSeries, { color: COLOR_EST, lineWidth: 2, title: "Estimates", priceFormat: pf, lastValueVisible: true, priceLineVisible: false });
      multSeriesRef.current = chart.addSeries(LineSeries, { color: COLOR_MULT, lineWidth: 2, title: "Multiple", priceFormat: pf, lastValueVisible: true, priceLineVisible: false });
      totalSeriesRef.current = chart.addSeries(LineSeries, { color: COLOR_TOTAL, lineWidth: 2, title: "Total", priceFormat: pf, lastValueVisible: true, priceLineVisible: false });
      if (sync) detachSyncRef.current = sync.attach(chart, totalSeriesRef.current, el);
      chart.subscribeCrosshairMove(param => {
        if (!param.time || !param.seriesData || !param.point || !(param as any).sourceEvent) { setTooltip(null); return; }
        const tv = totalSeriesRef.current ? param.seriesData.get(totalSeriesRef.current) : null;
        const mv = multSeriesRef.current ? param.seriesData.get(multSeriesRef.current) : null;
        const ev = estSeriesRef.current ? param.seriesData.get(estSeriesRef.current) : null;
        if (!tv && !mv && !ev) { setTooltip(null); return; }
        const t = param.time;
        const dateStr = typeof t === "object" && (t as any).year
          ? `${(t as any).year}-${String((t as any).month).padStart(2, "0")}-${String((t as any).day).padStart(2, "0")}` : String(t);
        setTooltip({ x: param.point.x, y: param.point.y, date: dateStr, total: (tv as any)?.value ?? 0, mult: (mv as any)?.value ?? 0, est: (ev as any)?.value ?? 0 });
      });
      const ro = new ResizeObserver(entries => {
        if (!chartRef.current) return;
        const { width, height } = entries[0].contentRect;
        if (width > 0 && height > 0) chartRef.current.applyOptions({ width, height });
      });
      ro.observe(el);
      (chart as any).__ro = ro;
    };
    init();
    return () => {
      const c = chartRef.current;
      if ((c as any)?.__ro) (c as any).__ro.disconnect();
      detachSyncRef.current?.(); detachSyncRef.current = null;
      if (chartRef.current) viewRef.current.capture(chartRef.current);
      chartRef.current?.remove();
      chartRef.current = null; totalSeriesRef.current = null; multSeriesRef.current = null; estSeriesRef.current = null; spacerSeriesRef.current = null;
    };
  }, [gridColor]);

  useEffect(() => {
    if (!chartRef.current || !totalSeriesRef.current || !multSeriesRef.current || !estSeriesRef.current) return;
    spacerSeriesRef.current?.setData(spacerTimes.map(t => ({ time: t, value: 0 })));
    if (data.length < 2) {
      totalSeriesRef.current.setData([]); multSeriesRef.current.setData([]); estSeriesRef.current.setData([]);
      return;
    }
    const seen = new Set<string>();
    const deduped = data.filter(p => { const k = p.date.slice(0, 10); return seen.has(k) ? false : (seen.add(k), true); });
    totalSeriesRef.current.setData(deduped.map(p => ({ time: p.date.slice(0, 10), value: p.total })));
    multSeriesRef.current.setData(deduped.map(p => ({ time: p.date.slice(0, 10), value: p.mult })));
    estSeriesRef.current.setData(deduped.map(p => ({ time: p.date.slice(0, 10), value: p.est })));
    // Reframe only on a real data change; a theme recreate restores the prior view.
    viewRef.current.applyView(chartRef.current, `${data.length}:${data[data.length - 1]?.date ?? ""}`);
  }, [data, spacerTimes, gridColor]);

  useEarningsLines(totalSeriesRef, earningsDates, [data, gridColor]);
  useAutosizeRefit(chartRef);

  // Axis-label visibility (data dep so it re-applies after chart re-creation).
  useEffect(() => {
    for (const s of [totalSeriesRef.current, multSeriesRef.current, estSeriesRef.current]) {
      if (s) setSeriesAxisLabels(s, labelsNow);
    }
  }, [labelsNow, data, gridColor]);

  useBandIndicatorsOn(chartRef, data, (p) => p.total, activeIndicators, gridColor);

  // NOTE: the container must always mount — the chart is created in a
  // [gridColor]-keyed effect, so an early return while data is still loading
  // would leave the chart uncreated forever once data arrives.
  return (
    <div className={`relative w-full ${fill ? "flex-1 min-h-0" : ""}`} style={fill ? undefined : { height }} onPointerEnter={() => setHov(true)} onPointerLeave={() => setHov(false)}>
      <div ref={containerRef} className="absolute inset-0" />
      {data.length < 2 && (
        <div className="absolute inset-0 flex items-center justify-center text-[10px] text-muted-foreground">
          Insufficient data for cumulative decomposition.
        </div>
      )}
      {tooltip && (
        <div className="pointer-events-none absolute z-10 rounded border border-border bg-popover/95 px-2 py-1 text-[10px] shadow-md backdrop-blur"
          style={{ left: Math.min(tooltip.x + 12, (containerRef.current?.clientWidth ?? 0) - 160), top: Math.max(8, tooltip.y - 60) }}>
          <div className="text-muted-foreground mb-0.5">{tooltip.date}</div>
          <div className="flex items-center justify-between gap-3"><span style={{ color: CSS_TOTAL }}>Total</span><span className="font-mono">{tooltip.total.toFixed(2)}%</span></div>
          <div className="flex items-center justify-between gap-3"><span style={{ color: CSS_MULT }}>Multiple</span><span className="font-mono">{tooltip.mult.toFixed(2)}%</span></div>
          <div className="flex items-center justify-between gap-3"><span style={{ color: CSS_EST }}>Estimates</span><span className="font-mono">{tooltip.est.toFixed(2)}%</span></div>
        </div>
      )}
    </div>
  );
}

// ── Multiple Level Chart ──────────────────────────────────────────────────────
// The multiple itself (x) over the window, with its trailing-5Y average and
// ±1σ / ±2σ as reference lines — the level the cumulative chart's "Multiple"
// % line is moving through. Same spacer axis + sync group as the others.

interface MultipleLevelChartProps { data: { date: string; value: number }[]; ctx: MultipleContext | null; spacerTimes?: string[]; sync?: ChartSyncGroup; height?: number; fill?: boolean; showAxisLabels?: LabelsMode }

function MultipleLevelChart({ data, ctx, spacerTimes = [], sync, height = 200, fill = false, showAxisLabels = true }: MultipleLevelChartProps) {
  const [hov, setHov] = useState(false);
  const labelsNow = labelsOnFor(showAxisLabels, hov);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const viewRef = useRef(makeSplitViewPreserver());
  const seriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const spacerSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const linesRef = useRef<any[]>([]);
  const detachSyncRef = useRef<(() => void) | null>(null);
  const gridColor = useGridColor("rgba(255,255,255,0.04)");
  // Autoscale always includes avg ±1σ so the band is visible even when the
  // window never reached it (read at scale time via the ref).
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const init = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) { requestAnimationFrame(init); return; }
      const chart = createThemedChart(el, { ...CHART_OPTIONS_BASE, grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } }, width: rect.width, height: rect.height });
      ctrlWheelZoom(el, chart);
      chartRef.current = chart;
      viewRef.current.markRecreated();
      spacerSeriesRef.current = chart.addSeries(LineSeries, { color: "transparent", priceScaleId: "attr-spacer", lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
      seriesRef.current = chart.addSeries(LineSeries, { color: COLOR_MULT, lineWidth: 2, title: "Multiple", priceFormat: { type: "custom", formatter: (v: number) => (ctxRef.current ? fmtX(ctxRef.current, v) : v.toFixed(2)), minMove: 0.01 }, lastValueVisible: true, priceLineVisible: false,
        autoscaleInfoProvider: (orig: () => any) => {
          const r = orig();
          const c = ctxRef.current;
          if (!r?.priceRange || !c) return r;
          return { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, c.mean - c.sd), maxValue: Math.max(r.priceRange.maxValue, c.mean + c.sd) } };
        },
      });
      if (sync) detachSyncRef.current = sync.attach(chart, seriesRef.current, el);
      const ro = new ResizeObserver(entries => {
        if (!chartRef.current) return;
        const { width, height } = entries[0].contentRect;
        if (width > 0 && height > 0) chartRef.current.applyOptions({ width, height });
      });
      ro.observe(el);
      (chart as any).__ro = ro;
    };
    init();
    return () => {
      const c = chartRef.current;
      if ((c as any)?.__ro) (c as any).__ro.disconnect();
      detachSyncRef.current?.(); detachSyncRef.current = null;
      if (chartRef.current) viewRef.current.capture(chartRef.current);
      chartRef.current?.remove();
      chartRef.current = null; seriesRef.current = null; spacerSeriesRef.current = null; linesRef.current = [];
    };
  }, [gridColor]);

  useEffect(() => {
    const s = seriesRef.current;
    if (!chartRef.current || !s) return;
    spacerSeriesRef.current?.setData(spacerTimes.map(t => ({ time: t, value: 0 })));
    for (const l of linesRef.current) { try { s.removePriceLine(l); } catch {} }
    linesRef.current = [];
    if (data.length < 2) { s.setData([]); return; }
    const seen = new Set<string>();
    s.setData(data.filter(p => { const k = p.date.slice(0, 10); return seen.has(k) ? false : (seen.add(k), true); }).map(p => ({ time: p.date.slice(0, 10), value: p.value })));
    if (ctx) {
      const lb = lookbackLabel(ctx);
      const mk = (price: number, title: string, color: string, style: LineStyle) =>
        linesRef.current.push(s.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
      mk(ctx.mean, `${lb} avg`, "rgba(148,163,184,0.9)", LineStyle.Dashed);
      mk(ctx.mean + ctx.sd, "+1σ", "rgba(251,113,133,0.55)", LineStyle.Dotted);
      mk(ctx.mean - ctx.sd, "−1σ", "rgba(52,211,153,0.55)", LineStyle.Dotted);
      mk(ctx.mean + 2 * ctx.sd, "+2σ", "rgba(251,113,133,0.35)", LineStyle.Dotted);
      mk(ctx.mean - 2 * ctx.sd, "−2σ", "rgba(52,211,153,0.35)", LineStyle.Dotted);
    }
    viewRef.current.applyView(chartRef.current, `${data.length}:${data[data.length - 1]?.date ?? ""}`);
  }, [data, ctx, spacerTimes, gridColor]);

  useAutosizeRefit(chartRef);
  useEffect(() => { if (seriesRef.current) setSeriesAxisLabels(seriesRef.current, labelsNow); }, [labelsNow, data, gridColor]);

  return (
    <div className={`relative w-full ${fill ? "flex-1 min-h-0" : ""}`} style={fill ? undefined : { height }} onPointerEnter={() => setHov(true)} onPointerLeave={() => setHov(false)}>
      <div ref={containerRef} className="absolute inset-0" />
      {data.length < 2 && <div className="absolute inset-0 flex items-center justify-center text-[10px] text-muted-foreground">No multiple history.</div>}
    </div>
  );
}

// ── Rolling Chart Component ───────────────────────────────────────────────────

interface RollingChartProps { data: RollingPoint[]; earningsDates?: string[]; spacerTimes?: string[]; sync?: ChartSyncGroup; height?: number; fill?: boolean; showAxisLabels?: LabelsMode; activeIndicators?: ActiveIndicators }

function RollingChart({ data, earningsDates = [], spacerTimes = [], sync, height = 260, fill = false, showAxisLabels = true, activeIndicators }: RollingChartProps) {
  const [hov, setHov] = useState(false);
  const labelsNow = labelsOnFor(showAxisLabels, hov);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const viewRef = useRef(makeSplitViewPreserver());
  const multSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const estSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const totalSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const spacerSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const detachSyncRef = useRef<(() => void) | null>(null);
  const [tooltip, setTooltip] = useState<{ x: number; y: number; date: string; total: number; mult: number; est: number } | null>(null);
  const gridColor = useGridColor("rgba(255,255,255,0.04)");

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const init = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) { requestAnimationFrame(init); return; }
      const chart = createThemedChart(el, { ...CHART_OPTIONS_BASE, grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } }, width: rect.width, height: rect.height });
      ctrlWheelZoom(el, chart);
      chartRef.current = chart;
      viewRef.current.markRecreated();
      const pf = { type: "price" as const, precision: 2, minMove: 0.01 };
      spacerSeriesRef.current = chart.addSeries(LineSeries, { color: "transparent", priceScaleId: "attr-spacer", lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
      multSeriesRef.current = chart.addSeries(HistogramSeries, { color: COLOR_MULT + "b3", title: "Δln(Multiple)", priceFormat: pf, base: 0, priceLineVisible: false, lastValueVisible: true });
      estSeriesRef.current = chart.addSeries(HistogramSeries, { color: COLOR_EST + "b3", title: "Δln(Estimate)", priceFormat: pf, base: 0, priceLineVisible: false, lastValueVisible: true });
      totalSeriesRef.current = chart.addSeries(LineSeries, { color: COLOR_TOTAL, lineWidth: 2, title: "Total Δln(Price)", priceFormat: pf, lastValueVisible: true, priceLineVisible: false });
      if (sync) detachSyncRef.current = sync.attach(chart, totalSeriesRef.current, el);
      chart.subscribeCrosshairMove(param => {
        if (!param.time || !param.seriesData || !param.point || !(param as any).sourceEvent) { setTooltip(null); return; }
        const tv = totalSeriesRef.current ? param.seriesData.get(totalSeriesRef.current) : null;
        const mv = multSeriesRef.current ? param.seriesData.get(multSeriesRef.current) : null;
        const ev = estSeriesRef.current ? param.seriesData.get(estSeriesRef.current) : null;
        if (!tv && !mv && !ev) { setTooltip(null); return; }
        const t = param.time;
        const dateStr = typeof t === "object" && (t as any).year
          ? `${(t as any).year}-${String((t as any).month).padStart(2, "0")}-${String((t as any).day).padStart(2, "0")}` : String(t);
        setTooltip({ x: param.point.x, y: param.point.y, date: dateStr, total: (tv as any)?.value ?? 0, mult: (mv as any)?.value ?? 0, est: (ev as any)?.value ?? 0 });
      });
      const ro = new ResizeObserver(entries => {
        if (!chartRef.current) return;
        const { width, height } = entries[0].contentRect;
        if (width > 0 && height > 0) chartRef.current.applyOptions({ width, height });
      });
      ro.observe(el); (chart as any).__ro = ro;
    };
    init();
    return () => {
      const c = chartRef.current;
      if ((c as any)?.__ro) (c as any).__ro.disconnect();
      detachSyncRef.current?.(); detachSyncRef.current = null;
      if (chartRef.current) viewRef.current.capture(chartRef.current);
      chartRef.current?.remove();
      chartRef.current = null; multSeriesRef.current = null; estSeriesRef.current = null; totalSeriesRef.current = null; spacerSeriesRef.current = null;
    };
  }, [gridColor]);

  useEffect(() => {
    if (!chartRef.current || !multSeriesRef.current || !estSeriesRef.current || !totalSeriesRef.current) return;
    spacerSeriesRef.current?.setData(spacerTimes.map(t => ({ time: t, value: 0 })));
    if (data.length < 2) {
      multSeriesRef.current.setData([]); estSeriesRef.current.setData([]); totalSeriesRef.current.setData([]);
      return;
    }
    const seen = new Set<string>();
    const deduped = data.filter(p => { const k = p.date.slice(0, 10); return seen.has(k) ? false : (seen.add(k), true); });
    multSeriesRef.current.setData(deduped.map(p => ({ time: p.date.slice(0, 10), value: p.mult, color: p.mult >= 0 ? COLOR_MULT + "b3" : "#0ea5e9b3" })));
    estSeriesRef.current.setData(deduped.map(p => ({ time: p.date.slice(0, 10), value: p.est, color: p.est >= 0 ? COLOR_EST + "b3" : "#d97706b3" })));
    totalSeriesRef.current.setData(deduped.map(p => ({ time: p.date.slice(0, 10), value: p.total })));
    // Reframe only on a real data change; a theme recreate restores the prior view.
    viewRef.current.applyView(chartRef.current, `${data.length}:${data[data.length - 1]?.date ?? ""}`);
  }, [data, spacerTimes, gridColor]);

  useEarningsLines(totalSeriesRef, earningsDates, [data, gridColor]);
  useAutosizeRefit(chartRef);

  useEffect(() => {
    for (const s of [multSeriesRef.current, estSeriesRef.current, totalSeriesRef.current]) {
      if (s) setSeriesAxisLabels(s, labelsNow);
    }
  }, [labelsNow, data, gridColor]);

  useBandIndicatorsOn(chartRef, data, (p) => p.total, activeIndicators, gridColor);

  // Container must always mount — see CumulativeChart note.
  return (
    <div className={`relative w-full ${fill ? "flex-1 min-h-0" : ""}`} style={fill ? undefined : { height }} onPointerEnter={() => setHov(true)} onPointerLeave={() => setHov(false)}>
      <div ref={containerRef} className="absolute inset-0" />
      {data.length < 2 && (
        <div className="absolute inset-0 flex items-center justify-center text-[10px] text-muted-foreground">
          Insufficient data for rolling decomposition (need at least one full rolling window after start).
        </div>
      )}
      {tooltip && (
        <div className="pointer-events-none absolute z-10 rounded border border-border bg-popover/95 px-2 py-1 text-[10px] shadow-md backdrop-blur"
          style={{ left: Math.min(tooltip.x + 12, (containerRef.current?.clientWidth ?? 0) - 180), top: Math.max(8, tooltip.y - 70) }}>
          <div className="text-muted-foreground mb-0.5">{tooltip.date}</div>
          <div className="flex items-center justify-between gap-3"><span style={{ color: CSS_TOTAL }}>Total Δln(P)</span><span className="font-mono">{tooltip.total.toFixed(2)}%</span></div>
          <div className="flex items-center justify-between gap-3"><span style={{ color: CSS_MULT }}>Δln(Multiple)</span><span className="font-mono">{tooltip.mult.toFixed(2)}%</span></div>
          <div className="flex items-center justify-between gap-3"><span style={{ color: CSS_EST }}>Δln(Estimate)</span><span className="font-mono">{tooltip.est.toFixed(2)}%</span></div>
        </div>
      )}
    </div>
  );
}

// ── Share-of-Move Chart Component ────────────────────────────────────────────
// Rolling |Δln M| / (|Δln M| + |Δln E|) as a percent — "over the trailing
// window, what % of the gross move came from the multiple vs estimates".
// The two lines sum to 100 by construction (same formula as the Charts-tab
// Attribution panel's "Share of move %" display).

interface ShareChartProps { data: RollingPoint[]; earningsDates?: string[]; spacerTimes?: string[]; sync?: ChartSyncGroup; height?: number; fill?: boolean; showAxisLabels?: LabelsMode; activeIndicators?: ActiveIndicators }

function ShareChart({ data, earningsDates = [], spacerTimes = [], sync, height = 200, fill = false, showAxisLabels = true, activeIndicators }: ShareChartProps) {
  const [hov, setHov] = useState(false);
  const labelsNow = labelsOnFor(showAxisLabels, hov);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const viewRef = useRef(makeSplitViewPreserver());
  const multSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const estSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const midSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const spacerSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const detachSyncRef = useRef<(() => void) | null>(null);
  const [tooltip, setTooltip] = useState<{ x: number; y: number; date: string; mult: number; est: number } | null>(null);
  const gridColor = useGridColor("rgba(255,255,255,0.04)");

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const init = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) { requestAnimationFrame(init); return; }
      const chart = createThemedChart(el, { ...CHART_OPTIONS_BASE, grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } }, width: rect.width, height: rect.height });
      ctrlWheelZoom(el, chart);
      chartRef.current = chart;
      viewRef.current.markRecreated();
      const pf = { type: "price" as const, precision: 0, minMove: 1 };
      spacerSeriesRef.current = chart.addSeries(LineSeries, { color: "transparent", priceScaleId: "attr-spacer", lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
      midSeriesRef.current = chart.addSeries(LineSeries, { color: "rgba(255,255,255,0.18)", lineWidth: 1, lineStyle: LineStyle.Dotted, title: "", lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
      estSeriesRef.current = chart.addSeries(LineSeries, { color: COLOR_EST, lineWidth: 2, title: "Est share %", priceFormat: pf, lastValueVisible: true, priceLineVisible: false });
      multSeriesRef.current = chart.addSeries(LineSeries, { color: COLOR_MULT, lineWidth: 2, title: "Multiple share %", priceFormat: pf, lastValueVisible: true, priceLineVisible: false });
      if (sync) detachSyncRef.current = sync.attach(chart, multSeriesRef.current, el);
      chart.subscribeCrosshairMove(param => {
        if (!param.time || !param.seriesData || !param.point || !(param as any).sourceEvent) { setTooltip(null); return; }
        const mv = multSeriesRef.current ? param.seriesData.get(multSeriesRef.current) : null;
        const ev = estSeriesRef.current ? param.seriesData.get(estSeriesRef.current) : null;
        if (!mv && !ev) { setTooltip(null); return; }
        const t = param.time;
        const dateStr = typeof t === "object" && (t as any).year
          ? `${(t as any).year}-${String((t as any).month).padStart(2, "0")}-${String((t as any).day).padStart(2, "0")}` : String(t);
        setTooltip({ x: param.point.x, y: param.point.y, date: dateStr, mult: (mv as any)?.value ?? 0, est: (ev as any)?.value ?? 0 });
      });
      const ro = new ResizeObserver(entries => {
        if (!chartRef.current) return;
        const { width, height } = entries[0].contentRect;
        if (width > 0 && height > 0) chartRef.current.applyOptions({ width, height });
      });
      ro.observe(el); (chart as any).__ro = ro;
    };
    init();
    return () => {
      const c = chartRef.current;
      if ((c as any)?.__ro) (c as any).__ro.disconnect();
      detachSyncRef.current?.(); detachSyncRef.current = null;
      if (chartRef.current) viewRef.current.capture(chartRef.current);
      chartRef.current?.remove();
      chartRef.current = null; multSeriesRef.current = null; estSeriesRef.current = null; midSeriesRef.current = null; spacerSeriesRef.current = null;
    };
  }, [gridColor]);

  useEffect(() => {
    if (!chartRef.current || !multSeriesRef.current || !estSeriesRef.current) return;
    spacerSeriesRef.current?.setData(spacerTimes.map(t => ({ time: t, value: 0 })));
    if (data.length < 2) {
      multSeriesRef.current.setData([]); estSeriesRef.current.setData([]); midSeriesRef.current?.setData([]);
      return;
    }
    const seen = new Set<string>();
    const deduped = data.filter(p => { const k = p.date.slice(0, 10); return seen.has(k) ? false : (seen.add(k), true); });
    const shares = deduped.map(p => {
      const denom = Math.abs(p.mult) + Math.abs(p.est);
      const mult = denom > 1e-12 ? (Math.abs(p.mult) / denom) * 100 : 50;
      return { time: p.date.slice(0, 10), mult, est: 100 - mult };
    });
    multSeriesRef.current.setData(shares.map(s => ({ time: s.time, value: s.mult })));
    estSeriesRef.current.setData(shares.map(s => ({ time: s.time, value: s.est })));
    midSeriesRef.current?.setData([
      { time: shares[0].time, value: 50 },
      { time: shares[shares.length - 1].time, value: 50 },
    ]);
    // Reframe only on a real data change; a theme recreate restores the prior view.
    viewRef.current.applyView(chartRef.current, `${data.length}:${data[data.length - 1]?.date ?? ""}`);
  }, [data, spacerTimes, gridColor]);

  useEarningsLines(multSeriesRef, earningsDates, [data, gridColor]);
  useAutosizeRefit(chartRef);

  useEffect(() => {
    for (const s of [multSeriesRef.current, estSeriesRef.current]) {
      if (s) setSeriesAxisLabels(s, labelsNow);
    }
  }, [labelsNow, data, gridColor]);

  useBandIndicatorsOn(
    chartRef,
    data,
    (p) => {
      const denom = Math.abs(p.mult) + Math.abs(p.est);
      return denom > 1e-12 ? (Math.abs(p.mult) / denom) * 100 : 50;
    },
    activeIndicators,
    gridColor,
  );

  // Container must always mount — see CumulativeChart note.
  return (
    <div className={`relative w-full ${fill ? "flex-1 min-h-0" : ""}`} style={fill ? undefined : { height }} onPointerEnter={() => setHov(true)} onPointerLeave={() => setHov(false)}>
      <div ref={containerRef} className="absolute inset-0" />
      {data.length < 2 && (
        <div className="absolute inset-0 flex items-center justify-center text-[10px] text-muted-foreground">
          Insufficient data for share-of-move (needs the rolling decomposition).
        </div>
      )}
      {tooltip && (
        <div className="pointer-events-none absolute z-10 rounded border border-border bg-popover/95 px-2 py-1 text-[10px] shadow-md backdrop-blur"
          style={{ left: Math.min(tooltip.x + 12, (containerRef.current?.clientWidth ?? 0) - 170), top: Math.max(8, tooltip.y - 55) }}>
          <div className="text-muted-foreground mb-0.5">{tooltip.date}</div>
          <div className="flex items-center justify-between gap-3"><span style={{ color: CSS_MULT }}>Multiple share</span><span className="font-mono">{tooltip.mult.toFixed(0)}%</span></div>
          <div className="flex items-center justify-between gap-3"><span style={{ color: CSS_EST }}>Est share</span><span className="font-mono">{tooltip.est.toFixed(0)}%</span></div>
        </div>
      )}
    </div>
  );
}

// ── Composition Bar ───────────────────────────────────────────────────────────

interface CompositionBarProps { multShare: number; estShare: number; multSign: number; estSign: number }
function CompositionBar({ multShare, estShare, multSign, estSign }: CompositionBarProps) {
  const mW = Math.round(multShare * 200);
  const eW = Math.round(estShare * 200);
  return (
    <svg width={200} height={12} className="block">
      <rect x={0} y={0} width={200} height={12} fill="hsl(var(--muted) / 0.3)" />
      <rect x={0} y={0} width={mW} height={12} fill={multSign >= 0 ? COLOR_MULT : "#0ea5e9"} opacity={multSign >= 0 ? 0.85 : 0.55} />
      <rect x={mW} y={0} width={eW} height={12} fill={estSign >= 0 ? COLOR_EST : "#d97706"} opacity={estSign >= 0 ? 0.85 : 0.55} />
    </svg>
  );
}

// ── Searchable single-ticker picker (symbol OR company name) ─────────────────

// ── Derived view (shared by Single mode and every Side-by-Side column) ───────
// Weekly/monthly: sample the aligned data to one point per ISO week / month
// (identity survives pointwise) and convert the calendar window from trading
// days to bars; the Rolling number then means BARS of that frequency.
type AttrFreq = "daily" | "weekly" | "monthly";
export function deriveAttributionView(aligned: AlignedData | null, freq: AttrFreq, windowDays: number, rollingDays: number) {
  const alignedView = aligned && freq !== "daily" ? resampleAlignedWeekly(aligned, freq) : aligned;
  const effWindowDays = freq !== "daily" && windowDays > 0
    ? Math.max(2, Math.round(windowDays / (freq === "monthly" ? 21 : 5)))
    : windowDays;
  if (!alignedView) return { alignedView, effWindowDays, start: 0, multPath: [] as { date: string; value: number }[], cumPath: [] as CumPoint[], rollingPath: [] as RollingPoint[], summary: null as AttributionSummary | null };
  const start = getStartIndex(alignedView.dates, effWindowDays);
  const multPath = alignedView.dates.slice(start).map((date, i) => ({ date, value: alignedView.multiple[start + i] }));
  const cumPath = buildCumulativePath(alignedView, start);
  const rollingPath = buildRollingPath(alignedView, start, rollingDays);
  let summary: AttributionSummary | null = null;
  if (cumPath.length) {
    const last = cumPath[cumPath.length - 1];
    const sumAbs = Math.abs(last.mult) + Math.abs(last.est);
    summary = {
      total: last.total, mult: last.mult, est: last.est,
      multShare: sumAbs > 0 ? Math.abs(last.mult) / sumAbs : 0,
      estShare: sumAbs > 0 ? Math.abs(last.est) / sumAbs : 0,
      totalSimple: (alignedView.close[alignedView.close.length - 1] / alignedView.close[start] - 1) * 100,
      startDate: cumPath[0].date,
      endDate: last.date,
    };
  }
  return { alignedView, effWindowDays, start, multPath, cumPath, rollingPath, summary };
}

// ── One-line takeaway ─────────────────────────────────────────────────────────
// Plain-English read of a decomposition: direction, which leg drove it (or
// that they offset), and the calendar month where the dominant leg moved
// most. Values are the page's own numbers (price = simple %, legs = ln %).
export function windowPhrase(days: number): string {
  if (days === 0) return "the year to date";
  const lbl = WINDOW_OPTIONS.find(o => o.days === days)?.label;
  const m = lbl ? /^(\d+)([MY])$/.exec(lbl) : null;
  if (m) { const n = Number(m[1]); return `${n} ${m[2] === "M" ? "month" : "year"}${n === 1 ? "" : "s"}`; }
  return `${days} trading days`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function attributionTakeaway(label: string, windowLbl: string, cumPath: CumPoint[], s: AttributionSummary, ctx?: MultipleContext | null): string {
  const p = (v: number) => fmtPct(v, 1);
  const multWord = s.mult >= 0 ? "multiple expansion" : "multiple compression";
  const estWord = s.est >= 0 ? "upward estimate revisions" : "estimate cuts";
  const head = `${label} ${s.totalSimple >= 0 ? "rose" : "fell"} ${p(s.totalSimple)} over ${windowLbl}`;
  let body: string;
  const offset = Math.sign(s.mult) !== Math.sign(s.est) && Math.abs(s.mult) > 0.5 && Math.abs(s.est) > 0.5;
  if (offset) {
    const [win, lose] = Math.abs(s.mult) >= Math.abs(s.est)
      ? [`${multWord} (${p(s.mult)})`, `${estWord} (${p(s.est)})`]
      : [`${estWord} (${p(s.est)})`, `${multWord} (${p(s.mult)})`];
    body = `${win} outweighed ${lose}`;
  } else if (s.multShare >= 0.6) {
    body = `mostly ${multWord} (${p(s.mult)}, ${fmtShare(s.multShare)} of the move); estimates ${p(s.est)}`;
  } else if (s.estShare >= 0.6) {
    body = `mostly ${estWord} (${p(s.est)}, ${fmtShare(s.estShare)} of the move); multiple ${p(s.mult)}`;
  } else {
    body = `a roughly even mix of ${multWord} (${p(s.mult)}) and ${estWord} (${p(s.est)})`;
  }
  // Month where the dominant leg moved most (month-end to month-end).
  const leg: "mult" | "est" = Math.abs(s.mult) >= Math.abs(s.est) ? "mult" : "est";
  let best: { key: string; d: number } | null = null;
  let prevVal = 0, curKey = "", curEnd = 0;
  const flush = () => { if (curKey) { const d = curEnd - prevVal; if (!best || Math.abs(d) > Math.abs(best.d)) best = { key: curKey, d }; prevVal = curEnd; } };
  for (const pt of cumPath) {
    const key = pt.date.slice(0, 7);
    if (key !== curKey) { flush(); curKey = key; }
    curEnd = pt[leg];
  }
  flush();
  const b = best as { key: string; d: number } | null;
  const month = b && Math.abs(b.d) >= 0.5 ? `; largest monthly ${leg === "mult" ? "multiple" : "estimate"} swing: ${MONTHS[Number(b.key.slice(5, 7)) - 1]} ${b.key.slice(0, 4)} (${p(b.d)})` : "";
  const val = ctx
    ? ` ${ctx.name} now ${fmtX(ctx, ctx.now)}, ${Math.abs(ctx.z) < 1 ? "in line with" : `${richCheap(ctx.z).label} vs`} its ${lookbackLabel(ctx)} avg ${fmtX(ctx, ctx.mean)} (${ordinal(ctx.pct)} pct).`
    : "";
  return `${head}: ${body}${month}.${val}`;
}

// ── Single Ticker Panel ───────────────────────────────────────────────────────

interface SinglePanelProps {
  activeTickerLabel: string;
  freqUnit: "day" | "week" | "month";
  tickerOptions: TickerOption[];
  activeTicker: string;
  setActiveTicker: (t: string) => void;
  aligned: AlignedData | null;
  cumPath: CumPoint[];
  rollingPath: RollingPoint[];
  summary: AttributionSummary | null;
  resolvedBasis: BasisFamily;
  basisPeriod: BasisPeriod;
  windowDays: number;
  rollingDays: number;
  loadingSingle: boolean;
  earningsDates: string[];
  showAxisLabels: LabelsMode;
  indicatorsMap?: Record<string, ActiveIndicators>;
  /** Fit to screen: the three charts share the panel height (no scrolling). */
  fit?: boolean;
  /** Company name(s) for the symbol (ticker, pair legs); undefined for baskets. */
  companyName?: string;
  /** Where the multiple sits vs its own history + the multiple over the window. */
  multCtx?: MultipleContext | null;
  multPath?: { date: string; value: number }[];
  showValuation?: boolean;
}

export const CHART_HEIGHTS_KEY = "reit-viz:attr-chart-heights";
const DEFAULT_CHART_HEIGHTS = [280, 260, 200];
const MIN_CHART_HEIGHT = 120;
// SinglePanel ↔ page sync of the chart heights for workspace save/restore.
export const ATTR_HEIGHTS_CHANGED_EVENT = "reit-viz-attr-heights-changed";
export const ATTR_HEIGHTS_APPLY_EVENT = "reit-viz-attr-heights-apply";
export function isValidChartHeights(s: unknown): s is number[] {
  return Array.isArray(s) && s.length === 3 && s.every(n => Number.isFinite(n) && n >= MIN_CHART_HEIGHT);
}
export function readChartHeights(): number[] {
  try {
    const s = JSON.parse(localStorage.getItem(CHART_HEIGHTS_KEY) || "");
    if (isValidChartHeights(s)) return s;
  } catch {}
  return DEFAULT_CHART_HEIGHTS;
}

export function SinglePanel({ tickerOptions, activeTicker, activeTickerLabel, freqUnit, setActiveTicker, aligned, cumPath, rollingPath, summary, resolvedBasis, basisPeriod, windowDays, rollingDays, loadingSingle, earningsDates, showAxisLabels, indicatorsMap, fit = false, companyName, multCtx = null, multPath = [], showValuation = true }: SinglePanelProps) {
  const takeaway = useMemo(
    () => (summary && cumPath.length ? attributionTakeaway(activeTickerLabel, windowPhrase(windowDays), cumPath, summary, multCtx) : ""),
    [summary, cumPath, activeTickerLabel, windowDays, multCtx],
  );
  // One sync group per mounted panel: the cumulative + rolling charts share a
  // spacer axis (union of both date lists) and mirror pan/zoom + crosshair.
  const syncRef = useRef<ChartSyncGroup | null>(null);
  if (!syncRef.current) syncRef.current = createChartSyncGroup();
  const spacerTimes = useMemo(() => {
    const seen = new Set<string>();
    for (const p of cumPath) seen.add(p.date.slice(0, 10));
    for (const p of rollingPath) seen.add(p.date.slice(0, 10));
    return Array.from(seen).sort();
  }, [cumPath, rollingPath]);

  // Per-chart heights (drag the divider under a chart to resize it) + a
  // per-chart maximize that gives one chart the whole panel.
  const [heights, setHeights] = useState<number[]>(() => {
    try {
      const s = JSON.parse(localStorage.getItem(CHART_HEIGHTS_KEY) || "");
      if (Array.isArray(s) && s.length === 3 && s.every(n => Number.isFinite(n) && n >= MIN_CHART_HEIGHT)) return s;
    } catch {}
    return DEFAULT_CHART_HEIGHTS;
  });
  const [expanded, setExpanded] = usePersistedExpanded<"cum" | "roll" | "share" | "mult" | null>("attribution-single-panel", null);
  const heightsRef = useRef(heights);
  heightsRef.current = heights;
  // Auto-size: restore default heights + un-maximize (charts refit themselves
  // via useAutosizeRefit on the same event).
  useEffect(() => {
    const onAutosize = () => {
      setHeights(DEFAULT_CHART_HEIGHTS);
      setExpanded(null);
      try { localStorage.setItem(CHART_HEIGHTS_KEY, JSON.stringify(DEFAULT_CHART_HEIGHTS)); } catch {}
      window.dispatchEvent(new CustomEvent(ATTR_HEIGHTS_CHANGED_EVENT, { detail: DEFAULT_CHART_HEIGHTS }));
    };
    window.addEventListener(ATTR_AUTOSIZE_EVENT, onAutosize);
    return () => window.removeEventListener(ATTR_AUTOSIZE_EVENT, onAutosize);
  }, []);
  // Workspace restore pushes saved heights in (the page owns the snapshot).
  useEffect(() => {
    const onApply = (e: Event) => {
      const h = (e as CustomEvent).detail;
      if (isValidChartHeights(h)) setHeights(h);
    };
    window.addEventListener(ATTR_HEIGHTS_APPLY_EVENT, onApply);
    return () => window.removeEventListener(ATTR_HEIGHTS_APPLY_EVENT, onApply);
  }, []);
  const startDividerDrag = useCallback((idx: number, e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = heightsRef.current[idx];
    const onMove = (ev: MouseEvent) => {
      setHeights(h => {
        const next = [...h];
        next[idx] = Math.max(MIN_CHART_HEIGHT, startH + ev.clientY - startY);
        return next;
      });
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      setHeights(h => { try { localStorage.setItem(CHART_HEIGHTS_KEY, JSON.stringify(h)); } catch {} return h; });
      // Tell the page (workspace snapshot owner) about the committed heights.
      // Deferred out of the state updater so no foreign setState runs inside it.
      setTimeout(() => window.dispatchEvent(new CustomEvent(ATTR_HEIGHTS_CHANGED_EVENT, { detail: heightsRef.current })), 0);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    document.body.style.cursor = "row-resize";
  }, []);

  const expandBtn = (id: "cum" | "roll" | "share" | "mult", title: string) => (
    <button
      className="p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
      onClick={() => setExpanded(v => (v === id ? null : id))}
      title={expanded === id ? "Restore" : `Expand ${title}`}
      data-testid={`attr-expand-${id}`}
    >
      {expanded === id ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
    </button>
  );
  const divider = (idx: number) => (
    <div
      className="h-[9px] -my-[3px] relative z-10 cursor-row-resize group flex items-center justify-center"
      onMouseDown={e => startDividerDrag(idx, e)}
      data-testid={`attr-divider-${idx}`}
    >
      <div className="h-[3px] w-16 rounded bg-border/60 group-hover:bg-primary/60" />
    </div>
  );
  const sectionCls = (id: "cum" | "roll" | "share" | "mult", base: string) =>
    expanded === id ? "p-3 flex-1 min-h-0 flex flex-col" : fit ? `${base} min-h-[150px] flex flex-col` : base;
  // Fit: split the height in the default 280 : 260 : 200 proportions.
  const fitStyle = (i: number) => (fit && expanded === null ? { flex: `${i === 3 ? 200 : DEFAULT_CHART_HEIGHTS[i]} 1 0px` } : undefined);
  const fillChart = (id: "cum" | "roll" | "share" | "mult") => expanded === id || (fit && expanded === null);
  return (
    <div className="flex h-full">
      {/* Charts */}
      <div className="flex-1 flex flex-col overflow-auto">
        {/* Ticker picker + summary header — sticky so the picker and the
            headline numbers stay in view while the charts scroll. */}
        <div className="sticky top-0 z-20 shrink-0 px-3 py-2 border-b border-border bg-background shadow-[0_1px_0_0_hsl(var(--border))] flex items-start gap-4 flex-wrap" data-testid="attr-single-header">
          <TickerSearchSelect options={tickerOptions} value={activeTicker} valueLabel={companyName ? `${activeTickerLabel} · ${companyName}` : activeTickerLabel} onChange={setActiveTicker} />
          {loadingSingle ? (
            <div className="flex items-center gap-2 text-muted-foreground">
              <RefreshCw className="w-3 h-3 animate-spin" /> Loading {activeTickerLabel}…
            </div>
          ) : !summary || !aligned ? (
            <div className="text-muted-foreground">
              No data for {activeTickerLabel}. {resolvedBasis === "EPS" ? "" : "(FFO not available — try forcing EPS basis)"}
            </div>
          ) : (
            <div className="flex items-center gap-6 flex-wrap">
              <div>
                <div className="text-[9px] uppercase tracking-wide text-muted-foreground">Ticker / Basis</div>
                <div className="text-sm font-bold">{activeTickerLabel} <span className="text-[10px] text-muted-foreground font-normal">({getBasisDef(resolvedBasis, basisPeriod).label})</span></div>
                {companyName && <div className="text-[10px] text-foreground/80 max-w-[18rem] truncate" title={companyName} data-testid="attr-company-name">{companyName}</div>}
                <div className="text-[9px] text-muted-foreground">{summary.startDate} → {summary.endDate}</div>
              </div>
              <div>
                <div className="text-[9px] uppercase tracking-wide text-muted-foreground">Total Return (price)</div>
                <div className={`text-sm font-bold ${colorForValue(summary.totalSimple)}`}>{fmtPct(summary.totalSimple)}</div>
                <div className="text-[9px] text-muted-foreground">ln: {fmtPct(summary.total)}</div>
              </div>
              <div>
                <div className="text-[9px] uppercase tracking-wide text-muted-foreground">Multiple Contribution</div>
                <div className={`text-sm font-bold ${colorForValue(summary.mult)}`}>{fmtPct(summary.mult)}</div>
                <div className="text-[9px] text-muted-foreground">share of |move|: {fmtShare(summary.multShare)}</div>
              </div>
              <div>
                <div className="text-[9px] uppercase tracking-wide text-muted-foreground">Estimate Contribution</div>
                <div className={`text-sm font-bold ${colorForValue(summary.est)}`}>{fmtPct(summary.est)}</div>
                <div className="text-[9px] text-muted-foreground">share of |move|: {fmtShare(summary.estShare)}</div>
              </div>
              <div>
                <div className="text-[9px] uppercase tracking-wide text-muted-foreground">Identity Check</div>
                <div className="text-[10px] font-mono">
                  M + E = {fmtPct(summary.mult + summary.est)} <span className="text-muted-foreground">vs Total ln {fmtPct(summary.total)}</span>
                </div>
                <div className="text-[9px] text-muted-foreground flex items-center gap-1" title="P = M×E should hold exactly, but estimate vs price feeds can drift (estimate updates, currency, etc). Large residuals indicate data inconsistency, not a bug in the decomposition.">
                  <Info className="w-2.5 h-2.5" /> Residual {fmtPct(summary.total - summary.mult - summary.est, 2)}
                </div>
              </div>
              {multCtx && <ValuationStrip c={multCtx} testId="attr-valuation" />}
            </div>
          )}
          {!loadingSingle && takeaway && (
            <div className="basis-full text-[11px] text-foreground/90 leading-snug" data-testid="attr-takeaway">{takeaway}</div>
          )}
        </div>
        {/* Cumulative chart */}
        {(expanded === null || expanded === "cum") && (
          <div className={sectionCls("cum", "p-3 border-b border-border")} style={fitStyle(0)} data-testid="attr-section-cum">
            <div className="flex items-center justify-between mb-1">
              <div className="text-[11px] font-semibold">Cumulative Decomposition (anchored at window start)</div>
              <div className="flex items-center gap-3 text-[10px]">
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-foreground" /> Total Price</span>
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-sky-400" /> Multiple</span>
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-amber-400" /> Estimates</span>
                {expandBtn("cum", "Cumulative")}
              </div>
            </div>
            <CumulativeChart data={cumPath} earningsDates={earningsDates} spacerTimes={spacerTimes} sync={syncRef.current!} height={heights[0]} fill={fillChart("cum")} showAxisLabels={showAxisLabels} activeIndicators={indicatorsMap?.["cum"]} />
          </div>
        )}
        {expanded === null && !fit && divider(0)}
        {/* Rolling chart */}
        {(expanded === null || expanded === "roll") && (
          <div className={sectionCls("roll", "p-3")} style={fitStyle(1)} data-testid="attr-section-roll">
            <div className="flex items-center justify-between mb-1">
              <div className="text-[11px] font-semibold">Rolling {rollingDays}-{freqUnit} Contribution (stacked)</div>
              <div className="flex items-center gap-3 text-[10px]">
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-2 bg-sky-400/70" /> Δln(Multiple)</span>
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-2 bg-amber-400/70" /> Δln(Estimate)</span>
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-foreground" /> Total Δln(Price)</span>
                {expandBtn("roll", "Rolling")}
              </div>
            </div>
            <RollingChart data={rollingPath} earningsDates={earningsDates} spacerTimes={spacerTimes} sync={syncRef.current!} height={heights[1]} fill={fillChart("roll")} showAxisLabels={showAxisLabels} activeIndicators={indicatorsMap?.["roll"]} />
          </div>
        )}
        {expanded === null && !fit && divider(1)}
        {/* Share-of-move chart */}
        {(expanded === null || expanded === "share") && (
          <div className={sectionCls("share", "p-3 border-t border-border")} style={fitStyle(2)} data-testid="attr-section-share">
            <div className="flex items-center justify-between mb-1">
              <div className="text-[11px] font-semibold" title="Over each trailing window: |Δln M| / (|Δln M| + |Δln E|). The two lines sum to 100%.">
                Share of Rolling {rollingDays}-{freqUnit} Move (% multiple vs % estimates)
              </div>
              <div className="flex items-center gap-3 text-[10px]">
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-sky-400" /> Multiple share %</span>
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-amber-400" /> Estimate share %</span>
                {expandBtn("share", "Share of move")}
              </div>
            </div>
            <ShareChart data={rollingPath} earningsDates={earningsDates} spacerTimes={spacerTimes} sync={syncRef.current!} height={heights[2]} fill={fillChart("share")} showAxisLabels={showAxisLabels} activeIndicators={indicatorsMap?.["share"]} />
          </div>
        )}
        {/* Multiple level vs its own history */}
        {showValuation && (expanded === null || expanded === "mult") && (
          <div className={sectionCls("mult", "p-3 border-t border-border")} style={fitStyle(3)} data-testid="attr-section-mult">
            <div className="flex items-center justify-between mb-1">
              <div className="text-[11px] font-semibold" title="The multiple itself over the window, against its trailing average and ±1σ / ±2σ bands — where the re-rating has taken it.">
                {multCtx ? `${multCtx.name} level vs ${lookbackLabel(multCtx)} average ±1σ / ±2σ` : "Multiple level"}
              </div>
              <div className="flex items-center gap-3 text-[10px]">
                <span className="flex items-center gap-1"><span className="inline-block w-3 h-0.5 bg-sky-400" /> Multiple</span>
                <span className="flex items-center gap-1"><span className="inline-block w-3 border-t border-dashed border-slate-400" /> Avg</span>
                <span className="flex items-center gap-1"><span className="inline-block w-3 border-t border-dotted border-rose-400" /> +σ</span>
                <span className="flex items-center gap-1"><span className="inline-block w-3 border-t border-dotted border-emerald-400" /> −σ</span>
                {expandBtn("mult", "Multiple level")}
              </div>
            </div>
            <MultipleLevelChart data={multPath} ctx={multCtx} spacerTimes={spacerTimes} sync={syncRef.current!} height={200} fill={fillChart("mult")} showAxisLabels={showAxisLabels} />
          </div>
        )}
      </div>
    </div>
  );
}

// ── Side-by-Side runs ─────────────────────────────────────────────────────────
// 2–3 independent attribution runs in one tab: each column has its OWN
// symbol, basis, estimate period, window, frequency and rolling window, so
// "same name, FFO vs AFFO", "FY1 vs FY2", "1Y vs 3Y" or "O vs NNN on different
// windows" read side by side instead of across browser tabs. A comparison
// table on top lines the headline numbers up.

export interface AttrRunConfig {
  id: string;
  ticker: string;
  basisMode: BasisMode;
  basisPeriod: BasisPeriod;
  windowDays: number;
  rollingDays: number;
  freq: AttrFreq;
}
const RUN_LETTERS = ["A", "B", "C"];
const RUN_COLORS = ["#38bdf8", "#f472b6", "#a78bfa"];
export const MAX_RUNS = 3;

export function newRunId(): string { return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`; }

export function sanitizeRuns(raw: unknown): AttrRunConfig[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_RUNS).filter((r: any) => r && typeof r.ticker === "string").map((r: any) => ({
    id: typeof r.id === "string" ? r.id : newRunId(),
    ticker: r.ticker,
    basisMode: (["auto", ...BASIS_FAMILIES] as string[]).includes(r.basisMode) ? r.basisMode : "auto",
    basisPeriod: (BASIS_PERIODS as readonly string[]).includes(r.basisPeriod) ? r.basisPeriod : "FY2",
    windowDays: Number.isFinite(r.windowDays) ? r.windowDays : 252,
    rollingDays: Number.isFinite(r.rollingDays) && r.rollingDays >= 2 ? r.rollingDays : 21,
    freq: r.freq === "weekly" || r.freq === "monthly" ? r.freq : "daily",
  }));
}

const windowLabel = (d: number) => WINDOW_OPTIONS.find(o => o.days === d)?.label ?? `${d}d`;

type RunResult = { loading: boolean; resolvedBasis: BasisFamily; view: ReturnType<typeof deriveAttributionView> };

/** One row of the Runs comparison table (raw values for the column filters). */
interface RunTableRow {
  id: string; run: string; symbol: string; basis: string; window: string; period: string;
  total: number | null; mult: number | null; est: number | null; multShare: number | null;
  multNow: number | null; pct5Y: number | null; ctx: MultipleContext | null;
}
// multShare is stored 0–1 but shown as a % → filter in the % shown.
const RUN_RICHNESS_HEAD = "Richness vs 5Y (0–⁠100)";
const runNum = (key: "total" | "mult" | "est" | "multShare" | "multNow" | "pct5Y", label: string): FilterColumn<RunTableRow> =>
  ({ key, type: "num", label, get: (r) => (key === "multShare" && r[key] != null ? (r[key] as number) * 100 : r[key]) });
export const RUN_TABLE_COLUMNS: FilterColumn<RunTableRow>[] = [
  { key: "run", type: "cat", label: "Run", get: (r) => r.run },
  { key: "symbol", type: "text", label: "Symbol", get: (r) => r.symbol },
  { key: "basis", type: "cat", label: "Basis", get: (r) => r.basis },
  { key: "window", type: "cat", label: "Window", get: (r) => r.window },
  { key: "period", type: "text", label: "Period", get: (r) => r.period },
  // Labels match the column headers (docs/plain-english-headers-plan.md C2). "% from
  // re-rating" filters on the 0–100 scale shown (it was mislabelled "(0–1)").
  runNum("total", ATTR_HEAD.priceMoveSimple()), runNum("mult", ATTR_HEAD.rerating), runNum("est", ATTR_HEAD.revisions),
  runNum("multShare", `${ATTR_HEAD.shareFromRerating} (0–100)`), runNum("multNow", "Multiple now"), runNum("pct5Y", RUN_RICHNESS_HEAD),
];

function useRun(cfg: AttrRunConfig, resolveBasket: (id: string) => any): RunResult {
  const [rollAdj] = useRollAdjust();
  const dataRev = useDataRev();
  const [aligned, setAligned] = useState<AlignedData | null>(null);
  const [resolvedBasis, setResolvedBasis] = useState<BasisFamily>("FFO");
  const [loading, setLoading] = useState(false);
  const resolveRef = useRef(resolveBasket);
  resolveRef.current = resolveBasket;
  useEffect(() => {
    if (!cfg.ticker) { setAligned(null); return; }
    let alive = true;
    setLoading(true);
    loadBasisAlignedAny(cfg.ticker, cfg.basisMode, cfg.basisPeriod, undefined, (id) => resolveRef.current(id))
      .then(res => { if (!alive) return; setAligned(res?.aligned ?? null); if (res) setResolvedBasis(res.basis); })
      .catch(() => { if (alive) setAligned(null); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [cfg.ticker, cfg.basisMode, cfg.basisPeriod, rollAdj, dataRev]);
  const view = useMemo(() => deriveAttributionView(aligned, cfg.freq, cfg.windowDays, cfg.rollingDays), [aligned, cfg.freq, cfg.windowDays, cfg.rollingDays]);
  return { loading, resolvedBasis, view };
}

const selCls = "h-6 px-1 bg-background border border-border rounded text-[10px]";

function RunColumn({ idx, cfg, onChange, onRemove, onDuplicate, onOpenSingle, canRemove, canDuplicate, tickerOptions, displaySymbol, resolveBasket, showAxisLabels, onResult, fit, stickyTop, nameOf }: {
  idx: number; cfg: AttrRunConfig; onChange: (c: AttrRunConfig) => void; onRemove: () => void; onDuplicate: () => void; onOpenSingle: () => void;
  canRemove: boolean; canDuplicate: boolean; tickerOptions: TickerOption[]; displaySymbol: (s: string) => string;
  resolveBasket: (id: string) => any; showAxisLabels: LabelsMode; onResult: (id: string, r: RunResult) => void;
  fit: boolean; stickyTop: number; nameOf: (sym: string) => string | undefined;
}) {
  const run = useRun(cfg, resolveBasket);
  const basisFamilies = useBasisFamilies();
  useEffect(() => { onResult(cfg.id, run); }, [run.loading, run.resolvedBasis, run.view]); // eslint-disable-line react-hooks/exhaustive-deps
  const syncRef = useRef<ChartSyncGroup | null>(null);
  if (!syncRef.current) syncRef.current = createChartSyncGroup();
  const { cumPath, rollingPath, summary } = run.view;
  const multCtx = useMemo(
    () => multipleContext(run.view.alignedView, run.view.start, cfg.freq, multipleName(getBasisDef(run.resolvedBasis, cfg.basisPeriod).label, cfg.basisPeriod)),
    [run.view, run.resolvedBasis, cfg.freq, cfg.basisPeriod],
  );
  const spacerTimes = useMemo(() => {
    const seen = new Set<string>();
    for (const p of cumPath) seen.add(p.date.slice(0, 10));
    for (const p of rollingPath) seen.add(p.date.slice(0, 10));
    return Array.from(seen).sort();
  }, [cumPath, rollingPath]);
  const set = (p: Partial<AttrRunConfig>) => onChange({ ...cfg, ...p });
  const letter = RUN_LETTERS[idx];
  const label = displaySymbol(cfg.ticker);
  const company = nameOf(cfg.ticker);
  const unit = cfg.freq === "weekly" ? "w" : cfg.freq === "monthly" ? "mo" : "d";
  const takeaway = useMemo(
    () => (summary && cumPath.length ? attributionTakeaway(label, windowPhrase(cfg.windowDays), cumPath, summary, multCtx) : ""),
    [summary, cumPath, label, cfg.windowDays, multCtx],
  );
  return (
    <div className={`min-w-0 flex flex-col border-r border-border last:border-r-0 ${fit ? "min-h-0" : ""}`} data-testid={`attr-run-${letter}`}>
      {/* Column controls stay pinned under the comparison table while scrolling. */}
      <div className="sticky z-10 px-2 py-1.5 border-b border-border bg-background space-y-1.5" style={{ top: stickyTop }} data-testid={`attr-run-${letter}-header`}>
        <div className="flex items-center gap-1.5">
          <span className="w-5 h-5 rounded flex items-center justify-center text-[11px] font-bold text-black shrink-0" style={{ background: RUN_COLORS[idx] }}>{letter}</span>
          <TickerSearchSelect options={tickerOptions} value={cfg.ticker} valueLabel={company ? `${label} · ${company}` : label} onChange={(t) => set({ ticker: t })} testId={`attr-run-${letter}-ticker`} widthClass="w-56" />
          <span className="flex-1" />
          <button className="p-1 text-muted-foreground hover:text-foreground" onClick={onOpenSingle} title="Open this run in Single Ticker (full charts, Backtest, Indicators)" data-testid={`attr-run-${letter}-open`}><ExternalLink className="w-3 h-3" /></button>
          {canDuplicate && <button className="p-1 text-muted-foreground hover:text-foreground" onClick={onDuplicate} title="Duplicate this run into a new column" data-testid={`attr-run-${letter}-dup`}><CopyPlus className="w-3 h-3" /></button>}
          {canRemove && <button className="p-1 text-muted-foreground hover:text-destructive" onClick={onRemove} title="Remove this run" data-testid={`attr-run-${letter}-remove`}><X className="w-3 h-3" /></button>}
        </div>
        <div className="flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
          <select className={selCls} value={cfg.basisMode} onChange={e => set({ basisMode: e.target.value as BasisMode })} title="Basis" data-testid={`attr-run-${letter}-basis`}>
            {(["auto", ...basisFamilies] as BasisMode[]).map(b => <option key={b} value={b}>{b === "auto" ? "Auto basis" : b}</option>)}
          </select>
          <select className={selCls} value={cfg.basisPeriod} onChange={e => set({ basisPeriod: e.target.value as BasisPeriod })} title="Estimate period" data-testid={`attr-run-${letter}-period`}>
            {BASIS_PERIODS.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <select className={selCls} value={String(cfg.windowDays)} onChange={e => set({ windowDays: Number(e.target.value) })} title="Window" data-testid={`attr-run-${letter}-window`}>
            {!WINDOW_OPTIONS.some(o => o.days === cfg.windowDays) && <option value={String(cfg.windowDays)}>{cfg.windowDays}d</option>}
            {WINDOW_OPTIONS.map(o => <option key={o.label} value={String(o.days)}>{o.label}</option>)}
          </select>
          <select className={selCls} value={cfg.freq} onChange={e => set({ freq: e.target.value as AttrFreq })} title="Frequency" data-testid={`attr-run-${letter}-freq`}>
            <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
          </select>
          <span>roll</span>
          <select className={selCls} value={String(cfg.rollingDays)} onChange={e => set({ rollingDays: Number(e.target.value) })} title={`Rolling window (${unit})`} data-testid={`attr-run-${letter}-rolling`}>
            {!ROLLING_OPTIONS.some(o => o.days === cfg.rollingDays) && <option value={String(cfg.rollingDays)}>{cfg.rollingDays}{unit}</option>}
            {ROLLING_OPTIONS.map(o => <option key={o.label} value={String(o.days)}>{o.days}{unit}</option>)}
          </select>
        </div>
      </div>
      <div className="px-2 py-1.5 border-b border-border min-h-[64px]" data-testid={`attr-run-${letter}-summary`}>
        {run.loading ? (
          <div className="flex items-center gap-2 text-muted-foreground"><RefreshCw className="w-3 h-3 animate-spin" /> Loading {label}…</div>
        ) : !summary ? (
          <div className="text-muted-foreground">{cfg.ticker ? `No data for ${label}${run.resolvedBasis === "EPS" ? "" : " — try another basis"}` : "Pick a ticker, pair or basket"}</div>
        ) : (
          <div className="space-y-1">
            <div className="text-[10px] text-muted-foreground truncate">{company ? <span className="text-foreground/80" data-testid={`attr-run-${letter}-company`}>{company} · </span> : null}{getBasisDef(run.resolvedBasis, cfg.basisPeriod).label} · {summary.startDate} → {summary.endDate}</div>
            <div className="grid grid-cols-3 gap-2">
              <div><div className="text-[9px] uppercase text-muted-foreground">Total</div><div className={`text-sm font-bold ${colorForValue(summary.totalSimple)}`}>{fmtPct(summary.totalSimple)}</div></div>
              <div><div className="text-[9px] uppercase text-muted-foreground">Multiple</div><div className={`text-sm font-bold ${colorForValue(summary.mult)}`}>{fmtPct(summary.mult)}</div><div className="text-[9px] text-muted-foreground">{fmtShare(summary.multShare)} of move</div></div>
              <div><div className="text-[9px] uppercase text-muted-foreground">Estimates</div><div className={`text-sm font-bold ${colorForValue(summary.est)}`}>{fmtPct(summary.est)}</div><div className="text-[9px] text-muted-foreground">{fmtShare(summary.estShare)} of move</div></div>
            </div>
            <CompositionBar multShare={summary.multShare} estShare={summary.estShare} multSign={Math.sign(summary.mult)} estSign={Math.sign(summary.est)} />
            {multCtx && <ValuationStrip c={multCtx} compact testId={`attr-run-${letter}-valuation`} />}
            {takeaway && <div className="text-[10px] text-foreground/90 leading-snug" data-testid={`attr-run-${letter}-takeaway`}>{takeaway}</div>}
          </div>
        )}
      </div>
      <div className={`px-2 pt-1.5 pb-1 border-b border-border ${fit ? "min-h-[140px] flex flex-col" : ""}`} style={fit ? { flex: "240 1 0px" } : undefined} data-testid={`attr-run-${letter}-cum`}>
        <div className="text-[10px] font-semibold mb-0.5">Cumulative (from window start)</div>
        <CumulativeChart data={cumPath} spacerTimes={spacerTimes} sync={syncRef.current!} height={240} fill={fit} showAxisLabels={showAxisLabels} />
      </div>
      <div className={`px-2 pt-1.5 pb-1 ${fit ? "min-h-[120px] flex flex-col" : ""}`} style={fit ? { flex: "200 1 0px" } : undefined} data-testid={`attr-run-${letter}-roll`}>
        <div className="text-[10px] font-semibold mb-0.5">Rolling {cfg.rollingDays}{unit} contribution</div>
        <RollingChart data={rollingPath} spacerTimes={spacerTimes} sync={syncRef.current!} height={200} fill={fit} showAxisLabels={showAxisLabels} />
      </div>
    </div>
  );
}

export function RunsPanel({ runs, setRuns, tickerOptions, displaySymbol, resolveBasket, showAxisLabels, onOpenSingle, newRunFromPage, fit, nameOf, cf }: {
  runs: AttrRunConfig[]; setRuns: (r: AttrRunConfig[]) => void; tickerOptions: TickerOption[]; displaySymbol: (s: string) => string;
  resolveBasket: (id: string) => any; showAxisLabels: LabelsMode; onOpenSingle: (c: AttrRunConfig) => void; newRunFromPage: () => AttrRunConfig;
  fit: boolean; nameOf: (sym: string) => string | undefined; cf: ColumnFilters<RunTableRow>;
}) {
  // The comparison table is sticky; column headers pin right under it.
  const tableRef = useRef<HTMLDivElement>(null);
  const [tableH, setTableH] = useState(0);
  useEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTableH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [results, setResults] = useState<Record<string, RunResult>>({});
  const onResult = useCallback((id: string, r: RunResult) => setResults(prev => ({ ...prev, [id]: r })), []);
  const update = (i: number, c: AttrRunConfig) => setRuns(runs.map((r, j) => (j === i ? c : r)));
  const add = (from?: AttrRunConfig) => { if (runs.length < MAX_RUNS) setRuns([...runs, { ...(from ?? newRunFromPage()), id: newRunId() }]); };
  // What differs between runs → bold in the table, so the comparison reads at a glance.
  const differs = (k: keyof AttrRunConfig) => new Set(runs.map(r => String(r[k]))).size > 1;
  // Table rows with raw values (column filters); the chart grid below is never filtered.
  const runRows = useMemo<RunTableRow[]>(() => runs.map((r, i) => {
    const res = results[r.id];
    const s = res?.view.summary;
    const ctx = res ? multipleContext(res.view.alignedView, res.view.start, r.freq, multipleName(getBasisDef(res.resolvedBasis, r.basisPeriod).label, r.basisPeriod)) : null;
    return {
      id: r.id, run: RUN_LETTERS[i], symbol: displaySymbol(r.ticker) || "",
      basis: res ? getBasisDef(res.resolvedBasis, r.basisPeriod).label : `${r.basisMode} ${r.basisPeriod}`,
      window: `${windowLabel(r.windowDays)}${r.freq !== "daily" ? ` · ${r.freq}` : ""}`,
      period: s ? `${s.startDate} → ${s.endDate}` : "",
      total: s ? s.totalSimple : null, mult: s ? s.mult : null, est: s ? s.est : null, multShare: s ? s.multShare : null,
      multNow: ctx ? ctx.now : null, pct5Y: ctx ? ctx.pct : null, ctx,
    };
  }), [runs, results, displaySymbol]);
  const shownRunRows = useMemo(() => cf.apply(runRows), [cf.apply, runRows]);
  const shownRunById = useMemo(() => new Map(shownRunRows.map(x => [x.id, x])), [shownRunRows]);
  const runHead = (label: string, key: string, right = false, hint?: ColHelp) => (
    <th className={`${right ? "text-right" : "text-left"} ${key === "pct5Y" ? "" : "pr-3"} font-normal align-bottom`}>
      {hint ? (
        <ColHead label={label} col={key} hint={hint} hintId={`attr-runs-col-${key}`} align={right ? "right" : "left"}
          filter={<ColumnFilterButton cf={cf} columnKey={key} rows={runRows} />} />
      ) : (
        <span className="inline-flex items-center gap-1">{label}<ColumnFilterButton cf={cf} columnKey={key} rows={runRows} /></span>
      )}
    </th>
  );
  // Adding/removing a column resizes the others; their view preservers keep
  // the old bar spacing, so a 1Y run would show only its last few months.
  // Refit every chart once the grid has re-laid out.
  useEffect(() => {
    const t = setTimeout(() => window.dispatchEvent(new CustomEvent(ATTR_AUTOSIZE_EVENT)), 250);
    return () => clearTimeout(t);
  }, [runs.length]);
  return (
    <div className={`flex flex-col ${fit ? "h-full min-h-0" : ""}`} data-testid="attr-runs">
      <div ref={tableRef} className="sticky top-0 z-20 shrink-0 px-3 py-2 border-b border-border bg-background flex items-start gap-3 flex-wrap" data-testid="attr-runs-top">
        <div className="flex flex-col gap-1">
        <ColumnFilterBar cf={cf} shown={shownRunRows.length} total={runRows.length} />
        <table className="text-[11px] border-collapse" data-testid="attr-runs-table">
          <thead>
            <tr className="text-[9px] uppercase text-muted-foreground">
              {runHead("Run", "run")}
              {runHead("Symbol", "symbol")}
              {runHead("Basis", "basis")}
              {runHead("Window", "window")}
              {runHead("Period", "period")}
              {runHead(ATTR_HEAD.priceMoveSimple(), "total", true, ATTR_HELP.priceMoveSimple("run's"))}
              {runHead(ATTR_HEAD.rerating, "mult", true, ATTR_HELP.rerating("run's"))}
              {runHead(ATTR_HEAD.revisions, "est", true, ATTR_HELP.revisions("run's"))}
              {runHead(ATTR_HEAD.shareFromRerating, "multShare", true, ATTR_HELP.shareFromRerating())}
              {runHead("Multiple now", "multNow", true, { does: "The run's valuation multiple today, on the run's basis." })}
              {runHead(RUN_RICHNESS_HEAD, "pct5Y", true, { ...ATTR_HELP.richness(), note: "Hover a cell for the average, z and the rich / cheap read." })}
            </tr>
          </thead>
          <tbody>
            {runs.map((r, i) => {
              const shown = shownRunById.get(r.id);
              if (!shown) return null;
              const res = results[r.id];
              const s = res?.view.summary;
              const basisTxt = res ? getBasisDef(res.resolvedBasis, r.basisPeriod).label : `${r.basisMode} ${r.basisPeriod}`;
              return (
                <tr key={r.id} data-testid={`attr-runs-row-${RUN_LETTERS[i]}`}>
                  <td className="pr-3"><span className="inline-block w-4 h-4 rounded text-center text-[10px] font-bold text-black leading-4" style={{ background: RUN_COLORS[i] }}>{RUN_LETTERS[i]}</span></td>
                  <td className={`pr-3 ${differs("ticker") ? "font-bold" : ""}`} title={nameOf(r.ticker) ?? ""}>{displaySymbol(r.ticker) || "—"}<OpenInChartsButton ticker={r.ticker || null} label={r.ticker?.startsWith("BASKET:") ? displaySymbol(r.ticker) : undefined} source="Attribution" className="ml-1.5" testId={`attr-runs-open-charts-${r.ticker}-${RUN_LETTERS[i]}`} />{nameOf(r.ticker) && <span className="ml-1.5 font-normal text-muted-foreground inline-block max-w-[12rem] truncate align-bottom">{nameOf(r.ticker)}</span>}</td>
                  <td className={`pr-3 ${differs("basisMode") || differs("basisPeriod") ? "font-bold" : ""}`}>{basisTxt}</td>
                  <td className={`pr-3 ${differs("windowDays") || differs("freq") ? "font-bold" : ""}`}>{windowLabel(r.windowDays)}{r.freq !== "daily" ? ` · ${r.freq}` : ""}</td>
                  <td className="pr-3 text-muted-foreground">{s ? `${s.startDate} → ${s.endDate}` : res?.loading ? "loading…" : "—"}</td>
                  <td className={`pr-3 text-right font-bold ${s ? colorForValue(s.totalSimple) : ""}`}>{s ? fmtPct(s.totalSimple) : "—"}</td>
                  <td className={`pr-3 text-right ${s ? colorForValue(s.mult) : ""}`}>{s ? fmtPct(s.mult) : "—"}</td>
                  <td className={`pr-3 text-right ${s ? colorForValue(s.est) : ""}`}>{s ? fmtPct(s.est) : "—"}</td>
                  <td className="pr-3 text-right">{s ? fmtShare(s.multShare) : "—"}</td>
                  {(() => {
                    const c = shown.ctx;
                    const rc = c ? richCheap(c.z) : null;
                    return (
                      <>
                        <td className="pr-3 text-right" data-testid={`attr-runs-mult-${RUN_LETTERS[i]}`}>{c ? fmtX(c, c.now) : "—"}</td>
                        <td className={`text-right ${rc?.cls ?? ""}`} title={c ? `avg ${fmtX(c, c.mean)} · z ${fixedNoNegZero(c.z, 2)} · ${rc!.label}` : ""}>{c ? `${ordinal(c.pct)} pct` : "—"}</td>
                      </>
                    );
                  })()}
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
        <span className="flex-1" />
        <div className="flex flex-col items-end gap-1">
          <Button size="sm" variant="outline" className="h-7 px-2 text-[10px]" disabled={runs.length >= MAX_RUNS} onClick={() => add()} data-testid="attr-runs-add" title="Add a column (starts from the Single Ticker settings)">
            <Plus className="w-3 h-3 mr-1" /> Add run {runs.length >= MAX_RUNS ? `(max ${MAX_RUNS})` : ""}
          </Button>
          <span className="text-[9px] text-muted-foreground">Bold = what differs between runs</span>
        </div>
      </div>
      {/* No overflow on the grid itself: it would become the scroll container
          and break the sticky column headers (the page body scrolls). */}
      <div className={`grid ${fit ? "flex-1 min-h-0" : ""}`} style={{ gridTemplateColumns: `repeat(${runs.length}, minmax(340px, 1fr))`, gridTemplateRows: fit ? "minmax(0, 1fr)" : undefined }}>
        {runs.map((r, i) => (
          <RunColumn
            key={r.id}
            idx={i}
            cfg={r}
            onChange={(c) => update(i, c)}
            onRemove={() => setRuns(runs.filter((_, j) => j !== i))}
            onDuplicate={() => add(r)}
            onOpenSingle={() => onOpenSingle(r)}
            canRemove={runs.length > 1}
            canDuplicate={runs.length < MAX_RUNS}
            tickerOptions={tickerOptions}
            displaySymbol={displaySymbol}
            resolveBasket={resolveBasket}
            showAxisLabels={showAxisLabels}
            onResult={onResult}
            fit={fit}
            stickyTop={tableH}
            nameOf={nameOf}
          />
        ))}
      </div>
    </div>
  );
}

// ── Universe Table Panel ──────────────────────────────────────────────────────

interface TablePanelProps {
  rows: AttributionRow[];
  sortKey: string;
  sortDir: "asc" | "desc";
  handleSort: (k: string) => void;
  loadingTable: boolean;
  tableProgress: { done: number; total: number } | null;
  windowDays: number;
  /** Column filters + the unfiltered (page-level) rows they draw value lists from. */
  cf: ColumnFilters<AttributionRow>;
  baseRows: AttributionRow[];
}

export const ATTR_TABLE_COLUMNS: FilterColumn<AttributionRow>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "basis", type: "cat", label: "Basis", get: (r) => r.basis },
  // Labels match the headers (docs/plain-english-headers-plan.md C1): the price move is a
  // SIMPLE % change, re-rating / revisions are LOG % changes (so they don't add up).
  { key: "totalPct", type: "num", label: ATTR_HEAD.priceMoveSimple(), get: (r) => r.totalPct },
  { key: "multiplePct", type: "num", label: ATTR_HEAD.rerating, get: (r) => r.multiplePct },
  { key: "estimatePct", type: "num", label: ATTR_HEAD.revisions, get: (r) => r.estimatePct },
  // Stored 0–1, shown as a % → filter in the % shown (0–100).
  { key: "multipleShare", type: "num", label: `${ATTR_HEAD.shareFromRerating} (0–100)`, get: (r) => (r.multipleShare == null ? null : r.multipleShare * 100) },
  { key: "direction", type: "cat", label: ATTR_HEAD.driversAgree, get: (r) => (r.sameDirection ? "aligned" : "offsetting") },
];

export function TablePanel({ rows, sortKey, sortDir, handleSort, loadingTable, tableProgress, windowDays, cf, baseRows }: TablePanelProps) {
  const windowLabel = windowDays === 0 ? "YTD" : (WINDOW_OPTIONS.find(o => o.days === windowDays)?.label ?? `${windowDays}d`);

  function SortableHeader({ k, label, align = "right", hint }: { k: string; label: string; align?: "left" | "right"; hint?: ColHelp }) {
    const text = <span className="whitespace-normal max-w-[8rem] leading-tight">{label}</span>;
    return (
      <th onClick={() => handleSort(k)} data-col={k} className={`px-2 py-1.5 cursor-pointer hover:bg-muted/40 select-none align-bottom ${align === "right" ? "text-right" : "text-left"}`}>
        <div className={`flex items-center gap-1 ${align === "right" ? "justify-end" : ""}`}>
          {hint ? <Hinted id={`attr-table-col-${k}`} hint={hint} span>{text}</Hinted> : text}
          {sortKey === k ? (sortDir === "asc" ? <SortAsc className="w-2.5 h-2.5" /> : <SortDesc className="w-2.5 h-2.5" />) : <ArrowUpDown className="w-2.5 h-2.5 opacity-30" />}
          <ColumnFilterButton cf={cf} columnKey={k} rows={baseRows} />
        </div>
      </th>
    );
  }

  return (
    <div className="p-3">
      {loadingTable && tableProgress ? (
        <div className="flex items-center gap-2 mb-2 text-[10px] text-muted-foreground">
          <RefreshCw className="w-3 h-3 animate-spin" />Computing {tableProgress.done} / {tableProgress.total}…
        </div>
      ) : baseRows.length === 0 ? (
        <div className="text-[11px] text-muted-foreground">
          Click "Run on N" above to compute the attribution table for the active universe over the {windowLabel} window. Each row splits the ticker's move into re-rating (multiple change) and revisions (estimate change), both in log %; the price move column is a simple % change.
        </div>
      ) : (
        <>
        <ColumnFilterBar cf={cf} shown={rows.length} total={baseRows.length} className="mb-1.5" />
        <div className="overflow-auto max-h-[70vh]" data-scroll-table="">
        <table className="w-full border-collapse text-[10px]">
          <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card border-b border-border">
            <tr>
              {SortableHeader({ k: "ticker", label: "Ticker", align: "left" })}
              {SortableHeader({ k: "basis", label: "Basis", align: "left" })}
              {SortableHeader({ k: "totalPct", label: ATTR_HEAD.priceMoveSimple(windowLabel), hint: ATTR_HELP.priceMoveSimple(windowLabel) })}
              {SortableHeader({ k: "multiplePct", label: ATTR_HEAD.rerating, hint: ATTR_HELP.rerating(windowLabel) })}
              {SortableHeader({ k: "estimatePct", label: ATTR_HEAD.revisions, hint: ATTR_HELP.revisions(windowLabel) })}
              {SortableHeader({ k: "multipleShare", label: ATTR_HEAD.shareFromRerating, hint: ATTR_HELP.shareFromRerating() })}
              {SortableHeader({ k: "direction", label: ATTR_HEAD.driversAgree, align: "left", hint: ATTR_HELP.driversAgree() })}
              <th className="px-2 py-1.5 text-left w-[200px] align-bottom"><ColHead label={ATTR_HEAD.moveSplit} col="composition" hint={ATTR_HELP.moveSplit()} hintId="attr-table-col-composition" /></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.ticker} className="border-b border-border/40 hover:bg-muted/20">
                <td className="px-2 py-1 font-semibold whitespace-nowrap">
                  {row.ticker}
                  <OpenInChartsButton ticker={row.ticker} source="Attribution" className="ml-1.5" testId={`attr-table-open-charts-${row.ticker}`} />
                </td>
                <td className="px-2 py-1 text-muted-foreground">{row.basis}</td>
                <td className={`px-2 py-1 text-right font-mono ${colorForValue(row.totalPct)}`}>{fmtPct(row.totalPct)}</td>
                <td className={`px-2 py-1 text-right font-mono ${colorForValue(row.multiplePct)}`}>{fmtPct(row.multiplePct)}</td>
                <td className={`px-2 py-1 text-right font-mono ${colorForValue(row.estimatePct)}`}>{fmtPct(row.estimatePct)}</td>
                <td className="px-2 py-1 text-right font-mono">{fmtShare(row.multipleShare)}</td>
                <td className="px-2 py-1 text-center">
                  <span className={`px-1.5 py-0.5 rounded text-[9px] ${row.sameDirection ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-500" : "bg-rose-500/15 text-rose-800 dark:text-rose-400"}`}>
                    {row.sameDirection ? "aligned" : "offsetting"}
                  </span>
                </td>
                <td className="px-2 py-1">
                  <CompositionBar multShare={row.multipleShare} estShare={row.estimateShare} multSign={Math.sign(row.multiplePct)} estSign={Math.sign(row.estimatePct)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        </>
      )}
    </div>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────
