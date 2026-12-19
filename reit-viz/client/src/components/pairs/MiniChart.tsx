// Pair chart chrome shared by Pairs > Compare, Pair Ratios and the Pair Rank
// triangle: the lightweight-charts MiniChart (+ its sub-panes, overlays and
// per-pair indicator plumbing), the hidden sub-pane host and the
// logical-range / crosshair sync harness. Moved out of pages/Pairs.tsx in
// phase X0 of docs/valuation-pairs-consolidation-plan.md so no page imports
// chart components from another page file.
import { useState, useEffect, useRef, useMemo, useCallback, type MouseEvent as ReactMouseEvent } from "react";
import { createChart, ColorType, CrosshairMode, LineSeries, CandlestickSeries, HistogramSeries, LineStyle, PriceScaleMode, createSeriesMarkers } from "lightweight-charts";
import { createThemedChart } from "@/lib/themedChart";
import type { IChartApi, ISeriesApi, Time, LineWidth } from "lightweight-charts";
import { Button } from "@/components/ui/button";
import { ArrowUp, ArrowDown, Maximize2, Minimize2, X, Eye, EyeOff } from "lucide-react";
import { useGridColor } from "@/lib/gridPref";
// The indicators are the alert engine's (lib/engine/charts, one-indicator-library-plan.md step 3).
import { computeMaByType, computeSMA, computeEMA, computeHMA, computeRSI, computeMACD, computeRollingMeanBands, computeBollingerBands, computeATR, computeROC, computeStochastic, rollingZScoreOfSeries, rollingPercentileOfSeries, computeVWAP, computeOBV, rollingAutocorrOfSeries } from "@/lib/engine/charts";
import { useChartsEngineRev } from "@/lib/engine/chartsRev";
import { computeMeanAndStdBands, computeHeikinAshi, computeHASignals } from "@/lib/indicators";
import type { MaType } from "@/lib/maEngine";
import type { HASmoothConfig, OhlcBar } from "@/lib/indicators";
import { useIndicatorColors } from "@/lib/indicatorColorsContext";
import type { ActiveIndicators, MaLine, MaKey } from "@/components/ChartPane";
import { getInstances, setInstances, useAlertStoreRev, paneGroups, subChartKeyFor, parseSubChartKey, effGroup, instanceLabel, effectiveFreq, freqSuffix, makeFreqSourceCache, type IndicatorInstance, type FreqSourceCache } from "@/lib/indicatorInstances";
import {
  tagLine, instLinePrefix, collectLines, seriesPoints, pickSourceLine, publishedSig, type PublishedSource,
  isRegOverlayType, regOverlayDef, regOverlayTag, regOverlayParams, lineBars, withoutOverlay,
} from "@/lib/indicatorLines";
import { computeFractalTrendlines, resampleWeekly, resampleMonthly } from "@/lib/fractalTrendlines";
import { weeklyDownsample } from "@/lib/weeklyDownsample";
import { downsampleSeries, formingTitle, splitFormingSeries } from "@/lib/chartFrequency";
import { finishRuleForDates } from "@shared/formingPeriod";
import { detectChartPatterns, rankRelevance } from "@/lib/detectChartPatterns";
import { getPatternSettings } from "@/lib/patternSettings";
import type { DataTransform } from "@/lib/transforms";
import { applySubChartTransform, SubTransformToggle, withSubTransform, type SubTransformSetting, indicatorPeriods, getMaLines, setSeriesAxisLabels, attachHoverChrome, PANE_OVERLAY_TYPES, subChartSourceLabel, overlayPaneLabel, sourceLabelOf, buildLookbackEntries, lookbackEntriesForInstance } from "@/components/ChartPane";
import { LookbackWindowPrimitive, type LookbackEntry } from "@/lib/lookbackWindowPrimitive";
import { IchimokuCloudPrimitive, type CloudPoint } from "@/lib/ichimokuCloudPrimitive";
import { detectTrendlines, detectTrendlinesAsOf, TrendlinesPanel as TRENDLINE_CFG } from "@/lib/trendlines";
import { detectSRLevels, DEFAULT_SR_CONFIG } from "@/lib/srLevels";
import { FIB_RETRACEMENTS, FIB_EXTENSIONS, computeFibSwing } from "@/lib/fibAnalysis";
import type { IndicatorOverlay } from "@/components/ChartPane";
import { useChartChrome } from "@/lib/gridPref";
import { ALL_REGISTRY_INDICATORS, getIndicatorDef, resolveParams, resolveParamList, resampleIndicatorBars, type RegistryIndicatorState } from "@/lib/indicatorRegistry";
import ExportMenu from "@/components/ExportMenu";
import { guardText } from "@/lib/chartTheme";

// ── Shared chart registry + logical-range/crosshair sync harness ──
// Used by this page's chart grid AND the Pair Ratios detail view (same
// MiniChart register/unregister contract). Logical-range (bar index) sync so
// charts with different data start points align; only real pointer moves
// (param.sourceEvent) propagate the crosshair — programmatic sets echo back
// asynchronously and would flicker the hovered chart's horizontal line.
/** `mode` "logical" (default) syncs bar indices — right when every chart carries the same bars.
 *  "time" keeps charts with different bar counts (Pair Rank's ladder: monthly, weekly, daily and
 *  60m rungs) on the same DATES. It maps the dragged chart's logical range — including the empty
 *  space past either end — to dates (extrapolating by that chart's bar length) and then to each
 *  other chart's bar indices, so nothing is clamped to the data and a drag stays a drag
 *  (docs/pair-rank-chart-plan.md P1). Only the chart under the pointer drives the others. */
export function usePairChartSync(refChartId = "prices", debugKey?: string, mode: "logical" | "time" = "logical") {
  const chartsMapRef = useRef(new Map<string, IChartApi>());
  const seriesMapRef = useRef(new Map<string, ISeriesApi<any>>());
  const syncingRef = useRef(false);
  const syncHandlersRef = useRef(new Map<string, { rangeHandler: (r: any) => void; crosshairHandler: (p: any) => void; detachPointer?: () => void }>());
  // "time" mode: the chart the user is moving (pointer over / dragging / wheeling it).
  const activeIdRef = useRef<string | null>(null);

  const axisOf = useCallback((id: string) => axisForChart(chartsMapRef.current.get(id)), []);

  /** Set every chart (or all but `skipId`) to show [fromMs, toMs]. */
  const applyDates = useCallback((fromMs: number, toMs: number, skipId?: string) => {
    syncingRef.current = true;
    chartsMapRef.current.forEach((other, otherId) => {
      if (otherId === skipId) return;
      const ax = axisOf(otherId);
      if (!ax) return;
      try { other.timeScale().setVisibleLogicalRange({ from: msToLogical(ax, fromMs), to: msToLogical(ax, toMs) } as any); } catch {}
    });
    syncingRef.current = false;
  }, [axisOf]);

  const setupSync = useCallback((id: string, chart: IChartApi) => {
    // No edge clamping — the Charts tab (ChartArea pane sync) syncs the raw
    // range and lets you pan freely into whitespace; a clamp here fought the
    // drag and made the chart lock near the data edges.
    const rangeHandler = () => {
      if (syncingRef.current) return;
      const logicalRange = chart.timeScale().getVisibleLogicalRange();
      if (!logicalRange) return;
      if (mode === "time") {
        // Followers' own range events (restore after a rebuild, a refit) never drive:
        // the follower snaps back to the driver's dates instead.
        const driver = activeIdRef.current ?? refChartId;
        const driverChart = chartsMapRef.current.get(driver);
        if (id !== driver && driverChart) {
          const dr = driverChart.timeScale().getVisibleLogicalRange();
          const da = axisOf(driver), ca = axisOf(id);
          if (!dr || !da || !ca) return;
          syncingRef.current = true;
          try { chart.timeScale().setVisibleLogicalRange({ from: msToLogical(ca, logicalToMs(da, dr.from)), to: msToLogical(ca, logicalToMs(da, dr.to)) } as any); } catch {}
          syncingRef.current = false;
          return;
        }
        const ax = axisOf(id);
        if (!ax) return;
        applyDates(logicalToMs(ax, logicalRange.from), logicalToMs(ax, logicalRange.to), id);
        return;
      }
      syncingRef.current = true;
      chartsMapRef.current.forEach((other, otherId) => {
        if (otherId !== id) {
          try { other.timeScale().setVisibleLogicalRange(logicalRange); } catch {}
        }
      });
      // Clear synchronously: LWC fires range callbacks synchronously, so echo
      // events are gated above, and setting an identical range fires no event
      // (ping-pong converges). A rAF-delayed clear here swallowed the SECOND
      // range-set of a chart rebuild (setData default range, then savedRange
      // restore in the same tick) — siblings kept the junk default range until
      // the next manual pan.
      syncingRef.current = false;
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(rangeHandler);

    let detachPointer: (() => void) | undefined;
    if (mode === "time") {
      const el = chart.chartElement();
      const claim = () => { activeIdRef.current = id; };
      const release = (e: PointerEvent) => { if (e.buttons === 0 && activeIdRef.current === id) activeIdRef.current = null; };
      el.addEventListener("pointerenter", claim);
      el.addEventListener("pointerdown", claim, true);
      el.addEventListener("wheel", claim, { capture: true, passive: true });
      el.addEventListener("pointerleave", release);
      detachPointer = () => {
        el.removeEventListener("pointerenter", claim);
        el.removeEventListener("pointerdown", claim, true);
        el.removeEventListener("wheel", claim, { capture: true });
        el.removeEventListener("pointerleave", release);
        if (activeIdRef.current === id) activeIdRef.current = null;
      };
    }

    const crosshairHandler = (param: any) => {
      if (syncingRef.current) return;
      if (!param.sourceEvent) return;
      syncingRef.current = true;
      chartsMapRef.current.forEach((other, otherId) => {
        if (otherId !== id) {
          try {
            if (param.time) {
              const otherSeries = seriesMapRef.current.get(otherId);
              if (otherSeries) {
                other.setCrosshairPosition(NaN, param.time, otherSeries);
              }
            } else {
              other.clearCrosshairPosition();
            }
          } catch {}
        }
      });
      syncingRef.current = false;
    };
    chart.subscribeCrosshairMove(crosshairHandler);

    syncHandlersRef.current.set(id, { rangeHandler, crosshairHandler, detachPointer });
  }, [mode, refChartId, axisOf, applyDates]);

  const registerChart = useCallback((id: string, chart: IChartApi, _dataLength?: number) => {
    chartsMapRef.current.set(id, chart);
    if (debugKey) (window as any)[debugKey] = chartsMapRef.current; // debug hook (e2e range assertions)
    setupSync(id, chart);
    // After a short delay, sync this chart to the reference chart's time range
    // so charts with different data start points align on initial load.
    requestAnimationFrame(() => {
      const entries = Array.from(chartsMapRef.current.entries());
      if (entries.length < 2) return;
      const refEntry = entries.find(([eid]) => eid === refChartId) || entries[0];
      if (refEntry[0] === id) return; // Don't sync to self
      try {
        const refRange = refEntry[1].timeScale().getVisibleLogicalRange();
        if (!refRange) return;
        if (mode === "time") {
          const ra = axisOf(refEntry[0]), ca = axisOf(id);
          if (!ra || !ca) return;
          syncingRef.current = true;
          chart.timeScale().setVisibleLogicalRange({ from: msToLogical(ca, logicalToMs(ra, refRange.from)), to: msToLogical(ca, logicalToMs(ra, refRange.to)) } as any);
          syncingRef.current = false;
        } else {
          chart.timeScale().setVisibleLogicalRange(refRange);
        }
      } catch { syncingRef.current = false; }
    });
  }, [setupSync, refChartId, debugKey, mode, axisOf]);

  const unregisterChart = useCallback((id: string) => {
    const handlers = syncHandlersRef.current.get(id);
    const chart = chartsMapRef.current.get(id);
    if (handlers && chart) {
      try { chart.timeScale().unsubscribeVisibleLogicalRangeChange(handlers.rangeHandler); } catch {}
      try { chart.unsubscribeCrosshairMove(handlers.crosshairHandler); } catch {}
    }
    try { handlers?.detachPointer?.(); } catch {}
    syncHandlersRef.current.delete(id);
    chartsMapRef.current.delete(id);
    seriesMapRef.current.delete(id);
  }, []);

  const registerSeries = useCallback((id: string, series: ISeriesApi<any>) => {
    seriesMapRef.current.set(id, series);
  }, []);

  /** Range buttons (P3): show one window on every chart. `months` null = the whole history,
   *  "ytd" = since 1 Jan of the last data year. Counted back from the LAST DATA DATE, as on Charts.
   *  Returns false when no chart has data yet. */
  const applyRange = useCallback((months: number | "ytd" | null) => {
    let first = Infinity, last = -Infinity;
    chartsMapRef.current.forEach((_c, id) => {
      const ax = axisOf(id);
      if (!ax) return;
      first = Math.min(first, ax.t[0]);
      last = Math.max(last, ax.t[ax.t.length - 1]);
    });
    if (!Number.isFinite(first) || !Number.isFinite(last)) return false;
    const end = new Date(last);
    let from = first;
    if (months === "ytd") from = Date.UTC(end.getUTCFullYear(), 0, 1);
    else if (months != null) from = Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months, end.getUTCDate());
    from = Math.max(from, first);
    // Same right-hand room the charts open with (rightOffset 5 bars of the finest chart).
    let pad = Infinity;
    chartsMapRef.current.forEach((_c, id) => { const ax = axisOf(id); if (ax) pad = Math.min(pad, ax.bar * 5); });
    applyDates(from, last + (Number.isFinite(pad) ? pad : 0));
    return true;
  }, [axisOf, applyDates]);

  return { registerChart, unregisterChart, registerSeries, applyRange };
}

// ── Date ↔ bar-index mapping for the "time" sync ──
interface ChartAxis { t: number[]; bar: number }
/** Main-series times per chart INCLUDING whitespace (warm-up) bars, set by MiniChart. */
const chartAxisTimes = new WeakMap<IChartApi, unknown[]>();
try { (window as any).__pairChartAxis = chartAxisTimes; } catch {} // e2e hook (probe date checks)

function timeToMs(t: unknown): number {
  if (typeof t === "number") return t * 1000;
  if (typeof t === "string") {
    if (/^\d+$/.test(t)) return Number(t) * 1000;
    return Date.parse(t.length === 10 ? `${t}T00:00:00Z` : t);
  }
  if (t && typeof t === "object" && "year" in t) {
    const b = t as { year: number; month: number; day: number };
    return Date.UTC(b.year, b.month - 1, b.day);
  }
  return NaN;
}

/** The chart's time-scale points (ms) — the union of every series' bar times, which is what its
 *  logical indices count (the main series can start later, e.g. a z-score's warm-up) — plus its
 *  mean bar length over the last bars. */
function axisForChart(chart: IChartApi | undefined): ChartAxis | null {
  if (!chart) return null;
  const seen = new Set<number>();
  for (const tm of chartAxisTimes.get(chart) ?? []) { const ms = timeToMs(tm); if (Number.isFinite(ms)) seen.add(ms); }
  try {
    for (const pane of chart.panes()) for (const s of pane.getSeries()) {
      for (const r of s.data() as readonly { time: unknown }[]) { const ms = timeToMs(r.time); if (Number.isFinite(ms)) seen.add(ms); }
    }
  } catch { return null; }
  const t = [...seen].sort((a, b) => a - b);
  if (t.length < 2) return null;
  // Mean calendar length of the last bars (a daily bar averages ~1.45 days with weekends), so the
  // empty space past the last bar maps to the same dates on daily, weekly and monthly charts.
  const k = Math.min(60, t.length - 1);
  return { t, bar: Math.max(1, (t[t.length - 1] - t[t.length - 1 - k]) / k) };
}

