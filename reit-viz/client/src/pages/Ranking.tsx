import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { visibleLevelsOf } from "@/lib/classTaxonomy";
import { useBasisFamilies } from "@/lib/useBasisFamilies";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getMultiMetricForAllTickers, getMetricTrailingForTickers, type MetricTrail, formatMetricDisplay, formatMetricValue, metricDecimals, getRevisionMomentumAll, getTickersCacheSync, getTickers, getMetricSeries } from "@/lib/dataService";
import {
  WINDOW_OPTIONS,
  BASIS_FAMILIES,
  BASIS_PERIODS,
  loadBasisAligned,
  computeAttributionRow,
  type AttributionRow,
  type BasisMode,
  type BasisPeriod,
} from "@/lib/attribution";
import { useRollAdjust } from "@/lib/useRollAdjust";
import { groupMetricsByCategory, isMetricUnavailable } from "@/lib/metricCategories";
import { useMetricUniverse } from "@/lib/metricUniverse";
import MetricPicker from "@/components/MetricPicker";
import RankingValidate from "@/components/ranking/RankingValidate";
import type { RevisionData, ClassifiedBase } from "@/lib/dataService";
import ClassificationFilters, {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { BOOK_TAG_COLUMN_ID, filterValueOf, isLiveTagColumn, isSystemTagColumn, isTagKey, tagColumnIdOf, tagFilterKey, tagValueOf, useTagColumns, useTagVersion } from "@/lib/tickerTags";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useUniverse } from "@/lib/universeContext";
import { resolveDir, computeZScores, crossSectionalZ, compositeZAt } from "@/lib/rankingEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { useAlertApply } from "@/lib/alerts";
import { useBasketScope, BasketScopeSelect, BasketLeftOutNote } from "@/components/BasketScopeSelect";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import DateInput from "@/components/DateInput";
import {
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Download,
  ExternalLink,
  X,
  BarChart3,
  LayoutTemplate,
  Save,
  Trash2,
  Columns3,
  Check,
  Group,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { LayoutGrid as WallIcon } from "lucide-react";
import { createWallFromTickers } from "@/lib/walls";
import { historyContext, ownHistorySample } from "@/lib/valuationContext";
import type { ActiveIndicators } from "@/components/ChartPane";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { apiRequest, API_BASE } from "@/lib/queryClient";
import { useFundamentalPeriods, periodLabelFor } from "@/lib/fundamentalPeriods";
import PeriodChip from "@/components/PeriodChip";
import { REPORTED_RANKING_TEMPLATE, REPORTED_ACCEL_RANKING_TEMPLATE } from "@/lib/reportedTemplates";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { HintTh } from "@/components/ValidateTable";
import { filterLabelOf, headerOf, helpOf } from "@/lib/columns/types";
import { COHORT_COLUMNS, RANK_COL, RANK_GROUP_HELP, RANK_SECTIONS, type RankColCtx } from "@/lib/rankingColumns";
import "@/lib/hints/ranking"; // registers the page's control hints (Table + Validate)
import { DirectionBadge, directionSort, directionCsv, directionFilterColumn } from "@/components/DirectionBadge";
import { useAbsDirection, type DirCell } from "@/lib/useAbsDirection";

// ── Ranking Templates ──
interface RankingTemplate {
  label: string;
  metrics: string[];
  showRevisions?: boolean;
  revMetric?: string;
  /** Composite signs seeded by the template (−1 = lower is better). */
  metricDirections?: Record<string, number>;
  /** Composite weights seeded by the template (relative; absent = equal). */
  metricWeights?: Record<string, number>;
  /** Column toggles / sort / history window the template turns on. */
  colVis?: Partial<Pick<ColumnVisibility, "value" | "zScore" | "histPctile" | "histZScore" | "sparkline">>;
  sortCol?: string;
  sortDir?: "asc" | "desc";
  sparklineLookback?: number;
}

/** Table = today's cross-section; Validate = the composite walked forward (lib/rankValidate). */
type RankingTab = "table" | "validate";

interface CustomTemplate {
  id: number;
  label: string;
  metrics: string[];
  showRevisions: boolean;
  revMetric: string | null;
  metricWeights?: Record<string, number> | null;
  metricDirections?: Record<string, number> | null;
}

/** True when running on the deployed static site (POST/PUT/DELETE blocked). */
const isDeployed = API_BASE !== "";

const RANKING_TEMPLATES: RankingTemplate[] = [
  // Reported numbers (uploaded fundamentals): growth of the per-share cash
  // metrics, operating quality, leverage — the cross-company `Reported ·`
  // names, so every covered company ranks (plan P7).
  {
    label: "Reported growth & quality",
    metrics: REPORTED_RANKING_TEMPLATE.metrics,
    metricDirections: REPORTED_RANKING_TEMPLATE.metricDirections,
    metricWeights: REPORTED_RANKING_TEMPLATE.metricWeights,
  },
  // Second-derivative read: is the reported growth rate accelerating or rolling over
  // (docs/fundamental-drivers-plan.md Phase 0).
  {
    label: "Reported acceleration",
    metrics: REPORTED_ACCEL_RANKING_TEMPLATE.metrics,
    metricDirections: REPORTED_ACCEL_RANKING_TEMPLATE.metricDirections,
    metricWeights: REPORTED_ACCEL_RANKING_TEMPLATE.metricWeights,
  },
  {
    label: "Rel Value",
    metrics: [
      "P/FFO FY2", "P/AFFO FY2", "P/E FY2", "EV/EBITDA FY2", "FFO Yield FY2",
      "Dividend Yield", "FY1 FFO Growth", "FY2 FFO Growth", "% off 52wk High", "1M Price Chg%",
      "Short Interest%", "SI Δ Last Report", "SI Δ 1M", "SI Δ 3M", "P/FFO LTM", "P/AFFO LTM", "P/E LTM",
      "EV/EBITDA LTM", "AFFO Yield FY2", "FFO Yield LTM", "AFFO Yield LTM", "FY1 AFFO Growth",
      "FY2 AFFO Growth", "FY1 EPS Growth", "FY2 EPS Growth",
    ],
  },
  {
    label: "REIT FFO Overview",
    metrics: ["P/FFO FY2", "FFO FY2", "FY2 FFO Growth", "Dividend Yield"],
    showRevisions: true,
    revMetric: "FFO FY2",
  },
  {
    label: "REIT AFFO Overview",
    metrics: ["P/AFFO FY2", "AFFO FY2", "FY2 AFFO Growth", "Dividend Yield"],
    showRevisions: true,
    revMetric: "AFFO FY2",
  },
  {
    label: "EPS Overview",
    metrics: ["P/E FY2", "EPS FY2", "FY2 EPS Growth", "Dividend Yield"],
    showRevisions: true,
    revMetric: "EPS FY2",
  },
  {
    label: "Valuation Multiples",
    metrics: ["P/FFO FY2", "P/AFFO FY2", "P/E FY2", "EV/EBITDA FY2", "Dividend Yield"],
  },
  {
    label: "Estimate Revisions",
    metrics: ["FFO FY2", "FFO FY1", "AFFO FY2", "EPS FY2"],
    showRevisions: true,
    revMetric: "FFO FY2",
  },
  {
    label: "Yields & Income",
    metrics: ["FFO Yield FY2", "AFFO Yield FY2", "Dividend Yield"],
  },
  {
    label: "Growth",
    metrics: ["FY2 FFO Growth", "FY2 AFFO Growth", "FY2 EPS Growth", "1Y Price Chg%"],
  },
  {
    label: "Multiples & Growth",
    metrics: [
      "P/FFO FY2", "P/AFFO FY2", "FY1 AFFO Growth", "FY1 FFO Growth", "FY2 AFFO Growth",
      "FY2 FFO Growth",
    ],
  },
  {
    label: "Short Squeeze Screen",
    metrics: ["Short Interest%", "SI Δ 1M", "SI Δ 3M", "P/FFO FY2", "1M Price Chg%"],
  },
  {
    label: "Performance",
    metrics: ["1M Price Chg%", "3M Price Chg%", "6M Price Chg%", "1Y Price Chg%", "% off 52wk High"],
  },
  // The retired Relative Strength Engine's default framework (its XS/TS blend
  // is the Validate tab's "XS share"); signs per its metric directions.
  {
    label: "Relative Strength",
    metrics: ["P/AFFO FY2", "P/FFO FY2", "FY2 AFFO Growth", "Dividend Yield", "3M Price Chg%", "% off 52wk High"],
    metricDirections: { "P/AFFO FY2": -1, "P/FFO FY2": -1 },
  },
  // The retired Ridge Ranker's features on workbook metrics (12-1M / 3M
  // momentum, valuation richness, short-interest change; its 63d vol has no
  // metric). Validate › Fitted weights is the ridge.
  {
    label: "Ridge Ranker",
    metrics: ["1Y Price Chg%", "3M Price Chg%", "P/FFO FY2", "SI Δ 3M"],
    metricDirections: { "P/FFO FY2": -1, "SI Δ 3M": -1 },
  },
  // The retired /spread page: Dividend Yield − Treasury as a metric
  // (lib/divSpreadSeries). Value = spread, Hist Z / Hist % = its z-score and
  // history percentile over the history window, sparkline = the trail.
  {
    label: "Dividend Spread",
    metrics: ["Dividend Yield − 10Y Treasury", "Dividend Yield − 2Y Treasury"],
    colVis: { histZScore: true, histPctile: true },
    sortCol: "sub:hz::Dividend Yield − 10Y Treasury",
    sortDir: "desc",
    sparklineLookback: 1260,
  },
  // Seasonal Rank (docs/seasonal-rank-plan.md): point-in-time seasonal edge
  // (prior years only, vs subindustry peers) with momentum and value for context.
  // Validate tests it month-end by month-end like any composite.
  {
    label: "Seasonal",
    metrics: ["Seasonal edge 1M vs peers", "Seasonal edge 3M vs peers", "Seasonal avg return 1M", "3M Price Chg%", "P/FFO FY2"],
    metricDirections: { "P/FFO FY2": -1 },
    sortCol: "sub:val::Seasonal edge 1M vs peers",
    sortDir: "desc",
  },
];

const REVISION_METRICS = [
  "FFO FY2", "FFO FY1", "EPS FY2", "EPS FY1", "AFFO FY2", "AFFO FY1",
];

// Classification levels for group percentiles/z-scores
const CLASS_LEVELS = [
  { key: "economy", label: "Econ", fullLabel: "Economy" },
  { key: "sector", label: "Sect", fullLabel: "Sector" },
  { key: "subsector", label: "SubS", fullLabel: "Subsector" },
  { key: "industryGroup", label: "IndG", fullLabel: "Industry Group" },
  { key: "industry", label: "Ind", fullLabel: "Industry" },
  { key: "subindustry", label: "SubI", fullLabel: "Subindustry" },
] as const;

type ClassLevelKey = typeof CLASS_LEVELS[number]["key"];

// Column-filter key → metric for the raw "Value" columns (the only ones in a
// metric's display units; z / pctile columns are unitless). Lets saved filters
// be rescaled when a metric's display units change (lib/unitMigrations).
const rankFilterMetricOf = (key: string): string | null =>
  key.startsWith("sub:val::") ? key.slice("sub:val::".length) : null;
// Column types that can be toggled on/off per metric
interface ColumnVisibility {
  value: boolean;
  zScore: boolean;
  histPctile: boolean;
  histZScore: boolean;
  sparkline: boolean;
  // per-level group percentiles
  groupPctile: Record<ClassLevelKey, boolean>;
  // per-level group z-scores
  groupZScore: Record<ClassLevelKey, boolean>;
  /** Per-NAME (not per-metric) "Chart says" column: the name's own-chart up / down
   *  (lib/useAbsDirection). Not counted by countVisibleCols. */
  chartSays: boolean;
}

const DEFAULT_COL_VIS: ColumnVisibility = {
  value: true,
  zScore: true,
  histPctile: true,
  histZScore: false,
  sparkline: true,
  chartSays: true,
  groupPctile: {
    economy: false,
    sector: false,
    subsector: false,
    industryGroup: false,
    industry: false,
    subindustry: true,
  },
  groupZScore: {
    economy: false,
    sector: false,
    subsector: false,
    industryGroup: false,
    industry: false,
    subindustry: false,
  },
};

/** Count how many per-metric sub-columns are visible */
function countVisibleCols(cv: ColumnVisibility): number {
  let n = 0;
  if (cv.value) n++;
  if (cv.zScore) n++;
  if (cv.histPctile) n++;
  if (cv.histZScore) n++;
  if (cv.sparkline) n++;
  for (const lv of CLASS_LEVELS) {
    if (cv.groupPctile[lv.key]) n++;
    if (cv.groupZScore[lv.key]) n++;
  }
  return n;
}

// Revision sparkline — shows estimate trajectory with up/down coloring
function RevisionSparkline({ values, width = 80, height = 22 }: {
  values: number[];
  width?: number;
  height?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || values.length < 2) return;
    const ctx = canvas.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.scale(dpr, dpr);

    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    const pad = 2;
    const plotW = width - 2 * pad;
    const plotH = height - 2 * pad;

    ctx.clearRect(0, 0, width, height);

    // Determine if trending up or down
    const first = values[0];
    const last = values[values.length - 1];
    const isUp = last >= first;

    // Gradient fill under the line
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    if (isUp) {
      gradient.addColorStop(0, "rgba(34, 197, 94, 0.15)");
      gradient.addColorStop(1, "rgba(34, 197, 94, 0.0)");
    } else {
      gradient.addColorStop(0, "rgba(239, 68, 68, 0.15)");
      gradient.addColorStop(1, "rgba(239, 68, 68, 0.0)");
    }

    // Build path
    const toX = (i: number) => pad + (i / (values.length - 1)) * plotW;
    const toY = (v: number) => pad + plotH - ((v - min) / range) * plotH;

    // Fill area
    ctx.beginPath();
    ctx.moveTo(toX(0), toY(values[0]));
    for (let i = 1; i < values.length; i++) {
      ctx.lineTo(toX(i), toY(values[i]));
    }
    ctx.lineTo(toX(values.length - 1), pad + plotH);
    ctx.lineTo(toX(0), pad + plotH);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();

    // Line
    ctx.beginPath();
    ctx.strokeStyle = isUp ? "rgba(34, 197, 94, 0.7)" : "rgba(239, 68, 68, 0.7)";
    ctx.lineWidth = 1.2;
    for (let i = 0; i < values.length; i++) {
      const x = toX(i);
      const y = toY(values[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // End dot
    ctx.beginPath();
    ctx.arc(toX(values.length - 1), toY(last), 2, 0, Math.PI * 2);
    ctx.fillStyle = isUp ? "#22c55e" : "#ef4444";
    ctx.fill();
  }, [values, width, height]);

  if (values.length < 2) return <span className="text-[10px] text-muted-foreground dark:text-muted-foreground/85">—</span>;
  return <canvas ref={canvasRef} style={{ width, height }} />;
}

// Momentum color helper
function revColor(rev: number | null): string {
  if (rev === null) return "text-muted-foreground dark:text-muted-foreground/85";
  if (rev > 2) return "text-green-400 font-semibold";
  if (rev > 0.5) return "text-green-400";
  if (rev > 0) return "text-green-300 dark:text-green-300/60";
  if (rev < -2) return "text-red-400 font-semibold";
  if (rev < -0.5) return "text-red-400";
  if (rev < 0) return "text-red-300 dark:text-red-300/65";
  return "text-muted-foreground";
}

function revBg(rev: number | null): string {
  if (rev === null) return "";
  if (rev > 2) return "bg-green-500/8";
  if (rev < -2) return "bg-red-500/8";
  return "";
}

// ── Attribution (multiple vs estimate) helpers ──
const ATTR_COLOR_MULT = "#38bdf8"; // sky — multiple expansion
const ATTR_COLOR_EST = "#fbbf24"; // amber — estimate revision

function attrColor(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v) || v === 0) return "text-muted-foreground";
  return v > 0 ? "text-emerald-400" : "text-rose-400";
}

