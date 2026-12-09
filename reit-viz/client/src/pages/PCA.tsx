// Principal Component Analysis over the filtered REIT cross-section.
//
// Four modes in one page (see lib/pca.ts for the math):
//   factors      — PCA of daily-return cross-section (PC1 ≈ market factor)
//   clustering   — tickers grouped by their position in loading space
//   residual     — factor model → idiosyncratic residuals + AR(1) half-life
//   fundamentals — PCA of a valuation/growth/yield metric snapshot
//
// Universe = useUniverse().filteredTickersList (respects the global class /
// nation / exchange / ADV filters + exclusions). Charts reuse the app's existing
// idioms: canvas 2D scatter (à la Pairs.OlsScatterChart), recharts scree,
// lightweight-charts factor pane, CSS-table loadings heatmap (à la
// Correlation.HeatmapMatrix).

import { isMetricBacked } from "@shared/derivedMetrics";
import { useClassTaxonomy, visibleClassKey } from "@/lib/classLevels";
import { useOptimizerRunAll } from "@/lib/optimizerRunSignal";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { createChart, ColorType, CrosshairMode, LineSeries } from "lightweight-charts";
import { createThemedChart } from "@/lib/themedChart";
import type { Time, LineWidth } from "lightweight-charts";
import { makeViewPreserver, seriesFingerprint } from "@/lib/chartView";
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
} from "recharts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Maximize2, Minimize2, Play, X, HelpCircle } from "lucide-react";
import { getTickers } from "@/lib/dataService";
import { useUniverse } from "@/lib/universeContext";
import { useQuery } from "@tanstack/react-query";
import { useGroupScope } from "@/lib/useGroupScope";
import { PcaResidRankPanel } from "@/components/PcaResidRankPanel";
import { inSelection, scopeLabel } from "@/lib/groupScope";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useBasketOutsiders } from "@/lib/basketMembers";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { GroupBlankNote } from "@/components/GroupScopeSlot";
import { PagedRowsBar, usePagedRows } from "@/components/PagedRows";
import { RealWorkerPool } from "@/lib/realWorkerPool";
import { sinceForWindow } from "@/lib/yahooBars";
import { getMetricSeries } from "@/lib/dataService";
import { usePersistedState } from "@/lib/persistedState";
import { useGridColor } from "@/lib/gridPref";
import { useResolvedTheme } from "@/lib/theme";
import { chartTheme, useChartTheme } from "@/lib/chartTheme";
import GridProminenceToggle from "@/components/GridProminenceToggle";
import MetricPicker from "@/components/MetricPicker";
import MetricChangeControl from "@/components/MetricChangeControl";
import { metricView } from "@/lib/metricView";
import { normalizeMetricParam, type ChangeMode } from "@shared/metricChange";
import { densityGate } from "@shared/metricDensity";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { useColumnFilters, type FilterColumn, type ColumnFilters } from "@/lib/columnFilters";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { ColHead } from "@/components/ColHead";
import { G } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import {
  buildPriceMatrix,
  alignAndClean,
  toLogReturns,
  computePCA,
  clusterLoadings,
  factorModelResiduals,
  GROUP_PCA_BARS,
  buildFundamentalsMatrix,
  buildMetricMatrix,
  selectColumns,
  toMetricChanges,
  thinCoverage,
  weeklyPriceMatrix,
  type PcaResult,
  type PcaStandardizeMode,
  type ResidualRow,
} from "@/lib/pca";
import { PagePresets } from "@/components/PagePresets";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";

// ── Constants ──

type PcaMode = "factors" | "clustering" | "residual" | "fundamentals";
/** Above this the page's own eigensolve gets slow, so the worker takes over. */
const GROUP_RUN_NAMES = 150;

const MODES: { value: PcaMode; label: string; hint: string }[] = [
  { value: "factors", label: "Factors", hint: "Latent factors in daily returns (PC1 ≈ market)" },
  { value: "clustering", label: "Clustering", hint: "Group tickers by co-movement in loading space" },
  { value: "residual", label: "Residual", hint: "Factor model → idiosyncratic mean-reversion candidates" },
  { value: "fundamentals", label: "Fundamentals", hint: "PCA of a valuation / growth / yield snapshot" },
];

// Candidate fundamentals for mode 4 — filtered on mount to those the workbook
// actually carries.
const DEFAULT_FUNDAMENTAL_METRICS = [
  "P/E FY2",
  "P/FFO FY2",
  "P/AFFO FY2",
  "EV/EBITDA FY2",
  "Dividend Yield",
  "FFO Yield FY2",
  "AFFO Yield FY2",
  "1Y Price Chg%",
  "% off 52wk High",
  // Beyond the first six defaults: more multiples, growth and positioning.
  "P/E LTM",
  "P/FFO LTM",
  "P/AFFO LTM",
  "EV/EBITDA LTM",
  "P/FFO (FY1)",
  "P/AFFO (FY1)",
  "P/S FY2",
  "FY2 FFO Growth",
  "FY2 AFFO Growth",
  "FY2 EPS Growth",
  "Short Interest%",
];

const PALETTE = [
  "#0ea5e9", "#f59e0b", "#22c55e", "#ef4444", "#a855f7", "#14b8a6",
  "#eab308", "#ec4899", "#6366f1", "#84cc16", "#f97316", "#06b6d4",
  "#d946ef", "#10b981", "#f43f5e", "#8b5cf6",
];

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
  rightPriceScale: { borderColor: "rgba(255,255,255,0.1)", minimumWidth: 70 },
  timeScale: { borderColor: "rgba(255,255,255,0.1)", timeVisible: false, minBarSpacing: 0.05 },
  handleScale: false as const,
  handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
};

// ── Result shape held after a run ──

interface PcaRun {
  mode: PcaMode;
  pca: PcaResult;
  obsDates: string[]; // observation dates for factor series (empty in fundamentals)
  pointLabels: string[]; // scatter point labels (tickers)
  scatterSource: number[][]; // per-point component coordinates (loadings, or scores for fundamentals)
  colorKey: string[]; // sector (or cluster label) per point → color
  clusters?: number[];
  residuals?: ResidualRow[];
  numComponents: number;
  dropped: string[];
  /** Group runs only: what was left out and why. */
  report?: { missing: string[]; tooShort: string[]; stale: string[]; bars: number };
  /** Returns modes on a METRIC (docs/metric-expansion-partial-plan.md P3): what was measured and
   *  who was left out. Absent on price runs. */
  metric?: { label: string; metric: string; sparse: string[]; thin: string[]; offBook: number };
}

/** A METRIC's own observations must cover this share of the common window (P3). */
const METRIC_MIN_COVERAGE = 0.7;

// ── Color helpers ──

function buildColorMap(keys: string[]): Record<string, string> {
  const uniq = Array.from(new Set(keys)).sort();
  const map: Record<string, string> = {};
  uniq.forEach((k, i) => (map[k] = PALETTE[i % PALETTE.length]));
  return map;
}

// ════════════════════════════════════════════════════════════════════════════
// Panel shell
// ════════════════════════════════════════════════════════════════════════════