function logicalToMs(ax: ChartAxis, l: number): number {
  const n = ax.t.length;
  if (l <= 0) return ax.t[0] + l * ax.bar;
  if (l >= n - 1) return ax.t[n - 1] + (l - (n - 1)) * ax.bar;
  const i = Math.floor(l);
  return ax.t[i] + (l - i) * (ax.t[i + 1] - ax.t[i]);
}

function msToLogical(ax: ChartAxis, ms: number): number {
  const t = ax.t, n = t.length;
  if (ms <= t[0]) return (ms - t[0]) / ax.bar;
  if (ms >= t[n - 1]) return n - 1 + (ms - t[n - 1]) / ax.bar;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (t[mid] <= ms) lo = mid; else hi = mid; }
  return lo + (ms - t[lo]) / Math.max(1, t[hi] - t[lo]);
}

const CHART_OPTIONS = {
  layout: {
    background: { type: ColorType.Solid as const, color: "transparent" },
    textColor: "#7a8a9e",
    fontSize: 10,
    fontFamily: "'JetBrains Mono', monospace",
  },
  grid: {
    vertLines: { color: "rgba(255,255,255,0.04)" },
    horzLines: { color: "rgba(255,255,255,0.04)" },
  },
  crosshair: { mode: CrosshairMode.Normal },
  rightPriceScale: { borderColor: "rgba(255,255,255,0.1)", minimumWidth: 80 },
  timeScale: {
    borderColor: "rgba(255,255,255,0.1)",
    timeVisible: false,
    // Match the Charts tab (ChartPane) so zoom/scroll feel identical: a little
    // right padding, a sane default bar spacing, and a min spacing that caps how
    // far a wheel-zoom can zoom in.
    rightOffset: 5,
    barSpacing: 3,
    // 0.05 like Charts (lib/chartView PANE_TIME_SCALE): at 1 px/bar fitContent()
    // and wheel zoom-out stopped at ~chart-width bars (docs/pair-rank-chart-plan.md P2).
    minBarSpacing: 0.05,
  },
  // Same interaction model as the Charts tab (ChartPane): wheel zooms
  // (cursor-anchored) without scrolling sideways; pan via click-drag.
  handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
  handleScale: { mouseWheel: true, pinch: true },
};

export interface DataPoint {
  time: string;
  value: number;
}