const fmtAttrPct = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;

// Horizontal bar showing the multiple-share vs estimate-share split of |move|.
function AttrCompositionBar({ row, width = 64, height = 10 }: { row: AttributionRow | undefined; width?: number; height?: number }) {
  if (!row) return <span className="text-[10px] text-muted-foreground dark:text-muted-foreground/85">—</span>;
  const mW = Math.round(row.multipleShare * width);
  const eW = Math.round(row.estimateShare * width);
  const multSign = Math.sign(row.multiplePct);
  const estSign = Math.sign(row.estimatePct);
  return (
    <svg width={width} height={height} className="block">
      <rect x={0} y={0} width={width} height={height} fill="hsl(var(--muted) / 0.3)" />
      <rect x={0} y={0} width={mW} height={height} fill={ATTR_COLOR_MULT} opacity={multSign >= 0 ? 0.85 : 0.4} />
      <rect x={mW} y={0} width={eW} height={height} fill={ATTR_COLOR_EST} opacity={estSign >= 0 ? 0.85 : 0.4} />
    </svg>
  );
}

const AVG_PRESETS = [
  { label: "Latest", value: "0" },
  { label: "5-day avg", value: "5" },
  { label: "10-day avg", value: "10" },
  { label: "20-day avg", value: "20" },
  { label: "60-day avg", value: "60" },
  { label: "120-day avg", value: "120" },
  { label: "250-day avg", value: "250" },
];

/** A column's shared date span: its names' median first day → their latest. One span per column, so a
 *  name whose data starts later or stops earlier is drawn there, not stretched to the full width. */
export function trailSpan(trails: MetricTrail[]): [number, number] | null {
  const own = trails.filter((t) => t.dates.length > 1);
  if (!own.length) return null;
  const first = own.map((t) => t.dates[0]).sort()[Math.floor((own.length - 1) / 2)];
  const last = own.map((t) => t.dates[t.dates.length - 1]).sort()[own.length - 1];
  return first < last ? [Date.parse(first), Date.parse(last)] : null;
}

// Sparkline mini canvas renderer
function Sparkline({ trail, span, currentValue, width = 80, height = 24 }: {
  trail: MetricTrail | undefined;
  span: [number, number] | null;
  currentValue: number | null;
  width?: number;
  height?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !trail || !span) return;
    const at = trail.dates.map((d) => Date.parse(d));
    const from = at.findIndex((t) => t >= span[0]);
    const values = from < 0 ? [] : trail.values.slice(from);
    const ctx = canvas.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    if (values.length < 2) return;
    ctx.scale(dpr, dpr);

    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    const pad = 2;
    const plotW = width - 2 * pad;
    const plotH = height - 2 * pad;
    const xOf = (i: number) => pad + ((at[from + i] - span[0]) / (span[1] - span[0])) * plotW;

    ctx.clearRect(0, 0, width, height);

    // Fill range
    ctx.fillStyle = "rgba(14, 165, 233, 0.08)";
    ctx.fillRect(pad, pad, plotW, plotH);

    // Line
    ctx.beginPath();
    ctx.strokeStyle = "rgba(14, 165, 233, 0.5)";
    ctx.lineWidth = 1;
    for (let i = 0; i < values.length; i++) {
      const x = xOf(i);
      const y = pad + plotH - ((values[i] - min) / range) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Current value marker
    if (currentValue !== null) {
      const cy = pad + plotH - ((currentValue - min) / range) * plotH;
      ctx.beginPath();
      ctx.arc(xOf(values.length - 1), cy, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = "#0ea5e9";
      ctx.fill();
    }
  }, [trail, span, currentValue, width, height]);

  if ((trail?.values.length ?? 0) < 2) return <span className="text-[10px] text-muted-foreground dark:text-muted-foreground/85">—</span>;
  return <canvas ref={canvasRef} style={{ width, height }} />;
}

// Percentile rank (0-100)
function computePercentileRank(value: number, allValues: number[]): number {
  if (allValues.length <= 1) return 50;
  return (allValues.reduce((acc, v) => acc + (v < value ? 1 : 0), 0) / (allValues.length - 1)) * 100;
}


interface CompositeRow extends ClassifiedBase {
  values: Record<string, number | null>;
  zScores: Record<string, number | null>;
  compositeZ: number | null;
  /** Percentile within each classification group: groupPctile[metric][levelKey] */
  groupPctile: Record<string, Record<ClassLevelKey, number | null>>;
  /** Z-score within each classification group: groupZScore[metric][levelKey] */
  groupZScore: Record<string, Record<ClassLevelKey, number | null>>;
  histPctile: Record<string, number | null>;
  /** Historical z-score: (current - trailingMean) / trailingStd */
  histZScore: Record<string, number | null>;
  sparklineData: Record<string, MetricTrail | undefined>;
}