function Panel({
  title,
  id,
  maximized,
  onMaximize,
  headerExtra,
  children,
}: {
  title: string;
  id: string;
  maximized: string | null;
  onMaximize: (id: string | null) => void;
  headerExtra?: React.ReactNode;
  children: React.ReactNode;
}) {
  const isMax = maximized === id;
  return (
    <div
      className={`flex flex-col ${
        isMax
          ? "fixed inset-0 z-50 bg-background"
          : "w-full h-full border border-border/30 min-h-0 overflow-hidden rounded"
      }`}
      onDoubleClick={() => onMaximize(isMax ? null : id)}
    >
      <div className="flex items-center gap-2 px-3 py-1 bg-card/50 flex-shrink-0">
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">{title}</span>
        {headerExtra && (
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            {headerExtra}
          </div>
        )}
        <div className="flex-1" />
        <Button
          variant="ghost"
          size="sm"
          className="h-5 w-5 p-0"
          onClick={(e) => {
            e.stopPropagation();
            onMaximize(isMax ? null : id);
          }}
          title={isMax ? "Restore" : "Maximize"}
        >
          {isMax ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
        </Button>
      </div>
      <div className="flex-1 min-h-0 relative">{children}</div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// PC1 / PC2 scatter (canvas)
// ════════════════════════════════════════════════════════════════════════════

function ScatterPanel({
  labels,
  xs,
  ys,
  colorKeys,
  colorMap,
  xLabel,
  yLabel,
}: {
  labels: string[];
  xs: number[];
  ys: number[];
  colorKeys: string[];
  colorMap: Record<string, string>;
  xLabel: string;
  yLabel: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [resizeKey, setResizeKey] = useState(0);
  const theme = useResolvedTheme();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setResizeKey((k) => k + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || labels.length === 0) return;
    const t = chartTheme(theme);

    const dpr = window.devicePixelRatio || 1;
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w === 0 || h === 0) return;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    ctx.fillStyle = t.theme === "dark" ? "#0d1117" : t.bg;
    ctx.fillRect(0, 0, w, h);

    const margin = { top: 16, right: 16, bottom: 34, left: 48 };
    const pw = w - margin.left - margin.right;
    const ph = h - margin.top - margin.bottom;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < labels.length; i++) {
      if (xs[i] < minX) minX = xs[i];
      if (xs[i] > maxX) maxX = xs[i];
      if (ys[i] < minY) minY = ys[i];
      if (ys[i] > maxY) maxY = ys[i];
    }
    const padX = (maxX - minX) * 0.08 || 0.01;
    const padY = (maxY - minY) * 0.08 || 0.01;
    minX -= padX; maxX += padX; minY -= padY; maxY += padY;
    const toX = (v: number) => margin.left + ((v - minX) / (maxX - minX)) * pw;
    const toY = (v: number) => margin.top + ph - ((v - minY) / (maxY - minY)) * ph;

    // Grid + zero lines
    ctx.strokeStyle = t.ink(0.06);
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= 4; i++) {
      const y = margin.top + (ph / 4) * i;
      ctx.beginPath(); ctx.moveTo(margin.left, y); ctx.lineTo(w - margin.right, y); ctx.stroke();
      const x = margin.left + (pw / 4) * i;
      ctx.beginPath(); ctx.moveTo(x, margin.top); ctx.lineTo(x, margin.top + ph); ctx.stroke();
    }
    ctx.strokeStyle = t.ink(0.15);
    if (minX < 0 && maxX > 0) {
      const x0 = toX(0);
      ctx.beginPath(); ctx.moveTo(x0, margin.top); ctx.lineTo(x0, margin.top + ph); ctx.stroke();
    }
    if (minY < 0 && maxY > 0) {
      const y0 = toY(0);
      ctx.beginPath(); ctx.moveTo(margin.left, y0); ctx.lineTo(w - margin.right, y0); ctx.stroke();
    }

    // Points + labels
    ctx.font = "9px 'JetBrains Mono', monospace";
    for (let i = 0; i < labels.length; i++) {
      const px = toX(xs[i]);
      const py = toY(ys[i]);
      ctx.fillStyle = colorMap[colorKeys[i]] || "#94a3b8";
      ctx.beginPath();
      ctx.arc(px, py, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = t.theme === "dark" ? "rgba(224,224,224,0.7)" : t.ink(0.5);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(labels[i], px + 5, py);
    }

    // Axis labels
    ctx.fillStyle = t.text;
    ctx.font = "10px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(xLabel, margin.left + pw / 2, h - 4);
    ctx.save();
    ctx.translate(11, margin.top + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = "top";
    ctx.fillText(yLabel, 0, 0);
    ctx.restore();
  }, [labels, xs, ys, colorKeys, colorMap, xLabel, yLabel, resizeKey, theme]);

  return (
    <div ref={containerRef} className="absolute inset-0">
      <canvas ref={canvasRef} className="absolute inset-0" />
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Factor time series (lightweight-charts)
// ════════════════════════════════════════════════════════════════════════════

function FactorTimeSeries({
  series,
}: {
  series: { name: string; color: string; data: { time: string; value: number }[] }[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const gridColor = useGridColor("rgba(255,255,255,0.04)");
  // Preserve the pan position across the recreate this effect does on theme changes.
  // (Zoom stays disabled by design — see CHART_OPTIONS handleScale: false.)
  const viewRef = useRef(makeViewPreserver());

  useEffect(() => {
    const el = containerRef.current;
    if (!el || series.length === 0) return;
    const chart = createThemedChart(el, {
      ...CHART_OPTIONS,
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      width: el.clientWidth,
      height: el.clientHeight || 240,
    });
    for (const s of series) {
      const line = chart.addSeries(LineSeries, {
        color: s.color,
        lineWidth: 1.5 as LineWidth,
        priceLineVisible: false,
        lastValueVisible: true,
        title: s.name,
        crosshairMarkerRadius: 3,
      });
      line.setData(s.data.map((d) => ({ time: d.time as Time, value: d.value })));
    }
    viewRef.current.applyView(chart, seriesFingerprint(...series.map((s) => s.data)));

    const ro = new ResizeObserver(() => {
      chart.applyOptions({ width: el.clientWidth, height: el.clientHeight || 240 });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      viewRef.current.capture(chart);
      chart.remove();
    };
  }, [series, gridColor]);

  return <div ref={containerRef} className="absolute inset-0" />;
}

// ════════════════════════════════════════════════════════════════════════════
// Loadings heatmap (CSS table)
// ════════════════════════════════════════════════════════════════════════════

function loadingBg(val: number): string {
  const a = Math.min(1, Math.abs(val)) * 0.5;
  if (val > 0) return `rgba(34, 197, 94, ${a})`;
  if (val < 0) return `rgba(239, 68, 68, ${a})`;
  return "transparent";
}

function LoadingsHeatmap({
  rowLabels,
  numComponents,
  loadings,
  varianceExplained,
  tickerRows = false,
}: {
  rowLabels: string[];
  numComponents: number;
  loadings: number[][]; // variables × components
  varianceExplained: number[];
  /** Rows are tickers (not fundamentals metrics) → open-in-Charts icon. */
  tickerRows?: boolean;
}) {
  const comps = Math.min(numComponents, varianceExplained.length);
  const rowsPager = usePagedRows(rowLabels);
  return (
    <div className="absolute inset-0 overflow-auto p-1">
      <PagedRowsBar pager={rowsPager} testId="pca-heatmap-pager" />
      <table className="text-[10px] font-mono border-collapse">
        <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
          <tr>
            <th className="p-1 border border-border/30 bg-card sticky left-0 z-30" />
            {Array.from({ length: comps }, (_, c) => (
              <th key={c} className="p-1 border border-border/30 bg-card/50 text-muted-foreground font-normal align-bottom" data-col={`pc-${c + 1}`}>
                <ColHead
                  col={`pc-${c + 1}`}
                  hintId={`pca-col-pc-${c + 1}`}
                  align="center"
                  label={<>Factor {c + 1}<span className="block text-[8px] text-muted-foreground dark:text-muted-foreground/85">explains {(varianceExplained[c] * 100).toFixed(1)}%</span></>}
                  hint={{
                    does: `Principal component ${c + 1}: a blend of the inputs that explains ${(varianceExplained[c] * 100).toFixed(1)}% of their variance. Factors are ordered by how much they explain.`,
                    read: tickerRows
                      ? `Cell = the name's loading on Factor ${c + 1} (−1 to +1). Same sign = moves together on this factor. For returns, Factor 1 is usually the market.`
                      : `Cell = the metric's loading on Factor ${c + 1} (−1 to +1). Metrics with large same-sign loadings drive this factor together.`,
                  }}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rowsPager.shown.map((label, shownAt) => { const i = rowsPager.start + shownAt; return (
            <tr key={i}>
              <td
                className="p-1 border border-border/30 bg-card font-semibold text-muted-foreground whitespace-nowrap sticky left-0 z-10"
                title={label}
              >
                {label}
                {tickerRows && <OpenInChartsButton ticker={label} source="PCA" testId={`pca-load-open-charts-${label}`} className="ml-1" />}
              </td>
              {Array.from({ length: comps }, (_, c) => {
                const val = loadings[i]?.[c] ?? 0;
                return (
                  <td
                    key={c}
                    className="p-1 border border-border/30 text-center"
                    style={{ backgroundColor: loadingBg(val) }}
                    title={`${label} · PC${c + 1}: ${val.toFixed(4)}`}
                  >
                    {val.toFixed(2)}
                  </td>
                );
              })}
            </tr>
          ); })}
        </tbody>
      </table>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Residual table (mode 3)
// ════════════════════════════════════════════════════════════════════════════

// Column filters — keys match the sort keys; β columns follow numFactors.
// Resid Z filters on the signed value shown (sort uses |z|); ∞ half-life counts as blank.
// Built (and the sort/filter state held) by the page so a workspace can capture it.
// Plain-English headers (docs/plain-english-headers-plan.md §G8); keys unchanged.
const RESID_LABEL = { ticker: "Ticker", z: "Stretch vs factors (s-score)", halfLife: G.halfLifeDays } as const;
const betaLabel = (c: number) => `Beta to factor ${c + 1}`;
/** |s| for ranking; non-reverting names (NaN) sort last. */
const absOrNeg = (v: number) => (Number.isFinite(v) ? Math.abs(v) : -Infinity);
const RESID_HINT: Record<"ticker" | "z" | "halfLife", Hint> = {
  ticker: { does: "The name. Click a row to plot its cumulative residual above." },
  z: {
    does: "How far the name's cumulative return that the factors don't explain sits from its own mean-reverting level, in equilibrium standard deviations (Avellaneda–Lee s-score, fitted over the whole PCA window).",
    read: "+ = it has run AHEAD of its factors (rich), − = it has lagged them (cheap). Amber when |s| ≥ 2. Sorts by |s|; the filter uses the signed value.",
    note: "— when the cumulative residual doesn't mean-revert over this window. Residual s-score rank below re-fits on a rolling 60-day window and tests it.",
  },
  halfLife: {
    does: "Half-life of the cumulative residual from an OU (AR(1)) fit, in bars of the run (trading days, or weeks on weekly Returns): how long half of a stretch vs the factors has taken to close.",
    read: "Shorter = faster mean reversion. ∞ = the cumulative residual doesn't mean-revert over this window.",
  },
};
const betaHint = (c: number): Hint => ({
  does: `OLS regression loading of the name's daily log return on factor ${c + 1}'s daily score (with an intercept and the other factors).`,
  read: c === 0 ? "Factor 1 is usually the market, so this is close to a market beta." : undefined,
});

function residualFilterColumns(numFactors: number): FilterColumn<ResidualRow>[] {
  return [
    { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
    { key: "z", type: "num", label: RESID_LABEL.z, get: (r) => (Number.isFinite(r.residualZ) ? r.residualZ : null) },
    { key: "halfLife", type: "num", label: RESID_LABEL.halfLife, get: (r) => r.halfLife },
    ...Array.from({ length: numFactors }, (_, c): FilterColumn<ResidualRow> => ({
      key: `beta:${c}`, type: "num", label: betaLabel(c), get: (r) => r.betas[c],
    })),
  ];
}

function ResidualTable({
  residuals,
  numFactors,
  selected,
  onSelect,
  sortKey,
  setSortKey,
  sortDir,
  setSortDir,
  cf,
}: {
  residuals: ResidualRow[];
  numFactors: number;
  selected: string;
  onSelect: (t: string) => void;
  sortKey: string;
  setSortKey: (k: string) => void;
  sortDir: "asc" | "desc";
  setSortDir: (d: "asc" | "desc" | ((d: "asc" | "desc") => "asc" | "desc")) => void;
  cf: ColumnFilters<ResidualRow>;
}) {
  const handleSort = (key: string) => {
    if (key === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "ticker" || key === "halfLife" ? "asc" : "desc");
    }
  };
  const head = (key: string, label: string, hint: Hint, align: "left" | "right" = "right") => (
    <ColHead col={key} hintId={`pca-resid-col-${key.replace(":", "-")}`} label={label} hint={hint} align={align}
      active={sortKey === key} dir={sortDir} onSort={() => handleSort(key)}
      filter={<ColumnFilterButton cf={cf} columnKey={key} rows={residuals} />} />
  );
  const filtered = useMemo(() => cf.apply(residuals), [cf.apply, residuals]);
  const sorted = useMemo(() => {
    const rows = [...filtered];
    const dir = sortDir === "asc" ? 1 : -1;
    const val = (r: ResidualRow): number | string => {
      if (sortKey === "ticker") return r.ticker;
      if (sortKey === "z") return Number.isFinite(r.residualZ) ? Math.abs(r.residualZ) : -Infinity;
      if (sortKey === "halfLife") return r.halfLife;
      if (sortKey.startsWith("beta:")) return r.betas[parseInt(sortKey.slice(5), 10)] ?? NaN;
      return 0;
    };
    rows.sort((a, b) => {
      const av = val(a), bv = val(b);
      if (typeof av === "string" || typeof bv === "string") return dir * String(av).localeCompare(String(bv));
      const am = !Number.isFinite(av), bm = !Number.isFinite(bv);
      if (am && bm) return 0;
      if (am) return 1;   // missing/∞ always last
      if (bm) return -1;
      return dir * (av - bv);
    });
    return rows;
  }, [filtered, sortKey, sortDir]);
  const rowsPager = usePagedRows(sorted);

  return (
    <div className="absolute inset-0 overflow-auto">
      <ColumnFilterBar cf={cf} shown={filtered.length} total={residuals.length} className="px-1 py-1" />
      <PagedRowsBar pager={rowsPager} testId="pca-residual-pager" />
      <table className="w-full text-[10px] font-mono">
        <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
          <tr className="text-muted-foreground">
            <th className="p-1 text-left align-bottom font-normal" data-col="ticker">{head("ticker", RESID_LABEL.ticker, RESID_HINT.ticker, "left")}</th>
            <th className="p-1 text-right align-bottom font-normal" data-col="z">{head("z", RESID_LABEL.z, RESID_HINT.z)}</th>
            <th className="p-1 text-right align-bottom font-normal" data-col="halfLife">{head("halfLife", RESID_LABEL.halfLife, RESID_HINT.halfLife)}</th>
            {Array.from({ length: numFactors }, (_, c) => (
              <th key={c} className="p-1 text-right align-bottom font-normal" data-col={`beta:${c}`}>{head(`beta:${c}`, betaLabel(c), betaHint(c))}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rowsPager.shown.map((r) => (
            <tr
              key={r.ticker}
              className={`cursor-pointer ${r.ticker === selected ? "bg-primary/20" : "hover:bg-primary/10"}`}
              onClick={() => onSelect(r.ticker)}
            >
              <td className="p-1 font-semibold whitespace-nowrap">{r.ticker}<OpenInChartsButton ticker={r.ticker} source="PCA" testId={`pca-resid-open-charts-${r.ticker}`} className="ml-1.5" /></td>
              <td
                className="p-1 text-right"
                style={{ color: Math.abs(r.residualZ) >= 2 ? "#f59e0b" : "rgb(var(--c-slate-400))" }}
              >
                {Number.isFinite(r.residualZ) ? r.residualZ.toFixed(2) : "—"}
              </td>
              <td className="p-1 text-right text-muted-foreground">
                {Number.isFinite(r.halfLife) ? r.halfLife.toFixed(0) : "∞"}
              </td>
              {Array.from({ length: numFactors }, (_, c) => (
                <td key={c} className="p-1 text-right text-muted-foreground dark:text-muted-foreground/85">
                  {(r.betas[c] ?? 0).toFixed(2)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// In-app help
// ════════════════════════════════════════════════════════════════════════════

function HelpOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-card border border-border rounded-lg max-w-3xl w-full max-h-[85vh] overflow-auto shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border sticky top-0 bg-card z-10">
          <HelpCircle className="w-4 h-4 text-primary" />
          <span className="text-sm font-bold">Using the PCA page</span>
          <div className="flex-1" />
          <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={onClose} title="Close">
            <X className="w-4 h-4" />
          </Button>
        </div>
        <div className="p-4 space-y-4 text-xs leading-relaxed text-muted-foreground">
          <p>
            <span className="text-foreground">PCA compresses many co-moving series into a few independent
            "factors" ranked by importance.</span> For returns, <b className="text-foreground">PC1 ≈ the market</b>{" "}
            (everything moving together); PC2, PC3… are the next strongest leftover patterns (style / sector spreads),
            each independent of the ones before it.
          </p>

          <div>
            <div className="text-foreground font-semibold uppercase tracking-wider text-[10px] mb-1">Controls</div>
            <ul className="space-y-0.5">
              <li><b className="text-foreground">Min Obs</b> — min trading days of history; shorter names are dropped (see the "Excluded" note). All names are trimmed to a common date window.</li>
              <li><b className="text-foreground">Components</b> — how many PCs to show; in Residual mode, how many factors to strip out.</li>
              <li><b className="text-foreground">corr / cov</b> — corr (default) treats every name equally; cov lets high-vol names dominate PC1.</li>
              <li><b className="text-foreground">Clusters</b> — (Clustering mode) number of groups. <b className="text-foreground">Run</b> — computes; click again to cancel.</li>
            </ul>
          </div>

          <div>
            <div className="text-foreground font-semibold uppercase tracking-wider text-[10px] mb-1">Modes</div>
            <ul className="space-y-0.5">
              <li><b className="text-foreground">Factors</b> — the plain decomposition. How correlated is the universe, and which names are most market-sensitive.</li>
              <li><b className="text-foreground">Clustering</b> — colors the scatter by data-driven groups that trade together (pairs / basket candidates).</li>
              <li><b className="text-foreground">Residual</b> — strips out common factor moves, leaving idiosyncratic residuals → mean-reversion candidates.</li>
              <li><b className="text-foreground">Fundamentals</b> — PCA over a snapshot of valuation / growth / yield metrics (single date, no time series).</li>
            </ul>
          </div>

          <div>
            <div className="text-foreground font-semibold uppercase tracking-wider text-[10px] mb-1">Reading the panels</div>
            <ul className="space-y-0.5">
              <li><b className="text-foreground">PC1/PC2 scatter</b> — each dot is a ticker; close together = co-move. x = market exposure, y = the PC2 style split. Colored by the chosen classification level (or cluster).</li>
              <li><b className="text-foreground">Scree</b> — variance per PC + cumulative line. A big PC1 bar = strong common factor; the elbow shows how many factors matter.</li>
              <li><b className="text-foreground">Factor time series</b> — cumulative path of each PC's score (PC1 ≈ the market's move).</li>
              <li><b className="text-foreground">Loadings heatmap</b> — each row is a ticker's exposure to Factor 1, 2, 3… (the PCs; green +, red −); similar rows behave similarly.</li>
            </ul>
          </div>

          <div>
            <div className="text-foreground font-semibold uppercase tracking-wider text-[10px] mb-1">Residual table cheat-sheet</div>
            <ul className="space-y-0.5">
              <li><b className="text-foreground">Stretch vs factors (s-score)</b> — how far the cumulative return the factors don't explain sits from its mean-reverting level, in equilibrium σ. <b className="text-foreground">+</b> = ran ahead of its factors (rich), <b className="text-foreground">−</b> = lagged (cheap); <b className="text-foreground">|s| ≥ 2</b> is a big stretch. — = no mean reversion over this window.</li>
              <li><b className="text-foreground">Half-life (days, or weeks on weekly Returns)</b> — OU half-life of that cumulative residual: how long half of a stretch has taken to close; ∞ = no mean reversion. Click a row to plot its cumulative residual path.</li>
              <li><b className="text-foreground">Beta to factor n</b> — the name's regression loading on factor n.</li>
            </ul>
          </div>

          <p className="text-[10px] text-muted-foreground dark:text-muted-foreground/85">
            Note: PCs are statistical patterns, not causes; their sign/order can shift as the universe changes (signs are
            stabilized so PC1 stays positive). Return modes use daily or weekly log-returns (the Returns control); half-lives are then in days or weeks.
          </p>
        </div>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Page
// ════════════════════════════════════════════════════════════════════════════

export default function PCA() {
  const { filteredTickersList } = useUniverse();
  const basketScope = useBasketScope("reit-viz:basket-scope:pca");
  const universePin = useUniversePin();
  const ct = useChartTheme(); // scree recharts axis/tooltip/line colours

  const [mode, setMode] = usePersistedState<PcaMode>("pca.mode", "factors");
  const [minObs, setMinObs] = usePersistedState<number>("pca.minObs", 120);
  // Return frequency for the return modes: weekly (week-end closes dated Friday) lines up names on
  // different exchanges / holiday calendars that daily returns misalign (frequency plan F3 #6).
  const [retFreq, setRetFreq] = usePersistedState<"daily" | "weekly">("pca.retFreq", "daily");
  const weeklyRet = retFreq === "weekly";
  /** Min obs is entered in trading days; weekly counts weeks (floor 26). */
  const minObsEff = weeklyRet ? Math.max(26, Math.round(minObs / 5)) : minObs;
  const [numComponents, setNumComponents] = usePersistedState<number>("pca.numComponents", 3);
  const [standardizeMode, setStandardizeMode] = usePersistedState<PcaStandardizeMode>(
    "pca.standardize",
    "correlation",
  );
  const [kClusters, setKClusters] = usePersistedState<number>("pca.kClusters", 4);
  const [selectedMetrics, setSelectedMetrics] = usePersistedState<string[]>(
    "pca.metrics",
    DEFAULT_FUNDAMENTAL_METRICS.slice(0, 6),
  );
  // Returns modes run on price by default, or on a metric's changes (P3).
  const [seriesMetric, setSeriesMetric] = usePersistedState<string>("pca.seriesMetric", "close");
  const [seriesChange, setSeriesChange] = usePersistedState<ChangeMode | undefined>("pca.seriesChange", undefined);
  const sv = metricView(seriesMetric, seriesChange);
  const metricRun = mode !== "fundamentals" && !sv.isPrice;

  const [availableMetrics, setAvailableMetrics] = useState<string[]>(DEFAULT_FUNDAMENTAL_METRICS);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  // Persisted so the run output survives navigating away and back (same
  // pattern as the other optimizers' "<page>:results" keys).
  const [savedResult, setResult] = usePersistedState<PcaRun | null>("pca.result", null);
  // A group result is too big to persist.
  const [groupResult, setGroupResult] = useState<PcaRun | null>(null);
  const result = groupResult ?? savedResult;
  const [maximized, setMaximized] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [residualTicker, setResidualTicker] = useState<string>("");
  // Which two components the scatter plots (0-based). Changing these re-plots
  // instantly without re-running the decomposition.
  const [pcX, setPcX] = usePersistedState<number>("pca.pcX", 0);
  const [pcY, setPcY] = usePersistedState<number>("pca.pcY", 1);
  const cancelRef = useRef(false);
  const cancelPoolRef = useRef<(() => void) | null>(null);
  // Residual table sort + column filters (lifted out of ResidualTable).
  const [residSortKey, setResidSortKey] = useState<string>("z");
  const [residSortDir, setResidSortDir] = useState<"asc" | "desc">("desc");
  const residNumFactors = result?.numComponents ?? 0;
  const residFilterColumns = useMemo(() => residualFilterColumns(residNumFactors), [residNumFactors]);
  const residCf = useColumnFilters(residFilterColumns, { persistKey: "pca-residuals" });

  // Scope: the page's own source and groups, on top of the global universe.
  const group = useGroupScope(filteredTickersList as any[], "pca");
  const scopeSerialize = group.serialize;
  const scopeHydrate = group.hydrate;

  // ── Workspace save/restore: settings only — the run output (pca.result) is
  // large and recomputable, so it stays out of the workspace. ──
  const serializePca = useCallback(() => ({
    mode, minObs, retFreq, numComponents, standardizeMode, kClusters, selectedMetrics,
    pcX, pcY, residualTicker, maximized,
    residSortKey, residSortDir, residColFilters: residCf.filters,
    basketId: basketScope.basketId,
    groupScope: scopeSerialize(),
    universePin: universePin.serialize(),
    ...(sv.isPrice ? {} : { seriesMetric: sv.metric, seriesChange }),
  }), [mode, minObs, retFreq, numComponents, standardizeMode, kClusters, selectedMetrics, pcX, pcY, residualTicker, maximized,
    residSortKey, residSortDir, residCf.filters, basketScope.basketId, scopeSerialize, universePin.serialize, sv.isPrice, sv.metric, seriesChange]);
  const { setBasketId: setPcaBasketId } = basketScope;
  const restorePca = useCallback((s: any) => {
    if (!s) return;
    if (MODES.some((m) => m.value === s.mode)) setMode(s.mode);
    const num = (v: any) => typeof v === "number" && Number.isFinite(v);
    if (num(s.minObs)) setMinObs(s.minObs);
    if (s.retFreq === "daily" || s.retFreq === "weekly") setRetFreq(s.retFreq);
    if (num(s.numComponents)) setNumComponents(s.numComponents);
    if (s.standardizeMode === "correlation" || s.standardizeMode === "covariance") setStandardizeMode(s.standardizeMode);
    if (num(s.kClusters)) setKClusters(s.kClusters);
    if (Array.isArray(s.selectedMetrics)) setSelectedMetrics(s.selectedMetrics.filter((m: any) => typeof m === "string"));
    // Older saves have no series: they were price runs.
    setSeriesMetric(normalizeMetricParam(s.seriesMetric));
    setSeriesChange(s.seriesChange === "pct" || s.seriesChange === "level" ? s.seriesChange : undefined);
    if (num(s.pcX)) setPcX(s.pcX);
    if (num(s.pcY)) setPcY(s.pcY);
    if (typeof s.residualTicker === "string") setResidualTicker(s.residualTicker);
    if (s.maximized === null || typeof s.maximized === "string") setMaximized(s.maximized);
    if (typeof s.residSortKey === "string") setResidSortKey(s.residSortKey);
    if (s.residSortDir === "asc" || s.residSortDir === "desc") setResidSortDir(s.residSortDir);
    if (s.residColFilters !== undefined) residCf.setAll(s.residColFilters);
    if (typeof s.basketId === "string") setPcaBasketId(s.basketId);
    scopeHydrate(s.groupScope);
    if ("universePin" in s) universePin.hydrate(s.universePin);
  }, [setMode, setMinObs, setNumComponents, setStandardizeMode, setKClusters, setSelectedMetrics, setPcX, setPcY, residCf.setAll, setPcaBasketId, scopeHydrate, universePin.hydrate]);
  useWorkspaceTab("pca", serializePca, restorePca);

  // Discover which candidate fundamentals the workbook actually carries.
  useEffect(() => {
    getTickers().then((ts) => {
      const metricSet = new Set<string>();
      for (const t of ts) {
        const ms = (t as any).metrics as (string | { name: string })[] | undefined;
        if (ms) for (const m of ms) metricSet.add(typeof m === "string" ? m : m.name);
      }
      // Stored OR derived from stored series (earnings yields).
      const present = DEFAULT_FUNDAMENTAL_METRICS.filter((m) => isMetricBacked(m, (s) => metricSet.has(s)));
      if (present.length > 0) {
        setAvailableMetrics(present);
        setSelectedMetrics((prev) => {
          const filtered = prev.filter((m) => present.includes(m));
          return filtered.length >= 2 ? filtered : present.slice(0, 6);
        });
      }
    });
  }, [setSelectedMetrics]);

  // Who runs: the scope, narrowed by the basket. Basket members the workbook
  // doesn't hold still run, on price.
  const { data: allBook = [] } = useQuery<{ ticker: string }[]>({ queryKey: ["tickers-list"], queryFn: async () => (await import("@/lib/dataService")).getTickers() });
  const basketOutside = useBasketOutsiders(basketScope.members, allBook, group.pool);
  const liveScopeNames = useMemo(() => {
    const inBasket = (m: { ticker: string; fdsTicker?: string }) =>
      basketScope.inScope(m.ticker) || (!!m.fdsTicker && basketScope.inScope(m.fdsTicker));
    const out = group.rowsWithBasket(!!basketScope.members).filter(inBasket).map((m) => ({ label: m.inWorkbook ? m.ticker : scopeLabel(m), inWorkbook: !!m.inWorkbook, row: m }));
    const have = new Set(out.map((n) => n.label.toUpperCase()));
    for (const m of inSelection(basketOutside, group.selection)) {
      if (!have.has(scopeLabel(m).toUpperCase())) out.push({ label: scopeLabel(m), inWorkbook: false, row: m });
    }
    return out;
  }, [group.members, group.rowsWithBasket, group.selection, basketScope.members, basketScope.inScope, basketOutside]);
  // Broadest name pool (group pool + basket outsiders) for a template's exact saved list.
  const poolNames = useMemo(() => {
    const out = group.pool.map((m) => ({ label: m.inWorkbook ? m.ticker : scopeLabel(m), inWorkbook: !!m.inWorkbook, row: m }));
    const have = new Set(out.map((n) => n.label.toUpperCase()));
    for (const m of basketOutside) {
      if (!have.has(scopeLabel(m).toUpperCase())) { out.push({ label: scopeLabel(m), inWorkbook: false, row: m }); have.add(scopeLabel(m).toUpperCase()); }
    }
    return out;
  }, [group.pool, basketOutside]);
  const scopeNames = useMemo(
    () => (universePin.exact ? universePin.pick(poolNames, (n) => n.label) : liveScopeNames),
    [universePin.exact, universePin.pick, poolNames, liveScopeNames],
  );
  const liveScopeLabels = useMemo(() => liveScopeNames.map((n) => n.label), [liveScopeNames]);
  const poolLabels = useMemo(() => poolNames.map((n) => n.label), [poolNames]);
  const universeTickers = useMemo(() => scopeNames.filter((n) => n.inWorkbook).map((n) => n.label), [scopeNames]);
  const global = group.source === "global";
  // Anything beyond a workbook-sized run goes to the worker.
  const groupRun = global || scopeNames.length > GROUP_RUN_NAMES || scopeNames.some((n) => !n.inWorkbook);
  // Point colors: a classification level (all 77 REITs share one Sector, so
  // the default is Sub-Industry); clustering mode colors by cluster instead.
  const workbookTax = useClassTaxonomy();
  const classTax = global ? group.taxonomy : workbookTax;
  const [colorLevel, setColorLevel] = usePersistedState<string>("reit-viz:pca:color-level", "subindustry");
  const colorLevelKey = visibleClassKey(colorLevel, classTax);
  const sectorByTicker = useMemo(() => {
    const m: Record<string, string> = {};
    for (const t of filteredTickersList) m[t.ticker] = (t as any)[colorLevelKey] || "—";
    for (const n of scopeNames) m[n.label] = n.row[colorLevelKey] || "—";
    return m;
  }, [filteredTickersList, scopeNames, colorLevelKey]);

  const run = useCallback(async () => {
    setRunning(true);
    setError(null);
    setResult(null);
    setGroupResult(null);
    cancelRef.current = false;
    try {
      if (mode === "fundamentals" && global) throw new Error("Fundamentals needs workbook data. Switch Source to Workbook.");
      if (metricRun) {
        // PCA of a metric's changes: workbook names only (other names carry no metric), one batch load.
        if (global) throw new Error(`${sv.metric} needs workbook data. Switch Source to Workbook, or set Series back to Price.`);
        const tickers = universeTickers;
        const offBook = scopeNames.length - tickers.length;
        if (tickers.length < 3) throw new Error("Need at least 3 workbook names in scope.");
        setProgress({ current: 0, total: 1 });
        const raw = await buildMetricMatrix(tickers, sv.metric);
        if (cancelRef.current) return;
        // Density guard: a quarterly (or monthly) series' daily changes are mostly zero, then a jump.
        const sparse: string[] = [];
        let firstReason = "";
        for (let c = 0; c < raw.tickers.length; c++) {
          const pts: { time: string; value: number }[] = [];
          for (let r = 0; r < raw.dates.length; r++) { const v = raw.prices[r][c]; if (v !== null) pts.push({ time: raw.dates[r], value: v }); }
          const g = pts.length ? densityGate("seasonal", pts) : null;
          if (!g || g.verdict === "block") { sparse.push(raw.tickers[c]); if (g && !firstReason) firstReason = g.reason; }
        }
        const dense = new Set(raw.tickers.filter((t) => !sparse.includes(t)));
        if (dense.size < 3) throw new Error(`${sv.metric}: ${firstReason || "no usable history"} PCA needs daily changes.`);
        let pm = selectColumns(raw, dense);
        if (weeklyRet) pm = weeklyPriceMatrix(pm);
        let cleaned = alignAndClean(pm, minObsEff);
        const thin = thinCoverage(raw, cleaned.dates, cleaned.tickers, METRIC_MIN_COVERAGE);
        if (thin.length) {
          const keep = new Set(cleaned.tickers.filter((t) => !thin.includes(t)));
          pm = selectColumns(pm, keep);
          cleaned = alignAndClean(pm, minObsEff);
        }
        if (cleaned.tickers.length < 3) throw new Error(`Too few names with enough ${sv.metric} history (need 3).`);
        if (cleaned.prices.length < numComponents + 2) throw new Error("Not enough observations for the requested components.");
        const changes = toMetricChanges(cleaned.prices, sv.spec);
        const obsDates = cleaned.dates.slice(1);
        const pca = computePCA(
          { rowLabels: obsDates, colLabels: cleaned.tickers, matrix: changes },
          { mode: standardizeMode, maxComponents: Math.min(cleaned.tickers.length, 10) },
        );
        let clusters: number[] | undefined;
        let colorKey: string[];
        if (mode === "clustering") {
          clusters = clusterLoadings(pca.loadings, Math.max(2, numComponents), kClusters);
          colorKey = clusters.map((c) => `Cluster ${c + 1}`);
        } else {
          colorKey = cleaned.tickers.map((t) => sectorByTicker[t] || "—");
        }
        let residuals: ResidualRow[] | undefined;
        if (mode === "residual") {
          residuals = factorModelResiduals(changes, pca.scores, numComponents, cleaned.tickers);
          const top = [...residuals].sort((a, b) => absOrNeg(b.residualZ) - absOrNeg(a.residualZ))[0];
          if (top) setResidualTicker(top.ticker);
        }
        setResult({
          mode, pca, obsDates, pointLabels: cleaned.tickers, scatterSource: pca.loadings, colorKey, clusters, residuals, numComponents,
          dropped: cleaned.dropped.filter((t) => !thin.includes(t)),
          metric: { label: sv.label, metric: sv.metric, sparse, thin, offBook },
        });
        setProgress({ current: 1, total: 1 });
        return;
      }
      if (mode !== "fundamentals" && groupRun) {
        if (scopeNames.length < 3) throw new Error("Need at least 3 names in scope.");
        setProgress({ current: 0, total: scopeNames.length });
        const given: { label: string; dates: string[]; values: number[] }[] = [];
        const book = scopeNames.filter((n) => n.inWorkbook);
        let next = 0;
        await Promise.all(Array.from({ length: 6 }, async () => {
          while (next < book.length) {
            const n = book[next++];
            const pts = await getMetricSeries(n.label, "close", { slim: true }).catch(() => []);
            given.push({ label: n.label, dates: pts.map((p) => p.time), values: pts.map((p) => p.value) });
          }
        }));
        if (cancelRef.current) return;
        const pool = new RealWorkerPool(() => new Worker(new URL("../workers/pca.worker.ts", import.meta.url), { type: "module" }), 1);
        // A terminated worker never answers, so Cancel has to settle the wait itself.
        const cancelled = new Promise<null>((done) => {
          cancelPoolRef.current = () => { pool.terminate(); done(null); };
        });
        try {
          const out = await Promise.race([cancelled, pool.run<any>(
            {
              type: "groupPca", given,
              ids: scopeNames.filter((n) => !n.inWorkbook).map((n) => ({ id: n.label, label: n.label })),
              since: sinceForWindow(GROUP_PCA_BARS), origin: self.location.origin,
              minObs: minObsEff, numComponents, kClusters, standardizeMode, mode, returns: retFreq,
            },
            (m) => { if (!cancelRef.current) setProgress({ current: m.done, total: m.total || 1 }); },
          )]);
          if (!out || cancelRef.current) return;
          const clusterKey = out.clusters?.map((c: number) => `Cluster ${c + 1}`);
          if (mode === "residual") {
            const top = [...(out.residuals as ResidualRow[])].sort((a, b) => absOrNeg(b.residualZ) - absOrNeg(a.residualZ))[0];
            if (top) setResidualTicker(top.ticker);
          }
          setGroupResult({
            mode, pca: out.pca, obsDates: out.obsDates, pointLabels: out.tickers, scatterSource: out.pca.loadings,
            colorKey: clusterKey ?? out.tickers.map((t: string) => sectorByTicker[t] || "—"),
            clusters: out.clusters, residuals: out.residuals, numComponents, dropped: out.dropped,
            report: { missing: out.missing, tooShort: out.tooShort, stale: out.stale, bars: out.bars },
          });
        } finally {
          cancelPoolRef.current = null;
          pool.terminate();
        }
        return;
      }

      const tickers = universeTickers;
      if (tickers.length < 3) throw new Error("Need at least 3 tickers in the universe.");

      if (mode === "fundamentals") {
        if (selectedMetrics.length < 2) throw new Error("Select at least 2 fundamental metrics.");
        setProgress({ current: 0, total: 1 });
        const fm = await buildFundamentalsMatrix(tickers, selectedMetrics);
        if (fm.rowLabels.length < 3) throw new Error("Too few tickers with complete fundamentals.");
        const pca = computePCA(
          { rowLabels: fm.rowLabels, colLabels: fm.colLabels, matrix: fm.matrix },
          { mode: "correlation", maxComponents: Math.min(fm.colLabels.length, 10) },
        );
        // Scatter = tickers projected onto scores; loadings heatmap rows = metrics.
        setResult({
          mode,
          pca,
          obsDates: [],
          pointLabels: fm.rowLabels,
          scatterSource: pca.scores,
          colorKey: fm.rowLabels.map((t) => sectorByTicker[t] || "—"),
          numComponents,
          dropped: fm.dropped,
        });
        setProgress({ current: 1, total: 1 });
        return;
      }

      // Return-based modes (factors / clustering / residual).
      setProgress({ current: 0, total: tickers.length });
      const pm0 = await buildPriceMatrix(tickers, "close", (d, t) => {
        if (!cancelRef.current) setProgress({ current: d, total: t });
      });
      if (cancelRef.current) return;
      const pm = weeklyRet ? weeklyPriceMatrix(pm0) : pm0;
      const cleaned = alignAndClean(pm, minObsEff);
      if (cleaned.tickers.length < 2) throw new Error("Too few tickers with sufficient price history.");
      if (cleaned.prices.length < numComponents + 2) {
        throw new Error("Not enough observations for the requested components.");
      }
      const returns = toLogReturns(cleaned.prices);
      const obsDates = cleaned.dates.slice(1);
      const pca = computePCA(
        { rowLabels: obsDates, colLabels: cleaned.tickers, matrix: returns },
        { mode: standardizeMode, maxComponents: Math.min(cleaned.tickers.length, 10) },
      );

      let clusters: number[] | undefined;
      let colorKey: string[];
      if (mode === "clustering") {
        clusters = clusterLoadings(pca.loadings, Math.max(2, numComponents), kClusters);
        colorKey = clusters.map((c) => `Cluster ${c + 1}`);
      } else {
        colorKey = cleaned.tickers.map((t) => sectorByTicker[t] || "—");
      }

      let residuals: ResidualRow[] | undefined;
      if (mode === "residual") {
        residuals = factorModelResiduals(returns, pca.scores, numComponents, cleaned.tickers);
        const top = [...residuals].sort((a, b) => absOrNeg(b.residualZ) - absOrNeg(a.residualZ))[0];
        if (top) setResidualTicker(top.ticker);
      }

      setResult({
        mode,
        pca,
        obsDates,
        pointLabels: cleaned.tickers,
        scatterSource: pca.loadings,
        colorKey,
        clusters,
        residuals,
        numComponents,
        dropped: cleaned.dropped,
      });
    } catch (e: any) {
      setError(e?.message || "PCA run failed.");
    } finally {
      setRunning(false);
    }
  }, [
    mode,
    universeTickers,
    scopeNames,
    groupRun,
    global,
    minObs,
    numComponents,
    standardizeMode,
    kClusters,
    selectedMetrics,
    metricRun,
    sv.metric,
    sv.label,
    sv.spec,
    sectorByTicker,
  ]);
  useOptimizerRunAll(run); // unified /optimizers "Run selected" fan-out

  // Recolor without a re-run when the level changes (cluster colors stay).
  const colorKeys = useMemo(
    () => (!result ? [] : result.mode === "clustering" ? result.colorKey : result.pointLabels.map((t) => sectorByTicker[t] || "—")),
    [result, sectorByTicker],
  );
  const colorMap = useMemo(
    () => (result ? buildColorMap(colorKeys) : {}),
    [result],
  );

  // Plotted scatter axes, derived from the chosen component indices (clamped to
  // the available count so a smaller re-run can't reference a missing PC).
  const scatterXY = useMemo(() => {
    if (!result) return { xs: [] as number[], ys: [] as number[], cx: 0, cy: 1 };
    const nc = result.pca.varianceExplained.length;
    const cx = Math.min(Math.max(0, pcX), Math.max(0, nc - 1));
    const cy = Math.min(Math.max(0, pcY), Math.max(0, nc - 1));
    const src = result.scatterSource;
    return { xs: src.map((r) => r[cx] ?? 0), ys: src.map((r) => r[cy] ?? 0), cx, cy };
  }, [result, pcX, pcY]);

  // Factor time-series lines.
  const factorSeries = useMemo(() => {
    if (!result || result.mode === "fundamentals") return [];
    if (result.mode === "residual") {
      const r = result.residuals?.find((x) => x.ticker === residualTicker) || result.residuals?.[0];
      if (!r) return [];
      return [
        {
          name: `${r.ticker} residual`,
          color: "#f59e0b",
          data: result.obsDates.map((time, i) => ({ time, value: r.residualCum[i] })),
        },
      ];
    }
    const k = Math.min(result.numComponents, result.pca.scores[0]?.length ?? 0);
    const lines: { name: string; color: string; data: { time: string; value: number }[] }[] = [];
    for (let c = 0; c < k; c++) {
      let acc = 0;
      const data = result.obsDates.map((time, i) => {
        acc += result.pca.scores[i][c];
        return { time, value: acc };
      });
      lines.push({ name: `PC${c + 1}`, color: PALETTE[c % PALETTE.length], data });
    }
    return lines;
  }, [result, residualTicker]);

  // Scree chart data.
  const screeData = useMemo(() => {
    if (!result) return [];
    return result.pca.varianceExplained.map((ve, i) => ({
      name: `PC${i + 1}`,
      variance: +(ve * 100).toFixed(2),
      cumulative: +(result.pca.cumulativeVariance[i] * 100).toFixed(2),
    }));
  }, [result]);

  // Heatmap rows: metrics for fundamentals, tickers otherwise.
  const heatmapRows = result
    ? result.mode === "fundamentals"
      ? result.pca.variables
      : result.pca.variables
    : [];

  const activeMode = MODES.find((m) => m.value === mode)!;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {showHelp && <HelpOverlay onClose={() => setShowHelp(false)} />}
      {/* Header / controls */}
      <div className="flex-shrink-0 px-4 pt-2 pb-2 border-b border-border bg-card flex flex-wrap items-center gap-3">
        <h2 className="text-sm font-bold text-foreground tracking-tight">PCA</h2>
        <button
          data-testid="pca-help"
          className="text-muted-foreground hover:text-foreground"
          onClick={() => setShowHelp(true)}
          title="How to use this page"
        >
          <HelpCircle className="w-3.5 h-3.5" />
        </button>
        <PagePresets storageKey="reit-viz:pca:presets" capture={serializePca} apply={restorePca} testIdPrefix="pca-presets" universe={() => scopeNames.map((n) => n.label)} pin={universePin} />
        <div className="flex gap-px">
          {MODES.map((m) => (
            <button
              key={m.value}
              data-testid={`pca-mode-${m.value}`}
              disabled={global && m.value === "fundamentals"}
              title={global && m.value === "fundamentals" ? "Fundamentals needs workbook data. Switch Source to Workbook." : undefined}
              className={`text-[10px] font-mono font-bold px-2.5 py-1 rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                mode === m.value
                  ? "bg-primary text-primary-foreground"
                  : "bg-background text-muted-foreground hover:text-foreground border border-border"
              }`}
              onClick={() => setMode(m.value)}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="text-[10px] text-muted-foreground hidden md:inline">{activeMode.hint}</span>

        <div className="flex items-center gap-3 ml-auto">
          <label className="flex items-center gap-1 text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
            Basket
            <BasketScopeSelect
              scope={basketScope}
              className="h-6 w-[140px] text-[10px] font-mono"
            />
          </label>
          {mode !== "fundamentals" && (
            <span className="flex items-center gap-1 text-[9px] font-mono text-muted-foreground uppercase tracking-wider" data-testid="pca-series-wrap">
              Series
              <MetricChangeControl
                metric={sv.metric}
                changeMode={seriesChange}
                onChange={(v) => {
                  const m = normalizeMetricParam(v.metric);
                  if (m === sv.metric && v.changeMode === seriesChange) return;
                  setSeriesMetric(m);
                  setSeriesChange(m === "close" ? undefined : v.changeMode);
                  setResult(null);
                  setGroupResult(null);
                }}
                testIdPrefix="pca-series"
                className="normal-case tracking-normal"
              />
            </span>
          )}
          {mode !== "fundamentals" && (
            <div className="flex items-center gap-1 text-[9px] font-mono text-muted-foreground uppercase tracking-wider"
              title="Return frequency: daily log-returns, or week-end to week-end (closes dated Friday) — weekly lines up names on different exchanges and holiday calendars. Min obs stays in trading days (weekly counts weeks: ÷5, at least 26).">
              Returns
              <div className="flex rounded border border-border/50 overflow-hidden h-6">
                {(["daily", "weekly"] as const).map((f) => (
                  <button key={f} type="button" onClick={() => { setRetFreq(f); setResult(null); setGroupResult(null); }} data-testid={`pca-returns-${f}`}
                    className={`px-1.5 normal-case ${retFreq === f ? "bg-primary text-primary-foreground" : "hover:bg-accent"}`}>{f === "daily" ? "D" : "W"}</button>
                ))}
              </div>
            </div>
          )}
          {mode !== "fundamentals" && (
            <label className="flex items-center gap-1 text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
              Min obs
              <Input
                type="number"
                value={minObs}
                onChange={(e) => setMinObs(Math.max(20, parseInt(e.target.value) || 20))}
                className="h-6 w-16 shrink-0 px-1.5 text-[10px] font-mono"
              />
            </label>
          )}
          <label className="flex items-center gap-1 text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
            {mode === "residual" ? "Factors" : "Components"}
            <Input
              type="number"
              value={numComponents}
              onChange={(e) => setNumComponents(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
              className="h-6 w-14 shrink-0 px-1.5 text-[10px] font-mono"
            />
          </label>
          {mode !== "clustering" && (
            <label className="flex items-center gap-1 text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
              Color by
              <select value={colorLevelKey} onChange={(e) => setColorLevel(e.target.value)}
                className="h-6 bg-background border border-border rounded px-1 text-[10px] font-mono normal-case" data-testid="pca-color-level">
                {[...classTax.keys].reverse().map((k) => <option key={k} value={k}>{classTax.label(k)}</option>)}
              </select>
            </label>
          )}
          {mode === "clustering" && (
            <label className="flex items-center gap-1 text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
              Clusters
              <Input
                type="number"
                value={kClusters}
                onChange={(e) => setKClusters(Math.max(2, Math.min(12, parseInt(e.target.value) || 2)))}
                className="h-6 w-14 shrink-0 px-1.5 text-[10px] font-mono"
              />
            </label>
          )}
          {mode !== "fundamentals" && (
            <div className="flex gap-0.5">
              {(["correlation", "covariance"] as PcaStandardizeMode[]).map((sm) => (
                <button
                  key={sm}
                  className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${
                    standardizeMode === sm
                      ? "bg-primary text-primary-foreground"
                      : "bg-background text-muted-foreground border border-border hover:text-foreground"
                  }`}
                  onClick={() => setStandardizeMode(sm)}
                >
                  {sm === "correlation" ? "corr" : "cov"}
                </button>
              ))}
            </div>
          )}
          <Button
            size="sm"
            className="h-6 text-[10px] gap-1"
            onClick={() => {
              if (running) { cancelRef.current = true; cancelPoolRef.current?.(); }
              else run();
            }}
            data-testid="pca-run"
          >
            {running ? (
              <>
                <X className="w-3 h-3" /> {progress.current}/{progress.total}
              </>
            ) : (
              <>
                <Play className="w-3 h-3" /> Run
              </>
            )}
          </Button>
          <GridProminenceToggle />
        </div>
      </div>

      {/* Fundamentals metric picker */}
      {mode === "fundamentals" && (
        <div className="flex-shrink-0 px-4 py-1.5 border-b border-border/50 bg-background flex flex-wrap items-center gap-1.5">
          <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider mr-1">Metrics</span>
          {/* Shared searchable multi-picker; the chips stay as the quick toggles. */}
          <MetricPicker
            mode="multi"
            selected={selectedMetrics}
            onChangeMany={setSelectedMetrics}
            metrics={availableMetrics}
            dense
            testId="pca-metrics"
            placeholder="Pick metrics…"
            triggerClassName="h-6 text-[10px] font-mono"
          />
          <ValuationAsOfChip metrics={selectedMetrics} tickers={universeTickers} testId="pca-asof-chip" />
          {availableMetrics.map((m) => {
            const on = selectedMetrics.includes(m);
            return (
              <button
                key={m}
                className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                  on
                    ? "bg-primary/20 text-foreground border-primary/50"
                    : "bg-background text-muted-foreground border-border hover:text-foreground"
                }`}
                onClick={() =>
                  setSelectedMetrics((prev) =>
                    prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m],
                  )
                }
              >
                {m}
              </button>
            );
          })}
        </div>
      )}

      {running && progress.total > 0 && (
        <div className="flex-shrink-0 h-0.5 bg-border">
          <div
            className="h-full bg-primary transition-all"
            style={{ width: `${(progress.current / progress.total) * 100}%` }}
          />
        </div>
      )}

      {/* Source, classification levels, geography, typed names */}
      <div className="flex-shrink-0 px-4 py-1.5 border-b border-border bg-card/40" data-testid="pca-scope">
        <GroupScopeControl scope={group} dailySessions={mode !== "fundamentals"} />
        {global && mode === "fundamentals" && (
          <div className="text-[10px] text-yellow-400 mt-1" data-testid="pca-fundamentals-note">Fundamentals needs workbook data, so it doesn't run on Global. Pick another mode or switch Source to Workbook.</div>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-auto p-2">
        {universePin.state && (
          <UniversePinBanner pin={universePin} liveTickers={liveScopeLabels} available={poolLabels} testIdPrefix="pca-pin" className="mb-2" />
        )}
        {error && (
          <div className="m-2 p-3 rounded border border-red-500/40 bg-red-500/10 text-red-300 text-xs font-mono">
            {error}
          </div>
        )}

        {!result && !error && global && group.isBlank && !basketScope.members && !running && <GroupBlankNote scope={group} className="h-full" />}
        {!result && !error && !(global && group.isBlank && !basketScope.members && !running) && (
          <div className="h-full flex items-center justify-center text-muted-foreground text-xs font-mono">
            {running ? (metricRun ? `Loading ${sv.metric}…` : "Loading price history…") : `Run PCA over ${(mode === "fundamentals" ? universeTickers.length : scopeNames.length).toLocaleString()} ${global ? "names" : "tickers"} in scope.`}
          </div>
        )}

        {result && (
          <div className="flex flex-col gap-2 h-full min-h-0">
            {result.dropped.length > 0 && (
              <div className="text-[10px] font-mono text-muted-foreground">
                Excluded {result.dropped.length} ticker{result.dropped.length > 1 ? "s" : ""} (insufficient
                data): {result.dropped.slice(0, 20).join(", ")}
                {result.dropped.length > 20 ? "…" : ""}
              </div>
            )}
            {result.metric && (
              <div className="text-[10px] font-mono space-y-0.5" data-testid="pca-series-note">
                <div className="text-foreground/80">Factors of {result.metric.label}: {result.pointLabels.length} names, {result.obsDates.length.toLocaleString()} daily changes. Loadings, variance explained and residuals all describe {result.metric.metric}, not price.</div>
                {result.metric.sparse.length > 0 && <div className="text-yellow-400">Left out {result.metric.sparse.length} where {result.metric.metric} updates quarterly or less often, or barely moves: {result.metric.sparse.slice(0, 12).join(", ")}{result.metric.sparse.length > 12 ? "…" : ""}</div>}
                {result.metric.thin.length > 0 && <div className="text-yellow-400">Left out {result.metric.thin.length} with {result.metric.metric} on fewer than {Math.round(METRIC_MIN_COVERAGE * 100)}% of the common dates: {result.metric.thin.slice(0, 12).join(", ")}{result.metric.thin.length > 12 ? "…" : ""}</div>}
                {result.metric.offBook > 0 && <div className="text-muted-foreground">{result.metric.offBook} name{result.metric.offBook === 1 ? "" : "s"} outside the workbook have no {result.metric.metric} and were skipped.</div>}
              </div>
            )}
            {result.report && (
              <div className="text-[10px] font-mono space-y-0.5" data-testid="pca-run-report">
                <div className="text-muted-foreground">Group run: {result.pointLabels.length.toLocaleString()} names, {result.obsDates.length.toLocaleString()} bars, local-currency returns. Top {result.pca.varianceExplained.length} components.</div>
                {result.report.missing.length > 0 && <div className="text-yellow-400">No prices for {result.report.missing.length.toLocaleString()}: {result.report.missing.slice(0, 12).join(", ")}{result.report.missing.length > 12 ? "…" : ""}</div>}
                {result.report.tooShort.length > 0 && <div className="text-yellow-400">Left out {result.report.tooShort.length.toLocaleString()} with a short history, which would shrink everyone's window: {result.report.tooShort.slice(0, 12).join(", ")}{result.report.tooShort.length > 12 ? "…" : ""}</div>}
                {result.report.stale.length > 0 && <div className="text-yellow-400">Left out {result.report.stale.length.toLocaleString()} that stopped trading: {result.report.stale.slice(0, 12).join(", ")}{result.report.stale.length > 12 ? "…" : ""}</div>}
              </div>
            )}

            {/* Legend */}
            <div className="flex flex-wrap gap-2 text-[9px] font-mono">
              {Object.entries(colorMap).map(([key, color]) => (
                <span key={key} className="flex items-center gap-1 text-muted-foreground">
                  <span className="inline-block w-2 h-2 rounded-sm" style={{ backgroundColor: color }} />
                  {key}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 flex-1 min-h-0" style={{ minHeight: 520 }}>
              <div className="min-h-[240px]">
                <Panel
                  title={`PC scatter (${result.mode === "fundamentals" ? "scores" : "loadings"})`}
                  id="scatter"
                  maximized={maximized}
                  onMaximize={setMaximized}
                  headerExtra={
                    <>
                      <span className="text-[9px] text-muted-foreground uppercase">X</span>
                      <select
                        data-testid="pca-axis-x"
                        value={scatterXY.cx}
                        onChange={(e) => setPcX(Number(e.target.value))}
                        className="h-5 text-[10px] font-mono bg-background border border-border rounded px-1 text-foreground"
                      >
                        {result.pca.varianceExplained.map((_, i) => (
                          <option key={i} value={i}>PC{i + 1}</option>
                        ))}
                      </select>
                      <span className="text-[9px] text-muted-foreground uppercase ml-1">Y</span>
                      <select
                        data-testid="pca-axis-y"
                        value={scatterXY.cy}
                        onChange={(e) => setPcY(Number(e.target.value))}
                        className="h-5 text-[10px] font-mono bg-background border border-border rounded px-1 text-foreground"
                      >
                        {result.pca.varianceExplained.map((_, i) => (
                          <option key={i} value={i}>PC{i + 1}</option>
                        ))}
                      </select>
                    </>
                  }
                >
                  <ScatterPanel
                    labels={result.pointLabels}
                    xs={scatterXY.xs}
                    ys={scatterXY.ys}
                    colorKeys={colorKeys}
                    colorMap={colorMap}
                    xLabel={`PC${scatterXY.cx + 1} (${(result.pca.varianceExplained[scatterXY.cx] * 100).toFixed(1)}%)`}
                    yLabel={`PC${scatterXY.cy + 1} (${(result.pca.varianceExplained[scatterXY.cy] * 100).toFixed(1)}%)`}
                  />
                </Panel>
              </div>

              <div className="min-h-[240px]">
                <Panel title="Scree — variance explained" id="scree" maximized={maximized} onMaximize={setMaximized}>
                  <div className="absolute inset-0 p-2">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={screeData} margin={{ top: 8, right: 8, bottom: 4, left: -12 }}>
                        <CartesianGrid stroke="rgb(var(--ink) / 0.05)" />
                        <XAxis dataKey="name" tick={{ fontSize: 9, fill: ct.text }} />
                        <YAxis tick={{ fontSize: 9, fill: ct.text }} />
                        <Tooltip
                          contentStyle={{
                            background: ct.theme === "dark" ? "#0d1117" : ct.tooltipBg,
                            border: "1px solid rgb(var(--ink) / 0.1)",
                            fontSize: 10,
                            fontFamily: "monospace",
                          }}
                        />
                        <Bar dataKey="variance" name="Variance %">
                          {screeData.map((_, i) => (
                            <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
                          ))}
                        </Bar>
                        <Line
                          type="monotone"
                          dataKey="cumulative"
                          name="Cumulative %"
                          stroke={ct.theme === "dark" ? "#e0e0e0" : ct.textStrong}
                          strokeWidth={1.5}
                          dot={{ r: 2 }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </Panel>
              </div>

              {result.mode !== "fundamentals" && (
                <div className="min-h-[240px]">
                  <Panel
                    title={result.mode === "residual" ? "Residual (cumulative)" : "Factor time series (cumulative scores)"}
                    id="factors"
                    maximized={maximized}
                    onMaximize={setMaximized}
                  >
                    <FactorTimeSeries series={factorSeries} />
                  </Panel>
                </div>
              )}

              <div className="min-h-[240px]">
                <Panel title="Loadings heatmap" id="heatmap" maximized={maximized} onMaximize={setMaximized}>
                  <LoadingsHeatmap
                    rowLabels={heatmapRows}
                    numComponents={result.numComponents}
                    loadings={result.pca.loadings}
                    varianceExplained={result.pca.varianceExplained}
                    tickerRows={result.mode !== "fundamentals"}
                  />
                </Panel>
              </div>

              {result.mode === "residual" && result.residuals && (
                <div className="min-h-[240px] lg:col-span-2">
                  <Panel title="Idiosyncratic residuals (mean-reversion candidates)" id="residuals" maximized={maximized} onMaximize={setMaximized}>
                    <ResidualTable
                      residuals={result.residuals}
                      numFactors={result.numComponents}
                      selected={residualTicker}
                      onSelect={setResidualTicker}
                      sortKey={residSortKey}
                      setSortKey={setResidSortKey}
                      sortDir={residSortDir}
                      setSortDir={setResidSortDir}
                      cf={residCf}
                    />
                  </Panel>
                </div>
              )}
            </div>
          </div>
        )}
        <div className="mt-3" data-testid="prr-host"><PcaResidRankPanel tickers={universeTickers} outside={scopeNames.filter((n) => !n.inWorkbook).map((n) => n.label)} /></div>
      </div>
    </div>
  );
}
