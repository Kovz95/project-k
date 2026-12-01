import { useGridSplits } from "@/lib/useGridSplits";
import MetricPicker from "@/components/MetricPicker";
import { ChangeModeToggle } from "@/components/MetricChangeControl";
import { isDefaultMetricName, resolveDefaultMetricFor } from "@/lib/defaultEarningsMetric";
import { isPriceMetric, parseChangeParam, type ChangeMode } from "@shared/metricChange";
import { visibleLevelsOf } from "@/lib/classTaxonomy";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useResolvedTheme } from "@/lib/theme";
import { chartTheme, guardText } from "@/lib/chartTheme";
import { useWorkspaceTab, useWorkspaceSync } from "@/lib/workspaceContext";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { useSeasonalNow, SeasonalChip } from "@/lib/seasonalNow";
import { useValuationNow, useCrowdingNow, ValuationChip, CrowdingChip } from "@/lib/rowChips";
import { useEarningsNow, EarningsChip } from "@/lib/earningsNow";
import { getMetricSeries } from "@/lib/dataService";
import PairBacktestModal from "@/components/PairBacktestModal";
import { hrpCluster, closeVolOnBars } from "@/lib/hrp";
import { holidayCalendarFor } from "@shared/usMarketCalendar";
import { createSweepPool } from "@/lib/sweepPool";
import { PENDING_DISLOC_PRESET_KEY, PENDING_PAIR_TEMPLATE_KEY } from "@/components/CommandPalette";
import { metricUniverseFrom } from "@/lib/metricUniverse";
import { fetchMacroCatalog, resolveSeriesDataStatic } from "@/lib/macroStatic";
import { PairDetailCharts } from "@/components/pairs/PairDetailCharts";
import { fetchPairwiseCorrelation, fetchMatrixCorrelation } from "@/lib/correlationEngine";
import type { CorrFrequency, LegTransform } from "@/lib/correlationEngine";
import ChartPane, { withSubTransform } from "@/components/ChartPane";
import type { ActiveIndicators } from "@/components/ChartPane";
import { deleteIndicatorBadge, getInstances, setInstances } from "@/lib/indicatorInstances";
import IndicatorsPanel, { cloneIndicators } from "@/components/IndicatorsPanel";
import type { PaneInfo, PlottedSeries } from "@/pages/Dashboard";
import { FilterDropdown, TagFilterDropdowns, TagPills, emptyClassFilters, serializeClassFilters, deserializeClassFilters, type ClassFilters } from "@/components/ClassificationFilters";
import { activeFilterKeys, matchesFilterKeys, tagSearchText, useTagVersion } from "@/lib/tickerTags";
import { useGridProminence, useChartChrome, cycleLabelsMode, labelsModeLabel, labelsModeTitle, priceLinesModeLabel, priceLinesModeTitle, chromeModeName } from "@/lib/gridPref";
import { navigateToPairs } from "@/lib/navigateToPairs";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { useUniverse } from "@/lib/universeContext";
import { useUniverseSignature } from "@/lib/universeSignature";
import { runDriverScan, driverScanToCsv, SCAN_WINDOWS } from "@/lib/driverScan";
import { runDislocationScan, dislocationScanToCsv } from "@/lib/correlationDislocationScan";
import { DislocRankPanel } from "@/components/DislocRankPanel";
import { groupHistoryLabel, HISTORY_YEARS, runGroupDislocationScan, type GroupScanReport } from "@/lib/dislocGroupScan";
import { loadDislocDetail } from "@/lib/dislocDetail";
import { PagedRowsBar, usePagedRows } from "@/components/PagedRows";
import { AlertMeButton } from "@/components/AlertMeButton";
import { useUniversePin, isTemplateUniverse, makeTemplateUniverse, type TemplateUniverse, type PinMode } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { useAlertApply, peekAlertApply } from "@/lib/alerts";
const DISLOC_ALERT_KEY = "page:disloc";
import type { DislocationScanResult, DislocationRow, IdioRow, ScanTF, ScanMode } from "@/lib/correlationDislocationScan";
import GridProminenceToggle from "@/components/GridProminenceToggle";
import GridLayoutPicker, { parseGrid } from "@/components/GridLayoutPicker";
import type { GridLayout } from "@/components/GridLayoutPicker";
import { useBaskets, findBasketSync } from "@/lib/useBaskets";
import type { Basket } from "@/lib/useBaskets";
import { isAutoBasketId, groupAutoBaskets, AUTO_BASKET_GROUP_LABELS } from "@/lib/autoBaskets";
import { buildBasketOhlc, getBasketOhlc } from "@/lib/basketOhlc";
import type { IChartApi } from "lightweight-charts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Check,
  Search,
  Download,
  Filter,
  Grid3X3,
  TrendingUp,
  BarChart3,
  Activity,
  Layers,
  Maximize2,
  Minimize2,
  Loader2,
  Play,
  Pin,
  Radar,
  SlidersHorizontal,
  Star,
  X,
  Zap,
} from "lucide-react";
import ExportMenu from "@/components/ExportMenu";
import { useTableSort, SortHeader, type TableSort } from "@/lib/useTableSort";
import { filterLabelOf, headerOf, helpOf, type ColumnDef } from "@/lib/columns/types";
import { HintTh } from "@/components/ValidateTable";
import {
  DRIVER_COLUMNS, DRIVER_COL, IDIO_COLUMNS, IDIO_COL, DISLOC_PAIR_COLUMNS, DISLOC_PAIR_COL, TFDIV_COL, HRP_COLUMNS,
  DEFAULT_CORR_COL_CTX, type CorrColCtx,
} from "@/lib/correlationColumns";
import { useColumnFilters, type FilterColumn, type ColumnFilters, type ColumnFilterState } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { cn } from "@/lib/utils";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { fetchGroupMatrix, type GroupMatrixData } from "@/lib/correlationEngine";
import type { DataPoint } from "@/lib/macroStatic";
import { GroupMatrixView } from "@/components/GroupMatrixView";
import { lookbackStart } from "@/lib/macroSensEngine";
import { DEFAULT_REGRESSION, RegressionPanel, normalizeRegression, type RegressionCfg } from "@/components/RegressionPanel";
import { VirtualRows } from "@/components/VirtualRows";
import { useGroupScope } from "@/lib/useGroupScope";
import { hasScopeFilters, scopeLabel, type ScopeRow, type ScopeSource } from "@/lib/groupScope";
import { SourceToggle } from "@/components/SourceToggle";
import { GlobalNamePicker } from "@/components/GlobalNamePicker";
import { useGlobalUniverse } from "@/lib/globalUniverse";
import { CORR_PARTS, corrHint } from "@/lib/hints/correlation";
import { getHint, type Hint } from "@/lib/hints/types";

// ── Types ──
interface TickerMeta {
  ticker: string;
  name: string;
  subindustry: string;
}

interface MacroSeriesMeta {
  id: string;
  label: string;
  category: string;
  unit: string;
  freq?: string;
}

interface PairwiseResult {
  summary: {
    correlation: number;
    spearmanCorrelation: number;
    rSquared: number;
    beta: number;
    alpha: number;
    observations: number;
    mode: string;
    /** "sensitivity" mode only: unit of β (e.g. "% per +100bp"). */
    betaUnit?: string;
    skipped?: number;
    since?: string;
    autoCorrelationA: number;
    autoCorrelationB: number;
    effectiveN: number;
    tStat: number;
    pValue: number;
  };
  /** First `rolling` point whose whole window lies inside the statistics' sample (absent = all history). */
  rollingSampleFrom?: number;
  rolling: { time: string; value: number }[];
  rollingCI?: { time: string; upper: number; lower: number }[];
  rollingBeta?: { time: string; value: number }[];
  multiWindowRolling: Record<number, { time: string; value: number }[]>;
  crossCorrelation: { lag: number; value: number }[];
  acfA: { lag: number; value: number }[];
  acfB: { lag: number; value: number }[];
  pacfA?: { lag: number; value: number }[];
  pacfB?: { lag: number; value: number }[];
  scatter: { x: number; y: number; date: string }[];
  levelsA: { time: string; value: number }[];
  levelsB: { time: string; value: number }[];
  diagnostics?: {
    adfA?: { stat: number; pValue: number; lags: number; isStationary: boolean };
    adfB?: { stat: number; pValue: number; lags: number; isStationary: boolean };
    cointegration?: { stat: number; pValue: number; lags: number; isCointegrated: boolean } | null;
    fisherCI?: { lower: number; upper: number };
  };
  error?: string;
}

interface MatrixResult {
  labels: string[];
  matrix: number[][];
  pValues: number[][];
  observations: number;
  dateRange: { from: string; to: string };
  mode: string;
}

// Past this many series the labelled table stops being readable and the group
// view takes over. Nothing is dropped. Was: Max series in the universe matrix — mirrors Heatmap's MATRIX_CAP. The N×N
// table plus the O(n²) stat panels must stay bounded or the tab hard-locks.
const UNI_MATRIX_CAP = 80;

const BASKET_SPEC_PREFIX = "BASKET:";
const isBasketSpec = (spec: string) => spec.startsWith(BASKET_SPEC_PREFIX);
const basketSpecId = (spec: string) => spec.slice(BASKET_SPEC_PREFIX.length);

function formatSpec(spec: string): string {
  if (spec.startsWith("MACRO:")) return spec.replace("MACRO:", "");
  if (isBasketSpec(spec)) {
    const b = findBasketSync(basketSpecId(spec));
    return b ? `${b.name} (basket)` : spec;
  }
  return spec;
}

/** Chartable symbol for a "TICKER:metric" / BASKET:<id> spec (MACRO → null). */
function chartSymOfSpec(spec: string | undefined): { ticker: string; label?: string } | null {
  if (!spec || spec.startsWith("MACRO:")) return null;
  if (isBasketSpec(spec)) return { ticker: spec, label: findBasketSync(basketSpecId(spec))?.name };
  const ticker = spec.split(":")[0];
  if (!ticker || !/^[A-Za-z0-9.\-^=]{1,15}$/.test(ticker)) return null;
  return { ticker: ticker.toUpperCase() };
}

const COLORS = {
  primary: "#0ea5e9",
  secondary: "#f59e0b",
  positive: "#22c55e",
  negative: "#ef4444",
  purple: "#a855f7",
  cyan: "#06b6d4",
  pink: "#ec4899",
  teal: "#14b8a6",
};

const MULTI_WINDOW_COLORS: Record<number, string> = {
  30: "#ec4899",
  60: "#0ea5e9",
  120: "#22c55e",
  252: "#f59e0b",
};

const CHART_KEYS = ["levels", "rolling", "rollingBeta", "tfDivergence", "scatter", "crossCorr", "acfA", "acfB"] as const;
const CHART_LABELS: Record<string, string> = {
  levels: "Levels",
  rolling: "Rolling Corr",
  rollingBeta: "Rolling Beta",
  tfDivergence: "TF Divergence",
  scatter: "Scatter",
  crossCorr: "Cross-Corr",
  acfA: "ACF / PACF (A)",
  acfB: "ACF / PACF (B)",
};
const GRID_LAYOUTS: readonly GridLayout[] = ["1x1", "2x1", "1x2", "2x2", "3x2", "2x3", "3x3", "4x4"];

// Stable pane ids for the lightweight-charts panes (drive the indicators panel).
const LWC_PANE_IDS: Record<string, number> = { levels: 1, rolling: 2, rollingBeta: 3 };

const CUSTOM_WINDOW_COLOR = "#a855f7";
const windowColor = (w: number) => MULTI_WINDOW_COLORS[w] ?? CUSTOM_WINDOW_COLOR;

// Classification chip fields for the Charts-style ticker picker.
const CLASS_FIELDS = [
  { key: "economy", label: "Economy" },
  { key: "sector", label: "Sector" },
  { key: "subsector", label: "Subsector" },
  { key: "industryGroup", label: "Ind. Group" },
  { key: "industry", label: "Industry" },
  { key: "subindustry", label: "Subindustry" },
] as const;

const CORR_FREQS: { value: CorrFrequency; label: string }[] = [
  { value: "hourly", label: "1H" },
  { value: "daily", label: "D" },
  { value: "weekly", label: "W" },
  { value: "monthly", label: "M" },
  { value: "quarterly", label: "Q" },
];
const asCorrFreq = (v: unknown): CorrFrequency | undefined => CORR_FREQS.find((f) => f.value === v)?.value;

/** Sensitivity mode: how a leg's metric is measured, when chosen. Kept with the metric it was chosen
 *  for, so a new ticker keeps it and a new metric starts on its own default. */
interface LegChange { metric: string; mode: ChangeMode }
type LegChanges = { a?: LegChange; b?: LegChange };
/** The stock metric whose change can be measured either way; null for price, macro and basket legs,
 *  and for an indicator that replaces the metric's units. */
function changeableMetric(spec: string, t: LegTransform | null): string | null {
  if (!spec || /^(MACRO|BASKET):/i.test(spec)) return null;
  if (t && t.kind !== "sma" && t.kind !== "ema") return null;
  const m = spec.slice(spec.indexOf(":") + 1);
  return !spec.includes(":") || isPriceMetric(m) || ["open", "high", "low"].includes(m) ? null : m;
}
function legChangeMode(spec: string, t: LegTransform | null, c: LegChange | undefined): ChangeMode | undefined {
  return c && changeableMetric(spec, t) === c.metric ? c.mode : undefined;
}
function asLegChanges(v: any): LegChanges {
  const one = (x: any): LegChange | undefined => {
    const mode = parseChangeParam(x?.mode);
    return mode && typeof x?.metric === "string" ? { metric: x.metric, mode } : undefined;
  };
  const a = one(v?.a), b = one(v?.b);
  return { ...(a ? { a } : {}), ...(b ? { b } : {}) };
}

// Short tags for per-leg indicator transforms (RSI14(SPG:close) etc.)
const TRANSFORM_TAGS: Record<LegTransform["kind"], string> = {
  rsi: "RSI", sma: "SMA", ema: "EMA", roc: "ROC", zscore: "Z", vol: "VOL",
};
const TRANSFORM_KINDS: { value: LegTransform["kind"] | "none"; label: string; defaultPeriod: number }[] = [
  { value: "none", label: "None (raw series)", defaultPeriod: 14 },
  { value: "rsi", label: "RSI", defaultPeriod: 14 },
  { value: "sma", label: "SMA", defaultPeriod: 20 },
  { value: "ema", label: "EMA", defaultPeriod: 20 },
  { value: "roc", label: "ROC %", defaultPeriod: 20 },
  { value: "zscore", label: "Z-Score (rolling)", defaultPeriod: 60 },
  { value: "vol", label: "Realized Vol", defaultPeriod: 20 },
];

function legLabel(spec: string, t?: LegTransform | null): string {
  const base = formatSpec(spec);
  return t ? `${TRANSFORM_TAGS[t.kind]}${t.period}(${base})` : base;
}

// ── Pairwise templates: everything about the analysis EXCEPT the tickers ──
// (metrics per leg, transforms, lag, mode, frequency, windows, plots, layout,
// indicators). Applying keeps the current tickers and swaps the config in.
interface PairTemplate {
  id: string;
  name: string;
  metricA: string | null;   // stock metric for leg A; null when the leg was macro
  macroA: string | null;    // full MACRO: spec (used verbatim)
  metricB: string | null;
  macroB: string | null;
  transformA: LegTransform | null;
  transformB: LegTransform | null;
  corrMode: string;
  corrFreq: CorrFrequency;
  corrWindow: string;
  corrLag: string;
  visibleWindows: number[];
  customWindow: string;
  customWindowOn: boolean;
  visibleCorrCharts: string[];
  corrLayout: GridLayout;
  corrPanesVisible: number | "all";
  corrTimeRange: string;
  corrSample?: CorrSample;
  corrChange?: LegChanges;
  indicators: Record<number, ActiveIndicators>;
}

// Templates/presets are server-synced (shared across computers); localStorage
// is only the boot cache — see serverPrefs.ts.
const PAIR_TEMPLATES_KEY = "reit-viz:corr-pair-templates";
function loadPairTemplates(): PairTemplate[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PAIR_TEMPLATES_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}
function persistPairTemplates(list: PairTemplate[]): void {
  saveServerPref(PAIR_TEMPLATES_KEY, list);
}

// Named custom lists for the Matrix tab's Custom scope (server-synced).
interface MatrixList { id: string; name: string; specs: string[] }
const MATRIX_LISTS_KEY = "reit-viz:corr-matrix-lists";
function sanitizeMatrixLists(raw: any): MatrixList[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((l) => l && typeof l.id === "string" && typeof l.name === "string" && Array.isArray(l.specs))
    .map((l) => ({ id: l.id, name: l.name, specs: l.specs.filter((s: any) => typeof s === "string") }));
}
function loadMatrixLists(): MatrixList[] {
  try {
    return sanitizeMatrixLists(JSON.parse(localStorage.getItem(MATRIX_LISTS_KEY) || "[]"));
  } catch {
    return [];
  }
}

function sanitizeTransform(raw: any): LegTransform | null {
  if (!raw || typeof raw !== "object") return null;
  const kinds = ["rsi", "sma", "ema", "roc", "zscore", "vol"];
  if (!kinds.includes(raw.kind)) return null;
  const period = parseInt(raw.period);
  if (!Number.isFinite(period) || period < 2 || period > 500) return null;
  return { kind: raw.kind, period };
}

// ── Helpers ──

// DOM text colours: `rgb(var(--c-<family>-<shade>))` is the exact Tailwind hex on
// dark and the theme-remapped (readable 700 / slate-600) shade on light, with no
// re-render needed. Not for canvas or SVG presentation attributes.
const TW_SLATE_400 = "rgb(var(--c-slate-400))"; // #94a3b8 on dark
const TW_GREEN_300 = "rgb(var(--c-green-300))"; // #86efac on dark
const TW_RED_300 = "rgb(var(--c-red-300))"; // #fca5a5 on dark
const TW_FUCHSIA_400 = "rgb(var(--c-fuchsia-400))"; // #e879f9 on dark

function corrColor(val: number): string {
  if (val >= 0.7) return "#22c55e";
  if (val >= 0.3) return TW_GREEN_300;
  if (val >= -0.3) return TW_SLATE_400;
  if (val >= -0.7) return TW_RED_300;
  return "#ef4444";
}

function corrBgColor(val: number): string {
  const absVal = Math.abs(val);
  if (val > 0) return `rgba(34, 197, 94, ${absVal * 0.4})`;
  if (val < 0) return `rgba(239, 68, 68, ${absVal * 0.4})`;
  return "transparent";
}

/** Heatmap cell style: a real diverging gradient — saturation ramps hard with
 *  |ρ| (power curve so mid correlations already read), text flips to white on
 *  strong cells so nothing washes out. */
function heatCellStyle(val: number): { backgroundColor: string; color: string; fontWeight?: number } {
  const a = Math.min(1, 0.06 + Math.pow(Math.abs(val), 1.35) * 0.92);
  const backgroundColor = val >= 0
    ? `rgba(22, 163, 74, ${a})`
    : `rgba(220, 38, 38, ${a})`;
  // --ink: exactly white on dark; slate-900 on light, where a tinted cell over white
  // stays light enough that white text would wash out.
  if (a > 0.45) return { backgroundColor, color: "rgb(var(--ink))", fontWeight: 700 };
  return { backgroundColor, color: corrColor(val) };
}

// ── Driver scan helpers ──
function driverCorrColor(v: number): string {
  if (v >= 0.7) return "#22c55e";
  if (v >= 0.5) return TW_GREEN_300;
  if (v >= 0.3) return "#f59e0b";
  if (v >= 0.15) return TW_SLATE_400;
  return "#475569";
}

function pValColor(p: number): string {
  if (p < 0.01) return "#22c55e";
  if (p < 0.05) return TW_GREEN_300;
  if (p < 0.1) return "#f59e0b";
  return "#ef4444";
}

function fmtSigned(v: number): string {
  return (v >= 0 ? "+" : "") + v.toFixed(3);
}

function fmtPval(p: number): string {
  return p < 0.001 ? "<0.001" : p.toFixed(3);
}