export default function Ranking({ initialTab = "table", initialTemplate }: { initialTab?: RankingTab; initialTemplate?: string } = {}) {
  const qc = useQueryClient();
  const { universeTickers } = useUniverse();
  const basketScope = useBasketScope("reit-viz:basket-scope:ranking");
  const [metrics, setMetrics] = useState<string[]>(["P/FFO FY2"]);
  // Warm the tickers cache so the metric list below can enumerate every metric
  // in the workbook (not just the curated defaults available at cold-start).
  const { data: tickersMetaAll } = useQuery({ queryKey: ["/clf-tickers"], queryFn: getTickers });
  // The app-wide metric universe (lib/metricUniverse), grouped by category —
  // feeds the revision-metric choices below (the pickers use it directly).
  const metricUniverse = useMetricUniverse();
  const metricCategoriesDyn = useMemo(() => groupMetricsByCategory(metricUniverse), [metricUniverse]);

  // Estimate-revision metric choices: every FY1/FY2 estimate line available in the
  // data (FFO/AFFO/EPS/EBITDA/…), not just a hardcoded handful. Falls back to the
  // classic set so the dropdown is never empty before data loads.
  const revisionMetricOptions = useMemo(() => {
    const est = metricCategoriesDyn.find((c) => c.category === "Estimates (FY1/FY2)")?.metrics ?? [];
    return [...new Set<string>([...REVISION_METRICS, ...est])].sort();
  }, [metricCategoriesDyn]);
  // Level-type default pseudo-metrics (EPS/EPS FY1) are valid revision sources
  // too — surfaced in their own "Default" section at the top of the dropdown.
  const revisionDefaultOptions = useMemo(
    () =>
      (metricCategoriesDyn.find((c) => c.category === "Default")?.metrics ?? [])
        .filter((m) => !/growth/i.test(m))
        .sort(),
    [metricCategoriesDyn],
  );
  // One flat list for the (grouped, searchable) revision picker: the Default
  // pseudo-metrics land in their own "Default" group, the rest under Estimates.
  const revisionPickerMetrics = useMemo(
    () => [...new Set([...revisionDefaultOptions, ...revisionMetricOptions])],
    [revisionDefaultOptions, revisionMetricOptions],
  );
  const [newTemplateName, setNewTemplateName] = useState("");
  const [showSaveInput, setShowSaveInput] = useState(false);

  // Row / ticker click: open the name as a temporary research view on Charts
  // (the user's layout is parked; "Restore my layout" + "Back" come with it),
  // the same hand-off as the row's chart icon.
  const navigateToChart = (ticker: string) => {
    sendConfigToCharts({ ticker, label: `${ticker.toUpperCase()} · Ranking`, source: "Ranking", indicators: [] }, { keepSignals: true });
  };

  // ── In-memory fallback for static mode (no backend) ──
  const [memTemplates, setMemTemplates] = useState<CustomTemplate[]>([]);

  // ── Custom templates: fetch from backend when available ──
  const { data: backendTemplatesRaw = [] } = useQuery<any[]>({
    queryKey: ["/api/ranking-templates"],
    enabled: !isDeployed,
  });

  const customTemplates: CustomTemplate[] = useMemo(() => {
    if (isDeployed) return memTemplates;
    const parseJson = (raw: any) => {
      if (!raw) return null;
      if (typeof raw === "string") {
        try { return JSON.parse(raw); } catch { return null; }
      }
      return raw;
    };
    return backendTemplatesRaw.map((t: any) => ({
      id: t.id,
      label: t.label,
      metrics: typeof t.metrics === "string" ? JSON.parse(t.metrics) : t.metrics,
      showRevisions: !!t.showRevisions,
      revMetric: t.revMetric,
      metricWeights: parseJson(t.metricWeights),
      metricDirections: parseJson(t.metricDirections),
    }));
  }, [isDeployed, memTemplates, backendTemplatesRaw]);

  const saveTemplateMut = useMutation({
    mutationFn: async (tmpl: { label: string; metrics: string[]; showRevisions: boolean; revMetric: string; metricWeights?: Record<string, number>; metricDirections?: Record<string, number> }) => {
      if (isDeployed) {
        // In-memory for static mode
        const newTmpl: CustomTemplate = {
          id: Date.now(),
          label: tmpl.label,
          metrics: tmpl.metrics,
          showRevisions: tmpl.showRevisions,
          revMetric: tmpl.revMetric,
          metricWeights: tmpl.metricWeights ?? null,
          metricDirections: tmpl.metricDirections ?? null,
        };
        setMemTemplates((prev) => [...prev, newTmpl]);
        return newTmpl;
      }
      const res = await apiRequest("POST", "/api/ranking-templates", tmpl);
      return res.json();
    },
    onSuccess: () => {
      if (!isDeployed) qc.invalidateQueries({ queryKey: ["/api/ranking-templates"] });
    },
  });

  const deleteTemplateMut = useMutation({
    mutationFn: async (id: number) => {
      if (isDeployed) {
        setMemTemplates((prev) => prev.filter((t) => t.id !== id));
        return;
      }
      await apiRequest("POST", `/api/ranking-templates/${id}/delete`, {});
    },
    onSuccess: () => {
      if (!isDeployed) qc.invalidateQueries({ queryKey: ["/api/ranking-templates"] });
    },
  });

  const handleSaveTemplate = () => {
    const name = newTemplateName.trim();
    if (!name || metrics.length === 0) return;
    const weights: Record<string, number> = {};
    const directions: Record<string, number> = {};
    for (const m of metrics) {
      if (metricWeights[m] !== undefined && metricWeights[m] !== 1) weights[m] = metricWeights[m];
      if (metricDirections[m] === -1) directions[m] = -1;
    }
    saveTemplateMut.mutate({
      label: name,
      metrics: [...metrics],
      showRevisions,
      revMetric,
      metricWeights: Object.keys(weights).length > 0 ? weights : undefined,
      metricDirections: Object.keys(directions).length > 0 ? directions : undefined,
    });
    setNewTemplateName("");
    setShowSaveInput(false);
  };

  const [tab, setTab] = useState<RankingTab>(initialTab);
  const [sortCol, setSortCol] = useState<string>("compositeZ");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [search, setSearch] = useState("");
  const [classFilters, setClassFilters] = useState<ClassFilters>(emptyClassFilters);
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const [avgDays, setAvgDays] = useState("0");
  const [customDays, setCustomDays] = useState("");
  const [dateInput, setDateInput] = useState("");
  // Parsed fundamentals: "2Q26" chip after the value (latest print at the as-of date).
  const fundPeriods = useFundamentalPeriods();
  const [sparklineLookback, setSparklineLookback] = useState(250);
  const [showRevisions, setShowRevisions] = useState(false);
  const [revMetric, setRevMetric] = useState("FFO FY2");
  const [showAttribution, setShowAttribution] = useState(false);
  const basisFamilies = useBasisFamilies();
  const [rollAdj] = useRollAdjust();
  const [attrWindow, setAttrWindow] = useState(252); // trading days; 0 = YTD
  const [attrCustomWindow, setAttrCustomWindow] = useState(false);
  const [attrBasis, setAttrBasis] = useState<BasisMode>("auto");
  const [attrPeriod, setAttrPeriod] = useState<BasisPeriod>("FY2");
  const [metricWeights, setMetricWeights] = useState<Record<string, number>>({});
  const [metricDirections, setMetricDirections] = useState<Record<string, number>>({});
  const [showWeights, setShowWeights] = useState(false);
  const [showBacktest, setShowBacktest] = useState(false);
  const [backtestLoading, setBacktestLoading] = useState(false);
  const [backtestResult, setBacktestResult] = useState<any>(null);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [backtestTopN, setBacktestTopN] = useState(10);
  const [colVis, setColVis] = useState<ColumnVisibility>(DEFAULT_COL_VIS);
  const [groupBy, setGroupBy] = useState<string>("none");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  useExpandedSync("ranking-groups", collapsedGroups, setCollapsedGroups);
  const [customLookback, setCustomLookback] = useState(false);

  const toggleGroup = useCallback((name: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  }, []);

  const toggleColVis = useCallback((path: string) => {
    setColVis(prev => {
      const next = { ...prev, groupPctile: { ...prev.groupPctile }, groupZScore: { ...prev.groupZScore } };
      if (path.startsWith("groupPctile.")) {
        const key = path.split(".")[1] as ClassLevelKey;
        next.groupPctile[key] = !prev.groupPctile[key];
      } else if (path.startsWith("groupZScore.")) {
        const key = path.split(".")[1] as ClassLevelKey;
        next.groupZScore[key] = !prev.groupZScore[key];
      } else {
        (next as any)[path] = !(prev as any)[path];
      }
      return next;
    });
  }, []);

  // Pairs-mode in-page detail (row click): selected pair + indicator
  // selections (persisted; chart keys pr-ratio / pr-z).

  // Per-column filters. Keys = the sort keys used by handleSort / the comparator, so
  // filters line up with the dynamic per-metric columns (filters on hidden columns are
  // kept but ignored). Revision/attribution data is fetched further down, so their
  // getters read it through a ref refreshed every render (filteredRows depends on both).
  const cfLateDataRef = useRef<{ rev: Map<string, RevisionData>; attr: Record<string, AttributionRow>; dir: (t: string) => DirCell | null }>({ rev: new Map(), attr: {}, dir: () => null });
  // Header / filter-label context for lib/rankingColumns.ts (computed here, not from
  // effectiveAvgDays below, because this memo runs first).
  const colAvgDays = avgDays === "custom" ? (parseInt(customDays) || 0) : (parseInt(avgDays) || 0);
  const attrWindowLabel = attrWindow === 0 ? "YTD" : WINDOW_OPTIONS.find((o) => o.days === attrWindow)?.label ?? `${attrWindow}d`;
  const rcx = useCallback((metric = "", level = ""): RankColCtx => ({ metric, level, avgDays: colAvgDays, revMetric, attrWindow: attrWindowLabel }), [colAvgDays, revMetric, attrWindowLabel]);
  const rankFilterColumns = useMemo((): FilterColumn<CompositeRow>[] => {
    const ms = metrics;
    const fl = (key: string, m = "", lv = "") => filterLabelOf(RANK_COL[key], rcx(m, lv));
    const cols: FilterColumn<CompositeRow>[] = [
      { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
      { key: "name", type: "text", label: "Name", get: (r) => r.name },
      { key: "subindustry", type: "cat", label: "Subindustry", get: (r) => r.subindustry },
    ];
    for (const m of ms) {
      if (colVis.value) cols.push({ key: `sub:val::${m}`, type: "num", label: fl("val", m), get: (r) => r.values[m] });
      if (colVis.zScore) cols.push({ key: `sub:z::${m}`, type: "num", label: fl("z", m), get: (r) => r.zScores[m] });
      for (const lv of CLASS_LEVELS) {
        if (colVis.groupPctile[lv.key]) cols.push({ key: `sub:gp:${lv.key}:${m}`, type: "num", label: fl("gp", m, lv.fullLabel), get: (r) => r.groupPctile[m]?.[lv.key] });
        if (colVis.groupZScore[lv.key]) cols.push({ key: `sub:gz:${lv.key}:${m}`, type: "num", label: fl("gz", m, lv.fullLabel), get: (r) => r.groupZScore[m]?.[lv.key] });
      }
      if (colVis.histPctile) cols.push({ key: `sub:hp::${m}`, type: "num", label: fl("hp", m), get: (r) => r.histPctile[m] });
      if (colVis.histZScore) cols.push({ key: `sub:hz::${m}`, type: "num", label: fl("hz", m), get: (r) => r.histZScore[m] });
    }
    if (ms.length > 1) cols.push({ key: "compositeZ", type: "num", label: fl("compositeZ"), get: (r) => r.compositeZ });
    // Chart says ("cat": Up / Lean up / Flat / Lean down / Down) — read through the ref like rev/attr.
    if (colVis.chartSays) cols.push(directionFilterColumn<CompositeRow>((r) => cfLateDataRef.current.dir(r.ticker)));
    if (showRevisions) {
      cols.push(
        { key: "rev30d", type: "num", label: fl("rev30d"), get: (r) => cfLateDataRef.current.rev.get(r.ticker)?.rev30d },
        { key: "rev60d", type: "num", label: fl("rev60d"), get: (r) => cfLateDataRef.current.rev.get(r.ticker)?.rev60d },
        { key: "rev90d", type: "num", label: fl("rev90d"), get: (r) => cfLateDataRef.current.rev.get(r.ticker)?.rev90d },
        { key: "revEst", type: "num", label: fl("revEst"), get: (r) => cfLateDataRef.current.rev.get(r.ticker)?.currentEstimate },
      );
    }
    if (showAttribution) {
      cols.push(
        { key: "attrTotal", type: "num", label: fl("attrTotal"), get: (r) => cfLateDataRef.current.attr[r.ticker]?.totalPct },
        { key: "attrMult", type: "num", label: fl("attrMult"), get: (r) => cfLateDataRef.current.attr[r.ticker]?.multiplePct },
        { key: "attrEst", type: "num", label: fl("attrEst"), get: (r) => cfLateDataRef.current.attr[r.ticker]?.estimatePct },
        { key: "attrShare", type: "num", label: fl("attrShare"), get: (r) => { const s = cfLateDataRef.current.attr[r.ticker]?.multipleShare; return s == null ? null : s * 100; } }, // shown as %
      );
    }
    return cols;
  }, [metrics, colVis, showRevisions, showAttribution, rcx]);
  const cf = useColumnFilters(rankFilterColumns, { persistKey: "ranking", metricOf: rankFilterMetricOf });

  const serializeRanking = useCallback(() => ({
    tab,
    metrics,
    sortCol,
    sortDir,
    classFilters: serializeClassFilters(classFilters),
    manualTickers: [...manualTickers],
    avgDays,
    customDays,
    dateInput,
    sparklineLookback,
    showRevisions,
    revMetric,
    showAttribution,
    attrWindow,
    attrBasis,
    attrPeriod,
    customTemplates: memTemplates,
    colVis,
    groupBy,
    metricWeights,
    metricDirections,
    colFilters: cf.filters,
  }), [tab, metrics, sortCol, sortDir, classFilters, manualTickers, avgDays, customDays, dateInput, sparklineLookback, showRevisions, revMetric, showAttribution, attrWindow, attrBasis, attrPeriod, memTemplates, colVis, groupBy, metricWeights, metricDirections, cf.filters]);

  const restoreRanking = useCallback((state: any) => {
    // An alias entrance (/factor-backtest, /relative-strength, /ranker) asks for
    // the Validate tab explicitly; otherwise the workspace's last tab wins.
    if (initialTab === "table" && (state.tab === "table" || state.tab === "validate")) setTab(state.tab);
    if (state.metrics !== undefined) setMetrics(state.metrics);
    if (state.sortCol !== undefined) setSortCol(state.sortCol);
    if (state.sortDir !== undefined) setSortDir(state.sortDir);
    if (state.classFilters !== undefined) setClassFilters(deserializeClassFilters(state.classFilters));
    if (state.manualTickers !== undefined) setManualTickers(new Set(state.manualTickers));
    if (state.avgDays !== undefined) setAvgDays(state.avgDays);
    if (state.customDays !== undefined) setCustomDays(state.customDays);
    if (state.dateInput !== undefined) setDateInput(state.dateInput);
    if (state.sparklineLookback !== undefined) setSparklineLookback(state.sparklineLookback);
    if (state.showRevisions !== undefined) setShowRevisions(state.showRevisions);
    if (state.revMetric !== undefined) setRevMetric(state.revMetric);
    if (state.showAttribution !== undefined) setShowAttribution(state.showAttribution);
    if (state.attrWindow !== undefined) setAttrWindow(state.attrWindow);
    if (state.attrBasis !== undefined) setAttrBasis(state.attrBasis);
    if (state.attrPeriod !== undefined) setAttrPeriod(state.attrPeriod);
    if (state.customTemplates !== undefined) setMemTemplates(state.customTemplates);
    if (state.colVis !== undefined) setColVis({ ...DEFAULT_COL_VIS, ...state.colVis, groupPctile: { ...DEFAULT_COL_VIS.groupPctile, ...state.colVis?.groupPctile }, groupZScore: { ...DEFAULT_COL_VIS.groupZScore, ...state.colVis?.groupZScore } });
    if (state.groupBy !== undefined) setGroupBy(state.groupBy);
    if (state.metricWeights !== undefined) setMetricWeights(state.metricWeights);
    if (state.metricDirections !== undefined) setMetricDirections(state.metricDirections);
    if (state.colFilters !== undefined) cf.setAll(state.colFilters);
  }, [cf.setAll, initialTab]);

  useWorkspaceTab("ranking", serializeRanking, restoreRanking);
  useAlertApply("page:ranking", restoreRanking);

  const effectiveAvgDays = avgDays === "custom" ? (parseInt(customDays) || 0) : parseInt(avgDays);

  // Fetch multi-metric data
  const { data: rawRows = [], isLoading } = useQuery({
    queryKey: ["multi-metric-rank", metrics.join(","), dateInput, effectiveAvgDays],
    queryFn: () => getMultiMetricForAllTickers(metrics, dateInput || undefined, effectiveAvgDays),
    enabled: metrics.length > 0,
  });

  // Fetch revision momentum data
  const { data: revisionData = [], isLoading: revLoading } = useQuery({
    // rollAdj: the app-wide Roll adjust setting (the return split uses it too).
    queryKey: ["revision-momentum", revMetric, dateInput, rollAdj],
    queryFn: () => getRevisionMomentumAll(revMetric, dateInput || undefined, rollAdj),
    enabled: showRevisions,
  });

  // Build revision lookup by ticker
  const revisionMap = useMemo(() => {
    const map = new Map<string, RevisionData>();
    for (const r of revisionData) map.set(r.ticker, r);
    return map;
  }, [revisionData]);

  // Fetch sparkline/historical data for each ticker's metrics
  const { data: sparklineMap = {} } = useQuery({
    queryKey: ["sparklines", metrics.join(","), sparklineLookback, dateInput],
    queryFn: async () => {
      const map: Record<string, Record<string, MetricTrail>> = {};
      // Only fetch for tickers that have data
      const tickers = rawRows.filter(r => Object.values(r.values).some(v => v !== null)).map(r => r.ticker);
      // One batch request per metric (not every ticker's full history).
      for (const metric of metrics) {
        const byTicker = await getMetricTrailingForTickers(tickers, metric, sparklineLookback, dateInput || undefined); // a past Date's history ends there
        for (const [ticker, trail] of Object.entries(byTicker)) {
          if (!map[ticker]) map[ticker] = {};
          map[ticker][metric] = trail;
        }
      }
      return map;
    },
    // Pair rows are keyed "A/B", so nothing here is ever read in pairs mode — and the
    // serial crawl over the whole universe competes with the leg-close fetches.
    enabled: rawRows.length > 0 && metrics.length > 0,
  });

  // Fetch attribution (Δln(P) = Δln(multiple) + Δln(estimate)) per ticker over the
  // selected window, ending at the as-of Date (or latest). Mirrors the /attribution
  // universe-table loader. Underlying per-ticker raw is cached, so the three series
  // per ticker share one network fetch.
  const attrTickerSig = useMemo(
    () => rawRows.filter(r => Object.values(r.values).some(v => v !== null)).map(r => r.ticker).join(","),
    [rawRows],
  );
  const { data: attributionMap = {} } = useQuery({
    queryKey: ["ranking-attribution", attrTickerSig, attrWindow, attrBasis, attrPeriod, dateInput, rollAdj],
    queryFn: async () => {
      const tickers = attrTickerSig ? attrTickerSig.split(",") : [];
      const end = dateInput || undefined; // trim series to the as-of date when set
      const map: Record<string, AttributionRow> = {};
      const CONCURRENCY = 8;
      let idx = 0;
      async function worker() {
        for (;;) {
          const i = idx++;
          if (i >= tickers.length) return;
          const ticker = tickers[i];
          try {
            const res = await loadBasisAligned(ticker, attrBasis, attrPeriod, { end });
            if (!res) continue;
            const row = computeAttributionRow(ticker, `${res.basis} ${attrPeriod}`, res.aligned, attrWindow);
            if (row) map[ticker] = row;
          } catch { /* skip ticker */ }
        }
      }
      await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
      return map;
    },
    enabled: showAttribution && !!attrTickerSig,
  });


  const activeMetrics = metrics;
  const asOfData = useValuationAsOf();
  const effectiveRawRows = rawRows;
  const trailSpans = useMemo(() => Object.fromEntries(activeMetrics.map((m) => [m, trailSpan(Object.values(sparklineMap).flatMap((t) => (t[m] ? [t[m]] : [])))])), [sparklineMap, activeMetrics]);

  // Build composite rows with Z-scores, percentiles (all classification levels), sparklines
  const compositeRows = useMemo(() => {
    if (effectiveRawRows.length === 0) return [];
    const rawRows = effectiveRawRows;
    const metrics = activeMetrics;

    // Cross-sectional z-scores for each metric (across all tickers)
    const zScoresByMetric = crossSectionalZ(rawRows, metrics);

    // Build group value maps for all 6 classification levels
    // groupValuesMap[metric][levelKey][groupName] = array of values
    const groupValuesMap: Record<string, Record<ClassLevelKey, Record<string, number[]>>> = {};
    for (const metric of metrics) {
      groupValuesMap[metric] = {} as any;
      for (const lv of CLASS_LEVELS) {
        groupValuesMap[metric][lv.key] = {};
      }
      for (const r of rawRows) {
        const val = r.values[metric];
        if (val !== null) {
          for (const lv of CLASS_LEVELS) {
            const groupName = (r as any)[lv.key] as string;
            if (!groupValuesMap[metric][lv.key][groupName]) groupValuesMap[metric][lv.key][groupName] = [];
            groupValuesMap[metric][lv.key][groupName].push(val);
          }
        }
      }
    }

    return rawRows.map((r, idx) => {
      const zScores: Record<string, number | null> = {};
      const groupPctileMap: Record<string, Record<ClassLevelKey, number | null>> = {};
      const groupZScoreMap: Record<string, Record<ClassLevelKey, number | null>> = {};
      const histPctileMap: Record<string, number | null> = {};
      const histZScoreMap: Record<string, number | null> = {};
      const sparkData: CompositeRow["sparklineData"] = {};

      for (const metric of metrics) {
        const z = zScoresByMetric[metric][idx];
        zScores[metric] = z;

        const val = r.values[metric];

        // Group percentiles and z-scores for all 6 levels
        groupPctileMap[metric] = {} as Record<ClassLevelKey, number | null>;
        groupZScoreMap[metric] = {} as Record<ClassLevelKey, number | null>;
        for (const lv of CLASS_LEVELS) {
          const groupName = (r as any)[lv.key] as string;
          const groupVals = groupValuesMap[metric]?.[lv.key]?.[groupName] || [];
          if (val !== null && groupVals.length > 1) {
            groupPctileMap[metric][lv.key] = computePercentileRank(val, groupVals);
            // Group z-score: (val - groupMean) / groupStd
            const gMean = groupVals.reduce((s, v) => s + v, 0) / groupVals.length;
            const gStd = groupVals.length > 1 ? Math.sqrt(groupVals.reduce((s, v) => s + (v - gMean) ** 2, 0) / (groupVals.length - 1)) : 0;
            groupZScoreMap[metric][lv.key] = gStd > 0 ? (val - gMean) / gStd : 0;
          } else {
            groupPctileMap[metric][lv.key] = null;
            groupZScoreMap[metric][lv.key] = null;
          }
        }

        // Historical percentile + historical z-score
        const trail = sparklineMap[r.ticker]?.[metric];
        const trailing = trail?.values ?? [];
        sparkData[metric] = trail;
        // A print series (parsed fundamentals) is judged on its PRINTS — at
        // least 4 of them (plan P11); a daily metric keeps the > 5 bars gate.
        const own = ownHistorySample(metric, trailing, 6);
        if (val !== null && own.enough) {
          // Own-history convention shared app-wide (lib/valuationContext):
          // sample σ, percentile = strictly-below / (n−1) — what this page
          // always used, so nothing moves here.
          const h = historyContext(own.sample, val);
          histPctileMap[metric] = h ? h.pct : null;
          histZScoreMap[metric] = h && Number.isFinite(h.z) ? h.z : 0;
        } else {
          histPctileMap[metric] = null;
          histZScoreMap[metric] = null;
        }
      }

      return {
        ticker: r.ticker,
        name: r.name,
        economy: r.economy,
        sector: r.sector,
        subsector: r.subsector,
        industryGroup: r.industryGroup,
        industry: r.industry,
        subindustry: r.subindustry,
        values: r.values,
        zScores,
        compositeZ: compositeZAt(zScoresByMetric, idx, metrics, metricWeights, metricDirections),
        groupPctile: groupPctileMap,
        groupZScore: groupZScoreMap,
        histPctile: histPctileMap,
        histZScore: histZScoreMap,
        sparklineData: sparkData,
      } as CompositeRow;
    });
  }, [effectiveRawRows, activeMetrics, sparklineMap, metricWeights, metricDirections]);

  const geo = useGeoFilter(compositeRows, "rank-geo");
  // Tag filters (the built-in Book column included) re-run when tags or the book load
  // or change (docs/book-filter-plan.md R1).
  const tagVersion = useTagVersion();
  const tagColumns = useTagColumns();

  // Page-level filters (scope/class/search/geo) → baseRows; per-column filters on top
  // → filteredRows; then sort. Grouping, counts, CSV and backtest all read `sorted`.
  const baseRows = useMemo(() => {
    let filtered = compositeRows.filter((r) =>
      activeMetrics.some((m) => r.values[m] !== null)
    );
    if (universeTickers) filtered = filtered.filter(r => universeTickers.has(r.ticker));
    if (basketScope.members) filtered = filtered.filter(r => basketScope.inScope(r.ticker));
    filtered = applyClassFilters(filtered, classFilters, search, manualTickers);
    filtered = geo.filterByGeo(filtered);
    return filtered;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compositeRows, search, classFilters, manualTickers, activeMetrics, universeTickers, basketScope.members, geo.filterByGeo, tagVersion]);

  // Chart says: each name's own-chart up / down (absolute; the composite is relative) —
  // lib/useAbsDirection, shared nightly file; names missing from it are fetched on demand.
  const dirSymbols = useMemo(() => baseRows.map((r) => r.ticker), [baseRows]);
  const { get: dirOf } = useAbsDirection(dirSymbols);
  cfLateDataRef.current = { rev: revisionMap, attr: attributionMap, dir: dirOf };
  const filteredRows = useMemo(
    () => cf.apply(baseRows),
    // revisionMap / attributionMap / dirOf feed the rev*/attr*/chartSays getters via cfLateDataRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cf.apply, baseRows, revisionMap, attributionMap, dirOf],
  );

  const sorted = useMemo(() => {
    return [...filteredRows].sort((a, b) => {
      let av: number, bv: number;
      const inf = sortDir === "asc" ? Infinity : -Infinity;
      if (sortCol === "compositeZ") {
        av = a.compositeZ ?? inf;
        bv = b.compositeZ ?? inf;
      } else if (sortCol === "chartSays") {
        av = directionSort(dirOf(a.ticker)) ?? inf;
        bv = directionSort(dirOf(b.ticker)) ?? inf;
      } else if (sortCol === "rev30d" || sortCol === "rev60d" || sortCol === "rev90d") {
        const ra = revisionMap.get(a.ticker);
        const rb = revisionMap.get(b.ticker);
        av = (ra?.[sortCol as keyof RevisionData] as number) ?? inf;
        bv = (rb?.[sortCol as keyof RevisionData] as number) ?? inf;
      } else if (sortCol === "revEst") {
        av = revisionMap.get(a.ticker)?.currentEstimate ?? inf;
        bv = revisionMap.get(b.ticker)?.currentEstimate ?? inf;
      } else if (sortCol.startsWith("sub:")) {
        // Sub-column sort key: "sub:<kind>:<levelKey>:<metric>" (levelKey empty
        // for non-group kinds; metric last so metric names may contain colons).
        const parts = sortCol.split(":");
        const kind = parts[1];
        const lvKey = parts[2] as ClassLevelKey;
        const metric = parts.slice(3).join(":");
        const pick = (r: CompositeRow): number | null => {
          switch (kind) {
            case "val": return r.values[metric] ?? null;
            case "z": return r.zScores[metric] ?? null;
            case "gp": return r.groupPctile[metric]?.[lvKey] ?? null;
            case "gz": return r.groupZScore[metric]?.[lvKey] ?? null;
            case "hp": return r.histPctile[metric] ?? null;
            case "hz": return r.histZScore[metric] ?? null;
            default: return null;
          }
        };
        av = pick(a) ?? inf;
        bv = pick(b) ?? inf;
      } else if (sortCol.startsWith("attr")) {
        const pick = (row: AttributionRow | undefined) =>
          sortCol === "attrTotal" ? row?.totalPct
            : sortCol === "attrMult" ? row?.multiplePct
            : sortCol === "attrEst" ? row?.estimatePct
            : row?.multipleShare;
        av = pick(attributionMap[a.ticker]) ?? inf;
        bv = pick(attributionMap[b.ticker]) ?? inf;
      } else {
        av = a.values[sortCol] ?? inf;
        bv = b.values[sortCol] ?? inf;
      }
      return sortDir === "asc" ? av - bv : bv - av;
    });
  }, [filteredRows, sortCol, sortDir, revisionMap, showRevisions, attributionMap, dirOf]);

  // Validate tab inputs: the Table's scope (universe ∩ basket ∩ class filters ∩
  // geo, before per-column filters) and the classification of each name.
  const validateTickers = useMemo(() => baseRows.map((r) => r.ticker), [baseRows]);
  const rowByTicker = useMemo(() => new Map(compositeRows.map((r) => [r.ticker, r])), [compositeRows]);
  const groupOf = useCallback((t: string, lv: string) => (rowByTicker.get(t) as any)?.[lv] as string | undefined, [rowByTicker]);
  const applyFitted = useCallback((w: Record<string, number>, d: Record<string, number>) => { setMetricWeights(w); setMetricDirections(d); }, []);

  // Group By a classification level or a tag column (Book: Long / Short / Not in book).
  // A tag column that's gone (or an empty book) falls back to no grouping.
  const tagGroupBy = isTagKey(groupBy) && isLiveTagColumn(tagColumnIdOf(groupBy)) ? groupBy : null;
  const grouped = useMemo(() => {
    if (groupBy === "none" || (isTagKey(groupBy) && !tagGroupBy)) return null;
    const restName = tagGroupBy === tagFilterKey(BOOK_TAG_COLUMN_ID) ? "Not in book" : tagGroupBy ? "Untagged" : "Unclassified";
    const out: { name: string; rows: CompositeRow[]; avgCompositeZ: number | null }[] = [];
    const map = new Map<string, CompositeRow[]>();
    for (const r of sorted) {
      const name = (tagGroupBy ? filterValueOf(r, tagGroupBy) : ((r as any)[groupBy] as string)) || restName;
      if (!map.has(name)) map.set(name, []);
      map.get(name)!.push(r);
    }
    for (const [name, rows] of map) {
      const zs = rows.map((r) => r.compositeZ).filter((z): z is number => z !== null);
      const avg = zs.length > 0 ? zs.reduce((a, b) => a + b, 0) / zs.length : null;
      out.push({ name, rows, avgCompositeZ: avg });
    }
    out.sort((a, b) =>
      // Untagged / not-in-book names go last when grouping by a tag column.
      tagGroupBy && (a.name === restName) !== (b.name === restName) ? (a.name === restName ? 1 : -1)
        : a.avgCompositeZ === null && b.avgCompositeZ === null ? 0
        : a.avgCompositeZ === null ? 1
        : b.avgCompositeZ === null ? -1
        : a.avgCompositeZ - b.avgCompositeZ
    );
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sorted, groupBy, tagGroupBy, tagVersion]);

  useEffect(() => {
    setCollapsedGroups(new Set());
  }, [groupBy]);

  const addMetric = (m: string) => {
    if (m) setMetrics((prev) => (prev.includes(m) ? prev : [...prev, m]));
  };

  const applyTemplate = useCallback((t: RankingTemplate) => {
    setMetrics(t.metrics.filter((m) => !isMetricUnavailable(m)));
    if (t.showRevisions !== undefined) setShowRevisions(t.showRevisions);
    else setShowRevisions(false);
    if (t.revMetric) setRevMetric(t.revMetric);
    setMetricWeights(t.metricWeights ?? {});
    setMetricDirections(t.metricDirections ?? {});
    if (t.colVis) setColVis((prev) => ({ ...prev, ...t.colVis }));
    if (t.sparklineLookback) setSparklineLookback(t.sparklineLookback);
    setSortCol(t.sortCol ?? "compositeZ");
    setSortDir(t.sortDir ?? (t.metricDirections ? "desc" : "asc"));
  }, []);

  // Alias entrances (/spread) open a template; applied after the workspace's
  // mount-time restore so the template wins on that visit.
  useEffect(() => {
    const t = initialTemplate ? RANKING_TEMPLATES.find((x) => x.label === initialTemplate) : undefined;
    if (t) applyTemplate(t);
  }, [initialTemplate, applyTemplate]);

  const removeMetric = (m: string) => {
    setMetrics((prev) => prev.filter((x) => x !== m));
    if (sortCol === m || (sortCol.startsWith("sub:") && sortCol.split(":").slice(3).join(":") === m)) {
      setSortCol("compositeZ");
    }
  };

  const runBacktest = async () => {
    setBacktestLoading(true);
    setBacktestError(null);
    setBacktestResult(null);
    try {
      const tickers = sorted.slice(0, backtestTopN).map((r) => r.ticker);
      if (tickers.length === 0) {
        setBacktestError("No tickers in current filter. Adjust filters and try again.");
        return;
      }
      const res = await apiRequest("POST", "/api/cohort-backtest", {
        tickers,
        horizons: [63, 126, 252], // 3M / 6M / 12M = 63 / 126 / 252 trading days (21 per month)
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      setBacktestResult(await res.json());
    } catch (e: any) {
      setBacktestError(e?.message || "Backtest failed");
    } finally {
      setBacktestLoading(false);
    }
  };

  const exportCSV = () => {
    // Build headers dynamically based on visible columns
    const baseHeaders = ["Rank", "Ticker", "Name", "Subindustry"];
    const metricHeaders: string[] = [];
    for (const m of activeMetrics) {
      if (colVis.value) metricHeaders.push(m);
      if (colVis.zScore) metricHeaders.push(`Z(${m})`);
      for (const lv of CLASS_LEVELS) {
        if (colVis.groupPctile[lv.key]) metricHeaders.push(`${lv.fullLabel} %ile(${m})`);
        if (colVis.groupZScore[lv.key]) metricHeaders.push(`${lv.fullLabel} Z(${m})`);
      }
      if (colVis.histPctile) metricHeaders.push(`Hist %ile(${m})`);
      if (colVis.histZScore) metricHeaders.push(`Hist Z(${m})`);
    }
    const attrHeaders = showAttribution
      ? ["Attr Total%", "Attr Multiple%", "Attr Estimate%", "Attr Multiple Share%"]
      : [];
    const asOfCols = asOfCsvCols(asOfData, activeMetrics, dateInput || null);
    const headers = [...baseHeaders, ...metricHeaders, ...(activeMetrics.length > 1 ? ["Composite Z"] : []), ...(colVis.chartSays ? ["chart_says"] : []), ...attrHeaders, ...asOfCols.headers];
    const lines = sorted.map((r, i) => {
      const base = [i + 1, r.ticker, `"${r.name}"`, `"${r.subindustry}"`];
      const metricVals: (string | number)[] = [];
      for (const m of activeMetrics) {
        // Plain fixed-decimals (no separators / "%") so the CSV stays numeric.
        if (colVis.value) metricVals.push(r.values[m]?.toFixed(metricDecimals(m)) ?? "");
        if (colVis.zScore) metricVals.push(r.zScores[m]?.toFixed(2) ?? "");
        for (const lv of CLASS_LEVELS) {
          if (colVis.groupPctile[lv.key]) metricVals.push(r.groupPctile[m]?.[lv.key]?.toFixed(1) ?? "");
          if (colVis.groupZScore[lv.key]) metricVals.push(r.groupZScore[m]?.[lv.key]?.toFixed(2) ?? "");
        }
        if (colVis.histPctile) metricVals.push(r.histPctile[m]?.toFixed(1) ?? "");
        if (colVis.histZScore) metricVals.push(r.histZScore[m]?.toFixed(2) ?? "");
      }
      if (activeMetrics.length > 1) metricVals.push(r.compositeZ?.toFixed(2) ?? "");
      if (colVis.chartSays) metricVals.push(`"${directionCsv(dirOf(r.ticker))}"`);
      if (showAttribution) {
        const ar = attributionMap[r.ticker];
        metricVals.push(ar?.totalPct?.toFixed(2) ?? "");
        metricVals.push(ar?.multiplePct?.toFixed(2) ?? "");
        metricVals.push(ar?.estimatePct?.toFixed(2) ?? "");
        metricVals.push(ar ? (ar.multipleShare * 100).toFixed(1) : "");
      }
      metricVals.push(...asOfCols.row(r.ticker));
      return [...base, ...metricVals].join(",");
    });
    const csv = [headers.join(","), ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ranking_composite_${metrics.join("_").replace(/[^a-zA-Z0-9]/g, "_")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Percentile color (green=low valuation=cheap, red=high)
  const pctileColor = (pctile: number | null, invert: boolean = false) => {
    if (pctile === null) return "";
    const p = invert ? 100 - pctile : pctile;
    if (p < 20) return "text-green-400";
    if (p < 40) return "text-green-300 dark:text-green-300/70";
    if (p > 80) return "text-red-400";
    if (p > 60) return "text-red-300 dark:text-red-300/70";
    return "text-muted-foreground";
  };

  // Z-score color
  const zColor = (z: number | null) => {
    if (z === null) return "";
    if (z < -1.5) return "text-green-400";
    if (z < -0.5) return "text-green-300 dark:text-green-300/70";
    if (z > 1.5) return "text-red-400";
    if (z > 0.5) return "text-red-300 dark:text-red-300/70";
    return "text-muted-foreground";
  };

  const handleSort = (col: string) => {
    if (sortCol === col) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortCol(col);
      // Chart says opens Up-first (highest score); every other column low-first.
      setSortDir(col === "chartSays" ? "desc" : "asc");
    }
  };

  return (
    <div className="flex flex-col h-full bg-background" data-testid="ranking-page">
      {/* Controls Row 1: Templates + Metrics + Period + Date */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border bg-card flex-wrap">
        <DropdownMenu>
          <Hinted id="template-dropdown"><DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-6 gap-1 text-[11px] px-2" data-testid="template-dropdown">
              <LayoutTemplate className="w-3 h-3" />
              Templates
            </Button>
          </DropdownMenuTrigger></Hinted>
          <DropdownMenuContent align="start" className="w-64">
            <DropdownMenuLabel className="text-[10px]">Preset Views</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {RANKING_TEMPLATES.map((t) => (
              <DropdownMenuItem
                key={t.label}
                className="text-[11px] cursor-pointer"
                onClick={() => {
                  setMetrics(t.metrics.filter((m) => !isMetricUnavailable(m)));
                  if (t.showRevisions !== undefined) setShowRevisions(t.showRevisions);
                  else setShowRevisions(false);
                  applyTemplate(t);
                }}
                data-testid={`template-${t.label.replace(/\s+/g, "-").toLowerCase()}`}
              >
                {t.label}
              </DropdownMenuItem>
            ))}
            {customTemplates.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-[10px]">Custom Templates</DropdownMenuLabel>
                {customTemplates.map((ct) => (
                  <DropdownMenuItem
                    key={`custom-${ct.id}`}
                    className="text-[11px] cursor-pointer flex items-center justify-between group/item"
                    onClick={() => {
                      setMetrics(ct.metrics);
                      setShowRevisions(ct.showRevisions);
                      if (ct.revMetric) setRevMetric(ct.revMetric);
                      setMetricWeights(ct.metricWeights ?? {});
                      setMetricDirections(ct.metricDirections ?? {});
                      setSortCol("compositeZ");
                      setSortDir("asc");
                    }}
                    data-testid={`custom-template-${ct.id}`}
                  >
                    <span className="truncate">{ct.label}</span>
                    <Hinted id="delete-template"><button
                      className="opacity-0 group-hover/item:opacity-100 p-0.5 rounded hover:bg-destructive/20 hover:text-destructive transition-opacity"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteTemplateMut.mutate(ct.id);
                      }}
                      data-testid={`delete-template-${ct.id}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button></Hinted>
                  </DropdownMenuItem>
                ))}
              </>
            )}
            <DropdownMenuSeparator />
            {showSaveInput ? (
              <div className="px-2 py-1.5 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                <Hinted id="template-name-input"><Input
                  autoFocus
                  placeholder="Template name..."
                  value={newTemplateName}
                  onChange={(e) => setNewTemplateName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSaveTemplate();
                    if (e.key === "Escape") { setShowSaveInput(false); setNewTemplateName(""); }
                  }}
                  className="h-6 text-[11px] flex-1 bg-background"
                  data-testid="template-name-input"
                /></Hinted>
                <Hinted id="save-template-confirm"><Button
                  variant="default"
                  size="sm"
                  className="h-6 w-6 p-0"
                  disabled={!newTemplateName.trim() || saveTemplateMut.isPending}
                  onClick={(e) => { e.stopPropagation(); handleSaveTemplate(); }}
                  data-testid="save-template-confirm"
                >
                  <Save className="w-3 h-3" />
                </Button></Hinted>
                <Hinted id="template-name-cancel"><Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0"
                  onClick={(e) => { e.stopPropagation(); setShowSaveInput(false); setNewTemplateName(""); }}
                  data-testid="template-name-cancel"
                >
                  <X className="w-3 h-3" />
                </Button></Hinted>
              </div>
            ) : (
              <DropdownMenuItem
                className="text-[11px] cursor-pointer gap-1.5 text-primary"
                onClick={(e) => {
                  e.preventDefault();
                  setShowSaveInput(true);
                }}
                data-testid="save-current-template"
              >
                <Save className="w-3 h-3" />
                Save Current as Template
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="h-5 w-px bg-border" />

        <div className="inline-flex items-center rounded border border-border overflow-hidden">
          <Hinted id="rk-tab-table"><button
            className={`h-6 px-2 text-[11px] font-medium ${tab === "table" ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
            onClick={() => setTab("table")}
            data-testid="rk-tab-table"
          >
            Table
          </button></Hinted>
          <Hinted id="rk-tab-validate"><button
            className={`h-6 px-2 text-[11px] font-medium ${tab === "validate" ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
            onClick={() => setTab("validate")}
            data-testid="rk-tab-validate"
          >
            Validate
          </button></Hinted>
        </div>

        <div className="h-5 w-px bg-border" />

        <span className="text-xs font-semibold text-muted-foreground">Metrics</span>
        <div className="flex items-center gap-1 flex-wrap">
          {activeMetrics.map((m) => (
            <span
              key={m}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono bg-primary/10 text-primary"
              data-testid={`rank-metric-chip-${m}`}
            >
              {m}
              <EvHeldMark metric={m} />
              {metrics.length > 1 && (
                <Hinted id="rank-metric-remove"><button onClick={() => removeMetric(m)} className="hover:text-destructive" data-testid={`rank-metric-remove-${m}`}>
                  <X className="w-3 h-3" />
                </button></Hinted>
              )}
            </span>
          ))}
          <div className="flex items-center gap-0.5">
            {(
            <React.Fragment>
            {/* Searchable (All | Market | Fundamentals) — picking adds the
                column straight away; already-ranked metrics are hidden. */}
            <MetricPicker
              mode="add"
              onAdd={addMetric}
              exclude={metrics}
              testId="add-metric-select"
              placeholder="Add metric..."
              triggerClassName="h-6 text-[11px] w-[180px]"
            />
            </React.Fragment>
            )}
            <ValuationAsOfChip metrics={activeMetrics} tickers={baseRows.map((r) => r.ticker)} asOf={dateInput || null} className="ml-1" testId="rank-asof-chip" />
            {activeMetrics.length > 1 && (
              <DropdownMenu open={showWeights} onOpenChange={setShowWeights}>
                <Hinted id="composite-weights-btn"><DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[10px] gap-1"
                    data-testid="composite-weights-btn"
                  >
                    Weights
                  </Button>
                </DropdownMenuTrigger></Hinted>
                <DropdownMenuContent align="start" className="w-[420px] p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Composite weights & signs</span>
                    <Hinted id="rank-weights-reset"><Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[10px]"
                      onClick={() => { setMetricWeights({}); setMetricDirections({}); }}
                      data-testid="rank-weights-reset"
                    >
                      Reset
                    </Button></Hinted>
                  </div>
                  <div className="text-[10px] text-muted-foreground mb-2">
                    Drag sliders to weight metrics (0–100). Toggle <span className="font-mono">−</span> for "lower-is-better" metrics (e.g. P/FFO). Composite Z = Σ(sign·z·w) / Σw.
                  </div>
                  <div className="flex flex-col gap-1.5 max-h-[300px] overflow-y-auto">
                    {activeMetrics.map((m) => {
                      const w = metricWeights[m] !== undefined ? metricWeights[m] : 1;
                      const dir = resolveDir(m, metricDirections);
                      return (
                        <div key={m} className="flex items-center gap-2 text-[11px]">
                          <span className="font-mono w-[140px] truncate" title={m}>{m}</span>
                          <Hinted id="rank-weight-sign"><button
                            onClick={() => setMetricDirections((prev) => ({ ...prev, [m]: dir === 1 ? -1 : 1 }))}
                            className={`w-6 h-6 rounded font-mono text-sm font-bold border ${dir === 1 ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border-emerald-500/30" : "bg-rose-500/10 text-rose-400 border-rose-500/30"}`}
                            data-testid={`rank-weight-sign-${m}`}
                          >
                            {dir === 1 ? "+" : "−"}
                          </button></Hinted>
                          <Hinted id="rank-weight-slider"><input
                            type="range"
                            min={0}
                            max={100}
                            step={1}
                            value={Math.round(w * 50)}
                            onChange={(e) => {
                              const nv = parseInt(e.target.value) / 50;
                              setMetricWeights((prev) => ({ ...prev, [m]: nv }));
                            }}
                            className="flex-1 h-1.5"
                            data-testid={`rank-weight-slider-${m}`}
                          /></Hinted>
                          <span className="font-mono w-[40px] text-right text-muted-foreground">{w.toFixed(2)}×</span>
                        </div>
                      );
                    })}
                  </div>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {activeMetrics.length > 1 && <HintExplainer id="composite-weights-btn" />}
          </div>
        </div>

        <div className="h-5 w-px bg-border mx-1" />

        <span className="text-xs font-semibold text-muted-foreground">Metric Avg</span>
        <Select value={avgDays} onValueChange={setAvgDays}>
          <Hinted id="rank-avg-days"><SelectTrigger className="h-6 text-[11px] w-auto min-w-[140px]" data-testid="rank-avg-days">
            <SelectValue />
          </SelectTrigger></Hinted>
          <SelectContent>
            {AVG_PRESETS.map((p) => (
              <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
            ))}
            <SelectItem value="custom">Custom...</SelectItem>
          </SelectContent>
        </Select>
        {avgDays === "custom" && (
          <Hinted id="rank-avg-custom-days"><Input
            type="number"
            placeholder="Days"
            value={customDays}
            onChange={(e) => setCustomDays(e.target.value)}
            className="h-6 text-[11px] w-[60px] bg-background"
            data-testid="rank-avg-custom-days"
          /></Hinted>
        )}

        <span className="text-xs font-semibold text-muted-foreground">Date</span>
        <Hinted id="rank-date" span><DateInput
          value={dateInput}
          onChange={setDateInput}
          className="h-6 text-[11px] w-[140px] bg-background"
          data-testid="rank-date"
        /></Hinted>
        {dateInput && (
          <Hinted id="rank-date-clear"><Button variant="ghost" size="sm" className="h-6 text-[11px] px-2" onClick={() => setDateInput("")} data-testid="rank-date-clear">
            Latest
          </Button></Hinted>
        )}

        <div className="h-5 w-px bg-border mx-1" />

        <Hinted id="toggle-revisions"><Button
          variant={showRevisions ? "default" : "outline"}
          size="sm"
          className="h-6 text-[11px] px-2 gap-1"
          onClick={() => setShowRevisions(!showRevisions)}
          data-testid="toggle-revisions"
        >
          <BarChart3 className="w-3 h-3" />
          Est. Revisions
        </Button></Hinted>

        {showRevisions && (
          <MetricPicker
            value={revMetric}
            onChange={setRevMetric}
            metrics={revisionPickerMetrics}
            testId="rev-metric-select"
            triggerClassName="h-6 text-[11px] min-w-[110px]"
          />
        )}

        <div className="h-5 w-px bg-border mx-1" />

        <Hinted id="toggle-attribution"><Button
          variant={showAttribution ? "default" : "outline"}
          size="sm"
          className="h-6 text-[11px] px-2 gap-1"
          onClick={() => setShowAttribution(!showAttribution)}
          data-testid="toggle-attribution"
        >
          <BarChart3 className="w-3 h-3" />
          Attribution
        </Button></Hinted>

        {showAttribution && (
          <>
            {(() => {
              const isPreset = WINDOW_OPTIONS.some((o) => o.days === attrWindow);
              const showCustom = attrCustomWindow || !isPreset;
              return (
                <>
                  <Select
                    value={showCustom ? "custom" : String(attrWindow)}
                    onValueChange={(v) => {
                      if (v === "custom") {
                        setAttrCustomWindow(true);
                        setTimeout(() => {
                          const el = document.getElementById("ranking-attr-custom-window") as HTMLInputElement | null;
                          if (el) { el.focus(); el.select(); }
                        }, 50);
                      } else {
                        setAttrCustomWindow(false);
                        setAttrWindow(parseInt(v));
                      }
                    }}
                  >
                    <Hinted id="attr-window-select"><SelectTrigger className="h-6 text-[11px] w-auto min-w-[70px]" data-testid="attr-window-select">
                      <SelectValue />
                    </SelectTrigger></Hinted>
                    <SelectContent>
                      {WINDOW_OPTIONS.map((o) => (
                        <SelectItem key={o.label} value={String(o.days)}>{o.label}</SelectItem>
                      ))}
                      <SelectItem value="custom">Custom</SelectItem>
                    </SelectContent>
                  </Select>
                  {showCustom && (
                    <Hinted id="attr-custom-window-input"><Input
                      id="ranking-attr-custom-window"
                      type="number"
                      min={2}
                      max={5000}
                      placeholder="days"
                      className="h-6 w-[64px] text-[11px] px-1"
                      defaultValue={attrWindow || ""}
                      data-testid="attr-custom-window-input"
                      onBlur={(e) => {
                        const v = parseInt(e.target.value);
                        if (!isNaN(v) && v >= 2 && v <= 5000) setAttrWindow(v);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const v = parseInt((e.target as HTMLInputElement).value);
                          if (!isNaN(v) && v >= 2 && v <= 5000) setAttrWindow(v);
                        }
                      }}
                    /></Hinted>
                  )}
                </>
              );
            })()}
            <Select value={attrBasis} onValueChange={(v) => setAttrBasis(v as BasisMode)}>
              <Hinted id="attr-basis-select"><SelectTrigger className="h-6 text-[11px] w-auto min-w-[80px]" data-testid="attr-basis-select">
                <SelectValue />
              </SelectTrigger></Hinted>
              <SelectContent>
                <SelectItem value="auto">Auto</SelectItem>
                {basisFamilies.map((f) => (
                  <SelectItem key={f} value={f}>{f}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={attrPeriod} onValueChange={(v) => setAttrPeriod(v as BasisPeriod)}>
              <Hinted id="attr-period-select"><SelectTrigger className="h-6 text-[11px] w-auto min-w-[64px]" data-testid="attr-period-select">
                <SelectValue />
              </SelectTrigger></Hinted>
              <SelectContent>
                {BASIS_PERIODS.map((p) => (
                  <SelectItem key={p} value={p}>{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}

        <div className="h-5 w-px bg-border mx-1" />

        <span className="text-xs font-semibold text-muted-foreground">History</span>
        {(() => {
          const isPreset = [60, 120, 250, 500, 1260, 2520].includes(sparklineLookback);
          const showCustom = customLookback || !isPreset;
          return (
            <div className="flex items-center gap-1">
              <Select
                value={showCustom ? "custom" : String(sparklineLookback)}
                onValueChange={(v) => {
                  if (v === "custom") {
                    setCustomLookback(true);
                    setTimeout(() => {
                      const el = document.getElementById("ranking-custom-lookback") as HTMLInputElement | null;
                      if (el) { el.focus(); el.select(); }
                    }, 50);
                  } else {
                    setCustomLookback(false);
                    setSparklineLookback(parseInt(v));
                  }
                }}
              >
                <Hinted id="rank-history-select"><SelectTrigger className="h-6 text-[11px] w-auto min-w-[110px]" data-testid="rank-history-select">
                  <SelectValue />
                </SelectTrigger></Hinted>
                <SelectContent>
                  <SelectItem value="60">60d</SelectItem>
                  <SelectItem value="120">120d</SelectItem>
                  <SelectItem value="250">1yr</SelectItem>
                  <SelectItem value="500">2yr</SelectItem>
                  <SelectItem value="1260">5yr</SelectItem>
                  <SelectItem value="2520">10yr</SelectItem>
                  <SelectItem value="custom">Custom</SelectItem>
                </SelectContent>
              </Select>
              {showCustom && (
                <Hinted id="rank-history-custom"><Input
                  id="ranking-custom-lookback"
                  type="number"
                  min={5}
                  max={5000}
                  placeholder="days"
                  className="h-6 w-[64px] text-[11px] px-1"
                  defaultValue={sparklineLookback}
                  data-testid="rank-history-custom"
                  onBlur={(e) => {
                    const v = parseInt(e.target.value);
                    if (!isNaN(v) && v >= 5 && v <= 5000) setSparklineLookback(v);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      const v = parseInt((e.target as HTMLInputElement).value);
                      if (!isNaN(v) && v >= 5 && v <= 5000) setSparklineLookback(v);
                    }
                  }}
                /></Hinted>
              )}
            </div>
          );
        })()}

        <div className="h-5 w-px bg-border mx-1" />

        {/* Column visibility dropdown */}
        <DropdownMenu>
          <Hinted id="rank-columns-btn"><DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-6 gap-1 text-[11px] px-2" data-testid="rank-columns-btn">
              <Columns3 className="w-3 h-3" />
              Columns
            </Button>
          </DropdownMenuTrigger></Hinted>
          <DropdownMenuContent align="start" className="w-56 max-h-[400px] overflow-y-auto">
            <DropdownMenuLabel className="text-[10px]">Per-Metric Columns</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {[
              { path: "value", label: "Now (value, or N-day avg)" },
              { path: "zScore", label: "Z vs all names" },
            ].map(({ path, label }) => (
              <DropdownMenuItem key={path} className="text-[11px] cursor-pointer gap-2" onClick={(e) => { e.preventDefault(); toggleColVis(path); }}>
                <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center ${(colVis as any)[path] ? "bg-primary border-primary" : "border-muted-foreground/40"}`}>
                  {(colVis as any)[path] && <Check className="w-2.5 h-2.5 text-primary-foreground" />}
                </span>
                {label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[10px]">Group Percentiles</DropdownMenuLabel>
            {visibleLevelsOf(CLASS_LEVELS).map((lv) => (
              <DropdownMenuItem key={`gp-${lv.key}`} className="text-[11px] cursor-pointer gap-2" onClick={(e) => { e.preventDefault(); toggleColVis(`groupPctile.${lv.key}`); }}>
                <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center ${colVis.groupPctile[lv.key] ? "bg-primary border-primary" : "border-muted-foreground/40"}`}>
                  {colVis.groupPctile[lv.key] && <Check className="w-2.5 h-2.5 text-primary-foreground" />}
                </span>
                {lv.fullLabel} %ile
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[10px]">Group Z-Scores</DropdownMenuLabel>
            {visibleLevelsOf(CLASS_LEVELS).map((lv) => (
              <DropdownMenuItem key={`gz-${lv.key}`} className="text-[11px] cursor-pointer gap-2" onClick={(e) => { e.preventDefault(); toggleColVis(`groupZScore.${lv.key}`); }}>
                <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center ${colVis.groupZScore[lv.key] ? "bg-primary border-primary" : "border-muted-foreground/40"}`}>
                  {colVis.groupZScore[lv.key] && <Check className="w-2.5 h-2.5 text-primary-foreground" />}
                </span>
                {lv.fullLabel} Z
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[10px]">Historical (Own History)</DropdownMenuLabel>
            {[
              { path: "histPctile", label: "%ile vs own history" },
              { path: "histZScore", label: "Z vs own history" },
            ].map(({ path, label }) => (
              <DropdownMenuItem key={path} className="text-[11px] cursor-pointer gap-2" onClick={(e) => { e.preventDefault(); toggleColVis(path); }}>
                <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center ${(colVis as any)[path] ? "bg-primary border-primary" : "border-muted-foreground/40"}`}>
                  {(colVis as any)[path] && <Check className="w-2.5 h-2.5 text-primary-foreground" />}
                </span>
                {label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            {[
              { path: "sparkline", label: "History (sparkline)" },
            ].map(({ path, label }) => (
              <DropdownMenuItem key={path} className="text-[11px] cursor-pointer gap-2" onClick={(e) => { e.preventDefault(); toggleColVis(path); }}>
                <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center ${(colVis as any)[path] ? "bg-primary border-primary" : "border-muted-foreground/40"}`}>
                  {(colVis as any)[path] && <Check className="w-2.5 h-2.5 text-primary-foreground" />}
                </span>
                {label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[10px]">Per-Name Columns</DropdownMenuLabel>
            <DropdownMenuItem className="text-[11px] cursor-pointer gap-2" onClick={(e) => { e.preventDefault(); toggleColVis("chartSays"); }} data-testid="rank-colvis-chart">
              <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center ${colVis.chartSays ? "bg-primary border-primary" : "border-muted-foreground/40"}`}>
                {colVis.chartSays && <Check className="w-2.5 h-2.5 text-primary-foreground" />}
              </span>
              {headerOf(RANK_COL.chartSays, rcx())} (own chart: up / down)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <HintExplainer id="rank-columns-btn" />
      </div>

      {/* Controls Row 2: Classification Filters */}
      <div className="flex items-center gap-1.5 px-3 py-1 border-b border-border/50 flex-wrap">
        <BasketScopeSelect scope={basketScope} />
        <BasketLeftOutNote scope={basketScope} />
        <ClassificationFilters
          filters={classFilters}
          onFiltersChange={setClassFilters}
          search={search}
          onSearchChange={setSearch}
          manualTickers={manualTickers}
          onManualTickersChange={setManualTickers}
          filteredCount={sorted.length}
          totalCount={compositeRows.length}
          testIdPrefix="rank"
          extraFilters={geo.geoFilterUI}
        >
          <Select value={groupBy} onValueChange={(v) => setGroupBy(v)}>
            <Hinted id="rank-group-by"><SelectTrigger className="h-6 w-auto min-w-[150px] text-[11px] gap-1" data-testid="rank-group-by">
              <Group className="w-3 h-3 shrink-0" />
              <SelectValue placeholder="Group By" />
            </SelectTrigger></Hinted>
            <SelectContent>
              <SelectItem value="none" className="text-[11px]">No Grouping</SelectItem>
              {visibleLevelsOf(CLASS_LEVELS).map((lv) => (
                <SelectItem key={lv.key} value={lv.key} className="text-[11px]">{lv.fullLabel}</SelectItem>
              ))}
              {tagColumns.map((c) => (
                <SelectItem key={c.id} value={tagFilterKey(c.id)} className="text-[11px]" data-testid={`rank-group-by-${c.id}`}>
                  {isSystemTagColumn(c.id) ? `${c.name} (Long / Short)` : `Tag: ${c.name}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Hinted id="rank-export-csv"><Button variant="outline" size="sm" className="h-6 gap-1 text-[11px]" onClick={exportCSV} data-testid="rank-export-csv">
            <Download className="w-3 h-3" />
            CSV
          </Button></Hinted>
          {(
            <Hinted id="ranking-open-wall"><Button
              variant="outline" size="sm" className="h-6 gap-1 text-[11px]"
              disabled={!sorted.length}
              onClick={() => { createWallFromTickers(`Ranking · ${activeMetrics.join(" + ")}`, sorted.map((r: any) => String(r.ticker))); window.location.hash = "#/walls"; }}
              data-testid="ranking-open-wall"
            >
              <WallIcon className="w-3 h-3" />
              Wall
            </Button></Hinted>
          )}
          {/* Cohort backtest takes real tickers; "A/B" pair ids are rejected by the endpoint. */}
          {!isDeployed && (
            <div className="flex items-center gap-1">
              <span className="text-[10px] text-muted-foreground">Top</span>
              <Hinted id="rank-backtest-topn"><Input
                type="number"
                min={1}
                max={100}
                value={backtestTopN}
                onChange={(e) => setBacktestTopN(Math.max(1, Math.min(100, parseInt(e.target.value) || 10)))}
                className="h-6 w-12 text-[11px] px-1"
                data-testid="rank-backtest-topn"
              /></Hinted>
              <Hinted id="rank-backtest-btn"><Button
                variant="outline"
                size="sm"
                className="h-6 gap-1 text-[11px]"
                onClick={() => { setShowBacktest(true); runBacktest(); }}
                disabled={backtestLoading}
                data-testid="rank-backtest-btn"
              >
                <BarChart3 className="w-3 h-3" />
                {backtestLoading ? "…" : "Backtest"}
              </Button></Hinted>
            </div>
          )}
        </ClassificationFilters>
      </div>

      <div className="flex-shrink-0 flex items-center gap-2 px-3 py-1 border-b border-border bg-card/60">
        <ColumnFilterBar cf={cf} shown={filteredRows.length} total={baseRows.length} className="flex-1 min-w-0" />
        {(
          <AlertMeButton
            screenId="ranking"
            route="/ranking"
            presetKey="page:ranking"
            getConfig={() => serializeRanking()}
            defaultName={`Ranking · ${activeMetrics.join(" + ").slice(0, 60)}`}
            getSpec={() => {
              if (baseRows.length < 3) return { error: "Need at least 3 names in scope." };
              const topN = Math.min(10, Math.floor(baseRows.length / 3));
              return {
                spec: { tickers: baseRows.map((r) => r.ticker), metrics: activeMetrics, avgDays: effectiveAvgDays, weights: metricWeights, dirs: metricDirections, topN },
                summary: `Every night: rescore ${baseRows.length} names on the composite of ${activeMetrics.join(", ")} and report names entering the top or bottom ${topN}.`,
              };
            }}
            testIdPrefix="ranking-alert"
          />
        )}
      </div>
      {tab === "validate" ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <RankingValidate
            tickers={validateTickers}
            metrics={activeMetrics}
            weights={metricWeights}
            dirs={metricDirections}
            groupOf={groupOf}
            levels={visibleLevelsOf(CLASS_LEVELS)}
            loading={isLoading}
            onApply={applyFitted}
          />
        </div>
      ) : (
      <div className="flex-1 overflow-auto">
        {isLoading ? (
          <div className="flex items-center justify-center h-64 text-muted-foreground text-sm">
            Loading...
          </div>
        ) : (
          <table className="w-full text-[11px]" data-testid="rank-table">
            <thead className="sticky top-0 bg-card z-20 [&_th]:bg-card">
              {(showRevisions || showAttribution) && (
                <tr className="border-b border-border/30 text-[9px] uppercase tracking-wider text-muted-foreground dark:text-muted-foreground/85" data-testid="rank-section-row">
                  <th colSpan={4} />
                  <th colSpan={activeMetrics.length * countVisibleCols(colVis) + (activeMetrics.length > 1 ? 1 : 0)} className="text-center px-1 py-0.5 font-semibold border-l border-border/30">{RANK_SECTIONS.metric}</th>
                  {colVis.chartSays && <th />}
                  {showRevisions && <th colSpan={5} className="text-center px-1 py-0.5 font-semibold border-l border-border/30">{RANK_SECTIONS.revisions}</th>}
                  {showAttribution && <th colSpan={5} className="text-center px-1 py-0.5 font-semibold border-l border-border/30">{RANK_SECTIONS.split}</th>}
                </tr>
              )}
              <tr className="border-b border-border">
                <th className="text-left px-2 py-1.5 w-8 text-muted-foreground font-medium" data-testid="rank-col-rank"><Hinted id="rank-col-rank" span><span>{headerOf(RANK_COL.rank, rcx())}</span></Hinted></th>
                <th className="text-left px-2 py-1.5 w-14 text-muted-foreground font-medium"><span className="inline-flex items-center gap-1">Ticker<ColumnFilterButton cf={cf} columnKey="ticker" rows={baseRows} /></span></th>
                <th className="text-left px-2 py-1.5 text-muted-foreground font-medium max-w-[140px]"><span className="inline-flex items-center gap-1">Name<ColumnFilterButton cf={cf} columnKey="name" rows={baseRows} /></span></th>
                <th className="text-left px-2 py-1.5 w-32 text-muted-foreground font-medium"><span className="inline-flex items-center gap-1">Subindustry<ColumnFilterButton cf={cf} columnKey="subindustry" rows={baseRows} /></span></th>
                {activeMetrics.map((m) => (
                  <th key={m} colSpan={countVisibleCols(colVis)} className="text-center px-1 py-1 border-l border-border/30">
                    <Hinted id="rank-sort-metric"><button
                      className="inline-flex items-center gap-0.5 hover:text-foreground text-muted-foreground font-medium text-[10px]"
                      onClick={() => handleSort(m)}
                      data-testid={`rank-sort-metric-${m}`}
                    >
                      {m}
                      <ArrowUpDown className="w-2.5 h-2.5" />
                    </button></Hinted>
                  </th>
                ))}
                {activeMetrics.length > 1 && (
                  <th className="text-center px-2 py-1.5 border-l border-border/30">
                    <Hinted id="rank-sort-composite"><button
                      className="inline-flex items-center gap-0.5 hover:text-foreground text-muted-foreground font-medium text-[10px]"
                      onClick={() => handleSort("compositeZ")}
                      data-testid="rank-sort-composite"
                    >
                      {headerOf(RANK_COL.compositeZ, rcx())}
                      <ArrowUpDown className="w-2.5 h-2.5" />
                    </button></Hinted>
                    <ColumnFilterButton cf={cf} columnKey="compositeZ" rows={baseRows} className="ml-0.5" />
                  </th>
                )}
                {colVis.chartSays && (
                  <th className="text-left px-2 py-1.5 border-l border-border/30 whitespace-nowrap">
                    <Hinted id="rank-sort-chart"><button
                      className="inline-flex items-center gap-0.5 hover:text-foreground text-muted-foreground font-medium text-[10px]"
                      onClick={() => handleSort("chartSays")}
                      data-testid="rank-sort-chart"
                    >
                      {headerOf(RANK_COL.chartSays, rcx())}
                      <ArrowUpDown className="w-2.5 h-2.5" />
                    </button></Hinted>
                    <ColumnFilterButton cf={cf} columnKey="chartSays" rows={baseRows} className="ml-0.5" />
                  </th>
                )}
                {showRevisions && (
                  <th colSpan={5} className="text-center px-1 py-1 border-l border-border/30" data-testid="rank-col-rev-group">
                    <Hinted id="rank-col-rev-group" hint={RANK_GROUP_HELP.revisions(rcx())} span><span className="text-muted-foreground font-medium text-[10px]">
                      {revMetric} estimate
                    </span></Hinted>
                  </th>
                )}
                {showAttribution && (
                  <th colSpan={5} className="text-center px-1 py-1 border-l border-border/30" data-testid="rank-col-attr-group">
                    <Hinted id="rank-col-attr-group" hint={RANK_GROUP_HELP.split(rcx())} span><span className="text-muted-foreground font-medium text-[10px]">
                      {attrWindowLabel} · {attrBasis === "auto" ? "Auto" : attrBasis} {attrPeriod} basis
                    </span></Hinted>
                  </th>
                )}
              </tr>
              {/* Dynamic sub-headers based on colVis */}
              <tr className="border-b border-border/30 text-[9px] text-muted-foreground dark:text-muted-foreground/85 [&>th]:align-bottom">
                <th /><th /><th /><th />
                {activeMetrics.map((m) => (
                  <React.Fragment key={m + "-sub"}>
                    {colVis.value && (
                      <th className="px-1 py-0.5 text-right border-l border-border/20">
                        <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-val" hint={helpOf(RANK_COL.val, rcx(m))}><button className="hover:text-foreground" onClick={() => handleSort(`sub:val::${m}`)} data-testid={`rank-sort-val-${m}`}>{headerOf(RANK_COL.val, rcx(m))} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey={`sub:val::${m}`} rows={baseRows} /></span>
                      </th>
                    )}
                    {colVis.zScore && (
                      <th className="px-1 py-0.5 text-right">
                        <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-z"><button className="hover:text-foreground" onClick={() => handleSort(`sub:z::${m}`)} data-testid={`rank-sort-z-${m}`}>{headerOf(RANK_COL.z, rcx(m))} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey={`sub:z::${m}`} rows={baseRows} /></span>
                      </th>
                    )}
                    {visibleLevelsOf(CLASS_LEVELS).map((lv) => (
                      <React.Fragment key={lv.key}>
                        {colVis.groupPctile[lv.key] && (
                          <th className="px-1 py-0.5 text-right">
                            <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-gp"><button className="hover:text-foreground" onClick={() => handleSort(`sub:gp:${lv.key}:${m}`)} data-testid={`rank-sort-gp-${lv.key}-${m}`}>{headerOf(RANK_COL.gp, rcx(m, lv.fullLabel))} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey={`sub:gp:${lv.key}:${m}`} rows={baseRows} /></span>
                          </th>
                        )}
                        {colVis.groupZScore[lv.key] && (
                          <th className="px-1 py-0.5 text-right">
                            <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-gz"><button className="hover:text-foreground" onClick={() => handleSort(`sub:gz:${lv.key}:${m}`)} data-testid={`rank-sort-gz-${lv.key}-${m}`}>{headerOf(RANK_COL.gz, rcx(m, lv.fullLabel))} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey={`sub:gz:${lv.key}:${m}`} rows={baseRows} /></span>
                          </th>
                        )}
                      </React.Fragment>
                    ))}
                    {colVis.histPctile && (
                      <th className="px-1 py-0.5 text-right">
                        <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-hp"><button className="hover:text-foreground" onClick={() => handleSort(`sub:hp::${m}`)} data-testid={`rank-sort-hp-${m}`}>{headerOf(RANK_COL.hp, rcx(m))} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey={`sub:hp::${m}`} rows={baseRows} /></span>
                      </th>
                    )}
                    {colVis.histZScore && (
                      <th className="px-1 py-0.5 text-right">
                        <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-hz"><button className="hover:text-foreground" onClick={() => handleSort(`sub:hz::${m}`)} data-testid={`rank-sort-hz-${m}`}>{headerOf(RANK_COL.hz, rcx(m))} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey={`sub:hz::${m}`} rows={baseRows} /></span>
                      </th>
                    )}
                    {colVis.sparkline && <th className="px-1 py-0.5 text-center" data-testid="rank-col-trail"><Hinted id="rank-col-trail" span><span>{headerOf(RANK_COL.trail, rcx(m))}</span></Hinted></th>}
                  </React.Fragment>
                ))}
                {activeMetrics.length > 1 && <th />}
                {colVis.chartSays && <th />}
                {showRevisions && (
                  <React.Fragment>
                    <th className="px-1 py-0.5 text-right border-l border-border/20">
                      <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-rev30d" hint={helpOf(RANK_COL.rev30d, rcx())}><button className="hover:text-foreground" onClick={() => handleSort("rev30d")} data-testid="rank-sort-rev30d">{headerOf(RANK_COL.rev30d, rcx())} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey="rev30d" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-rev60d" hint={helpOf(RANK_COL.rev60d, rcx())}><button className="hover:text-foreground" onClick={() => handleSort("rev60d")} data-testid="rank-sort-rev60d">{headerOf(RANK_COL.rev60d, rcx())} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey="rev60d" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-rev90d" hint={helpOf(RANK_COL.rev90d, rcx())}><button className="hover:text-foreground" onClick={() => handleSort("rev90d")} data-testid="rank-sort-rev90d">{headerOf(RANK_COL.rev90d, rcx())} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey="rev90d" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-rev-est" hint={helpOf(RANK_COL.revEst, rcx())}><button className="hover:text-foreground" onClick={() => handleSort("revEst")} data-testid="rank-sort-rev-est">{headerOf(RANK_COL.revEst, rcx())} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey="revEst" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-center" data-testid="rank-col-rev-trail"><Hinted id="rank-col-rev-trail" hint={helpOf(RANK_COL.revTrail, rcx())} span><span>{headerOf(RANK_COL.revTrail, rcx())}</span></Hinted></th>
                  </React.Fragment>
                )}
                {showAttribution && (
                  <React.Fragment>
                    <th className="px-1 py-0.5 text-right border-l border-border/20">
                      <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-attr-total" hint={helpOf(RANK_COL.attrTotal, rcx())}><button className="hover:text-foreground" onClick={() => handleSort("attrTotal")} data-testid="rank-sort-attr-total">{headerOf(RANK_COL.attrTotal, rcx())} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey="attrTotal" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-attr-mult"><button className="hover:text-foreground" onClick={() => handleSort("attrMult")} data-testid="rank-sort-attr-mult">{headerOf(RANK_COL.attrMult, rcx())} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey="attrMult" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-attr-est"><button className="hover:text-foreground" onClick={() => handleSort("attrEst")} data-testid="rank-sort-attr-est">{headerOf(RANK_COL.attrEst, rcx())} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey="attrEst" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><Hinted id="rank-sort-attr-share"><button className="hover:text-foreground" onClick={() => handleSort("attrShare")} data-testid="rank-sort-attr-share">{headerOf(RANK_COL.attrShare, rcx())} <ArrowUpDown className="w-2 h-2 inline" /></button></Hinted><ColumnFilterButton cf={cf} columnKey="attrShare" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-center" data-testid="rank-col-attr-split"><Hinted id="rank-col-attr-split" span><span>{headerOf(RANK_COL.attrSplit, rcx())}</span></Hinted></th>
                  </React.Fragment>
                )}
              </tr>
            </thead>
            <tbody>
              {(() => {
                const totalCols = 4 + activeMetrics.length * countVisibleCols(colVis) + (activeMetrics.length > 1 ? 1 : 0) + (colVis.chartSays ? 1 : 0) + (showRevisions ? 5 : 0) + (showAttribution ? 5 : 0);
                const renderRow = (row: CompositeRow, rank: number) => {
                const openRow = () => navigateToChart(row.ticker);
                return (
                <tr
                  key={row.ticker}
                  className="group border-b border-border/20 hover:bg-accent/30 transition-colors cursor-pointer"
                  onClick={openRow}
                  data-testid={`rank-row-${row.ticker}`}
                  data-cz={row.compositeZ ?? ""}
                >
                  <td className="px-2 py-1 text-muted-foreground font-mono tabular-nums">{rank}</td>
                  <td className="px-2 py-1 font-mono font-bold whitespace-nowrap">
                    <Hinted id="rank-open"><button
                      className="hover:underline inline-flex items-center gap-0.5 text-primary hover:text-primary dark:hover:text-primary/80"
                      onClick={(e) => { e.stopPropagation(); openRow(); }}
                      data-testid={`rank-open-${row.ticker}`}
                    >
                      {row.ticker}
                      <ExternalLink className="w-2.5 h-2.5 opacity-0 group-hover:opacity-60" />
                    </button></Hinted>
                    {!dateInput && <ValuationRowMark ticker={row.ticker} metrics={activeMetrics} />}
                    {(() => {
                      const side = tagValueOf(row, BOOK_TAG_COLUMN_ID);
                      if (side !== "Long" && side !== "Short") return null;
                      return (
                        <Hinted id="rank-book"><span
                          className={`ml-1 px-1 rounded border text-[9px] font-semibold leading-none py-[1px] align-middle ${side === "Long" ? "text-emerald-600 dark:text-emerald-400 border-emerald-500/50" : "text-rose-600 dark:text-rose-400 border-rose-500/50"}`}
                          data-testid={`rank-book-${row.ticker}`}
                        >{side === "Long" ? "L" : "S"}</span></Hinted>
                      );
                    })()}
                    <OpenInChartsButton ticker={row.ticker} source="Ranking" className="ml-1.5" testId={`rank-open-charts-${row.ticker}`} />
                  </td>
                  <td className="px-2 py-1 text-foreground truncate max-w-[140px]">{row.name}</td>
                  <td className="px-2 py-1 text-muted-foreground truncate text-[10px]">
                    {row.subindustry.replace(" Equity REITs", "")}
                  </td>
                  {activeMetrics.map((m) => {
                    const val = row.values[m];
                    const z = row.zScores[m];
                    const hp = row.histPctile[m];
                    const hz = row.histZScore[m];
                    const isNeg = (val ?? 0) < 0;
                    return (
                      <React.Fragment key={m + "-data"}>
                        {colVis.value && (
                          <td className={`px-1 py-1 text-right font-mono tabular-nums border-l border-border/20 ${isNeg ? "text-red-400" : ""}`} title={val != null && !dateInput ? valuationTitle(asOfData, row.ticker, m) : undefined}>
                            {formatMetricDisplay(val, m) || "—"}
                            {val != null && <PeriodChip period={periodLabelFor(fundPeriods, m, null, dateInput || null, row.ticker)} className="ml-1" testId={`rank-period-${row.ticker}-${m}`} />}
                          </td>
                        )}
                        {colVis.zScore && (
                          <td className={`px-1 py-1 text-right font-mono tabular-nums ${zColor(z)}`}>
                            {z !== null ? z.toFixed(2) : "—"}
                          </td>
                        )}
                        {visibleLevelsOf(CLASS_LEVELS).map((lv) => {
                          const gp = row.groupPctile[m]?.[lv.key];
                          const gz = row.groupZScore[m]?.[lv.key];
                          return (
                            <React.Fragment key={lv.key}>
                              {colVis.groupPctile[lv.key] && (
                                <td className={`px-1 py-1 text-right font-mono tabular-nums ${pctileColor(gp)}`}>
                                  {gp !== null ? `${gp.toFixed(0)}%` : "—"}
                                </td>
                              )}
                              {colVis.groupZScore[lv.key] && (
                                <td className={`px-1 py-1 text-right font-mono tabular-nums ${zColor(gz)}`}>
                                  {gz !== null ? gz.toFixed(2) : "—"}
                                </td>
                              )}
                            </React.Fragment>
                          );
                        })}
                        {colVis.histPctile && (
                          <td className={`px-1 py-1 text-right font-mono tabular-nums ${pctileColor(hp)}`}>
                            {hp !== null ? `${hp.toFixed(0)}%` : "—"}
                          </td>
                        )}
                        {colVis.histZScore && (
                          <td className={`px-1 py-1 text-right font-mono tabular-nums ${zColor(hz)}`}>
                            {hz !== null ? hz.toFixed(2) : "—"}
                          </td>
                        )}
                        {colVis.sparkline && (
                          <td className="px-1 py-1 text-center">
                            <Sparkline
                              trail={row.sparklineData[m]}
                              span={trailSpans[m]}
                              currentValue={val}
                              width={64}
                              height={18}
                            />
                          </td>
                        )}
                      </React.Fragment>
                    );
                  })}
                  {activeMetrics.length > 1 && (
                    <td className={`px-2 py-1 text-center font-mono font-semibold tabular-nums border-l border-border/30 ${zColor(row.compositeZ)}`}>
                      {row.compositeZ !== null ? row.compositeZ.toFixed(2) : "—"}
                    </td>
                  )}
                  {colVis.chartSays && (
                    <td className="px-2 py-1 text-left text-[10px] border-l border-border/30">
                      <DirectionBadge cell={dirOf(row.ticker)} testId={`rank-chart-says-${row.ticker}`} />
                    </td>
                  )}
                  {showRevisions && (() => {
                    const rd = revisionMap.get(row.ticker);
                    return (
                      <React.Fragment>
                        <td className={`px-1 py-1 text-right font-mono tabular-nums border-l border-border/20 ${revColor(rd?.rev30d ?? null)} ${revBg(rd?.rev30d ?? null)}`}>
                          {rd?.rev30d !== null && rd?.rev30d !== undefined
                            ? `${rd.rev30d > 0 ? "+" : ""}${rd.rev30d.toFixed(1)}%`
                            : "—"}
                        </td>
                        <td className={`px-1 py-1 text-right font-mono tabular-nums ${revColor(rd?.rev60d ?? null)}`}>
                          {rd?.rev60d !== null && rd?.rev60d !== undefined
                            ? `${rd.rev60d > 0 ? "+" : ""}${rd.rev60d.toFixed(1)}%`
                            : "—"}
                        </td>
                        <td className={`px-1 py-1 text-right font-mono tabular-nums ${revColor(rd?.rev90d ?? null)}`}>
                          {rd?.rev90d !== null && rd?.rev90d !== undefined
                            ? `${rd.rev90d > 0 ? "+" : ""}${rd.rev90d.toFixed(1)}%`
                            : "—"}
                        </td>
                        <td className="px-1 py-1 text-right font-mono tabular-nums text-muted-foreground">
                          {formatMetricValue(rd?.currentEstimate, revMetric) || "—"}
                        </td>
                        <td className="px-1 py-1 text-center">
                          <RevisionSparkline
                            values={rd?.trailValues || []}
                            width={70}
                            height={18}
                          />
                        </td>
                      </React.Fragment>
                    );
                  })()}
                  {showAttribution && (() => {
                    const ar = attributionMap[row.ticker];
                    return (
                      <React.Fragment>
                        <td className={`px-1 py-1 text-right font-mono tabular-nums border-l border-border/20 ${attrColor(ar?.totalPct)}`}>
                          {fmtAttrPct(ar?.totalPct)}
                        </td>
                        <td className={`px-1 py-1 text-right font-mono tabular-nums ${attrColor(ar?.multiplePct)}`}>
                          {fmtAttrPct(ar?.multiplePct)}
                        </td>
                        <td className={`px-1 py-1 text-right font-mono tabular-nums ${attrColor(ar?.estimatePct)}`}>
                          {fmtAttrPct(ar?.estimatePct)}
                        </td>
                        <td className="px-1 py-1 text-right font-mono tabular-nums text-muted-foreground">
                          {ar ? `${(ar.multipleShare * 100).toFixed(0)}%` : "—"}
                        </td>
                        <td className="px-1 py-1 text-center">
                          <AttrCompositionBar row={ar} width={64} height={10} />
                        </td>
                      </React.Fragment>
                    );
                  })()}
                </tr>
                );
                };
                if (!grouped) return sorted.map((row, i) => renderRow(row, i + 1));
                let runningRank = 0;
                return grouped.flatMap((g) => {
                  const collapsed = collapsedGroups.has(g.name);
                  const header = (
                    <tr
                      key={`group-${g.name}`}
                      className="bg-accent/60 border-b border-border/40 cursor-pointer hover:bg-accent/80 transition-colors"
                      onClick={() => toggleGroup(g.name)}
                      data-testid={`rank-group-${g.name}`}
                    >
                      <td colSpan={totalCols} className="px-2 py-1.5">
                        <div className="flex items-center gap-2">
                          {collapsed
                            ? <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
                            : <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />}
                          <span className="font-semibold text-[11px]">{g.name}</span>
                          <span className="text-[10px] text-muted-foreground">
                            ({g.rows.length} ticker{g.rows.length !== 1 ? "s" : ""})
                          </span>
                          {g.avgCompositeZ !== null && metrics.length > 1 && (
                            <span className={`text-[10px] font-mono ${zColor(g.avgCompositeZ)}`}>
                              Avg Z: {g.avgCompositeZ.toFixed(2)}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                  if (collapsed) return [header];
                  const memberRows = g.rows.map((row) => { runningRank++; return renderRow(row, runningRank); });
                  return [header, ...memberRows];
                });
              })()}
            </tbody>
          </table>
        )}
      </div>
      )}

      <Dialog open={showBacktest} onOpenChange={setShowBacktest}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Cohort Backtest — Top {backtestResult?.cohortRequested ?? backtestTopN}</DialogTitle>
            <DialogDescription className="text-[11px]">
              Forward log returns (3M/6M/12M) of the current top-{backtestTopN} cohort vs the full universe at the most recent date with enough forward data. Positive edge = this screen historically beat the broad universe.
            </DialogDescription>
          </DialogHeader>
          {backtestLoading && (
            <div className="text-[12px] text-muted-foreground py-6 text-center">Running backtest…</div>
          )}
          {backtestError && (
            <div className="text-[12px] text-rose-400 py-3">Error: {backtestError}</div>
          )}
          {backtestResult && !backtestLoading && (
            <div className="space-y-3">
              <div className="text-[11px] text-muted-foreground">
                Anchor date: <span className="font-mono text-foreground">{backtestResult.startDate}</span>
                {" · "}Cohort resolved: <span className="font-mono text-foreground">{backtestResult.cohortResolved}/{backtestResult.cohortRequested}</span>
                {" · "}Universe size: <span className="font-mono text-foreground">{backtestResult.universeSize}</span>
              </div>
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="border-b border-border">
                    {COHORT_COLUMNS.map((d, i) => {
                      // N the shown result was run with (the input may have changed since).
                      const ctx = { topN: backtestResult.cohortRequested ?? backtestTopN };
                      const edge = d.key === "meanEdge" || d.key === "winEdge";
                      return (
                        <HintTh key={d.key} col={d.key} label={headerOf(d, ctx)} hint={helpOf(d, ctx)} align={i === 0 ? "left" : "right"}
                          hintId={`rank-bt-col-${d.key}`} className={`py-1.5 px-2 ${edge ? "font-semibold" : "font-medium text-muted-foreground"}`} />
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {backtestResult.horizons.map((h: number) => {
                    const r = backtestResult.results[h];
                    const pct1 = (c: number) => `${(c * 100).toFixed(1)}%`;
                    const pct2 = (c: number) => `${(c * 100).toFixed(2)}%`;
                    const edgeColor = (c: number) => c > 0 ? "text-emerald-400" : c < 0 ? "text-rose-400" : "text-muted-foreground";
                    const label = h === 63 ? "3M" : h === 126 ? "6M" : h === 252 ? "12M" : `${h}d`;
                    return (
                      <tr key={h} className="border-b border-border/30">
                        <td className="py-1.5 px-2 font-mono">{label}</td>
                        <td className="text-right py-1.5 px-2 font-mono text-muted-foreground">{r.cohort.n}</td>
                        <td className="text-right py-1.5 px-2 font-mono">{pct2(r.cohort.mean)}</td>
                        <td className="text-right py-1.5 px-2 font-mono">{pct2(r.cohort.median)}</td>
                        <td className="text-right py-1.5 px-2 font-mono">{pct1(r.cohort.winRate)}</td>
                        <td className="text-right py-1.5 px-2 font-mono text-muted-foreground">{pct2(r.baseline.mean)}</td>
                        <td className="text-right py-1.5 px-2 font-mono text-muted-foreground">{pct1(r.baseline.winRate)}</td>
                        <td className={`text-right py-1.5 px-2 font-mono font-semibold ${edgeColor(r.edge.meanEdge)}`}>{pct2(r.edge.meanEdge)}</td>
                        <td className={`text-right py-1.5 px-2 font-mono font-semibold ${edgeColor(r.edge.winRateEdge)}`}>{(r.edge.winRateEdge * 100).toFixed(1)}pp</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="text-[10px] text-muted-foreground pt-2">
                Returns are log returns. % up = share of names with a positive log return at the horizon. Top {backtestTopN} − all (% up) is in percentage points (pp). This is a single-period point estimate; cohort changes day-to-day. For a rolling out-of-sample backtest of the composite, use the Validate tab.
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

    </div>
  );
}

// Need React import for fragments
import React from "react";
import { EvHeldMark, ValuationAsOfChip, ValuationRowMark } from "@/components/ValuationAsOf";
import { asOfCsvCols, useValuationAsOf, valuationTitle } from "@/lib/valuationAsOf";