// ── Hidden sub-panes restore chips (Pairs family) — rendered into the
// canonical IndicatorsPanel via its extraSections slot. Exported for the
// Pair Ratios detail view, which mounts the same panel.
export function PairsHiddenSubPanes({
  ind,
  onChange,
}: {
  ind: ActiveIndicators;
  onChange: (i: ActiveIndicators) => void;
}) {
  if (!(ind.hiddenSubCharts?.length)) return null;
  return (
    <div className="border-t border-border pt-3 space-y-1.5">
      <p className="text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Hidden Sub-Panes</p>
      <div className="flex flex-wrap gap-1">
        {ind.hiddenSubCharts!.map((t) => (
          <button
            key={t}
            className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground hover:border-primary/50"
            onClick={() => {
              const rest = ind.hiddenSubCharts!.filter((x) => x !== t);
              onChange({ ...ind, hiddenSubCharts: rest.length ? rest : undefined });
            }}
            title="Show this sub-pane again"
            data-testid={`pairs-unhide-sub-${t}`}
          >
            <Eye className="w-3 h-3" /> {pairsSubChartLabel(t, ind)}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Which indicators get their own sub-pane (oscillators/separate-scale) ──
// Registry-driven sub-pane indicators (ADX, CCI, Aroon, …) are encoded as
// "reg:<id>" so one component handles both the bespoke and registry kinds.
// Pane keys: bare ids for the legacy instance group ("rsi", "reg:adx"), or
// instance-group keys ("rsi#i2", "reg:adx#i2") — see lib/indicatorInstances.
type PairsSubChartType =
  | "rsi" | "macd" | "ha" | "roc" | "stochastic" | "atr" | "obv"
  | `${"rsi" | "macd" | "roc" | "stochastic" | "atr" | "obv"}#${string}`
  | `reg:${string}` | `ovl:${string}`;

const SUB_CHART_HEIGHT = 80;

// Stable empty fallback — a fresh [] per render would defeat the sub-chart
// effect's dependency check and recreate charts constantly.
const EMPTY_PAIR_INSTANCES: IndicatorInstance[] = [];

// Pairs plots are line series (ratio/z-score/price); registry indicators take
// OHLC bars, so synthesize flat bars (o=h=l=c) — the same degradation the
// bespoke ATR/Stochastic/HA on this page already use for line data.
function lineToBars(data: DataPoint[]): OhlcBar[] {
  return data.map((d) => ({ time: d.time, open: d.value, high: d.value, low: d.value, close: d.value }));
}

// Adaptive precision for the in-plot crosshair readout (ratios can be ~0.07,
// prices ~300, z-scores ~1.5 — one fixed precision misreads at least one).
function fmtReadoutVal(v: number): string {
  const a = Math.abs(v);
  if (a >= 1000) return v.toFixed(0);
  if (a >= 100) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  return v.toFixed(4);
}

// Distinct-but-related color for the idx-th line of one indicator — local
// copy of ChartPane's shadeHex (not exported there).
function shadePairs(color: string, idx: number): string {
  if (idx === 0 || !/^#[0-9a-f]{6}$/i.test(color)) return color;
  const v = parseInt(color.slice(1), 16);
  let r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
  const step = Math.ceil(idx / 2);
  const a = Math.min(0.55, 0.3 * step);
  const t = idx % 2 === 1 ? 255 : 0; // odd instances lighter, even darker
  r = Math.round(r + (t - r) * a);
  g = Math.round(g + (t - g) * a);
  b = Math.round(b + (t - b) * a);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

// Strip the Pairs "reg:" pane prefix, leaving a Charts-style sub-chart key
// ("adx", "adx#i2", "rsi#i2") for parseSubChartKey/overlay-source matching.
function stripReg(t: string): string {
  return t.startsWith("reg:") ? t.slice(4) : t;
}

// Human label for a sub-pane type — shared by the sub-pane chip and the
// panel's "Hidden Sub-Panes" restore row. Instance panes ("rsi#i2",
// "reg:adx#i2") label by their instance ("RSI 14W") so twins read apart.
function pairsSubChartLabel(type: string, indicators: ActiveIndicators): string {
  if (type.startsWith("ovl:")) {
    const o = (indicators.indicatorOverlays ?? []).find((x) => `ovl:${x.id}` === type);
    return o ? overlayPaneLabel(o, indicators.indicatorOverlays) : type;
  }
  const { baseId, group } = parseSubChartKey(stripReg(type));
  const insts = getInstances(indicators, baseId).filter((i) => effGroup(i) === group);
  if (insts.length === 1) return instanceLabel(baseId, insts[0]);
  return baseId === "rsi" ? "RSI" : baseId === "macd" ? "MACD" : baseId === "ha" ? "Heikin-Ashi"
    : baseId === "atr" ? "ATR" : baseId === "roc" ? "ROC" : baseId === "stochastic" ? "Stochastic" : baseId === "obv" ? "OBV"
    : (getIndicatorDef(baseId)?.label ?? baseId);
}

// One sub-pane per instance GROUP of each indicator (see indicatorInstances).
// Untouched legacy state derives one LEGACY_GROUP per indicator whose subKey
// is the bare id ("rsi", "reg:adx"), so saved hiddenSubCharts/subHeights/
// overlay-source keys keep matching byte-identically.
type PairsSubPaneDesc = { subKey: PairsSubChartType; baseId: string; instances: IndicatorInstance[] };

function getActiveSubPanes(indicators: ActiveIndicators): PairsSubPaneDesc[] {
  const out: PairsSubPaneDesc[] = [];
  const pushGroups = (baseId: string, prefix = "") => {
    for (const g of paneGroups(indicators, baseId)) {
      out.push({
        subKey: `${prefix}${subChartKeyFor(baseId, g.group)}` as PairsSubChartType,
        baseId,
        instances: g.instances,
      });
    }
  };
  pushGroups("rsi");
  pushGroups("macd");
  // HA is now rendered as an overlay inside MiniChart, not as a sub-pane
  pushGroups("roc");
  pushGroups("stochastic");
  pushGroups("atr");
  pushGroups("obv");
  for (const def of ALL_REGISTRY_INDICATORS) {
    if (def.renderTarget === "pane") pushGroups(def.id, "reg:");
  }
  // User-chosen vertical order (header up/down arrows): listed keys first,
  // unlisted keep natural order after them — sorted BEFORE the ovl interleave
  // so overlay panes stay glued to their source (Charts parity).
  const order = indicators.subPaneOrder;
  if (order?.length) {
    const natural = out.map((d) => d.subKey as string);
    out.sort((a, b) => {
      const ia = order.indexOf(a.subKey as string);
      const ib = order.indexOf(b.subKey as string);
      const ra = ia < 0 ? order.length + natural.indexOf(a.subKey as string) : ia;
      const rb = ib < 0 ? order.length + natural.indexOf(b.subKey as string) : ib;
      return ra - rb;
    });
  }
  // Derived overlay panes (MACD/RSI/ROC/Autocorr ON another indicator) slot
  // in right after their source pane — same as the Charts tab. Overlay
  // sources are Charts-style subKeys ("adx", "rsi#i2"); Pairs pane ids carry
  // the "reg:" prefix, so match on the stripped key.
  const paneOvls = (indicators.indicatorOverlays ?? []).filter((o) => PANE_OVERLAY_TYPES.has(o.type));
  if (paneOvls.length > 0) {
    const interleaved: PairsSubPaneDesc[] = [];
    // Chained overlays (source "ovl:<id>") slot in under their source overlay.
    const pushOverlaysOf = (key: string, depth: number) => {
      if (depth > 3) return;
      for (const o of paneOvls) {
        if (o.source !== key) continue;
        interleaved.push({ subKey: `ovl:${o.id}`, baseId: "", instances: [] });
        pushOverlaysOf(`ovl:${o.id}`, depth + 1);
      }
    };
    for (const d of out) {
      interleaved.push(d);
      pushOverlaysOf(stripReg(d.subKey), 1);
    }
    return interleaved;
  }
  return out;
}

// ── Sub-chart for oscillators rendered below the main Pairs MiniChart ──
function PairsSubIndicatorChart({
  type,
  indKey = "",
  instances = EMPTY_PAIR_INSTANCES,
  freqSources,
  closeData,
  axisTimes,
  activeIndicators,
  parentChart,
  parentSeries,
  overlayDef,
  sourceData,
  sourceLineLabel,
  onPrimaryData,
  transformSetting,
  onTransformSetting,
  isMaximized,
  onToggleMaximize,
  onHide,
  onClose,
  onReorder,
  height,
  onResizeStart,
  lookbackEntries,
}: {
  type: PairsSubChartType;
  /** Hover lookback-window lines drawn on THIS sub-chart (mirror of the
   *  pane's indicator windows — ActiveIndicators.lookbackMirror). */
  lookbackEntries?: LookbackEntry[];
  /** Base indicator id this pane renders ("rsi", registry id) — `type` is
   *  the pane KEY ("rsi", "rsi#i2", "reg:adx#i2"). Empty for "ovl:" panes. */
  indKey?: string;
  /** The indicator instances rendered in THIS pane group — one line-set per
   *  instance (own params + compute frequency). */
  instances?: IndicatorInstance[];
  /** Shared per-frequency resample cache (one weekly/monthly resample per
   *  pane, reused by every instance). */
  freqSources?: FreqSourceCache;
  closeData: DataPoint[];
  /** Full parent axis (incl. whitespace warm-up bars) for the spacer series;
   *  defaults to closeData's times. */
  axisTimes?: string[];
  activeIndicators: ActiveIndicators;
  parentChart: IChartApi | null;
  parentSeries: ISeriesApi<any> | null;
  /** Set when type = "ovl:<id>": renders the overlay (MACD/RSI/ROC/Autocorr)
   *  computed ON `sourceData` — the source sub-pane's displayed series. */
  overlayDef?: IndicatorOverlay | null;
  sourceData?: DataPoint[];
  /** Label of the source line when the source has several ("ADX", "+DI"). */
  sourceLineLabel?: string;
  /** Non-ovl panes publish their first plotted series AND every output line
   *  (keyed by plain source id — "rsi", "adx") so derived panes compute from
   *  what's displayed (lib/indicatorLines). */
  onPrimaryData?: (type: string, data: PublishedSource) => void;
  /** Saved header transform (ActiveIndicators.subTransforms[type]). */
  transformSetting?: SubTransformSetting;
  /** Persist a header transform change; omitted = local, unsaved state. */
  onTransformSetting?: (s: SubTransformSetting) => void;
  /** Charts-tab pane parity: expand to fill the plot, hide (keep state),
   *  close (turn the indicator off), and drag-resize the top border. */
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  onHide?: () => void;
  onClose?: () => void;
  /** Move this subplot up (-1) / down (+1) in the stack (header arrows). */
  onReorder?: (dir: -1 | 1) => void;
  height?: number;
  onResizeStart?: (defaultH: number, e: ReactMouseEvent) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const syncingRef = useRef(false);
  const { colors: IC } = useIndicatorColors();
  const gridColor = useGridColor("rgba(255,255,255,0.03)");
  const [chrome] = useChartChrome();
  // Header Raw / Z / % / SymLog toggle (same control as the main panes).
  const [localTransform, setLocalTransform] = useState<SubTransformSetting>({ t: "raw", w: 0 });
  const txSetting = onTransformSetting ? (transformSetting ?? { t: "raw" as DataTransform, w: 0 }) : localTransform;
  const subTransform = txSetting.t;
  const subTransformWindow = txSetting.w;
  const setTx = (s: SubTransformSetting) => (onTransformSetting ? onTransformSetting(s) : setLocalTransform(s));
  // In-plot crosshair readout for this sub-pane (fires for both direct hover
  // and the parent chart's synced crosshair).
  const [hoverReadout, setHoverReadout] = useState<{
    time: string;
    items: { label: string; value: number; color: string }[];
  } | null>(null);
  const engineRev = useChartsEngineRev(); // draws again once the indicator engine is on
  const alertRev = useAlertStoreRev(activeIndicators); // and when the server answers for a line the Alert store draws

  useEffect(() => {
    const el = containerRef.current;
    if (!el || closeData.length === 0) return;

    if (chartRef.current) {
      try { chartRef.current.remove(); } catch {}
      chartRef.current = null;
    }

    const rect = el.getBoundingClientRect();
    const chart = createThemedChart(el, {
      width: rect.width || 300,
      height: rect.height || SUB_CHART_HEIGHT,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#7a8a9e",
        fontSize: 10,
        fontFamily: "'JetBrains Mono', 'SF Mono', monospace",
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "rgba(255,255,255,0.06)", minimumWidth: 80 },
      timeScale: { borderColor: "rgba(255,255,255,0.06)", visible: false },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { mouseWheel: true, pinch: true },
    });
    chartRef.current = chart;
    // Verification hook — same Set ChartPane's sub-charts use, so headless
    // probes can read sub-pane series state (titles, label visibility).
    try { (((window as any).__subCharts ||= new Set()) as Set<unknown>).add(chart); } catch {}

    // Record every series created so the global Labels/Px-line preference can
    // be applied at the end without touching each addSeries site.
    const createdSeries: ISeriesApi<any>[] = [];
    // series whose instance hides its label — the "hover" labels mode skips them
    const labelsOffSeries = new Set<ISeriesApi<any>>();
    {
      const origAdd = chart.addSeries.bind(chart);
      (chart as any).addSeries = (...args: unknown[]) => {
        const s = (origAdd as any)(...args);
        createdSeries.push(s);
        return s;
      };
    }

    let firstSeries: ISeriesApi<any> | null = null;
    // Every output series of a multi-line source (MACD, Stoch, registry
    // defs), in draw order — published so overlays can pick a line.
    const drawnSeries: any[] = [];
    // Per-instance labels/px-line overrides, applied AT CREATION — the global
    // pass at the end of this effect only ever turns chrome OFF, so a hidden
    // instance stays hidden; re-enabling rebuilds the chart (instances is in
    // the effect deps). Charts-tab parity (see ChartPane applyInstChrome).
    const applyInstChrome = (sr: ISeriesApi<any>, inst: IndicatorInstance) => {
      if (inst.labelsOff) { labelsOffSeries.add(sr); setSeriesAxisLabels(sr, false); }
      // written straight onto the series so the hover-mode "restore" lands back on off
      if (inst.priceLineOff) { try { sr.applyOptions({ priceLineVisible: false }); } catch {} }
    };

    // Invisible spacer spanning the parent's FULL axis: indicator series are
    // trimmed by their warmup, so without it the sub-chart's axis is shorter
    // than the parent's — the old TIME-range sync then clamped to the sub's
    // extent and echoed back, yanking the parent while dragging (pan felt
    // dead once any sub-pane was visible). Identical axes also make the
    // logical-range sync below exact.
    try {
      const spacer = chart.addSeries(LineSeries, {
        visible: false,
        lastValueVisible: false,
        priceLineVisible: false,
        crosshairMarkerVisible: false,
        autoscaleInfoProvider: () => null,
      });
      spacer.setData((axisTimes ?? closeData.map((d) => String(d.time))).map((t) => ({ time: t as Time })));
    } catch {}

    // ── Derived overlay pane: MACD/RSI/ROC/Autocorr ON another indicator
    // (type = "ovl:<id>") — same treatment as the Charts tab.
    if (type.startsWith("ovl:") && overlayDef) {
      const o = overlayDef;
      const src = (sourceData ?? []).filter((d) => Number.isFinite(d.value));
      if (src.length > 5) {
        const srcName = sourceLabelOf(o.source, activeIndicators.indicatorOverlays);
        const srcLabel = sourceLineLabel ? `${srcName} · ${sourceLineLabel}` : srcName;
        const addL = (data: { time: any; value: number }[], title: string, color: string, opts: Record<string, unknown> = {}) => {
          if (!data?.length) return null;
          const s = chart.addSeries(LineSeries, { color, lineWidth: 1, title, priceLineVisible: false, ...opts });
          s.setData(data.map((d) => ({ time: d.time as Time, value: d.value })));
          if (!firstSeries && title) firstSeries = s;
          if (title) drawnSeries.push(s); // publishable for chained overlays
          return s;
        };
        const dotted = (pts: { time: any; value: number }[], color = "rgba(255,255,255,0.15)") =>
          addL(pts, "", color, { lineStyle: LineStyle.Dotted, crosshairMarkerVisible: false, lastValueVisible: false });
        const refSpan = (data: { time: any; value: number }[], lvl: number, color?: string) => {
          if (data.length >= 2) dotted([{ time: data[0].time, value: lvl }, { time: data[data.length - 1].time, value: lvl }], color);
        };
        try {
          if (o.type === "macd") {
            const mc = computeMACD(src, o.period, o.slow ?? 26, o.signal ?? 9);
            if (mc.histogram.length > 0) {
              const hist = chart.addSeries(HistogramSeries, { title: "", base: 0, lastValueVisible: false, priceLineVisible: false });
              hist.setData(mc.histogram.map((d) => ({
                time: d.time as Time, value: d.value,
                color: d.value >= 0 ? (IC as any).macd_histogram_pos ?? "#22c55e" : (IC as any).macd_histogram_neg ?? "#ef4444",
              })));
            }
            addL(mc.macdLine, `MACD on ${srcLabel}`, IC.macd_line);
            addL(mc.signalLine, "Signal", IC.macd_signal, { crosshairMarkerVisible: false });
            refSpan(mc.macdLine, 0);
          } else if (o.type === "rsi") {
            const rs = computeRSI(src, o.period);
            addL(rs, `RSI${o.period} on ${srcLabel}`, IC.rsi_line);
            refSpan(rs, 70, IC.rsi_overbought);
            refSpan(rs, 30, IC.rsi_oversold);
          } else if (o.type === "roc") {
            const rc = computeROC(src, o.period);
            addL(rc, `ROC${o.period} on ${srcLabel}`, IC.roc);
            refSpan(rc, 0);
          } else if (o.type === "autocorr") {
            const lag = Math.max(1, o.lag ?? 1);
            const ac = rollingAutocorrOfSeries(src, lag, o.period);
            addL(ac, `AC(lag ${lag}, w${o.period}) on ${srcLabel}`, (IC as any).autocorr_line ?? "#e879f9");
            const th = 1.96 / Math.sqrt(Math.max(1, o.period - lag));
            refSpan(ac, 0);
            refSpan(ac, th);
            refSpan(ac, -th);
          } else if (o.type === "zscore") {
            const z = rollingZScoreOfSeries(src, o.period);
            addL(z, `Z ${o.period} on ${srcLabel}`, (IC as any).zscore_line ?? "#38bdf8");
            refSpan(z, 0);
            refSpan(z, 2, (IC as any).zscore_ref);
            refSpan(z, -2, (IC as any).zscore_ref);
          } else if (o.type === "pctrank") {
            const pr = rollingPercentileOfSeries(src, o.period);
            addL(pr, `PctRank ${o.period} on ${srcLabel}`, (IC as any).pctrank_line ?? "#fbbf24");
            refSpan(pr, 50);
            refSpan(pr, 90, (IC as any).pctrank_ref);
            refSpan(pr, 10, (IC as any).pctrank_ref);
          } else if (isRegOverlayType(o.type)) {
            // Any registry sub-pane indicator ON this line (Charts parity).
            const def = regOverlayDef(o.type);
            if (def?.renderPane) {
              def.renderPane(
                {
                  chart,
                  colors: IC as unknown as Record<string, string>,
                  baseLabel: ` on ${srcLabel}${regOverlayTag(def)}`,
                  register: (s, lineKey) => {
                    if (lineKey) tagLine(s, lineKey, def.outputs?.find((x) => x.key === lineKey)?.label);
                    drawnSeries.push(s);
                    if (!firstSeries) firstSeries = s;
                  },
                  refLine: (lvl, color, first, last) => { dotted([{ time: first, value: lvl }, { time: last, value: lvl }], color); },
                },
                lineBars(src) as any,
                regOverlayParams(def, o.params),
              );
            }
          }
          chart.timeScale().fitContent();
        } catch {}
      }
    }

    // RSI — one line per INSTANCE (period × own compute frequency, so RSI 14
    // daily and RSI 14 weekly coexist; same instance loop as the Charts tab).
    if (indKey === "rsi" && instances.length > 0) {
      let refDrawn = false;
      let lineIdx = 0;
      for (const inst of instances) {
        const eff = effectiveFreq(undefined, inst);
        const rsiInput = eff && freqSources ? (freqSources.close(eff) as DataPoint[]) : closeData;
        for (const p of indicatorPeriods(inst.params.period as number | number[] | undefined)) {
          const rsiData = computeRSI(rsiInput, p);
          if (rsiData.length === 0) continue;
          const rsiLine = chart.addSeries(LineSeries, {
            color: shadePairs(IC.rsi_line, lineIdx), lineWidth: 1,
            title: `RSI ${p}${freqSuffix(eff)}`,
          });
          rsiLine.setData(rsiData.map(d => ({ time: d.time as Time, value: d.value })));
          applyInstChrome(rsiLine, inst);
          if (!firstSeries) firstSeries = rsiLine;
          if (!refDrawn) {
            refDrawn = true;
            const first = rsiData[0].time as Time;
            const last = rsiData[rsiData.length - 1].time as Time;
            for (const [level, clr] of [[70, IC.rsi_overbought], [30, IC.rsi_oversold]] as [number, string][]) {
              const ref = chart.addSeries(LineSeries, {
                color: clr, lineWidth: 1, lineStyle: LineStyle.Dotted, title: "", crosshairMarkerVisible: false,
              });
              ref.setData([{ time: first, value: level }, { time: last, value: level }]);
            }
          }
          chart.timeScale().fitContent();
          lineIdx++;
        }
      }
    }

    // MACD — one per instance (own fast/slow/signal + freq). Histogram only
    // for the FIRST instance of a merged pane; extras get shaded line pairs.
    if (indKey === "macd" && instances.length > 0) {
      let zeroSpan: { time: Time; value: number }[] = [];
      instances.forEach((inst, ii) => {
        const eff = effectiveFreq(undefined, inst);
        const input = eff && freqSources ? (freqSources.close(eff) as DataPoint[]) : closeData;
        const fast = typeof inst.params.fast === "number" ? inst.params.fast : 12;
        const slow = typeof inst.params.slow === "number" ? inst.params.slow : 26;
        const signal = typeof inst.params.signal === "number" ? inst.params.signal : 9;
        const macd = computeMACD(input, fast, slow, signal);
        if (macd.macdLine.length === 0) return;
        // Histogram first so the lines draw on top of the bars.
        if (ii === 0 && macd.histogram.length > 0) {
          const hist = chart.addSeries(HistogramSeries, {
            title: "", base: 0, lastValueVisible: false, priceLineVisible: false,
          });
          hist.setData(macd.histogram.map((d) => ({
            time: d.time as Time,
            value: d.value,
            color: d.value >= 0 ? (IC as any).macd_histogram_pos ?? "#22c55e" : (IC as any).macd_histogram_neg ?? "#ef4444",
          })));
          tagLine(hist, "hist", "Histogram");
          drawnSeries.push(hist);
        }
        const sfx = freqSuffix(eff);
        const ml = chart.addSeries(LineSeries, {
          color: shadePairs(IC.macd_line, ii), lineWidth: 1, title: sfx ? `MACD ${sfx}` : "MACD",
        });
        ml.setData(macd.macdLine.map(d => ({ time: d.time as Time, value: d.value })));
        tagLine(ml, `${instLinePrefix(ii, inst.iid)}macd`, "MACD");
        drawnSeries.push(ml);
        applyInstChrome(ml, inst);
        if (!firstSeries) firstSeries = ml;
        const sl = chart.addSeries(LineSeries, {
          color: shadePairs(IC.macd_signal, ii), lineWidth: 1, title: sfx ? `Signal ${sfx}` : "Signal", crosshairMarkerVisible: false,
        });
        sl.setData(macd.signalLine.map(d => ({ time: d.time as Time, value: d.value })));
        tagLine(sl, `${instLinePrefix(ii, inst.iid)}signal`, "Signal");
        drawnSeries.push(sl);
        applyInstChrome(sl, inst);
        if (!zeroSpan.length) zeroSpan = macd.macdLine as { time: Time; value: number }[];
      });
      if (zeroSpan.length >= 2) {
        const zl = chart.addSeries(LineSeries, {
          color: "rgba(255,255,255,0.15)", lineWidth: 1, lineStyle: LineStyle.Dotted, title: "", crosshairMarkerVisible: false,
        });
        zl.setData([
          { time: zeroSpan[0].time as Time, value: 0 },
          { time: zeroSpan[zeroSpan.length - 1].time as Time, value: 0 },
        ]);
      }
      if (zeroSpan.length > 0) chart.timeScale().fitContent();
    }

    // Heikin-Ashi
    if (type === "ha" && activeIndicators.heikinAshi) {
      const haSmoothing: HASmoothConfig | undefined =
        typeof activeIndicators.heikinAshi === "object" ? activeIndicators.heikinAshi : undefined;
      const haCandles = computeHeikinAshi(closeData, haSmoothing);
      if (haCandles.length > 0) {
        const haSeries = chart.addSeries(CandlestickSeries, {
          upColor: IC.ha_up,
          downColor: IC.ha_down,
          borderUpColor: IC.ha_up,
          borderDownColor: IC.ha_down,
          wickUpColor: IC.ha_up,
          wickDownColor: IC.ha_down,
          title: "HA",
        });
        haSeries.setData(
          haCandles.map(c => ({ time: c.time as Time, open: c.open, high: c.high, low: c.low, close: c.close }))
        );
        firstSeries = haSeries;
        chart.timeScale().fitContent();
      }
    }

    // ROC — one line per instance (period × own compute frequency)
    if (indKey === "roc" && instances.length > 0) {
      let zeroDrawn = false;
      let rocIdx = 0;
      for (const inst of instances) {
        const eff = effectiveFreq(undefined, inst);
        const input = eff && freqSources ? (freqSources.close(eff) as DataPoint[]) : closeData;
        for (const p of indicatorPeriods(inst.params.period as number | number[] | undefined)) {
          const rocData = computeROC(input, p);
          if (rocData.length === 0) continue;
          const rocLine = chart.addSeries(LineSeries, {
            color: shadePairs(IC.roc, rocIdx), lineWidth: 1, title: `ROC ${p}${freqSuffix(eff)}`,
          });
          rocLine.setData(rocData.map(d => ({ time: d.time as Time, value: d.value })));
          applyInstChrome(rocLine, inst);
          if (!firstSeries) firstSeries = rocLine;
          if (!zeroDrawn && rocData.length >= 2) {
            zeroDrawn = true;
            const zl = chart.addSeries(LineSeries, {
              color: "rgba(255,255,255,0.15)", lineWidth: 1, lineStyle: LineStyle.Dotted, title: "", crosshairMarkerVisible: false,
            });
            zl.setData([
              { time: rocData[0].time as Time, value: 0 },
              { time: rocData[rocData.length - 1].time as Time, value: 0 },
            ]);
          }
          chart.timeScale().fitContent();
          rocIdx++;
        }
      }
    }

    // Stochastic — one %K/%D pair per instance
    if (indKey === "stochastic" && instances.length > 0) {
      let refSpan: { time: Time; value: number }[] = [];
      instances.forEach((inst, ii) => {
        const eff = effectiveFreq(undefined, inst);
        const input = eff && freqSources ? (freqSources.close(eff) as DataPoint[]) : closeData;
        const kPeriod = typeof inst.params.kPeriod === "number" ? inst.params.kPeriod : 14;
        const dPeriod = typeof inst.params.dPeriod === "number" ? inst.params.dPeriod : 3;
        const stoch = computeStochastic(input, kPeriod, dPeriod);
        if (stoch.k.length === 0) return;
        const sfx = freqSuffix(eff);
        const kLine = chart.addSeries(LineSeries, {
          color: shadePairs(IC.stoch_k, ii), lineWidth: 1, title: `%K(${kPeriod})${sfx}`,
        });
        kLine.setData(stoch.k.map(d => ({ time: d.time as Time, value: d.value })));
        tagLine(kLine, `${instLinePrefix(ii, inst.iid)}k`, "%K");
        drawnSeries.push(kLine);
        applyInstChrome(kLine, inst);
        if (!firstSeries) firstSeries = kLine;
        if (stoch.d.length > 0) {
          const dLine = chart.addSeries(LineSeries, {
            color: shadePairs(IC.stoch_d, ii), lineWidth: 1, title: `%D(${dPeriod})${sfx}`, crosshairMarkerVisible: false,
          });
          dLine.setData(stoch.d.map(d => ({ time: d.time as Time, value: d.value })));
          tagLine(dLine, `${instLinePrefix(ii, inst.iid)}d`, "%D");
          drawnSeries.push(dLine);
          applyInstChrome(dLine, inst);
        }
        if (!refSpan.length) refSpan = stoch.k as { time: Time; value: number }[];
      });
      if (refSpan.length > 0) {
        const first = refSpan[0].time as Time;
        const last = refSpan[refSpan.length - 1].time as Time;
        for (const [level, clr] of [[80, IC.stoch_overbought], [20, IC.stoch_oversold]] as [number, string][]) {
          const ref = chart.addSeries(LineSeries, {
            color: clr, lineWidth: 1, lineStyle: LineStyle.Dotted, title: "", crosshairMarkerVisible: false,
          });
          ref.setData([{ time: first, value: level }, { time: last, value: level }]);
        }
        chart.timeScale().fitContent();
      }
    }

    // ATR — one line per instance (period × own compute frequency)
    if (indKey === "atr" && instances.length > 0) {
      let atrIdx = 0;
      for (const inst of instances) {
        const eff = effectiveFreq(undefined, inst);
        const input = eff && freqSources ? (freqSources.close(eff) as DataPoint[]) : closeData;
        for (const p of indicatorPeriods(inst.params.period as number | number[] | undefined)) {
          const atrData = computeATR(input, p);
          if (atrData.length === 0) continue;
          const atrLine = chart.addSeries(LineSeries, {
            color: shadePairs(IC.atr, atrIdx), lineWidth: 1, title: `ATR ${p}${freqSuffix(eff)}`,
          });
          atrLine.setData(atrData.map(d => ({ time: d.time as Time, value: d.value })));
          applyInstChrome(atrLine, inst);
          if (!firstSeries) firstSeries = atrLine;
          chart.timeScale().fitContent();
          atrIdx++;
        }
      }
    }

    // OBV — parameterless; instances differ only by compute frequency
    if (indKey === "obv" && instances.length > 0) {
      instances.forEach((inst, ii) => {
        const eff = effectiveFreq(undefined, inst);
        const input = eff && freqSources ? (freqSources.close(eff) as DataPoint[]) : closeData;
        const obvData = computeOBV(input);
        if (obvData.length === 0) return;
        const sfx = freqSuffix(eff);
        const obvLine = chart.addSeries(LineSeries, {
          color: shadePairs(IC.obv, ii), lineWidth: 1, title: sfx ? `OBV ${sfx}` : "OBV",
        });
        obvLine.setData(obvData.map(d => ({ time: d.time as Time, value: d.value })));
        applyInstChrome(obvLine, inst);
        if (!firstSeries) firstSeries = obvLine;
        chart.timeScale().fitContent();
      });
    }

    // Registry-driven sub-pane indicators (ADX, CCI, Williams %R, Aroon, Slow
    // Stoch, …) — one render per INSTANCE (own params + compute frequency);
    // extras get shaded colors and skip the reference lines.
    if (type.startsWith("reg:")) {
      const def = getIndicatorDef(indKey || stripReg(type));
      if (def?.renderPane && instances.length > 0) {
        // Resample the flat bars once per frequency (weekly high = max close
        // over the week — matches the pre-instance behavior exactly).
        const regBarsCache: Partial<Record<"weekly" | "monthly", OhlcBar[]>> = {};
        const baseBars = lineToBars(closeData);
        let drewAny = false;
        let lineIdx = 0; // shading index across instances AND multi-param values
        instances.forEach((inst, instIdx) => {
          const f = inst.freq === "weekly" || inst.freq === "monthly" ? inst.freq : undefined;
          const bars = f ? (regBarsCache[f] ??= resampleIndicatorBars(baseBars, f)) : baseBars;
          if (!bars.length) return;
          const regSt: RegistryIndicatorState = { enabled: true, params: inst.params };
          const params = resolveParams(def, regSt);
          // Multi-instance param (e.g. autocorr lag list) still renders once
          // per value WITHIN this instance.
          const instValues: (number | null)[] = def.multiInstanceParam
            ? resolveParamList(def, regSt, undefined, def.multiInstanceParam)
            : [null];
          const instLabel2 = f ? freqSuffix(f) : "";
          instValues.forEach((iv) => {
            const p2 = iv === null ? params : { ...params, [def.multiInstanceParam!]: iv };
            const lineKey = def.colorKeys[0];
            const colors =
              lineIdx === 0
                ? (IC as unknown as Record<string, string>)
                : { ...(IC as unknown as Record<string, string>), [lineKey]: shadePairs((IC as unknown as Record<string, string>)[lineKey], lineIdx) };
            def.renderPane!(
              {
                chart,
                colors,
                baseLabel: instLabel2,
                register: (s, lineKey) => {
                  if (lineKey) {
                    const vpre = iv !== null && iv !== instValues[0] ? `${iv}:` : "";
                    tagLine(s, `${instLinePrefix(instIdx, inst.iid)}${vpre}${lineKey}`, def.outputs?.find((o) => o.key === lineKey)?.label);
                  }
                  drawnSeries.push(s);
                  applyInstChrome(s, inst);
                  if (!firstSeries) firstSeries = s;
                },
                refLine: instIdx === 0 && iv === instValues[0]
                  ? (level, color, first, last) => {
                      const rl = chart.addSeries(LineSeries, {
                        color, lineWidth: 1, lineStyle: LineStyle.Dotted, title: "",
                        crosshairMarkerVisible: false, lastValueVisible: false, priceLineVisible: false,
                      });
                      rl.setData([{ time: first as Time, value: level }, { time: last as Time, value: level }]);
                    }
                  : () => {},
              },
              bars,
              p2,
            );
            drewAny = true;
            lineIdx++;
          });
        });
        if (drewAny) chart.timeScale().fitContent();
      }
    }

    // ── Same-domain indicator-on-indicator overlays (EMA of RSI, Bollinger
    // on RSI, StochRSI, …) draw on the source sub-pane; MACD/RSI/ROC/Autocorr
    // get their own pane via the "ovl:" branch above (same as the Charts tab).
    {
      const srcId = type.startsWith("reg:") ? type.slice(4) : type;
      const inPaneOverlays = (activeIndicators.indicatorOverlays ?? []).filter(
        (o) => o.source === srcId && !PANE_OVERLAY_TYPES.has(o.type),
      );
      if (inPaneOverlays.length > 0 && firstSeries) {
        {
          const OVERLAY_PALETTE = ["#38bdf8", "#f472b6", "#facc15", "#4ade80", "#c084fc", "#fb923c"];
          const own: PublishedSource = { first: seriesPoints(firstSeries), lines: collectLines(drawnSeries) };
          inPaneOverlays.forEach((o, oi) => {
            const pick = pickSourceLine(own, o.sourceLine);
            const srcData = (pick?.data ?? []) as { time: Time; value: number }[];
            if (srcData.length <= 5) return;
            const srcLabel = own.lines.length > 1 && pick?.label ? `${subChartSourceLabel(srcId)} · ${pick.label}` : subChartSourceLabel(srcId);
            const color = OVERLAY_PALETTE[oi % OVERLAY_PALETTE.length];
            const addLine = (data: { time: any; value: number }[], title: string, opts: Record<string, unknown> = {}) => {
              if (!data?.length) return null;
              const s = chart.addSeries(LineSeries, {
                color, lineWidth: 1, title, priceLineVisible: false, lastValueVisible: false, ...opts,
              });
              s.setData(data);
              return s;
            };
            try {
              if (o.type === "bollinger") {
                const bb = computeBollingerBands(srcData as any, o.period, o.mult ?? 2);
                addLine(bb.basis, `BB${o.period} on ${srcLabel}`);
                addLine(bb.upper, "", { lineStyle: LineStyle.Dotted });
                addLine(bb.lower, "", { lineStyle: LineStyle.Dotted });
              } else if (o.type === "meanband") {
                const rb = computeRollingMeanBands(srcData as any, o.period);
                addLine(rb.mean, `Mean${o.period} on ${srcLabel}`, { lineStyle: LineStyle.LargeDashed });
                const maxMult = o.mult ?? 2;
                for (const b of rb.bands) {
                  if (Math.abs(b.mult) <= maxMult) addLine(b.data, "", { lineStyle: LineStyle.Dotted });
                }
              } else if (o.type === "stochastic") {
                const so = computeStochastic(srcData as any, o.period, o.d ?? 3);
                addLine(so.k, `Stoch${o.period} on ${srcLabel}`);
                addLine(so.d, "", { lineStyle: LineStyle.Dotted });
              } else {
                const vals = srcData.map((d) => d.value);
                const ma = computeMaByType(vals, o.period, o.type.toUpperCase() as MaType);
                const data = srcData
                  .map((d, i) => ({ time: d.time, value: ma[i] as number }))
                  .filter((d) => typeof d.value === "number" && Number.isFinite(d.value));
                addLine(data, `${o.type.toUpperCase()}${o.period} on ${srcLabel}`);
              }
            } catch {}
          });
        }
      }
    }

    try { applySubChartTransform(chart, subTransform, subTransformWindow); } catch {}

    // Publish this pane's primary displayed series for derived overlay panes.
    if (onPrimaryData) {
      try {
        onPrimaryData(type.startsWith("reg:") ? type.slice(4) : type, {
          first: firstSeries ? seriesPoints(firstSeries) : [],
          lines: collectLines(drawnSeries),
        });
      } catch {}
    }

    // Sync time scale with parent chart using TIME-based range (not logical range)
    // because indicator data may have fewer points than the parent (e.g. HA skips
    // the first data point), so logical indices don't map to the same calendar dates.
    // Hover lookback-window lines on this sub-chart (see lookbackEntries prop).
    let lbPrim: LookbackWindowPrimitive | null = null;
    if (lookbackEntries?.length && firstSeries) {
      try {
        lbPrim = new LookbackWindowPrimitive();
        (firstSeries as unknown as { attachPrimitive: (p: unknown) => void }).attachPrimitive(lbPrim);
        lbPrim.setEntries(lookbackEntries);
      } catch { lbPrim = null; }
    }
    // In-plot readout: report this sub-pane's titled series at the crosshair.
    const readoutCb = (param: any) => {
      lbPrim?.setHover(typeof param.logical === "number" ? param.logical : null);
      if (!param.time || !param.seriesData) { setHoverReadout(null); return; }
      const items: { label: string; value: number; color: string }[] = [];
      const seen = new Set<string>();
      param.seriesData.forEach((dp: any, series: any) => {
        const val = dp?.value ?? dp?.close;
        const opts = series.options?.() ?? {};
        if (val === undefined || val === null || !opts.title || seen.has(opts.title)) return;
        seen.add(opts.title);
        items.push({ label: opts.title, value: val, color: opts.color || "rgb(var(--c-slate-200))" });
      });
      setHoverReadout(items.length > 0 ? { time: String(param.time), items } : null);
    };
    chart.subscribeCrosshairMove(readoutCb);

    // Parent-chart subscriptions must be torn down on cleanup: the parent keeps
    // firing them after this sub-chart (or a re-created parent) is disposed,
    // which raised "Object is disposed" errors on every indicator change.
    let removeParentSubs: (() => void) | null = null;
    if (parentChart) {
      // Track which chart initiated the sync to prevent infinite feedback loops.
      // Callbacks fire asynchronously so a simple boolean guard isn't enough.
      let syncSource: "parent" | "sub" | null = null;

      const syncToSub = () => {
        if (syncSource === "sub") return;
        syncSource = "parent";
        try {
          // LOGICAL range (valid because the spacer gives both charts the
          // same axis) — never clamped to the sub's trimmed data extent.
          const range = parentChart.timeScale().getVisibleLogicalRange();
          if (range) chart.timeScale().setVisibleLogicalRange(range);
        } catch {}
        requestAnimationFrame(() => { syncSource = null; });
      };
      const syncToParent = () => {
        if (syncSource === "parent") return;
        syncSource = "sub";
        try {
          const range = chart.timeScale().getVisibleLogicalRange();
          if (range) parentChart.timeScale().setVisibleLogicalRange(range);
        } catch {}
        requestAnimationFrame(() => { syncSource = null; });
      };
      parentChart.timeScale().subscribeVisibleLogicalRangeChange(syncToSub);
      chart.timeScale().subscribeVisibleLogicalRangeChange(syncToParent);

      // Initial sync — use requestAnimationFrame to ensure both charts are fully rendered
      requestAnimationFrame(() => {
        try {
          const range = parentChart.timeScale().getVisibleLogicalRange();
          if (range) chart.timeScale().setVisibleLogicalRange(range);
        } catch {}
      });

      // Parent → Sub crosshair sync
      let handleParentCrosshair: ((param: any) => void) | null = null;
      if (firstSeries) {
        handleParentCrosshair = (param: any) => {
          // Parent and sub share one spacer axis, so the parent's logical index
          // drives the lookback lines directly (the mirrored crosshair below
          // doesn't echo a logical).
          lbPrim?.setHover(typeof param.logical === "number" ? param.logical : null);
          if (syncingRef.current) return;
          syncingRef.current = true;
          try {
            if (param.time && firstSeries) {
              chart.setCrosshairPosition(NaN, param.time, firstSeries);
            } else {
              chart.clearCrosshairPosition();
            }
          } catch {}
          syncingRef.current = false;
        };
        parentChart.subscribeCrosshairMove(handleParentCrosshair);
      }

      removeParentSubs = () => {
        try { parentChart.timeScale().unsubscribeVisibleLogicalRangeChange(syncToSub); } catch {}
        if (handleParentCrosshair) {
          try { parentChart.unsubscribeCrosshairMove(handleParentCrosshair); } catch {}
        }
      };

      // Sub → Parent crosshair sync (bidirectional). Gate on sourceEvent:
      // parent→sub mirrors fire this callback asynchronously (after syncingRef
      // is cleared) and would echo a NaN-price crosshair back onto the parent,
      // wiping its horizontal line under the cursor (visible flicker). Only a
      // real pointer move over the sub-pane carries sourceEvent.
      if (parentSeries) {
        chart.subscribeCrosshairMove((param: any) => {
          if (syncingRef.current) return;
          if (!param.sourceEvent) return;
          syncingRef.current = true;
          try {
            if (param.time && parentSeries) {
              parentChart.setCrosshairPosition(NaN, param.time, parentSeries);
            } else {
              parentChart.clearCrosshairPosition();
            }
          } catch {}
          syncingRef.current = false;
        });
      }
    }

    // Global Labels/Px-line preference — only the OFF state is applied; the
    // chart is recreated with originals when toggled back on (chrome in deps).
    // "hover" starts off and comes on while the pointer is over this chart.
    if (chrome.axisLabels !== true || chrome.priceLines !== true) {
      for (const s of createdSeries) {
        setSeriesAxisLabels(s, chrome.axisLabels === true, chrome.priceLines === true ? undefined : false);
      }
    }
    const detachHoverLabels = attachHoverChrome(el, () => createdSeries, { labels: chrome.axisLabels === "hover", priceLines: chrome.priceLines === "hover", skipLabels: (s) => labelsOffSeries.has(s) });

    return () => {
      detachHoverLabels();
      try { ((window as any).__subCharts as Set<unknown> | undefined)?.delete(chart); } catch {}
      chartRef.current = null;
      removeParentSubs?.();
      setHoverReadout(null);
      try { chart.remove(); } catch {}
    };
  }, [closeData, axisTimes, activeIndicators, type, indKey, instances, freqSources, parentChart, parentSeries, IC, gridColor, chrome, overlayDef, sourceData, sourceLineLabel, onPrimaryData, subTransform, subTransformWindow, lookbackEntries, engineRev, alertRev]);

  // Resize
  useEffect(() => {
    const el = containerRef.current;
    const chart = chartRef.current;
    if (!el || !chart) return;
    const ro = new ResizeObserver(() => {
      const { width, height } = el.getBoundingClientRect();
      if (width > 0 && height > 0) chart.applyOptions({ width, height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  });

  const label = pairsSubChartLabel(type, activeIndicators) || (overlayDef ? overlayPaneLabel(overlayDef, activeIndicators.indicatorOverlays) : type);
  const defaultH = type === "ha" ? 100 : SUB_CHART_HEIGHT;

  return (
    <div
      // Same chrome as the Charts tab (ChartPane SubIndicatorChart): strong top
      // rule, drag-resize handle, expand/hide/close buttons, double-click expands.
      className={`relative w-full border-t-2 border-border/80 bg-ink/[0.015] ${isMaximized ? "flex-1 min-h-0" : "flex-shrink-0"}`}
      style={isMaximized ? undefined : { height: height ?? defaultH }}
      onDoubleClick={(e) => { e.stopPropagation(); onToggleMaximize?.(); }}
      onMouseLeave={() => setHoverReadout(null)}
      data-testid={`pairs-sub-indicator-${type}`}
    >
      {/* Drag the top border to resize this subplot (hidden while expanded). */}
      {!isMaximized && onResizeStart && (
        <div
          className="absolute -top-1 left-0 right-0 h-2 z-20 group"
          style={{ cursor: "row-resize" }}
          onMouseDown={(e) => onResizeStart(defaultH, e)}
          data-testid={`pairs-sub-indicator-${type}-resize`}
        >
          <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[2px] bg-transparent group-hover:bg-primary/60 transition-colors" />
        </div>
      )}
      <div className="absolute left-2 z-10 mt-0.5 flex items-center gap-1">
        <span className="text-[9px] font-mono text-muted-foreground dark:text-muted-foreground/80 bg-background/90 border border-border/50 px-1 py-0.5 rounded">
          {label}
        </span>
        {type !== "ha" && (
          <SubTransformToggle
            idPrefix={`pairs-sub-indicator-${type}`}
            transform={subTransform}
            onTransform={(t) => setTx({ t, w: subTransformWindow })}
            window={subTransformWindow}
            onWindow={(w) => setTx({ t: subTransform, w })}
          />
        )}
      </div>
      <div className="absolute right-1.5 top-0.5 z-10 flex items-center gap-0.5">
        {onReorder && !isMaximized && (
          <>
            <button
              className="text-muted-foreground dark:text-muted-foreground/80 hover:text-foreground bg-background/80 rounded p-0.5"
              onClick={(e) => { e.stopPropagation(); onReorder(-1); }}
              title={`Move ${label} up`}
              data-testid={`pairs-sub-indicator-${type}-up`}
            >
              <ArrowUp className="w-3 h-3" />
            </button>
            <button
              className="text-muted-foreground dark:text-muted-foreground/80 hover:text-foreground bg-background/80 rounded p-0.5"
              onClick={(e) => { e.stopPropagation(); onReorder(1); }}
              title={`Move ${label} down`}
              data-testid={`pairs-sub-indicator-${type}-down`}
            >
              <ArrowDown className="w-3 h-3" />
            </button>
          </>
        )}
        {onToggleMaximize && (
          <button
            className="text-muted-foreground dark:text-muted-foreground/80 hover:text-foreground bg-background/80 rounded p-0.5"
            onClick={(e) => { e.stopPropagation(); onToggleMaximize(); }}
            title={isMaximized ? "Restore" : "Expand full pane"}
            data-testid={`pairs-sub-indicator-${type}-maximize`}
          >
            {isMaximized ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
          </button>
        )}
        {onHide && (
          <button
            className="text-muted-foreground dark:text-muted-foreground/80 hover:text-foreground bg-background/80 rounded p-0.5"
            onClick={(e) => { e.stopPropagation(); onHide(); }}
            title={`Hide ${label} (keeps its settings — bring it back from the Indicators panel)`}
            data-testid={`pairs-sub-indicator-${type}-hide`}
          >
            <EyeOff className="w-3 h-3" />
          </button>
        )}
        {onClose && (
          <button
            className="text-muted-foreground dark:text-muted-foreground/80 hover:text-destructive bg-background/80 rounded p-0.5"
            onClick={(e) => { e.stopPropagation(); onClose(); }}
            title={`Remove ${label} from this chart`}
            data-testid={`pairs-sub-indicator-${type}-close`}
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
      {hoverReadout && hoverReadout.items.length > 0 && (
        <div
          className="absolute left-1/2 -translate-x-1/2 top-0.5 z-20 flex items-center gap-2 text-[9px] font-mono tabular-nums bg-background/85 px-1.5 py-0.5 rounded pointer-events-none max-w-[calc(100%-6rem)] overflow-hidden"
          data-testid={`pairs-sub-${type}-readout`}
        >
          {hoverReadout.items.map((it, i) => (
            <span key={i} className="whitespace-nowrap">
              <span style={{ color: guardText(it.color) }}>{it.label}</span>{" "}
              <span className="text-foreground font-semibold">{fmtReadoutVal(it.value)}</span>
            </span>
          ))}
        </div>
      )}
      <div ref={containerRef} className="w-full h-full" />
    </div>
  );
}

// ── MiniChart with indicator support + maximize button ──
// Exported for the Pair Ratios detail view. `data` may contain null values
// (warm-up bars) — they render as whitespace so several charts share one
// logical axis; indicators compute on the finite subset.
/** Pair-chart display frequency ("chart" = native daily bars). */
export type PairChartFreq = "chart" | "weekly" | "monthly";
/** Map a pair-chart freq to the indicators panel's chart-bar-frequency string
 *  (pair charts are daily-sourced, so "chart" means daily). */
export const pairPanelFrequency = (f?: PairChartFreq) => (f === "weekly" || f === "monthly" ? f : "daily");

export function MiniChart({
  data: dataProp,
  title,
  color,
  height,
  useFlexHeight,
  refLines,
  refBands,
  secondaryData: secondaryDataProp,
  secondaryColor,
  secondaryLabel,
  id,
  activeIndicators,
  onMaximize,
  isMaximized,
  onRegisterChart,
  onUnregisterChart,
  onRegisterSeries,
  onCrosshairMove,
  onRemove,
  onChangeIndicators,
  freq: freqProp,
  onFreqChange,
  nativeBars = "daily",
  anchorPickActive,
  onAnchorPick,
}: {
  data: { time: string; value: number | null }[];
  title: string;
  color: string;
  height: number;
  useFlexHeight?: boolean;
  refLines?: { value: number; color: string; style: number; label?: string }[];
  refBands?: { data: DataPoint[]; color: string; style: number; label?: string }[];
  secondaryData?: DataPoint[];
  secondaryColor?: string;
  secondaryLabel?: string;
  id: string;
  activeIndicators: ActiveIndicators;
  onMaximize: (id: string | null) => void;
  isMaximized: boolean;
  onRegisterChart: (id: string, chart: IChartApi, dataLength?: number) => void;
  onUnregisterChart: (id: string) => void;
  onRegisterSeries: (id: string, series: ISeriesApi<any>) => void;
  onCrosshairMove?: (id: string, data: { time: string; values: Record<string, number> } | null) => void;
  onRemove?: () => void;
  /** Enables the sub-panes' hide/close buttons (they mutate this chart's
   *  ActiveIndicators — same contract as the Charts tab's ChartArea). */
  onChangeIndicators?: (i: ActiveIndicators) => void;
  /** Controlled display frequency. When provided (with onFreqChange), the host
   *  owns the D/W/M state — required for the indicators panel to see it.
   *  Omitted → the chart keeps its own local state (legacy behavior). */
  freq?: PairChartFreq;
  onFreqChange?: (f: PairChartFreq) => void;
  /** Bar size of `data` (Pairs "Stats on" W / M): labels the native option and keeps the display
   *  chip to coarser choices; indicator lookbacks count these bars. Default daily. */
  nativeBars?: "daily" | "weekly" | "monthly";
  /** "As-of anchor" pick mode (Charts-tab parity): while active, clicking a bar
   *  reports its date so the host can anchor Fractal Trendlines / Trendlines v2. */
  anchorPickActive?: boolean;
  onAnchorPick?: (date: string) => void;
}) {
  const effectiveFlexHeight = useFlexHeight || isMaximized;
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  // Read by the click handler through a ref so toggling pick mode never rebuilds the chart.
  const anchorPickRef = useRef({ active: !!anchorPickActive, onPick: onAnchorPick });
  anchorPickRef.current = { active: !!anchorPickActive, onPick: onAnchorPick };
  const { colors: IC } = useIndicatorColors();
  const engineRev = useChartsEngineRev(); // draws again once the indicator engine is on
  const alertRev = useAlertStoreRev(activeIndicators); // and when the server answers for a line the Alert store draws
  const gridColor = useGridColor("rgba(255,255,255,0.04)");
  const mainSeriesRef = useRef<ISeriesApi<any> | null>(null);
  // Per-plot crosshair readout (same as ChartPane on the Charts tab): this
  // chart's own series values at the hovered time, shown inside the plot.
  const [hoverReadout, setHoverReadout] = useState<{
    time: string;
    items: { label: string; value: number; color: string }[];
  } | null>(null);
  const [logScale, setLogScale] = useState(false);
  // Per-chart display frequency (Charts-pane parity): downsample this chart's
  // main + secondary series to weekly/monthly period-end points. Pair charts
  // are daily-based, so W/M always resample. Ref bands stay at native
  // resolution (context lines). Shadows the props so the whole body — chart
  // series, indicators, fingerprints — rides the downsampled data.
  const [chartFreqLocal, setChartFreqLocal] = useState<PairChartFreq>("chart");
  const chartFreq = freqProp ?? chartFreqLocal;
  const setChartFreq = (f: PairChartFreq) => {
    onFreqChange?.(f);
    if (freqProp === undefined) setChartFreqLocal(f);
  };
  // W / M: finished periods only (F1, shared/formingPeriod.ts). The line and every indicator on it end at the last
  // finished week or month; the one still forming is a labelled dot apart.
  const { data, formingPoint } = useMemo(() => {
    if (chartFreq === "chart") return { data: dataProp, formingPoint: null };
    const { final, forming } = splitFormingSeries(downsampleSeries(dataProp as any, chartFreq) as any[], chartFreq, finishRuleForDates((dataProp as any[]).slice(-60).map((p) => String(p.time))));
    const v = forming?.value;
    return {
      data: final as typeof dataProp,
      formingPoint: forming && typeof v === "number" && Number.isFinite(v) ? { time: String(forming.time), value: v } : null,
    };
  }, [dataProp, chartFreq]);
  const { secondaryData, secondaryForming } = useMemo(() => {
    if (!secondaryDataProp || chartFreq === "chart") return { secondaryData: secondaryDataProp, secondaryForming: null };
    const { final, forming } = splitFormingSeries(downsampleSeries(secondaryDataProp as any, chartFreq) as any[], chartFreq, finishRuleForDates((secondaryDataProp as any[]).slice(-60).map((p) => String(p.time))));
    const v = forming?.value;
    return {
      secondaryData: final as typeof secondaryDataProp,
      secondaryForming: forming && typeof v === "number" && Number.isFinite(v) ? { time: String(forming.time), value: v } : null,
    };
  }, [secondaryDataProp, chartFreq]);
  const [chrome] = useChartChrome();
  // Counter that increments when chart + main series are ready, to trigger re-render
  // so sub-charts receive the actual parentChart/parentSeries refs (not null).
  const [chartReady, setChartReady] = useState(0);
  // Fingerprint of the underlying data. The effect below rebuilds the whole chart
  // on any dep change (indicator toggle, theme, maximize, …); without this we would
  // fitContent() every time and snap the user's pan/zoom back to full range — the
  // "scroll bounce-back" the Charts tab (ChartPane) guards against the same way.
  const dataFpRef = useRef<string>("");
  // Last visible range, captured in this effect's CLEANUP (which runs before the
  // next re-run and has already been where the chart is disposed) so it survives
  // the teardown/rebuild and can be restored below.
  const savedRangeRef = useRef<ReturnType<ReturnType<IChartApi["timeScale"]>["getVisibleLogicalRange"]> | null>(null);

  // Serialize activeIndicators to a stable string so the effect only fires when values actually change
  const indicatorsKey = useMemo(() => JSON.stringify(activeIndicators), [activeIndicators]);

  // Null warm-up values render as whitespace on the main series (shared axis);
  // every indicator/pattern/fractal computation runs on the finite subset.
  const finiteData: DataPoint[] = useMemo(
    () => data.filter((d): d is DataPoint => d.value != null && Number.isFinite(d.value)),
    [data],
  );

  // ── Pattern Recognition (same engine + window-event bus as ChartPane, keyed
  // by this chart's string id). Settings live in localStorage; a nonce forces
  // recomputation on settings-changed / rescan for this chart.
  const [patternNonce, setPatternNonce] = useState(0);
  useEffect(() => {
    const onChange = (e: Event) => {
      if ((e as CustomEvent).detail?.paneId === id) setPatternNonce((x) => x + 1);
    };
    window.addEventListener("reit-viz:patterns-settings-changed", onChange);
    window.addEventListener("reit-viz:patterns-rescan", onChange);
    return () => {
      window.removeEventListener("reit-viz:patterns-settings-changed", onChange);
      window.removeEventListener("reit-viz:patterns-rescan", onChange);
    };
  }, [id]);

  const patternResults = useMemo(() => {
    const s = getPatternSettings(id);
    // Pairs plots are line series — detect on flat bars (o=h=l=c), the same
    // degradation every other OHLC consumer on this page uses.
    const flat = finiteData.map((d) => ({ time: String(d.time), open: d.value, high: d.value, low: d.value, close: d.value }));
    const empty = { patterns: [] as ReturnType<typeof detectChartPatterns>, relevant: [] as any[], bars: flat };
    if (!s.enabled) return empty;
    let detectionBars = flat;
    const tf = s.timeframe;
    if ((tf === "weekly" || tf === "monthly") && flat.length > 0) {
      try {
        const ds = weeklyDownsample(
          {
            dates: flat.map((b) => b.time),
            closes: flat.map((b) => b.close),
            adjCloses: flat.map((b) => b.close),
            highs: flat.map((b) => b.high),
            lows: flat.map((b) => b.low),
            opens: flat.map((b) => b.open),
          },
          tf,
        );
        detectionBars = ds.dates.map((d: string, i: number) => ({
          time: d, open: ds.opens[i], high: ds.highs[i], low: ds.lows[i], close: ds.closes[i],
        }));
      } catch { detectionBars = flat; }
    }
    if (detectionBars.length < 40) return { ...empty, bars: detectionBars };
    let patterns: ReturnType<typeof detectChartPatterns> = [];
    try {
      patterns = detectChartPatterns(detectionBars, {
        sensitivity: s.sensitivity, lookbackBars: s.lookbackBars, maxPatterns: s.maxPatterns, perPattern: s.perPattern,
      });
    } catch { patterns = []; }
    const relevant = s.showMostRelevant
      ? rankRelevance(patterns, detectionBars, s.lookbackBars).slice(0, 5).map((p) => ({
          id: `${p.key}-${p.endIdx}`,
          label: p.label,
          direction: p.direction,
          relevance: p.relevance ?? 0,
          components: p.components ?? { confidence: 0, recency: 0, proximity: 0 },
        }))
      : [];
    return { patterns, relevant, bars: detectionBars };
    // patternNonce forces re-read of localStorage settings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finiteData, id, patternNonce]);

  // Publish results to the PatternsPanel (badge count + most-relevant list).
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("reit-viz:patterns-detected", { detail: { paneId: id, patterns: patternResults.patterns } }));
    window.dispatchEvent(new CustomEvent("reit-viz:patterns-most-relevant", { detail: { paneId: id, relevant: patternResults.relevant } }));
  }, [patternResults, id]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    // Defensive: React's cleanup normally disposes the old chart before this runs.
    if (chartRef.current) {
      onUnregisterChart(id);
      chartRef.current.remove();
      chartRef.current = null;
    }
    // Only reframe (fitContent) when the underlying data changes; otherwise restore
    // the pre-rebuild view so indicator/theme/maximize toggles don't snap pan/zoom
    // back to full range — the "scroll bounce-back" ChartPane guards against too.
    const dataFp =
      `${data.length}:${data[0]?.time ?? ""}:${data[data.length - 1]?.time ?? ""}:${data[data.length - 1]?.value ?? ""}` +
      `|sec:${secondaryData?.length ?? 0}:${secondaryData?.[secondaryData.length - 1]?.time ?? ""}`;
    const dataChanged = dataFp !== dataFpRef.current;
    dataFpRef.current = dataFp;

    const chart = createThemedChart(el, {
      ...CHART_OPTIONS,
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      width: el.clientWidth,
      height: effectiveFlexHeight ? el.clientHeight || 300 : height,
    });
    chartRef.current = chart;
    onRegisterChart(id, chart, data.length);
    try { (((window as any).__pairsCharts ||= new Set()) as Set<unknown>).add(chart); } catch {} // e2e hook (same pattern as ChartArea's __chartsPanes)
    // As-of anchor pick: a bar click (pick mode on) hands its date to the host.
    chart.subscribeClick((param) => {
      const pick = anchorPickRef.current;
      if (pick.active && param?.time != null) pick.onPick?.(String(param.time));
    });

    // Record every series created so the global Labels/Px-line preference can
    // be applied at the end without touching each addSeries site.
    const createdSeries: ISeriesApi<any>[] = [];
    // series whose instance hides its label — the "hover" labels mode skips them
    const labelsOffSeries = new Set<ISeriesApi<any>>();
    {
      const origAdd = chart.addSeries.bind(chart);
      (chart as any).addSeries = (...args: unknown[]) => {
        const s = (origAdd as any)(...args);
        createdSeries.push(s);
        return s;
      };
    }

    // Labels/colors for the in-plot readout, for principal series with no title.
    const readoutMeta = new Map<unknown, { label: string; color: string }>();

    // Main series
    const mainSeries = chart.addSeries(LineSeries, {
      color,
      lineWidth: 1.5 as LineWidth,
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerRadius: 3,
    });
    mainSeries.setData(data.map((d) => (d.value == null ? { time: d.time as Time } : { time: d.time as Time, value: d.value })));
    // series.data() leaves out whitespace bars; the "time" sync needs the full axis, the forming period's slot included.
    chartAxisTimes.set(chart, formingPoint ? [...data.map((d) => d.time), formingPoint.time] : data.map((d) => d.time));
    // The week or month still forming: a dot apart, labelled, in no indicator's input.
    const formingDot = (p: { time: string; value: number } | null, c: string, label: string, scale?: string) => {
      if (!p || chartFreq === "chart") return;
      const fd = chart.addSeries(LineSeries, {
        color: c,
        lineVisible: false,
        pointMarkersVisible: true,
        pointMarkersRadius: 3,
        priceLineVisible: false,
        lastValueVisible: true,
        title: formingTitle(chartFreq),
        ...(scale ? { priceScaleId: scale } : {}),
      });
      fd.setData([{ time: p.time as Time, value: p.value }]);
      readoutMeta.set(fd, { label: `${label} · ${formingTitle(chartFreq)}`, color: c });
    };
    formingDot(formingPoint, color, title);
    mainSeriesRef.current = mainSeries;
    onRegisterSeries(id, mainSeries);
    readoutMeta.set(mainSeries, { label: title, color });
    // Signal sub-charts that parentChart/parentSeries refs are now set
    setChartReady(c => c + 1);

    // Secondary series
    if (secondaryData && secondaryColor) {
      const sec = chart.addSeries(LineSeries, {
        color: secondaryColor,
        lineWidth: 1.5 as LineWidth,
        priceLineVisible: false,
        lastValueVisible: true,
        priceScaleId: "right2",
      });
      sec.setData(secondaryData.map((d) => ({ time: d.time as Time, value: d.value })));
      sec.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
      formingDot(secondaryForming, secondaryColor, secondaryLabel || "Secondary", "right2");
      readoutMeta.set(sec, { label: secondaryLabel || "Secondary", color: secondaryColor });
    }

    // Reference lines
    if (refLines) {
      for (const rl of refLines) {
        const refSeries = chart.addSeries(LineSeries, {
          color: rl.color,
          lineWidth: 1,
          lineStyle: rl.style,
          title: rl.label || "",
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        if (data.length >= 2) {
          refSeries.setData([
            { time: data[0].time as Time, value: rl.value },
            { time: data[data.length - 1].time as Time, value: rl.value },
          ]);
        }
      }
    }

    // Reference bands (expanding envelopes)
    if (refBands) {
      for (const rb of refBands) {
        if (!rb.data || rb.data.length < 2) continue;
        const bandSeries = chart.addSeries(LineSeries, {
          color: rb.color,
          lineWidth: 1,
          lineStyle: rb.style,
          title: rb.label || "",
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        bandSeries.setData(rb.data.map((d) => ({ time: d.time as Time, value: d.value })));
      }
    }

    // ── Indicators on main data ──
    if (finiteData.length > 0) {
      // Shadow: every indicator/overlay/fractal computation in this block runs
      // on the finite subset (null warm-up bars excluded).
      const data = finiteData;
      // Per-instance MA compute frequency (Charts parity): each MA line carries
      // its own frequency, so the same period can appear at multiple frequencies
      // (e.g. SMA 200 daily AND 200 weekly). weekly/monthly resample the series
      // first — points land on period-end dates of the axis.
      const maFreqSrcCache: Partial<Record<"weekly" | "monthly", typeof data>> = {};
      const maSourceFor = (freq: MaLine["f"]): { src: typeof data; suffix: string } => {
        if (freq !== "weekly" && freq !== "monthly") return { src: data, suffix: "" };
        if (!maFreqSrcCache[freq]) {
          maFreqSrcCache[freq] = resampleIndicatorBars(
            data.map((d) => ({ time: String(d.time), open: d.value, high: d.value, low: d.value, close: d.value })),
            freq,
          ).map((b) => ({ time: b.time, value: b.close })) as typeof data;
        }
        return { src: maFreqSrcCache[freq]!, suffix: freq === "weekly" ? "W" : "M" };
      };
      // SMA (one line per instance)
      for (const { p, f } of getMaLines(activeIndicators, "sma")) {
        const { src, suffix } = maSourceFor(f);
        const smaData = computeSMA(src, p);
        if (smaData.length > 0) {
          const s = chart.addSeries(LineSeries, {
            color: IC.sma, lineWidth: 1,
            title: `SMA ${p}${suffix}`, lineStyle: LineStyle.Dashed,
          });
          s.setData(smaData.map(d => ({ time: d.time as Time, value: d.value })));
        }
      }
      // EMA (one line per instance)
      for (const { p, f } of getMaLines(activeIndicators, "ema")) {
        const { src, suffix } = maSourceFor(f);
        const emaData = computeEMA(src, p);
        if (emaData.length > 0) {
          const s = chart.addSeries(LineSeries, {
            color: IC.ema, lineWidth: 1,
            title: `EMA ${p}${suffix}`,
          });
          s.setData(emaData.map(d => ({ time: d.time as Time, value: d.value })));
        }
      }
      // HMA (one line per instance)
      for (const { p, f } of getMaLines(activeIndicators, "hma")) {
        const { src, suffix } = maSourceFor(f);
        const hmaData = computeHMA(src, p);
        if (hmaData.length > 0) {
          const s = chart.addSeries(LineSeries, {
            color: IC.hma, lineWidth: 2,
            title: `HMA ${p}${suffix}`,
          });
          s.setData(hmaData.map(d => ({ time: d.time as Time, value: d.value })));
        }
      }
      // Extended MAs (WMA/DEMA/TEMA/KAMA/FRAMA/T3/ALMA/LSMA/SLSMA) — same
      // engine + colors as the Charts tab.
      {
        const EXTRA_MA: Array<[MaKey, MaType, number]> = [
          ["wma", "WMA", 1], ["dema", "DEMA", 2], ["tema", "TEMA", 2],
          ["kama", "KAMA", 2], ["frama", "FRAMA", 2], ["t3", "T3", 2],
          ["alma", "ALMA", 1], ["lsma", "LSMA", 1], ["slsma", "SLSMA", 2],
        ];
        for (const [field, maType, width] of EXTRA_MA) {
          for (const { p, f } of getMaLines(activeIndicators, field)) {
            const { src, suffix } = maSourceFor(f);
            const srcVals = src.map((d) => d.value);
            const series = computeMaByType(srcVals, p, maType);
            const maData: { time: Time; value: number }[] = [];
            for (let i = 0; i < src.length; i++) {
              const v = series[i];
              if (v != null && Number.isFinite(v)) maData.push({ time: src[i].time as Time, value: v });
            }
            if (maData.length > 0) {
              const s = chart.addSeries(LineSeries, {
                color: (IC as any)[field] ?? "#94a3b8",
                lineWidth: width as LineWidth,
                title: `${maType} ${p}${suffix}`,
              });
              s.setData(maData);
            }
          }
        }
      }
      // NOTE: RSI, MACD, Stochastic, ROC, ATR, OBV are now rendered in separate sub-panes below (PairsSubIndicatorChart)
      // Mean ± Std — band-line colors derive from the mean color at the chosen
      // opacity, with optional envelope shading (Charts/ChartPane parity).
      if (activeIndicators.mean) {
        const { rolling, period } = activeIndicators.mean;
        const bandOp = activeIndicators.mean.bandOpacity ?? 0.8;
        const meanShade = activeIndicators.mean.shade !== false;
        const meanRgb = (() => {
          const m = /^#([0-9a-f]{6})$/i.exec(IC.mean ?? "");
          if (!m) return "99, 102, 241";
          const v = parseInt(m[1], 16);
          return `${(v >> 16) & 255}, ${(v >> 8) & 255}, ${v & 255}`;
        })();
        const bandColor = (mult: number) =>
          `rgba(${meanRgb}, ${(Math.abs(mult) === 1 ? bandOp : bandOp * 0.65).toFixed(2)})`;
        if (rolling) {
          const rb = computeRollingMeanBands(data, period);
          if (rb.mean.length > 0) {
            const ml = chart.addSeries(LineSeries, {
              color: IC.mean, lineWidth: 1,
              title: `Rolling Mean ${period}`, lineStyle: LineStyle.LargeDashed,
            });
            ml.setData(rb.mean.map(d => ({ time: d.time as Time, value: d.value })));
            for (const b of rb.bands) {
              const bs = chart.addSeries(LineSeries, {
                color: bandColor(b.mult),
                lineWidth: (Math.abs(b.mult) === 1 ? 2 : 1) as LineWidth,
                title: `${b.mult > 0 ? "+" : ""}${b.mult}σ`,
                lineStyle: LineStyle.Dotted,
              });
              bs.setData(b.data.map(d => ({ time: d.time as Time, value: d.value })));
            }
            if (meanShade) {
              const band = (mult: number) => rb.bands.find((b) => b.mult === mult)?.data as unknown as CloudPoint[] | undefined;
              const fills = (alpha: number) => {
                const c = `rgba(${meanRgb}, ${alpha.toFixed(3)})`;
                return { up: c, down: c };
              };
              const outerA = band(2), outerB = band(-2), innerA = band(1), innerB = band(-1);
              try {
                if (outerA?.length && outerB?.length) {
                  (ml as unknown as { attachPrimitive: (p: unknown) => void })
                    .attachPrimitive(new IchimokuCloudPrimitive(outerA, outerB, fills(0.07 * bandOp)));
                }
                if (innerA?.length && innerB?.length) {
                  (ml as unknown as { attachPrimitive: (p: unknown) => void })
                    .attachPrimitive(new IchimokuCloudPrimitive(innerA, innerB, fills(0.1 * bandOp)));
                }
              } catch {}
            }
          }
        } else {
          const subset = period < data.length ? data.slice(-period) : data;
          const stats = computeMeanAndStdBands(subset);
          if (subset.length >= 2) {
            const first = subset[0].time as Time;
            const last = subset[subset.length - 1].time as Time;
            const meanLine = chart.addSeries(LineSeries, {
              color: IC.mean, lineWidth: 1,
              title: `Mean (${stats.mean.toFixed(2)}) [${period}d]`,
              lineStyle: LineStyle.LargeDashed,
            });
            meanLine.setData([{ time: first, value: stats.mean }, { time: last, value: stats.mean }]);
            for (const mult of [1, -1, 2, -2]) {
              const band = chart.addSeries(LineSeries, {
                color: bandColor(mult),
                lineWidth: (Math.abs(mult) === 1 ? 2 : 1) as LineWidth,
                title: `${mult > 0 ? "+" : ""}${mult}σ`,
                lineStyle: LineStyle.Dotted,
              });
              band.setData([
                { time: first, value: stats.mean + mult * stats.std },
                { time: last, value: stats.mean + mult * stats.std },
              ]);
            }
          }
        }
      }
      // Bollinger Bands (overlay) — one band set per instance (period/σ ×
      // own compute frequency; Charts parity)
      // Per-instance labels/px-line overrides for main-chart overlay
      // indicators — creation-time application (the global chrome pass below
      // is off-only, so this survives it; Charts parity).
      const applyOvlChrome = (sr: ISeriesApi<any>, inst2: IndicatorInstance) => {
        if (inst2.labelsOff) { labelsOffSeries.add(sr); setSeriesAxisLabels(sr, false); }
        // written straight onto the series so the hover-mode "restore" lands back on off
        if (inst2.priceLineOff) { try { sr.applyOptions({ priceLineVisible: false }); } catch {} }
      };
      getInstances(activeIndicators, "bollinger").forEach((inst, bi) => {
        const bbP = typeof inst.params.period === "number" ? inst.params.period : 20;
        const bbM = typeof inst.params.mult === "number" ? inst.params.mult : 2;
        const { src, suffix } = maSourceFor(inst.freq ?? "chart");
        const bb = computeBollingerBands(src, bbP, bbM);
        if (bb.basis.length > 0) {
          const basisLine = chart.addSeries(LineSeries, {
            color: shadePairs(IC.bollinger_basis, bi), lineWidth: 1,
            title: `BB ${bbP},${bbM}${suffix}`, lineStyle: LineStyle.LargeDashed,
          });
          basisLine.setData(bb.basis.map(d => ({ time: d.time as Time, value: d.value })));
          applyOvlChrome(basisLine, inst);
          const upperLine = chart.addSeries(LineSeries, {
            color: shadePairs(IC.bollinger_band, bi), lineWidth: 1,
            title: suffix ? `Upper ${suffix}` : `Upper`, lineStyle: LineStyle.Dotted,
          });
          upperLine.setData(bb.upper.map(d => ({ time: d.time as Time, value: d.value })));
          applyOvlChrome(upperLine, inst);
          const lowerLine = chart.addSeries(LineSeries, {
            color: shadePairs(IC.bollinger_band, bi), lineWidth: 1,
            title: suffix ? `Lower ${suffix}` : `Lower`, lineStyle: LineStyle.Dotted,
          });
          lowerLine.setData(bb.lower.map(d => ({ time: d.time as Time, value: d.value })));
          applyOvlChrome(lowerLine, inst);
        }
      });
      // VWAP (overlay)
      if (activeIndicators.vwap) {
        const vwapData = computeVWAP(data);
        if (vwapData.length > 0) {
          const s = chart.addSeries(LineSeries, {
            color: IC.vwap, lineWidth: 1,
            title: "VWAP", lineStyle: LineStyle.LargeDashed,
          });
          s.setData(vwapData.map(d => ({ time: d.time as Time, value: d.value })));
        }
      }
      // ATR, ROC, Stochastic, OBV → rendered in sub-panes below

      // Heikin-Ashi candlestick overlay (rendered inside main chart for perfect crosshair alignment)
      if (activeIndicators.heikinAshi) {
        const haSmoothing: HASmoothConfig | undefined =
          typeof activeIndicators.heikinAshi === "object" ? activeIndicators.heikinAshi : undefined;
        const haCandles = computeHeikinAshi(data, haSmoothing);
        if (haCandles.length > 0) {
          const haSeries = chart.addSeries(CandlestickSeries, {
            upColor: IC.ha_up,
            downColor: IC.ha_down,
            borderUpColor: IC.ha_up,
            borderDownColor: IC.ha_down,
            wickUpColor: IC.ha_up,
            wickDownColor: IC.ha_down,
            title: "HA",
          });
          haSeries.setData(
            haCandles.map(c => ({ time: c.time as Time, open: c.open, high: c.high, low: c.low, close: c.close }))
          );
        }
      }

      // Registry-driven overlays (Supertrend, PSAR, Keltner, Donchian, Ichimoku) —
      // same registry as the Charts tab, computed on flat bars from the line
      // data. One render per INSTANCE (own params + freq + hiddenParts);
      // extra instances get shaded line colors.
      {
        const overlayBars = lineToBars(data);
        // One resample per frequency, shared across overlay defs.
        const ovlBarsCache: Partial<Record<"weekly" | "monthly", OhlcBar[]>> = {};
        for (const def of ALL_REGISTRY_INDICATORS) {
          if (def.renderTarget !== "overlay" || !def.renderOverlay) continue;
          getInstances(activeIndicators, def.id).forEach((inst, ii) => {
            const f = inst.freq === "weekly" || inst.freq === "monthly" ? inst.freq : undefined;
            const defBars = f ? (ovlBarsCache[f] ??= resampleIndicatorBars(overlayBars, f)) : overlayBars;
            const regSt: RegistryIndicatorState = { enabled: true, params: inst.params };
            const p = resolveParams(def, regSt);
            try {
              const colors =
                ii === 0
                  ? (IC as unknown as Record<string, string>)
                  : Object.fromEntries(
                      Object.entries(IC as unknown as Record<string, string>).map(([k, v]) =>
                        def.colorKeys.includes(k) ? [k, shadePairs(v, ii)] : [k, v],
                      ),
                    );
              def.renderOverlay!(
                {
                  chart,
                  colors,
                  baseLabel: f ? freqSuffix(f) : "",
                  register: (sr) => applyOvlChrome(sr, inst),
                  ...(def.components?.length ? { hiddenParts: new Set(inst.hiddenParts ?? []) } : {}),
                },
                defBars,
                p,
              );
            } catch { /* one bad indicator must not kill the chart */ }
          });
        }
      }

      // ── Fractal trendlines (DojiEmoji auto-trendline) — same engine as the
      // Charts tab, run on the line values (pivots of the ratio/z series).
      if (activeIndicators.fractalLines) {
        const { n, anchorDate, timeframe } = activeIndicators.fractalLines;
        const daily = data.map((d) => ({ time: String(d.time), high: d.value, low: d.value }));
        const frBars =
          timeframe === "weekly" ? resampleWeekly(daily)
          : timeframe === "monthly" ? resampleMonthly(daily)
          : daily;
        const fr = computeFractalTrendlines(frBars, n, anchorDate);
        const tfLabel = timeframe === "weekly" ? ", W" : timeframe === "monthly" ? ", M" : "";
        const anchorLabel = anchorDate ? ` @ ${anchorDate}` : "";
        const drawFractal = (line: typeof fr.resistance, lineColor: string, label: string) => {
          if (!line || line.points.length < 2) return;
          const s = chart.addSeries(LineSeries, {
            color: lineColor,
            lineWidth: 4,
            lineStyle: LineStyle.Solid,
            title: label,
            crosshairMarkerVisible: false,
            lastValueVisible: false,
            priceLineVisible: false,
            pointMarkersVisible: true,
            pointMarkersRadius: 4,
            autoscaleInfoProvider: () => null,
          });
          s.setData(line.points.map((p) => ({ time: p.time as Time, value: p.value })));
        };
        drawFractal(fr.resistance, IC.fractal_resistance, `Fractal R (n${fr.n}${tfLabel})${anchorLabel}`);
        drawFractal(fr.support, IC.fractal_support, `Fractal S (n${fr.n}${tfLabel})${anchorLabel}`);
      }

      // ── Chart patterns (Pattern Recognition) — polylines index into the SAME
      // (possibly weekly/monthly-resampled) bars detection ran on.
      if (patternResults.patterns.length && patternResults.bars.length) {
        const timeAt = (idx: number) => patternResults.bars[idx]?.time;
        for (const pat of patternResults.patterns) {
          const patColor = pat.direction > 0 ? "#26a69a" : pat.direction < 0 ? "#ef5350" : "#3b82f6";
          let labelSeries: ISeriesApi<any> | null = null;
          for (const ln of pat.lines) {
            const lnData = ln.points
              .map((p) => ({ time: timeAt(p.idx) as Time, value: p.price }))
              .filter((d) => d.time != null)
              .sort((a, b) => String(a.time).localeCompare(String(b.time)));
            if (lnData.length < 2) continue;
            const s = chart.addSeries(LineSeries, {
              color: patColor,
              lineWidth: 2,
              lineStyle: ln.dashed ? LineStyle.Dashed : LineStyle.Solid,
              title: "",
              crosshairMarkerVisible: false,
              lastValueVisible: false,
              priceLineVisible: false,
              pointMarkersVisible: true,
              pointMarkersRadius: 3,
              autoscaleInfoProvider: () => null,
            });
            s.setData(lnData);
            if (!labelSeries) labelSeries = s;
          }
          if (labelSeries) {
            const endTime = timeAt(pat.endIdx);
            if (endTime) {
              try {
                createSeriesMarkers(labelSeries, [{
                  time: endTime as Time,
                  position: pat.direction < 0 ? "aboveBar" : "belowBar",
                  color: patColor,
                  shape: pat.direction > 0 ? "arrowUp" : pat.direction < 0 ? "arrowDown" : "circle",
                  text: pat.label,
                }] as any);
              } catch {}
            }
          }
        }
      }

      // HA Signal markers on main series
      if (activeIndicators.haSignals && mainSeries) {
        const haSmooth2: HASmoothConfig | undefined =
          typeof activeIndicators.heikinAshi === "object" ? activeIndicators.heikinAshi : undefined;
        const signals = computeHASignals(data, haSmooth2);
        if (signals.length > 0) {
          const signalMarkers = signals.map(s => ({
            time: s.time as Time,
            position: (s.direction === "bullish" ? "belowBar" : "aboveBar") as "belowBar" | "aboveBar",
            color: s.direction === "bullish" ? IC.ha_signal_bull : IC.ha_signal_bear,
            shape: (s.direction === "bullish" ? "arrowUp" : "arrowDown") as "arrowUp" | "arrowDown",
            text: s.direction === "bullish" ? "▲" : "▼",
          }));
          signalMarkers.sort((a, b) => String(a.time).localeCompare(String(b.time)));
          try {
            createSeriesMarkers(mainSeries, signalMarkers);
          } catch (e) {
            console.warn("Failed to create HA signal markers in Pairs MiniChart:", e);
          }
        }
      }
    }

    // ── Auto-detection overlays (Charts/ChartPane parity). Close-only series,
    // so the detectors get highs = lows = closes (pivots run on closes).
    // Computed inside the rebuild effect — the chart is torn down and rebuilt
    // on every indicator change, so no memo/bookkeeping is needed.
    if (activeIndicators.autoTrendlines || activeIndicators.srLevels || activeIndicators.fibLevels) {
      const detOhlc = finiteData.length
        ? {
            dates: finiteData.map((d) => d.time),
            closes: finiteData.map((d) => d.value as number),
            highs: finiteData.map((d) => d.value as number),
            lows: finiteData.map((d) => d.value as number),
          }
        : null;
      const detLineOpts = {
        title: "",
        crosshairMarkerVisible: false,
        priceLineVisible: false,
        autoscaleInfoProvider: () => null,
      } as const;
      // Diagonal support/resistance trendlines (top few by score)
      if (activeIndicators.autoTrendlines && detOhlc && detOhlc.closes.length >= 40) {
        // As-of anchor (parity with ChartPane): the lines drawn on that day,
        // solid to the first later close across them, dashed after.
        let tls: (ReturnType<typeof detectTrendlines>[number] & { postBreakIdx?: number | null })[] = [];
        const c = activeIndicators.autoTrendlineCfg;
        try {
          const cfg = { ...TRENDLINE_CFG, ...(c?.pivotPeriod ? { tvPivotPeriod: c.pivotPeriod } : {}), ...(c?.pivotCount ? { tvPivotCount: c.pivotCount } : {}) };
          tls = (c?.anchorDate ? detectTrendlinesAsOf(detOhlc, cfg, c.anchorDate)?.lines ?? [] : detectTrendlines(detOhlc, cfg)).slice(0, 6);
        } catch {}
        const lastDate = detOhlc.dates[detOhlc.dates.length - 1];
        const anchorTitle = c?.anchorDate ? `v2 @ ${c.anchorDate}` : "";
        for (const tl of tls) {
          if (!(tl.date1 <= lastDate)) continue;
          const color = tl.kind === "resistance" ? "#ef5350" : "#26a69a";
          const pb = tl.postBreakIdx ?? null;
          const seg = (dashed: boolean, title: string, d1: string, v1: number, d2: string, v2: number) => {
            const s2 = chart.addSeries(LineSeries, { ...detLineOpts, title, color, lineWidth: 2 as LineWidth, lineStyle: dashed ? LineStyle.Dashed : LineStyle.Solid, lastValueVisible: false });
            s2.setData([{ time: d1 as Time, value: v1 }, { time: d2 as Time, value: v2 }]);
          };
          if (!tl.broken && pb != null && pb < detOhlc.dates.length - 1) {
            const vb = tl.price1 + tl.slope * (pb - tl.i1);
            seg(false, anchorTitle, tl.date1, tl.price1, detOhlc.dates[pb], vb);
            seg(true, "", detOhlc.dates[pb], vb, lastDate, tl.currentProjection);
            continue;
          }
          const s = chart.addSeries(LineSeries, {
            ...detLineOpts,
            title: anchorTitle,
            color,
            lineWidth: 2 as LineWidth,
            lineStyle: tl.broken ? LineStyle.Dashed : LineStyle.Solid,
            lastValueVisible: false,
          });
          s.setData([
            { time: tl.date1 as Time, value: tl.price1 },
            { time: lastDate as Time, value: tl.currentProjection },
          ]);
        }
      }
      // Horizontal support/resistance levels
      if (activeIndicators.srLevels && detOhlc) {
        let lvls: ReturnType<typeof detectSRLevels> = [];
        try { lvls = detectSRLevels(detOhlc, { ...DEFAULT_SR_CONFIG, enableHorizontal: true, enableMA: false, enableFib: false }).slice(0, 6); } catch {}
        const firstDate = detOhlc.dates[0];
        const lastDate = detOhlc.dates[detOhlc.dates.length - 1];
        for (const lv of lvls) {
          const s = chart.addSeries(LineSeries, {
            ...detLineOpts,
            color: "#60a5fa",
            lineWidth: 1 as LineWidth,
            lineStyle: LineStyle.Dashed,
            lastValueVisible: true,
          });
          s.setData([
            { time: firstDate as Time, value: lv.price },
            { time: lastDate as Time, value: lv.price },
          ]);
        }
      }
      // Fibonacci retracements + extensions of the most recent swing
      if (activeIndicators.fibLevels && detOhlc) {
        const swing = computeFibSwing(detOhlc.highs, detOhlc.lows, detOhlc.dates, 252);
        if (swing) {
          const range = swing.swingHigh - swing.swingLow;
          const up = swing.direction === "up";
          const fibs = [
            ...FIB_RETRACEMENTS.map((r) => ({ ratio: r, price: up ? swing.swingHigh - range * r : swing.swingLow + range * r })),
            ...FIB_EXTENSIONS.map((r) => ({ ratio: r, price: up ? swing.swingLow + range * r : swing.swingHigh - range * r })),
          ].filter((l) => Number.isFinite(l.price));
          const FIB_COLORS: Record<string, string> = {
            "0": "#94a3b8", "0.236": "#22c55e", "0.382": "#84cc16",
            "0.5": "#eab308", "0.618": "#f59e0b", "0.786": "#f97316", "1": "#94a3b8",
            "1.272": "#c084fc", "1.618": "#a855f7", "2.618": "#7c3aed",
          };
          const firstDate = detOhlc.dates[0];
          const lastDate = detOhlc.dates[detOhlc.dates.length - 1];
          for (const f of fibs) {
            const s = chart.addSeries(LineSeries, {
              ...detLineOpts,
              color: FIB_COLORS[String(f.ratio)] || "#eab308",
              lineWidth: 1 as LineWidth,
              lineStyle: LineStyle.Dotted,
              lastValueVisible: true,
            });
            s.setData([
              { time: firstDate as Time, value: f.price },
              { time: lastDate as Time, value: f.price },
            ]);
          }
        }
      }
    }

    // ── Hover lookback-window lines (dashed vline N bars behind the crosshair
    // per period indicator — Charts/ChartPane parity). The primitive dies with
    // the chart on rebuild, so no detach bookkeeping is needed.
    let lbPrim: LookbackWindowPrimitive | null = null;
    if (activeIndicators.showLookbackWindow !== false) {
      // This chart's bar frequency ("chart" = native daily); weekly/monthly
      // indicator instances count RESAMPLED bars, so scale to chart bars.
      // Same shared builder as ChartPane — per-indicator lookbackOff honoured.
      const lbBaseFreq = chartFreq === "chart" ? nativeBars : chartFreq;
      const { entries: lbEntries } = buildLookbackEntries(activeIndicators, {
        chartFreq: lbBaseFreq,
        colors: IC as unknown as Record<string, string>,
      });
      if (lbEntries.length > 0) {
        lbPrim = new LookbackWindowPrimitive();
        (mainSeries as unknown as { attachPrimitive: (p: unknown) => void }).attachPrimitive(lbPrim);
        lbPrim.setEntries(lbEntries);
      }
    }

    // Crosshair value reporting + in-plot readout
    const crosshairCb = (param: any) => {
      lbPrim?.setHover(typeof param.logical === "number" ? param.logical : null);
      if (!param.time || !param.seriesData) {
        onCrosshairMove?.(id, null);
        setHoverReadout(null);
        return;
      }
      const values: Record<string, number> = {};
      const items: { label: string; value: number; color: string }[] = [];
      const seen = new Set<string>();
      param.seriesData.forEach((dataPoint: any, series: any) => {
        const val = dataPoint?.value ?? dataPoint?.close;
        if (val !== undefined && val !== null) {
          const opts = series.options?.() ?? {};
          const seriesTitle = opts.title || title;
          values[seriesTitle || title] = val;
          // Readout: principal series via readoutMeta, otherwise titled series
          // only (ref/band helper lines have title "")
          const meta = readoutMeta.get(series);
          const label = meta?.label || opts.title;
          if (label && !seen.has(label)) {
            seen.add(label);
            items.push({ label, value: val, color: meta?.color || opts.color || "rgb(var(--c-slate-200))" });
          }
        }
      });
      if (Object.keys(values).length > 0) {
        onCrosshairMove?.(id, { time: String(param.time), values });
      }
      setHoverReadout(items.length > 0 ? { time: String(param.time), items } : null);
    };
    chart.subscribeCrosshairMove(crosshairCb);

    // Reframe only on a real data change (new pair / metric / refresh); otherwise
    // restore the pre-rebuild view so pan/zoom/scroll survive indicator & UI toggles.
    if (dataChanged || !savedRangeRef.current) {
      chart.timeScale().fitContent();
      // Flex containers can report a narrow width at mount, clamping this fit
      // to a tail window (and de-syncing sibling charts); refit once after
      // layout settles.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (chartRef.current === chart) {
          try { chart.timeScale().fitContent(); } catch {}
        }
      }));
    } else {
      try { chart.timeScale().setVisibleLogicalRange(savedRangeRef.current); }
      catch { chart.timeScale().fitContent(); }
    }

    // Global Labels/Px-line preference — OFF state only; toggling back on
    // recreates the chart with original options (chrome in deps).
    // "hover" starts off and comes on while the pointer is over this chart.
    if (chrome.axisLabels !== true || chrome.priceLines !== true) {
      for (const s of createdSeries) {
        setSeriesAxisLabels(s, chrome.axisLabels === true, chrome.priceLines === true ? undefined : false);
      }
    }
    const detachHoverLabels = attachHoverChrome(el, () => createdSeries, { labels: chrome.axisLabels === "hover", priceLines: chrome.priceLines === "hover", skipLabels: (s) => labelsOffSeries.has(s) });

    const ro = new ResizeObserver(() => {
      // clientWidth is 0 while a sub-pane is expanded (main plot display:none) —
      // don't collapse the chart to zero, just skip until it's visible again.
      if (chartRef.current && el && el.clientWidth > 0) {
        chartRef.current.applyOptions({
          width: el.clientWidth,
          height: effectiveFlexHeight ? el.clientHeight || 300 : height,
        });
      }
    });
    ro.observe(el);

    return () => {
      detachHoverLabels();
      ro.disconnect();
      // Save the current view so the next rebuild (indicator/theme/maximize toggle)
      // can restore it instead of fitting to full range.
      try {
        const r = chart.timeScale().getVisibleLogicalRange();
        if (r) savedRangeRef.current = r;
      } catch {}
      try { chart.unsubscribeCrosshairMove(crosshairCb); } catch {}
      onCrosshairMove?.(id, null);
      setHoverReadout(null);
      onUnregisterChart(id);
      try { ((window as any).__pairsCharts as Set<unknown> | undefined)?.delete(chart); } catch {}
      chart.remove();
      chartRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, formingPoint, secondaryData, secondaryForming, color, secondaryColor, height, id, indicatorsKey, isMaximized, effectiveFlexHeight, IC, refBands, gridColor, chrome, patternResults, engineRev, alertRev]);

  // Log scale
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    try {
      chart.priceScale("right").applyOptions({
        mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
      });
    } catch {}
  }, [logScale]);

  // Full axis (incl. whitespace warm-up bars) for the sub-panes' spacer, so
  // their logical axes stay identical to the parent's.
  const axisTimes = useMemo(() => data.map((d) => String(d.time)), [data]);

  // Hidden sub-panes unmount (state stays enabled) — same as the Charts tab.
  // Memoized: the descriptors' instance arrays flow into the sub-chart
  // effect's deps — fresh arrays every render would recreate every sub-chart.
  const subPaneDescs = useMemo(() => getActiveSubPanes(activeIndicators), [activeIndicators]);
  const hiddenSubSet = new Set(activeIndicators.hiddenSubCharts ?? []);
  const subPanes = subPaneDescs.filter((d) => !hiddenSubSet.has(d.subKey));
  // Mirror of the hover lookback-window lines on each indicator's own sub-pane
  // (ActiveIndicators.lookbackMirror) — same entries as the ratio pane, per-
  // instance W flags honoured. Memoized on the MEMOIZED subPaneDescs (subPanes
  // is a fresh filter per render): a fresh array per render would rebuild
  // every sub-chart on every Pairs render. Hidden panes get entries too —
  // they aren't rendered, so that's harmless.
  const pairsSubLookback = useMemo(() => {
    const out: Record<string, LookbackEntry[]> = {};
    if (activeIndicators.lookbackMirror === false || activeIndicators.showLookbackWindow === false) return out;
    const opts = { chartFreq: chartFreq === "chart" ? nativeBars : chartFreq, colors: IC as unknown as Record<string, string> };
    for (const d of subPaneDescs) {
      if (d.subKey.startsWith("ovl:")) continue;
      for (const inst of d.instances) {
        const entries = lookbackEntriesForInstance(d.baseId, inst, opts);
        if (entries.length) (out[d.subKey] ??= []).push(...entries);
      }
    }
    return out;
  }, [activeIndicators, subPaneDescs, chartFreq, IC]);

  // Shared per-frequency resample cache for every sub-pane instance (five
  // weekly indicators cost ONE weekly resample). Pairs plots are line data —
  // no real OHLC, so the cache only serves closes.
  const freqSources = useMemo(
    () => makeFreqSourceCache(finiteData.map((d) => ({ time: String(d.time), value: d.value })), []),
    [finiteData],
  );

  // Which sub-pane is expanded to fill the plot (null = none) + per-sub-pane
  // drag heights — mirrors ChartPane's maxSub/subHeights/startSubResize.
  const [maxSub, setMaxSub] = useState<PairsSubChartType | null>(null);
  const [subHeights, setSubHeights] = useState<Partial<Record<string, number>>>({});
  const effMaxSub = maxSub !== null && subPanes.some((d) => d.subKey === maxSub) ? maxSub : null;
  const startSubResize = useCallback((type: string, defaultH: number, e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startH = subHeights[type] ?? defaultH;
    const onMove = (ev: globalThis.MouseEvent) => {
      // Dragging up (smaller clientY) grows the subplot; the flex main chart absorbs the delta.
      const next = Math.max(48, Math.min(600, startH + (startY - ev.clientY)));
      setSubHeights((prev) => ({ ...prev, [type]: next }));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "row-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [subHeights]);

  // ✕ on a sub-pane: drop just that pane GROUP's instances (same mapping as
  // the Charts tab) — setInstances keeps the legacy fields in sync, so
  // closing the last RSI pane clears rsi + rsiFreq and closing the last
  // registry pane flips registry[id].enabled off.
  const closeSub = useCallback((t: PairsSubChartType) => {
    if (!onChangeIndicators) return;
    let next = { ...activeIndicators };
    if (t.startsWith("ovl:")) {
      const oid = t.slice(4);
      next.indicatorOverlays = withoutOverlay(next.indicatorOverlays ?? [], oid);
      if (!next.indicatorOverlays.length) delete next.indicatorOverlays;
    } else {
      const { baseId, group } = parseSubChartKey(stripReg(t));
      next = setInstances(next, baseId, getInstances(next, baseId).filter((i) => effGroup(i) !== group));
    }
    if (next.hiddenSubCharts?.includes(t)) {
      const rest = next.hiddenSubCharts.filter((x) => x !== t);
      next.hiddenSubCharts = rest.length ? rest : undefined;
    }
    if (next.subTransforms?.[t]) next = withSubTransform(next, t, { t: "raw", w: 0 });
    onChangeIndicators(next);
  }, [onChangeIndicators, activeIndicators]);

  // Eye on a sub-pane: hide it but keep the indicator's settings (restore from
  // the Indicators panel's "Hidden Sub-Panes" row).
  const hideSub = useCallback((t: PairsSubChartType) => {
    if (!onChangeIndicators) return;
    const hidden = activeIndicators.hiddenSubCharts ?? [];
    const nextHidden = hidden.includes(t) ? hidden.filter((x) => x !== t) : [...hidden, t];
    onChangeIndicators({ ...activeIndicators, hiddenSubCharts: nextHidden.length ? nextHidden : undefined });
  }, [onChangeIndicators, activeIndicators]);

  // Source sub-panes publish their displayed primary series; derived overlay
  // panes ("ovl:<id>") read it — see the Charts-tab pane-overlay machinery.
  const subPrimaryRef = useRef(new Map<string, PublishedSource>());
  const [, setSubPrimaryVer] = useState(0);
  const handleSubPrimaryData = useCallback((t: string, data: PublishedSource) => {
    const prev = subPrimaryRef.current.get(t);
    if (prev && publishedSig(prev) === publishedSig(data)) return;
    subPrimaryRef.current.set(t, data);
    setSubPrimaryVer((v) => v + 1);
  }, []);

  return (
    <div
      className={`flex flex-col ${
        isMaximized
          ? "fixed inset-0 z-50 bg-background"
          : effectiveFlexHeight
            ? "w-full h-full border border-border/30 min-h-0 overflow-hidden"
            : "border-b border-border/30"
      }`}
      onDoubleClick={() => onMaximize(isMaximized ? null : id)}
    >
      <div className="flex items-center gap-2 px-3 py-1 bg-card/50 flex-shrink-0">
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
          {title}
        </span>
        {secondaryLabel && (
          <span className="text-[10px] text-muted-foreground dark:text-muted-foreground/85">
            {secondaryLabel}
          </span>
        )}
        <div className="flex-1" />
        {/* Per-chart display frequency (daily source -> weekly/monthly bars) */}
        <div className="flex items-center gap-px" onClick={(e) => e.stopPropagation()}>
          {(["chart", "weekly", "monthly"] as const).filter((f) => f === "chart" || (nativeBars === "daily" || (nativeBars === "weekly" && f === "monthly"))).map((f) => (
            <button
              key={f}
              className={`text-[9px] font-mono font-bold px-1 py-0.5 rounded transition-colors ${
                chartFreq === f
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground dark:text-muted-foreground/85 hover:text-muted-foreground bg-transparent"
              }`}
              onClick={() => setChartFreq(f)}
              title={f === "chart" ? `Native (${nativeBars}) bars` : `Downsample this chart to ${f === "weekly" ? "weekly" : "calendar-month"} period-end bars`}
              data-testid={`pairs-chart-${id}-freq-${f}`}
            >
              {f === "chart" ? (nativeBars === "weekly" ? "W" : nativeBars === "monthly" ? "M" : "D") : f === "weekly" ? "W" : "M"}
            </button>
          ))}
        </div>
        <button
          className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded transition-colors ${
            logScale
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground dark:text-muted-foreground/85 hover:text-muted-foreground bg-transparent"
          }`}
          onClick={(e) => { e.stopPropagation(); setLogScale(!logScale); }}
          title="Toggle logarithmic scale"
          data-testid={`pairs-chart-${id}-log`}
        >
          LOG
        </button>
        <div onClick={(e) => e.stopPropagation()}>
          <ExportMenu
            getChart={() => chartRef.current}
            label={`Pairs_${title}`}
          />
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-5 w-5 p-0"
          onClick={(e) => { e.stopPropagation(); onMaximize(isMaximized ? null : id); }}
          title={isMaximized ? "Restore" : "Maximize"}
        >
          {isMaximized ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
        </Button>
        {onRemove && (
          <Button
            variant="ghost"
            size="sm"
            className="h-5 w-5 p-0 text-muted-foreground hover:text-red-400"
            onClick={(e) => { e.stopPropagation(); onRemove(); }}
            title="Remove plot"
            data-testid={`pairs-chart-${id}-remove`}
          >
            <X className="w-3 h-3" />
          </Button>
        )}
      </div>
      {/* lightweight-charts does not reliably emit a final crosshairMove on
          pointer exit, so clear the readout on DOM mouseleave (as ChartPane does). */}
      <div
        style={effMaxSub ? undefined : effectiveFlexHeight ? { flex: 1 } : { height }}
        className={`relative ${effMaxSub ? "hidden" : effectiveFlexHeight ? "flex-1 min-h-0" : ""}`}
        onMouseLeave={() => setHoverReadout(null)}
      >
        <div ref={containerRef} className="w-full h-full" />
        {/* In-plot crosshair readout (same style as the Charts tab panes) */}
        {hoverReadout && hoverReadout.items.length > 0 && (
          <div
            className="absolute left-1/2 -translate-x-1/2 top-1.5 z-20 flex items-center gap-2 text-[10px] font-mono tabular-nums bg-background/85 px-1.5 py-0.5 rounded pointer-events-none max-w-[calc(100%-1rem)] overflow-hidden"
            data-testid={`pairs-chart-${id}-readout`}
          >
            <span className="text-muted-foreground dark:text-muted-foreground/85">{hoverReadout.time}</span>
            {hoverReadout.items.map((it, i) => (
              <span key={i} className="whitespace-nowrap">
                <span style={{ color: guardText(it.color) }}>{it.label}</span>{" "}
                <span className="text-foreground font-semibold">{fmtReadoutVal(it.value)}</span>
              </span>
            ))}
          </div>
        )}
      </div>
      {/* Sub-pane indicator charts (MACD, RSI, Stochastic, ROC, ATR, OBV, registry).
          Double-click one (or its expand button) to fill the plot; drag a top
          border to resize — same behavior as the Charts tab. */}
      {subPanes.map(desc => {
        const sc = desc.subKey;
        const ovlDef = sc.startsWith("ovl:")
          ? (activeIndicators.indicatorOverlays ?? []).find(o => `ovl:${o.id}` === sc) ?? null
          : null;
        const ovlSrc = ovlDef ? subPrimaryRef.current.get(ovlDef.source) : undefined;
        const ovlPick = ovlDef ? pickSourceLine(ovlSrc, ovlDef.sourceLine) : undefined;
        const isMaxSub = effMaxSub === sc;
        const hiddenWhileMax = effMaxSub !== null && !isMaxSub;
        return (
          <div key={sc} className={hiddenWhileMax ? "hidden" : "contents"}>
            <PairsSubIndicatorChart
              type={sc}
              indKey={desc.baseId}
              instances={desc.instances}
              freqSources={freqSources}
              closeData={finiteData}
              axisTimes={axisTimes}
              activeIndicators={activeIndicators}
              parentChart={chartRef.current}
              parentSeries={mainSeriesRef.current}
              overlayDef={ovlDef}
              sourceData={ovlPick?.data as DataPoint[] | undefined}
              sourceLineLabel={ovlSrc && ovlSrc.lines.length > 1 ? ovlPick?.label : undefined}
              onPrimaryData={handleSubPrimaryData}
              lookbackEntries={pairsSubLookback[sc]}
              isMaximized={isMaxSub}
              onToggleMaximize={() => setMaxSub((cur) => (cur === sc ? null : sc))}
              onClose={onChangeIndicators ? () => { setMaxSub((cur) => (cur === sc ? null : cur)); closeSub(sc); } : undefined}
              onHide={onChangeIndicators ? () => { setMaxSub((cur) => (cur === sc ? null : cur)); hideSub(sc); } : undefined}
              transformSetting={activeIndicators.subTransforms?.[sc]}
              onTransformSetting={onChangeIndicators ? (s) => onChangeIndicators(withSubTransform(activeIndicators, sc, s)) : undefined}
              onReorder={onChangeIndicators && !sc.startsWith("ovl:") ? (dir) => {
                // Swap with the adjacent BASE pane; ovl panes follow their
                // source automatically (interleaved after sorting).
                const baseKeys = subPaneDescs.filter((d) => !d.subKey.startsWith("ovl:")).map((d) => d.subKey as string);
                const idx = baseKeys.indexOf(sc);
                const j = idx + dir;
                if (idx < 0 || j < 0 || j >= baseKeys.length) return;
                const next = [...baseKeys];
                [next[idx], next[j]] = [next[j], next[idx]];
                onChangeIndicators({ ...activeIndicators, subPaneOrder: next });
              } : undefined}
              height={subHeights[sc]}
              onResizeStart={(defaultH, e) => startSubResize(sc, defaultH, e)}
            />
          </div>
        );
      })}
    </div>
  );
}