// ── Driver scan sparkline ──
function Sparkline({ values }: { values: number[] }) {
  if (!values || values.length === 0) {
    return <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>;
  }
  const max = Math.max(...values, 0.01);
  const points = values.map((v, i) => {
    const x = (i / (values.length - 1 || 1)) * 56 + 2;
    const y = 18 - (v / max) * 16;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg width={60} height={20} className="inline-block align-middle">
      <polyline points={points.join(" ")} fill="none" stroke="#0ea5e9" strokeWidth="1.2" />
      {values.map((v, i) => {
        const x = (i / (values.length - 1 || 1)) * 56 + 2;
        const y = 18 - (v / max) * 16;
        return <circle key={i} cx={x} cy={y} r="1.5" style={{ fill: driverCorrColor(v) }} />;
      })}
    </svg>
  );
}

// ── Driver scan progress bar ──
function ScanProgress({ done, total, phase }: { done: number; total: number; phase: string }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[10px] font-mono text-muted-foreground">
        <span>{phase === "load" ? "Loading factor data" : phase === "baskets" ? "Loading basket aggregates" : "Scanning factors"}: {done} / {total}</span>
        <span>{pct}%</span>
      </div>
      <div className="h-1.5 bg-border/40 rounded-full overflow-hidden">
        <div className="h-full bg-primary transition-all duration-200 rounded-full" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

// Per-column header filters for the driver-scan table (keys = sort keys).
// Labels come from lib/correlationColumns.ts so filter chips match the headers.
const dl = (k: string) => filterLabelOf(DRIVER_COL[k], undefined);
const DRIVER_FILTER_COLUMNS: FilterColumn<any>[] = [
  { key: "label", type: "text", label: dl("label"), get: (r) => r.label },
  { key: "category", type: "cat", label: dl("category"), get: (r) => r.category },
  { key: "bestAbsCorr", type: "num", label: dl("bestAbsCorr"), get: (r) => r.bestAbsCorr },
  { key: "spearman", type: "num", label: dl("spearman"), get: (r) => r.spearman },
  { key: "bestWindow", type: "num", label: dl("bestWindow"), get: (r) => r.bestWindow },
  { key: "bestLag", type: "num", label: dl("bestLag"), get: (r) => r.bestLag },
  { key: "stability", type: "num", label: dl("stability"), get: (r) => r.stability },
  { key: "pVal", type: "num", label: dl("pVal"), get: (r) => r.pVal },
];
/** camelCase catalog key → the kebab suffix of the existing header testids. */
const kebabKey = (k: string) => k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
/** Driver-scan <th>: header text + hover from the catalog; testid `driver-col-<kebab key>`. */
const driverTh = (key: string, sort: TableSort<any>, cf: ColumnFilters<any>, rows: any[], thCls: string) => {
  const def = DRIVER_COL[key];
  return (
    <th key={key} className={thCls} data-testid={`driver-col-${kebabKey(key)}`}>
      <SortHeader label={headerOf(def, undefined)} columnKey={key} sort={sort} hint={helpOf(def, undefined)} hintId={`driver-col-${kebabKey(key)}`} filter={<ColumnFilterButton cf={cf} columnKey={key} rows={rows} />} />
    </th>
  );
};

// ── Driver scan results table ──
function DriverScanResults({
  rows,
  ticker,
  showAll,
  onShowAll,
  onPin,
  cf,
}: {
  rows: any[];
  ticker: string;
  showAll: boolean;
  onShowAll: () => void;
  onPin?: (row: any) => void;
  /** Column filters (owned by DriverScanPanel so its CSV export honours them). */
  cf: ColumnFilters<any>;
}) {
  // Click-to-sort; "" keeps the incoming rank order until a header is clicked.
  const sort = useTableSort<any>("", "desc", "desc", "correlation-drivers");
  // Column filters apply before sort and before the top-30 cap.
  const filteredRows = useMemo(() => cf.apply(rows), [cf.apply, rows]);
  const sortedRows = sort.apply(filteredRows, (r, key) => {
    switch (key) {
      case "label": return r.label;
      case "category": return r.category;
      case "bestAbsCorr": return r.bestAbsCorr;
      case "spearman": return r.spearman;
      case "bestWindow": return r.bestWindow;
      case "bestLag": return r.bestLag;
      case "stability": return r.stability;
      case "pVal": return r.pVal;
      default: return null;
    }
  });
  const display = showAll ? sortedRows : sortedRows.slice(0, 30);
  const thCls = "px-2 py-1.5 text-left align-bottom text-[9px] uppercase tracking-wider text-muted-foreground font-semibold bg-card/50";
  return (
    <div data-testid="driver-scan-results" className="overflow-auto max-h-[70vh]" data-scroll-table="">
      <ColumnFilterBar cf={cf} shown={filteredRows.length} total={rows.length} className="px-2 py-1" />
      <table className="text-[11px] font-mono w-full border-collapse">
        <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
          <tr className="border-b border-border/40">
            <th className={thCls}>#</th>
            {DRIVER_COLUMNS.map((d) => driverTh(d.key, sort, cf, rows, thCls))}
            <th className={thCls}>Sparkline</th>
            <th className={thCls}>Action</th>
          </tr>
        </thead>
        <tbody>
          {display.map((r, i) => (
            <tr key={r.spec} className="border-b border-border/20 hover:bg-accent/20 transition-colors" data-testid={`driver-row-${i}`}>
              <td className="px-2 py-1 text-muted-foreground dark:text-muted-foreground/85">{r.rank}</td>
              <td className="px-2 py-1 max-w-[200px]">
                <span className="truncate block" title={r.label}>{r.label}</span>
                <span className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 block truncate" title={r.spec}>{r.spec}</span>
              </td>
              <td className="px-2 py-1 text-muted-foreground whitespace-nowrap">
                <span className="text-[9px]">{r.category}</span>
              </td>
              <td className="px-2 py-1 font-bold whitespace-nowrap" style={{ color: guardText(driverCorrColor(r.bestAbsCorr)) }}>
                {r.bestAbsCorr.toFixed(3)}
                <span className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 ml-0.5">({fmtSigned(r.bestCorr)})</span>
              </td>
              <td className="px-2 py-1 whitespace-nowrap" style={{ color: guardText(driverCorrColor(Math.abs(r.spearman))) }}>
                {fmtSigned(r.spearman)}
              </td>
              <td className="px-2 py-1 whitespace-nowrap text-muted-foreground">{r.bestWindow}d</td>
              <td className="px-2 py-1 whitespace-nowrap text-muted-foreground">
                {r.bestLag === 0 ? "0" : r.bestLag > 0 ? `+${r.bestLag}d` : `${r.bestLag}d`}
              </td>
              <td className="px-2 py-1 whitespace-nowrap" style={{ color: guardText(driverCorrColor(r.stability)) }}>{r.stability.toFixed(3)}</td>
              <td className="px-2 py-1 whitespace-nowrap" style={{ color: guardText(pValColor(r.pVal)) }}>{fmtPval(r.pVal)}</td>
              <td className="px-2 py-1"><Sparkline values={r.windowCorrs} /></td>
              <td className="px-2 py-1">
                <Hinted id="driver-pin"><button
                  data-testid={`driver-pin-${i}`}
                  className="flex items-center gap-1 px-1.5 py-0.5 text-[9px] border border-border/40 rounded hover:bg-primary/20 hover:border-primary/50 transition-colors text-muted-foreground hover:text-primary"
                  onClick={() => onPin?.(r)}
                >
                  <Pin className="w-2.5 h-2.5" />Pin
                </button></Hinted>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!showAll && filteredRows.length > 30 && (
        <div className="py-2 text-center">
          <Hinted id="driver-show-all"><button className="text-[10px] text-muted-foreground hover:text-foreground underline" onClick={onShowAll} data-testid="driver-show-all">
            Show all {filteredRows.length} factors
          </button></Hinted>
        </div>
      )}
      {showAll && filteredRows.length > 30 && (
        <div className="py-2 text-center">
          <Hinted id="driver-show-all"><button className="text-[10px] text-muted-foreground hover:text-foreground underline" onClick={onShowAll} data-testid="driver-show-all">
            Show top 30 only
          </button></Hinted>
        </div>
      )}
    </div>
  );
}

// ── Driver scan panel (main area) ──
function DriverScanPanel({ tickers, onPin }: { tickers: TickerMeta[]; onPin?: (specA: string, specB: string, window: number) => void }) {
  const { baskets } = useBaskets();
  const [targetSource, setTargetSource] = useState<"stock" | "basket">("stock");
  const [basketId, setBasketId] = useState("");
  const [ticker, setTicker] = useState("SPG");
  const [targetMode, setTargetMode] = useState("1d");
  const [includeMacro, setIncludeMacro] = useState(true);
  const [includeBaskets, setIncludeBaskets] = useState(false);
  const [minObs, setMinObs] = useState(60);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; phase: string } | null>(null);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const driverCf = useColumnFilters(DRIVER_FILTER_COLUMNS, { persistKey: "corr-drivers" });
  const abortRef = useRef<AbortController | null>(null);

  const isBasketTarget = targetSource === "basket";
  const targetBasket = isBasketTarget ? baskets.find((b) => b.id === basketId) ?? null : null;

  const runScan = useCallback(async () => {
    if (scanning) {
      abortRef.current?.abort();
      setScanning(false);
      return;
    }
    if (isBasketTarget ? !targetBasket : !ticker) return;
    setScanning(true);
    setError(null);
    setResult(null);
    setProgress(null);
    setShowAll(false);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      // Basket target: aggregate close as the target series. Fund factors key
      // off a single ticker's workbook metrics, so they're skipped for baskets.
      const loadBasketSeries = async (b: Basket) => {
        const ohlc = await getBasketOhlc(buildBasketOhlc(b.tickers, b, { weighting: b.weighting, rebalance: b.rebalance }));
        if (!ohlc || !ohlc.dates || ohlc.dates.length === 0) return null;
        return ohlc.dates
          .map((d, i) => ({ time: d, value: ohlc.closes[i] }))
          .filter((p) => Number.isFinite(p.value));
      };
      let priceOverride: { time: string; value: number }[] | undefined;
      if (isBasketTarget) {
        if (targetBasket!.tickers.length === 0) throw new Error(`Basket "${targetBasket!.name}" is empty.`);
        priceOverride = (await loadBasketSeries(targetBasket!)) ?? undefined;
        if (!priceOverride) throw new Error(`No data for basket "${targetBasket!.name}".`);
      }
      // Basket factors: every saved + auto basket's aggregate close as a
      // candidate driver (the target basket itself is excluded).
      const extraFactors: { spec: string; label: string; category: string; data: { time: string; value: number }[] }[] = [];
      if (includeBaskets) {
        const candidates = baskets.filter((b) => b.tickers.length > 0 && !(isBasketTarget && b.id === targetBasket!.id));
        let loaded = 0;
        const chunk = 6;
        for (let i = 0; i < candidates.length; i += chunk) {
          if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
          const batch = candidates.slice(i, i + chunk);
          const series = await Promise.all(batch.map((b) => loadBasketSeries(b).catch(() => null)));
          batch.forEach((b, j) => {
            if (series[j]) extraFactors.push({ spec: `${BASKET_SPEC_PREFIX}${b.id}`, label: b.name, category: "Basket", data: series[j]! });
          });
          loaded = Math.min(i + chunk, candidates.length);
          setProgress({ done: loaded, total: candidates.length, phase: "baskets" });
        }
      }
      const res = await runDriverScan({
        ticker: isBasketTarget ? `${BASKET_SPEC_PREFIX}${targetBasket!.id}` : ticker,
        targetMode,
        includeMacro,
        minObs,
        signal: controller.signal,
        priceOverride,
        extraFactors,
        onProgress: (done: number, total: number, phase: string) => {
          setProgress({ done, total, phase });
        },
      });
      setResult(res);
    } catch (e: any) {
      if (e?.name !== "AbortError") setError(e?.message || "Scan failed");
    } finally {
      setScanning(false);
      setProgress(null);
      abortRef.current = null;
    }
  }, [ticker, targetMode, includeMacro, minObs, scanning, isBasketTarget, targetBasket, includeBaskets, baskets]);

  const exportCSV = useCallback(() => {
    if (!result) return;
    const csv = driverScanToCsv({ ...result, rows: driverCf.apply(result.rows ?? []) });
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `driver_scan_${formatSpec(result.ticker).replace(/[^\w.-]+/g, "_")}_${result.targetMode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [result, driverCf.apply]);

  const handlePin = useCallback((row: any) => {
    const spec: string = row.spec;
    const targetSpec = isBasketTarget && targetBasket ? `${BASKET_SPEC_PREFIX}${targetBasket.id}` : `${ticker}:close`;
    onPin?.(targetSpec, spec, row.bestWindow);
  }, [ticker, onPin, isBasketTarget, targetBasket]);

  const targetModes = [
    { value: "price", label: "Price" },
    { value: "1d", label: "1d Ret" },
    { value: "5d", label: "5d Ret" },
    { value: "21d", label: "21d Ret" },
    { value: "63d", label: "63d Ret" },
  ];

  useMemo(() => tickers.find(t => t.ticker === ticker), [tickers, ticker]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex-shrink-0 border-b border-border/40 px-3 py-2 bg-card/30 flex flex-wrap items-end gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5">
            <div className="text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">{isBasketTarget ? "Basket" : "Ticker"}</div>
            <div className="flex gap-0.5">
              <Hinted id="driver-source-stock"><button
                onClick={() => setTargetSource("stock")}
                className={`px-1 py-0 text-[9px] font-mono rounded border transition-colors ${!isBasketTarget ? "bg-primary/20 border-primary/50 text-primary" : "border-border/40 text-muted-foreground dark:text-muted-foreground/90 hover:bg-accent"}`}
                data-testid="driver-source-stock"
              >
                Stock
              </button></Hinted>
              <Hinted id="driver-source-basket"><button
                onClick={() => setTargetSource("basket")}
                className={`px-1 py-0 text-[9px] font-mono rounded border transition-colors ${isBasketTarget ? "bg-amber-500/20 border-amber-500/50 text-amber-300" : "border-border/40 text-muted-foreground dark:text-muted-foreground/90 hover:bg-accent"}`}
                data-testid="driver-source-basket"
              >
                Basket
              </button></Hinted>
            </div>
          </div>
          {/* Charts-carousel-style picker (classification chips + search + custom entry) */}
          <div className="w-[170px]">
            {isBasketTarget ? (
              <BasketSelect
                baskets={baskets}
                value={basketId}
                onChange={setBasketId}
                testId="driver-basket-selector"
              />
            ) : (
              <TickerClassSelect
                value={ticker}
                onChange={setTicker}
                tickers={tickers}
                testId="driver-ticker-selector"
              />
            )}
          </div>
        </div>

        <div className="space-y-0.5">
          <div className="flex items-center gap-1 text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">Target<HintExplainer id="driver-target-mode" /></div>
          <div className="flex gap-0.5">
            {targetModes.map(t => (
              <Hinted key={t.value} id={`driver-target-mode-${t.value}`}><button
                data-testid={`driver-target-mode-${t.value}`}
                onClick={() => setTargetMode(t.value)}
                className={`px-2 py-1 text-[10px] font-mono rounded border transition-colors ${targetMode === t.value ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent hover:text-foreground"}`}
              >
                {t.label}
              </button></Hinted>
            ))}
          </div>
        </div>

        <div className="space-y-0.5">
          <div className="text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">Include</div>
          <div className="flex gap-1">
            <Hinted id="driver-include-macro"><button
              onClick={() => setIncludeMacro(v => !v)}
              className={`px-2 py-1 text-[10px] font-mono rounded border transition-colors ${includeMacro ? "bg-sky-500/20 border-sky-500/50 text-sky-300" : "border-border/40 text-muted-foreground dark:text-muted-foreground/90 hover:bg-accent"}`}
              data-testid="driver-include-macro"
            >
              Macro
            </button></Hinted>
            <Hinted id="driver-include-baskets"><button
              onClick={() => setIncludeBaskets(v => !v)}
              className={`px-2 py-1 text-[10px] font-mono rounded border transition-colors ${includeBaskets ? "bg-amber-500/20 border-amber-500/50 text-amber-300" : "border-border/40 text-muted-foreground dark:text-muted-foreground/90 hover:bg-accent"}`}
              data-testid="driver-include-baskets"
            >
              Baskets
            </button></Hinted>
          </div>
        </div>

        <div className="space-y-0.5">
          <div className="text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">Min Obs</div>
          <Hinted id="driver-min-obs"><Input
            type="number"
            min={10}
            max={500}
            value={minObs}
            onChange={e => setMinObs(Math.max(10, parseInt(e.target.value) || 60))}
            className="h-7 w-[70px] text-[11px] font-mono px-2"
            data-testid="driver-min-obs"
          /></Hinted>
        </div>

        <div className="flex gap-2 items-end">
          <Hinted id="run-driver-scan"><Button size="sm" className="h-7 text-[11px] gap-1.5" onClick={runScan} data-testid="run-driver-scan" disabled={isBasketTarget ? !targetBasket : !ticker}>
            {scanning ? (
              <><X className="w-3 h-3" /> Cancel</>
            ) : (
              <><Play className="w-3 h-3" /> Run Driver Scan</>
            )}
          </Button></Hinted>
          {result && (
            <Hinted id="driver-export-csv"><Button variant="outline" size="sm" className="h-7 text-[11px] gap-1.5" onClick={exportCSV} data-testid="driver-export-csv">
              <Download className="w-3 h-3" /> Export CSV
            </Button></Hinted>
          )}
        </div>

        {result && !scanning && (
          <div className="text-[10px] text-muted-foreground font-mono ml-auto">
            {result.rows.length} factors found · {result.totalFactors} scanned · {result.durationMs}ms
          </div>
        )}
      </div>

      <div className="flex-1 overflow-auto p-3 space-y-3 min-h-0">
        {scanning && progress && <ScanProgress done={progress.done} total={progress.total} phase={progress.phase} />}
        {scanning && !progress && (
          <div className="text-[11px] text-muted-foreground font-mono animate-pulse">Initializing scan for {isBasketTarget ? targetBasket?.name ?? "basket" : ticker}…</div>
        )}
        {error && (
          <div className="border border-red-500/40 bg-red-500/10 rounded px-3 py-2 text-[11px] text-red-400">{error}</div>
        )}
        {!scanning && !result && !error && (
          <div className="flex flex-col items-center justify-center h-48 gap-2 text-center text-muted-foreground">
            <div className="text-[13px] font-semibold">Auto Driver Scan</div>
            <div className="text-[11px] max-w-xs">
              Pick a ticker, select a target (price level or N-day return), and click "Run Driver Scan" to discover which macro series are most correlated with the stock — optimized over lookback window and lead/lag.
            </div>
          </div>
        )}
        {result && !scanning && (
          <div className="space-y-2">
            <div className="flex items-center gap-3 text-[9px] text-muted-foreground font-mono">
              <span className="font-semibold">Sparkline windows:</span>
              {SCAN_WINDOWS.map((wd: number, i: number) => (
                <span key={wd}>
                  <span className="inline-block w-2 h-2 rounded-full mr-0.5 bg-sky-400/60" />
                  {wd}d {i < SCAN_WINDOWS.length - 1 ? "·" : ""}
                </span>
              ))}
              <span className="ml-auto">Lag: positive = factor leads stock; negative = stock leads factor</span>
            </div>
            <DriverScanResults
              rows={result.rows}
              ticker={result.ticker}
              showAll={showAll}
              onShowAll={() => setShowAll(v => !v)}
              onPin={handlePin}
              cf={driverCf}
            />
          </div>
        )}
      </div>
    </div>
  );
}

// ── Cross-timeframe dislocation scanner panel ──
const TF_SHORT: Record<ScanTF, string> = { hourly: "1H", daily: "D", weekly: "W" };

function zColor(z: number): string {
  if (Math.abs(z) >= 2) return "#ef4444";
  if (Math.abs(z) >= 1.5) return "#f59e0b";
  if (Math.abs(z) >= 0.75) return "#eab308";
  return TW_SLATE_400;
}

// ── Disloc scan presets: named snapshots of the scanner configuration ──
interface DislocPreset {
  id: string;
  name: string;
  mode: ScanMode;
  /** Base timeframe of breakdown / spread-z / recoupling (absent = daily). */
  baseTf?: "daily" | "weekly";
  scope: "universe" | "basket";
  basketId: string;
  window_: string;
  zTh: string;
  anchorTh: string;
  minBase: string;
  clsFilters: Record<string, string[]>;
  nations: string[];
  exchanges: string[];
  /** Group scope. Older presets have none: workbook, no typed names. */
  source?: "workbook" | "global";
  manual?: string[];
  limit?: number | null;
  /** Column-header filters on the results tables (named presets only). */
  colFilters?: ColumnFilterState;
  idioColFilters?: ColumnFilterState;
  /** Exact names the scan ran on when saved (lib/universePin); absent on older presets. */
  universe?: TemplateUniverse;
}
/** Scans up to this many pairs may run on the page. It's where the scan used to stop. */
const MAIN_THREAD_SCAN_PAIRS = 8000;
type ScanName = { ticker: string; subindustry?: string; inWorkbook: boolean };
const DISLOC_PRESETS_KEY = "reit-viz:disloc-scan-presets";
const DISLOC_LAST_KEY = "reit-viz:disloc-last-config";
function loadDislocPresets(): DislocPreset[] {
  try {
    const raw = JSON.parse(localStorage.getItem(DISLOC_PRESETS_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}
function persistDislocPresets(list: DislocPreset[]): void {
  saveServerPref(DISLOC_PRESETS_KEY, list);
}
function loadDislocLast(): Partial<DislocPreset> | null {
  try { return JSON.parse(localStorage.getItem(DISLOC_LAST_KEY) || "null"); } catch { return null; }
}

const SCAN_MODES: { value: ScanMode; label: string; title: string }[] = [
  { value: "crossTF", label: "Cross-TF", title: "One timeframe broken while another stays in line (1H/D/W)" },
  { value: "breakdown", label: "Breakdown", title: "Typically-correlated pairs whose daily correlation collapsed and is still falling" },
  { value: "spreadZ", label: "Spread-Z", title: "Correlation intact but the price spread is stretched — gated on the spread being statistically mean-reverting" },
  { value: "recoupling", label: "Recoupling", title: "Broken pairs whose correlation is healing (ρ z still low, Δρ turning up) — reconvergence entry timing" },
  { value: "idio", label: "Idio", title: "Single names decoupling from their subindustry peers — LONG/SHORT candidates by relative return" },
];

// Per-column header filters for the dislocation tables (keys = sort keys).
// Two-number cells ("ρ · z", "A · B") filter on the value the column SORTS by.
const DISLOC_KIND_LABEL: Record<string, string> = {
  decorrelated: "DECOR", hypercorrelated: "HYPER", stretched: "STRETCH", recoupling: "RECOUPLE",
};
// Labels come from lib/correlationColumns.ts (live scan window) so chips match the headers.
const dislocIdioFilterColumns = (c: CorrColCtx): FilterColumn<IdioRow>[] => {
  const l = (k: string) => filterLabelOf(IDIO_COL[k], c);
  return [
    { key: "ticker", type: "text", label: l("ticker"), get: (r) => r.ticker },
    { key: "group", type: "cat", label: l("group"), get: (r) => r.group },
    { key: "peers", type: "num", label: l("peers"), get: (r) => r.peers },
    { key: "histAvgCorr", type: "num", label: l("histAvgCorr"), get: (r) => r.histAvgCorr },
    { key: "curAvgCorr", type: "num", label: l("curAvgCorr"), get: (r) => r.curAvgCorr },
    { key: "z", type: "num", label: l("z"), get: (r) => r.z },
    { key: "relRet", type: "num", label: l("relRet"), get: (r) => (Number.isFinite(r.relRet) ? r.relRet * 100 : null) },
    { key: "side", type: "cat", label: l("side"), get: (r) => r.side },
  ];
};
const dislocPairFilterColumns = (c: CorrColCtx): FilterColumn<DislocationRow>[] => {
  const l = (k: string) => filterLabelOf(DISLOC_PAIR_COL[k], c);
  return [
    { key: "pair", type: "text", label: l("pair"), get: (r) => `${r.a}/${r.b}` },
    { key: "histCorr", type: "num", label: l("histCorr"), get: (r) => r.histCorr },
    { key: "hZ", type: "num", label: l("hZ"), get: (r) => r.tf.hourly?.z ?? null },
    { key: "dZ", type: "num", label: l("dZ"), get: (r) => r.tf.daily?.z ?? null },
    { key: "wZ", type: "num", label: l("wZ"), get: (r) => r.tf.weekly?.z ?? null },
    { key: "zGap", type: "num", label: l("zGap"), get: (r) => r.zGap },
    { key: "corrDelta", type: "num", label: l("corrDelta"), get: (r) => r.corrDelta ?? null },
    { key: "spreadZ", type: "num", label: l("spreadZ"), get: (r) => r.spreadZ ?? null },
    { key: "mrHl", type: "num", label: l("mrHl"), get: (r) => (r.spreadMR ? (r.spreadHalfLife ?? null) : null) },
    { key: "legZ", type: "num", label: l("legZ"), get: (r) => (r.legZA == null && r.legZB == null ? null : Math.max(Math.abs(r.legZA ?? 0), Math.abs(r.legZB ?? 0))) },
    { key: "kind", type: "cat", label: l("kind"), get: (r) => DISLOC_KIND_LABEL[r.kind] ?? r.kind },
    { key: "spreadRet", type: "num", label: l("spreadRet"), get: (r) => (Number.isFinite(r.spreadRet) ? r.spreadRet * 100 : null) },
    { key: "suggestion", type: "text", label: l("suggestion"), get: (r) => r.suggestion },
  ];
};
/** Dislocation <th> (sortable, filterable) from a catalog entry; testid `${prefix}-<kebab key>`. */
function dislocTh<R>(prefix: "disloc-idio-col" | "disloc-col", def: ColumnDef<CorrColCtx>, ctx: CorrColCtx, sort: TableSort<any>, cf: ColumnFilters<R>, rows: R[], thCls: string, extra?: React.ReactNode) {
  const sh = (
    <SortHeader label={headerOf(def, ctx)} columnKey={def.key} sort={sort} hint={helpOf(def, ctx)}
      hintId={prefix === "disloc-col" ? `disloc-col-${kebabKey(def.key)}` : `disloc-idio-col-${kebabKey(def.key)}`}
      filter={<ColumnFilterButton cf={cf} columnKey={def.key} rows={rows} />} />
  );
  const body = extra ? <span className="inline-flex items-center gap-1">{sh}{extra}</span> : sh;
  // Testids written as plain template literals so scripts/test-hints.ts sees their bases.
  return prefix === "disloc-col"
    ? <th key={def.key} className={thCls} data-testid={`disloc-col-${kebabKey(def.key)}`}>{body}</th>
    : <th key={def.key} className={thCls} data-testid={`disloc-idio-col-${kebabKey(def.key)}`}>{body}</th>;
}

// DislocationScanPanel ↔ page sync of the in-page pair-detail indicator picks
// (localStorage "reit-viz:disloc-indicators") for workspace save/restore.
const DISLOC_INDICATORS_CHANGED_EVENT = "reit-viz-disloc-indicators-changed";
const DISLOC_INDICATORS_APPLY_EVENT = "reit-viz-disloc-indicators-apply";
function readDislocIndicators(): Record<string, ActiveIndicators> {
  try {
    const raw = localStorage.getItem("reit-viz:disloc-indicators");
    if (raw) {
      const v = JSON.parse(raw);
      if (v && typeof v === "object" && !Array.isArray(v)) return v;
    }
  } catch {}
  return {};
}

function DislocationScanPanel({
  universeMeta,
  allMeta,
  baskets,
  onPin,
}: {
  universeMeta: ScopeRow[];
  allMeta: { ticker: string; subindustry?: string }[];
  baskets: Basket[];
  /** `window` and `sample`: the scan's rolling window and how much history it read, so the Pairwise numbers match the flagged row. */
  onPin: (a: string, b: string, window?: number, sample?: CorrSample) => void;
}) {
  // Restore the last-used configuration — scan setups shouldn't evaporate on navigation.
  const last = useMemo(() => loadDislocLast(), []);
  const [scope, setScope] = useState<"universe" | "basket">(last?.scope === "basket" ? "basket" : "universe");
  const [basketId, setBasketId] = useState(typeof last?.basketId === "string" ? last.basketId : "");
  const [mode, setMode] = useState<ScanMode>(
    ["crossTF", "breakdown", "spreadZ", "recoupling", "idio"].includes(last?.mode as string) ? (last!.mode as ScanMode) : "crossTF"
  );
  const [window_, setWindow_] = useState(typeof last?.window_ === "string" ? last.window_ : "60");
  const [dislocBase, setDislocBase] = useState<"daily" | "weekly">(last?.baseTf === "weekly" ? "weekly" : "daily");
  /** Weekly base applies to the single-timeframe pair modes only. */
  const baseApplies = mode === "breakdown" || mode === "spreadZ" || mode === "recoupling";
  const effBase: "daily" | "weekly" = baseApplies ? dislocBase : "daily";
  // Pin carries the scan's window (it used to open Pairwise on whatever window was set there).
  // A group run reads its Yahoo names over the last 10 years; workbook pairs use all history.
  const runBars = useRef<ReadonlySet<string> | null>(null);
  const pinPair = useCallback((a: string, b: string) => onPin(a, b, Math.max(20, Math.min(500, parseInt(window_) || 60)), runBars.current?.has(a) || runBars.current?.has(b) ? `${HISTORY_YEARS}y` as CorrSample : "all"), [onPin, window_]);
  const [zTh, setZTh] = useState(typeof last?.zTh === "string" ? last.zTh : "1.5");
  const [anchorTh, setAnchorTh] = useState(typeof last?.anchorTh === "string" ? last.anchorTh : "0.75");
  const [minBase, setMinBase] = useState(typeof last?.minBase === "string" ? last.minBase : "0.3");
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; phase: string } | null>(null);
  const [result, setResult] = useState<(DislocationScanResult & { report?: GroupScanReport }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  // Header / filter labels name the window the shown result was scanned with.
  // Headers follow the base the shown rows were scanned on.
  const [resultBase, setResultBase] = useState<"daily" | "weekly">("daily");
  const colCtx = useMemo<CorrColCtx>(() => ({ window: result?.window ?? (parseInt(window_) || DEFAULT_CORR_COL_CTX.window), baseTf: resultBase }), [result?.window, window_, resultBase]);
  const idioFilterCols = useMemo(() => dislocIdioFilterColumns(colCtx), [colCtx]);
  const pairFilterCols = useMemo(() => dislocPairFilterColumns(colCtx), [colCtx]);
  const idioCf = useColumnFilters(idioFilterCols, { persistKey: "corr-disloc-names" });
  const pairCf = useColumnFilters(pairFilterCols, { persistKey: "corr-disloc-pairs" });
  const abortRef = useRef<AbortController | null>(null);

  // In-page pair detail (chart button on a row): ratio + expanding log-spread z
  // (matches the row's Spread z) with the full indicator suite.
  const [dislocDetail, setDislocDetail] = useState<DislocationRow | null>(null);
  const [dislocIndicators, setDislocIndicators] = useState<Record<string, ActiveIndicators>>(() => {
    try {
      const raw = localStorage.getItem("reit-viz:disloc-indicators");
      if (raw) return JSON.parse(raw);
    } catch {}
    return {};
  });
  useEffect(() => {
    try { localStorage.setItem("reit-viz:disloc-indicators", JSON.stringify(dislocIndicators)); } catch {}
    // Page-level mirror for the workspace snapshot (this panel may be unmounted).
    window.dispatchEvent(new CustomEvent(DISLOC_INDICATORS_CHANGED_EVENT, { detail: dislocIndicators }));
  }, [dislocIndicators]);
  // Workspace restore pushes saved indicator picks in.
  useEffect(() => {
    const onApply = (e: Event) => {
      const v = (e as CustomEvent).detail;
      if (v && typeof v === "object" && !Array.isArray(v)) setDislocIndicators(v);
    };
    window.addEventListener(DISLOC_INDICATORS_APPLY_EVENT, onApply);
    return () => window.removeEventListener(DISLOC_INDICATORS_APPLY_EVENT, onApply);
  }, []);

  // The legs, join and points of the run that flagged the row, so the z is the row's Spread z.
  const detailRun = result?.report ? { since: result.report.since, bars: result.report.bars } : null;
  runBars.current = result?.report?.bars ?? null;
  const detailWeekly = resultBase === "weekly";
  const { data: dislocDetailData } = useQuery({
    queryKey: ["disloc-detail", dislocDetail?.a, dislocDetail?.b, detailWeekly, detailRun?.since ?? "", detailRun ? [dislocDetail?.a, dislocDetail?.b].map((l) => !!l && detailRun.bars.has(l)).join() : ""],
    enabled: !!dislocDetail,
    staleTime: 5 * 60_000,
    queryFn: () => loadDislocDetail(dislocDetail!.a, dislocDetail!.b, detailRun, detailWeekly),
  });

  // ── Scope: source, classification levels, geography, typed names ──
  const group = useGroupScope(universeMeta, "disloc");
  // A preset's exact saved name list (lib/universePin); scopeTickersRef feeds savePreset (scopeTickers is computed below).
  const universePin = useUniversePin();
  const scopeTickersRef = useRef<string[]>([]);
  const restoreScope = group.hydrate;
  const applyScopeConfig = useCallback((c: Partial<DislocPreset>) => {
    restoreScope({
      source: c.source ?? "workbook",
      filters: c.clsFilters,
      nations: Array.isArray(c.nations) ? c.nations : [],
      exchanges: Array.isArray(c.exchanges) ? c.exchanges : [],
      manual: Array.isArray(c.manual) ? c.manual : [],
      limit: c.limit ?? null,
    });
  }, [restoreScope]);
  useEffect(() => { if (last) applyScopeConfig(last); }, [last, applyScopeConfig]);
  useEffect(() => { if (last && "universePin" in last) universePin.hydrate((last as any).universePin); }, [last, universePin.hydrate]);

  // Persist the live configuration (and feed the named presets)
  const currentConfig = useCallback((): Omit<DislocPreset, "id" | "name"> => ({
    mode, scope, basketId, window_, zTh, anchorTh, minBase,
    ...(dislocBase === "weekly" ? { baseTf: "weekly" as const } : {}),
    clsFilters: serializeClassFilters(group.filters),
    nations: Array.from(group.nations),
    exchanges: Array.from(group.exchanges),
    source: group.source,
    manual: Array.from(group.manual),
    limit: group.limit,
  }), [mode, scope, basketId, window_, zTh, anchorTh, minBase, dislocBase, group.filters, group.nations, group.exchanges, group.source, group.manual, group.limit]);
  // ── Named presets ──
  const [presets, setPresets] = useState<DislocPreset[]>(() => loadDislocPresets());
  const [presetName, setPresetName] = useState("");
  const [presetsOpen, setPresetsOpen] = useState(false);

  // Hydrate presets + last config from the server (shared across computers).
  // Gate live persistence behind hydration so a stale localStorage snapshot
  // can't clobber a newer server config saved from another machine.
  const dislocHydratedRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      loadServerPref<DislocPreset[]>(DISLOC_PRESETS_KEY),
      loadServerPref<Partial<DislocPreset>>(DISLOC_LAST_KEY),
    ]).then(([srvPresets, srvLast]) => {
      if (cancelled) return;
      if (Array.isArray(srvPresets)) setPresets(srvPresets);
      if (srvLast && typeof srvLast === "object") {
        if (["crossTF", "breakdown", "spreadZ", "recoupling", "idio"].includes(srvLast.mode as string)) setMode(srvLast.mode as ScanMode);
        setScope(srvLast.scope === "basket" ? "basket" : "universe");
        if (typeof srvLast.basketId === "string") setBasketId(srvLast.basketId);
        if (typeof srvLast.window_ === "string") setWindow_(srvLast.window_);
        if (typeof srvLast.zTh === "string") setZTh(srvLast.zTh);
        if (typeof srvLast.anchorTh === "string") setAnchorTh(srvLast.anchorTh);
        if (typeof srvLast.minBase === "string") setMinBase(srvLast.minBase);
        setDislocBase(srvLast.baseTf === "weekly" ? "weekly" : "daily");
        applyScopeConfig(srvLast);
        if ("universePin" in srvLast) universePin.hydrate((srvLast as any).universePin);
      }
      dislocHydratedRef.current = true;
    });
    return () => { cancelled = true; };
  }, [applyScopeConfig, universePin.hydrate]);
  useEffect(() => {
    if (!dislocHydratedRef.current) return;
    saveServerPref(DISLOC_LAST_KEY, { ...currentConfig(), universePin: universePin.serialize() }, 800);
  }, [currentConfig, universePin.serialize]);
  const savePreset = useCallback(() => {
    const name = presetName.trim() || `Preset ${presets.length + 1}`;
    const p: DislocPreset = { id: `dp-${Date.now()}`, name, ...currentConfig(), colFilters: pairCf.filters, idioColFilters: idioCf.filters, universe: makeTemplateUniverse(scopeTickersRef.current) };
    const next = [...presets.filter((x) => x.name !== name), p];
    setPresets(next);
    persistDislocPresets(next);
    setPresetName("");
  }, [presetName, presets, currentConfig, pairCf.filters, idioCf.filters]);
  const [choosingPreset, setChoosingPreset] = useState<string | null>(null);
  // pinMode: how to use the saved list; omitted (palette / alert hand-off) = live, kept for the diff banner.
  const applyPreset = useCallback((p: DislocPreset, pinMode?: PinMode) => {
    if (["crossTF", "breakdown", "spreadZ", "recoupling", "idio"].includes(p.mode)) setMode(p.mode);
    setScope(p.scope === "basket" ? "basket" : "universe");
    if (typeof p.basketId === "string") setBasketId(p.basketId);
    if (typeof p.window_ === "string") setWindow_(p.window_);
    if (typeof p.zTh === "string") setZTh(p.zTh);
    if (typeof p.anchorTh === "string") setAnchorTh(p.anchorTh);
    if (typeof p.minBase === "string") setMinBase(p.minBase);
    setDislocBase(p.baseTf === "weekly" ? "weekly" : "daily");
    applyScopeConfig(p);
    if (p.colFilters !== undefined) pairCf.setAll(p.colFilters);
    if (p.idioColFilters !== undefined) idioCf.setAll(p.idioColFilters);
    if (isTemplateUniverse(p.universe)) universePin.use(p.name, p.universe, pinMode ?? "live");
    else universePin.clear();
    setChoosingPreset(null);
    setPresetsOpen(false);
  }, [pairCf.setAll, idioCf.setAll, applyScopeConfig, universePin.use, universePin.clear]);
  useAlertApply(DISLOC_ALERT_KEY, applyPreset);
  const deletePreset = useCallback((id: string) => {
    setPresets((prev) => {
      const next = prev.filter((x) => x.id !== id);
      persistDislocPresets(next);
      return next;
    });
  }, []);

  // Consume a command-palette hand-off: apply the named preset once the list
  // (server hydration included) contains it.
  useEffect(() => {
    let name: string | null = null;
    try { name = sessionStorage.getItem(PENDING_DISLOC_PRESET_KEY); } catch {}
    if (!name) return;
    const p = presets.find((x) => x.name === name);
    if (p) {
      try { sessionStorage.removeItem(PENDING_DISLOC_PRESET_KEY); } catch {}
      applyPreset(p);
    }
  }, [presets, applyPreset]);

  const wbSet = useMemo(() => new Set(allMeta.map((m) => m.ticker.toUpperCase())), [allMeta]);
  const { metas: globalMetas } = useGlobalUniverse();
  const liveScopeMeta = useMemo<ScanName[]>(() => {
    if (scope === "basket") {
      const b = baskets.find((x) => x.id === basketId);
      if (!b) return [];
      const book = new Map(allMeta.map((m) => [m.ticker.toUpperCase(), m]));
      const global = new Map<string, ScopeRow>();
      for (const g of globalMetas as ScopeRow[]) {
        global.set(String(g.ticker).toUpperCase(), g);
        if (g.fdsTicker) global.set(String(g.fdsTicker).toUpperCase(), g);
      }
      return b.tickers.map((t) => {
        const hit = book.get(t.toUpperCase());
        if (hit) return { ticker: t, subindustry: hit.subindustry, inWorkbook: true };
        const g = global.get(t.toUpperCase());
        return { ticker: g ? scopeLabel(g) : t, subindustry: g?.subindustry, inWorkbook: false };
      });
    }
    return group.members.map((m) => ({
      ticker: m.inWorkbook ? m.ticker : scopeLabel(m),
      subindustry: m.subindustry,
      inWorkbook: !!m.inWorkbook,
    }));
  }, [scope, basketId, baskets, group.members, allMeta, globalMetas]);
  // Broadest pool for the saved list: the live scope plus the whole group pool,
  // so names that have since left the basket / filters come back.
  const pinPool = useMemo<ScanName[]>(() => [
    ...liveScopeMeta,
    ...group.pool.map((m) => ({ ticker: m.inWorkbook ? m.ticker : scopeLabel(m), subindustry: m.subindustry, inWorkbook: !!m.inWorkbook })),
  ], [liveScopeMeta, group.pool]);
  const scopeMeta = useMemo(
    () => (universePin.exact ? universePin.pick(pinPool, (m) => m.ticker) : liveScopeMeta),
    [universePin.exact, universePin.pick, pinPool, liveScopeMeta],
  );
  const pinLiveTickers = useMemo(() => liveScopeMeta.map((m) => m.ticker), [liveScopeMeta]);
  const pinPoolTickers = useMemo(() => pinPool.map((m) => m.ticker), [pinPool]);
  const scopeTickers = useMemo(() => scopeMeta.map((m) => m.ticker), [scopeMeta]);
  scopeTickersRef.current = scopeTickers;
  const pairCount = (scopeTickers.length * (scopeTickers.length - 1)) / 2;
  // Workers take any name outside the workbook and anything big. The rest stays
  // on the original path, hourly bars included, so those scans can't change.
  const groupRun = pairCount > MAIN_THREAD_SCAN_PAIRS || scopeMeta.some((m) => !m.inWorkbook);

  const runScan = useCallback(async () => {
    if (scanning) {
      abortRef.current?.abort();
      setScanning(false);
      return;
    }
    if (scopeTickers.length < 2) return;
    setScanning(true);
    setError(null);
    setResult(null);
    setProgress(null);
    setShowAll(false);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const params = {
        window: Math.max(20, Math.min(500, parseInt(window_) || 60)),
        zThreshold: Math.max(0.5, parseFloat(zTh) || 1.5),
        anchorThreshold: Math.max(0.1, parseFloat(anchorTh) || 0.75),
        minBaselineCorr: Math.max(0, Math.min(0.9, parseFloat(minBase) || 0.3)),
        mode,
        ...(effBase === "weekly" ? { baseTf: "weekly" as const } : {}),
        signal: controller.signal,
        onProgress: (done: number, total: number, phase: "load" | "scan") => setProgress({ done, total, phase }),
      };
      const res = groupRun
        ? await runGroupDislocationScan({ ...params, names: scopeMeta.map((m) => ({ label: m.ticker, inWorkbook: m.inWorkbook, subindustry: m.subindustry })) })
        : await runDislocationScan({ ...params, tickers: scopeTickers, tickerMeta: scopeMeta });
      setResultBase(effBase);
      setResult(res);
    } catch (e: any) {
      if (e?.name !== "AbortError") setError(e?.message || "Scan failed");
    } finally {
      setScanning(false);
      setProgress(null);
      abortRef.current = null;
    }
  }, [scanning, scopeTickers, scopeMeta, groupRun, window_, zTh, anchorTh, minBase, mode, effBase]);

  const exportCSV = useCallback(() => {
    if (!result) return;
    const csv = dislocationScanToCsv({ ...result, rows: pairCf.apply(result.rows), idioRows: idioCf.apply(result.idioRows) });
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `correlation_dislocations.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [result, pairCf.apply, idioCf.apply]);

  // Column filters apply to the scan rows before sort and the top-50 cap.
  const baseRows = useMemo(() => result?.rows ?? [], [result]);
  const filteredRows = useMemo(() => pairCf.apply(baseRows), [pairCf.apply, baseRows]);
  const baseIdio = useMemo(() => result?.idioRows ?? [], [result]);
  const filteredIdio = useMemo(() => idioCf.apply(baseIdio), [idioCf.apply, baseIdio]);

  const sort = useTableSort<DislocationRow>("", "desc", "desc", "correlation-dislocations");
  const sortedRows = useMemo(() => result
    ? sort.apply(filteredRows, (r, key) => {
        switch (key) {
          case "pair": return `${r.a}/${r.b}`;
          case "histCorr": return r.histCorr;
          case "hZ": return r.tf.hourly?.z ?? -99;
          case "dZ": return r.tf.daily?.z ?? -99;
          case "wZ": return r.tf.weekly?.z ?? -99;
          case "zGap": return r.zGap;
          case "corrDelta": return r.corrDelta ?? 0;
          case "spreadZ": return Math.abs(r.spreadZ ?? 0);
          case "kind": return r.kind;
          case "spreadRet": return Math.abs(r.spreadRet);
          case "score": return r.score;
          // Non-MR pairs always sort last (null); asc = shortest half-life first.
          case "mrHl": return r.spreadMR ? (r.spreadHalfLife ?? null) : null;
          case "legZ": return Math.max(Math.abs(r.legZA ?? 0), Math.abs(r.legZB ?? 0));
          default: return null;
        }
      })
    : [], [result, filteredRows, sort.apply]);
  const rowPager = usePagedRows(sortedRows);
  const display = useMemo(() => (showAll ? rowPager.shown : sortedRows.slice(0, 50)), [showAll, rowPager.shown, sortedRows]);

  const idioSort = useTableSort<IdioRow>("", "desc", "desc", "correlation-idio");
  const sortedIdio = useMemo(() => result
    ? idioSort.apply(filteredIdio, (r, key) => {
        switch (key) {
          case "ticker": return r.ticker;
          case "group": return r.group;
          case "histAvgCorr": return r.histAvgCorr;
          case "curAvgCorr": return r.curAvgCorr;
          case "z": return r.z;
          case "relRet": return r.relRet;
          case "side": return r.side;
          case "score": return r.score;
          case "peers": return r.peers;
          default: return null;
        }
      })
    : [], [result, filteredIdio, idioSort.apply]);
  const idioPager = usePagedRows(sortedIdio);
  const displayIdio = useMemo(() => (showAll ? idioPager.shown : sortedIdio.slice(0, 50)), [showAll, idioPager.shown, sortedIdio]);
  const resultCount = result ? (result.mode === "idio" ? result.idioRows.length : result.rows.length) : 0;

  // Seasonal / valuation / crowding chips on result rows (lazy: only fetched
  // once results exist; valuation + SI only for displayed tickers).
  const seasonal = useSeasonalNow(resultCount > 0);
  const chipTickers = useMemo(() => {
    const s = new Set<string>();
    for (const r of display) { s.add(r.a); s.add(r.b); }
    for (const r of displayIdio) s.add(r.ticker);
    // Valuation and crowding exist for workbook names only.
    return [...s].filter((t) => wbSet.has(t.toUpperCase()));
  }, [display, displayIdio, wbSet]);
  const valuation = useValuationNow(resultCount > 0, chipTickers);
  const crowding = useCrowdingNow(resultCount > 0, chipTickers);
  const earnings = useEarningsNow(resultCount > 0);
  const [btPair, setBtPair] = useState<{ a: string; b: string } | null>(null);

  const legChips = (t: string) => (
    <>
      <SeasonalChip ticker={t} status={seasonal.statusFor(t)} />
      <ValuationChip ticker={t} status={valuation.statusFor(t)} />
      <CrowdingChip ticker={t} status={crowding.statusFor(t)} />
      <EarningsChip ticker={t} status={earnings.statusFor(t)} />
    </>
  );

  const KIND_CHIP: Record<string, { label: string; color: string }> = {
    decorrelated: { label: "DECOR", color: "#f59e0b" },
    hypercorrelated: { label: "HYPER", color: "#38bdf8" },
    stretched: { label: "STRETCH", color: "#a855f7" },
    recoupling: { label: "RECOUPLE", color: "#22c55e" },
  };
  const thCls = "px-2 py-1.5 text-left align-bottom text-[9px] uppercase tracking-wider text-muted-foreground font-semibold bg-card/50";
  const tfCell = (st?: { last: number; z: number; pct: number }) => st ? (
    <div className="whitespace-nowrap">
      <span style={{ color: guardText(corrColor(st.last)) }} className="font-bold">{st.last.toFixed(2)}</span>
      <span className="ml-1" style={{ color: guardText(zColor(st.z)) }}>
        z{st.z >= 0 ? "+" : ""}{st.z.toFixed(1)}
      </span>
    </div>
  ) : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>;

  return (
    <div className="flex flex-col h-full">
      {/* Controls bar */}
      <div className="flex-shrink-0 border-b border-border/40 px-3 py-2 bg-card/30 flex flex-wrap items-end gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1 text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">Mode<HintExplainer id="disloc-mode" /></div>
          <div className="flex gap-1 flex-wrap">
            {SCAN_MODES.map((m) => (
              <Hinted key={m.value} id={`disloc-mode-${m.value.toLowerCase()}`}><button
                onClick={() => setMode(m.value)}
                className={`px-2 py-1 text-[10px] font-mono rounded border transition-colors ${mode === m.value ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent"}`}
                data-testid={`disloc-mode-${m.value.toLowerCase()}`}
              >
                {m.label}
              </button></Hinted>
            ))}
          </div>
        </div>

        {baseApplies && (
          <div className="space-y-0.5" title="Base timeframe: the pair's correlation, its change (Δρ) and the spread's mean-reversion test on daily or weekly bars. Weekly reads the slower, cleaner relationship (window in weeks, half-life cut-off 52 weeks).">
            <div className="text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">Base</div>
            <div className="flex gap-1">
              {(["daily", "weekly"] as const).map((b) => (
                <Hinted key={b} id="disloc-base"><button type="button" onClick={() => setDislocBase(b)} data-testid={`disloc-base-${b}`}
                  className={`px-2 py-1 text-[10px] font-mono rounded border transition-colors ${dislocBase === b ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent"}`}>
                  {b === "daily" ? "D" : "W"}
                </button></Hinted>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-0.5">
          <div className="text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">Scope</div>
          <div className="flex gap-1 items-center">
            <Hinted id="disloc-scope-universe"><button
              onClick={() => setScope("universe")}
              className={`px-2 py-1 text-[10px] font-mono rounded border transition-colors ${scope === "universe" ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent"}`}
              data-testid="disloc-scope-universe"
            >
              Universe ({group.members.length.toLocaleString()})
            </button></Hinted>
            <Hinted id="disloc-scope-basket"><button
              onClick={() => setScope("basket")}
              className={`px-2 py-1 text-[10px] font-mono rounded border transition-colors ${scope === "basket" ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent"}`}
              data-testid="disloc-scope-basket"
            >
              Basket
            </button></Hinted>
            {scope === "basket" && (
              <div className="w-[220px]">
                <BasketSelect baskets={baskets} value={basketId} onChange={setBasketId} />
              </div>
            )}
          </div>
        </div>

        <div className="space-y-0.5">
          <div className="text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">Window (bars)</div>
          <Hinted id="disloc-window"><Input type="number" min={20} max={500} value={window_} onChange={(e) => setWindow_(e.target.value)}
            className="h-7 w-[70px] text-[11px] font-mono px-2" data-testid="disloc-window" /></Hinted>
        </div>
        <div className="space-y-0.5">
          <div className="text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">
            {mode === "spreadZ" ? "Spread |z| ≥" : mode === "idio" ? "Corr-drop |z| ≥" : "Disloc |z| ≥"}
          </div>
          <Hinted id="disloc-zth"><Input type="number" step="0.1" min={0.5} value={zTh} onChange={(e) => setZTh(e.target.value)}
            className="h-7 w-[60px] text-[11px] font-mono px-2" data-testid="disloc-zth" /></Hinted>
        </div>
        {(mode === "crossTF" || mode === "spreadZ") && (
        <div className="space-y-0.5">
          <div className="text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">
            {mode === "spreadZ" ? "Corr |z| ≤ (intact)" : "Anchor |z| ≤"}
          </div>
          <Hinted id="disloc-anchorth"><Input type="number" step="0.05" min={0.1} value={anchorTh} onChange={(e) => setAnchorTh(e.target.value)}
            className="h-7 w-[60px] text-[11px] font-mono px-2" data-testid="disloc-anchorth" /></Hinted>
        </div>
        )}
        <div className="space-y-0.5">
          <div className="text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">Min hist |ρ|</div>
          <Hinted id="disloc-minbase"><Input type="number" step="0.05" min={0} max={0.9} value={minBase} onChange={(e) => setMinBase(e.target.value)}
            className="h-7 w-[60px] text-[11px] font-mono px-2" data-testid="disloc-minbase" /></Hinted>
        </div>

        <div className="flex gap-2 items-end">
          {/* Named scan presets */}
          <Popover open={presetsOpen} onOpenChange={setPresetsOpen}>
            <Hinted id="disloc-presets"><PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1" data-testid="disloc-presets">
                <Pin className="w-3 h-3" />
                Presets{presets.length ? ` (${presets.length})` : ""}
              </Button>
            </PopoverTrigger></Hinted>
            <PopoverContent className="w-72 p-2 space-y-1.5" align="start">
              <div className="flex items-center gap-1">
                <Hinted id="disloc-preset-name"><Input
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") savePreset(); }}
                  placeholder="Preset name…"
                  className="h-6 text-[11px] flex-1 px-1.5"
                  data-testid="disloc-preset-name"
                /></Hinted>
                <Hinted id="disloc-preset-save"><Button variant="outline" size="sm" className="h-6 px-2 text-[10px]" onClick={savePreset} data-testid="disloc-preset-save">
                  Save
                </Button></Hinted>
              </div>
              {presets.length === 0 ? (
                <div className="text-[9px] text-muted-foreground leading-snug">
                  Saves the mode, thresholds, window and scope filters. The panel also remembers
                  its last configuration automatically.
                </div>
              ) : (
                <div className="space-y-0.5 max-h-56 overflow-y-auto">
                  {presets.map((p) => (
                    <div key={p.id} className="flex flex-wrap items-center gap-1 px-1 py-0.5 rounded hover:bg-accent group text-[11px]">
                      <Hinted id={`disloc-preset-apply-${p.name.replace(/\s+/g, "-")}`} hint={corrHint("disloc-preset-apply", { read: `${p.mode} · z≥${p.zTh} · window ${p.window_}` })}><button
                        className="flex-1 min-w-0 text-left [overflow-wrap:anywhere] hover:text-primary font-mono"
                        onClick={() => (isTemplateUniverse(p.universe) ? setChoosingPreset((c) => (c === p.id ? null : p.id)) : applyPreset(p))}
                        data-testid={`disloc-preset-apply-${p.name.replace(/\s+/g, "-")}`}
                      >
                        {p.name}{isTemplateUniverse(p.universe) ? <span className="text-muted-foreground"> · {p.universe.tickers.length} names</span> : null}
                      </button></Hinted>
                      <span className="text-[9px] text-muted-foreground dark:text-muted-foreground/85">{SCAN_MODES.find((m) => m.value === p.mode)?.label ?? p.mode}</span>
                      {choosingPreset === p.id && isTemplateUniverse(p.universe) && (
                        <span className="flex items-center gap-1 w-full">
                          <button
                            className="h-5 px-1.5 text-[9px] rounded border border-border hover:bg-accent"
                            onClick={() => applyPreset(p, "live")}
                            title="Rebuild the scope from the saved basket / filters, picking up names added or removed since."
                            data-testid="disloc-preset-apply-live"
                          >
                            As defined (live)
                          </button>
                          <button
                            className="h-5 px-1.5 text-[9px] rounded border border-border hover:bg-accent"
                            onClick={() => applyPreset(p, "exact")}
                            title="Scan exactly the names this preset scanned when saved."
                            data-testid="disloc-preset-apply-exact"
                          >
                            Exact saved list ({p.universe.tickers.length})
                          </button>
                        </span>
                      )}
                      <Hinted id="disloc-preset-delete"><button
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-destructive"
                        onClick={() => deletePreset(p.id)}
                        data-testid={`disloc-preset-delete-${p.name.replace(/\s+/g, "-")}`}
                      >
                        ×
                      </button></Hinted>
                    </div>
                  ))}
                </div>
              )}
            </PopoverContent>
          </Popover>

          {btPair && <PairBacktestModal a={btPair.a} b={btPair.b} onClose={() => setBtPair(null)} />}
          <Hinted id="run-disloc-scan"><Button size="sm" className="h-7 text-[11px] gap-1.5" onClick={runScan}
            disabled={!scanning && scopeTickers.length < 2} data-testid="run-disloc-scan">
            {scanning ? (<><X className="w-3 h-3" /> Cancel</>) : (<><Play className="w-3 h-3" /> Scan Dislocations</>)}
          </Button></Hinted>
          <AlertMeButton
            screenId="corr-dislocation"
            route="/correlation"
            defaultName={`Dislocations · ${mode} · ${scope === "basket" ? "basket" : "universe"} (${scopeTickers.length})`}
            getSpec={() => {
              if (scopeTickers.length < 2) return { error: "Need at least 2 tickers in scope." };
              return {
                spec: {
                  // A group run has no Web Workers at night: the alert walks the same
                  // legs and kernel, within its time budget.
                  ...(groupRun
                    ? { names: scopeMeta.map((m: any) => ({ label: m.ticker, inWorkbook: m.inWorkbook, subindustry: m.subindustry })) }
                    : { tickers: scopeTickers, tickerMeta: scopeMeta.map((m: any) => ({ ticker: m.ticker, subindustry: m.subindustry })) }),
                  window: Math.max(20, Math.min(500, parseInt(window_) || 60)),
                  zThreshold: Math.max(0.5, parseFloat(zTh) || 1.5),
                  anchorThreshold: Math.max(0.1, parseFloat(anchorTh) || 0.75),
                  minBaselineCorr: Math.max(0, Math.min(0.9, parseFloat(minBase) || 0.3)),
                  mode, top: 50,
                  ...(effBase === "weekly" ? { baseTf: "weekly" as const } : {}),
                },
                summary: `Every night: run the ${mode} dislocation scan on ${scopeTickers.length} tickers and report ${mode === "idio" ? "names" : "pairs"} that newly enter the top 50.${groupRun ? ` Daily closes over the ${groupHistoryLabel}. A very large group stops on its time budget, says how far it got, and carries on the next night.` : ""}`,
              };
            }}
            presetKey={DISLOC_ALERT_KEY}
            getConfig={() => ({ ...currentConfig(), colFilters: pairCf.filters, idioColFilters: idioCf.filters })}
            testIdPrefix="disloc-alert"
          />

          {result && (
            <Hinted id="disloc-export-csv"><Button variant="outline" size="sm" className="h-7 text-[11px] gap-1.5" onClick={exportCSV} data-testid="disloc-export-csv">
              <Download className="w-3 h-3" /> Export CSV
            </Button></Hinted>
          )}
        </div>

        <div className="text-[10px] text-muted-foreground font-mono ml-auto">
          {result && !scanning
            ? result.mode === "idio"
              ? `${result.idioRows.length} candidates · ${result.tickers} tickers · ${(result.durationMs / 1000).toFixed(1)}s`
              : `${result.rows.length} dislocations · ${result.scannedPairs.toLocaleString()} pairs · ${result.tickers} tickers · ${(result.durationMs / 1000).toFixed(1)}s`
            : mode === "idio"
              ? `${scopeTickers.length} tickers in scope (grouped by subindustry, min 4 peers)`
              : `${pairCount.toLocaleString()} pairs in scope`}
        </div>
      </div>

      {/* Source, classification levels, geography, typed names */}
      {scope === "universe" && (
        <div className="flex-shrink-0 border-b border-border/40 px-3 py-1.5 bg-card/20" data-testid="disloc-filters">
          <GroupScopeControl scope={group} pairs={mode !== "idio"} />
        </div>
      )}
      {universePin.state && (
        <div className="flex-shrink-0 border-b border-border/40 px-3 py-1.5">
          <UniversePinBanner pin={universePin} liveTickers={pinLiveTickers} available={pinPoolTickers} testIdPrefix="disloc-pin" />
        </div>
      )}

      {/* Results */}
      <div className="flex-1 overflow-auto p-3 space-y-3 min-h-0">
        {scanning && progress && (
          <ScanProgress
            done={progress.done}
            total={progress.total}
            phase={progress.phase === "load" ? "load" : "scan"}
          />
        )}
        {scanning && !progress && (
          <div className="text-[11px] text-muted-foreground font-mono animate-pulse">Starting scan…</div>
        )}
        {error && (
          <div className="border border-red-500/40 bg-red-500/10 rounded px-3 py-2 text-[11px] text-red-400">{error}</div>
        )}
        {result?.report && !scanning && (
          <div className="text-[10px] leading-snug space-y-0.5" data-testid="disloc-run-report">
            <div className="text-muted-foreground">
              Group run: daily closes over the {groupHistoryLabel}, local-currency returns.{result.mode === "crossTF" ? " No hourly bars here, so Cross-TF compares daily with weekly." : ""}
            </div>
            {result.report.missing.length > 0 && <div className="text-yellow-400">No prices for {result.report.missing.length.toLocaleString()}: {result.report.missing.slice(0, 12).join(", ")}{result.report.missing.length > 12 ? "…" : ""}</div>}
            {result.report.tooShort.length > 0 && <div className="text-yellow-400">Too little history for {result.report.tooShort.length.toLocaleString()}: {result.report.tooShort.slice(0, 12).join(", ")}{result.report.tooShort.length > 12 ? "…" : ""}</div>}
            {result.report.stale.length > 0 && <div className="text-yellow-400">Stopped trading or stale for {result.report.stale.length.toLocaleString()}: {result.report.stale.slice(0, 12).join(", ")}{result.report.stale.length > 12 ? "…" : ""}</div>}
          </div>
        )}
        {!scanning && !result && !error && (
          <div className="flex flex-col items-center justify-center h-48 gap-2 text-center text-muted-foreground">
            <Radar className="w-8 h-8 opacity-30" />
            <div className="text-[13px] font-semibold">Cross-Timeframe Dislocation Scan</div>
            <div className="text-[11px] max-w-md leading-relaxed">
              Scans every pair in scope: rolling correlation on hourly / daily / weekly bars, each timeframe's
              current ρ z-scored against its own history. Flags pairs where one timeframe broke (|z| above the
              threshold) while another stayed in line — historically-correlated pairs that de-correlated on the
              hourly get a long-laggard / short-leader reconvergence framing.
            </div>
          </div>
        )}
        {result && !scanning && resultCount === 0 && (
          <div className="text-[11px] text-muted-foreground font-mono">
            {result.mode === "idio"
              ? "No decoupling names at these thresholds — loosen |z| / min baseline, or the scope lacks subindustries with ≥4 members."
              : "No hits at these thresholds — loosen |z| or the min baseline correlation."}
            {result.skipped.noHourly > 0 && ` (${result.skipped.noHourly} pairs lacked an intraday leg.)`}
          </div>
        )}
        {result && !scanning && result.mode === "idio" && result.idioRows.length > 0 && (
          <div className="space-y-2">
            <div className="text-[9px] text-muted-foreground font-mono">
              Peer corr z = current avg peer correlation vs its own history · Return vs peers = window return vs subindustry average ·
              collapsed corr + underperformance ⇒ SHORT candidate, + outperformance ⇒ LONG candidate
            </div>
            <ColumnFilterBar cf={idioCf} shown={filteredIdio.length} total={baseIdio.length} />
            <div className="overflow-auto max-h-[70vh]" data-scroll-table="" data-testid="disloc-idio-results">
              <table className="text-[11px] font-mono w-full border-collapse">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                  <tr className="border-b border-border/40">
                    <th className={thCls}>#</th>
                    {IDIO_COLUMNS.map((d) => dislocTh("disloc-idio-col", d, colCtx, idioSort, idioCf, baseIdio, thCls))}
                  </tr>
                </thead>
                <tbody>
                  {displayIdio.map((r, i) => (
                    <tr key={r.ticker + r.group} className="border-b border-border/20 hover:bg-accent/20 transition-colors" data-testid={`idio-row-${i}`}>
                      <td className="px-2 py-1 text-muted-foreground dark:text-muted-foreground/85">{r.rank}</td>
                      <td className="px-2 py-1 font-bold whitespace-nowrap">
                        {r.ticker}<OpenInChartsButton ticker={r.ticker.toUpperCase()} source="Correlation" testId={`idio-open-charts-${r.ticker}-${i}`} className="ml-1.5" /> {legChips(r.ticker)}
                      </td>
                      <td className="px-2 py-1 max-w-[220px]"><span className="truncate block text-[10px] text-muted-foreground" title={r.group}>{r.group}</span></td>
                      <td className="px-2 py-1 text-muted-foreground">{r.peers}</td>
                      <td className="px-2 py-1" style={{ color: guardText(corrColor(r.histAvgCorr)) }}>{r.histAvgCorr.toFixed(2)}</td>
                      <td className="px-2 py-1" style={{ color: guardText(corrColor(r.curAvgCorr)) }}>{r.curAvgCorr.toFixed(2)}</td>
                      <td className="px-2 py-1 font-bold" style={{ color: guardText(zColor(r.z)) }}>{r.z >= 0 ? "+" : ""}{r.z.toFixed(1)}</td>
                      <td className="px-2 py-1" style={{ color: r.relRet >= 0 ? "#22c55e" : "#ef4444" }}>
                        {(r.relRet * 100).toFixed(1)}%
                      </td>
                      <td className="px-2 py-1">
                        <span
                          className="px-1.5 py-0.5 rounded text-[9px] font-bold"
                          style={r.side === "SHORT candidate"
                            ? { color: "#ef4444", backgroundColor: "#ef444422" }
                            : { color: "#22c55e", backgroundColor: "#22c55e22" }}
                        >
                          {r.side}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {showAll && <PagedRowsBar pager={idioPager} testId="disloc-idio-pager" />}
              {sortedIdio.length > 50 && (
                <div className="py-2 text-center">
                  <Hinted id="disloc-show-all"><button className="text-[10px] text-muted-foreground hover:text-foreground underline" onClick={() => setShowAll(v => !v)} data-testid="disloc-show-all">
                    {showAll ? "Show top 50 only" : `Show all ${sortedIdio.length} candidates`}
                  </button></Hinted>
                </div>
              )}
            </div>
          </div>
        )}
        {result && !scanning && result.mode !== "idio" && result.rows.length > 0 && (
          <div className="space-y-2">
            <div className="text-[9px] text-muted-foreground font-mono">
              corr · z = current rolling correlation and its z vs that timeframe's own history · Timeframe z gap = |z(dislocated) − z(anchor)| ·
              A − B return = cumulative return over the window on the dislocated timeframe
            </div>
            <ColumnFilterBar cf={pairCf} shown={filteredRows.length} total={baseRows.length} />
            <div className="overflow-auto max-h-[70vh]" data-scroll-table="" data-testid="disloc-results">
              <table className="text-[11px] font-mono w-full border-collapse">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                  <tr className="border-b border-border/40">
                    <th className={thCls}>#</th>
                    {DISLOC_PAIR_COLUMNS.filter((d) => d.key !== "suggestion").map((d) =>
                      dislocTh("disloc-col", d, colCtx, sort, pairCf, baseRows, thCls, d.key === "kind" ? <HintExplainer id="disloc-col-kind" side="left" /> : undefined))}
                    <th className={thCls} data-testid="disloc-col-suggestion"><span className="inline-flex items-center gap-1"><Hinted id="disloc-col-suggestion" hint={helpOf(DISLOC_PAIR_COL.suggestion, colCtx)} span><span>{headerOf(DISLOC_PAIR_COL.suggestion, colCtx)}</span></Hinted><ColumnFilterButton cf={pairCf} columnKey="suggestion" rows={baseRows} /></span></th>
                    <th className={thCls}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {display.map((r, i) => (
                    <tr key={`${r.a}-${r.b}`} className="border-b border-border/20 hover:bg-accent/20 transition-colors" data-testid={`disloc-row-${i}`} data-pair={`${r.a}/${r.b}`}>
                      <td className="px-2 py-1 text-muted-foreground dark:text-muted-foreground/85">{r.rank}</td>
                      <td className="px-2 py-1 font-bold whitespace-nowrap">
                        {r.a} {legChips(r.a)}{" "}
                        <span className="text-muted-foreground dark:text-muted-foreground/85">×</span> {r.b}
                        <OpenInChartsButton ticker={`${r.a.toUpperCase()}/${r.b.toUpperCase()}`} source="Correlation" testId={`disloc-open-charts-${r.a}/${r.b}`} className="ml-1.5" />{" "}
                        {legChips(r.b)}
                        <span className="ml-1.5 text-[9px] text-muted-foreground dark:text-muted-foreground/85">{TF_SHORT[r.worstTF]} vs {TF_SHORT[r.anchorTF]}</span>
                      </td>
                      <td className="px-2 py-1 whitespace-nowrap" style={{ color: guardText(corrColor(r.histCorr)) }}>{r.histCorr.toFixed(2)}</td>
                      <td className="px-2 py-1">{tfCell(r.tf.hourly)}</td>
                      <td className="px-2 py-1">{tfCell(r.tf.daily)}</td>
                      <td className="px-2 py-1">{tfCell(r.tf.weekly)}</td>
                      <td className="px-2 py-1 font-bold" style={{ color: guardText(zColor(r.zGap)) }}>{r.zGap.toFixed(1)}</td>
                      <td className="px-2 py-1 whitespace-nowrap" style={{ color: (r.corrDelta ?? 0) < -0.05 ? "#ef4444" : (r.corrDelta ?? 0) > 0.05 ? "#22c55e" : TW_SLATE_400 }}>
                        {r.corrDelta != null ? `${r.corrDelta >= 0 ? "+" : ""}${r.corrDelta.toFixed(2)}` : "—"}
                      </td>
                      <td className="px-2 py-1 whitespace-nowrap" style={{ color: Math.abs(r.spreadZ ?? 0) >= 2 ? "#a855f7" : TW_SLATE_400 }}>
                        {r.spreadZ != null ? `${r.spreadZ >= 0 ? "+" : ""}${r.spreadZ.toFixed(1)}σ` : "—"}
                      </td>
                      <td className="px-2 py-1 whitespace-nowrap">
                        {r.spreadMR ? (
                          <span className="px-1 py-0.5 rounded text-[9px] font-bold" style={{ color: "#22c55e", backgroundColor: "#22c55e22" }}>
                            ✓ {r.spreadHalfLife}{resultBase === "weekly" ? "w" : "d"}
                          </span>
                        ) : (
                          <span className="px-1 py-0.5 rounded text-[9px] font-bold" style={{ color: guardText(TW_SLATE_400), backgroundColor: "#94a3b822" }}>✗</span>
                        )}
                      </td>
                      <td className="px-2 py-1 whitespace-nowrap text-[10px] text-muted-foreground">
                        {r.legZA != null ? `${r.legZA >= 0 ? "+" : ""}${r.legZA.toFixed(1)}` : "—"}
                        {" · "}
                        {r.legZB != null ? `${r.legZB >= 0 ? "+" : ""}${r.legZB.toFixed(1)}` : "—"}
                      </td>
                      <td className="px-2 py-1">
                        <span
                          className="px-1.5 py-0.5 rounded text-[9px] font-bold"
                          style={{ color: KIND_CHIP[r.kind].color, backgroundColor: `${KIND_CHIP[r.kind].color}22` }}
                        >
                          {KIND_CHIP[r.kind].label}
                        </span>
                      </td>
                      <td className="px-2 py-1 whitespace-nowrap" style={{ color: r.spreadRet >= 0 ? "#22c55e" : "#ef4444" }}>
                        {(r.spreadRet * 100).toFixed(1)}%
                      </td>
                      <td className="px-2 py-1 max-w-[260px]">
                        <span className="truncate block" title={r.suggestion}>{r.suggestion}</span>
                      </td>
                      <td className="px-2 py-1">
                        <div className="flex items-center gap-1">
                          <Hinted id="disloc-pin"><button
                            data-testid={`disloc-pin-${i}`}
                            className="flex items-center gap-1 px-1.5 py-0.5 text-[9px] border border-border/40 rounded hover:bg-primary/20 hover:border-primary/50 transition-colors text-muted-foreground hover:text-primary"
                            onClick={() => pinPair(r.a, r.b)}
                          >
                            <Pin className="w-2.5 h-2.5" />Pair
                          </button></Hinted>
                          <Hinted id="disloc-bt"><button
                            data-testid={`disloc-bt-${i}`}
                            className="px-1.5 py-0.5 text-[9px] border border-border/40 rounded text-muted-foreground hover:bg-primary/20 hover:border-primary/50 hover:text-primary transition-colors"
                            onClick={() => setBtPair({ a: r.a, b: r.b })}
                          >
                            BT
                          </button></Hinted>
                          <Hinted id="disloc-chart"><button
                            data-testid={`disloc-chart-${i}`}
                            className="px-1.5 py-0.5 text-[9px] border border-border/40 rounded text-muted-foreground hover:bg-primary/20 hover:border-primary/50 hover:text-primary transition-colors"
                            onClick={() => setDislocDetail(r)}
                          >
                            Chart
                          </button></Hinted>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {showAll && <PagedRowsBar pager={rowPager} testId="disloc-pager" />}
              {sortedRows.length > 50 && (
                <div className="py-2 text-center">
                  <Hinted id="disloc-show-all"><button className="text-[10px] text-muted-foreground hover:text-foreground underline" onClick={() => setShowAll(v => !v)} data-testid="disloc-show-all">
                    {showAll ? "Show top 50 only" : `Show all ${sortedRows.length} dislocations`}
                  </button></Hinted>
                </div>
              )}
            </div>
          </div>
        )}
        {result && !scanning && result.mode !== "idio" && result.rows.length > 0 && (
          <DislocRankPanel rows={filteredRows} scopeMeta={scopeMeta} onPin={pinPair} />
        )}
      </div>

      {/* In-page pair detail — shared PairDetailCharts stack (full indicator
          suite); the expanding log-spread z matches the row's Spread z. */}
      {dislocDetail && (
        <div className="fixed inset-0 z-50 bg-background flex flex-col" data-testid="disloc-detail">
          <div className="flex items-center gap-3 px-3 py-2 border-b border-border flex-shrink-0 flex-wrap">
            <Hinted id="disloc-detail-back"><button
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-muted-foreground hover:text-foreground hover:bg-accent"
              onClick={() => setDislocDetail(null)}
              data-testid="disloc-detail-back"
            >
              <ChevronLeft className="w-3 h-3" /> Back
            </button></Hinted>
            <div className="text-sm font-bold font-mono">{dislocDetail.a} / {dislocDetail.b}</div>
            <span
              className="text-[9px] px-1.5 py-0.5 rounded font-mono"
              style={{ color: KIND_CHIP[dislocDetail.kind].color, backgroundColor: `${KIND_CHIP[dislocDetail.kind].color}22` }}
            >
              {KIND_CHIP[dislocDetail.kind].label}
            </span>
            <Hinted id="disloc-detail-pin"><button
              className="flex items-center gap-1 px-2 py-1 rounded border border-border/50 text-[11px] text-foreground/80 hover:text-foreground hover:bg-accent"
              onClick={() => { const d = dislocDetail; setDislocDetail(null); pinPair(d.a, d.b); }}
              data-testid="disloc-detail-pin"
            >
              <Pin className="w-3 h-3" /> Pairwise
            </button></Hinted>
            <div className="flex items-center gap-2 ml-auto font-mono text-[10px]">
              {dislocDetailData?.ratio.length ? (
                <span className="border border-border/30 rounded px-2 py-1">
                  <span className="text-muted-foreground">Ratio </span>
                  <span className="font-bold">{dislocDetailData.ratio[dislocDetailData.ratio.length - 1].value.toFixed(4)}</span>
                </span>
              ) : null}
              {dislocDetailData?.lastZ != null && (
                <span className="border border-border/30 rounded px-2 py-1">
                  <span className="text-muted-foreground">Spread z </span>
                  <span className={`font-bold ${dislocDetailData.lastZ >= 0 ? "text-red-400" : "text-emerald-400"}`}>
                    {dislocDetailData.lastZ.toFixed(2)}
                  </span>
                </span>
              )}
              {dislocDetail.spreadHalfLife != null && (
                <span className="border border-border/30 rounded px-2 py-1">
                  <span className="text-muted-foreground">HL </span>
                  <span>{dislocDetail.spreadHalfLife}{detailWeekly ? "w" : "d"}</span>
                </span>
              )}
            </div>
          </div>
          {dislocDetailData ? (
            dislocDetailData.ratio.length >= 30 ? (
              <PairDetailCharts
                legs={{ a: dislocDetail.a, b: dislocDetail.b }}
                ratioSeries={dislocDetailData.ratio}
                zScoreSeries={dislocDetailData.z}
                ratioTitle={`Ratio: ${dislocDetail.a} / ${dislocDetail.b} — Price (${dislocDetailData.ratio.length} ${detailWeekly ? "points, every 5th day" : "pts"}${dislocDetailData.adjusted.length ? `; ${dislocDetailData.adjusted.join(" and ")} dividend-adjusted, ${groupHistoryLabel}` : ""})`}
                zScoreTitle="Log-spread z (expanding over the scan's history — matches Spread z unless prices moved since the scan)"
                indicatorsMap={dislocIndicators}
                onChangeIndicatorsMap={setDislocIndicators}
              />
            ) : (
              <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm">
                Insufficient overlapping history for this pair.
              </div>
            )
          ) : (
            <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading…
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── LWC pane rendered through the Charts-tab ChartPane (indicators, legend, crosshair) ──
function CorrLwcPane({
  paneId,
  label,
  series,
  indicators,
  intraday,
  spacerTimes,
  timeRange = "all",
  onMaximizeToggle,
  onChartReady,
  onChartDestroyed,
  onChangeIndicators,
  frequency,
}: {
  paneId: number;
  label: string;
  series: PlottedSeries[];
  indicators: ActiveIndicators;
  intraday: boolean;
  spacerTimes?: (string | number)[] | null;
  timeRange?: string;
  onMaximizeToggle: () => void;
  onChartReady?: (paneId: number, chart: IChartApi) => void;
  onChartDestroyed?: (paneId: number) => void;
  /** Enables the sub-pane header actions (✕ close / eye hide / reorder
   *  arrows — Charts-tab parity) by giving the pane a state writer. */
  onChangeIndicators?: (paneId: number, ind: ActiveIndicators) => void;
  /** Bar frequency of the plotted series — per-instance indicator frequency
   *  (chart/weekly/monthly) scales relative to this (defaults to daily). */
  frequency?: CorrFrequency;
}) {
  const chartRef = useRef<IChartApi | null>(null);
  const [gridProminence] = useGridProminence();
  const [chrome] = useChartChrome();
  const chartConfig = useMemo(
    () => ({
      chartType: "line" as const,
      showVolume: false,
      gridProminence,
      axisLabels: chrome.axisLabels,
      priceLines: chrome.priceLines,
      // Charts' coarsest bar: indicators on quarterly bars read those bars as they are.
      frequency: frequency === "quarterly" ? "monthly" as const : frequency,
    }),
    [gridProminence, chrome, frequency]
  );
  const handleChartReady = useCallback((id: number, chart: IChartApi) => {
    chartRef.current = chart;
    onChartReady?.(id, chart);
  }, [onChartReady]);
  const handleChartDestroyed = useCallback((id: number) => {
    chartRef.current = null;
    onChartDestroyed?.(id);
  }, [onChartDestroyed]);
  return (
    <div
      className="relative w-full h-full min-w-0 min-h-0 overflow-hidden border border-border/30"
      onDoubleClick={onMaximizeToggle}
      data-testid={`corr-lwc-pane-${paneId}`}
    >
      <ChartPane
        paneId={paneId}
        paneLabel={label}
        patternsScope="corr"
        series={series}
        ohlcData={null}
        activeTicker={null}
        chartConfig={chartConfig}
        intraday={intraday}
        spacerTimes={spacerTimes ?? null}
        activeIndicators={indicators}
        timeRange={timeRange}
        activeTool="none"
        drawColor="#f59e0b"
        onChartReady={handleChartReady}
        onChartDestroyed={handleChartDestroyed}
        onCloseSubIndicator={onChangeIndicators ? (type) =>
          // Same route as ChartArea's ✕ handler: drop just that pane group's
          // instances ("ovl:"/"ha" handled inside), purge its hidden key.
          onChangeIndicators(paneId, deleteIndicatorBadge(indicators, { kind: "sub", key: type }))
          : undefined}
        onToggleHideSubIndicator={onChangeIndicators ? (type) => {
          const hidden = indicators.hiddenSubCharts ?? [];
          const next = hidden.includes(type) ? hidden.filter((t) => t !== type) : [...hidden, type];
          onChangeIndicators(paneId, { ...indicators, hiddenSubCharts: next.length ? next : undefined });
        } : undefined}
        onReorderSubChart={onChangeIndicators ? (order) =>
          onChangeIndicators(paneId, { ...indicators, subPaneOrder: order })
          : undefined}
        onSubTransformChange={onChangeIndicators ? (type, s) =>
          onChangeIndicators(paneId, withSubTransform(indicators, type, s))
          : undefined}
      />
      <div className="absolute top-1 right-2 z-10">
        <ExportMenu getChart={() => chartRef.current} label={`Correlation_${label}`} />
      </div>
    </div>
  );
}

// ── Charts-style basket picker: My Baskets + auto-basket groups, searchable ──
function BasketSelect({
  baskets,
  value,
  onChange,
  testId = "corr-basket-select",
  hint,
}: {
  baskets: Basket[];
  value: string;
  onChange: (id: string) => void;
  testId?: string;
  /** Hover hint; falls back to the catalog entry for `testId`, then the generic scope text. */
  hint?: Hint;
}) {
  const [open, setOpen] = useState(false);
  const userBaskets = useMemo(() => baskets.filter((b) => !isAutoBasketId(b.id)), [baskets]);
  const autoGroups = useMemo(() => groupAutoBaskets(baskets.filter((b) => isAutoBasketId(b.id))), [baskets]);
  const selected = baskets.find((b) => b.id === value);

  const basketItem = (b: Basket) => (
    <CommandItem
      key={b.id}
      value={`${b.name} ${b.id}`}
      onSelect={() => { onChange(b.id); setOpen(false); }}
      className="text-xs"
    >
      <Check className={`w-3 h-3 mr-1.5 flex-shrink-0 ${value === b.id ? "opacity-100" : "opacity-0"}`} />
      <span className="whitespace-nowrap">{b.name}</span>
      <span className="ml-auto pl-3 text-[10px] text-muted-foreground dark:text-muted-foreground/85 whitespace-nowrap">
        {b.tickers.length} ticker{b.tickers.length === 1 ? "" : "s"}
      </span>
    </CommandItem>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hinted id={testId} hint={hint ?? getHint(testId) ?? CORR_PARTS["basket-scope"]} className="w-full"><PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="w-full h-7 justify-between px-2 text-[11px] font-mono" data-testid={testId}>
          <span className="truncate">{selected ? `${selected.name} (${selected.tickers.length})` : "Pick a basket…"}</span>
          <ChevronsUpDown className="w-3 h-3 ml-1 opacity-50 flex-shrink-0" />
        </Button>
      </PopoverTrigger></Hinted>
      <PopoverContent className="w-auto min-w-[340px] max-w-[520px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search baskets..." className="h-8 text-xs" />
          <CommandList className="max-h-[320px]">
            <CommandEmpty>No basket found.</CommandEmpty>
            <CommandGroup heading={`My Baskets (${userBaskets.length})`}>
              {userBaskets.map(basketItem)}
            </CommandGroup>
            {autoGroups.map(([groupKey, groupList]) => (
              <CommandGroup key={groupKey} heading={`${AUTO_BASKET_GROUP_LABELS[groupKey] ?? groupKey} (${groupList.length})`}>
                {groupList.map(basketItem)}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ── Cross-timeframe divergence panel ──
// Scores the CURRENT rolling correlation on each timeframe against that
// timeframe's own history (z-score + percentile), then flags mismatches —
// e.g. hourly stretched while daily/weekly sit inside their normal range.
interface TFEntry {
  key: CorrFrequency;
  label: string;
  loading: boolean;
  res?: PairwiseResult;
}

function tfStats(rolling: { time: string; value: number }[]) {
  const vals = rolling.map((d) => d.value).filter((v) => Number.isFinite(v));
  if (vals.length < 20) return null;
  const last = vals[vals.length - 1];
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((s, v) => s + (v - mean) * (v - mean), 0) / vals.length) || 1e-9;
  const z = (last - mean) / sd;
  const pct = (vals.filter((v) => v <= last).length / vals.length) * 100;
  return { last, mean, sd, z, pct, n: vals.length };
}

function tfStatus(z: number): { label: string; color: string } {
  if (Math.abs(z) >= 2) return { label: "EXTREME", color: "#ef4444" };
  if (Math.abs(z) >= 1) return { label: "STRETCHED", color: "#f59e0b" };
  return { label: "IN LINE", color: "#22c55e" };
}

function TFDivergenceContent({ entries, window, since }: { entries: TFEntry[]; window: number; since: string }) {
  const rows = entries.map((e) => {
    if (e.loading) return { ...e, state: "loading" as const };
    if (!e.res || e.res.error || !e.res.rolling?.length) {
      return { ...e, state: "unavailable" as const, reason: e.res?.error || "no data" };
    }
    // "Statistics use" limits the history here too.
    const stats = tfStats(e.res.rolling.slice(e.res.rollingSampleFrom ?? 0));
    if (!stats) return { ...e, state: "unavailable" as const, reason: "history too short" };
    return { ...e, state: "ok" as const, stats };
  });

  // Mismatch verdicts: one TF stretched/extreme while another is in line.
  const ok = rows.filter((r): r is typeof r & { state: "ok"; stats: NonNullable<ReturnType<typeof tfStats>> } => r.state === "ok");
  const verdicts: string[] = [];
  for (const r of ok) {
    for (const other of ok) {
      if (r.key === other.key) continue;
      if (Math.abs(r.stats.z) >= 1.5 && Math.abs(other.stats.z) < 0.75) {
        verdicts.push(
          `${r.label} correlation is ${r.stats.z > 0 ? "unusually HIGH" : "unusually LOW"} vs its own history (z=${r.stats.z.toFixed(2)}, ${r.stats.pct.toFixed(0)}th pct) while ${other.label} is in line (z=${other.stats.z.toFixed(2)}) — ${r.label.toLowerCase()} looks out of whack.`
        );
      }
    }
  }
  const uniqueVerdicts = Array.from(new Set(verdicts));

  return (
    <div className="h-full overflow-auto p-2 space-y-2 text-[11px] font-mono">
      <div className="text-[9px] text-muted-foreground uppercase tracking-wider">
        Rolling ρ ({window} bars per timeframe) vs its own history<span data-testid="tf-div-since">{since ? ` since ${since}` : ""}</span>
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-border/40 text-[9px] uppercase text-muted-foreground">
            {(["tf", "current", "hist", "z", "pctile", "status"] as const).map((k, i) => {
              const def = TFDIV_COL[k];
              const ctx = { window };
              return (
                <th key={k} className={cn("py-1 align-bottom", i === 0 ? "text-left pr-2" : i === 5 ? "text-right pl-2" : "text-right px-2")} data-testid={`corr-tfdiv-col-${k}`}>
                  <Hinted id={`corr-tfdiv-col-${k}`} hint={helpOf(def, ctx)} span><span>{headerOf(def, ctx)}</span></Hinted>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-border/20" data-testid={`tf-div-row-${r.key}`}>
              <td className="py-1.5 pr-2 font-bold">{r.label}</td>
              {r.state === "loading" ? (
                <td colSpan={5} className="py-1.5 px-2 text-muted-foreground animate-pulse">computing…</td>
              ) : r.state === "unavailable" ? (
                <td colSpan={5} className="py-1.5 px-2 text-muted-foreground dark:text-muted-foreground/85 truncate" title={r.reason}>
                  unavailable — {r.reason}
                </td>
              ) : (
                <>
                  <td className="text-right py-1.5 px-2 font-bold" style={{ color: guardText(corrColor(r.stats!.last)) }}>
                    {r.stats!.last.toFixed(3)}
                  </td>
                  <td className="text-right py-1.5 px-2 text-muted-foreground">
                    {r.stats!.mean.toFixed(2)} ± {r.stats!.sd.toFixed(2)}
                  </td>
                  <td className="text-right py-1.5 px-2 font-bold" style={{ color: guardText(tfStatus(r.stats!.z).color) }}>
                    {r.stats!.z >= 0 ? "+" : ""}{r.stats!.z.toFixed(2)}
                  </td>
                  <td className="text-right py-1.5 px-2">{r.stats!.pct.toFixed(0)}%</td>
                  <td className="text-right py-1.5 pl-2">
                    <span
                      className="px-1.5 py-0.5 rounded text-[9px] font-bold"
                      style={{ color: guardText(tfStatus(r.stats!.z).color), backgroundColor: `${tfStatus(r.stats!.z).color}22` }}
                    >
                      {tfStatus(r.stats!.z).label}
                    </span>
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {uniqueVerdicts.length > 0 ? (
        <div className="border border-amber-500/30 bg-amber-500/5 rounded p-2 space-y-1" data-testid="tf-div-verdicts">
          {uniqueVerdicts.map((v, i) => (
            <div key={i} className="text-amber-400 leading-snug">⚠ {v}</div>
          ))}
        </div>
      ) : ok.length >= 2 ? (
        <div className="text-muted-foreground" data-testid="tf-div-verdicts">
          ✓ All timeframes are in line with their own historical correlation patterns.
        </div>
      ) : null}
      <div className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 leading-snug">
        Each timeframe's current rolling correlation is scored against that timeframe's full history
        (z-score and percentile). A timeframe |z| ≥ 1.5 while another sits |z| &lt; 0.75 flags a
        cross-timeframe mismatch. Windows are in bars of each timeframe (hourly ≈ 60-min bars).
      </div>
    </div>
  );
}

// ── Correlation heatmap matrix ──
function HeatmapMatrix({
  matrix,
  labels,
  pValues,
  lagApplied,
  fullLabels,
}: {
  matrix: number[][];
  labels: string[];
  pValues: number[][];
  /** Lead/lag matrix: the diagonal is real data (autocorrelation), not 1. */
  lagApplied?: boolean;
  /** Untruncated specs ("TICKER:metric") for the click-through to Pairs;
   *  falls back to `labels` when omitted. */
  fullLabels?: string[];
}) {
  // Cell click → Pairs page with that row/column pair loaded. Only for plain
  // ticker and basket legs (MACRO rows have no pair-trade meaning). Basket
  // rows pass their BASKET:<id> token whole — /pairs resolves those natively.
  const pairLeg = (idx: number): { ticker: string; metric: string } | null => {
    const spec = (fullLabels ?? labels)[idx];
    if (!spec || spec.startsWith("MACRO:")) return null;
    if (isBasketSpec(spec)) return { ticker: spec, metric: "close" };
    const [ticker, ...rest] = spec.split(":");
    if (!ticker || !/^[A-Za-z0-9.\-]{1,12}$/.test(ticker)) return null;
    return { ticker: ticker.toUpperCase(), metric: rest.join(":") || "close" };
  };
  return (
    <div className="overflow-auto max-h-[70vh]" data-scroll-table="">
      <table className="text-[10px] font-mono border-collapse">
        <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
          <tr>
            <th className="p-1 border border-border/30 bg-card sticky left-0 z-30" />
            {labels.map((l, i) => (
              <th key={i} className="p-1 border border-border/30 bg-card/50 text-muted-foreground whitespace-nowrap max-w-[80px] truncate" title={l}>
                {formatSpec(l)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row, i) => (
            <tr key={i}>
              <td className="p-1 border border-border/30 bg-card font-semibold text-muted-foreground whitespace-nowrap sticky left-0 z-10" title={labels[i]}>
                {formatSpec(labels[i])}
                {(() => {
                  const cs = chartSymOfSpec((fullLabels ?? labels)[i]);
                  return cs ? <OpenInChartsButton ticker={cs.ticker} label={cs.label} source="Correlation" testId={`corr-matrix-open-charts-${cs.ticker}-${i}`} className="ml-1" /> : null;
                })()}
              </td>
              {row.map((val, j) => {
                const trivialDiag = i === j && !lagApplied;
                const cell = trivialDiag
                  ? { backgroundColor: "rgb(var(--ink) / 0.05)", color: "rgb(var(--ink) / 0.3)" }
                  : heatCellStyle(val);
                const A = i !== j ? pairLeg(i) : null;
                const B = i !== j ? pairLeg(j) : null;
                const clickable = !!A && !!B;
                return (
                  <td
                    key={j}
                    className={`p-1 border border-border/30 text-center ${clickable ? "cursor-pointer hover:outline hover:outline-1 hover:outline-primary/70" : ""}`}
                    style={{ backgroundColor: cell.backgroundColor }}
                    onClick={clickable ? () => navigateToPairs(A!.ticker, B!.ticker, A!.metric) : undefined}
                    title={`${formatSpec(labels[i])} × ${formatSpec(labels[j])}: ${val.toFixed(4)} (p=${pValues[i][j].toFixed(4)})${i === j && lagApplied ? " — autocorrelation at the applied lag" : ""}${clickable ? " — click to open in Pairs" : ""}`}
                  >
                    <span style={{ color: guardText(cell.color), fontWeight: cell.fontWeight }}>
                      {trivialDiag ? "1.00" : val.toFixed(2)}
                    </span>
                    {!trivialDiag && pValues[i][j] > 0.05 && (
                      <span className="text-[8px] block" style={{ color: cell.fontWeight ? "rgb(var(--ink) / 0.65)" : "rgb(var(--c-slate-400) / 0.4)" }}>ns</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Strongest lag: max |value| among significant lags (|v| > 1.96/√n), else
// the overall max, flagged as not significant.
function strongestAcfLag(data: { lag: number; value: number }[], nObs: number) {
  if (data.length === 0 || nObs <= 0) return null;
  const sig = 1.96 / Math.sqrt(nObs);
  const pool = data.filter((d) => Math.abs(d.value) > sig);
  const from = pool.length ? pool : data;
  const best = from.reduce((a, b) => (Math.abs(b.value) > Math.abs(a.value) ? b : a));
  return { ...best, isSignificant: pool.length > 0 };
}

// ── ACF Bar Chart (canvas) ──
function ACFChart({
  data,
  nObs,
  title,
  height = 120,
  hideTitle,
}: {
  data: { lag: number; value: number }[];
  nObs: number;
  title: string;
  height?: number;
  hideTitle?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const strongest = useMemo(() => strongestAcfLag(data, nObs), [data, nObs]);
  const theme = useResolvedTheme();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || data.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const ct = chartTheme(theme);

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = height;
    const pad = { top: 10, bottom: 20, left: 35, right: 10 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    ctx.clearRect(0, 0, w, h);

    // Auto-scale: returns-mode ACFs live in ±0.1 — a fixed ±1 axis hides them.
    const se = 1 / Math.sqrt(nObs);
    const maxAbs = Math.max(...data.map((d) => Math.abs(d.value)), 1.96 * se);
    const yMax = Math.min(1, Math.max(0.05, maxAbs * 1.25));
    const scaleY = (v: number) => (v / yMax) * (plotH / 2);

    // Draw zero line
    const yCenter = pad.top + plotH / 2;
    ctx.strokeStyle = ct.ink(0.15);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, yCenter);
    ctx.lineTo(w - pad.right, yCenter);
    ctx.stroke();

    // Draw significance bands (95%)
    const sigUpper = yCenter - scaleY(1.96 * se);
    const sigLower = yCenter + scaleY(1.96 * se);
    ctx.strokeStyle = "rgba(239, 68, 68, 0.3)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(pad.left, sigUpper);
    ctx.lineTo(w - pad.right, sigUpper);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pad.left, sigLower);
    ctx.lineTo(w - pad.right, sigLower);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw bars (strongest lag highlighted)
    const barWidth = Math.max(2, plotW / data.length - 2);
    data.forEach((d, i) => {
      const x = pad.left + (i / data.length) * plotW + (plotW / data.length - barWidth) / 2;
      const barH = scaleY(d.value);
      const y = d.value >= 0 ? yCenter - barH : yCenter;
      ctx.fillStyle =
        strongest && d.lag === strongest.lag
          ? "#e879f9"
          : Math.abs(d.value) > 1.96 * se
            ? "#0ea5e9"
            : "rgba(14, 165, 233, 0.4)";
      ctx.fillRect(x, y, barWidth, Math.abs(barH));
    });

    // Y-axis labels
    ctx.fillStyle = ct.text;
    ctx.font = "9px 'JetBrains Mono', monospace";
    ctx.textAlign = "right";
    const yLabel = yMax >= 1 ? "1.0" : yMax.toFixed(2);
    ctx.fillText(yLabel, pad.left - 4, pad.top + 6);
    ctx.fillText("0", pad.left - 4, yCenter + 3);
    ctx.fillText(`-${yLabel}`, pad.left - 4, h - pad.bottom);

    // X-axis labels
    ctx.textAlign = "center";
    const xStep = data.length > 30 ? 10 : 5;
    for (let i = 0; i < data.length; i += xStep) {
      const x = pad.left + ((i + 0.5) / data.length) * plotW;
      ctx.fillText(String(data[i].lag), x, h - 4);
    }
  }, [data, nObs, height, strongest, theme]);

  if (hideTitle) {
    return <canvas ref={canvasRef} style={{ width: "100%", height }} className="block" />;
  }
  return (
    <div className="border border-border/30">
      <div className="px-3 py-1 bg-card/50 flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
          {title}
        </span>
        {strongest && (
          <span className="text-[10px] font-mono" data-testid="acf-strongest">
            <span className="text-muted-foreground">strongest </span>
            <span style={{ color: guardText(TW_FUCHSIA_400) }}>
              lag {strongest.lag} ({strongest.value >= 0 ? "+" : ""}{strongest.value.toFixed(3)})
            </span>
            {!strongest.isSignificant && <span className="text-muted-foreground"> n.s.</span>}
          </span>
        )}
      </div>
      <canvas ref={canvasRef} style={{ width: "100%", height }} className="block" />
    </div>
  );
}

// ── Cross-correlation Bar Chart (canvas) ──
function CrossCorrChart({
  data,
  labelA,
  labelB,
  height = 140,
  hideTitle,
  selectedLag,
  onSelectLag,
}: {
  data: { lag: number; value: number }[];
  labelA: string;
  labelB: string;
  height?: number;
  hideTitle?: boolean;
  /** Currently applied pairwise lag — highlighted on the profile. */
  selectedLag?: number | null;
  /** Click a bar to apply that lag to the whole pairwise analysis. */
  onSelectLag?: (lag: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const handleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onSelectLag || data.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const pad = { left: 35, right: 10 };
    const plotW = rect.width - pad.left - pad.right;
    if (plotW <= 0) return;
    const idx = Math.max(0, Math.min(data.length - 1, Math.floor(((x - pad.left) / plotW) * data.length)));
    onSelectLag(data[idx].lag);
  }, [onSelectLag, data]);
  const theme = useResolvedTheme();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || data.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const ct = chartTheme(theme);

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = height;
    const pad = { top: 10, bottom: 22, left: 35, right: 10 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    ctx.clearRect(0, 0, w, h);

    const yCenter = pad.top + plotH / 2;
    ctx.strokeStyle = ct.ink(0.15);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, yCenter);
    ctx.lineTo(w - pad.right, yCenter);
    ctx.stroke();

    // Vertical line at lag=0
    const lag0Idx = data.findIndex(d => d.lag === 0);
    if (lag0Idx >= 0) {
      const x0 = pad.left + ((lag0Idx + 0.5) / data.length) * plotW;
      ctx.strokeStyle = ct.ink(0.2);
      ctx.beginPath();
      ctx.moveTo(x0, pad.top);
      ctx.lineTo(x0, h - pad.bottom);
      ctx.stroke();
    }

    const barWidth = Math.max(3, plotW / data.length - 1);
    data.forEach((d, i) => {
      const x = pad.left + (i / data.length) * plotW + (plotW / data.length - barWidth) / 2;
      const barH = d.value * (plotH / 2);
      const y = d.value >= 0 ? yCenter - barH : yCenter;
      ctx.fillStyle =
        selectedLag != null && selectedLag !== 0 && d.lag === selectedLag
          ? "#e879f9"
          : d.lag === 0
            ? "#f59e0b"
            : d.value >= 0 ? "rgba(34, 197, 94, 0.6)" : "rgba(239, 68, 68, 0.6)";
      ctx.fillRect(x, y, barWidth, Math.abs(barH));
      // Outline the applied-lag bar so it reads even at small sizes
      if (selectedLag != null && selectedLag !== 0 && d.lag === selectedLag) {
        ctx.strokeStyle = "#e879f9";
        ctx.lineWidth = 1;
        ctx.strokeRect(x - 1, pad.top, barWidth + 2, plotH);
      }
    });

    // Labels
    ctx.fillStyle = ct.text;
    ctx.font = "9px 'JetBrains Mono', monospace";
    ctx.textAlign = "right";
    ctx.fillText("1.0", pad.left - 4, pad.top + 6);
    ctx.fillText("0", pad.left - 4, yCenter + 3);
    ctx.fillText("-1.0", pad.left - 4, h - pad.bottom);

    ctx.textAlign = "center";
    for (let i = 0; i < data.length; i += 5) {
      const x = pad.left + ((i + 0.5) / data.length) * plotW;
      ctx.fillText(String(data[i].lag), x, h - 4);
    }

    // Lag direction labels
    ctx.font = "8px 'JetBrains Mono', monospace";
    ctx.fillStyle = ct.theme === "dark" ? "#94a3b8" : "#475569"; // slate-400 / slate-600
    ctx.textAlign = "left";
    ctx.fillText(`← ${labelA} leads`, pad.left + 2, h - pad.bottom + 14);
    ctx.textAlign = "right";
    ctx.fillText(`${labelB} leads →`, w - pad.right - 2, h - pad.bottom + 14);
  }, [data, labelA, labelB, height, selectedLag, theme]);

  if (hideTitle) {
    return (
      <canvas
        ref={canvasRef}
        style={{ width: "100%", height, cursor: onSelectLag ? "pointer" : undefined }}
        className="block"
        onClick={handleClick}
        title={onSelectLag ? "Click a bar to apply that lag to the analysis" : undefined}
        data-testid="crosscorr-canvas"
      />
    );
  }
  return (
    <div className="border border-border/30">
      <div className="px-3 py-1 bg-card/50">
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
          Cross-Correlation (Lag {data[0]?.lag} to {data[data.length - 1]?.lag})
        </span>
      </div>
      <canvas ref={canvasRef} style={{ width: "100%", height }} className="block" />
    </div>
  );
}

// ── Scatter canvas ──
function ScatterCanvas({
  data,
  labelX,
  labelY,
  beta,
  alpha,
  height = 250,
  hideTitle,
}: {
  data: { x: number; y: number; date: string }[];
  labelX: string;
  labelY: string;
  beta: number;
  alpha: number;
  height?: number;
  hideTitle?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const theme = useResolvedTheme();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || data.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const ct = chartTheme(theme);

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = height;
    const pad = { top: 10, bottom: 30, left: 50, right: 10 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    ctx.clearRect(0, 0, w, h);

    // Compute bounds
    const xs = data.map(d => d.x);
    const ys = data.map(d => d.y);
    const xMin = Math.min(...xs), xMax = Math.max(...xs);
    const yMin = Math.min(...ys), yMax = Math.max(...ys);
    const xRange = xMax - xMin || 1;
    const yRange = yMax - yMin || 1;
    const xPad = xRange * 0.05;
    const yPad = yRange * 0.05;

    const toX = (v: number) => pad.left + ((v - xMin + xPad) / (xRange + 2 * xPad)) * plotW;
    const toY = (v: number) => pad.top + plotH - ((v - yMin + yPad) / (yRange + 2 * yPad)) * plotH;

    // Grid
    ctx.strokeStyle = ct.ink(0.06);
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (i / 4) * plotH;
      ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(w - pad.right, y); ctx.stroke();
      const x = pad.left + (i / 4) * plotW;
      ctx.beginPath(); ctx.moveTo(x, pad.top); ctx.lineTo(x, h - pad.bottom); ctx.stroke();
    }

    // Zero lines
    if (xMin < 0 && xMax > 0) {
      const zx = toX(0);
      ctx.strokeStyle = ct.ink(0.15);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(zx, pad.top); ctx.lineTo(zx, h - pad.bottom); ctx.stroke();
    }
    if (yMin < 0 && yMax > 0) {
      const zy = toY(0);
      ctx.strokeStyle = ct.ink(0.15);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad.left, zy); ctx.lineTo(w - pad.right, zy); ctx.stroke();
    }

    // Regression line
    const regX1 = xMin - xPad;
    const regX2 = xMax + xPad;
    const regY1 = alpha + beta * regX1;
    const regY2 = alpha + beta * regX2;
    ctx.strokeStyle = "rgba(245, 158, 11, 0.6)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 3]);
    ctx.beginPath();
    ctx.moveTo(toX(regX1), toY(regY1));
    ctx.lineTo(toX(regX2), toY(regY2));
    ctx.stroke();
    ctx.setLineDash([]);

    // Points
    data.forEach(d => {
      ctx.beginPath();
      ctx.arc(toX(d.x), toY(d.y), 2.5, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(14, 165, 233, 0.5)";
      ctx.fill();
    });

    // Axis labels
    ctx.fillStyle = ct.text;
    ctx.font = "9px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText(labelX, pad.left + plotW / 2, h - 4);
    ctx.textAlign = "right";
    for (let i = 0; i <= 4; i++) {
      const val = yMin - yPad + (yRange + 2 * yPad) * (1 - i / 4);
      ctx.fillText(val.toFixed(4), pad.left - 4, pad.top + (i / 4) * plotH + 3);
    }
  }, [data, beta, alpha, height, labelX, labelY, theme]);

  if (hideTitle) {
    return <canvas ref={canvasRef} style={{ width: "100%", height }} className="block" />;
  }
  return (
    <div className="border border-border/30">
      <div className="px-3 py-1 bg-card/50">
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
          Scatter: {labelY} vs {labelX}
        </span>
      </div>
      <canvas ref={canvasRef} style={{ width: "100%", height }} className="block" />
    </div>
  );
}

// ── Chart maximize wrapper for canvas-based charts ──
function CanvasChartWrapper({
  title,
  children,
  chartId,
  isMaximized,
  onMaximize,
  height,
  headerRight,
}: {
  title: string;
  children: (h: number) => React.ReactNode;
  chartId: string;
  isMaximized: boolean;
  onMaximize: (id: string | null) => void;
  height: number;
  headerRight?: React.ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: height });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height: h } = entry.contentRect;
        if (h > 0) setSize({ w: Math.round(width), h: Math.round(h) });
      }
    });
    ro.observe(el);
    const h = el.clientHeight;
    if (h > 0) setSize({ w: Math.round(el.clientWidth), h });
    return () => ro.disconnect();
  }, []);

  return (
    <div
      className="border border-border/30 flex flex-col h-full min-h-0"
      onDoubleClick={(e) => {
        e.stopPropagation();
        onMaximize(isMaximized ? null : chartId);
      }}
    >
      <div className="flex items-center gap-2 px-3 py-1 bg-card/50 flex-shrink-0">
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider truncate">
          {title}
        </span>
        <div className="flex-1" />
        {headerRight}
        <Hinted id="corr-pane-maximize"><button
          className="text-muted-foreground dark:text-muted-foreground/85 hover:text-muted-foreground p-0.5"
          onClick={(e) => { e.stopPropagation(); onMaximize(isMaximized ? null : chartId); }}
          data-testid={`corr-pane-maximize-${chartId}`}
        >
          {isMaximized ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
        </button></Hinted>
      </div>
      <div ref={containerRef} className="flex-1 min-h-0 overflow-hidden">
        {/* Key on measured size so canvas children redraw on any resize */}
        <div key={`${size.w}x${size.h}`}>{children(size.h)}</div>
      </div>
    </div>
  );
}

// ── Charts-style ticker picker: classification chip carousel + searchable list ──
function TickerClassSelect({
  value,
  onChange,
  tickers,
  testId,
  hint,
}: {
  value: string;
  onChange: (ticker: string) => void;
  tickers: TickerMeta[];
  testId: string;
  /** Hover hint; falls back to the catalog entry for `testId`, then the generic picker text. */
  hint?: Hint;
}) {
  const [open, setOpen] = useState(false);
  const [classFilters, setClassFilters] = useState<ClassFilters>(() => emptyClassFilters());
  const [customTicker, setCustomTicker] = useState("");
  const [pool, setPool] = useState<ScopeSource>("workbook");
  const onGlobal = pool === "global";

  const classOptions = useMemo(() => {
    const opts: Record<string, Set<string>> = {};
    for (const f of CLASS_FIELDS) opts[f.key] = new Set();
    for (const t of tickers) {
      for (const f of CLASS_FIELDS) {
        const v = (t as any)[f.key];
        if (v) opts[f.key].add(v);
      }
    }
    const out: Record<string, string[]> = {};
    for (const f of CLASS_FIELDS) out[f.key] = [...opts[f.key]].sort();
    return out;
  }, [tickers]);

  // Classification levels AND custom tag columns (docs/custom-tags-plan.md).
  const tagVersion = useTagVersion();
  const filteredTickers = useMemo(() => {
    const keys = activeFilterKeys(classFilters);
    return keys.length ? tickers.filter((t) => matchesFilterKeys(t, classFilters, keys)) : tickers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickers, classFilters, tagVersion]);

  const anyActive = activeFilterKeys(classFilters).length > 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hinted id={testId} hint={hint ?? getHint(testId) ?? CORR_PARTS["ticker-select"]} className="w-full"><PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="w-full h-7 justify-between px-2 text-[11px] font-mono" data-testid={testId}>
          <span className="truncate">{value || "Select ticker"}</span>
          <span className="flex items-center gap-1 flex-shrink-0 ml-1">
            {anyActive && <Filter className="w-2.5 h-2.5 text-primary" />}
            <ChevronsUpDown className="w-3 h-3 opacity-50" />
          </span>
        </Button>
      </PopoverTrigger></Hinted>
      <PopoverContent className="w-auto min-w-[340px] max-w-[560px] p-0" align="start">
        <div className="p-1.5 border-b border-border">
          <SourceToggle scope={{ source: pool, setSource: setPool, testIdPrefix: `${testId}-pool` }} />
        </div>
        {/* Classification chips — same carousel filters as the Charts-tab ticker selector */}
        {!onGlobal && (() => {
          const shownFields = visibleLevelsOf(CLASS_FIELDS).filter((f) => (classOptions[f.key]?.length ?? 0) > 0);
          if (shownFields.length === 0 && tickers.length === 0) return null;
          return (
            <div className="flex flex-wrap items-center gap-1 p-1.5 border-b border-border">
              {shownFields.map((f) => (
                <FilterDropdown
                  key={f.key}
                  label={f.label}
                  options={classOptions[f.key] || []}
                  selected={classFilters[f.key] || new Set()}
                  onChange={(next) => setClassFilters({ ...classFilters, [f.key]: next })}
                  testId={`${testId}-filter-${f.key}`}
                />
              ))}
              <TagFilterDropdowns pool={tickers} filters={classFilters} onChange={(k, next) => setClassFilters({ ...classFilters, [k]: next })} testIdPrefix={testId} />
              {anyActive && (
                <Hinted id={`${testId}-filter-clear`} hint={CORR_PARTS["leg-ticker-filter-clear"]}><button
                  onClick={() => setClassFilters(emptyClassFilters())}
                  className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-muted-foreground hover:text-destructive"
                  data-testid={`${testId}-filter-clear`}
                >
                  <X className="w-2.5 h-2.5" />
                  Clear
                </button></Hinted>
              )}
            </div>
          );
        })()}
        {onGlobal ? (
          <GlobalNamePicker onPick={(t) => { onChange(t); setOpen(false); }} testId={testId} />
        ) : (
        <Command>
          <CommandInput placeholder="Search ticker or name..." className="h-8 text-xs" />
          <CommandList className="max-h-[300px]">
            <CommandEmpty>No ticker found.</CommandEmpty>
            <CommandGroup>
              {filteredTickers.map((t) => (
                <CommandItem
                  key={t.ticker}
                  value={`${t.ticker} ${t.name} ${t.subindustry ?? ""} ${tagSearchText(t)}`}
                  onSelect={() => { onChange(t.ticker); setOpen(false); }}
                  className="text-xs"
                >
                  <Check className={`w-3 h-3 mr-1.5 flex-shrink-0 ${value === t.ticker ? "opacity-100" : "opacity-0"}`} />
                  <span className="font-mono font-semibold mr-2">{t.ticker}</span>
                  <span className="text-muted-foreground whitespace-nowrap">{t.name}</span>
                  <TagPills row={t} className="ml-2" />
                  {t.subindustry && (
                    <span className="ml-auto pl-3 text-[10px] text-muted-foreground dark:text-muted-foreground/85 whitespace-nowrap">{t.subindustry}</span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        )}
        <div className="border-t border-border/30 p-1.5">
          <Hinted id={`${testId}-custom`} hint={CORR_PARTS["leg-ticker-custom"]}><Input
            className="h-6 text-[11px] font-mono"
            placeholder="Custom ticker (e.g. LMT) — press Enter"
            value={customTicker}
            onChange={(e) => setCustomTicker(e.target.value.toUpperCase().trim())}
            onKeyDown={(e) => {
              if (e.key === "Enter" && customTicker) {
                onChange(customTicker);
                setCustomTicker("");
                setOpen(false);
              }
            }}
            data-testid={`${testId}-custom`}
          /></Hinted>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ── Inline transform picker (matrix/universe tabs — applies to every series) ──
function TransformControl({
  value,
  onChange,
  testId,
}: {
  value: LegTransform | null;
  onChange: (t: LegTransform | null) => void;
  testId: string;
}) {
  const kind = value?.kind ?? "none";
  return (
    <div className="flex items-center gap-1.5">
      <Select
        value={kind}
        onValueChange={(v) => {
          if (v === "none") { onChange(null); return; }
          const def = TRANSFORM_KINDS.find((k) => k.value === v)!;
          onChange({ kind: v as LegTransform["kind"], period: value && value.kind === v ? value.period : def.defaultPeriod });
        }}
      >
        <Hinted id={testId} hint={getHint(testId) ?? CORR_PARTS["leg-transform"]} className="flex-1"><SelectTrigger className="h-6 text-[11px] flex-1" data-testid={testId}>
          <SelectValue />
        </SelectTrigger></Hinted>
        <SelectContent>
          {TRANSFORM_KINDS.map((k) => (
            <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {value && (
        <>
          <Hinted id={`${testId}-period`} hint={CORR_PARTS["transform-period"]}><Input
            type="number"
            min={2}
            max={500}
            value={String(value.period)}
            onChange={(e) => {
              const p = parseInt(e.target.value);
              if (Number.isFinite(p)) onChange({ ...value, period: Math.max(2, Math.min(500, p)) });
            }}
            className="h-6 w-[60px] text-[11px] font-mono px-1.5"
            data-testid={`${testId}-period`}
          /></Hinted>
          <span className="text-[9px] text-muted-foreground">bars</span>
        </>
      )}
    </div>
  );
}

// ── Inline lag picker (matrix/universe tabs) ──
function LagControl({
  value,
  onChange,
  testId,
  hint,
}: {
  value: string;
  onChange: (v: string) => void;
  testId: string;
  hint: string;
}) {
  const num = Math.round(parseInt(value) || 0);
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <Hinted id={`${testId}-dec`} hint={CORR_PARTS["lag-dec"]}><Button variant="outline" size="sm" className="h-6 w-6 p-0 text-[12px]"
          onClick={() => onChange(String(num - 1))} data-testid={`${testId}-dec`}>−</Button></Hinted>
        <Hinted id={testId} hint={getHint(testId) ?? { does: hint }}><Input
          type="number"
          min={-250}
          max={250}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-6 w-[70px] text-[11px] font-mono px-1.5 text-center"
          data-testid={testId}
        /></Hinted>
        <Hinted id={`${testId}-inc`} hint={CORR_PARTS["lag-inc"]}><Button variant="outline" size="sm" className="h-6 w-6 p-0 text-[12px]"
          onClick={() => onChange(String(num + 1))} data-testid={`${testId}-inc`}>+</Button></Hinted>
        {num !== 0 && (
          <Hinted id={`${testId}-reset`} hint={CORR_PARTS["lag-reset"]}><Button variant="ghost" size="sm" className="h-6 px-1.5 text-[10px]"
            onClick={() => onChange("0")} data-testid={`${testId}-reset`}>reset</Button></Hinted>
        )}
      </div>
      <div className="text-[9px] text-muted-foreground leading-snug">{hint}</div>
    </div>
  );
}

// ── Series Picker Component ──
function SeriesPicker({
  label,
  value,
  onChange,
  tickers,
  macroCatalog,
  baskets,
  testId,
  transform,
  onTransformChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  tickers: TickerMeta[];
  macroCatalog: MacroSeriesMeta[];
  /** When provided, a "Basket" source appears (leg = weighted aggregate close).
   *  Omit on surfaces whose downstream can't resolve BASKET: specs. */
  baskets?: Basket[];
  testId: string;
  /** Optional per-leg technical transform (RSI/SMA/… applied to the series). */
  transform?: LegTransform | null;
  onTransformChange?: (t: LegTransform | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [sourceType, setSourceType] = useState<"stock" | "macro" | "basket">(
    value.startsWith("MACRO:") ? "macro" : isBasketSpec(value) ? "basket" : "stock"
  );
  const [ticker, setTicker] = useState(() => {
    if (!value.startsWith("MACRO:") && !isBasketSpec(value)) {
      const parts = value.split(":");
      return parts[0] || "";
    }
    return "";
  });
  const [basketId, setBasketId] = useState(() => (isBasketSpec(value) ? basketSpecId(value) : ""));
  const [metric, setMetric] = useState(() => {
    if (value.startsWith("MACRO:")) return value.replace("MACRO:", "");
    if (isBasketSpec(value)) return "close";
    const parts = value.split(":");
    return parts.slice(1).join(":") || "close";
  });
  const [tKind, setTKind] = useState<LegTransform["kind"] | "none">(transform?.kind ?? "none");
  const [tPeriod, setTPeriod] = useState(String(transform?.period ?? 14));

  const macroByCat = useMemo(() => {
    const map: Record<string, MacroSeriesMeta[]> = {};
    for (const s of macroCatalog) {
      if (!map[s.category]) map[s.category] = [];
      map[s.category].push(s);
    }
    return map;
  }, [macroCatalog]);

  const handleApply = useCallback(() => {
    if (sourceType === "macro") {
      if (metric) onChange(`MACRO:${metric}`);
    } else if (sourceType === "basket") {
      if (basketId) onChange(`${BASKET_SPEC_PREFIX}${basketId}`);
    } else {
      // A handed-off metric the universe doesn't know falls back to close.
      const resolvedMetric = metricUniverseFrom(tickers as Array<{ metrics?: string[] }>).includes(metric) ? metric : "close";
      if (ticker) onChange(`${ticker}:${resolvedMetric}`);
    }
    if (onTransformChange) {
      const p = Math.max(2, Math.min(500, parseInt(tPeriod) || 14));
      onTransformChange(tKind === "none" ? null : { kind: tKind, period: p });
    }
    setOpen(false);
  }, [sourceType, ticker, basketId, metric, onChange, tickers, onTransformChange, tKind, tPeriod]);

  return (
    <div className="space-y-1">
      <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">{label}</div>
      <Popover open={open} onOpenChange={setOpen}>
        <Hinted id={testId} hint={getHint(testId) ?? CORR_PARTS["leg-trigger"]} className="w-full"><PopoverTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="w-full h-7 justify-between px-2 text-[11px] font-mono"
            data-testid={testId}
          >
            <span className="truncate">{value ? legLabel(value, transform) : "Select series..."}</span>
            <ChevronsUpDown className="w-3 h-3 ml-1 opacity-50 flex-shrink-0" />
          </Button>
        </PopoverTrigger></Hinted>
        <PopoverContent className="w-[380px] p-2 space-y-2" align="start">
          {/* Source type toggle */}
          <div className="flex gap-1">
            <Hinted id={`${testId}-source-stock`} hint={CORR_PARTS["leg-source-stock"]} className="flex-1"><Button
              variant={sourceType === "stock" ? "default" : "secondary"}
              size="sm"
              className="flex-1 h-6 text-[10px]"
              onClick={() => { setSourceType("stock"); setMetric("close"); }}
              data-testid={`${testId}-source-stock`}
            >
              <TrendingUp className="w-3 h-3 mr-1" /> Stock
            </Button></Hinted>
            <Hinted id={`${testId}-source-macro`} hint={CORR_PARTS["leg-source-macro"]} className="flex-1"><Button
              variant={sourceType === "macro" ? "default" : "secondary"}
              size="sm"
              className="flex-1 h-6 text-[10px]"
              onClick={() => { setSourceType("macro"); setMetric(""); }}
              data-testid={`${testId}-source-macro`}
            >
              <Activity className="w-3 h-3 mr-1" /> Macro
            </Button></Hinted>
            {baskets && (
              <Hinted id={`${testId}-source-basket`} hint={CORR_PARTS["leg-source-basket"]} className="flex-1"><Button
                variant={sourceType === "basket" ? "default" : "secondary"}
                size="sm"
                className="flex-1 h-6 text-[10px]"
                onClick={() => setSourceType("basket")}
                data-testid={`${testId}-source-basket`}
              >
                <Star className="w-3 h-3 mr-1" /> Basket
              </Button></Hinted>
            )}
          </div>

          {sourceType === "stock" ? (
            <>
              {/* Ticker picker — Charts-style classification carousel + search */}
              <TickerClassSelect
                value={ticker}
                onChange={setTicker}
                tickers={tickers}
                testId={`${testId}-ticker`}
                hint={CORR_PARTS["leg-ticker"]}
              />
              {/* App-wide searchable picker, scoped to what this name has current data for */}
              <MetricPicker
                value={metric}
                onChange={setMetric}
                symbols={[ticker]}
                dense="transforms"
                testId={`${testId}-metric`}
                triggerClassName="w-full h-7 font-mono text-[11px]"
              />
            </>
          ) : sourceType === "basket" ? (
            <>
              {/* Basket picker — weighted aggregate close of the basket's members */}
              <BasketSelect
                baskets={baskets ?? []}
                value={basketId}
                onChange={setBasketId}
                testId={`${testId}-basket`}
                hint={CORR_PARTS["leg-basket"]}
              />
              <div className="text-[9px] text-muted-foreground leading-snug">
                Correlates the basket's weighted aggregate price (close-only — no metric picker).
              </div>
            </>
          ) : (
            /* Macro series — searchable, grouped by category */
            <Command className="border border-border/40 rounded">
              <CommandInput placeholder="Search macro series..." className="h-8 text-xs" />
              <CommandList className="max-h-[300px]">
                <CommandEmpty>No series found.</CommandEmpty>
                {Object.entries(macroByCat).map(([cat, items]) => (
                  <CommandGroup key={cat} heading={cat}>
                    {items.map((s) => (
                      <CommandItem
                        key={s.id}
                        value={`${s.label} ${s.id} ${cat}`}
                        onSelect={() => setMetric(s.id)}
                        className="text-xs"
                      >
                        <Check className={`w-3 h-3 mr-1.5 flex-shrink-0 ${metric === s.id ? "opacity-100" : "opacity-0"}`} />
                        <span className="whitespace-nowrap">{s.label}</span>
                        <span className="ml-auto pl-3 text-[9px] text-muted-foreground dark:text-muted-foreground/85">{s.freq}</span>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                ))}
              </CommandList>
            </Command>
          )}

          {/* Per-leg technical transform — correlate RSI/SMA/… of the series */}
          {onTransformChange && (
            <div className="space-y-1 border-t border-border/30 pt-2">
              <div className="text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">
                Transform (indicator on this series)
              </div>
              <div className="flex items-center gap-1.5">
                <Select value={tKind} onValueChange={(v) => {
                  setTKind(v as any);
                  const def = TRANSFORM_KINDS.find((k) => k.value === v);
                  if (def && v !== "none") setTPeriod(String(def.defaultPeriod));
                }}>
                  <Hinted id={`${testId}-transform`} hint={CORR_PARTS["leg-transform"]} className="flex-1"><SelectTrigger className="h-6 text-[11px] flex-1" data-testid={`${testId}-transform`}>
                    <SelectValue />
                  </SelectTrigger></Hinted>
                  <SelectContent>
                    {TRANSFORM_KINDS.map((k) => (
                      <SelectItem key={k.value} value={k.value}>{k.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {tKind !== "none" && (
                  <>
                    <Hinted id={`${testId}-transform-period`} hint={CORR_PARTS["leg-transform-period"]}><Input
                      type="number"
                      min={2}
                      max={500}
                      value={tPeriod}
                      onChange={(e) => setTPeriod(e.target.value)}
                      className="h-6 w-[60px] text-[11px] font-mono px-1.5"
                      data-testid={`${testId}-transform-period`}
                    /></Hinted>
                    <span className="text-[9px] text-muted-foreground">bars</span>
                  </>
                )}
              </div>
              {tKind !== "none" && (
                <div className="text-[9px] text-muted-foreground leading-snug">
                  Oscillator transforms (RSI, Z-Score) are usually studied in Levels or Simple Changes mode.
                </div>
              )}
            </div>
          )}

          <Hinted id={`${testId}-apply`} hint={CORR_PARTS["leg-apply"]} className="w-full"><Button size="sm" className="w-full h-6 text-[10px]" onClick={handleApply} data-testid={`${testId}-apply`}>Apply</Button></Hinted>
        </PopoverContent>
      </Popover>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════
// ── MAIN CORRELATION PAGE ──
// ═══════════════════════════════════════════════════════════════
// Stable empty indicator set for panes with none: a fresh `{}` per render is a
// new dep for ChartPane's series-sync effect → every pane re-set all its data
// on every page render (drags, hover, workspace pushes).
const NO_INDICATORS: ActiveIndicators = Object.freeze({}) as ActiveIndicators;
const ROLLING_WINDOWS = [30, 60, 120, 252] as const;
/** Rolling-window preset label in the active bar frequency's units. */
function rollingWindowLabel(w: number, freq: string): string {
  const unit = freq === "hourly" ? "h" : freq === "weekly" ? "w" : freq === "monthly" ? "mo" : freq === "quarterly" ? "q" : "d";
  const ann = freq === "daily" && w === 252 ? " (1Y)" : freq === "monthly" && w >= 12 ? ` (${(w / 12).toFixed(0)}Y)` : freq === "quarterly" ? ` (${(w / 4).toFixed(0)}Y)` : "";
  return `${w}${unit}${ann}`;
}

// Macro Sensitivity "Corr →" hand-off (key written by pages/MacroSensitivity).
// Read BEFORE the first render so the page mounts straight onto the handed-off
// pair / frequency / range: rendering the defaults first and swapping series
// afterwards left the LWC panes on the old daily logical range, i.e. zoomed into
// the last bar or two of the new (shorter) weekly series. The key is consumed
// on read; the parsed value is memoised briefly so StrictMode's double-invoked
// initializer sees the same hand-off.
interface CorrHandoff {
  specA: string; specB: string; until: number;
  mode?: string; freq?: CorrFrequency; window?: number; timeRange?: string;
  /** Statistics' lookback and lead/lag of the run it came from. */
  sample?: CorrSample; lag?: number;
  /** How the run measured its metric's change. */
  changeA?: ChangeMode;
}
/** How much history the Pair tab's statistics use (rolling lines always use all of it). */
export type CorrSample = "all" | "1y" | "3y" | "5y" | "10y";
const CORR_SAMPLES: { key: CorrSample; label: string }[] = [{ key: "all", label: "All" }, { key: "1y", label: "1Y" }, { key: "3y", label: "3Y" }, { key: "5y", label: "5Y" }, { key: "10y", label: "10Y" }];
const asCorrSample = (v: unknown): CorrSample => (CORR_SAMPLES.some((s) => s.key === v) ? (v as CorrSample) : "all");
let _corrHandoffMemo: { at: number; value: CorrHandoff | null } | null = null;
function takeCorrHandoff(): CorrHandoff | null {
  if (_corrHandoffMemo && Date.now() - _corrHandoffMemo.at < 1000) return _corrHandoffMemo.value;
  let value: CorrHandoff | null = null;
  try {
    const raw = sessionStorage.getItem("reit-viz:corr-handoff");
    sessionStorage.removeItem("reit-viz:corr-handoff");
    const h = raw ? JSON.parse(raw) : null;
    if (typeof h?.specA === "string" && typeof h?.specB === "string") {
      value = {
        specA: h.specA, specB: h.specB, until: Date.now() + 10000,
        mode: ["returns", "changes", "levels", "sensitivity"].includes(h.mode) ? h.mode : undefined,
        freq: h.freq === "hourly" ? undefined : asCorrFreq(h.freq),
        window: Number.isFinite(h.window) && h.window >= 5 && h.window <= 2520 ? Math.round(h.window) : undefined,
        timeRange: ["1Y", "3Y", "5Y", "YTD", "all"].includes(h.timeRange) ? h.timeRange : undefined,
        sample: asCorrSample(h.sample),
        lag: Number.isInteger(h.lag) && Math.abs(h.lag) <= 500 ? h.lag : 0,
        changeA: parseChangeParam(h.changeA),
      };
    }
  } catch { /* storage unavailable / bad JSON */ }
  _corrHandoffMemo = { at: Date.now(), value };
  return value;
}
/** The hand-off's change mode as Pair state. */
function handoffChange(h: CorrHandoff | null): LegChanges {
  const metric = h?.changeA ? changeableMetric(h.specA, null) : null;
  return metric ? { a: { metric, mode: h!.changeA! } } : {};
}

export default function Correlation() {
  const [initialHandoff] = useState(takeCorrHandoff);
  const [activeTab, setActiveTab] = useState<"pairwise" | "matrix" | "drivers" | "dislocations" | "regression">("pairwise");
  const [regression, setRegression] = useState<RegressionCfg>(DEFAULT_REGRESSION);

  // Pairwise state
  const [specA, setSpecA] = useState(initialHandoff?.specA ?? "SPG:close");
  const [specB, setSpecB] = useState(initialHandoff?.specB ?? "MACRO:DGS10");
  const [corrMode, setCorrMode] = useState(initialHandoff?.mode ?? "returns");
  const [corrWindow, setCorrWindow] = useState(initialHandoff?.window ? String(initialHandoff.window) : "60");
  // Which rolling windows are visible (user can toggle)
  const [visibleWindows, setVisibleWindows] = useState<Set<number>>(new Set([60, 252]));
  // Which pairwise charts are visible (user can toggle)
  const [visibleCorrCharts, setVisibleCorrCharts] = useState<Set<string>>(() => new Set(CHART_KEYS));
  // Chart-area layout (mirrors the Charts tab): grid organization + panes shown at once
  const [corrLayout, setCorrLayout] = useState<GridLayout>("2x2");
  const [corrPanesVisible, setCorrPanesVisible] = useState<number | "all">(4);
  // Visible time window for the LWC panes (Charts parity): data stays loaded,
  // so anything tighter than Max leaves room to pan/scroll back through history.
  const [corrTimeRange, setCorrTimeRange] = useState(initialHandoff?.timeRange ?? "1Y");
  // History the cards, scatter, lag profile and diagnostics use.
  const [corrSample, setCorrSample] = useState<CorrSample>(initialHandoff?.sample ?? "all");

  // ── Collapsible / drag-resizable sidebar ──
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem("reit-viz:corr-sidebar-collapsed") === "1"; } catch { return false; }
  });
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const n = parseInt(localStorage.getItem("reit-viz:corr-sidebar-width") || "250", 10);
      return Math.max(200, Math.min(520, Number.isFinite(n) ? n : 250));
    } catch { return 250; }
  });
  useEffect(() => {
    try { localStorage.setItem("reit-viz:corr-sidebar-collapsed", sidebarCollapsed ? "1" : "0"); } catch {}
  }, [sidebarCollapsed]);
  useEffect(() => {
    try { localStorage.setItem("reit-viz:corr-sidebar-width", String(sidebarWidth)); } catch {}
  }, [sidebarWidth]);
  // The dragged sidebar width also rides the workspace.
  useWorkspaceSync("panelw:reit-viz:corr-sidebar-width", sidebarWidth, (v) => setSidebarWidth(Math.max(200, Math.min(520, v))), {
    valid: (v): v is number => typeof v === "number" && Number.isFinite(v),
  });
  // Mirror of the Dislocation panel's indicator picks (owned by the panel +
  // localStorage) so the workspace snapshot carries them.
  const [dislocIndicatorsWs, setDislocIndicatorsWs] = useState<Record<string, ActiveIndicators>>(readDislocIndicators);
  useEffect(() => {
    const onChanged = (e: Event) => {
      const v = (e as CustomEvent).detail;
      if (v && typeof v === "object" && !Array.isArray(v)) setDislocIndicatorsWs(v);
    };
    window.addEventListener(DISLOC_INDICATORS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DISLOC_INDICATORS_CHANGED_EVENT, onChanged);
  }, []);
  const startSidebarDrag = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    // One state update per frame: each update re-renders the whole page.
    let raf = 0, pendingX = startX;
    const onMove = (ev: PointerEvent) => {
      pendingX = ev.clientX;
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; setSidebarWidth(Math.max(200, Math.min(520, startW + (pendingX - startX)))); });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, [sidebarWidth]);
  // Bar frequency for the pairwise analysis (hourly / daily / weekly)
  const [corrFreq, setCorrFreq] = useState<CorrFrequency>(initialHandoff?.freq ?? "daily");
  const [corrChange, setCorrChange] = useState<LegChanges>(() => handoffChange(initialHandoff));
  // Custom rolling window (bars) alongside the 30/60/120/252 presets. A quarterly run's window is
  // shown on its own line: the presets are 7 to 63 years of quarters.
  const handoffCustom = initialHandoff?.freq === "quarterly" && initialHandoff.window ? String(initialHandoff.window) : null;
  const [customWindow, setCustomWindow] = useState(handoffCustom ?? "90");
  const [customWindowOn, setCustomWindowOn] = useState(!!handoffCustom);
  // Lag in bars: correlate A(t) with B(t − lag); same series + lag = autocorrelation
  const [corrLag, setCorrLag] = useState(String(initialHandoff?.lag ?? 0));
  // Optional per-leg technical transforms (RSI/SMA/… of the chosen series)
  const [corrTransformA, setCorrTransformA] = useState<LegTransform | null>(null);
  const [corrTransformB, setCorrTransformB] = useState<LegTransform | null>(null);
  const corrLagNum = Math.max(-500, Math.min(500, Math.round(parseInt(corrLag) || 0)));
  const corrStart = lookbackStart(corrSample);
  const changeA = corrMode === "sensitivity" ? legChangeMode(specA, corrTransformA, corrChange.a) : undefined;
  const changeB = corrMode === "sensitivity" ? legChangeMode(specB, corrTransformB, corrChange.b) : undefined;
  const legKey = JSON.stringify({ l: corrLagNum, a: corrTransformA, b: corrTransformB, ...(corrStart ? { s: corrStart } : {}), ...(changeA ? { ca: changeA } : {}), ...(changeB ? { cb: changeB } : {}) });
  // Per-pane indicator state for the LWC panes (Charts-tab indicators panel)
  const [indicatorsMap, setIndicatorsMap] = useState<Record<number, ActiveIndicators>>({});

  const customWindowNum = parseInt(customWindow) || 0;
  const customValid = customWindowOn && customWindowNum >= 5 && customWindowNum <= 2520;

  const toggleCorrChart = useCallback((key: string) => {
    setVisibleCorrCharts(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // Matrix state
  const [matrixSpecs, setMatrixSpecs] = useState<string[]>([
    "SPG:close", "O:close", "PLD:close", "PSA:close", "MACRO:DGS10", "MACRO:VIXCLS",
  ]);
  const [newMatrixSpec, setNewMatrixSpec] = useState("");
  const [matrixLists, setMatrixLists] = useState<MatrixList[]>(() => loadMatrixLists());
  const [matrixListName, setMatrixListName] = useState("");
  // Hydrate saved lists from the server so lists made on another computer show up.
  useEffect(() => {
    let cancelled = false;
    void loadServerPref<MatrixList[]>(MATRIX_LISTS_KEY).then((srv) => {
      if (!cancelled && srv) setMatrixLists(sanitizeMatrixLists(srv));
    });
    return () => { cancelled = true; };
  }, []);
  const persistMatrixLists = useCallback((next: MatrixList[]) => {
    setMatrixLists(next);
    saveServerPref(MATRIX_LISTS_KEY, next);
  }, []);
  // Saving under an existing name overwrites that list (case-insensitive).
  const saveMatrixList = useCallback(() => {
    if (matrixSpecs.length === 0) return;
    const name = matrixListName.trim() || `List ${matrixLists.length + 1}`;
    const existing = matrixLists.find((l) => l.name.toLowerCase() === name.toLowerCase());
    const next = existing
      ? matrixLists.map((l) => (l.id === existing.id ? { ...l, specs: [...matrixSpecs] } : l))
      : [...matrixLists, { id: `ml_${Date.now().toString(36)}`, name, specs: [...matrixSpecs] }];
    persistMatrixLists(next);
    setMatrixListName("");
  }, [matrixSpecs, matrixListName, matrixLists, persistMatrixLists]);
  const deleteMatrixList = useCallback((id: string) => {
    persistMatrixLists(matrixLists.filter((l) => l.id !== id));
  }, [matrixLists, persistMatrixLists]);

  const toggleWindow = useCallback((w: number) => {
    setVisibleWindows(prev => {
      const next = new Set(prev);
      if (next.has(w)) next.delete(w);
      else next.add(w);
      return next;
    });
  }, []);

  // Universe matrix state
  const { universeTickers, isFiltered, filteredCount, totalCount, filteredTickersList, nationOf, exchangeOf } = useUniverse();
  const [uniMode, setUniMode] = useState("returns");
  const [uniWindow, setUniWindow] = useState("252");
  const [uniCustomWindow, setUniCustomWindow] = useState("180");
  const [uniMetric, setUniMetric] = useState("close");
  // Scope for the merged Matrix tab: the (filtered) universe, a basket's
  // members, or a hand-picked custom spec list (the old Matrix tab).
  const [uniScope, setUniScope] = useState<"universe" | "basket" | "custom">("universe");
  // Global transform + lead/lag for the Universe matrix
  const [uniTransform, setUniTransform] = useState<LegTransform | null>(null);
  const [uniLag, setUniLag] = useState("0");
  const uniLagNum = Math.max(-250, Math.min(250, Math.round(parseInt(uniLag) || 0)));
  // Local scope for the Universe correlation tab: the app's universe filter
  // narrows the workbook; the group scope adds source, levels, geography and
  // typed names (docs/group-scope-plan.md).
  const { data: tickers = [] } = useQuery<TickerMeta[]>({ queryKey: ["tickers-list"], queryFn: async () => {
    const { getTickers } = await import("@/lib/dataService");
    return getTickers();
  } });
  const uniBaseList = useMemo(
    () => ((isFiltered && universeTickers ? filteredTickersList : tickers) as any[]),
    [universeTickers, isFiltered, filteredTickersList, tickers]
  );
  const uniGroup = useGroupScope(uniBaseList, "uni-corr");
  const uniFilteredList = uniGroup.members;
  const uniLocalFiltersActive = hasScopeFilters(uniGroup.selection);
  // Matrix bar size. The lookback is chosen in trading days and converted to these bars.
  const [uniFreq, setUniFreq] = useState<"daily" | "weekly" | "monthly">("daily");
  // "Run on this group" lands on the tab that holds the control.
  useEffect(() => {
    if (uniGroup.handedOff) {
      setActiveTab("matrix");
      setUniScope("universe");
    }
  }, [uniGroup.handedOff]);

  // Effective lookback (supports the "custom" option)
  const uniWindowEff = uniWindow === "custom"
    ? String(Math.max(20, Math.min(5000, parseInt(uniCustomWindow) || 252)))
    : uniWindow;
  // Basket matrix tab (shares metric/mode/lookback with the universe tab)
  const { baskets } = useBaskets();
  const [corrBasketId, setCorrBasketId] = useState("");

  const serializeCorrelation = useCallback(() => ({
    activeTab,
    specA,
    specB,
    corrMode,
    corrWindow,
    matrixSpecs,
    visibleWindows: Array.from(visibleWindows),
    visibleCorrCharts: Array.from(visibleCorrCharts),
    corrLayout,
    corrPanesVisible,
    corrTimeRange,
    corrSample,
    corrChange,
    corrFreq,
    customWindow,
    customWindowOn,
    corrLag,
    corrTransformA,
    corrTransformB,
    corrIndicators: indicatorsMap,
    uniMode,
    uniWindow,
    uniCustomWindow,
    uniMetric,
    uniScope,
    uniTransform,
    uniLag,
    uniClassFilters: serializeClassFilters(uniGroup.filters),
    uniNations: Array.from(uniGroup.nations),
    uniExchanges: Array.from(uniGroup.exchanges),
    uniSource: uniGroup.source,
    uniManual: Array.from(uniGroup.manual),
    uniLimit: uniGroup.limit,
    uniFreq,
    corrBasketId,
    sidebarCollapsed,
    sidebarWidth,
    dislocIndicators: dislocIndicatorsWs,
    regression,
  }), [corrSample, corrChange, regression, activeTab, specA, specB, corrMode, corrWindow, matrixSpecs, visibleWindows, visibleCorrCharts, corrLayout, corrPanesVisible, corrTimeRange, corrFreq, customWindow, customWindowOn, corrLag, corrTransformA, corrTransformB, indicatorsMap, uniMode, uniWindow, uniCustomWindow, uniMetric, uniScope, uniTransform, uniLag, uniGroup.filters, uniGroup.nations, uniGroup.exchanges, uniGroup.source, uniGroup.manual, uniGroup.limit, uniFreq, corrBasketId, sidebarCollapsed, sidebarWidth, dislocIndicatorsWs]);

  const pinFromDriver = useCallback((a: string, b: string, window: number) => {
    setSpecA(a);
    setSpecB(b);
    setCorrWindow(String(window));
    setCorrSample("all"); // the scan reads all history
    setCorrChange({});
    setActiveTab("pairwise");
  }, []);

  // ── Pairwise templates (metrics/transforms/lag/layout — apply onto any tickers) ──
  const [pairTemplates, setPairTemplates] = useState<PairTemplate[]>(() => loadPairTemplates());
  const [templateName, setTemplateName] = useState("");

  // Hydrate templates from the server so saves made on another computer show up.
  useEffect(() => {
    let cancelled = false;
    void loadServerPref<PairTemplate[]>(PAIR_TEMPLATES_KEY).then((srv) => {
      if (!cancelled && Array.isArray(srv)) setPairTemplates(srv);
    });
    return () => { cancelled = true; };
  }, []);

  const saveCurrentTemplate = useCallback(() => {
    const name = templateName.trim() || `Template ${pairTemplates.length + 1}`;
    const legInfo = (spec: string) =>
      spec.startsWith("MACRO:")
        ? { metric: null as string | null, macro: spec }
        : isBasketSpec(spec)
          // Basket legs are close-only — no metric to carry; applying the
          // template keeps the current basket leg as-is.
          ? { metric: null as string | null, macro: null as string | null }
          : { metric: spec.split(":").slice(1).join(":") || "close", macro: null as string | null };
    const a = legInfo(specA);
    const b = legInfo(specB);
    const tpl: PairTemplate = {
      id: `tpl-${Date.now()}`,
      name,
      metricA: a.metric, macroA: a.macro,
      metricB: b.metric, macroB: b.macro,
      transformA: corrTransformA, transformB: corrTransformB,
      corrMode, corrFreq, corrWindow, corrLag,
      visibleWindows: Array.from(visibleWindows),
      customWindow, customWindowOn,
      visibleCorrCharts: Array.from(visibleCorrCharts),
      corrLayout, corrPanesVisible, corrTimeRange, corrSample, corrChange,
      indicators: indicatorsMap,
    };
    const next = [...pairTemplates.filter((t) => t.name !== name), tpl];
    setPairTemplates(next);
    persistPairTemplates(next);
    setTemplateName("");
  }, [corrSample, corrChange, templateName, pairTemplates, specA, specB, corrTransformA, corrTransformB, corrMode, corrFreq, corrWindow, corrLag, visibleWindows, customWindow, customWindowOn, visibleCorrCharts, corrLayout, corrPanesVisible, corrTimeRange, indicatorsMap]);

  const applyPairTemplate = useCallback((tpl: PairTemplate) => {
    // Legs: keep the CURRENT ticker, swap in the template's metric; macro legs
    // are restored verbatim (there is no ticker to preserve).
    const applyLeg = (spec: string, metric: string | null, macro: string | null): string => {
      if (macro) return macro;
      if (metric && !spec.startsWith("MACRO:") && !isBasketSpec(spec)) return `${spec.split(":")[0]}:${metric}`;
      return spec;
    };
    setSpecA(applyLeg(specA, tpl.metricA, tpl.macroA));
    setSpecB(applyLeg(specB, tpl.metricB, tpl.macroB));
    setCorrTransformA(sanitizeTransform(tpl.transformA));
    setCorrTransformB(sanitizeTransform(tpl.transformB));
    if (["returns", "changes", "levels", "sensitivity"].includes(tpl.corrMode)) setCorrMode(tpl.corrMode);
    if (asCorrFreq(tpl.corrFreq)) setCorrFreq(tpl.corrFreq);
    if (typeof tpl.corrWindow === "string") setCorrWindow(tpl.corrWindow);
    if (typeof tpl.corrLag === "string") setCorrLag(tpl.corrLag);
    if (Array.isArray(tpl.visibleWindows)) setVisibleWindows(new Set(tpl.visibleWindows.filter((w) => Number.isFinite(w))));
    if (typeof tpl.customWindow === "string") setCustomWindow(tpl.customWindow);
    if (typeof tpl.customWindowOn === "boolean") setCustomWindowOn(tpl.customWindowOn);
    if (Array.isArray(tpl.visibleCorrCharts)) {
      setVisibleCorrCharts(new Set(tpl.visibleCorrCharts.filter((c) => (CHART_KEYS as readonly string[]).includes(c))));
    }
    if (GRID_LAYOUTS.includes(tpl.corrLayout)) setCorrLayout(tpl.corrLayout);
    if (tpl.corrPanesVisible === "all" || (typeof tpl.corrPanesVisible === "number" && tpl.corrPanesVisible >= 1)) {
      setCorrPanesVisible(tpl.corrPanesVisible);
    }
    if (["1Y", "3Y", "5Y", "YTD", "all"].includes(tpl.corrTimeRange)) setCorrTimeRange(tpl.corrTimeRange);
    setCorrSample(asCorrSample(tpl.corrSample)); // absent on older templates = all history
    setCorrChange(asLegChanges(tpl.corrChange)); // absent = each metric's default
    if (tpl.indicators && typeof tpl.indicators === "object") setIndicatorsMap(tpl.indicators);
    setActiveTab("pairwise");
  }, [specA, specB]);

  const deletePairTemplate = useCallback((id: string) => {
    setPairTemplates((prev) => {
      const next = prev.filter((t) => t.id !== id);
      persistPairTemplates(next);
      return next;
    });
  }, []);

  // ── Command-palette hand-offs ──
  // A pending disloc preset lands on the Disloc tab (the panel applies it once
  // its presets hydrate); re-assert after the late workspace restore, which can
  // flip the active tab back a few seconds after load.
  useEffect(() => {
    const check = () => {
      try {
        if (sessionStorage.getItem(PENDING_DISLOC_PRESET_KEY) || peekAlertApply(DISLOC_ALERT_KEY)) setActiveTab("dislocations");
      } catch {}
    };
    check();
    const t = setTimeout(check, 8000);
    window.addEventListener("reit-viz:pending-saved-action", check);
    return () => { clearTimeout(t); window.removeEventListener("reit-viz:pending-saved-action", check); };
  }, []);
  // A pending pair template applies once templates hydrate (applyPairTemplate
  // itself switches to the Pairwise tab and keeps the current tickers).
  useEffect(() => {
    const tryApply = () => {
      let name: string | null = null;
      try { name = sessionStorage.getItem(PENDING_PAIR_TEMPLATE_KEY); } catch {}
      if (!name) return;
      const tpl = pairTemplates.find((x) => x.name === name);
      if (tpl) {
        try { sessionStorage.removeItem(PENDING_PAIR_TEMPLATE_KEY); } catch {}
        applyPairTemplate(tpl);
      }
    };
    tryApply();
    window.addEventListener("reit-viz:pending-saved-action", tryApply);
    return () => window.removeEventListener("reit-viz:pending-saved-action", tryApply);
  }, [pairTemplates, applyPairTemplate]);

  // Open a scanned dislocation pair on the Pairwise tab with the TF Divergence panel up.
  const pinFromDisloc = useCallback((a: string, b: string, window?: number, sample: CorrSample = "all") => {
    setSpecA(`${a}:close`);
    setSpecB(`${b}:close`);
    // The scan's window, history and daily log returns, so the pairwise / TF-divergence numbers match the row.
    if (window) setCorrWindow(String(window));
    setCorrSample(sample);
    setCorrMode("returns");
    setCorrLag("0");
    setCorrTransformA(null);
    setCorrTransformB(null);
    setCorrChange({});
    setCorrFreq("daily");
    setVisibleCorrCharts(prev => {
      const next = new Set(prev);
      next.add("levels");
      next.add("rolling");
      next.add("tfDivergence");
      return next;
    });
    setActiveTab("pairwise");
  }, []);

  // Hand-off re-apply: the late workspace restore (restoreCorrelation) calls
  // this so a saved spec pair can't clobber the hand-off read at mount.
  const corrHandoffRef = useRef<CorrHandoff | null>(initialHandoff);
  const applyCorrHandoff = useCallback(() => {
    const h = corrHandoffRef.current;
    if (!h || Date.now() > h.until) return;
    setSpecA(h.specA);
    setSpecB(h.specB);
    if (h.mode) setCorrMode(h.mode);
    if (h.freq) setCorrFreq(h.freq);
    if (h.window) setCorrWindow(String(h.window));
    if (h.timeRange) setCorrTimeRange(h.timeRange);
    if (h.freq === "quarterly" && h.window) { setCustomWindow(String(h.window)); setCustomWindowOn(true); }
    setCorrSample(h.sample ?? "all");
    setCorrChange(handoffChange(h));
    setCorrLag(String(h.lag ?? 0));
    setCorrTransformA(null);
    setCorrTransformB(null);
    setVisibleCorrCharts(prev => {
      const next = new Set(prev);
      next.add("levels");
      next.add("rolling");
      next.add("rollingBeta");
      next.add("scatter");
      return next;
    });
    setActiveTab("pairwise");
  }, []);

  const restoreCorrelation = useCallback((state: any) => {
    if (state.regression !== undefined) setRegression(normalizeRegression(state.regression));
    if (state.activeTab !== undefined) {
      // Old Universe/Basket/Matrix tabs all merged into ONE Matrix tab with a
      // scope selector; map legacy saves onto it.
      if (state.activeTab === "basket") {
        setActiveTab("matrix");
        setUniScope("basket");
      } else if (state.activeTab === "universe") {
        setActiveTab("matrix");
        if (state.uniScope === undefined) setUniScope("universe");
      } else if (state.activeTab === "matrix") {
        setActiveTab("matrix");
        if (state.uniScope === undefined) setUniScope("custom");
      } else {
        setActiveTab(state.activeTab);
      }
    }
    if (state.specA !== undefined) setSpecA(state.specA);
    if (state.specB !== undefined) setSpecB(state.specB);
    if (state.corrMode !== undefined) setCorrMode(state.corrMode);
    if (state.corrWindow !== undefined) setCorrWindow(state.corrWindow);
    if (state.matrixSpecs !== undefined) setMatrixSpecs(state.matrixSpecs);
    if (state.visibleWindows !== undefined) setVisibleWindows(new Set(state.visibleWindows));
    if (Array.isArray(state.visibleCorrCharts)) {
      // Legacy saves used a single "acf" key for both ACF panels
      const raw = state.visibleCorrCharts.flatMap((c: any) => (c === "acf" ? ["acfA", "acfB"] : [c]));
      const valid = raw.filter((c: any) => typeof c === "string" && (CHART_KEYS as readonly string[]).includes(c));
      setVisibleCorrCharts(new Set(valid));
    }
    if (typeof state.corrLayout === "string" && GRID_LAYOUTS.includes(state.corrLayout as GridLayout)) {
      setCorrLayout(state.corrLayout as GridLayout);
    }
    if (state.corrPanesVisible === "all" || (typeof state.corrPanesVisible === "number" && state.corrPanesVisible >= 1)) {
      setCorrPanesVisible(state.corrPanesVisible);
    }
    const savedFreq = asCorrFreq(state.corrFreq);
    if (savedFreq) setCorrFreq(savedFreq);
    if (["1Y", "3Y", "5Y", "YTD", "all"].includes(state.corrTimeRange)) setCorrTimeRange(state.corrTimeRange);
    setCorrSample(asCorrSample(state.corrSample)); // absent on older saves = all history
    setCorrChange(asLegChanges(state.corrChange)); // absent = each metric's default
    if (typeof state.customWindow === "string") setCustomWindow(state.customWindow);
    if (typeof state.customWindowOn === "boolean") setCustomWindowOn(state.customWindowOn);
    if (typeof state.corrLag === "string") setCorrLag(state.corrLag);
    if (state.corrTransformA !== undefined) setCorrTransformA(sanitizeTransform(state.corrTransformA));
    if (state.corrTransformB !== undefined) setCorrTransformB(sanitizeTransform(state.corrTransformB));
    if (state.corrIndicators && typeof state.corrIndicators === "object" && !Array.isArray(state.corrIndicators)) {
      setIndicatorsMap(state.corrIndicators);
    }
    if (state.uniMode !== undefined) setUniMode(state.uniMode);
    if (state.uniWindow !== undefined) setUniWindow(state.uniWindow);
    if (typeof state.uniCustomWindow === "string") setUniCustomWindow(state.uniCustomWindow);
    if (state.uniMetric !== undefined) setUniMetric(state.uniMetric);
    if (state.uniScope === "universe" || state.uniScope === "basket" || state.uniScope === "custom") setUniScope(state.uniScope);
    if (state.uniTransform !== undefined) setUniTransform(sanitizeTransform(state.uniTransform));
    if (typeof state.uniLag === "string") setUniLag(state.uniLag);
    uniGroup.hydrate({ source: state.uniSource, filters: state.uniClassFilters, nations: state.uniNations, exchanges: state.uniExchanges, manual: state.uniManual, limit: state.uniLimit });
    if (state.uniFreq === "daily" || state.uniFreq === "weekly" || state.uniFreq === "monthly") setUniFreq(state.uniFreq);
    if (state.corrBasketId !== undefined) setCorrBasketId(state.corrBasketId);
    // Layout + Dislocation panel prefs (also localStorage-backed; their effects
    // / the panel write the restored values back).
    if (typeof state.sidebarCollapsed === "boolean") setSidebarCollapsed(state.sidebarCollapsed);
    if (typeof state.sidebarWidth === "number" && Number.isFinite(state.sidebarWidth)) {
      setSidebarWidth(Math.max(200, Math.min(520, Math.round(state.sidebarWidth))));
    }
    if (state.dislocIndicators && typeof state.dislocIndicators === "object" && !Array.isArray(state.dislocIndicators)) {
      setDislocIndicatorsWs(state.dislocIndicators);
      try { localStorage.setItem("reit-viz:disloc-indicators", JSON.stringify(state.dislocIndicators)); } catch {}
      window.dispatchEvent(new CustomEvent(DISLOC_INDICATORS_APPLY_EVENT, { detail: state.dislocIndicators }));
    }
    applyCorrHandoff();
  }, [applyCorrHandoff]);

  const universeSig = useUniverseSignature();
  useWorkspaceTab("correlation", serializeCorrelation, restoreCorrelation, {
    universeSig,
    resultFields: ["specA", "specB", "matrixSpecs"],
  });

  // Macro catalog
  const { data: macroCatalog = [] } = useQuery<MacroSeriesMeta[]>({ queryKey: ["macro-catalog"], queryFn: fetchMacroCatalog });

  // Specs for the Universe matrix — universe scope (with local filters) or a
  // basket's members (the former Basket tab).
  const uniScopeBasket = useMemo(
    () => (uniScope === "basket" ? baskets.find((b) => b.id === corrBasketId) ?? null : null),
    [uniScope, baskets, corrBasketId]
  );
  const universeSpecsAll = useMemo(() => {
    if (uniScope === "custom") return matrixSpecs;
    if (uniScope === "basket") {
      return (uniScopeBasket?.tickers ?? []).map((t) => `${t}:${uniMetric}`);
    }
    // Price-only names go by their listing, which every loader and link accepts.
    return uniFilteredList.map((t) => (t.inWorkbook ? `${t.ticker}:${uniMetric}` : `${scopeLabel(t)}:close`));
  }, [uniScope, uniScopeBasket, uniFilteredList, uniMetric, matrixSpecs]);
  const universeSpecs = universeSpecsAll;
  // A plain spec for a name the workbook doesn't hold loads from Yahoo.
  const workbookSet = useMemo(() => new Set(tickers.map((t) => t.ticker.toUpperCase())), [tickers]);
  const isPriceSpec = useCallback((s: string) => {
    if (s.startsWith("MACRO:") || isBasketSpec(s)) return false;
    return !workbookSet.has(s.split(":")[0].toUpperCase());
  }, [workbookSet]);
  // Group runs: past the table's size, any Yahoo name, or weekly bars. Everything
  // else stays on the old path, so workbook numbers can't move.
  const groupRun = universeSpecs.length > UNI_MATRIX_CAP || uniFreq !== "daily" || universeSpecs.some(isPriceSpec);
  // The lookback is in trading days; weekly / monthly runs count it in their own bars
  // (252 days = 50 weeks / 12 months; it used to be 252 WEEKS, ~5 years).
  const uniWindowBars = uniFreq === "weekly" ? Math.max(8, Math.round(Number(uniWindowEff) / 5))
    : uniFreq === "monthly" ? Math.max(8, Math.round(Number(uniWindowEff) / 21)) : Number(uniWindowEff);

  // BASKET:<id> legs: cache-key signature (so editing a basket's members
  // refetches) + resolver producing the weighted aggregate close as the
  // pre-resolved series the correlation engine uses in place of the spec.
  const basketLegSig = useCallback((spec: string): string => {
    if (!isBasketSpec(spec)) return spec;
    const b = baskets.find((x) => x.id === basketSpecId(spec)) ?? baskets.find((x) => x.name === basketSpecId(spec));
    return b ? `${spec}:${b.tickers.join("|")}:${b.weighting ?? ""}:${b.rebalance ?? ""}` : spec;
  }, [baskets]);
  const resolveBasketLeg = useCallback(async (spec: string): Promise<{ time: string; value: number }[] | null> => {
    if (!isBasketSpec(spec)) return null;
    const id = basketSpecId(spec);
    const b = baskets.find((x) => x.id === id) ?? baskets.find((x) => x.name === id);
    if (!b) throw new Error(`Basket not found for ${spec} — it may have been deleted.`);
    if (b.tickers.length === 0) throw new Error(`Basket "${b.name}" is empty.`);
    const ohlc = await getBasketOhlc(buildBasketOhlc(b.tickers, b, { weighting: b.weighting, rebalance: b.rebalance }));
    if (!ohlc || !ohlc.dates || ohlc.dates.length === 0) throw new Error(`No data for basket "${b.name}".`);
    return ohlc.dates
      .map((d, i) => ({ time: d, value: ohlc.closes[i] }))
      .filter((p) => Number.isFinite(p.value));
  }, [baskets]);
  const fetchPairwiseWithBaskets = useCallback(async (
    a: string, b: string, window: number, mode: string, opts: Parameters<typeof fetchPairwiseCorrelation>[4]
  ) => {
    const [ovA, ovB] = await Promise.all([resolveBasketLeg(a), resolveBasketLeg(b)]);
    return fetchPairwiseCorrelation(a, b, window, mode, { ...opts, overrideA: ovA, overrideB: ovB });
  }, [resolveBasketLeg]);

  // Pairwise query (frequency-aware, custom window, lag + per-leg transforms)
  const { data: pairwise, isLoading: pairLoading } = useQuery<PairwiseResult>({
    queryKey: ["correlation-pairwise", basketLegSig(specA), basketLegSig(specB), corrWindow, corrMode, customValid ? customWindowNum : 0, corrFreq, legKey],
    queryFn: () => fetchPairwiseWithBaskets(specA, specB, parseInt(corrWindow) || 60, corrMode, {
      extraWindows: customValid ? [customWindowNum] : [],
      freq: corrFreq,
      lagBars: corrLagNum,
      transformA: corrTransformA,
      transformB: corrTransformB,
      startDate: corrStart,
      changeA, changeB,
    }),
    enabled: activeTab === "pairwise" && !!specA && !!specB,
  });

  // Cross-timeframe queries for the TF Divergence pane (hourly / daily / weekly / monthly).
  // Key shape matches the main pairwise query so results are shared when possible.
  const tfEnabled = activeTab === "pairwise" && visibleCorrCharts.has("tfDivergence") && !!specA && !!specB;
  const tfWindow = parseInt(corrWindow) || 60;
  const tfOpts = { lagBars: corrLagNum, transformA: corrTransformA, transformB: corrTransformB, startDate: corrStart, changeA, changeB };
  const tfHourly = useQuery<PairwiseResult>({
    queryKey: ["correlation-pairwise", basketLegSig(specA), basketLegSig(specB), corrWindow, corrMode, 0, "hourly", legKey],
    queryFn: () => fetchPairwiseWithBaskets(specA, specB, tfWindow, corrMode, { ...tfOpts, freq: "hourly" }),
    enabled: tfEnabled,
  });
  const tfDaily = useQuery<PairwiseResult>({
    queryKey: ["correlation-pairwise", basketLegSig(specA), basketLegSig(specB), corrWindow, corrMode, 0, "daily", legKey],
    queryFn: () => fetchPairwiseWithBaskets(specA, specB, tfWindow, corrMode, { ...tfOpts, freq: "daily" }),
    enabled: tfEnabled,
  });
  const tfWeekly = useQuery<PairwiseResult>({
    queryKey: ["correlation-pairwise", basketLegSig(specA), basketLegSig(specB), corrWindow, corrMode, 0, "weekly", legKey],
    queryFn: () => fetchPairwiseWithBaskets(specA, specB, tfWindow, corrMode, { ...tfOpts, freq: "weekly" }),
    enabled: tfEnabled,
  });
  // Monthly (frequency plan F3 low): the slow regime the other three are judged against.
  const tfMonthly = useQuery<PairwiseResult>({
    queryKey: ["correlation-pairwise", basketLegSig(specA), basketLegSig(specB), corrWindow, corrMode, 0, "monthly", legKey],
    queryFn: () => fetchPairwiseWithBaskets(specA, specB, tfWindow, corrMode, { ...tfOpts, freq: "monthly" }),
    enabled: tfEnabled,
  });
  const tfEntries: TFEntry[] = [
    { key: "hourly", label: "Hourly", loading: tfHourly.isLoading, res: tfHourly.data },
    { key: "daily", label: "Daily", loading: tfDaily.isLoading, res: tfDaily.data },
    { key: "weekly", label: "Weekly", loading: tfWeekly.isLoading, res: tfWeekly.data },
    { key: "monthly", label: "Monthly", loading: tfMonthly.isLoading, res: tfMonthly.data },
  ];


  // Universe matrix query. BASKET: specs (custom list) resolve to aggregate
  // closes here and ride into the engine as per-spec overrides.
  const uniLegKey = JSON.stringify({ t: uniTransform, l: uniLagNum });
  const { data: uniMatrixData, isLoading: uniMatrixLoading } = useQuery<MatrixResult>({
    queryKey: ["correlation-universe-matrix", universeSpecs.map(basketLegSig).join(","), uniMode, uniWindowEff, uniLegKey],
    queryFn: async () => {
      const entries = await Promise.all(
        universeSpecs.map(async (s) => [s, await resolveBasketLeg(s)] as const)
      );
      const overrides = Object.fromEntries(entries.filter(([, v]) => v != null)) as Record<string, { time: string; value: number }[]>;
      return fetchMatrixCorrelation(universeSpecs, uniMode, uniWindowEff, { transform: uniTransform, lagBars: uniLagNum, overrides });
    },
    enabled: activeTab === "matrix" && universeSpecs.length >= 2 && !groupRun,
  });

  // A group run waits for Run: choosing Global alone would otherwise start a
  // 9,414-name job on one click, and every chip click would restart it.
  const groupKey = JSON.stringify([universeSpecs.map(basketLegSig), uniMode, uniWindowEff, uniLegKey, uniFreq]);
  const [groupRanKey, setGroupRanKey] = useState("");
  const [groupProgress, setGroupProgress] = useState<{ phase: string; done: number; total: number } | null>(null);
  const groupQuery = useQuery<GroupMatrixData>({
    queryKey: ["correlation-group-matrix", groupRanKey],
    // Reading the signal lets React Query abort the run when Cancel clears the key.
    queryFn: async ({ signal }) => {
      setGroupProgress(null);
      const ids: { id: string; label: string }[] = [];
      const given: { label: string; points: DataPoint[] }[] = [];
      const needs = universeSpecs.filter((s) => {
        if (isPriceSpec(s) && /:(close)?$/.test(s)) { ids.push({ id: s.split(":")[0], label: s }); return false; }
        return true;
      });
      let next = 0;
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (next < needs.length && !signal.aborted) {
          const s = needs[next++];
          const points = (await resolveBasketLeg(s)) ?? (await resolveSeriesDataStatic(s).catch(() => [] as DataPoint[]));
          if (points.length) given.push({ label: s, points });
        }
      }));
      return fetchGroupMatrix(ids, given, universeSpecs, uniMode, uniWindowBars, { transform: uniTransform, lagBars: uniLagNum, freq: uniFreq, onProgress: setGroupProgress, signal });
    },
    enabled: activeTab === "matrix" && groupRun && groupRanKey !== "" && groupRanKey === groupKey,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    structuralSharing: false,
  });
  const groupReady = groupRanKey === groupKey && !!groupQuery.data;

  // CSV export for pairwise rolling
  const exportPairwiseCSV = useCallback(() => {
    if (!pairwise) return;
    const header = "Date,Rolling_Correlation";
    const lines = pairwise.rolling.map(d => `${d.time},${d.value}`);
    const csv = [header, ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url;
    a.download = `correlation_${formatSpec(specA)}_${formatSpec(specB)}.csv`;
    a.click(); URL.revokeObjectURL(url);
  }, [pairwise, specA, specB]);


  // CSV export for universe matrix
  const exportUniMatrixCSV = useCallback(() => {
    if (groupRun) {
      const g = groupQuery.data;
      if (!g) return;
      const n = g.labels.length;
      const parts: string[] = [`,${g.labels.map(formatSpec).join(",")}\n`];
      for (let i = 0; i < n; i++) {
        const row = Array.from(g.flat.subarray(i * n, (i + 1) * n), (v) => (v === v ? v.toFixed(4) : ""));
        parts.push(`${formatSpec(g.labels[i])},${row.join(",")}\n`);
      }
      const url = URL.createObjectURL(new Blob(parts, { type: "text/csv" }));
      const a = document.createElement("a"); a.href = url;
      a.download = "group_correlation_matrix.csv";
      a.click(); URL.revokeObjectURL(url);
      return;
    }
    if (!uniMatrixData) return;
    const labels = uniMatrixData.labels.map(formatSpec);
    const header = `,${labels.join(",")}`;
    const lines = uniMatrixData.matrix.map((row, i) =>
      `${labels[i]},${row.map(v => v.toFixed(4)).join(",")}`
    );
    const csv = [header, ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url;
    a.download = `universe_correlation_matrix.csv`;
    a.click(); URL.revokeObjectURL(url);
  }, [uniMatrixData, groupRun, groupQuery.data]);

  const addMatrixSpec = useCallback((spec: string) => {
    if (spec && !matrixSpecs.includes(spec)) {
      setMatrixSpecs(prev => [...prev, spec]);
    }
  }, [matrixSpecs]);

  const removeMatrixSpec = useCallback((spec: string) => {
    setMatrixSpecs(prev => prev.filter(s => s !== spec));
  }, []);

  return (
    <div className="flex h-full bg-background" data-testid="correlation-page">
      {/* Sidebar — collapsible + drag-resizable */}
      {sidebarCollapsed ? (
        <div className="w-7 border-r border-border bg-card flex flex-col items-center pt-2 flex-shrink-0">
          <Hinted id="corr-sidebar-expand" side="right"><button
            onClick={() => setSidebarCollapsed(false)}
            className="p-1 text-muted-foreground hover:text-foreground"
            data-testid="corr-sidebar-expand"
          >
            <ChevronRight className="w-4 h-4" />
          </button></Hinted>
        </div>
      ) : (
      <div className="relative border-r border-border bg-card flex flex-col flex-shrink-0 min-h-0" style={{ width: sidebarWidth }}>
        {/* Drag handle on the right edge (double-click resets) */}
        <Hinted id="corr-sidebar-handle" side="right"><div
          onPointerDown={startSidebarDrag}
          onDoubleClick={() => setSidebarWidth(250)}
          className="group absolute inset-y-0 right-0 z-30 w-2 cursor-col-resize touch-none select-none"
          data-testid="corr-sidebar-handle"
        >
          <span className="absolute inset-y-0 right-0 w-px bg-transparent transition-colors group-hover:bg-primary/60" />
        </div></Hinted>
        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        {/* Collapse control */}
        <div className="flex items-center justify-end px-1 pt-1 -mb-1.5">
          <Hinted id="corr-sidebar-collapse"><button
            onClick={() => setSidebarCollapsed(true)}
            className="p-0.5 text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground"
            data-testid="corr-sidebar-collapse"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button></Hinted>
        </div>
        {/* Tab toggle */}
        <div className="px-2 py-2 border-b border-border">
          <div className="grid grid-cols-2 gap-0.5">
            <Hinted id="tab-pairwise"><Button
              variant={activeTab === "pairwise" ? "default" : "secondary"}
              size="sm"
              className="h-7 text-[10px] px-1.5 w-full"
              onClick={() => setActiveTab("pairwise")}
              data-testid="tab-pairwise"
            >
              <BarChart3 className="w-3 h-3 mr-0.5" /> Pair
            </Button></Hinted>
            <Hinted id="tab-matrix"><Button
              variant={activeTab === "matrix" ? "default" : "secondary"}
              size="sm"
              className="h-7 text-[10px] px-1.5 w-full"
              onClick={() => setActiveTab("matrix")}
              data-testid="tab-matrix"
            >
              <Grid3X3 className="w-3 h-3 mr-0.5" /> Matrix
            </Button></Hinted>
            <Hinted id="tab-drivers"><Button
              variant={activeTab === "drivers" ? "default" : "secondary"}
              size="sm"
              className="h-7 text-[10px] px-1.5 w-full"
              onClick={() => setActiveTab("drivers")}
              data-testid="tab-drivers"
            >
              <Zap className="w-3 h-3 mr-0.5" /> Drivers
            </Button></Hinted>
            <Hinted id="tab-dislocations"><Button
              variant={activeTab === "dislocations" ? "default" : "secondary"}
              size="sm"
              className="h-7 text-[10px] px-1.5 w-full"
              onClick={() => setActiveTab("dislocations")}
              data-testid="tab-dislocations"
            >
              <Radar className="w-3 h-3 mr-0.5" /> Disloc
            </Button></Hinted>
            <Hinted id="tab-regression"><Button
              variant={activeTab === "regression" ? "default" : "secondary"}
              size="sm"
              className="h-7 text-[10px] px-1.5 w-full col-span-2"
              onClick={() => setActiveTab("regression")}
              data-testid="tab-regression"
            >
              <TrendingUp className="w-3 h-3 mr-0.5" /> Regression
            </Button></Hinted>
          </div>
          <GridProminenceToggle className="mt-1.5" />
        </div>

        {activeTab === "regression" ? (
          <div className="p-3 flex-1 overflow-y-auto space-y-3">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Regression</div>
            <div className="text-[11px] text-muted-foreground leading-relaxed">
              Pick X and Y in the main panel, type how far X moves, and press Run. The answer is how far Y has moved with it, with a likely range.
            </div>
            <div className="border border-border/20 rounded p-2 bg-card/20 text-[10px] text-muted-foreground space-y-1">
              <div className="font-semibold text-foreground/70">How to read it</div>
              <div>Pool a group for the steadier number; one name's history is usually too noisy on its own.</div>
              <div>When Y contains X (a multiple and its estimate), the arithmetic is split from what actually reacted.</div>
              <div>It measures how two things have moved together, not whether one causes the other.</div>
            </div>
          </div>
        ) : activeTab === "dislocations" ? (
          <div className="p-3 flex-1 overflow-y-auto space-y-3">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Dislocation Scan</div>
            <div className="text-[11px] text-muted-foreground leading-relaxed">
              Hunts long/short pair ideas: pairs that are normally correlated but whose rolling correlation
              has broken from its own history on ONE timeframe while another timeframe stays in line.
            </div>
            <div className="border border-border/20 rounded p-2 bg-card/20 text-[10px] text-muted-foreground space-y-1">
              <div className="font-semibold text-foreground/70">How to read it</div>
              <div><span className="text-amber-400 font-bold">DECOR</span> — pair de-correlated vs its norm (Cross-TF / Breakdown). Reconvergence framing only when the spread is statistically mean-reverting (MR ✓); otherwise the row points at the leg that moved abnormally.</div>
              <div><span className="text-sky-400 font-bold">HYPER</span> — correlation unusually tight vs its norm: crowding or a regime shift to watch.</div>
              <div><span className="text-purple-400 font-bold">STRETCH</span> (Spread-Z) — the earned reconvergence trade: correlation intact, spread at a multi-sigma extreme, Dickey-Fuller confirms mean reversion. LONG cheap leg / SHORT rich leg.</div>
              <div><span className="text-green-400 font-bold">RECOUPLE</span> — broken pair whose correlation is healing (Δρ turning up): reconvergence entry timing.</div>
              <div><span className="text-foreground/80 font-bold">Idio</span> — single names decoupling from subindustry peers; collapsed peer-ρ + underperformance = SHORT candidate, + outperformance = LONG candidate.</div>
              <div className="text-muted-foreground dark:text-muted-foreground/85">Evidence columns on every pair row: Spread z, MR ✓/✗ + half-life, and each leg's move z ("who moved").</div>
              <div>Gap ranks how stretched the dislocated timeframe is vs the calm one. Pin any row to open the pair on the Pairwise tab with the TF Divergence panel.</div>
            </div>
            <div className="border border-border/20 rounded p-2 bg-card/20 text-[10px] text-muted-foreground space-y-1">
              <div className="font-semibold text-foreground/70">Notes</div>
              <div>Windows are in bars of each timeframe (60 hourly bars ≈ 9 sessions; 60 weekly bars ≈ 14 months).</div>
              <div>Hourly legs use the server's cached intraday store (~5y deep with the FMP feed, ~2y on Yahoo fallback); pairs without intraday data fall back to daily-vs-weekly mismatches.</div>
              <div>Scope follows the Universe tab's filters, or pick a basket.</div>
            </div>
          </div>
        ) : activeTab === "drivers" ? (
          <div className="p-3 flex-1 overflow-y-auto space-y-3">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Auto Driver Scan</div>
            <div className="text-[11px] text-muted-foreground leading-relaxed">
              Pick a ticker, select a target, and click Run Driver Scan in the main panel.
            </div>
            <div className="border border-border/20 rounded p-2 bg-card/20 text-[10px] text-muted-foreground space-y-1">
              <div className="font-semibold text-foreground/70">Scan details</div>
              <div>Windows: 30 / 60 / 120 / 252 / 504 / 756d</div>
              <div>Lags: ±1, ±5, ±10, ±30, ±60d</div>
              <div>~200 factors × 6 windows × 11 lags</div>
            </div>
          </div>
        ) : activeTab === "pairwise" ? (
          <div className="p-3 space-y-3 flex-1 overflow-y-auto">
            {/* Bar frequency — hourly / daily / weekly */}
            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Frequency</div>
              <div className="flex gap-0.5">
                {CORR_FREQS.map(f => (
                  <Hinted key={f.value} id={`corr-freq-${f.value}`} className="flex-1"><button
                    onClick={() => setCorrFreq(f.value)}
                    className={`flex-1 px-2 py-1 text-[10px] font-mono rounded border transition-colors ${corrFreq === f.value ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                    data-testid={`corr-freq-${f.value}`}
                  >
                    {f.label}
                  </button></Hinted>
                ))}
              </div>
              {corrFreq === "hourly" && (
                <div className="text-[9px] text-muted-foreground leading-snug">
                  60-min bars from the server's intraday store — up to ~5y with the FMP feed, ~2y on the
                  Yahoo fallback; history is cached permanently and grows over time. Windows are in bars.
                  Daily series (macro, workbook metrics) forward-fill with a strict 1-day lag.
                </div>
              )}
              {corrFreq === "weekly" && (
                <div className="text-[9px] text-muted-foreground leading-snug">
                  Last value per ISO week. Windows are in weeks.
                </div>
              )}
              {corrFreq === "monthly" && (
                <div className="text-[9px] text-muted-foreground leading-snug">
                  Last value per calendar month. Windows are in months — prefer shorter windows
                  (e.g. 12/24/36 via the custom input); 252 monthly bars is 21 years of history.
                </div>
              )}
              {corrFreq === "quarterly" && (
                <div className="text-[9px] text-muted-foreground leading-snug" data-testid="corr-freq-quarterly-note">
                  Last value per calendar quarter, including the one under way. Windows are in quarters —
                  use a short custom window (e.g. 8/12/20); 30 quarters is already 7½ years.
                </div>
              )}
            </div>

            <SeriesPicker
              label="Series A"
              value={specA}
              onChange={setSpecA}
              tickers={tickers}
              macroCatalog={macroCatalog}
              baskets={baskets}
              testId="corr-series-a"
              transform={corrTransformA}
              onTransformChange={setCorrTransformA}
            />
            <SeriesPicker
              label="Series B"
              value={specB}
              onChange={setSpecB}
              tickers={tickers}
              macroCatalog={macroCatalog}
              baskets={baskets}
              testId="corr-series-b"
              transform={corrTransformB}
              onTransformChange={setCorrTransformB}
            />

            <div className="space-y-1">
              <div className="flex items-center gap-1 text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                Correlation Mode<HintExplainer id="corr-mode" />
              </div>
              <Select value={corrMode} onValueChange={setCorrMode}>
                <Hinted id="corr-mode"><SelectTrigger className="h-6 text-[11px]" data-testid="corr-mode">
                  <SelectValue />
                </SelectTrigger></Hinted>
                <SelectContent>
                  <SelectItem value="returns">Log Returns</SelectItem>
                  <SelectItem value="changes">Simple Changes</SelectItem>
                  <SelectItem value="levels">Levels</SelectItem>
                  <SelectItem value="sensitivity">Sensitivity (β units)</SelectItem>
                </SelectContent>
              </Select>
              {corrMode === "sensitivity" && (
                <div className="text-[9px] text-muted-foreground leading-snug" data-testid="corr-mode-sens-note">
                  Same units as Macro Sensitivity: prices and multiples as % changes, yields, rates and
                  growth rates as level changes, other macro series as % changes, and anything that can
                  be negative in its own units. β is then, for example, % per +100bp, pp per +100bp or
                  bp per +1%. A value at or below zero has no % change: that period is left out, and the
                  next change runs from the last usable one.
                </div>
              )}
              {corrMode === "sensitivity" && ([["a", specA, corrTransformA], ["b", specB, corrTransformB]] as const).map(([leg, spec, t]) => {
                const metric = changeableMetric(spec, t);
                if (!metric) return null;
                // "FFO (Default)" follows the ticker's own metric, as the engine does.
                const sym = spec.split(":")[0].toUpperCase();
                const resolved = isDefaultMetricName(metric) ? resolveDefaultMetricFor(metric, tickers.find((x) => x.ticker.toUpperCase() === sym) as any) : metric;
                return (
                  <div key={leg} className="space-y-0.5" data-testid={`corr-change-row-${leg}`}>
                    <div className="text-[9px] text-muted-foreground truncate">{leg.toUpperCase()}: how {metric} changes</div>
                    <ChangeModeToggle compact metric={resolved} changeMode={legChangeMode(spec, t, corrChange[leg])} testIdPrefix={`corr-${leg}`}
                      onChange={(mode) => setCorrChange((c) => ({ ...c, [leg]: { metric, mode } }))} />
                  </div>
                );
              })}
            </div>

            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                Statistics use
              </div>
              <div className="flex gap-0.5">
                {CORR_SAMPLES.map((o) => (
                  <Hinted key={o.key} id="corr-sample" className="flex-1"><button
                    onClick={() => setCorrSample(o.key)}
                    className={`flex-1 px-2 py-1 text-[10px] font-mono rounded border transition-colors ${corrSample === o.key ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent/40"}`}
                    data-testid={`corr-sample-${o.key}`}
                  >
                    {o.label}
                  </button></Hinted>
                ))}
              </div>
              {corrSample !== "all" && (
                <div className="text-[9px] text-muted-foreground leading-snug" data-testid="corr-sample-note">
                  Cards, scatter, TF Divergence and diagnostics use changes since {corrStart}. Rolling lines still use all history.
                </div>
              )}
            </div>

            {/* Lead/lag: correlate A(t) with B(t − lag) */}
            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                Lag (bars)
              </div>
              <div className="flex items-center gap-1">
                <Hinted id="corr-lag-dec"><Button variant="outline" size="sm" className="h-6 w-6 p-0 text-[12px]"
                  onClick={() => setCorrLag(String(corrLagNum - 1))} data-testid="corr-lag-dec">−</Button></Hinted>
                <Hinted id="corr-lag-input"><Input
                  type="number"
                  min={-500}
                  max={500}
                  value={corrLag}
                  onChange={(e) => setCorrLag(e.target.value)}
                  className="h-6 w-[70px] text-[11px] font-mono px-1.5 text-center"
                  data-testid="corr-lag-input"
                /></Hinted>
                <Hinted id="corr-lag-inc"><Button variant="outline" size="sm" className="h-6 w-6 p-0 text-[12px]"
                  onClick={() => setCorrLag(String(corrLagNum + 1))} data-testid="corr-lag-inc">+</Button></Hinted>
                {corrLagNum !== 0 && (
                  <Hinted id="corr-lag-reset"><Button variant="ghost" size="sm" className="h-6 px-1.5 text-[10px]"
                    onClick={() => setCorrLag("0")} data-testid="corr-lag-reset">reset</Button></Hinted>
                )}
              </div>
              <div className="text-[9px] text-muted-foreground leading-snug">
                A(t) vs B(t−lag): +lag ⇒ B leads A. Pick the SAME series for both legs and set a lag
                for its autocorrelation. Click a bar on the Corr-vs-Lag plot to set this.
              </div>
            </div>

            {/* Plot selection — mirrors the Charts tab sidebar: pick what gets a pane */}
            <div className="space-y-1.5" data-testid="corr-chart-toggles">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                Plots
              </div>
              {CHART_KEYS.map(key => (
                <Hinted key={key} id={`toggle-corr-chart-${key}`} side="right"><label className="flex items-center gap-2 cursor-pointer group">
                  <Checkbox
                    checked={visibleCorrCharts.has(key)}
                    onCheckedChange={() => toggleCorrChart(key)}
                    className="h-3.5 w-3.5"
                    data-testid={`toggle-corr-chart-${key}`}
                  />
                  <span className="text-[11px]">{CHART_LABELS[key]}</span>
                </label></Hinted>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                Rolling Windows
              </div>
              {ROLLING_WINDOWS.map(w => (
                <Hinted key={w} id="corr-window" side="right"><label className="flex items-center gap-2 cursor-pointer group">
                  <Checkbox
                    checked={visibleWindows.has(w)}
                    onCheckedChange={() => toggleWindow(w)}
                    className="h-3.5 w-3.5"
                    data-testid={`corr-window-${w}`}
                  />
                  <span className="flex items-center gap-1.5 text-[11px]">
                    <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: MULTI_WINDOW_COLORS[w] }} />
                    {rollingWindowLabel(w, corrFreq)}
                  </span>
                </label></Hinted>
              ))}
              {/* Custom rolling window */}
              <div className="flex items-center gap-2">
                <Hinted id="corr-window-custom"><Checkbox
                  checked={customWindowOn}
                  onCheckedChange={() => setCustomWindowOn(v => !v)}
                  className="h-3.5 w-3.5"
                  data-testid="corr-window-custom"
                /></Hinted>
                <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: CUSTOM_WINDOW_COLOR }} />
                <Hinted id="corr-window-custom-input"><Input
                  type="number"
                  min={5}
                  max={2520}
                  value={customWindow}
                  onChange={(e) => setCustomWindow(e.target.value)}
                  className="h-6 w-[70px] text-[11px] font-mono px-1.5"
                  data-testid="corr-window-custom-input"
                /></Hinted>
                <span className="text-[10px] text-muted-foreground">bars (custom)</span>
              </div>
              {customWindowOn && !customValid && (
                <div className="text-[9px] text-red-400">Custom window must be 5–2520 bars</div>
              )}
            </div>

            {/* Quick presets */}
            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Quick Pairs</div>
              <div className="flex flex-wrap gap-1">
                {[
                  { label: "SPG vs 10Y", a: "SPG:close", b: "MACRO:DGS10" },
                  { label: "O vs Mtg30", a: "O:close", b: "MACRO:MORTGAGE30US" },
                  { label: "PLD vs VIX", a: "PLD:close", b: "MACRO:VIXCLS" },
                  { label: "SPG vs O", a: "SPG:close", b: "O:close" },
                  { label: "EQR vs Starts", a: "EQR:close", b: "MACRO:HOUST5F" },
                  { label: "PSA vs CPI", a: "PSA:close", b: "MACRO:CPIAUCSL" },
                ].map(p => (
                  <Hinted key={p.label} id="corr-quick-pair"><Button variant="ghost" size="sm"
                    className="h-5 px-2 text-[10px]"
                    onClick={() => { setSpecA(p.a); setSpecB(p.b); }}
                    data-testid={`corr-quick-pair-${p.label.replace(/\s+/g, "-")}`}>
                    {p.label}
                  </Button></Hinted>
                ))}
              </div>
            </div>

            {/* Templates — save everything except the tickers, re-apply anywhere */}
            <div className="space-y-1.5">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Templates</div>
              <div className="flex items-center gap-1">
                <Hinted id="corr-template-name"><Input
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="Template name…"
                  className="h-6 text-[11px] flex-1 px-1.5"
                  data-testid="corr-template-name"
                  onKeyDown={(e) => { if (e.key === "Enter") saveCurrentTemplate(); }}
                /></Hinted>
                <Hinted id="corr-template-save"><Button variant="outline" size="sm" className="h-6 px-2 text-[10px]"
                  onClick={saveCurrentTemplate} data-testid="corr-template-save">
                  Save
                </Button></Hinted>
              </div>
              {pairTemplates.length === 0 ? (
                <div className="text-[9px] text-muted-foreground leading-snug">
                  Saves the metrics, transforms, lag, mode, frequency, windows, plots, layout and
                  indicators — apply it later and only the tickers stay as they are.
                </div>
              ) : (
                <div className="space-y-0.5">
                  {pairTemplates.map((t) => (
                    <div key={t.id} className="flex items-center gap-1 px-1 py-0.5 rounded hover:bg-accent group text-[11px]">
                      <Hinted id={`corr-template-apply-${t.name.replace(/\s+/g, "-")}`} hint={corrHint("corr-template-apply", { read: `${t.macroA ?? t.metricA ?? "?"} vs ${t.macroB ?? t.metricB ?? "?"} · ${t.corrMode}/${t.corrFreq}${parseInt(t.corrLag) ? ` · lag ${t.corrLag}` : ""}` })}><button
                        className="flex-1 min-w-0 text-left [overflow-wrap:anywhere] hover:text-primary font-mono"
                        onClick={() => applyPairTemplate(t)}
                        data-testid={`corr-template-apply-${t.name.replace(/\s+/g, "-")}`}
                      >
                        {t.name}
                      </button></Hinted>
                      <span className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 truncate max-w-[90px]">
                        {(t.macroA ?? t.metricA ?? "?")}/{(t.macroB ?? t.metricB ?? "?")}
                      </span>
                      <Hinted id="corr-template-delete"><button
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-destructive"
                        onClick={() => deletePairTemplate(t.id)}
                        data-testid={`corr-template-delete-${t.name.replace(/\s+/g, "-")}`}
                      >
                        ×
                      </button></Hinted>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <Hinted id="corr-export-csv" className="w-full"><Button variant="outline" size="sm" className="w-full h-7 text-xs gap-1.5"
              onClick={exportPairwiseCSV} disabled={!pairwise} data-testid="corr-export-csv">
              <Download className="w-3 h-3" /> Export CSV
            </Button></Hinted>
          </div>
        ) : activeTab === "matrix" ? (
          <div className="p-3 space-y-3 flex-1 overflow-y-auto">
            {/* Scope: filtered universe, a basket's members, or a custom spec list */}
            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Scope</div>
              <div className="flex gap-0.5">
                <Hinted id="uni-scope-universe" className="flex-1"><button
                  onClick={() => setUniScope("universe")}
                  className={`flex-1 px-2 py-1 text-[10px] font-mono rounded border transition-colors ${uniScope === "universe" ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                  data-testid="uni-scope-universe"
                >
                  Universe
                </button></Hinted>
                <Hinted id="uni-scope-basket" className="flex-1"><button
                  onClick={() => setUniScope("basket")}
                  className={`flex-1 px-2 py-1 text-[10px] font-mono rounded border transition-colors ${uniScope === "basket" ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                  data-testid="uni-scope-basket"
                >
                  Basket
                </button></Hinted>
                <Hinted id="uni-scope-custom" className="flex-1"><button
                  onClick={() => setUniScope("custom")}
                  className={`flex-1 px-2 py-1 text-[10px] font-mono rounded border transition-colors ${uniScope === "custom" ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent hover:text-foreground"}`}
                  data-testid="uni-scope-custom"
                >
                  Custom
                </button></Hinted>
              </div>
              {uniScope === "basket" && (
                <>
                  <BasketSelect baskets={baskets} value={corrBasketId} onChange={setCorrBasketId} />
                  {baskets.length === 0 && (
                    <div className="text-[10px] text-muted-foreground">No baskets yet — create one on the Baskets tab.</div>
                  )}
                </>
              )}
            </div>

            {uniScope === "custom" && (<>
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                  Matrix Series ({matrixSpecs.length})
                </div>
                {matrixSpecs.length > 0 && (
                  <Hinted id="matrix-clear"><button
                    className="text-[9px] text-muted-foreground hover:text-destructive"
                    onClick={() => setMatrixSpecs([])}
                    data-testid="matrix-clear"
                  >
                    Clear
                  </button></Hinted>
                )}
              </div>
              <div className="space-y-0.5 max-h-[200px] overflow-y-auto">
                {matrixSpecs.map(spec => (
                  <div key={spec} className="flex items-center gap-1 px-1 py-0.5 rounded text-[11px] hover:bg-accent group">
                    <span className="truncate flex-1 font-mono">{formatSpec(spec)}</span>
                    <Hinted id="matrix-remove"><button
                      className="opacity-0 group-hover:opacity-100 p-0.5 text-destructive"
                      onClick={() => removeMatrixSpec(spec)}
                      data-testid={`matrix-remove-${spec}`}
                    >
                      ×
                    </button></Hinted>
                  </div>
                ))}
              </div>
            </div>

            <SeriesPicker
              label="Add Series"
              value={newMatrixSpec}
              onChange={(v) => { addMatrixSpec(v); setNewMatrixSpec(""); }}
              tickers={tickers}
              macroCatalog={macroCatalog}
              baskets={baskets}
              testId="matrix-add-series"
            />

            {/* Pull a whole basket's members into the matrix */}
            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Add Basket Members</div>
              <BasketSelect
                baskets={baskets}
                value=""
                testId="matrix-add-basket"
                onChange={(id) => {
                  const b = baskets.find((x) => x.id === id);
                  if (!b) return;
                  setMatrixSpecs((prev) => [...new Set([...prev, ...b.tickers.map((t) => `${t}:close`)])]);
                }}
              />
            </div>

            {/* Saved custom lists — server-synced; same name overwrites */}
            <div className="space-y-1.5">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">My Lists</div>
              <div className="flex items-center gap-1">
                <Hinted id="matrix-list-name"><Input
                  value={matrixListName}
                  onChange={(e) => setMatrixListName(e.target.value)}
                  placeholder="List name…"
                  className="h-6 text-[11px] flex-1 px-1.5"
                  data-testid="matrix-list-name"
                  onKeyDown={(e) => { if (e.key === "Enter") saveMatrixList(); }}
                /></Hinted>
                <Hinted id="matrix-list-save"><Button variant="outline" size="sm" className="h-6 px-2 text-[10px]"
                  onClick={saveMatrixList} disabled={matrixSpecs.length === 0}
                  data-testid="matrix-list-save">
                  Save
                </Button></Hinted>
              </div>
              {matrixLists.length === 0 ? (
                <div className="text-[9px] text-muted-foreground leading-snug">
                  Save the series above as a named list, then load it back with one click. Use Clear to start another.
                </div>
              ) : (
                <div className="space-y-0.5 max-h-[180px] overflow-y-auto">
                  {matrixLists.map((l) => {
                    const slug = l.name.replace(/\s+/g, "-");
                    return (
                      <div key={l.id} className="flex items-center gap-1 px-1 py-0.5 rounded hover:bg-accent group text-[11px]">
                        <Hinted id={`matrix-list-load-${slug}`} hint={corrHint("matrix-list-load", { read: l.specs.map(formatSpec).join(", ") })}><button
                          className="flex-1 min-w-0 text-left [overflow-wrap:anywhere] hover:text-primary font-mono"
                          onClick={() => setMatrixSpecs([...l.specs])}
                          data-testid={`matrix-list-load-${slug}`}
                        >
                          {l.name}
                        </button></Hinted>
                        <span className="text-[9px] text-muted-foreground dark:text-muted-foreground/85">{l.specs.length}</span>
                        <Hinted id="matrix-list-update"><button
                          className="opacity-0 group-hover:opacity-100 p-0.5 text-[9px] text-muted-foreground hover:text-primary"
                          onClick={() => persistMatrixLists(matrixLists.map((x) => (x.id === l.id ? { ...x, specs: [...matrixSpecs] } : x)))}
                          disabled={matrixSpecs.length === 0}
                          data-testid={`matrix-list-update-${slug}`}
                        >
                          ↻
                        </button></Hinted>
                        <Hinted id="matrix-list-delete"><button
                          className="opacity-0 group-hover:opacity-100 p-0.5 text-destructive"
                          onClick={() => deleteMatrixList(l.id)}
                          data-testid={`matrix-list-delete-${slug}`}
                        >
                          ×
                        </button></Hinted>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Quick matrix presets */}
            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Presets</div>
              <div className="flex flex-wrap gap-1">
                {[
                  { label: "REITs + Rates", specs: ["SPG:close", "O:close", "PLD:close", "PSA:close", "MACRO:DGS10", "MACRO:DGS2", "MACRO:MORTGAGE30US"] },
                  { label: "REITs + Housing", specs: ["UDR:close", "ESS:close", "MAA:close", "CPT:close", "MACRO:HOUST5F", "MACRO:PERMIT5", "MACRO:COMPU"] }, // EQR / AVB excluded (merged into VMRK)
                  { label: "REITs + Macro", specs: ["SPG:close", "O:close", "PLD:close", "MACRO:DGS10", "MACRO:VIXCLS", "MACRO:CPIAUCSL", "MACRO:UNRATE"] },
                  { label: "Net Lease", specs: ["O:close", "NNN:close", "EPRT:close", "ADC:close", "MACRO:DGS10"] },
                ].map(p => (
                  <Hinted key={p.label} id="matrix-preset"><Button variant="ghost" size="sm"
                    className="h-5 px-2 text-[10px]"
                    onClick={() => setMatrixSpecs(p.specs)}
                    data-testid={`matrix-preset-${p.label.replace(/\s+/g, "-")}`}>
                    {p.label}
                  </Button></Hinted>
                ))}
              </div>
            </div>

            </>)}

            <div className="border border-border/30 rounded p-2 bg-card/30">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">
                {uniScope === "basket" ? "Basket" : uniScope === "custom" ? "Custom List" : "Universe"}
              </div>
              <div className="text-sm font-mono font-bold text-primary" data-testid="uni-corr-count">
                {universeSpecs.length} {uniScope === "custom" ? "series" : "tickers"}
              </div>
              {/* Bar size is offered for EVERY universe (it used to show only on group runs, and
                  picking weekly is what makes a run a group run — so small universes never saw it). */}
              <div className="flex gap-0.5 pt-1">
                {(["daily", "weekly", "monthly"] as const).map((f) => (
                  <Hinted key={f} id="uni-corr-freq" className="flex-1"><button
                    onClick={() => setUniFreq(f)}
                    className={`w-full px-2 py-0.5 text-[10px] font-mono rounded border ${uniFreq === f ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent"}`}
                    data-testid={`uni-corr-freq-${f}`}
                  >
                    {f === "daily" ? "Daily" : f === "weekly" ? "Weekly" : "Monthly"}
                  </button></Hinted>
                ))}
              </div>
              {uniFreq !== "daily" && (
                <div className="text-[10px] text-muted-foreground" data-testid="uni-corr-bars-note">
                  Lookback {uniWindowEff} trading days = {uniWindowBars} {uniFreq === "weekly" ? "weekly" : "monthly"} bars
                </div>
              )}
              {groupRun && (
                <div className="space-y-1 pt-1">
                  {groupQuery.isFetching ? (
                    <Hinted id="uni-corr-cancel" className="w-full"><Button size="sm" variant="destructive" className="w-full h-7 text-xs gap-1"
                      onClick={() => setGroupRanKey("")} data-testid="uni-corr-cancel">
                      <X className="w-3 h-3" /> Cancel
                    </Button></Hinted>
                  ) : (
                    <Hinted id="uni-corr-run" className="w-full"><Button size="sm" className="w-full h-7 text-xs" disabled={universeSpecs.length < 2}
                      onClick={() => setGroupRanKey(groupKey)} data-testid="uni-corr-run">
                      {`Run ${universeSpecs.length.toLocaleString()} names`}
                    </Button></Hinted>
                  )}
                </div>
              )}
              <div className="text-[10px] text-muted-foreground">
                {uniScope === "custom"
                  ? "Hand-picked series — any metric, macro welcome"
                  : uniScope === "basket"
                    ? (uniScopeBasket ? uniScopeBasket.name : "Pick a basket above")
                    : uniLocalFiltersActive
                      ? `Filtered here from ${uniGroup.pool.length.toLocaleString()}`
                      : isFiltered
                        ? `Universe filter: ${filteredCount} of ${totalCount}`
                        : "All tickers (no filter)"}
              </div>
            </div>

            {/* Source, classification levels, geography, typed names */}
            {uniScope === "universe" && <GroupScopeControl scope={uniGroup} pairs dailySessions={uniFreq === "daily"} />}

            {uniScope !== "custom" && (
            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Metric</div>
              <MetricPicker
                value={uniMetric}
                onChange={setUniMetric}
                dense="transforms"
                testId="uni-corr-metric"
                triggerClassName="w-full h-6 font-mono text-[11px]"
              />
            </div>
            )}

            <div className="space-y-1">
              <div className="flex items-center gap-1 text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Mode<HintExplainer id="corr-mode" /></div>
              <Select value={uniMode} onValueChange={setUniMode}>
                <Hinted id="uni-corr-mode"><SelectTrigger className="h-6 text-[11px]" data-testid="uni-corr-mode">
                  <SelectValue />
                </SelectTrigger></Hinted>
                <SelectContent>
                  <SelectItem value="returns">Log Returns</SelectItem>
                  <SelectItem value="changes">Simple Changes</SelectItem>
                  <SelectItem value="levels">Levels</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Lookback</div>
              <Select value={uniWindow} onValueChange={setUniWindow}>
                <Hinted id="uni-corr-window"><SelectTrigger className="h-6 text-[11px]" data-testid="uni-corr-window">
                  <SelectValue />
                </SelectTrigger></Hinted>
                <SelectContent>
                  <SelectItem value="30">30 days</SelectItem>
                  <SelectItem value="60">60 days</SelectItem>
                  <SelectItem value="120">120 days</SelectItem>
                  <SelectItem value="252">252 days (1Y)</SelectItem>
                  <SelectItem value="504">504 days (2Y)</SelectItem>
                  <SelectItem value="1260">1260 days (5Y)</SelectItem>
                  <SelectItem value="custom">Custom…</SelectItem>
                </SelectContent>
              </Select>
              {uniWindow === "custom" && (
                <div className="flex items-center gap-1.5">
                  <Hinted id="uni-corr-window-custom"><Input
                    type="number"
                    min={20}
                    max={5000}
                    value={uniCustomWindow}
                    onChange={(e) => setUniCustomWindow(e.target.value)}
                    className="h-6 w-[80px] text-[11px] font-mono px-1.5"
                    data-testid="uni-corr-window-custom"
                  /></Hinted>
                  <span className="text-[10px] text-muted-foreground">trading days</span>
                </div>
              )}
            </div>

            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Transform (all series)</div>
              <TransformControl value={uniTransform} onChange={setUniTransform} testId="uni-corr-transform" />
            </div>

            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Lag (bars)</div>
              <LagControl
                value={uniLag}
                onChange={setUniLag}
                testId="uni-corr-lag"
                hint="Lead/lag matrix: cell = corr(row(t), col(t−lag)). Asymmetric; diagonal = each ticker's autocorrelation at the lag."
              />
            </div>

            {/* Ticker list preview (custom scope shows its own series list above) */}
            {uniScope !== "custom" && (
            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                Tickers ({universeSpecs.length})
              </div>
              <VirtualRows
                className="border border-border/20 rounded"
                height={300}
                rowHeight={20}
                items={(uniScope === "basket"
                  ? (uniScopeBasket?.tickers ?? []).map((sym) => ({ ticker: sym, name: tickers.find((x) => x.ticker === sym)?.name ?? "" }))
                  : uniFilteredList) as any[]}
                renderRow={(t: any) => (
                  <div className="flex items-baseline gap-1.5 px-1.5 h-full text-[10px] font-mono text-muted-foreground hover:bg-accent/30 border-b border-border/10 overflow-hidden whitespace-nowrap">
                    <span className="font-bold text-foreground/80">{scopeLabel(t)}</span>
                    <span className="truncate text-[9px] text-muted-foreground dark:text-muted-foreground/85">{t.name}</span>
                  </div>
                )}
              />
            </div>
            )}

            <Hinted id="uni-export-csv" className="w-full"><Button variant="outline" size="sm" className="w-full h-7 text-xs gap-1.5"
              onClick={exportUniMatrixCSV} disabled={groupRun ? !groupReady : !uniMatrixData} data-testid="uni-export-csv">
              <Download className="w-3 h-3" /> Export CSV
            </Button></Hinted>
          </div>
        ) : null}
        </div>
      </div>
      )}

      {/* Main content area */}
      <div className="flex-1 flex flex-col overflow-hidden min-h-0">
        {activeTab === "regression" ? (
          <RegressionPanel cfg={regression} onChange={setRegression} tickers={tickers as any} macro={macroCatalog} />
        ) : activeTab === "dislocations" ? (
          <DislocationScanPanel
            universeMeta={uniBaseList}
            allMeta={tickers as any}
            baskets={baskets}
            onPin={pinFromDisloc}
          />
        ) : activeTab === "drivers" ? (
          <DriverScanPanel tickers={tickers} onPin={pinFromDriver} />
        ) : activeTab === "pairwise" ? (
          <PairwiseView
            data={pairwise}
            loading={pairLoading}
            specA={specA}
            specB={specB}
            mode={corrMode}
            freq={corrFreq}
            visibleWindows={visibleWindows}
            customWindow={customValid ? customWindowNum : null}
            visibleCharts={visibleCorrCharts}
            layout={corrLayout}
            onLayoutChange={setCorrLayout}
            panesVisible={corrPanesVisible}
            onPanesVisibleChange={setCorrPanesVisible}
            indicatorsMap={indicatorsMap}
            onIndicatorsMapChange={setIndicatorsMap}
            tfEntries={tfEntries}
            tfWindow={tfWindow}
            tfSince={corrStart}
            lagBars={corrLagNum}
            onLagChange={(l) => setCorrLag(String(l))}
            transformA={corrTransformA}
            transformB={corrTransformB}
            timeRange={corrTimeRange}
            onTimeRangeChange={setCorrTimeRange}
          />
        ) : activeTab === "matrix" && groupRun ? (
          <GroupMatrixView
            data={groupQuery.data}
            loading={groupQuery.isFetching}
            progress={groupProgress}
            error={groupQuery.error ? `This run couldn't finish: ${(groupQuery.error as Error).message}. Narrow the group or set a Top N.` : null}
            ready={groupReady}
            count={universeSpecs.length}
            weekly={uniFreq === "weekly"}
            monthly={uniFreq === "monthly"}
            onPair={(a, b) => navigateToPairs(a.split(":")[0], b.split(":")[0], "close")}
            table={(rows, pRows) => {
              const g = groupQuery.data!;
              const shown = g.labels.map((l) => (l.startsWith("MACRO:") ? l.slice(6) : l.replace(/:close$/, "")));
              return <HeatmapMatrix matrix={rows} labels={shown} pValues={pRows} lagApplied={!!uniLagNum} fullLabels={g.labels} />;
            }}
            clusters={(rows) => {
              const g = groupQuery.data!;
              const shown = g.labels.map((l) => (l.startsWith("MACRO:") ? l.slice(6) : l.replace(/:close$/, "")));
              return <HrpPanel labels={g.labels} displayLabels={shown} matrix={rows} bar={uniFreq} />;
            }}
          />
        ) : activeTab === "matrix" ? (
          <UniverseMatrixView
            data={uniMatrixData}
            loading={uniMatrixLoading}
            tickerCount={universeSpecs.length}
            transform={uniTransform}
            lagBars={uniLagNum}
          />
        ) : null}
      </div>
    </div>
  );
}

// ── Methodology Panel ──
function MethodologyPanel({ mode }: { mode: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border border-border/30 rounded bg-card/20">
      <Hinted id="methodology-toggle" side="top"><button
        className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-muted/30 transition-colors"
        onClick={() => setOpen(!open)}
        data-testid="methodology-toggle"
      >
        {open ? <ChevronDown className="w-3 h-3 text-muted-foreground" /> : <ChevronRight className="w-3 h-3 text-muted-foreground" />}
        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Methodology &amp; Interpretation Guide</span>
      </button></Hinted>
      {open && (
        <div className="px-3 pb-3 space-y-3 text-[11px] text-muted-foreground leading-relaxed">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Pearson vs Spearman */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-foreground/80">Pearson vs Spearman</div>
              <div>Pearson measures linear association between two series. Spearman uses rank ordering, making it robust to outliers and nonlinearity. If they diverge by more than ~0.15, the relationship may be driven by a few extreme observations or be nonlinear.</div>
            </div>
            {/* Fisher CI */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-foreground/80">Fisher-Transform Confidence Intervals</div>
              <div>The dashed lines on the rolling correlation chart show the 95% confidence interval using the Fisher z-transformation. Narrow bands indicate a precise estimate; wide bands suggest the window may be too short or the relationship too noisy to trust.</div>
            </div>
            {/* ADF & Stationarity */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-foreground/80">ADF Stationarity Test</div>
              <div>The Augmented Dickey-Fuller test checks whether each series has a unit root (non-stationary). Correlating two non-stationary series in levels often produces spurious results. If both series are non-stationary, use Log Returns mode or check for cointegration.</div>
            </div>
            {/* Cointegration */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-foreground/80">Engle-Granger Cointegration</div>
              <div>Even if two series are individually non-stationary, they may share a long-run equilibrium (cointegrated). The EG test runs an ADF test on OLS residuals. If cointegrated (p&lt;0.05), the level relationship is meaningful and the spread is mean-reverting — useful for pairs trading.</div>
            </div>
            {/* Rolling Beta */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-foreground/80">Rolling Beta</div>
              <div>Rolling OLS slope of series A on series B, using the same window as the rolling correlation. A stable beta suggests a consistent linear relationship; a drifting beta indicates the sensitivity of A to B is changing over time, which matters for hedge ratios.</div>
            </div>
            {/* Mode guidance */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-foreground/80">When to Use Which Mode</div>
              <div>
                {mode === "levels" ? (
                  <><strong>Levels mode (current):</strong> Best for identifying cointegrated pairs or long-run equilibrium relationships. Watch out for spurious correlation if series are non-stationary and not cointegrated.&nbsp;</>
                ) : (
                  <><strong>Log Returns mode (current):</strong> Removes trend and makes series stationary. The standard choice for measuring co-movement and beta estimation. Pearson and Spearman should be compared here.&nbsp;</>
                )}
                Cross-correlation lags show lead/lag relationships. ACF plots reveal serial dependence — high AC(1) inflates correlation significance, which is why Effective N adjusts downward.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Pairwise View ──
function PairwiseView({
  data,
  loading,
  specA,
  specB,
  mode,
  freq,
  visibleWindows,
  customWindow,
  visibleCharts,
  layout,
  onLayoutChange,
  panesVisible,
  onPanesVisibleChange,
  indicatorsMap,
  onIndicatorsMapChange,
  tfEntries,
  tfWindow,
  tfSince,
  lagBars,
  onLagChange,
  transformA,
  transformB,
  timeRange,
  onTimeRangeChange,
}: {
  data: PairwiseResult | undefined;
  loading: boolean;
  specA: string;
  specB: string;
  mode: string;
  freq: CorrFrequency;
  visibleWindows: Set<number>;
  customWindow: number | null;
  visibleCharts: Set<string>;
  layout: GridLayout;
  onLayoutChange: (l: GridLayout) => void;
  panesVisible: number | "all";
  onPanesVisibleChange: (v: number | "all") => void;
  indicatorsMap: Record<number, ActiveIndicators>;
  onIndicatorsMapChange: React.Dispatch<React.SetStateAction<Record<number, ActiveIndicators>>>;
  tfEntries: TFEntry[];
  tfWindow: number;
  /** Start of the statistics' sample ("" = all history). */
  tfSince: string;
  lagBars: number;
  onLagChange: (lag: number) => void;
  transformA: LegTransform | null;
  transformB: LegTransform | null;
  timeRange: string;
  onTimeRangeChange: (r: string) => void;
}) {
  const [maximizedChart, setMaximizedChart] = useState<string | null>(null);
  const [acfMode, setAcfMode] = useState<"acf" | "pacf">("acf");
  const [paneOffset, setPaneOffset] = useState(0);
  const [showIndicators, setShowIndicators] = useState(false);
  const [chartChrome, setChartChrome] = useChartChrome();
  const [indicatorPaneId, setIndicatorPaneId] = useState<number | null>(null);
  // Drag-resize track fractions (ChartArea parity)
  const gridRef = useRef<HTMLDivElement>(null);

  const isIntraday = freq === "hourly";
  const hasError = !data || !!(data as any).error;

  // {time,value} → LWC point (hourly times are epoch-second strings from the engine)
  const toPt = useCallback(
    (d: { time: string; value: number }) => ({ time: (isIntraday ? Number(d.time) : d.time) as any, value: d.value }),
    [isIntraday]
  );
  // LWC throws on non-finite values — one bad point must not crash the pane.
  const toPts = useCallback(
    (arr: { time: string; value: number }[]) => arr.filter((d) => Number.isFinite(d.value)).map(toPt),
    [toPt]
  );

  // ── Cross-pane time-axis sync (ChartArea parity) ──
  // Daily panes share ChartPane's global daily spacer axis; hourly panes get an
  // explicit shared spacer built from the aligned intraday axis, so logical-range
  // sync stays index-aligned across Levels / Rolling / Beta.
  const lwcChartsRef = useRef(new Map<number, IChartApi>());
  const syncingRef = useRef(false);
  const syncPendingSrcRef = useRef<number | null>(null);
  const syncRafRef = useRef(0);
  // Coalesce range broadcasts into one rAF apply and skip no-op sets. Crucially,
  // read the source chart's LIVE range at flush time — applying a snapshot taken
  // at event time means async echo events re-apply a stale range onto the pane
  // the user is actively dragging, which rubber-bands the pan ("frozen" charts).
  const flushSync = useCallback(() => {
    syncRafRef.current = 0;
    const src = syncPendingSrcRef.current;
    syncPendingSrcRef.current = null;
    if (src == null) return;
    const srcChart = lwcChartsRef.current.get(src);
    if (!srcChart) return;
    let range: { from: number; to: number } | null = null;
    try { range = srcChart.timeScale().getVisibleLogicalRange() as { from: number; to: number } | null; } catch {}
    if (!range) return;
    syncingRef.current = true;
    for (const [id, other] of lwcChartsRef.current) {
      if (id === src) continue;
      try {
        const cur = other.timeScale().getVisibleLogicalRange();
        if (cur && Math.abs(cur.from - range.from) < 0.5 && Math.abs(cur.to - range.to) < 0.5) continue;
        other.timeScale().setVisibleLogicalRange(range);
      } catch {}
    }
    syncingRef.current = false;
  }, []);
  const handleLwcChartReady = useCallback((paneId: number, chart: IChartApi) => {
    lwcChartsRef.current.set(paneId, chart);
    (window as any).__corrCharts = lwcChartsRef.current; // debug hook
    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range || syncingRef.current) return;
      // First writer per frame wins — an async echo from a follower pane must
      // not steal the source role from the pane the user is interacting with.
      if (syncPendingSrcRef.current == null) syncPendingSrcRef.current = paneId;
      if (!syncRafRef.current) syncRafRef.current = requestAnimationFrame(flushSync);
    });
  }, [flushSync]);
  const handleLwcChartDestroyed = useCallback((paneId: number) => {
    lwcChartsRef.current.delete(paneId);
  }, []);
  // Non-daily panes get their own axis (Charts parity): hourly epoch seconds,
  // or the weekly/monthly bar dates. On the default ~4.8k-day global axis a
  // weekly/monthly series is sparse, so LWC's minimum bar spacing capped "Max"
  // at roughly the last two years.
  const hourlySpacerTimes = useMemo(() => {
    if (!data?.levelsA?.length) return null;
    if (isIntraday) return data.levelsA.map((d) => Number(d.time));
    if (freq !== "daily") return data.levelsA.map((d) => String(d.time));
    return null;
  }, [isIntraday, freq, data]);

  // ── PlottedSeries for the ChartPane-rendered panes ──
  const levelsSeries: PlottedSeries[] = useMemo(() => {
    if (hasError || !data!.levelsA?.length) return [];
    const labelA = legLabel(specA, transformA);
    const labelB = legLabel(specB, transformB);
    const out: PlottedSeries[] = [{
      id: "corr:levelsA",
      ticker: "CORR",
      metric: labelA,
      color: COLORS.primary,
      paneIndex: LWC_PANE_IDS.levels,
      data: toPts(data!.levelsA) as any,
      visible: true,
      label: labelA,
    }];
    if (data!.levelsB?.length) {
      out.push({
        id: "corr:levelsB",
        ticker: "CORR",
        metric: labelB,
        color: COLORS.secondary,
        paneIndex: LWC_PANE_IDS.levels,
        data: toPts(data!.levelsB) as any,
        visible: true,
        label: labelB,
      });
    }
    return out;
  }, [data, hasError, specA, specB, transformA, transformB, toPt]);

  const activeWindowsSorted = useMemo(() => {
    const ws = [...Array.from(visibleWindows), ...(customWindow ? [customWindow] : [])];
    return ws.filter((w, i, a) => a.indexOf(w) === i).sort((x, y) => x - y);
  }, [visibleWindows, customWindow]);

  const rollingSeries: PlottedSeries[] = useMemo(() => {
    if (hasError || !data!.multiWindowRolling) return [];
    const out: PlottedSeries[] = [];
    for (const w of activeWindowsSorted) {
      const arr = data!.multiWindowRolling[w];
      if (!arr || arr.length === 0) continue;
      out.push({
        id: `corr:roll:${w}`,
        ticker: "CORR",
        metric: `${w}-bar ρ`,
        color: windowColor(w),
        paneIndex: LWC_PANE_IDS.rolling,
        data: toPts(arr) as any,
        visible: true,
        label: `${w}-bar ρ`,
        sharedScale: true,
      });
    }
    if (out.length > 0 && data!.rollingCI?.length) {
      out.push({
        id: "corr:ci-upper",
        ticker: "CORR",
        metric: "95% CI",
        color: "rgba(100,180,255,0.35)",
        lineWidth: 1,
        lineStyle: 2,
        paneIndex: LWC_PANE_IDS.rolling,
        data: toPts(data!.rollingCI.map((d) => ({ time: d.time, value: d.upper }))) as any,
        visible: true,
        label: "95% CI+",
        sharedScale: true,
      });
      out.push({
        id: "corr:ci-lower",
        ticker: "CORR",
        metric: "95% CI",
        color: "rgba(100,180,255,0.35)",
        lineWidth: 1,
        lineStyle: 2,
        paneIndex: LWC_PANE_IDS.rolling,
        data: toPts(data!.rollingCI.map((d) => ({ time: d.time, value: d.lower }))) as any,
        visible: true,
        label: "95% CI−",
        sharedScale: true,
      });
    }
    return out;
  }, [data, hasError, activeWindowsSorted, toPt]);

  const betaSeries: PlottedSeries[] = useMemo(() => {
    if (hasError || !data!.rollingBeta?.length) return [];
    return [{
      id: "corr:beta",
      ticker: "CORR",
      metric: "Rolling β",
      color: "#ec4899",
      paneIndex: LWC_PANE_IDS.rollingBeta,
      data: toPts(data!.rollingBeta) as any,
      visible: true,
      label: `β: ${legLabel(specA, transformA)} ~ ${legLabel(specB, transformB)}`,
    }];
  }, [data, hasError, specA, specB, transformA, transformB, toPt]);

  // ── Active pane keys, in canonical order ──
  const paneKeysActive = useMemo(() => {
    if (hasError) return [] as string[];
    const keys: string[] = [];
    if (visibleCharts.has("levels") && levelsSeries.length > 0) keys.push("levels");
    if (visibleCharts.has("rolling") && rollingSeries.length > 0) keys.push("rolling");
    if (visibleCharts.has("rollingBeta") && betaSeries.length > 0) keys.push("rollingBeta");
    if (visibleCharts.has("tfDivergence")) keys.push("tfDivergence");
    if (visibleCharts.has("scatter")) keys.push("scatter");
    if (visibleCharts.has("crossCorr")) keys.push("crossCorr");
    if (visibleCharts.has("acfA")) keys.push("acfA");
    if (visibleCharts.has("acfB")) keys.push("acfB");
    return keys;
  }, [hasError, visibleCharts, levelsSeries.length, rollingSeries.length, betaSeries.length]);

  // ── Charts-tab layout mechanics: visible window + paging + resizable grid ──
  const maximizedKey = maximizedChart && paneKeysActive.includes(maximizedChart) ? maximizedChart : null;
  const count = panesVisible === "all" ? paneKeysActive.length : Math.min(panesVisible, paneKeysActive.length);
  const start = Math.min(paneOffset, Math.max(0, paneKeysActive.length - count));
  const shownKeys = maximizedKey ? [maximizedKey] : paneKeysActive.slice(start, start + count);
  const canPagePrev = !maximizedKey && panesVisible !== "all" && start > 0;
  const canPageNext = !maximizedKey && panesVisible !== "all" && start + count < paneKeysActive.length;

  const gridDims = useMemo(() => {
    const { cols } = parseGrid(layout);
    return { cols, rows: Math.max(1, Math.ceil(Math.max(1, shownKeys.length) / cols)) };
  }, [layout, shownKeys.length]);

  // Reset the drag-resize fractions to equal whenever the grid dimensions change.
  // Splits ride the workspace; saved ones come back when they fit the grid (lib/useGridSplits).
  const { colFracs, setColFracs, rowFracs, setRowFracs, save: saveGridSplits, reset: resetGridSplits } = useGridSplits("gridsplit:correlation-pairwise", gridDims);

  const computedGridStyle = useMemo((): React.CSSProperties => {
    if (maximizedKey) {
      return { display: "grid", gridTemplateColumns: "1fr", gridTemplateRows: "1fr", height: "100%" };
    }
    const cols = colFracs.length === gridDims.cols ? colFracs : Array(gridDims.cols).fill(1);
    const rows = rowFracs.length === gridDims.rows ? rowFracs : Array(gridDims.rows).fill(1);
    return {
      display: "grid",
      gridTemplateColumns: cols.map((f) => `${f}fr`).join(" "),
      gridTemplateRows: rows.map((f) => `${f}fr`).join(" "),
      height: "100%",
    };
  }, [colFracs, rowFracs, gridDims.cols, gridDims.rows, maximizedKey]);

  // Drag a grid divider to resize adjacent rows/columns (fraction-based, ChartArea parity).
  const startDividerDrag = useCallback((
    e: React.MouseEvent,
    axis: "row" | "col",
    index: number,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const el = gridRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const isRow = axis === "row";
    const startPos = isRow ? e.clientY : e.clientX;
    const total = isRow ? rect.height : rect.width;
    const fracs = isRow ? rowFracs : colFracs;
    const setFracs = isRow ? setRowFracs : setColFracs;
    const a0 = fracs[index] ?? 1;
    const b0 = fracs[index + 1] ?? 1;
    const sumFr = fracs.reduce((s, f) => s + f, 0);
    const MIN = 0.12 * sumFr; // don't let a track collapse below ~12%

    // One state update per frame: each update re-renders every pane.
    let raf = 0, pendingPos = startPos;
    const onMove = (ev: MouseEvent) => {
      pendingPos = isRow ? ev.clientY : ev.clientX;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const deltaFr = ((pendingPos - startPos) / total) * sumFr;
        let a = a0 + deltaFr;
        let b = b0 - deltaFr;
        if (a < MIN) { b -= MIN - a; a = MIN; }
        if (b < MIN) { a -= MIN - b; b = MIN; }
        setFracs((prev) => {
          const next = [...prev];
          next[index] = a;
          next[index + 1] = b;
          return next;
        });
      });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      saveGridSplits();
    };
    document.body.style.cursor = isRow ? "row-resize" : "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [rowFracs, colFracs]);

  // LWC panes currently active — drive the indicators panel pane selector.
  // Carrying Series A's ticker (when it is a plain stock leg) lets the panel's
  // ticker-aware helpers (Find Best MA, autocorr best-lag) work like on Charts.
  const lwcPaneTicker = useMemo(() => {
    if (!specA || specA.startsWith("MACRO:") || isBasketSpec(specA)) return undefined;
    const t = specA.split(":")[0];
    return /^[A-Za-z0-9.\-]{1,12}$/.test(t) ? t.toUpperCase() : undefined;
  }, [specA]);
  const lwcPaneInfos: PaneInfo[] = useMemo(
    () =>
      paneKeysActive
        .filter((k) => LWC_PANE_IDS[k] !== undefined)
        .map((k) => ({ id: LWC_PANE_IDS[k], label: CHART_LABELS[k], ticker: lwcPaneTicker })),
    [paneKeysActive, lwcPaneTicker]
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
        Computing correlation...
      </div>
    );
  }

  if (!data || (data as any).error) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
        {(data as any)?.error || "Select two series to analyze"}
      </div>
    );
  }

  const s = data.summary;
  const labelA = legLabel(specA, transformA);
  const labelB = legLabel(specB, transformB);
  const sameSeriesNoLag =
    specA === specB &&
    lagBars === 0 &&
    JSON.stringify(transformA) === JSON.stringify(transformB);

  // ── Pane renderers (keyed by CHART_KEYS, order fixed by paneKeysActive) ──
  const hasPacf = (data.pacfA?.length ?? 0) > 0;
  const usePacf = acfMode === "pacf" && hasPacf;
  const acfKind = usePacf ? "PACF" : "ACF";
  const acfDataA = usePacf ? data.pacfA! : data.acfA;
  const acfDataB = usePacf ? data.pacfB! : data.acfB;

  const acfHeaderRight = (acfData: { lag: number; value: number }[]) => {
    const strongest = strongestAcfLag(acfData, s.observations);
    return (
      <div className="flex items-center gap-1.5" onDoubleClick={(e) => e.stopPropagation()}>
        {strongest && (
          <span className="text-[9px] font-mono whitespace-nowrap" data-testid="acf-strongest">
            <span className="text-muted-foreground">strongest </span>
            <span style={{ color: guardText(TW_FUCHSIA_400) }}>
              lag {strongest.lag} ({strongest.value >= 0 ? "+" : ""}{strongest.value.toFixed(3)})
            </span>
            {!strongest.isSignificant && <span className="text-muted-foreground"> n.s.</span>}
          </span>
        )}
        {hasPacf && (["acf", "pacf"] as const).map((m) => (
          <Hinted key={m} id={`acf-mode-${m}`}><button
            onClick={(e) => { e.stopPropagation(); setAcfMode(m); }}
            className={`px-1.5 py-0.5 rounded text-[9px] font-mono uppercase border ${
              acfMode === m
                ? "bg-primary/20 text-primary border-primary/40"
                : "text-muted-foreground border-border hover:text-foreground"
            }`}
            data-testid={`acf-mode-${m}`}
          >
            {m}
          </button></Hinted>
        ))}
      </div>
    );
  };

  const toggleMax = (key: string) => setMaximizedChart(maximizedKey === key ? null : key);

  const renderPane = (key: string): React.ReactNode => {
    switch (key) {
      case "levels":
        return (
          <CorrLwcPane
            paneId={LWC_PANE_IDS.levels}
            label={`${labelA} vs ${labelB} (Levels)`}
            series={levelsSeries}
            indicators={indicatorsMap[LWC_PANE_IDS.levels] || NO_INDICATORS}
            intraday={isIntraday}
            spacerTimes={hourlySpacerTimes}
            timeRange={timeRange}
            onMaximizeToggle={() => toggleMax("levels")}
            onChartReady={handleLwcChartReady}
            onChartDestroyed={handleLwcChartDestroyed}
            onChangeIndicators={(id, ind) => onIndicatorsMapChange((prev) => ({ ...prev, [id]: ind }))}
            frequency={freq}
          />
        );
      case "rolling":
        return (
          <CorrLwcPane
            paneId={LWC_PANE_IDS.rolling}
            label={`Rolling Correlation (${activeWindowsSorted.join(" / ")} bars)`}
            series={rollingSeries}
            indicators={indicatorsMap[LWC_PANE_IDS.rolling] || NO_INDICATORS}
            intraday={isIntraday}
            spacerTimes={hourlySpacerTimes}
            timeRange={timeRange}
            onMaximizeToggle={() => toggleMax("rolling")}
            onChartReady={handleLwcChartReady}
            onChartDestroyed={handleLwcChartDestroyed}
            onChangeIndicators={(id, ind) => onIndicatorsMapChange((prev) => ({ ...prev, [id]: ind }))}
            frequency={freq}
          />
        );
      case "rollingBeta":
        return (
          <CorrLwcPane
            paneId={LWC_PANE_IDS.rollingBeta}
            label={`Rolling Beta: ${labelA} ~ ${labelB}${s.betaUnit ? ` (${s.betaUnit})` : ""}`}
            series={betaSeries}
            indicators={indicatorsMap[LWC_PANE_IDS.rollingBeta] || NO_INDICATORS}
            intraday={isIntraday}
            spacerTimes={hourlySpacerTimes}
            timeRange={timeRange}
            onMaximizeToggle={() => toggleMax("rollingBeta")}
            onChartReady={handleLwcChartReady}
            onChartDestroyed={handleLwcChartDestroyed}
            onChangeIndicators={(id, ind) => onIndicatorsMapChange((prev) => ({ ...prev, [id]: ind }))}
            frequency={freq}
          />
        );
      case "tfDivergence":
        return (
          <CanvasChartWrapper
            title="Cross-Timeframe Divergence"
            chartId="tfDivergence"
            isMaximized={maximizedKey === "tfDivergence"}
            onMaximize={setMaximizedChart}
            height={260}
          >
            {(h) => (
              <div style={{ height: h }}>
                <TFDivergenceContent entries={tfEntries} window={tfWindow} since={tfSince} />
              </div>
            )}
          </CanvasChartWrapper>
        );
      case "scatter":
        return (
          <CanvasChartWrapper
            title={`Scatter: ${labelA} vs ${labelB}`}
            chartId="scatter"
            isMaximized={maximizedKey === "scatter"}
            onMaximize={setMaximizedChart}
            height={350}
          >
            {(h) => (
              <ScatterCanvas
                data={data.scatter}
                labelX={labelB}
                labelY={labelA}
                beta={s.beta}
                alpha={s.alpha}
                height={h}
                hideTitle
              />
            )}
          </CanvasChartWrapper>
        );
      case "crossCorr":
        return (
          <CanvasChartWrapper
            title={`Corr vs Lag (${data.crossCorrelation[0]?.lag} to +${data.crossCorrelation[data.crossCorrelation.length - 1]?.lag}) — click to set lag`}
            chartId="crossCorr"
            isMaximized={maximizedKey === "crossCorr"}
            onMaximize={setMaximizedChart}
            height={280}
            headerRight={lagBars !== 0 ? (
              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded whitespace-nowrap" style={{ color: guardText(TW_FUCHSIA_400), backgroundColor: "#e879f922" }}>
                lag {lagBars > 0 ? "+" : ""}{lagBars} applied
              </span>
            ) : undefined}
          >
            {(h) => (
              <CrossCorrChart
                data={data.crossCorrelation}
                labelA={labelA}
                labelB={labelB}
                height={h}
                hideTitle
                selectedLag={lagBars}
                onSelectLag={onLagChange}
              />
            )}
          </CanvasChartWrapper>
        );
      case "acfA":
        return (
          <CanvasChartWrapper
            title={`${acfKind}: ${labelA}`}
            chartId="acfA"
            isMaximized={maximizedKey === "acfA"}
            onMaximize={setMaximizedChart}
            height={200}
            headerRight={acfHeaderRight(acfDataA)}
          >
            {(h) => <ACFChart data={acfDataA} nObs={s.observations} title="" height={h} hideTitle />}
          </CanvasChartWrapper>
        );
      case "acfB":
        return (
          <CanvasChartWrapper
            title={`${acfKind}: ${labelB}`}
            chartId="acfB"
            isMaximized={maximizedKey === "acfB"}
            onMaximize={setMaximizedChart}
            height={200}
            headerRight={acfHeaderRight(acfDataB)}
          >
            {(h) => <ACFChart data={acfDataB} nObs={s.observations} title="" height={h} hideTitle />}
          </CanvasChartWrapper>
        );
      default:
        return null;
    }
  };

  return (
    <div className="flex-1 flex overflow-hidden min-h-0" data-testid="pairwise-view">
    <div className="flex-1 flex flex-col overflow-hidden p-3 gap-3 min-w-0">
      {/* Summary stats + diagnostics + methodology (scrolls if tall so charts keep room) */}
      <div className="flex-shrink-0 max-h-[45%] overflow-y-auto space-y-3">
      {/* Summary stats row */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-9 gap-2">
        {[
          { label: "Pearson ρ", value: s.correlation.toFixed(4), color: corrColor(s.correlation), sub: data.diagnostics?.fisherCI ? `95% CI [${data.diagnostics.fisherCI.lower.toFixed(3)}, ${data.diagnostics.fisherCI.upper.toFixed(3)}]` : undefined },
          ...(lagBars !== 0 ? [{ label: "Lag", value: `${lagBars > 0 ? "+" : ""}${lagBars} bars`, color: TW_FUCHSIA_400, sub: lagBars > 0 ? "B leads A" : "A leads B" }] : []),
          { label: "Spearman ρₛ", value: (s.spearmanCorrelation ?? 0).toFixed(4), color: corrColor(s.spearmanCorrelation ?? 0) },
          { label: "R²", value: s.rSquared.toFixed(4), color: TW_SLATE_400 },
          { label: "Beta (β)", value: s.betaUnit ? s.beta.toFixed(2) : s.beta.toFixed(4), color: TW_SLATE_400, sub: s.betaUnit ? `${s.betaUnit}${s.skipped ? ` · ${s.skipped} periods left out (value ≤ 0)` : ""}` : s.betaUnit },
          { label: "Observations", value: String(s.observations), color: TW_SLATE_400, sub: s.since ? `since ${s.since}` : undefined },
          { label: "Eff. N*", value: String(s.effectiveN), color: s.effectiveN < s.observations * 0.5 ? "#ef4444" : TW_SLATE_400 },
          { label: "t-Stat", value: s.tStat.toFixed(3), color: TW_SLATE_400 },
          { label: "p-Value", value: s.pValue < 0.001 ? "<0.001" : s.pValue.toFixed(4), color: s.pValue < 0.05 ? "#22c55e" : "#ef4444" },
          ...(data.diagnostics?.cointegration ? [{
            label: "Coint. (EG)",
            value: data.diagnostics.cointegration.isCointegrated ? "Yes" : "No",
            color: data.diagnostics.cointegration.isCointegrated ? "#22c55e" : TW_SLATE_400,
            sub: `ADF=${data.diagnostics.cointegration.stat.toFixed(2)}, p=${data.diagnostics.cointegration.pValue < 0.001 ? "<.001" : data.diagnostics.cointegration.pValue.toFixed(3)}`,
          }] : []),
        ].map(stat => (
          <div key={stat.label} className="border border-border/30 rounded p-2 bg-card/30">
            <div className="text-[9px] uppercase font-semibold text-muted-foreground tracking-wider">{stat.label}</div>
            <div className="text-sm font-mono font-bold" style={{ color: guardText(stat.color) }}>{stat.value}</div>
            {(stat as any).sub && <div className="text-[8px] font-mono text-muted-foreground dark:text-muted-foreground/85 mt-0.5">{(stat as any).sub}</div>}
          </div>
        ))}
      </div>

      {/* Diagnostics panel */}
      {data.diagnostics && (() => {
        const d = data.diagnostics;
        const warnings: string[] = [];
        if (Math.abs(s.autoCorrelationA) > 0.3 || Math.abs(s.autoCorrelationB) > 0.3) {
          warnings.push(`High autocorrelation: ${labelA} AC(1)=${s.autoCorrelationA.toFixed(3)}, ${labelB} AC(1)=${s.autoCorrelationB.toFixed(3)}. Effective N reduced to ${s.effectiveN}.`);
        }
        if (mode === "levels" && d.adfA && !d.adfA.isStationary) {
          warnings.push(`${labelA} is non-stationary (ADF=${d.adfA.stat.toFixed(2)}, p=${d.adfA.pValue.toFixed(3)}). Level correlation may be spurious.`);
        }
        if (mode === "levels" && d.adfB && !d.adfB.isStationary) {
          warnings.push(`${labelB} is non-stationary (ADF=${d.adfB.stat.toFixed(2)}, p=${d.adfB.pValue.toFixed(3)}). Level correlation may be spurious.`);
        }
        if (mode === "levels" && d.cointegration && !d.cointegration.isCointegrated && d.adfA && !d.adfA.isStationary) {
          warnings.push(`No cointegration detected (EG stat=${d.cointegration.stat.toFixed(2)}, p=${d.cointegration.pValue.toFixed(3)}). The level relationship may not represent a stable equilibrium. Consider using Log Returns mode.`);
        }
        if (mode === "levels" && d.cointegration?.isCointegrated) {
          warnings.push(`Cointegrated pair (EG p=${d.cointegration.pValue.toFixed(3)}). The spread is mean-reverting — pair/equilibrium analysis is valid.`);
        }
        if (mode === "returns" && Math.abs(s.correlation - (s.spearmanCorrelation ?? 0)) > 0.15) {
          warnings.push(`Pearson (${s.correlation.toFixed(3)}) and Spearman (${(s.spearmanCorrelation ?? 0).toFixed(3)}) diverge, suggesting nonlinear or outlier-driven relationship.`);
        }
        if (warnings.length === 0) return null;
        return (
          <div className="border border-amber-500/30 bg-amber-500/5 rounded p-2 space-y-1">
            {warnings.map((w, i) => (
              <div key={i} className="text-[11px] text-amber-400">{w}</div>
            ))}
          </div>
        );
      })()}

      {sameSeriesNoLag && (
        <div className="border border-sky-500/30 bg-sky-500/5 rounded p-2 text-[11px] text-sky-400" data-testid="same-series-hint">
          Both legs are the same series with lag 0, so ρ ≡ 1 by definition. Set a lag in the sidebar (or
          click a bar on the Corr vs Lag plot) to study this series' autocorrelation — or read the
          ACF / PACF panes below, which show it across all lags at once.
        </div>
      )}

      {/* Methodology & Guidance Panel */}
      <MethodologyPanel mode={mode} />
      </div>

      {/* Chart-area toolbar — same layout controls as the Charts tab */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        <span className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">
          {paneKeysActive.length} plot{paneKeysActive.length === 1 ? "" : "s"}
        </span>

        {/* Visible time window (Charts parity) — Max fits everything, tighter
            windows leave history off-screen so the panes can pan/scroll. */}
        <div className="flex gap-0.5 ml-2" data-testid="corr-time-range">
          {["1Y", "3Y", "5Y", "YTD", "all"].map((r) => (
            <Hinted key={r} id="corr-range"><button
              onClick={() => onTimeRangeChange(r)}
              className={`px-1.5 py-0.5 text-[10px] font-mono rounded border transition-colors ${
                timeRange === r
                  ? "bg-primary text-primary-foreground border-primary"
                  : "border-border/40 text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
              data-testid={`corr-range-${r}`}
            >
              {r === "all" ? "Max" : r}
            </button></Hinted>
          ))}
        </div>

        <div className="flex-1" />
        {paneKeysActive.length > 1 && (
          <>
            <Select
              value={String(panesVisible)}
              onValueChange={(v) => { onPanesVisibleChange(v === "all" ? "all" : parseInt(v)); setPaneOffset(0); }}
            >
              <Hinted id="corr-panes-visible"><SelectTrigger className="h-6 text-[10px] w-auto min-w-[110px]" data-testid="corr-panes-visible">
                <Layers className="w-3 h-3 mr-1" />
                <SelectValue />
              </SelectTrigger></Hinted>
              <SelectContent>
                {Array.from({ length: Math.min(paneKeysActive.length, 6) }, (_, i) => (
                  <SelectItem key={i + 1} value={String(i + 1)}>{i + 1} pane{i > 0 ? "s" : ""}</SelectItem>
                ))}
                <SelectItem value="all">All ({paneKeysActive.length})</SelectItem>
              </SelectContent>
            </Select>

            {/* Pane pagination arrows */}
            {(canPagePrev || canPageNext) && (
              <div className="flex gap-0.5">
                <Hinted id="corr-pane-page-prev"><Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0"
                  disabled={!canPagePrev}
                  onClick={() => setPaneOffset(Math.max(0, start - 1))}
                  data-testid="corr-pane-page-prev"
                >
                  <ChevronLeft className="w-3 h-3" />
                </Button></Hinted>
                <span className="text-[9px] text-muted-foreground flex items-center tabular-nums">
                  {start + 1}–{Math.min(start + count, paneKeysActive.length)}/{paneKeysActive.length}
                </span>
                <Hinted id="corr-pane-page-next"><Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0"
                  disabled={!canPageNext}
                  onClick={() => setPaneOffset(start + 1)}
                  data-testid="corr-pane-page-next"
                >
                  <ChevronRight className="w-3 h-3" />
                </Button></Hinted>
              </div>
            )}

            <GridLayoutPicker
              value={layout}
              onChange={onLayoutChange}
              testId="corr-grid-picker"
            />
          </>
        )}

        {/* Indicators panel toggle (Charts-tab parity) */}
        {lwcPaneInfos.length > 0 && (
          <Hinted id="corr-toggle-indicators"><Button
            variant={showIndicators ? "default" : "ghost"}
            size="sm"
            className="h-6 px-2 text-[10px] gap-1"
            onClick={() => setShowIndicators(v => !v)}
            data-testid="corr-toggle-indicators"
          >
            <SlidersHorizontal className="w-3 h-3" />
            Indicators
          </Button></Hinted>
        )}

        {/* Axis labels + current-value lines (Charts-tab parity — global
            preference shared by all non-Charts chart surfaces) */}
        {lwcPaneInfos.length > 0 && (
          <>
            <Hinted id="corr-toggle-axis-labels" hint={corrHint("corr-toggle-axis-labels", { read: labelsModeTitle(chartChrome.axisLabels) })}><Button
              variant="ghost"
              size="sm"
              className={`h-6 px-2 text-[10px] gap-1 ${chartChrome.axisLabels === false ? "text-muted-foreground dark:text-muted-foreground/85" : chartChrome.axisLabels === "hover" ? "text-primary" : ""}`}
              onClick={() => setChartChrome({ axisLabels: cycleLabelsMode(chartChrome.axisLabels) })}
              data-testid="corr-toggle-axis-labels"
              data-mode={chartChrome.axisLabels === false ? "off" : chartChrome.axisLabels === "hover" ? "hover" : "on"}
            >
              {labelsModeLabel(chartChrome.axisLabels)}
            </Button></Hinted>
            <Hinted id="corr-toggle-price-lines" hint={corrHint("corr-toggle-price-lines", { read: priceLinesModeTitle(chartChrome.priceLines) })}><Button
              variant="ghost"
              size="sm"
              className={`h-6 px-2 text-[10px] gap-1 ${chartChrome.priceLines === false ? "text-muted-foreground dark:text-muted-foreground/85" : chartChrome.priceLines === "hover" ? "text-primary" : ""}`}
              onClick={() => setChartChrome({ priceLines: cycleLabelsMode(chartChrome.priceLines) })}
              data-testid="corr-toggle-price-lines"
              data-mode={chromeModeName(chartChrome.priceLines)}
            >
              {priceLinesModeLabel(chartChrome.priceLines)}
            </Button></Hinted>
          </>
        )}

        {/* Hand-off: remap the Charts tab's layout onto this pair's ratio.
            Only for plain ticker legs (MACRO series have no price ratio). */}
        {(() => {
          const legTicker = (spec: string): string | null => {
            if (!spec || spec.startsWith("MACRO:") || isBasketSpec(spec)) return null;
            const t = spec.split(":")[0];
            return /^[A-Za-z0-9.\-]{1,12}$/.test(t) ? t.toUpperCase() : null;
          };
          const a = legTicker(specA);
          const b = legTicker(specB);
          if (!a || !b || a === b) return null;
          return (
            <Hinted id="corr-open-in-charts"><Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-[10px] gap-1"
              onClick={() => {
                try { sessionStorage.setItem("reit-viz:pair-remap-to-charts", `${a}/${b}`); } catch {}
                window.location.hash = "#/";
              }}
              data-testid="corr-open-in-charts"
            >
              {a}/{b} → Charts
            </Button></Hinted>
          );
        })()}
      </div>

      {/* Chart grid — fills the remaining viewport; dividers drag-resize tracks */}
      {paneKeysActive.length === 0 ? (
        <div className="flex-1 min-h-0 flex items-center justify-center text-muted-foreground text-sm border border-dashed border-border/40 rounded">
          Enable plots in the sidebar to add charts
        </div>
      ) : (
        <div
          ref={gridRef}
          className="flex-1 min-h-0 overflow-hidden relative"
          style={computedGridStyle}
          data-testid="corr-chart-grid"
        >
          {/* Draggable dividers to resize grid rows / columns */}
          {!maximizedKey && (() => {
            const rows = rowFracs.length === gridDims.rows ? rowFracs : Array(gridDims.rows).fill(1);
            const cols = colFracs.length === gridDims.cols ? colFracs : Array(gridDims.cols).fill(1);
            const rowSum = rows.reduce((s2: number, f: number) => s2 + f, 0);
            const colSum = cols.reduce((s2: number, f: number) => s2 + f, 0);
            const handles: React.ReactNode[] = [];
            let acc = 0;
            for (let i = 0; i < rows.length - 1; i++) {
              acc += rows[i];
              handles.push(
                <div
                  key={`rowdiv-${i}`}
                  className="absolute left-0 right-0 z-30 group"
                  style={{ top: `${(acc / rowSum) * 100}%`, height: 9, transform: "translateY(-50%)", cursor: "row-resize" }}
                  onMouseDown={(e) => startDividerDrag(e, "row", i)}
                  data-testid={`corr-pane-divider-row-${i}`}
                >
                  <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-[2px] bg-transparent group-hover:bg-primary/60 transition-colors" />
                </div>
              );
            }
            acc = 0;
            for (let i = 0; i < cols.length - 1; i++) {
              acc += cols[i];
              handles.push(
                <div
                  key={`coldiv-${i}`}
                  className="absolute top-0 bottom-0 z-30 group"
                  style={{ left: `${(acc / colSum) * 100}%`, width: 9, transform: "translateX(-50%)", cursor: "col-resize" }}
                  onMouseDown={(e) => startDividerDrag(e, "col", i)}
                  data-testid={`corr-pane-divider-col-${i}`}
                >
                  <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[2px] bg-transparent group-hover:bg-primary/60 transition-colors" />
                </div>
              );
            }
            return handles;
          })()}
          {shownKeys.map((key) => (
            <div key={key} className="relative min-w-0 min-h-0 overflow-hidden" style={{ width: "100%", height: "100%" }}>
              {renderPane(key)}
            </div>
          ))}
        </div>
      )}
    </div>

    {/* Indicators side panel — the exact Charts-tab panel, scoped to the LWC panes */}
    {showIndicators && lwcPaneInfos.length > 0 && (
      <IndicatorsPanel
        panes={lwcPaneInfos}
        indicatorsMap={indicatorsMap}
        activePaneId={indicatorPaneId ?? lwcPaneInfos[0].id}
        onSelectPane={(id) => setIndicatorPaneId(id)}
        onChangeIndicators={(paneId, indicators) =>
          onIndicatorsMapChange(prev => ({ ...prev, [paneId]: indicators }))
        }
        onApplyToAllPanes={(indicators) =>
          onIndicatorsMapChange(prev => {
            const next = { ...prev };
            // Deep-clone per pane so panes never alias nested config objects.
            for (const p of lwcPaneInfos) next[p.id] = cloneIndicators(indicators);
            return next;
          })
        }
        onCopyIndicatorToPane={(defId, srcPaneId, target) =>
          // Same semantics as ChartArea: merge ONE indicator's full instance
          // list into the target pane(s) atomically.
          onIndicatorsMapChange(prev => {
            const src = getInstances(prev[srcPaneId] || {}, defId);
            if (!src.length) return prev;
            const ids = target === "all" ? lwcPaneInfos.filter(p => p.id !== srcPaneId).map(p => p.id) : [target];
            const next = { ...prev };
            for (const id of ids) {
              next[id] = setInstances(next[id] || {}, defId, JSON.parse(JSON.stringify(src)));
            }
            return next;
          })
        }
        onClose={() => setShowIndicators(false)}
        frequency={freq}
        patternsScope="corr"
      />
    )}
    </div>
  );
}

// ── Universe Matrix View ──
/** Hierarchical clustering + HRP weights over the currently computed matrix.
 *  Vols come from close log-returns on the MATRIX's bars: ~1y daily (253 days), 52 completed weeks,
 *  or 36 completed months — so a weekly / monthly matrix doesn't pair with daily risk. */
function HrpPanel({ labels, displayLabels, matrix, bar = "daily" }: { labels: string[]; displayLabels: string[]; matrix: number[][]; bar?: "daily" | "weekly" | "monthly" }) {
  const colCtx = useMemo<CorrColCtx>(() => ({ ...DEFAULT_CORR_COL_CTX, hrpBar: bar }), [bar]);
  const [res, setRes] = useState<{ order: number[]; clusters: number[][]; weights: number[]; vols: number[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [k, setK] = useState(5);

  const compute = async () => {
    setBusy(true);
    setRes(null);
    try {
      const tickers = labels.map((l) => l.split(":")[0].toUpperCase());
      const vols: number[] = new Array(labels.length).fill(0.02);
      let i = 0;
      await Promise.all(Array.from({ length: 6 }, async () => {
        while (i < tickers.length) {
          const idx = i++;
          try {
            const s = await getMetricSeries(tickers[idx], "close", { slim: true });
            const v = closeVolOnBars(s, bar, holidayCalendarFor(tickers[idx]));
            if (v !== null) vols[idx] = v;
          } catch { /* default vol */ }
        }
      }));
      // Clustering runs in the shared correlation-math worker; the inline
      // fallback is the same lib kernel.
      const pool = createSweepPool(() =>
        new Worker(new URL("../workers/corrMath.worker.ts", import.meta.url), { type: "module" }), 1);
      try {
        const clustered = (await pool.run<ReturnType<typeof hrpCluster>>(
          { type: "hrp", corr: matrix, vols, k },
          async () => hrpCluster(matrix, vols, k),
        ))!;
        setRes({ ...clustered, vols });
      } finally {
        pool.terminate();
      }
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => {
    if (!res) return;
    const lines = [`label,cluster,hrpWeightPct,${bar}VolPct`];
    res.clusters.forEach((cl, ci) => {
      for (const idx of cl) lines.push([displayLabels[idx], ci + 1, (res.weights[idx] * 100).toFixed(2), (res.vols[idx] * 100).toFixed(2)].join(","));
    });
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "hrp-weights.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="border border-border/30 rounded p-2 space-y-2" data-testid="hrp-panel">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Clusters + HRP weights</span>
        <span className="text-[9px] text-muted-foreground">average-linkage on d=√(½(1−ρ)); weights via recursive bisection (López de Prado)</span>
        <div className="flex items-center gap-1 ml-auto">
          <span className="text-[10px] text-muted-foreground">clusters</span>
          <Hinted id="hrp-k"><input
            type="number"
            className="h-6 w-12 text-[10px] px-1 bg-background border border-border rounded"
            value={k}
            min={2}
            max={Math.max(2, labels.length - 1)}
            onChange={(e) => { const v = parseInt(e.target.value); if (v >= 2) setK(v); }}
            data-testid="hrp-k"
          /></Hinted>
          <Hinted id="hrp-run"><Button variant="outline" size="sm" className="h-6 px-2 text-[10px]" onClick={() => void compute()} disabled={busy || labels.length < 3} data-testid="hrp-run">
            {busy ? "Computing…" : "Compute"}
          </Button></Hinted>
          {res && (
            <Hinted id="hrp-export-csv"><Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" onClick={exportCsv} data-testid="hrp-export-csv">CSV</Button></Hinted>
          )}
        </div>
      </div>
      {res && (
        <div className="grid md:grid-cols-2 gap-3">
          <div className="space-y-1.5" data-testid="hrp-clusters">
            {res.clusters.map((cl, ci) => (
              <div key={ci} className="flex flex-wrap items-center gap-1">
                <span className="text-[9px] font-bold text-muted-foreground w-8">C{ci + 1}</span>
                {cl.map((idx) => (
                  <span key={idx} className="px-1 py-px rounded bg-primary/10 text-primary dark:text-primary/80 text-[10px] font-mono">{displayLabels[idx]}</span>
                ))}
              </div>
            ))}
          </div>
          <div className="max-h-64 overflow-auto">
            <table className="w-full text-[10px] font-mono">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card text-muted-foreground">
                <tr>{HRP_COLUMNS.map((d, i) => (
                  <HintTh key={d.key} col={d.key} label={headerOf(d, colCtx)} hint={helpOf(d, colCtx)} align={i === 0 ? "left" : "right"} className="px-1 font-normal" hintId={`hrp-col-${d.key}`} />
                ))}</tr>
              </thead>
              <tbody data-testid="hrp-weights">
                {res.order.map((idx) => (
                  <tr key={idx} className="border-b border-border/20">
                    <td className="px-1 whitespace-nowrap">{displayLabels[idx]}{(() => {
                      const cs = chartSymOfSpec(labels[idx]);
                      return cs ? <OpenInChartsButton ticker={cs.ticker} label={cs.label} source="Correlation" testId={`hrp-open-charts-${cs.ticker}-${idx}`} className="ml-1.5" /> : null;
                    })()}</td>
                    <td className="px-1 text-right font-bold">{(res.weights[idx] * 100).toFixed(2)}%</td>
                    <td className="px-1 text-right text-muted-foreground">{(res.vols[idx] * 100).toFixed(2)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function UniverseMatrixView({
  data,
  loading,
  tickerCount,
  transform,
  lagBars,
}: {
  data: MatrixResult | undefined;
  loading: boolean;
  tickerCount: number;
  transform?: LegTransform | null;
  lagBars?: number;
}) {
  // Shorten to ticker-only labels when every stock spec shares one metric;
  // mixed-metric custom lists keep the full TICKER:metric form.
  const displayLabels = useMemo(() => {
    if (!data) return [];
    const suffixes = new Set(
      data.labels.filter((l) => !l.startsWith("MACRO:")).map((l) => l.split(":").slice(1).join(":"))
    );
    const uniform = suffixes.size <= 1;
    return data.labels.map((l) =>
      l.startsWith("MACRO:") ? l.replace("MACRO:", "") : uniform ? l.split(":")[0] : l
    );
  }, [data]);

  // Average pairwise correlation + per-ticker averages (most correlated vs diversifiers).
  const avgStats = useMemo(() => {
    if (!data || data.labels.length < 2) return null;
    const perTicker = data.matrix.map((row, i) => {
      let s = 0, c = 0;
      row.forEach((v, j) => { if (i !== j && Number.isFinite(v)) { s += v; c++; } });
      return { label: displayLabels[i], spec: data.labels[i], avg: c ? s / c : 0 };
    });
    const avgAll = perTicker.reduce((s, t) => s + t.avg, 0) / perTicker.length;
    const sorted = [...perTicker].sort((a, b) => b.avg - a.avg);
    return { avgAll, most: sorted.slice(0, 10), least: sorted.slice(-10).reverse() };
  }, [data, displayLabels]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-2 text-muted-foreground text-sm">
        <Loader2 className="w-5 h-5 animate-spin" />
        Computing {tickerCount}×{tickerCount} correlation matrix...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
        {tickerCount < 2 ? "Need at least 2 series in scope — pick a scope, basket, or add series" : "Loading..."}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto p-3 space-y-3">
      {/* Matrix info bar */}
      <div className="flex items-center gap-3 text-[11px] text-muted-foreground flex-wrap">
        <span className="font-semibold text-foreground">{data.labels.length}×{data.labels.length} matrix</span>
        <span>·</span>
        <span>{data.observations} obs</span>
        <span>·</span>
        <span>{data.dateRange.from} to {data.dateRange.to}</span>
        <span>·</span>
        <span>{data.mode === "returns" ? "Log Returns" : data.mode === "changes" ? "Simple Changes" : data.mode === "sensitivity" ? "Sensitivity (β units)" : "Levels"}</span>
        {transform && (
          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold" style={{ color: "rgb(var(--c-emerald-400))", backgroundColor: "#34d39922" }}>
            {TRANSFORM_TAGS[transform.kind]}{transform.period} applied to all series
          </span>
        )}
        {!!lagBars && (
          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold" style={{ color: guardText(TW_FUCHSIA_400), backgroundColor: "#e879f922" }}>
            lead/lag {lagBars > 0 ? "+" : ""}{lagBars}: cell = corr(row(t), col(t−lag)) · diag = autocorr
          </span>
        )}
        {avgStats && (
          <>
            <span>·</span>
            <span data-testid="uni-avg-corr">
              avg pairwise ρ{" "}
              <span className="font-bold" style={{ color: guardText(corrColor(avgStats.avgAll)) }}>
                {avgStats.avgAll.toFixed(3)}
              </span>
            </span>
          </>
        )}
        <span>·</span>
        <span className="text-[9px]">
          <span className="inline-block w-2 h-2 rounded-full bg-green-500 mr-1" />+corr
          <span className="inline-block w-2 h-2 rounded-full bg-red-500 mx-1 ml-2" />−corr
          <span className="text-muted-foreground dark:text-muted-foreground/85 ml-2">ns = not significant (p&gt;0.05)</span>
        </span>
      </div>

      {/* Heatmap */}
      <HeatmapMatrix
        matrix={data.matrix}
        labels={displayLabels}
        pValues={data.pValues}
        lagApplied={!!lagBars}
        fullLabels={data.labels}
      />

      {/* Hierarchical clusters + HRP weights on this matrix */}
      <HrpPanel labels={data.labels} displayLabels={displayLabels} matrix={data.matrix} />

      {/* Top pairs + per-ticker averages */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <TopCorrelations matrix={data.matrix} labels={displayLabels} fullLabels={data.labels} type="positive" />
        <TopCorrelations matrix={data.matrix} labels={displayLabels} fullLabels={data.labels} type="negative" />
        {avgStats && (
          <>
            <div className="border border-border/30 rounded p-2">
              <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">
                Most Correlated w/ Universe (avg ρ)
              </div>
              <div className="space-y-0.5">
                {avgStats.most.map((t) => (
                  <div key={t.label} className="flex items-center gap-2 text-[11px] font-mono">
                    <span style={{ color: guardText(corrColor(t.avg)) }} className="font-bold w-12 text-right">{t.avg.toFixed(3)}</span>
                    <span className="text-muted-foreground truncate">{t.label}</span>
                    {(() => { const cs = chartSymOfSpec(t.spec); return cs ? <OpenInChartsButton ticker={cs.ticker} label={cs.label} source="Correlation" testId={`corr-most-open-charts-${cs.ticker}`} className="-ml-0.5 shrink-0" /> : null; })()}
                  </div>
                ))}
              </div>
            </div>
            <div className="border border-border/30 rounded p-2">
              <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">
                Best Diversifiers (lowest avg ρ)
              </div>
              <div className="space-y-0.5">
                {avgStats.least.map((t) => (
                  <div key={t.label} className="flex items-center gap-2 text-[11px] font-mono">
                    <span style={{ color: guardText(corrColor(t.avg)) }} className="font-bold w-12 text-right">{t.avg.toFixed(3)}</span>
                    <span className="text-muted-foreground truncate">{t.label}</span>
                    {(() => { const cs = chartSymOfSpec(t.spec); return cs ? <OpenInChartsButton ticker={cs.ticker} label={cs.label} source="Correlation" testId={`corr-least-open-charts-${cs.ticker}`} className="-ml-0.5 shrink-0" /> : null; })()}
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── Top correlations list ──
function TopCorrelations({
  matrix,
  labels,
  fullLabels,
  type,
}: {
  matrix: number[][];
  labels: string[];
  /** Untruncated specs, for the open-in-Charts symbol. */
  fullLabels?: string[];
  type: "positive" | "negative";
}) {
  const pairs = useMemo(() => {
    const arr: { a: string; b: string; i: number; j: number; corr: number }[] = [];
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        arr.push({ a: labels[i], b: labels[j], i, j, corr: matrix[i][j] });
      }
    }
    if (type === "positive") {
      return arr.sort((a, b) => b.corr - a.corr).slice(0, 10);
    } else {
      return arr.sort((a, b) => a.corr - b.corr).slice(0, 10);
    }
  }, [matrix, labels, type]);

  return (
    <div className="border border-border/30 rounded p-2">
      <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">
        {type === "positive" ? "Highest Positive" : "Most Negative"} Correlations
      </div>
      <div className="space-y-0.5">
        {pairs.map((p, i) => (
          <div key={i} className="flex items-center gap-2 text-[11px] font-mono">
            <span style={{ color: guardText(corrColor(p.corr)) }} className="font-bold w-12 text-right">
              {p.corr.toFixed(3)}
            </span>
            <span className="text-muted-foreground truncate">
              {formatSpec(p.a)} × {formatSpec(p.b)}
            </span>
            {(() => {
              const A = chartSymOfSpec((fullLabels ?? labels)[p.i]);
              const B = chartSymOfSpec((fullLabels ?? labels)[p.j]);
              if (!A || !B) return null;
              const sym = `${A.ticker}/${B.ticker}`;
              const label = A.label || B.label ? `${A.label ?? A.ticker}/${B.label ?? B.ticker}` : undefined;
              return <OpenInChartsButton ticker={sym} label={label} source="Correlation" testId={`corr-top-${type}-open-charts-${sym}`} className="-ml-0.5 shrink-0" />;
            })()}
          </div>
        ))}
      </div>
    </div>
  );
}
