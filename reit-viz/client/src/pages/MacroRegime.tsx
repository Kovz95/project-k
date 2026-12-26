// Reconstructed from recovered-bundle/MacroRegime-DwnEMx4A.js on 2026-06-11
import { useState, useEffect, useMemo, useRef, useCallback, Fragment } from "react";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { createChart, ColorType, CrosshairMode, AreaSeries, LineSeries } from "lightweight-charts";
import { createThemedChart } from "@/lib/themedChart";
import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { PANE_HANDLERS, PANE_TIME_SCALE } from "@/lib/chartView";
import { useAppContext } from "@/lib/appContext";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { RefreshCw, Info, SortAsc, SortDesc, Minus, TrendingUp } from "lucide-react";
import IndicatorsPanel, { cloneIndicators } from "@/components/IndicatorsPanel";
import { renderBandIndicators } from "@/lib/bandIndicators";
import { useAlertStoreRev } from "@/lib/indicatorInstances";
import type { ActiveIndicators } from "@/components/ChartPane";
import { ArrowUpDown } from "@/components/ui/icons";
import { useGridColor } from "@/lib/gridPref";
import GridProminenceToggle from "@/components/GridProminenceToggle";
import { useColumnFilters, type ColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Hinted } from "@/components/Hinted";
import type { Hint } from "@/lib/hints/types";
import { useGroupScope } from "@/lib/useGroupScope";
import { GroupRunNote, GroupScopeSlot } from "@/components/GroupScopeSlot";
import { basketSymbolOf } from "@/lib/basketMembers";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { getTickers } from "@/lib/dataService";
import { useQuery } from "@tanstack/react-query";
import MetricChangeControl from "@/components/MetricChangeControl";
import { metricView, fmtChange, changeTone, type MetricView } from "@/lib/metricView";
import { normalizeMetricParam, parseChangeParam, type ChangeMode } from "@shared/metricChange";
import type { CoarseRegime, TickerRegimeStat } from "@/lib/macroRegimeStats";
import "@/lib/hints/macroRegime"; // registers the mreg-* hints
import {
  aggregateByRegime, COARSE_META, COARSE_ORDER, GRANULAR_META, GRANULAR_REGIMES, loadMacroRegime, loadRegimeStats, REGIME_STAT_LABEL, regimeRowsOf, regimeStatText, sortRegimeRows, toCoarseRegime, toIntensity, transitionsOf, type GranularRegime, type LatestPt, type NowcastInfo, type PerTickerRow, type RegimeClassification, type RegimeEpisode, type RegimeStatText, type RegimeTransition,
} from "@/lib/macroRegime";
import { CONFIRM_MONTHS, MACRO_REGIME_DEFAULTS } from "@/lib/macroRegimeDefaults";

import { guardText } from "@/lib/chartTheme";

