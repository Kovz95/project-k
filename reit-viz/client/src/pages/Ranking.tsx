import { visibleLevelsOf } from "@/lib/classTaxonomy";
import { useBasisFamilies } from "@/lib/useBasisFamilies";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getMultiMetricForAllTickers, getMetricTrailing, getMetricTrailingForTickers, formatMetricDisplay, formatMetricValue, metricDecimals, getRevisionMomentumAll, getTickersCacheSync, getTickers, getMetricSeries } from "@/lib/dataService";
import { ratioSeries, unorderedPairs } from "@/lib/pairValuation";
import { navigateToPairs } from "@/lib/navigateToPairs";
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
import type { RevisionData, ClassifiedBase, TimeValue } from "@/lib/dataService";
import ClassificationFilters, {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useUniverse } from "@/lib/universeContext";
import { PAIR_METRIC_DIRS, resolveDir, computeZScores, crossSectionalZ, compositeZAt } from "@/lib/rankingEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { useAlertApply } from "@/lib/alerts";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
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
  ChevronLeft,
} from "lucide-react";
import { LayoutGrid as WallIcon } from "lucide-react";
import { createWallFromTickers } from "@/lib/walls";
import { PairDetailCharts } from "@/pages/PairRatios";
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

// ── Ranking Templates ──
interface RankingTemplate {
  label: string;
  metrics: string[];
  showRevisions?: boolean;
  revMetric?: string;
  /** Composite signs seeded by the template (−1 = lower is better). */
  metricDirections?: Record<string, number>;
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
  {
    label: "Rel Value",
    metrics: [
      "P/FFO FY2", "P/AFFO FY2", "P/E FY2", "EV/EBITDA FY2", "FFO Yield FY2",
      "Dividend Yield", "FY1 FFO Growth", "FY2 FFO Growth", "% off 52wk High", "1M Price Chg%",
      "Short Interest%", "SI Δ Last Report", "SI Δ 1M", "SI Δ 3M", "P/FFO LTM", "P/AFFO LTM", "P/E LTM",
      "EV/EBITDA LTM", "AFFO Yield FY2", "FFO Yield LTM", "AFFO Yield LTM", "FY1 AFFO Growth",
      "FY2 AFFO Growth", "FY1 EPS Growth", "FY2 EPS Growth", "Implied Cap Rate",
    ],
  },
  {
    label: "REIT FFO Overview",
    metrics: ["Implied Cap Rate", "P/FFO FY2", "FFO FY2", "FY2 FFO Growth", "Dividend Yield"],
    showRevisions: true,
    revMetric: "FFO FY2",
  },
  {
    label: "REIT AFFO Overview",
    metrics: ["Implied Cap Rate", "P/AFFO FY2", "AFFO FY2", "FY2 AFFO Growth", "Dividend Yield"],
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
    metrics: ["FFO Yield FY2", "AFFO Yield FY2", "Dividend Yield", "Implied Cap Rate"],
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

// ── Pairs ranking mode ──
// In "pairs" mode the ranked entities are A/B pairs; the composite scorer runs
// over this fixed vocabulary of ratio-derived metrics instead of fundamentals.
const PAIR_METRICS: string[] = ["Ratio Z", "Mom 3M", "Mom 6M", "Ratio %ile"];

// Column-filter key → metric for the raw "Value" columns (the only ones in a
// metric's display units; z / pctile columns are unitless). Lets saved filters
// be rescaled when a metric's display units change (lib/unitMigrations).
const rankFilterMetricOf = (key: string): string | null =>
  key.startsWith("sub:val::") ? key.slice("sub:val::".length) : null;
// Default composite signs for the pair metrics, per the Weights contract (− = "lower
// z is better"): a cheap A-vs-B has a LOW ratio z / %ile, and rising ratio momentum
// is good. Applied as defaults rather than seeded on click so a restored workspace
// (or one saved after Weights → Reset) scores identically to a fresh Pairs click.

// Cap on how many legs form pairs (n² growth). 25 legs → up to 300 pairs.
const PAIR_LEG_CAP = 25;
// Minimum ratio-series length required to score a pair.
const PAIR_MIN_POINTS = 60;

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
}

const DEFAULT_COL_VIS: ColumnVisibility = {
  value: true,
  zScore: true,
  histPctile: true,
  histZScore: false,
  sparkline: true,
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

  if (values.length < 2) return <span className="text-[10px] text-muted-foreground/40">—</span>;
  return <canvas ref={canvasRef} style={{ width, height }} />;
}

// Momentum color helper
function revColor(rev: number | null): string {
  if (rev === null) return "text-muted-foreground/40";
  if (rev > 2) return "text-green-400 font-semibold";
  if (rev > 0.5) return "text-green-400";
  if (rev > 0) return "text-green-300/60";
  if (rev < -2) return "text-red-400 font-semibold";
  if (rev < -0.5) return "text-red-400";
  if (rev < 0) return "text-red-300/60";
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
  if (!row) return <span className="text-[10px] text-muted-foreground/40">—</span>;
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

// Sparkline mini canvas renderer
function Sparkline({ values, currentValue, width = 80, height = 24 }: {
  values: number[];
  currentValue: number | null;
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

    // Fill range
    ctx.fillStyle = "rgba(14, 165, 233, 0.08)";
    ctx.fillRect(pad, pad, plotW, plotH);

    // Line
    ctx.beginPath();
    ctx.strokeStyle = "rgba(14, 165, 233, 0.5)";
    ctx.lineWidth = 1;
    for (let i = 0; i < values.length; i++) {
      const x = pad + (i / (values.length - 1)) * plotW;
      const y = pad + plotH - ((values[i] - min) / range) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Current value marker
    if (currentValue !== null) {
      const cy = pad + plotH - ((currentValue - min) / range) * plotH;
      ctx.beginPath();
      ctx.arc(pad + plotW, cy, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = "#0ea5e9";
      ctx.fill();
    }
  }, [values, currentValue, width, height]);

  if (values.length < 2) return <span className="text-[10px] text-muted-foreground/40">—</span>;
  return <canvas ref={canvasRef} style={{ width, height }} />;
}

// Percentile rank (0-100)
function computePercentileRank(value: number, allValues: number[]): number {
  if (allValues.length <= 1) return 50;
  return (allValues.reduce((acc, v) => acc + (v < value ? 1 : 0), 0) / (allValues.length - 1)) * 100;
}

// Historical percentile: where does current value sit in its own trailing data
// Uses (count strictly below) / (N - 1) which gives 0% at the min and 100% at
// the max — consistent with Bloomberg / FactSet PERCENTRANK conventions.
function histPercentile(currentValue: number, trailingValues: number[]): number {
  if (trailingValues.length <= 1) return 50;
  const below = trailingValues.filter((v) => v < currentValue).length;
  return (below / (trailingValues.length - 1)) * 100;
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
  sparklineData: Record<string, number[]>;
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

  const navigateToChart = (ticker: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("ticker", ticker);
    url.hash = "#/";
    window.location.href = url.toString();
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

  const [rankMode, setRankMode] = useState<"tickers" | "pairs">("tickers");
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
  const [pairDetail, setPairDetail] = useState<{ a: string; b: string } | null>(null);
  const [pairDetailIndicators, setPairDetailIndicators] = useState<Record<string, ActiveIndicators>>({});

  // Per-column filters. Keys = the sort keys used by handleSort / the comparator, so
  // filters line up with the dynamic per-metric columns (filters on hidden columns are
  // kept but ignored). Revision/attribution data is fetched further down, so their
  // getters read it through a ref refreshed every render (filteredRows depends on both).
  const cfLateDataRef = useRef<{ rev: Map<string, RevisionData>; attr: Record<string, AttributionRow> }>({ rev: new Map(), attr: {} });
  const rankFilterColumns = useMemo((): FilterColumn<CompositeRow>[] => {
    const ms = rankMode === "pairs" ? PAIR_METRICS : metrics;
    const cols: FilterColumn<CompositeRow>[] = [
      { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
      { key: "name", type: "text", label: "Name", get: (r) => r.name },
      { key: "subindustry", type: "cat", label: "SubInd", get: (r) => r.subindustry },
    ];
    for (const m of ms) {
      if (colVis.value) cols.push({ key: `sub:val::${m}`, type: "num", label: `${m} Value`, get: (r) => r.values[m] });
      if (colVis.zScore) cols.push({ key: `sub:z::${m}`, type: "num", label: `${m} AllZ`, get: (r) => r.zScores[m] });
      for (const lv of CLASS_LEVELS) {
        if (colVis.groupPctile[lv.key]) cols.push({ key: `sub:gp:${lv.key}:${m}`, type: "num", label: `${m} ${lv.label}%`, get: (r) => r.groupPctile[m]?.[lv.key] });
        if (colVis.groupZScore[lv.key]) cols.push({ key: `sub:gz:${lv.key}:${m}`, type: "num", label: `${m} ${lv.label}Z`, get: (r) => r.groupZScore[m]?.[lv.key] });
      }
      if (colVis.histPctile) cols.push({ key: `sub:hp::${m}`, type: "num", label: `${m} Hist%`, get: (r) => r.histPctile[m] });
      if (colVis.histZScore) cols.push({ key: `sub:hz::${m}`, type: "num", label: `${m} HistZ`, get: (r) => r.histZScore[m] });
    }
    if (ms.length > 1) cols.push({ key: "compositeZ", type: "num", label: "Comp Z", get: (r) => r.compositeZ });
    if (showRevisions) {
      cols.push(
        { key: "rev30d", type: "num", label: "Rev 30d", get: (r) => cfLateDataRef.current.rev.get(r.ticker)?.rev30d },
        { key: "rev60d", type: "num", label: "Rev 60d", get: (r) => cfLateDataRef.current.rev.get(r.ticker)?.rev60d },
        { key: "rev90d", type: "num", label: "Rev 90d", get: (r) => cfLateDataRef.current.rev.get(r.ticker)?.rev90d },
        { key: "revEst", type: "num", label: "Rev Est", get: (r) => cfLateDataRef.current.rev.get(r.ticker)?.currentEstimate },
      );
    }
    if (showAttribution) {
      cols.push(
        { key: "attrTotal", type: "num", label: "Attr Tot", get: (r) => cfLateDataRef.current.attr[r.ticker]?.totalPct },
        { key: "attrMult", type: "num", label: "Attr Mult", get: (r) => cfLateDataRef.current.attr[r.ticker]?.multiplePct },
        { key: "attrEst", type: "num", label: "Attr Est", get: (r) => cfLateDataRef.current.attr[r.ticker]?.estimatePct },
        { key: "attrShare", type: "num", label: "Attr M%", get: (r) => { const s = cfLateDataRef.current.attr[r.ticker]?.multipleShare; return s == null ? null : s * 100; } }, // shown as %
      );
    }
    return cols;
  }, [rankMode, metrics, colVis, showRevisions, showAttribution]);
  const cf = useColumnFilters(rankFilterColumns, { persistKey: "ranking", metricOf: rankFilterMetricOf });

  const serializeRanking = useCallback(() => ({
    rankMode,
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
    pairDetailIndicators,
    colFilters: cf.filters,
  }), [rankMode, tab, metrics, sortCol, sortDir, classFilters, manualTickers, avgDays, customDays, dateInput, sparklineLookback, showRevisions, revMetric, showAttribution, attrWindow, attrBasis, attrPeriod, memTemplates, colVis, groupBy, metricWeights, metricDirections, pairDetailIndicators, cf.filters]);

  const restoreRanking = useCallback((state: any) => {
    if (state.rankMode !== undefined) setRankMode(state.rankMode);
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
    if (state.pairDetailIndicators !== undefined) setPairDetailIndicators(state.pairDetailIndicators);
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
    queryKey: ["revision-momentum", revMetric],
    queryFn: () => getRevisionMomentumAll(revMetric),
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
    queryKey: ["sparklines", metrics.join(","), sparklineLookback],
    queryFn: async () => {
      const map: Record<string, Record<string, number[]>> = {};
      // Only fetch for tickers that have data
      const tickers = rawRows.filter(r => Object.values(r.values).some(v => v !== null)).map(r => r.ticker);
      // One batch request per metric (not every ticker's full history).
      for (const metric of metrics) {
        const byTicker = await getMetricTrailingForTickers(tickers, metric, sparklineLookback);
        for (const [ticker, vals] of Object.entries(byTicker)) {
          if (!map[ticker]) map[ticker] = {};
          map[ticker][metric] = vals;
        }
      }
      return map;
    },
    // Pair rows are keyed "A/B", so nothing here is ever read in pairs mode — and the
    // serial crawl over the whole universe competes with the leg-close fetches.
    enabled: rankMode !== "pairs" && rawRows.length > 0 && metrics.length > 0,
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

  // ─── Pairs mode ───────────────────────────────────────────────────────────
  // The active metric vocabulary: fundamentals in "tickers" mode, the fixed
  // ratio-derived set in "pairs" mode. Identical reference in tickers mode so
  // the composite pipeline behaves byte-for-byte the same.
  const activeMetrics = rankMode === "pairs" ? PAIR_METRICS : metrics;

  // Leg set for pairs, built from the CURRENT scope (universe ∩ basket ∩ class
  // filters), alphabetical, capped to PAIR_LEG_CAP so pair count stays bounded.
  const pairLegInfo = useMemo(() => {
    if (rankMode !== "pairs") return { legs: [] as string[], total: 0 };
    const metas = tickersMetaAll || getTickersCacheSync() || [];
    let cand = metas.filter((m) => {
      if (universeTickers && !universeTickers.has(m.ticker)) return false;
      if (basketScope.members && !basketScope.inScope(m.ticker)) return false;
      return true;
    });
    cand = applyClassFilters(cand as any, classFilters, "", new Set<string>());
    const legs = [...new Set(cand.map((m) => m.ticker))].sort();
    return { legs: legs.slice(0, PAIR_LEG_CAP), total: legs.length };
  }, [rankMode, tickersMetaAll, universeTickers, basketScope.members, classFilters]);
  const pairLegs = pairLegInfo.legs;

  // Per-leg close series (bounded concurrency), only while in pairs mode.
  const { data: pairCloses, isLoading: pairClosesLoading } = useQuery({
    queryKey: ["ranking-pair-closes", pairLegs.join(",")],
    queryFn: async () => {
      const map = new Map<string, TimeValue[]>();
      const CONCURRENCY = 8;
      let idx = 0;
      async function worker() {
        for (;;) {
          const i = idx++;
          if (i >= pairLegs.length) return;
          const leg = pairLegs[i];
          try { map.set(leg, await getMetricSeries(leg, "close")); } catch { /* skip leg */ }
        }
      }
      await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
      return map;
    },
    enabled: rankMode === "pairs" && pairLegs.length > 0,
  });

  // Synthetic rawRows-shaped array: one row per A/B pair, with the ratio-derived
  // metric values. Fed into the exact same composite scorer as ticker rows.
  const pairRawRows = useMemo(() => {
    if (rankMode !== "pairs" || !pairCloses) return [] as any[];
    const metaByTicker = new Map(
      (tickersMetaAll || getTickersCacheSync() || []).map((m) => [m.ticker, m]),
    );
    const rows: any[] = [];
    for (const [a, b] of unorderedPairs(pairLegs)) {
      const ca = pairCloses.get(a);
      const cb = pairCloses.get(b);
      if (!ca || !cb) continue;
      const r = ratioSeries(ca, cb);
      if (r.length < PAIR_MIN_POINTS) continue;
      const vals = r.map((p) => p.value);
      const n = vals.length;
      const cur = vals[n - 1];
      const mean = vals.reduce((s, v) => s + v, 0) / n;
      const std = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
      const ratioZ = std > 0 ? (cur - mean) / std : 0;
      const mom3 = n > 63 ? (cur / vals[n - 1 - 63] - 1) * 100 : null;
      const mom6 = n > 126 ? (cur / vals[n - 1 - 126] - 1) * 100 : null;
      const pctile = histPercentile(cur, vals);
      const ma = metaByTicker.get(a);
      rows.push({
        ticker: `${a}/${b}`,
        name: `${a} / ${b}`,
        economy: ma?.economy ?? "",
        sector: ma?.sector ?? "",
        subsector: ma?.subsector ?? "",
        industryGroup: ma?.industryGroup ?? "",
        industry: ma?.industry ?? "",
        subindustry: ma?.subindustry ?? "",
        values: { "Ratio Z": ratioZ, "Mom 3M": mom3, "Mom 6M": mom6, "Ratio %ile": pctile },
      });
    }
    return rows;
  }, [rankMode, pairLegs, pairCloses, tickersMetaAll]);

  // Pairs-mode detail series: ratio (from the already-cached leg closes) +
  // EXPANDING z with SAMPLE σ (n−1) — the same convention as the table's
  // Ratio Z (full-history window), so the z chart's last value equals the
  // row's Ratio Z. Warm-up (< PAIR_MIN_POINTS obs) renders as whitespace.
  const pairDetailData = useMemo(() => {
    if (!pairDetail || !pairCloses) return null;
    const ca = pairCloses.get(pairDetail.a);
    const cb = pairCloses.get(pairDetail.b);
    if (!ca || !cb) return null;
    const r = ratioSeries(ca, cb);
    if (r.length < PAIR_MIN_POINTS) return { ratio: [] as TimeValue[], z: [] as { time: string; value: number | null }[], lastZ: null as number | null };
    const n = r.length;
    const pre = new Float64Array(n + 1);
    const pre2 = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      pre[i + 1] = pre[i] + r[i].value;
      pre2[i + 1] = pre2[i] + r[i].value * r[i].value;
    }
    const z = r.map((pt, i) => {
      const cnt = i + 1;
      if (cnt < PAIR_MIN_POINTS) return { time: pt.time, value: null as number | null };
      const mean = pre[i + 1] / cnt;
      // Sample variance (n−1), matching pairRawRows' ratioZ.
      const variance = Math.max(0, (pre2[i + 1] - cnt * mean * mean) / (cnt - 1));
      const std = Math.sqrt(variance);
      if (!(std > 0)) return { time: pt.time, value: null as number | null };
      return { time: pt.time, value: (pt.value - mean) / std };
    });
    let lastZ: number | null = null;
    for (let i = z.length - 1; i >= 0; i--) {
      if (z[i].value != null) { lastZ = z[i].value; break; }
    }
    return { ratio: r, z, lastZ };
  }, [pairDetail, pairCloses]);

  // The rawRows actually consumed by the composite pipeline below.
  const effectiveRawRows = rankMode === "pairs" ? pairRawRows : rawRows;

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
      const sparkData: Record<string, number[]> = {};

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
        const trailing = sparklineMap[r.ticker]?.[metric] || [];
        sparkData[metric] = trailing;
        if (val !== null && trailing.length > 5) {
          histPctileMap[metric] = histPercentile(val, trailing);
          const hMean = trailing.reduce((s, v) => s + v, 0) / trailing.length;
          const hStd = trailing.length > 1 ? Math.sqrt(trailing.reduce((s, v) => s + (v - hMean) ** 2, 0) / (trailing.length - 1)) : 0;
          histZScoreMap[metric] = hStd > 0 ? (val - hMean) / hStd : 0;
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

  // Page-level filters (scope/class/search/geo) → baseRows; per-column filters on top
  // → filteredRows; then sort. Grouping, counts, CSV and backtest all read `sorted`.
  const baseRows = useMemo(() => {
    let filtered = compositeRows.filter((r) =>
      activeMetrics.some((m) => r.values[m] !== null)
    );
    if (rankMode === "pairs") {
      // Pair rows are synthetic — universe/class/geo scoping is already baked
      // into the leg set, so only honor the text search (matches "A" or "B").
      if (search) {
        const q = search.toLowerCase();
        filtered = filtered.filter(
          (r) => r.ticker.toLowerCase().includes(q) || r.name.toLowerCase().includes(q),
        );
      }
    } else {
      if (universeTickers) filtered = filtered.filter(r => universeTickers.has(r.ticker));
      if (basketScope.members) filtered = filtered.filter(r => basketScope.inScope(r.ticker));
      filtered = applyClassFilters(filtered, classFilters, search, manualTickers);
      filtered = geo.filterByGeo(filtered);
    }
    return filtered;
  }, [compositeRows, search, classFilters, manualTickers, activeMetrics, rankMode, universeTickers, basketScope.members, geo.filterByGeo]);

  cfLateDataRef.current = { rev: revisionMap, attr: attributionMap };
  const filteredRows = useMemo(
    () => cf.apply(baseRows),
    // revisionMap / attributionMap feed the rev*/attr* getters via cfLateDataRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cf.apply, baseRows, revisionMap, attributionMap],
  );

  const sorted = useMemo(() => {
    return [...filteredRows].sort((a, b) => {
      let av: number, bv: number;
      const inf = sortDir === "asc" ? Infinity : -Infinity;
      if (sortCol === "compositeZ") {
        av = a.compositeZ ?? inf;
        bv = b.compositeZ ?? inf;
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
  }, [filteredRows, sortCol, sortDir, revisionMap, showRevisions, attributionMap]);

  // Validate tab inputs: the Table's scope (universe ∩ basket ∩ class filters ∩
  // geo, before per-column filters) and the classification of each name.
  const validateTickers = useMemo(() => baseRows.map((r) => r.ticker), [baseRows]);
  const rowByTicker = useMemo(() => new Map(compositeRows.map((r) => [r.ticker, r])), [compositeRows]);
  const groupOf = useCallback((t: string, lv: string) => (rowByTicker.get(t) as any)?.[lv] as string | undefined, [rowByTicker]);
  const applyFitted = useCallback((w: Record<string, number>, d: Record<string, number>) => { setMetricWeights(w); setMetricDirections(d); }, []);

  const grouped = useMemo(() => {
    if (groupBy === "none") return null;
    const out: { name: string; rows: CompositeRow[]; avgCompositeZ: number | null }[] = [];
    const map = new Map<string, CompositeRow[]>();
    for (const r of sorted) {
      const name = ((r as any)[groupBy] as string) || "Unclassified";
      if (!map.has(name)) map.set(name, []);
      map.get(name)!.push(r);
    }
    for (const [name, rows] of map) {
      const zs = rows.map((r) => r.compositeZ).filter((z): z is number => z !== null);
      const avg = zs.length > 0 ? zs.reduce((a, b) => a + b, 0) / zs.length : null;
      out.push({ name, rows, avgCompositeZ: avg });
    }
    out.sort((a, b) =>
      a.avgCompositeZ === null && b.avgCompositeZ === null ? 0
        : a.avgCompositeZ === null ? 1
        : b.avgCompositeZ === null ? -1
        : a.avgCompositeZ - b.avgCompositeZ
    );
    return out;
  }, [sorted, groupBy]);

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
    setMetricWeights({});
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
        horizons: [60, 126, 252],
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
    const headers = [...baseHeaders, ...metricHeaders, ...(activeMetrics.length > 1 ? ["Composite Z"] : []), ...attrHeaders];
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
      if (showAttribution) {
        const ar = attributionMap[r.ticker];
        metricVals.push(ar?.totalPct?.toFixed(2) ?? "");
        metricVals.push(ar?.multiplePct?.toFixed(2) ?? "");
        metricVals.push(ar?.estimatePct?.toFixed(2) ?? "");
        metricVals.push(ar ? (ar.multipleShare * 100).toFixed(1) : "");
      }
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
    if (p < 40) return "text-green-300/70";
    if (p > 80) return "text-red-400";
    if (p > 60) return "text-red-300/70";
    return "text-muted-foreground";
  };

  // Z-score color
  const zColor = (z: number | null) => {
    if (z === null) return "";
    if (z < -1.5) return "text-green-400";
    if (z < -0.5) return "text-green-300/70";
    if (z > 1.5) return "text-red-400";
    if (z > 0.5) return "text-red-300/70";
    return "text-muted-foreground";
  };

  const handleSort = (col: string) => {
    if (sortCol === col) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortCol(col);
      setSortDir("asc");
    }
  };

  return (
    <div className="flex flex-col h-full bg-background" data-testid="ranking-page">
      {/* Controls Row 1: Templates + Metrics + Period + Date */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border bg-card flex-wrap">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-6 gap-1 text-[11px] px-2" data-testid="template-dropdown">
              <LayoutTemplate className="w-3 h-3" />
              Templates
            </Button>
          </DropdownMenuTrigger>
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
                    <button
                      className="opacity-0 group-hover/item:opacity-100 p-0.5 rounded hover:bg-destructive/20 hover:text-destructive transition-opacity"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteTemplateMut.mutate(ct.id);
                      }}
                      data-testid={`delete-template-${ct.id}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </DropdownMenuItem>
                ))}
              </>
            )}
            <DropdownMenuSeparator />
            {showSaveInput ? (
              <div className="px-2 py-1.5 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                <Input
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
                />
                <Button
                  variant="default"
                  size="sm"
                  className="h-6 w-6 p-0"
                  disabled={!newTemplateName.trim() || saveTemplateMut.isPending}
                  onClick={(e) => { e.stopPropagation(); handleSaveTemplate(); }}
                  data-testid="save-template-confirm"
                >
                  <Save className="w-3 h-3" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0"
                  onClick={(e) => { e.stopPropagation(); setShowSaveInput(false); setNewTemplateName(""); }}
                >
                  <X className="w-3 h-3" />
                </Button>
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

        <div className="inline-flex items-center rounded border border-border overflow-hidden" title="Table: today's cross-section. Validate: walk this composite forward through time — IC, bucket spreads, each member alone, fitted weights">
          <button
            className={`h-6 px-2 text-[11px] font-medium ${tab === "table" ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
            onClick={() => setTab("table")}
            data-testid="rk-tab-table"
          >
            Table
          </button>
          <button
            className={`h-6 px-2 text-[11px] font-medium ${tab === "validate" ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
            onClick={() => setTab("validate")}
            data-testid="rk-tab-validate"
          >
            Validate
          </button>
        </div>

        <div className="h-5 w-px bg-border" />

        <div className="inline-flex items-center rounded border border-border overflow-hidden" title="Rank single tickers, or A/B pairs scored on their price-ratio dislocation & momentum">
          <button
            className={`h-6 px-2 text-[11px] font-medium ${rankMode === "tickers" ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
            onClick={() => {
              setRankMode("tickers");
              // Pair-only sort columns don't exist on ticker rows; leaving one selected
              // makes every sort key equal and silently unsorts the table.
              setSortCol("compositeZ");
              setSortDir("asc");
            }}
            data-testid="rank-mode-tickers"
          >
            Tickers
          </button>
          <button
            className={`h-6 px-2 text-[11px] font-medium ${rankMode === "pairs" ? "bg-purple-600 text-white" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
            onClick={() => {
              setRankMode("pairs");
              setSortCol("compositeZ");
              // Composite Z = Σ(sign·z·w)/Σw with the signs already encoding "better",
              // so the most attractive pair has the HIGHEST composite → sort descending.
              // (Default signs live in PAIR_METRIC_DIRS, not seeded here, so a restored
              // workspace ranks the same way.)
              setSortDir("desc");
            }}
            data-testid="rank-mode-pairs"
          >
            Pairs
          </button>
        </div>

        <div className="h-5 w-px bg-border" />

        <span className="text-xs font-semibold text-muted-foreground">{rankMode === "pairs" ? "Pair Metrics" : "Metrics"}</span>
        <div className="flex items-center gap-1 flex-wrap">
          {activeMetrics.map((m) => (
            <span
              key={m}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono ${rankMode === "pairs" ? "bg-purple-500/10 text-purple-400" : "bg-primary/10 text-primary"}`}
              data-testid={`rank-metric-chip-${m}`}
            >
              {m}
              {rankMode !== "pairs" && metrics.length > 1 && (
                <button onClick={() => removeMetric(m)} className="hover:text-destructive" data-testid={`rank-metric-remove-${m}`}>
                  <X className="w-3 h-3" />
                </button>
              )}
            </span>
          ))}
          <div className="flex items-center gap-0.5">
            {rankMode !== "pairs" && (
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
            {activeMetrics.length > 1 && (
              <DropdownMenu open={showWeights} onOpenChange={setShowWeights}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[10px] gap-1"
                    data-testid="composite-weights-btn"
                    title="Configure composite z-score weights and signs"
                  >
                    Weights
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-[420px] p-3">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Composite weights & signs</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[10px]"
                      onClick={() => { setMetricWeights({}); setMetricDirections({}); }}
                      title="Reset to equal weights, all +"
                    >
                      Reset
                    </Button>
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
                          <button
                            onClick={() => setMetricDirections((prev) => ({ ...prev, [m]: dir === 1 ? -1 : 1 }))}
                            className={`w-6 h-6 rounded font-mono text-sm font-bold border ${dir === 1 ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30" : "bg-rose-500/10 text-rose-400 border-rose-500/30"}`}
                            title={dir === 1 ? "Higher z is better (positive contribution)" : "Lower z is better (sign flipped)"}
                          >
                            {dir === 1 ? "+" : "−"}
                          </button>
                          <input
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
                          />
                          <span className="font-mono w-[40px] text-right text-muted-foreground">{w.toFixed(2)}×</span>
                        </div>
                      );
                    })}
                  </div>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>

        <div className="h-5 w-px bg-border mx-1" />

        <span className="text-xs font-semibold text-muted-foreground" title="Averaging window for metric values (e.g. 20-day avg of P/FFO)">Metric Avg</span>
        <Select value={avgDays} onValueChange={setAvgDays}>
          <SelectTrigger className="h-6 text-[11px] w-auto min-w-[140px]" data-testid="rank-avg-days">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AVG_PRESETS.map((p) => (
              <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
            ))}
            <SelectItem value="custom">Custom...</SelectItem>
          </SelectContent>
        </Select>
        {avgDays === "custom" && (
          <Input
            type="number"
            placeholder="Days"
            value={customDays}
            onChange={(e) => setCustomDays(e.target.value)}
            className="h-6 text-[11px] w-[60px] bg-background"
          />
        )}

        <span className="text-xs font-semibold text-muted-foreground">Date</span>
        <DateInput
          value={dateInput}
          onChange={setDateInput}
          className="h-6 text-[11px] w-[140px] bg-background"
          data-testid="rank-date"
        />
        {dateInput && (
          <Button variant="ghost" size="sm" className="h-6 text-[11px] px-2" onClick={() => setDateInput("")}>
            Latest
          </Button>
        )}

        <div className="h-5 w-px bg-border mx-1" />

        <Button
          variant={showRevisions ? "default" : "outline"}
          size="sm"
          className="h-6 text-[11px] px-2 gap-1"
          onClick={() => setShowRevisions(!showRevisions)}
          data-testid="toggle-revisions"
        >
          <BarChart3 className="w-3 h-3" />
          Est. Revisions
        </Button>

        {showRevisions && (
          <MetricPicker
            value={revMetric}
            onChange={setRevMetric}
            metrics={revisionPickerMetrics}
            testId="rev-metric-select"
            triggerClassName="h-6 text-[11px] min-w-[110px]"
            panelClassName="w-[320px]"
          />
        )}

        <div className="h-5 w-px bg-border mx-1" />

        <Button
          variant={showAttribution ? "default" : "outline"}
          size="sm"
          className="h-6 text-[11px] px-2 gap-1"
          onClick={() => setShowAttribution(!showAttribution)}
          title="Decompose each ticker's price move into multiple-expansion vs estimate-revision (Δln P = Δln M + Δln E)"
          data-testid="toggle-attribution"
        >
          <BarChart3 className="w-3 h-3" />
          Attribution
        </Button>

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
                    <SelectTrigger className="h-6 text-[11px] w-auto min-w-[70px]" data-testid="attr-window-select">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WINDOW_OPTIONS.map((o) => (
                        <SelectItem key={o.label} value={String(o.days)}>{o.label}</SelectItem>
                      ))}
                      <SelectItem value="custom">Custom</SelectItem>
                    </SelectContent>
                  </Select>
                  {showCustom && (
                    <Input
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
                    />
                  )}
                </>
              );
            })()}
            <Select value={attrBasis} onValueChange={(v) => setAttrBasis(v as BasisMode)}>
              <SelectTrigger className="h-6 text-[11px] w-auto min-w-[80px]" data-testid="attr-basis-select">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Auto</SelectItem>
                {basisFamilies.map((f) => (
                  <SelectItem key={f} value={f}>{f}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={attrPeriod} onValueChange={(v) => setAttrPeriod(v as BasisPeriod)}>
              <SelectTrigger className="h-6 text-[11px] w-auto min-w-[64px]" data-testid="attr-period-select" title="Estimate vintage used for the multiple × estimate decomposition (the workbook carries FY1, FY2 and LTM)">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BASIS_PERIODS.map((p) => (
                  <SelectItem key={p} value={p}>{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}

        <div className="h-5 w-px bg-border mx-1" />

        <span className="text-xs font-semibold text-muted-foreground" title="Lookback window for Hist% / HistZ percentiles and sparkline trail">History</span>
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
                <SelectTrigger className="h-6 text-[11px] w-auto min-w-[110px]">
                  <SelectValue />
                </SelectTrigger>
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
                <Input
                  id="ranking-custom-lookback"
                  type="number"
                  min={5}
                  max={5000}
                  placeholder="days"
                  className="h-6 w-[64px] text-[11px] px-1"
                  defaultValue={sparklineLookback}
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
                />
              )}
            </div>
          );
        })()}

        <div className="h-5 w-px bg-border mx-1" />

        {/* Column visibility dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-6 gap-1 text-[11px] px-2">
              <Columns3 className="w-3 h-3" />
              Columns
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56 max-h-[400px] overflow-y-auto">
            <DropdownMenuLabel className="text-[10px]">Per-Metric Columns</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {[
              { path: "value", label: "Value" },
              { path: "zScore", label: "Cross-Sectional Z-Score" },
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
              { path: "histPctile", label: "History Percentile" },
              { path: "histZScore", label: "History Z-Score" },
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
              { path: "sparkline", label: "Sparkline" },
            ].map(({ path, label }) => (
              <DropdownMenuItem key={path} className="text-[11px] cursor-pointer gap-2" onClick={(e) => { e.preventDefault(); toggleColVis(path); }}>
                <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center ${(colVis as any)[path] ? "bg-primary border-primary" : "border-muted-foreground/40"}`}>
                  {(colVis as any)[path] && <Check className="w-2.5 h-2.5 text-primary-foreground" />}
                </span>
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Controls Row 2: Classification Filters */}
      <div className="flex items-center gap-1.5 px-3 py-1 border-b border-border/50 flex-wrap">
        <BasketScopeSelect scope={basketScope} />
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
            <SelectTrigger className="h-6 w-auto min-w-[150px] text-[11px] gap-1">
              <Group className="w-3 h-3 shrink-0" />
              <SelectValue placeholder="Group By" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none" className="text-[11px]">No Grouping</SelectItem>
              {visibleLevelsOf(CLASS_LEVELS).map((lv) => (
                <SelectItem key={lv.key} value={lv.key} className="text-[11px]">{lv.fullLabel}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" className="h-6 gap-1 text-[11px]" onClick={exportCSV}>
            <Download className="w-3 h-3" />
            CSV
          </Button>
          {rankMode !== "pairs" && (
            <Button
              variant="outline" size="sm" className="h-6 gap-1 text-[11px]"
              disabled={!sorted.length}
              title="Create a Chart Wall in this ranked order"
              onClick={() => { createWallFromTickers(`Ranking · ${activeMetrics.join(" + ")}`, sorted.map((r: any) => String(r.ticker))); window.location.hash = "#/walls"; }}
              data-testid="ranking-open-wall"
            >
              <WallIcon className="w-3 h-3" />
              Wall
            </Button>
          )}
          {/* Cohort backtest takes real tickers; "A/B" pair ids are rejected by the endpoint. */}
          {!isDeployed && rankMode !== "pairs" && (
            <div className="flex items-center gap-1">
              <span className="text-[10px] text-muted-foreground">Top</span>
              <Input
                type="number"
                min={1}
                max={100}
                value={backtestTopN}
                onChange={(e) => setBacktestTopN(Math.max(1, Math.min(100, parseInt(e.target.value) || 10)))}
                className="h-6 w-12 text-[11px] px-1"
              />
              <Button
                variant="outline"
                size="sm"
                className="h-6 gap-1 text-[11px]"
                onClick={() => { setShowBacktest(true); runBacktest(); }}
                disabled={backtestLoading}
                title="Backtest the top-N current rows: forward 3M/6M/12M returns vs universe baseline"
              >
                <BarChart3 className="w-3 h-3" />
                {backtestLoading ? "…" : "Backtest"}
              </Button>
            </div>
          )}
        </ClassificationFilters>
      </div>

      {/* Pairs-mode scope note */}
      {rankMode === "pairs" && (
        <div className="px-3 py-1 border-b border-border/50 bg-purple-500/5 text-[10px] text-purple-300/90 flex items-center gap-2" data-testid="pairs-note">
          <span className="font-semibold text-purple-400">Pairs</span>
          {pairLegInfo.total > PAIR_LEG_CAP ? (
            <span>Pairs from first {PAIR_LEG_CAP} legs of scope ({pairLegInfo.total} in scope) — narrow via basket/filters.</span>
          ) : (
            <span>
              {pairLegs.length} leg{pairLegs.length === 1 ? "" : "s"} in scope → up to{" "}
              {(pairLegs.length * (pairLegs.length - 1)) / 2} pair
              {(pairLegs.length * (pairLegs.length - 1)) / 2 === 1 ? "" : "s"}. Set a basket scope to focus.
            </span>
          )}
          <span className="text-purple-300/60">
            Highest Composite Z first; default signs reward a low ratio z/%ile and rising ratio
            momentum, so a strong-momentum pair can outrank a cheaper one — flip signs via Weights.
            Country/Exchange and Date don't apply to pairs.
          </span>
        </div>
      )}

      <div className="flex-shrink-0 flex items-center gap-2 px-3 py-1 border-b border-border bg-card/60">
        <ColumnFilterBar cf={cf} shown={filteredRows.length} total={baseRows.length} className="flex-1 min-w-0" />
        {rankMode === "tickers" && (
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
            pairsMode={rankMode === "pairs"}
            loading={rankMode === "pairs" ? pairClosesLoading : isLoading}
            onApply={applyFitted}
          />
        </div>
      ) : (
      <div className="flex-1 overflow-auto">
        {(rankMode === "pairs" ? pairClosesLoading : isLoading) ? (
          <div className="flex items-center justify-center h-64 text-muted-foreground text-sm">
            {rankMode === "pairs" ? "Computing pairs…" : "Loading..."}
          </div>
        ) : (
          <table className="w-full text-[11px]" data-testid="rank-table">
            <thead className="sticky top-0 bg-card z-10">
              <tr className="border-b border-border">
                <th className="text-left px-2 py-1.5 w-8 text-muted-foreground font-medium">#</th>
                <th className="text-left px-2 py-1.5 w-14 text-muted-foreground font-medium"><span className="inline-flex items-center gap-1">Ticker<ColumnFilterButton cf={cf} columnKey="ticker" rows={baseRows} /></span></th>
                <th className="text-left px-2 py-1.5 text-muted-foreground font-medium max-w-[140px]"><span className="inline-flex items-center gap-1">Name<ColumnFilterButton cf={cf} columnKey="name" rows={baseRows} /></span></th>
                <th className="text-left px-2 py-1.5 w-32 text-muted-foreground font-medium"><span className="inline-flex items-center gap-1">SubInd<ColumnFilterButton cf={cf} columnKey="subindustry" rows={baseRows} /></span></th>
                {activeMetrics.map((m) => (
                  <th key={m} colSpan={countVisibleCols(colVis)} className="text-center px-1 py-1 border-l border-border/30">
                    <button
                      className="inline-flex items-center gap-0.5 hover:text-foreground text-muted-foreground font-medium text-[10px]"
                      onClick={() => handleSort(m)}
                    >
                      {m}
                      <ArrowUpDown className="w-2.5 h-2.5" />
                    </button>
                  </th>
                ))}
                {activeMetrics.length > 1 && (
                  <th className="text-center px-2 py-1.5 border-l border-border/30">
                    <button
                      className="inline-flex items-center gap-0.5 hover:text-foreground text-muted-foreground font-medium text-[10px]"
                      onClick={() => handleSort("compositeZ")}
                    >
                      Comp Z
                      <ArrowUpDown className="w-2.5 h-2.5" />
                    </button>
                    <ColumnFilterButton cf={cf} columnKey="compositeZ" rows={baseRows} className="ml-0.5" />
                  </th>
                )}
                {showRevisions && (
                  <th colSpan={5} className="text-center px-1 py-1 border-l border-border/30">
                    <span className="text-muted-foreground font-medium text-[10px]">
                      Est. Rev ({revMetric})
                    </span>
                  </th>
                )}
                {showAttribution && (
                  <th colSpan={5} className="text-center px-1 py-1 border-l border-border/30">
                    <span className="text-muted-foreground font-medium text-[10px]">
                      Attribution ({attrWindow === 0 ? "YTD" : WINDOW_OPTIONS.find((o) => o.days === attrWindow)?.label ?? `${attrWindow}d`}, {attrBasis === "auto" ? "Auto" : attrBasis} {attrPeriod})
                    </span>
                  </th>
                )}
              </tr>
              {/* Dynamic sub-headers based on colVis */}
              <tr className="border-b border-border/30 text-[9px] text-muted-foreground/60">
                <th /><th /><th /><th />
                {activeMetrics.map((m) => (
                  <React.Fragment key={m + "-sub"}>
                    {colVis.value && (
                      <th className="px-1 py-0.5 text-right border-l border-border/20">
                        <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort(`sub:val::${m}`)}>Value <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey={`sub:val::${m}`} rows={baseRows} /></span>
                      </th>
                    )}
                    {colVis.zScore && (
                      <th className="px-1 py-0.5 text-right">
                        <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort(`sub:z::${m}`)}>AllZ <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey={`sub:z::${m}`} rows={baseRows} /></span>
                      </th>
                    )}
                    {visibleLevelsOf(CLASS_LEVELS).map((lv) => (
                      <React.Fragment key={lv.key}>
                        {colVis.groupPctile[lv.key] && (
                          <th className="px-1 py-0.5 text-right">
                            <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort(`sub:gp:${lv.key}:${m}`)}>{lv.label}% <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey={`sub:gp:${lv.key}:${m}`} rows={baseRows} /></span>
                          </th>
                        )}
                        {colVis.groupZScore[lv.key] && (
                          <th className="px-1 py-0.5 text-right">
                            <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort(`sub:gz:${lv.key}:${m}`)}>{lv.label}Z <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey={`sub:gz:${lv.key}:${m}`} rows={baseRows} /></span>
                          </th>
                        )}
                      </React.Fragment>
                    ))}
                    {colVis.histPctile && (
                      <th className="px-1 py-0.5 text-right">
                        <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort(`sub:hp::${m}`)}>Hist% <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey={`sub:hp::${m}`} rows={baseRows} /></span>
                      </th>
                    )}
                    {colVis.histZScore && (
                      <th className="px-1 py-0.5 text-right">
                        <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort(`sub:hz::${m}`)}>HistZ <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey={`sub:hz::${m}`} rows={baseRows} /></span>
                      </th>
                    )}
                    {colVis.sparkline && <th className="px-1 py-0.5 text-center">Trail</th>}
                  </React.Fragment>
                ))}
                {activeMetrics.length > 1 && <th />}
                {showRevisions && (
                  <React.Fragment>
                    <th className="px-1 py-0.5 text-right border-l border-border/20">
                      <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort("rev30d")}>30d <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey="rev30d" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort("rev60d")}>60d <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey="rev60d" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort("rev90d")}>90d <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey="rev90d" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort("revEst")}>Est <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey="revEst" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-center">Trail</th>
                  </React.Fragment>
                )}
                {showAttribution && (
                  <React.Fragment>
                    <th className="px-1 py-0.5 text-right border-l border-border/20">
                      <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort("attrTotal")} title="Total price return over the window">Tot <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey="attrTotal" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort("attrMult")} title="Δln(multiple) — re-rating contribution">Mult <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey="attrMult" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort("attrEst")} title="Δln(estimate) — earnings-revision contribution">Est <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey="attrEst" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-right">
                      <span className="inline-flex items-center gap-0.5"><button className="hover:text-foreground" onClick={() => handleSort("attrShare")} title="Multiple share of |move|">M% <ArrowUpDown className="w-2 h-2 inline" /></button><ColumnFilterButton cf={cf} columnKey="attrShare" rows={baseRows} /></span>
                    </th>
                    <th className="px-1 py-0.5 text-center">Split</th>
                  </React.Fragment>
                )}
              </tr>
            </thead>
            <tbody>
              {(() => {
                const totalCols = 4 + activeMetrics.length * countVisibleCols(colVis) + (activeMetrics.length > 1 ? 1 : 0) + (showRevisions ? 5 : 0) + (showAttribution ? 5 : 0);
                const renderRow = (row: CompositeRow, rank: number) => {
                const isPair = row.ticker.includes("/");
                const openRow = () => {
                  if (isPair) {
                    // In-page ratio+z detail (indicators); "Open in Pairs"
                    // inside keeps the deep-dive hand-off.
                    const [la, lb] = row.ticker.split("/");
                    setPairDetail({ a: la, b: lb });
                  } else {
                    navigateToChart(row.ticker);
                  }
                };
                return (
                <tr
                  key={row.ticker}
                  className="group border-b border-border/20 hover:bg-accent/30 transition-colors cursor-pointer"
                  onClick={openRow}
                  data-testid={`rank-row-${row.ticker}`}
                  data-cz={row.compositeZ ?? ""}
                >
                  <td className="px-2 py-1 text-muted-foreground font-mono tabular-nums">{rank}</td>
                  <td className="px-2 py-1 font-mono font-bold">
                    <button
                      className={`hover:underline inline-flex items-center gap-0.5 ${isPair ? "text-purple-400 hover:text-purple-300" : "text-primary hover:text-primary/80"}`}
                      onClick={(e) => { e.stopPropagation(); openRow(); }}
                    >
                      {row.ticker}
                      <ExternalLink className="w-2.5 h-2.5 opacity-0 group-hover:opacity-60" />
                    </button>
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
                          <td className={`px-1 py-1 text-right font-mono tabular-nums border-l border-border/20 ${isNeg ? "text-red-400" : ""}`}>
                            {formatMetricDisplay(val, m) || "—"}
                            {val != null && <PeriodChip period={periodLabelFor(fundPeriods, m, null, dateInput || null)} className="ml-1" testId={`rank-period-${row.ticker}-${m}`} />}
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
                              values={row.sparklineData[m] || []}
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
            <DialogTitle>Cohort Backtest — Top {backtestTopN}</DialogTitle>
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
                    <th className="text-left py-1.5 px-2 font-medium text-muted-foreground">Horizon</th>
                    <th className="text-right py-1.5 px-2 font-medium text-muted-foreground">Cohort N</th>
                    <th className="text-right py-1.5 px-2 font-medium text-muted-foreground">Cohort Mean</th>
                    <th className="text-right py-1.5 px-2 font-medium text-muted-foreground">Cohort Median</th>
                    <th className="text-right py-1.5 px-2 font-medium text-muted-foreground">Cohort Win%</th>
                    <th className="text-right py-1.5 px-2 font-medium text-muted-foreground">Univ Mean</th>
                    <th className="text-right py-1.5 px-2 font-medium text-muted-foreground">Univ Win%</th>
                    <th className="text-right py-1.5 px-2 font-semibold">Mean Edge</th>
                    <th className="text-right py-1.5 px-2 font-semibold">Win% Edge</th>
                  </tr>
                </thead>
                <tbody>
                  {backtestResult.horizons.map((h: number) => {
                    const r = backtestResult.results[h];
                    const pct1 = (c: number) => `${(c * 100).toFixed(1)}%`;
                    const pct2 = (c: number) => `${(c * 100).toFixed(2)}%`;
                    const edgeColor = (c: number) => c > 0 ? "text-emerald-400" : c < 0 ? "text-rose-400" : "text-muted-foreground";
                    const label = h === 60 ? "3M" : h === 126 ? "6M" : h === 252 ? "12M" : `${h}d`;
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
                Returns are log returns. Win% = share of names with positive log return at horizon. Win% Edge in percentage points (pp). This is a single-period point estimate; cohort changes day-to-day. For a rolling out-of-sample backtest of the composite, use the Validate tab.
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Pairs-mode in-page detail — same chart stack (full indicator suite)
          as the other pair surfaces; "Open in Pairs" keeps the deep-dive. */}
      {rankMode === "pairs" && pairDetail && (
        <div className="fixed inset-0 z-50 bg-background flex flex-col" data-testid="rank-pair-detail">
          <div className="flex items-center gap-3 px-3 py-2 border-b border-border flex-shrink-0">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-[11px] gap-1"
              onClick={() => setPairDetail(null)}
              data-testid="rank-pair-detail-back"
            >
              <ChevronLeft className="w-3 h-3" /> Back
            </Button>
            <div className="text-sm font-bold font-mono text-purple-400">{pairDetail.a} / {pairDetail.b}</div>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px] gap-1"
              onClick={() => navigateToPairs(pairDetail.a, pairDetail.b)}
              title={`Open ${pairDetail.a} / ${pairDetail.b} in the Pairs deep-dive`}
              data-testid="rank-pair-detail-open-pairs"
            >
              <ExternalLink className="w-3 h-3" /> Open in Pairs
            </Button>
            <div className="flex items-center gap-2 ml-auto font-mono text-[10px]">
              {pairDetailData?.ratio.length ? (
                <span className="border border-border/30 rounded px-2 py-1">
                  <span className="text-muted-foreground">Ratio </span>
                  <span className="font-bold">{pairDetailData.ratio[pairDetailData.ratio.length - 1].value.toFixed(4)}</span>
                </span>
              ) : null}
              {pairDetailData?.lastZ != null && (
                <span className="border border-border/30 rounded px-2 py-1">
                  <span className="text-muted-foreground">Ratio Z </span>
                  <span className={`font-bold ${pairDetailData.lastZ >= 0 ? "text-red-400" : "text-emerald-400"}`}>
                    {pairDetailData.lastZ.toFixed(2)}
                  </span>
                </span>
              )}
            </div>
          </div>
          {pairDetailData && pairDetailData.ratio.length > 0 ? (
            <PairDetailCharts
              ratioSeries={pairDetailData.ratio}
              zScoreSeries={pairDetailData.z}
              ratioTitle={`Ratio: ${pairDetail.a} / ${pairDetail.b} — Price (${pairDetailData.ratio.length} pts)`}
              zScoreTitle="Ratio Z (expanding full-history window, sample σ — matches table)"
              indicatorsMap={pairDetailIndicators}
              onChangeIndicatorsMap={setPairDetailIndicators}
            />
          ) : (
            <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm">
              {pairDetailData ? "Insufficient overlapping history for this pair." : "Loading…"}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Need React import for fragments
import React from "react";