const fmtNum = (v: number, dp = 2) => Number.isFinite(v) ? v.toFixed(dp) : "—";
const fmtPct = (v: number, dp = 1) => Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(dp)}%` : "—";

// ── Sub-components ────────────────────────────────────────────────────────────

interface StatCardProps {
  label: string;
  value: string;
  delta?: number;
  deltaSuffix?: string;
  /** The regime month this value belongs to (e.g. "Jul 2026"). */
  asOf?: string;
  /** Today's (newest available) reading, shown when newer than the regime month. */
  latest?: { value: string; date: string } | null;
}

/** "2026-07-01" → "Jul 2026"; with `day`, "Oct 1, 2026". */
function fmtMonth(iso: string | undefined, day = false): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10).padEnd(10, "-01").slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", day ? { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" } : { month: "short", year: "numeric", timeZone: "UTC" });
}

function StatCard({ label, value, delta, deltaSuffix, asOf, latest }: StatCardProps) {
  const trend = delta == null || !Number.isFinite(delta) ? "flat" : delta > 0.05 ? "up" : delta < -0.05 ? "down" : "flat";
  const Icon = trend === "up" ? SortAsc : trend === "down" ? SortDesc : Minus;
  const colorClass = trend === "up" ? "text-emerald-400" : trend === "down" ? "text-red-400" : "text-muted-foreground";
  return (
    <div className="rounded-md p-3 border border-border bg-card">
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
        {asOf && <div className="text-[10px] text-muted-foreground dark:text-muted-foreground/85" data-testid={`readout-asof-${label.toLowerCase().replace(/\s+/g, "-")}`}>as of {asOf}</div>}
      </div>
      <div className="text-lg font-bold font-mono mt-0.5" data-testid={`readout-${label.toLowerCase().replace(/\s+/g, "-")}`}>
        {value}
      </div>
      {delta !== undefined && Number.isFinite(delta) && (
        <div className={`text-[11px] font-mono flex items-center gap-1 mt-0.5 ${colorClass}`}>
          <Icon className="w-3 h-3" />
          {(delta >= 0 ? "+" : "") + delta.toFixed(2)}
          {deltaSuffix && <span className="text-muted-foreground ml-0.5">{deltaSuffix}</span>}
        </div>
      )}
      {latest && (
        <div className="text-[11px] font-mono mt-1 text-muted-foreground" data-testid={`readout-latest-${label.toLowerCase().replace(/\s+/g, "-")}`}>
          Latest <span className="text-foreground">{latest.value}</span> · {latest.date}
        </div>
      )}
    </div>
  );
}

interface StatCellProps { label: string; value: string }
function StatCell({ label, value }: StatCellProps) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] uppercase tracking-wider text-muted-foreground dark:text-muted-foreground/85">{label}</span>
      <span className="text-foreground">{value}</span>
    </div>
  );
}

interface GaugeMoveInfo {
  kind: "growth" | "inflation";
  moveSigned: number;
  moveAbs: number;
  currentValue: number;
  targetValue: number;
  direction: "rise" | "fall" | "hold";
  label: string;
}

function buildMoveInfo(kind: "growth" | "inflation", moveSigned: number, currentValue: number): GaugeMoveInfo {
  return {
    kind, moveSigned, moveAbs: Math.abs(moveSigned), currentValue,
    targetValue: currentValue + moveSigned,
    direction: moveSigned > 0 ? "rise" : moveSigned < 0 ? "fall" : "hold",
    label: kind === "growth" ? "Growth Δ" : "Inflation Δ",
  };
}

interface GaugeBarProps {
  kind: string;
  currentValue: number;
  moveSigned: number;
  domain: number;
  color: string;
}

function GaugeBar({ kind, currentValue, moveSigned, domain, color }: GaugeBarProps) {
  const toX = (v: number) => (Math.max(-domain, Math.min(domain, v)) + domain) / (2 * domain) * 100;
  const moveAbs = Math.abs(moveSigned);
  const dir = moveSigned > 0 ? "rise" : moveSigned < 0 ? "fall" : "hold";
  const cx = toX(currentValue), zeroX = toX(0);
  const barLeft = Math.min(cx, zeroX), barWidth = Math.max(cx, zeroX) - Math.min(cx, zeroX);
  const label = kind === "growth" ? "Growth Δ" : "Inflation Δ";
  const stateText = currentValue > 0 ? "rising" : currentValue < 0 ? "falling" : "flat";
  const desc = moveAbs === 0
    ? `${label} already on the right side (${currentValue.toFixed(2)}pp, ${stateText})`
    : `${label}: ${currentValue.toFixed(2)}pp → needs to ${dir} ${moveAbs.toFixed(2)}pp → 0.00pp`;
  return (
    <div>
      <div className="relative h-4 rounded-sm bg-secondary/60 overflow-hidden">
        {moveAbs > 0 && (
          <div className="absolute top-0 bottom-0 opacity-45" style={{ left: `${barLeft}%`, width: `${barWidth}%`, background: color }} />
        )}
        <div className="absolute top-0 bottom-0 w-px bg-foreground/60" style={{ left: `${zeroX}%` }} title="Regime boundary (0pp)" />
        <div className="absolute top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full border-2 border-background" style={{ left: `calc(${cx}% - 5px)`, background: color }} title={`Current ${label} = ${currentValue.toFixed(2)}pp`} />
        <span className="absolute left-1 top-1/2 -translate-y-1/2 text-[8px] font-mono text-muted-foreground pointer-events-none">{(-domain).toFixed(1)}</span>
        <span className="absolute right-1 top-1/2 -translate-y-1/2 text-[8px] font-mono text-muted-foreground pointer-events-none">+{domain.toFixed(1)}</span>
      </div>
      <div className="text-[10.5px] font-mono text-foreground/85 mt-1 leading-snug">{desc}</div>
    </div>
  );
}

interface TransitionPanelProps {
  transitions: RegimeTransition[];
  growthDelta: number;
  inflationDelta: number;
}

function TransitionPanel({ transitions, growthDelta, inflationDelta }: TransitionPanelProps) {
  const domain = Math.max(1, Math.abs(growthDelta) * 1.4, Math.abs(inflationDelta) * 1.4, ...transitions.map(t => Math.abs(t.growthMove)), ...transitions.map(t => Math.abs(t.inflationMove)));
  return (
    <div className="space-y-3">
      {transitions.map(t => {
        const meta = COARSE_META[t.to];
        const primaryInfo = buildMoveInfo(t.driver, t.driver === "growth" ? t.growthMove : t.inflationMove, t.driver === "growth" ? growthDelta : inflationDelta);
        const secondaryDriver = t.driver === "growth" ? "inflation" : "growth";
        const secondaryMove = t.driver === "growth" ? t.inflationMove : t.growthMove;
        const secondaryInfo = Math.abs(secondaryMove) > 0 ? buildMoveInfo(secondaryDriver, secondaryMove, t.driver === "growth" ? inflationDelta : growthDelta) : null;
        const distText = primaryInfo.moveAbs === 0 && (!secondaryInfo || secondaryInfo.moveAbs === 0)
          ? "at the boundary right now"
          : `${primaryInfo.moveAbs.toFixed(2)}pp away${secondaryInfo ? " (plus inflation flip)" : ""}`;
        return (
          <div key={t.to} data-testid={`gauge-${t.to.toLowerCase()}`} className="rounded-md border bg-card p-2.5" style={{ borderColor: meta.color + "55" }}>
            <div className="flex items-baseline justify-between gap-2 mb-1.5">
              <span className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: meta.color }} />
                <span className="text-[12px] font-semibold" style={{ color: guardText(meta.color) }}>Flip to {meta.label}</span>
              </span>
              <span className="text-[11px] font-mono font-semibold" style={{ color: primaryInfo.moveAbs === 0 ? undefined : guardText(meta.color) }}>{distText}</span>
            </div>
            <GaugeBar kind={primaryInfo.kind} currentValue={primaryInfo.currentValue} moveSigned={primaryInfo.moveSigned} domain={domain} color={meta.color} />
            {secondaryInfo && (
              <div className="mt-2">
                <div className="text-[10px] text-muted-foreground mb-0.5 italic">and also…</div>
                <GaugeBar kind={secondaryInfo.kind} currentValue={secondaryInfo.currentValue} moveSigned={secondaryInfo.moveSigned} domain={domain} color={meta.color} />
              </div>
            )}
          </div>
        );
      })}
      <div className="text-[10px] text-muted-foreground leading-snug pt-1">
        Each bar tracks the 6-month change in YoY (Δ). The vertical line at 0pp is the regime boundary — cross it and the family flips. "Distance" is how many percentage points the signal still needs to travel.
      </div>
    </div>
  );
}

interface TrajectoryScatterProps {
  trajectory: RegimeClassification[];
  intensityCutoff: number;
}

function arrowheadPoints(x1: number, y1: number, x2: number, y2: number, size: number): string {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / len, uy = dy / len;
  const px = -uy, py = ux;
  const tip = { x: x2, y: y2 };
  const left = { x: x2 - ux * size + px * (size / 2), y: y2 - uy * size + py * (size / 2) };
  const right = { x: x2 - ux * size - px * (size / 2), y: y2 - uy * size - py * (size / 2) };
  return `${tip.x},${tip.y} ${left.x},${left.y} ${right.x},${right.y}`;
}

function TrajectoryScatter({ trajectory, intensityCutoff }: TrajectoryScatterProps) {
  const gDeltas = trajectory.map(c => c.growthDelta);
  const iDeltas = trajectory.map(c => c.inflationDelta);
  const maxVal = Math.max(1.5, intensityCutoff * 1.5, ...gDeltas.map(Math.abs), ...iDeltas.map(Math.abs));
  const toSvgX = (v: number) => 28 + (v + maxVal) / (2 * maxVal) * 264;
  const toSvgY = (v: number) => 292 - (v + maxVal) / (2 * maxVal) * 264;
  const cx = toSvgX(0), cy = toSvgY(0);
  const strongX = toSvgX(intensityCutoff), weakX = toSvgX(-intensityCutoff);
  const strongY = toSvgY(intensityCutoff), weakY = toSvgY(-intensityCutoff);
  const points = trajectory.map(c => ({
    x: toSvgX(c.growthDelta),
    y: toSvgY(c.inflationDelta),
    month: c.month,
    smoothed: c.smoothedGranular,
    rawFamily: c.rawRegime,
  }));
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  const lastMeta = last ? GRANULAR_META[last.smoothed] : null;
  const lastFamily = last ? toCoarseRegime(last.smoothed) : null;
  const lastRawFamily = last?.rawFamily ?? null;
  const familyMismatch = lastFamily !== null && lastRawFamily !== null && lastFamily !== lastRawFamily;

  interface QuadRectProps { x1: number; y1: number; x2: number; y2: number; fill: string }
  function QuadRect({ x1, y1, x2, y2, fill }: QuadRectProps) {
    const x = Math.min(x1, x2), y = Math.min(y1, y2);
    const w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
    if (w <= 0 || h <= 0) return null;
    return <rect x={x} y={y} width={w} height={h} fill={fill} />;
  }

  return (
    <div className="rounded-md border border-border bg-card p-2 h-full">
      <div className="flex items-center gap-2 px-1 mb-1">
        <span className="text-xs font-semibold">Trajectory (last 24m)</span>
        <span className="text-[11px] text-muted-foreground ml-auto flex items-center gap-1">
          <Info className="w-3 h-3" />Δ GDP YoY × Δ CPI YoY (6m)
        </span>
      </div>
      <svg viewBox="0 0 320 320" className="w-full max-h-[360px]" data-testid="quadrant-scatter">
        <QuadRect x1={cx} y1={cy} x2={strongX} y2={weakY} fill={GRANULAR_META.MILD_GOLDILOCKS.bg} />
        <QuadRect x1={strongX} y1={cy} x2={292} y2={292} fill={GRANULAR_META.STRONG_GOLDILOCKS.bg} />
        <QuadRect x1={cx} y1={weakY} x2={strongX} y2={292} fill={GRANULAR_META.STRONG_GOLDILOCKS.bg} />
        <QuadRect x1={cx} y1={strongY} x2={strongX} y2={cy} fill={GRANULAR_META.MILD_REFLATION.bg} />
        <QuadRect x1={strongX} y1={28} x2={292} y2={cy} fill={GRANULAR_META.STRONG_REFLATION.bg} />
        <QuadRect x1={cx} y1={28} x2={strongX} y2={strongY} fill={GRANULAR_META.STRONG_REFLATION.bg} />
        <QuadRect x1={weakX} y1={strongY} x2={cx} y2={cy} fill={GRANULAR_META.MILD_STAGFLATION.bg} />
        <QuadRect x1={28} y1={28} x2={weakX} y2={cy} fill={GRANULAR_META.STRONG_STAGFLATION.bg} />
        <QuadRect x1={weakX} y1={28} x2={cx} y2={strongY} fill={GRANULAR_META.STRONG_STAGFLATION.bg} />
        <QuadRect x1={weakX} y1={cy} x2={cx} y2={weakY} fill={GRANULAR_META.MILD_DEFLATION.bg} />
        <QuadRect x1={28} y1={cy} x2={weakX} y2={292} fill={GRANULAR_META.STRONG_DEFLATION.bg} />
        <QuadRect x1={weakX} y1={weakY} x2={cx} y2={292} fill={GRANULAR_META.STRONG_DEFLATION.bg} />
        <line x1={28} y1={cy} x2={292} y2={cy} stroke="rgba(148,163,184,0.6)" strokeWidth={1} />
        <line x1={cx} y1={28} x2={cx} y2={292} stroke="rgba(148,163,184,0.6)" strokeWidth={1} />
        <line x1={strongX} y1={28} x2={strongX} y2={292} stroke="rgba(148,163,184,0.25)" strokeWidth={1} strokeDasharray="3 3" />
        <line x1={weakX} y1={28} x2={weakX} y2={292} stroke="rgba(148,163,184,0.25)" strokeWidth={1} strokeDasharray="3 3" />
        <line x1={28} y1={strongY} x2={292} y2={strongY} stroke="rgba(148,163,184,0.25)" strokeWidth={1} strokeDasharray="3 3" />
        <line x1={28} y1={weakY} x2={292} y2={weakY} stroke="rgba(148,163,184,0.25)" strokeWidth={1} strokeDasharray="3 3" />
        <text x={288} y={40} textAnchor="end" fontSize="9" fill={guardText(COARSE_META.REFLATION.color)} fontWeight="600">REFLATION</text>
        <text x={32} y={40} textAnchor="start" fontSize="9" fill={guardText(COARSE_META.STAGFLATION.color)} fontWeight="600">STAGFLATION</text>
        <text x={288} y={286} textAnchor="end" fontSize="9" fill={guardText(COARSE_META.GOLDILOCKS.color)} fontWeight="600">GOLDILOCKS</text>
        <text x={32} y={286} textAnchor="start" fontSize="9" fill={guardText(COARSE_META.DEFLATION.color)} fontWeight="600">DEFLATION</text>
        <text x={292} y={cy - 3} textAnchor="end" fontSize="8" fill="rgb(var(--c-slate-400))">+Δ GDP YoY</text>
        <text x={cx + 4} y={36} textAnchor="start" fontSize="8" fill="rgb(var(--c-slate-400))">+Δ CPI YoY</text>
        <text x={cx - 4} y={cy + 12} textAnchor="end" fontSize="8" fill="rgb(var(--c-slate-400))">0</text>
        {points.slice(1).map((p, i) => {
          const prevPt = points[i];
          const op = 0.15 + 0.85 * (i + 1) / points.length;
          return <line key={`seg-${i}`} x1={prevPt.x} y1={prevPt.y} x2={p.x} y2={p.y} stroke="rgb(var(--c-slate-200))" strokeWidth={1.5} strokeOpacity={op} />;
        })}
        {points.map((p, i) => {
          const op = 0.35 + 0.65 * (i + 1) / points.length;
          const isLast = i === points.length - 1;
          const color = GRANULAR_META[p.smoothed].color;
          return <circle key={`pt-${i}`} cx={p.x} cy={p.y} r={isLast ? 6 : 3} fill={color} fillOpacity={op} stroke={isLast ? "#0f172a" : "none"} strokeWidth={isLast ? 2 : 0} />;
        })}
        {prev && last && (
          <polygon points={arrowheadPoints(prev.x, prev.y, last.x, last.y, 8)} fill="rgb(var(--ink))" />
        )}
        {points.length > 0 && (
          <text x={points[0].x + 6} y={points[0].y + 3} fontSize="8" className="fill-slate-500 dark:fill-slate-400">{points[0].month.slice(0, 7)}</text>
        )}
        {last && (
          <text x={last.x + 8} y={last.y + 3} fontSize="9" fill={guardText(lastMeta?.color) ?? "rgb(var(--ink))"} fontWeight="700" data-testid="quadrant-current-label">{trajectory[trajectory.length - 1].month.slice(0, 7)}</text>
        )}
      </svg>
      <div className="text-[10px] text-muted-foreground px-1 mt-1 leading-tight">
        Dashed lines = Mild/Strong threshold (±{intensityCutoff.toFixed(2)}pp). Solid axes = regime boundaries.
        {familyMismatch && lastFamily && lastRawFamily && (
          <span className="block mt-0.5 text-amber-400 dark:text-amber-400/80">
            Latest raw point sits in {lastRawFamily.toLowerCase()} territory; smoothed regime is still {lastFamily.toLowerCase()} (awaiting confirmation).
          </span>
        )}
      </div>
    </div>
  );
}

interface RegimeTimelineProps {
  classifications: RegimeClassification[];
  episodes: RegimeEpisode[];
  granularEpisodes: RegimeEpisode[];
  shading: "coarse" | "granular";
  /** Canonical indicators-panel config — rendered on the GDP-YoY line via the
   *  shared band renderer (lib/bandIndicators). */
  activeIndicators?: ActiveIndicators;
}

function RegimeTimeline({ classifications, episodes, granularEpisodes, shading, activeIndicators }: RegimeTimelineProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<{ bands: ISeriesApi<"Area">[]; growth?: ISeriesApi<"Line">; inflation?: ISeriesApi<"Line"> }>({ bands: [] });
  const gridColor = useGridColor("rgba(148,163,184,0.08)");
  // View preservation across the theme-driven recreate below and the shading toggle
  // that only re-runs the draw effect (see the two effects). Without this, a theme
  // flip or a coarse/granular toggle snapped pan/zoom back to full range.
  const savedRangeRef = useRef<ReturnType<ReturnType<IChartApi["timeScale"]>["getVisibleLogicalRange"]> | null>(null);
  const dataFpRef = useRef<string | null>(null);
  const recreatedRef = useRef(false);

  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createThemedChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#94a3b8",
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "rgba(148,163,184,0.2)" },
      timeScale: { borderColor: "rgba(148,163,184,0.2)", ...PANE_TIME_SCALE },
      ...PANE_HANDLERS,
      autoSize: true,
    });
    chartRef.current = chart;
    recreatedRef.current = true; // tell the draw effect to restore the saved view
    return () => {
      try { const r = chart.timeScale().getVisibleLogicalRange(); if (r) savedRangeRef.current = r; } catch {}
      chart.remove();
      chartRef.current = null;
      seriesRef.current = { bands: [] };
    };
  }, [gridColor]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || classifications.length === 0) return;
    if (seriesRef.current.growth) chart.removeSeries(seriesRef.current.growth);
    if (seriesRef.current.inflation) chart.removeSeries(seriesRef.current.inflation);
    for (const b of seriesRef.current.bands) chart.removeSeries(b);
    seriesRef.current = { bands: [] };

    const allVals = classifications.flatMap(c => [c.growthYoY, c.inflationYoY]);
    const lo = Math.min(-2, ...allVals.filter(Number.isFinite));
    const hi = Math.max(10, ...allVals.filter(Number.isFinite));
    const bandDefs = shading === "coarse"
      ? episodes.map(ep => ({ start: ep.start, end: ep.end, bg: COARSE_META[ep.regime as CoarseRegime].bg }))
      : granularEpisodes.map(ep => ({ start: ep.start, end: ep.end, bg: GRANULAR_META[ep.regime as GranularRegime].bg }));

    for (const def of bandDefs) {
      const start = def.start;
      const end = def.end;
      const months = classifications.filter(c => c.month >= start && c.month <= end).map(c => c.month);
      if (months.length === 0) continue;
      const bandData = months.map(m => ({ time: m, value: hi }));
      const bandSeries = chart.addSeries(AreaSeries, {
        topColor: def.bg,
        bottomColor: def.bg,
        lineColor: "transparent",
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      (bandSeries as ISeriesApi<"Area">).setData(bandData as never);
      bandSeries.priceScale().applyOptions({ autoScale: false });
      seriesRef.current.bands.push(bandSeries as ISeriesApi<"Area">);
    }

    const growthSeries = chart.addSeries(LineSeries, {
      color: "#10b981",
      lineWidth: 2,
      title: "",
      priceLineVisible: false,
      lastValueVisible: true,
    });
    growthSeries.setData(classifications.filter(c => Number.isFinite(c.growthYoY)).map(c => ({ time: c.month, value: c.growthYoY })) as never);
    seriesRef.current.growth = growthSeries as ISeriesApi<"Line">;

    const inflationSeries = chart.addSeries(LineSeries, {
      color: "#f59e0b",
      lineWidth: 2,
      title: "",
      priceLineVisible: false,
      lastValueVisible: true,
    });
    inflationSeries.setData(classifications.filter(c => Number.isFinite(c.inflationYoY)).map(c => ({ time: c.month, value: c.inflationYoY })) as never);
    seriesRef.current.inflation = inflationSeries as ISeriesApi<"Line">;
    chart.priceScale("right").applyOptions({ autoScale: false, mode: 0 });

    const scaleSeries = chart.addSeries(LineSeries, {
      color: "transparent",
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    const span = hi - lo;
    const bounds = { lo: lo - 0.05 * span, hi: hi + 0.05 * span };
    scaleSeries.setData([
      { time: classifications[0].month, value: bounds.lo },
      { time: classifications[classifications.length - 1].month, value: bounds.hi },
    ] as never);
    seriesRef.current.bands.push(scaleSeries as unknown as ISeriesApi<"Area">);

    // Reframe only when the underlying classifications change. A shading toggle
    // (coarse/granular) re-runs this effect without changing the line data, and a
    // theme flip recreated the chart above — in both cases keep the user's view.
    const last = classifications[classifications.length - 1];
    const fp = `${classifications.length}:${last?.month ?? ""}:${last?.growthYoY ?? ""}:${last?.inflationYoY ?? ""}`;
    const dataChanged = fp !== dataFpRef.current;
    dataFpRef.current = fp;
    if (recreatedRef.current) {
      recreatedRef.current = false;
      if (!dataChanged && savedRangeRef.current) {
        try { chart.timeScale().setVisibleLogicalRange(savedRangeRef.current); }
        catch { chart.timeScale().fitContent(); }
      } else {
        chart.timeScale().fitContent();
      }
    } else if (dataChanged) {
      chart.timeScale().fitContent();
    } // else: same chart + same data (shading toggle) → leave view untouched
  }, [classifications, episodes, granularEpisodes, shading, gridColor]);

  // Indicators (canonical panel) on the GDP-YoY line — the chart persists, so
  // remove this effect's own series before re-rendering. Declared after the
  // draw effect so a gridColor recreate re-adds indicators on the new chart.
  const indicatorSeriesRefs = useRef<ISeriesApi<any>[]>([]);
  const indicatorsKey = JSON.stringify(activeIndicators ?? {});
  const alertRev = useAlertStoreRev(activeIndicators); // the Alert store's server answers
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const s of indicatorSeriesRefs.current) { try { chart.removeSeries(s); } catch {} }
    indicatorSeriesRefs.current = [];
    if (!activeIndicators || Object.keys(activeIndicators).length === 0) return;
    const data = classifications
      .filter((c) => Number.isFinite(c.growthYoY))
      .map((c) => ({ time: c.month, value: c.growthYoY }));
    try {
      renderBandIndicators(chart, data, activeIndicators, (s) => indicatorSeriesRefs.current.push(s));
    } catch { /* indicators must never blank the regime chart */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classifications, indicatorsKey, gridColor, alertRev]);

  return (
    <div className="rounded-md border border-border bg-card p-2">
      <div className="flex items-center gap-3 px-1 mb-1">
        <span className="text-xs font-semibold">Regime timeline</span>
        <span className="flex items-center gap-1.5 text-[11px]">
          <span className="inline-block w-3 h-0.5 bg-emerald-500" />GDP YoY
        </span>
        <span className="flex items-center gap-1.5 text-[11px]">
          <span className="inline-block w-3 h-0.5 bg-amber-500" />CPI YoY
        </span>
        <span className="text-[11px] text-muted-foreground ml-auto flex items-center gap-1">
          <Info className="w-3 h-3" />Background shading = smoothed regime
        </span>
      </div>
      <div ref={containerRef} className="w-full h-[360px]" />
    </div>
  );
}

// Column filters for the per-ticker table — keys match the sort keys
// (`${regime}:annReturn` etc.). annualizedReturn / hitRate are already in display units.
function perTickerFilterColumns(t: RegimeStatText): FilterColumn<PerTickerRow>[] {
  return [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
    ...COARSE_ORDER.flatMap((reg): FilterColumn<PerTickerRow>[] => [
      { key: `${reg}:annReturn`, type: "num", label: `${COARSE_META[reg].label} · ${t.label.annReturn}`, get: (r) => r.byR[reg]?.annualizedReturn },
      { key: `${reg}:hitRate`, type: "num", label: `${COARSE_META[reg].label} · ${t.label.hitRate}`, get: (r) => r.byR[reg]?.hitRate },
      ...(t.sharpe ? [{ key: `${reg}:sharpe`, type: "num" as const, label: `${COARSE_META[reg].label} · ${t.label.sharpe}`, get: (r: PerTickerRow) => r.byR[reg]?.sharpe }] : []),
    ]),
  ];
}

interface PerTickerTableProps {
  rows: PerTickerRow[];
  /** Rows before column filters (for filter popovers / empty state). */
  baseRows: PerTickerRow[];
  cf: ColumnFilters<PerTickerRow>;
  sortColumn: string;
  sortDir: "asc" | "desc";
  onSort: (col: string) => void;
  /** Headers / hover text / Sharpe visibility for the run (price = the original constants). */
  text: RegimeStatText;
  mv: MetricView;
}

interface SortableHeaderProps {
  label: string;
  column: string;
  sortColumn: string;
  sortDir: "asc" | "desc";
  onSort: (col: string) => void;
  className?: string;
  align?: "left" | "center" | "right";
  testId?: string;
  /** Hover definition (replaces the old "Sort by …" title). */
  hint?: Hint;
}

function SortableHeader({ label, column, sortColumn, sortDir, onSort, className = "", align = "right", testId, hint }: SortableHeaderProps) {
  const active = sortColumn === column;
  const Icon = active ? (sortDir === "asc" ? SortAsc : SortDesc) : ArrowUpDown;
  const justify = align === "left" ? "justify-start" : align === "center" ? "justify-center" : "justify-end";
  return (
    <button
      type="button"
      onClick={() => onSort(column)}
      className={`w-full inline-flex items-center gap-1 ${justify} cursor-pointer select-none transition-colors ${active ? "text-foreground" : "text-muted-foreground hover:text-foreground"} ${className}`}
      data-testid={testId}
      title={hint ? undefined : `Sort by ${label}`}
    >
      {hint
        ? <Hinted id={`macro-regime-col-${column.replace(":", "-").toLowerCase()}`} hint={hint} span><span className="whitespace-normal leading-tight text-right">{label}</span></Hinted>
        : <span>{label}</span>}
      <Icon className={`w-3 h-3 ${active ? "opacity-100" : "opacity-40"}`} />
    </button>
  );
}

function PerTickerTable({ rows, baseRows, cf, sortColumn, sortDir, onSort, text, mv }: PerTickerTableProps) {
  const nCols = text.sharpe ? 3 : 2;
  /** Price: the original +x.x% cell and green/red; a metric: its unit, green on the favourable side. */
  const annCell = (v: number) => (mv.isPrice || mv.mode === "pct" ? fmtPct(v) : fmtChange(v, mv.unit, 2));
  const annColor = (v: number) => (mv.isPrice ? (v >= 0 ? "#34d399" : "#f87171") : changeTone(v, mv.upGreen, "text-emerald-400", "text-red-400", "text-foreground"));
  if (baseRows.length === 0) {
    return (
      <div className="text-xs text-muted-foreground py-6 text-center border border-dashed border-border rounded-md">
        No ticker data yet — adjust your Universe filter or wait for prices to load.
      </div>
    );
  }
  return (
    <div className="rounded-md border border-border overflow-hidden">
      <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
        <table className="w-full text-xs font-mono">
          <thead className="bg-card sticky top-0 z-20 [&_th]:bg-card">
            <tr className="border-b border-border">
              <th className="text-left px-2 py-1.5 sticky left-0 bg-card" rowSpan={2}>
                <span className="inline-flex items-center gap-1">
                  <SortableHeader label="Ticker" column="ticker" sortColumn={sortColumn} sortDir={sortDir} onSort={onSort} align="left" testId="sort-header-ticker" hint={{ does: "The name. Months need a price at both month-ends to count." }} />
                  <ColumnFilterButton cf={cf} columnKey="ticker" rows={baseRows} />
                </span>
              </th>
              {COARSE_ORDER.map(r => (
                <th key={r} colSpan={nCols} className="text-center px-2 py-1.5 border-l border-border" style={{ color: COARSE_META[r].color }}>{COARSE_META[r].label}</th>
              ))}
            </tr>
            <tr className="border-b border-border bg-card text-[10px]">
              {COARSE_ORDER.map(r => (
                <Fragment key={r + "-headers"}>
                  <th className="px-1.5 py-1 border-l border-border">
                    <span className="flex items-center justify-end gap-1">
                      <SortableHeader label={text.label.annReturn} hint={text.hint.annReturn} column={`${r}:annReturn`} sortColumn={sortColumn} sortDir={sortDir} onSort={onSort} testId={`sort-header-${r.toLowerCase()}-annreturn`} />
                      <ColumnFilterButton cf={cf} columnKey={`${r}:annReturn`} rows={baseRows} />
                    </span>
                  </th>
                  <th className="px-1.5 py-1">
                    <span className="flex items-center justify-end gap-1">
                      <SortableHeader label={text.label.hitRate} hint={text.hint.hitRate} column={`${r}:hitRate`} sortColumn={sortColumn} sortDir={sortDir} onSort={onSort} testId={`sort-header-${r.toLowerCase()}-hitrate`} />
                      <ColumnFilterButton cf={cf} columnKey={`${r}:hitRate`} rows={baseRows} />
                    </span>
                  </th>
                  {text.sharpe && <th className="px-1.5 py-1">
                    <span className="flex items-center justify-end gap-1">
                      <SortableHeader label={text.label.sharpe} hint={text.hint.sharpe} column={`${r}:sharpe`} sortColumn={sortColumn} sortDir={sortDir} onSort={onSort} testId={`sort-header-${r.toLowerCase()}-sharpe`} />
                      <ColumnFilterButton cf={cf} columnKey={`${r}:sharpe`} rows={baseRows} />
                    </span>
                  </th>}
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ ticker, byR }) => (
              <tr key={ticker} className="border-b border-border/50 hover:bg-accent/50">
                <td className="px-2 py-1 sticky left-0 bg-background font-semibold whitespace-nowrap">{ticker}<OpenInChartsButton ticker={ticker} source="Macro Regime" testId={`macro-regime-open-charts-${ticker}`} className="ml-1" /></td>
                {COARSE_ORDER.map(r => {
                  const s = byR[r];
                  return (
                    <Fragment key={r}>
                      {mv.isPrice
                        ? <td className="px-1.5 py-1 text-right border-l border-border" style={{ color: s ? (s.annualizedReturn >= 0 ? "rgb(var(--c-emerald-400))" : "rgb(var(--c-red-400))") : "#475569" }}>{s ? fmtPct(s.annualizedReturn) : "—"}</td>
                        : <td className={`px-1.5 py-1 text-right border-l border-border ${s ? annColor(s.annualizedReturn) : "text-muted-foreground"}`}>{s ? annCell(s.annualizedReturn) : "—"}</td>}
                      <td className="px-1.5 py-1 text-right text-muted-foreground">{s ? `${s.hitRate.toFixed(0)}%` : "—"}</td>
                      {text.sharpe && <td className="px-1.5 py-1 text-right text-muted-foreground">{s ? fmtNum(s.sharpe) : "—"}</td>}
                    </Fragment>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────

export default function MacroRegime() {
  const { universeTickers, filteredTickersList, isFiltered, totalCount } = useAppContext();
  const [confirmMonths, setConfirmMonths] = useState(MACRO_REGIME_DEFAULTS.confirmMonths);
  const [isLoading, setIsLoading] = useState(true);
  const [loadingTickers, setLoadingTickers] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [classifications, setClassifications] = useState<RegimeClassification[]>([]);
  // Canonical indicators panel for the regime timeline (single pane).
  const [timelineIndicators, setTimelineIndicators] = useState<ActiveIndicators>({});
  const [showIndicators, setShowIndicators] = useState(false);
  const [tickerStats, setTickerStats] = useState<TickerRegimeStat[]>([]);
  const [episodes, setEpisodes] = useState<RegimeEpisode[]>([]);
  const [granularEpisodes, setGranularEpisodes] = useState<RegimeEpisode[]>([]);
  const [intensityCutoff, setIntensityCutoff] = useState(0);
  const [macroMeta, setMacroMeta] = useState<{ lastOfficialGDPDate?: string; nowcast?: NowcastInfo }>({});
  // Newest observation of each card's series — the regime is monthly (dated by
  // the latest growth reading), so the cards' regime-month values can trail
  // today's by months; show both.
  type LatestPt = { value: number; date: string } | null;
  const [latestMacro, setLatestMacro] = useState<{ ust10y: LatestPt; fedFunds: LatestPt; hyOAS: LatestPt; igOAS: LatestPt; cpiYoY: LatestPt }>({ ust10y: null, fedFunds: null, hyOAS: null, igOAS: null, cpiYoY: null });
  const [shading, setShading] = useState<"coarse" | "granular">("granular");
  const [sortColumn, setSortColumn] = useState(MACRO_REGIME_DEFAULTS.sortColumn);
  const [sortDir, setSortDir] = useState<"asc" | "desc">(MACRO_REGIME_DEFAULTS.sortDir);
  // Metric run (docs/metric-expansion-plan.md §3.8): "close" = price (default).
  const [metric, setMetric] = useState(MACRO_REGIME_DEFAULTS.metric);
  const [changeMode, setChangeMode] = useState<ChangeMode | undefined>(undefined);
  const mv = useMemo(() => metricView(metric, changeMode), [metric, changeMode]);
  const statText = useMemo(() => regimeStatText(mv), [mv]);
  /** Names left out of a metric run: no series for the metric, or too sparse for monthly changes. */
  const [metricSkips, setMetricSkips] = useState<{ missing: string[]; sparse: Array<{ ticker: string; reason: string }> } | null>(null);

  function handleSort(col: string) {
    if (sortColumn === col) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortColumn(col); setSortDir(col === "ticker" ? "asc" : "desc"); }
  }

  // Load macro series
  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    (async () => {
      try {
        const { result, latestMacro } = await loadMacroRegime(confirmMonths);
        if (cancelled) return;
        setClassifications(result.classifications);
        setEpisodes(result.episodes);
        setGranularEpisodes(result.granularEpisodes);
        setIntensityCutoff(result.intensityCutoff);
        setMacroMeta({ lastOfficialGDPDate: result.lastOfficialGDPDate, nowcast: result.nowcast });
        setLatestMacro(latestMacro);
      } catch (err) {
        console.error("[MacroRegime] failed to load macro:", err);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [confirmMonths, refreshKey]);

  // Determine ticker universe
  const basketScope = useBasketScope("reit-viz:basket-scope:regime");
  const group = useGroupScope(filteredTickersList as any[], "regime");
  const { hydrate: hydrateGroup } = group;
  const groupGlobal = group.source === "global";
  const { data: workbookMetas } = useQuery({ queryKey: ["/api/tickers"], queryFn: () => getTickers() });
  const tickers = useMemo(() => {
    if (groupGlobal) return group.members.filter((m) => m.inWorkbook).map((m) => String(m.ticker));
    const base = universeTickers && universeTickers.size > 0 ? [...universeTickers] : filteredTickersList.map(t => t.ticker);
    return base.filter((t) => basketScope.inScope(t));
  }, [universeTickers, filteredTickersList, basketScope.members, basketScope.inScope, groupGlobal, group.members]);
  // Closes only, so names outside the workbook work here: a group's, or a basket's.
  const yahooTickers = useMemo(() => {
    if (groupGlobal) return group.members.filter((m) => !m.inWorkbook).map((m) => basketSymbolOf(m)).filter((s): s is string => !!s);
    if (!basketScope.members || !workbookMetas) return [];
    const wb = new Set((workbookMetas as any[]).map((t) => String(t.ticker).toUpperCase()));
    return [...basketScope.members].filter((t) => !wb.has(t));
  }, [groupGlobal, group.members, basketScope.members, workbookMetas]);
  const [groupLoad, setGroupLoad] = useState<{ loaded: number; missing: string[]; loading: boolean; stopped?: boolean } | null>(null);
  const groupStop = useRef(false);

  // Load per-ticker stats
  useEffect(() => {
    if (!classifications.length || (!tickers.length && !yahooTickers.length)) { setTickerStats([]); return; }
    let cancelled = false;
    groupStop.current = false;
    setLoadingTickers(true);
    (async () => {
      const results = await loadRegimeStats({ tickers, yahooTickers, classifications, mv }, {
        isCancelled: () => cancelled, isStopped: () => groupStop.current, onGroupLoad: setGroupLoad, onMetricSkips: setMetricSkips,
      });
      if (results === null) return;
      setTickerStats(results);
      setLoadingTickers(false);
    })();
    return () => { cancelled = true; };
  }, [tickers, yahooTickers, classifications, mv]);

  const aggregated = useMemo(() => aggregateByRegime(tickerStats), [tickerStats]);

  const lastClassification = classifications[classifications.length - 1];
  const regimeMonthLabel = lastClassification ? fmtMonth(lastClassification.month) : undefined;
  // "Latest" only when the newest reading is from a later month than the regime.
  const latestCard = (pt: LatestPt, daily: boolean) =>
    pt && lastClassification && pt.date.slice(0, 7) > lastClassification.month.slice(0, 7)
      ? { value: `${pt.value.toFixed(2)}%`, date: fmtMonth(pt.date, daily) }
      : null;
  const currentCoarse = lastClassification?.smoothedRegime;
  const currentGranular = lastClassification?.smoothedGranular;
  const coarseMeta = currentCoarse ? COARSE_META[currentCoarse] : null;
  const granularMeta = currentGranular ? GRANULAR_META[currentGranular] : null;
  const transitions = useMemo(() => transitionsOf(lastClassification), [lastClassification]);

  const recentTrajectory = useMemo(() => classifications.slice(-24), [classifications]);

  const tickerBaseRows = useMemo<PerTickerRow[]>(() => regimeRowsOf(tickerStats), [tickerStats]);
  const perTickerFilterCols = useMemo(() => perTickerFilterColumns(statText), [statText]);
  const perTickerCf = useColumnFilters(perTickerFilterCols, { persistKey: "macro-regime" });
  const tickerFilteredRows = useMemo(() => perTickerCf.apply(tickerBaseRows), [perTickerCf.apply, tickerBaseRows]);

  // ── Workspace save/restore ──
  const serializeMacroRegime = useCallback(() => ({
    confirmMonths,
    shading,
    sortColumn,
    sortDir,
    timelineIndicators,
    showIndicators,
    basketId: basketScope.basketId,
    groupScope: group.serialize(),
    colFilters: perTickerCf.filters,
    // Metric run: saved only when not price (absent = price).
    ...(metric !== "close" ? { metric, ...(changeMode ? { changeMode } : {}) } : {}),
  }), [confirmMonths, shading, sortColumn, sortDir, timelineIndicators, showIndicators, basketScope.basketId, perTickerCf.filters, group.serialize, metric, changeMode]);

  const restoreMacroRegime = useCallback((state: any) => {
    if (!state || typeof state !== "object") return;
    if (typeof state.confirmMonths === "number") setConfirmMonths(state.confirmMonths);
    if (state.shading === "coarse" || state.shading === "granular") setShading(state.shading);
    if (typeof state.sortColumn === "string") setSortColumn(state.sortColumn);
    if (state.sortDir === "asc" || state.sortDir === "desc") setSortDir(state.sortDir);
    if (state.timelineIndicators && typeof state.timelineIndicators === "object") setTimelineIndicators(state.timelineIndicators);
    if (typeof state.showIndicators === "boolean") setShowIndicators(state.showIndicators);
    if (typeof state.basketId === "string") basketScope.setBasketId(state.basketId);
    hydrateGroup(state.groupScope);
    if (state.colFilters !== undefined) perTickerCf.setAll(state.colFilters);
    setMetric(normalizeMetricParam(state.metric));
    setChangeMode(parseChangeParam(state.changeMode));
  }, [basketScope.setBasketId, perTickerCf.setAll, hydrateGroup]);

  useWorkspaceTab("macro-regime", serializeMacroRegime, restoreMacroRegime);

  const sortedRows = useMemo(() => sortRegimeRows(tickerFilteredRows, sortColumn, sortDir), [tickerFilteredRows, sortColumn, sortDir]);

  return (
    <div className="h-full flex flex-col overflow-hidden bg-background text-foreground">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-2 border-b border-border bg-card flex-shrink-0">
        <h1 className="text-sm font-semibold">Macro Regime</h1>
        <span className="text-xs text-muted-foreground">Growth × Inflation — 8 sub-regimes (Mild / Strong)</span>
        <div className="flex-1" />
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Shading:</span>
          {(["coarse", "granular"] as const).map(s => (
            <button key={s} onClick={() => setShading(s)} className={`px-2 py-0.5 rounded text-xs font-medium ${shading === s ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-accent"}`} data-testid={`shading-${s}`}>
              {s === "coarse" ? "4 regimes" : "8 regimes"}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Confirmation:</span>
          {CONFIRM_MONTHS.map(n => (
            <button key={n} onClick={() => setConfirmMonths(n)} className={`px-2 py-0.5 rounded text-xs font-medium ${confirmMonths === n ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-accent"}`} data-testid={`confirm-${n}m`}>
              {n}m
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 text-xs" data-testid="mreg-metric-wrap">
          <Hinted id="mreg-metric" span><span className="text-muted-foreground">Stats on:</span></Hinted>
          <MetricChangeControl
            metric={metric}
            changeMode={changeMode}
            onChange={(v) => {
              const next = normalizeMetricParam(v.metric);
              // Level mode has no Sharpe column: a Sharpe sort falls back to the first column.
              if (next !== "close" && metricView(next, v.changeMode).mode === "level" && sortColumn.endsWith(":sharpe")) setSortColumn("GOLDILOCKS:annReturn");
              setMetric(next); setChangeMode(v.changeMode);
            }}
            testIdPrefix="mreg"
          />
        </div>
        <Button
          variant={showIndicators ? "default" : "ghost"}
          size="sm"
          className="h-7 gap-1 text-xs"
          onClick={() => setShowIndicators((v) => !v)}
          title="Indicators panel for the regime timeline"
          data-testid="regime-indicators-toggle"
        >
          <TrendingUp className="w-3 h-3" /> Indicators
        </Button>
        <GridProminenceToggle />
        <Button variant="ghost" size="sm" onClick={() => setRefreshKey(k => k + 1)} data-testid="btn-refresh-regimes">
          <RefreshCw className="w-3.5 h-3.5" />
        </Button>
      </div>

      {/* Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
      <div className="flex-1 min-w-0 overflow-y-auto">
        {isLoading ? (
          <div className="flex items-center justify-center h-64 text-muted-foreground">
            <RefreshCw className="w-5 h-5 animate-spin mr-2" /> Loading macro series…
          </div>
        ) : (
          <>
            {/* Current regime + readouts */}
            <div className="grid grid-cols-12 gap-3 p-3">
              <div className="col-span-12 lg:col-span-4 rounded-lg p-4 border" style={{ borderColor: granularMeta?.color ?? coarseMeta?.color, background: granularMeta?.bg ?? coarseMeta?.bg }} data-testid="card-current-regime">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Current Regime</div>
                    <div className="text-3xl font-bold mt-1" style={{ color: guardText(granularMeta?.color ?? coarseMeta?.color) }} data-testid="text-current-regime">
                      {granularMeta?.label ?? coarseMeta?.label ?? "—"}
                    </div>
                    {currentGranular && (
                      <div className="text-[11px] font-medium uppercase tracking-wider mt-0.5 text-muted-foreground" data-testid="text-current-granular">
                        {toIntensity(currentGranular) === "STRONG" ? "Strong" : "Mild"} · family: {coarseMeta?.label}
                      </div>
                    )}
                    <div className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5">
                      <span>As of {lastClassification?.month ?? "—"}</span>
                      <TooltipProvider>
                        <Tooltip delayDuration={150}>
                          <TooltipTrigger asChild>
                            <button type="button" className="inline-flex items-center text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground" aria-label="Regime cadence info">
                              <Info className="w-3 h-3" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent side="bottom" className="max-w-xs text-xs leading-relaxed">
                            <div className="font-semibold mb-1">Regime as-of cadence</div>
                            <p className="mb-1.5">The regime classifier uses GDP YoY × CPI YoY acceleration. Its as-of date is bound by the slowest input — <span className="font-medium">real GDP (GDPC1)</span>, which the BEA releases quarterly with a ~30-day lag.</p>
                            {macroMeta.lastOfficialGDPDate && <p className="mb-1.5">Last official GDP print: <span className="font-medium">{macroMeta.lastOfficialGDPDate}</span>. The next BEA advance estimate will arrive ~1 month after the current quarter ends.</p>}
                            {macroMeta.nowcast ? (
                              <p className="mb-0">Intra-quarter, the classifier splices in the Atlanta Fed <span className="font-medium">GDPNow</span> nowcast (currently {macroMeta.nowcast.valueSAAR.toFixed(2)}% SAAR for Q{Math.floor((parseInt(macroMeta.nowcast.date.slice(5, 7)) - 1) / 3) + 1} {macroMeta.nowcast.date.slice(0, 4)}) so the regime can advance daily as new growth data prints.</p>
                            ) : (
                              <p className="mb-0">GDPNow nowcast unavailable — only official BEA releases are used.</p>
                            )}
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                      {macroMeta.nowcast && (
                        <span className="inline-flex items-center rounded-sm bg-amber-500/15 text-amber-800 dark:text-amber-400 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider" title={`GDPNow nowcast: ${macroMeta.nowcast.valueSAAR.toFixed(2)}% SAAR for ${macroMeta.nowcast.date}`}>Nowcast</span>
                      )}
                    </div>
                  </div>
                </div>
                <p className="text-xs leading-relaxed mt-3 text-foreground/80">{coarseMeta?.description}</p>
                {lastClassification && transitions.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-border/40">
                    <div className="flex items-baseline justify-between mb-2">
                      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">How close are we to a regime flip?</div>
                      <div className="text-[10px] text-muted-foreground">Sorted easiest → hardest</div>
                    </div>
                    <TransitionPanel transitions={transitions} growthDelta={lastClassification.growthDelta} inflationDelta={lastClassification.inflationDelta} />
                  </div>
                )}
              </div>
              <div className="col-span-12 lg:col-span-8 grid grid-cols-2 md:grid-cols-3 gap-2">
                <StatCard label="GDP YoY" asOf={regimeMonthLabel} value={lastClassification ? `${lastClassification.growthYoY.toFixed(2)}%` : "—"} delta={lastClassification?.growthDelta} deltaSuffix="pp 6m" />
                <StatCard label="CPI YoY" asOf={regimeMonthLabel} latest={latestCard(latestMacro.cpiYoY, false)} value={lastClassification ? `${lastClassification.inflationYoY.toFixed(2)}%` : "—"} delta={lastClassification?.inflationDelta} deltaSuffix="pp 6m" />
                <StatCard label="10Y Treasury" asOf={regimeMonthLabel} latest={latestCard(latestMacro.ust10y, true)} value={lastClassification?.ust10y ? `${lastClassification.ust10y.toFixed(2)}%` : "—"} />
                <StatCard label="Fed Funds" asOf={regimeMonthLabel} latest={latestCard(latestMacro.fedFunds, false)} value={lastClassification?.fedFunds ? `${lastClassification.fedFunds.toFixed(2)}%` : "—"} />
                <StatCard label="HY OAS" asOf={regimeMonthLabel} latest={latestCard(latestMacro.hyOAS, true)} value={lastClassification?.hyOAS ? `${lastClassification.hyOAS.toFixed(2)}%` : "—"} />
                <StatCard label="IG OAS" asOf={regimeMonthLabel} latest={latestCard(latestMacro.igOAS, true)} value={lastClassification?.igOAS ? `${lastClassification.igOAS.toFixed(2)}%` : "—"} />
              </div>
            </div>

            {/* Timeline + Trajectory */}
            <div className="grid grid-cols-12 gap-3 px-3 pb-3">
              <div className="col-span-12 xl:col-span-8">
                <RegimeTimeline classifications={classifications} episodes={episodes} granularEpisodes={granularEpisodes} shading={shading} activeIndicators={timelineIndicators} />
                <div className="flex flex-wrap items-center gap-3 mt-2 text-[11px] text-muted-foreground">
                  {shading === "coarse"
                    ? COARSE_ORDER.map(r => (
                      <span key={r} className="flex items-center gap-1.5">
                        <span className="inline-block w-3 h-3 rounded-sm" style={{ background: COARSE_META[r].bg, border: `1px solid ${COARSE_META[r].color}` }} />
                        {COARSE_META[r].label}
                      </span>
                    ))
                    : GRANULAR_REGIMES.map(r => (
                      <span key={r} className="flex items-center gap-1.5">
                        <span className="inline-block w-3 h-3 rounded-sm" style={{ background: GRANULAR_META[r].bg, border: `1px solid ${GRANULAR_META[r].color}` }} />
                        {GRANULAR_META[r].label}
                      </span>
                    ))
                  }
                  <span className="ml-auto">
                    Signal: 6-month change in YoY for both GDP &amp; CPI, smoothed with {confirmMonths}-month confirmation window. Strong tier when intensity ≥ {intensityCutoff.toFixed(2)}pp.
                  </span>
                </div>
              </div>
              <div className="col-span-12 xl:col-span-4">
                <TrajectoryScatter trajectory={recentTrajectory} intensityCutoff={intensityCutoff} />
              </div>
            </div>

            {/* Regime definitions */}
            <div className="px-3 pb-3" data-testid="regime-definitions-panel">
              <div className="flex items-baseline justify-between flex-wrap gap-2 mb-1.5">
                <div className="text-xs uppercase tracking-wider text-muted-foreground">Regime Definitions</div>
                <div className="text-[11px] text-muted-foreground">
                  Strong tier when intensity ≥ <span className="font-mono text-foreground">{intensityCutoff.toFixed(2)}pp</span> · Confirmation: <span className="font-mono text-foreground">{confirmMonths}m</span> · Signal: 6-month change in YoY for GDP &amp; CPI
                </div>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                {GRANULAR_REGIMES.map(r => {
                  const meta = GRANULAR_META[r];
                  const family = toCoarseRegime(r);
                  const familyMeta = COARSE_META[family];
                  const isCurrent = currentGranular === r;
                  const intensity = toIntensity(r);
                  const gDir = family === "GOLDILOCKS" || family === "REFLATION" ? "rising" : "falling";
                  const iDir = family === "REFLATION" || family === "STAGFLATION" ? "rising" : "falling";
                  return (
                    <div key={r} className="rounded-md p-2.5 border bg-card relative" style={{ borderColor: isCurrent ? meta.color : meta.color + "55", boxShadow: isCurrent ? `0 0 0 2px ${meta.color}66` : "none", background: isCurrent ? meta.bg : undefined }} data-testid={`def-${r.toLowerCase()}`}>
                      <div className="flex items-center gap-1.5">
                        <span className="inline-block w-3 h-3 rounded-sm flex-shrink-0" style={{ background: meta.color }} />
                        <div className="text-xs font-semibold leading-tight" style={{ color: guardText(meta.color) }}>{meta.label}</div>
                        {isCurrent && <span className="ml-auto text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded" style={{ background: meta.color, color: "white" }} data-testid={`def-current-marker-${r.toLowerCase()}`}>Now</span>}
                      </div>
                      <div className="text-[11px] text-foreground mt-1.5 leading-snug">Growth {gDir} <span className="text-muted-foreground">×</span> Inflation {iDir}</div>
                      <div className="text-[10px] text-muted-foreground mt-1 leading-snug">
                        {intensity === "STRONG"
                          ? <>Intensity ≥ <span className="font-mono">{intensityCutoff.toFixed(2)}pp</span> · {familyMeta.label} family</>
                          : <>Intensity &lt; <span className="font-mono">{intensityCutoff.toFixed(2)}pp</span> · {familyMeta.label} family</>
                        }
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="text-[10px] text-muted-foreground mt-2 leading-snug">
                Intensity = max(|growth Δ|, |inflation Δ|). Cutoff is the 60th percentile of historical intensity. A regime is confirmed only after {confirmMonths} consecutive month{confirmMonths === 1 ? "" : "s"} of the same classification.
              </div>
            </div>

            {/* Aggregate performance */}
            <div className="px-3 pb-3">
              <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1.5">
                Average performance — {isFiltered ? `${tickers.length + yahooTickers.length} tickers from Universe` : `${tickers.length + yahooTickers.length} of ${totalCount} tickers (no filter active)`}
                {!mv.isPrice && <span className="normal-case tracking-normal" data-testid="mreg-metric-label"> · on {mv.label}</span>}
              </div>
              {!mv.isPrice && !statText.sharpe && (
                <Hinted id="mreg-sharpe-note" span><div className="text-[10px] text-muted-foreground mb-1" data-testid="mreg-sharpe-note">
                  Level change: Sharpe is hidden (a return-over-volatility ratio needs returns). "% up months" counts the months {mv.metric} rose.
                </div></Hinted>
              )}
              {metricSkips && (
                <Hinted id="mreg-metric-skips" span><div className="text-[10px] text-amber-400 mb-1" data-testid="mreg-metric-skips">
                  {metricSkips.missing.length > 0 && <span>{metricSkips.missing.length} name{metricSkips.missing.length === 1 ? "" : "s"} have no {mv.metric} and are left out. </span>}
                  {metricSkips.sparse.length > 0 && <span title={metricSkips.sparse.map((x) => x.ticker).join(", ")}>{metricSkips.sparse.length} left out: {metricSkips.sparse[0].reason}</span>}
                </div></Hinted>
              )}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                {COARSE_ORDER.map(r => {
                  const agg = aggregated[r];
                  return (
                    <div key={r} className="rounded-md p-3 border bg-card" style={{ borderColor: COARSE_META[r].color + "55" }} data-testid={`agg-${r.toLowerCase()}`}>
                      <div className="text-xs font-semibold" style={{ color: COARSE_META[r].color }}>{COARSE_META[r].label}</div>
                      <div className="grid grid-cols-3 gap-1.5 mt-2 text-xs font-mono">
                        <StatCell label={mv.isPrice ? "Ann. return" : mv.mode === "level" ? `Avg monthly chg (${mv.unit || "units"})` : "Ann. change"} value={mv.isPrice || mv.mode === "pct" ? fmtPct(agg?.avgAnnReturn ?? NaN) : fmtChange(agg?.avgAnnReturn ?? NaN, mv.unit, 2)} />
                        <StatCell label={REGIME_STAT_LABEL.hitRate} value={fmtPct(agg?.avgHitRate ?? NaN)} />
                        {statText.sharpe && <StatCell label="Sharpe" value={fmtNum(agg?.avgSharpe ?? NaN)} />}
                      </div>
                      <div className="text-[10px] text-muted-foreground mt-1.5">n={agg?.nTickers ?? 0} tickers</div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Per-ticker table */}
            <div className="px-3 pb-6">
              <div className="flex items-center gap-3 mb-1.5">
                <div className="text-xs uppercase tracking-wider text-muted-foreground">Per-ticker performance</div>
                {loadingTickers && (
                  <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                    <RefreshCw className="w-3 h-3 animate-spin" />Loading {tickerStats.length > 0 ? `(${tickerBaseRows.length}/${tickers.length + yahooTickers.length})` : ""}
                  </span>
                )}
                <div className="flex-1" />
                <GroupScopeSlot scope={group}>
                  <label className="flex items-center gap-1 text-[10px] text-muted-foreground uppercase tracking-wider">
                    Basket
                    <BasketScopeSelect scope={basketScope} className="h-6 w-[140px] text-[10px] font-mono" />
                  </label>
                </GroupScopeSlot>
                <div className="text-[11px] text-muted-foreground">Click any column header to sort</div>
              </div>
              {groupLoad && <GroupRunNote loaded={groupLoad.loaded} total={yahooTickers.length} missing={groupLoad.missing} loading={groupLoad.loading} stopped={groupLoad.stopped} onCancel={() => { groupStop.current = true; }} testId="regime-group-report" />}
              <ColumnFilterBar cf={perTickerCf} shown={tickerFilteredRows.length} total={tickerBaseRows.length} className="mb-1.5" />
              <PerTickerTable rows={sortedRows} baseRows={tickerBaseRows} cf={perTickerCf} sortColumn={sortColumn} sortDir={sortDir} onSort={handleSort} text={statText} mv={mv} />
            </div>
          </>
        )}
      </div>

      {/* Canonical indicators panel — monthly FRED-derived series, no pane
          ticker (no OHLC endpoint for Find-Best-MA / best-lag). */}
      {showIndicators && (
        <IndicatorsPanel
          panes={[{ id: "timeline", label: "Regime Timeline (GDP YoY)" }]}
          indicatorsMap={{ timeline: timelineIndicators }}
          activePaneId="timeline"
          onSelectPane={() => {}}
          onChangeIndicators={(_id, ind) => setTimelineIndicators(ind)}
          onApplyToAllPanes={(ind) => setTimelineIndicators(cloneIndicators(ind))}
          onClose={() => setShowIndicators(false)}
          frequency="monthly"
          supportsPatterns={false}
        />
      )}
      </div>
    </div>
  );
}
