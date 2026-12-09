// Reconstructed from recovered-bundle/DataExplorer-Y0Xg6AZ4.js on 2026-06-11

import { useState, useEffect, useMemo, useRef, useCallback, memo } from "react";
import { currentTheme, useResolvedTheme } from "@/lib/theme";
import { sendRerateToCharts } from "@/lib/chartIndicatorHandoff";
import { createLucideIcon } from "@/lib/createLucideIcon";
import { usePageState } from "@/lib/pageState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { getTickers } from "@/lib/dataService";
import { getDates } from "@/lib/dataService";
import { getTickerRaw } from "@/lib/dataService";
import { metricMultiplier, formatMetricValue } from "@/lib/dataService";
import { categorizeMetric, groupMetricsByCategory, categoryFamily } from "@/lib/metricCategories";
import { useMetricFamilyScope, countFamilies, visibleFamilyTabs, familyLabel } from "@/lib/useMetricFamilyScope";
import MetricFamilyTabs from "@/components/MetricFamilyTabs";
import MetricPicker, { METRIC_PANEL_WIDTH } from "@/components/MetricPicker";
import { isFreshAt } from "@shared/derivedMetrics";
import { useBasketScope, BasketScopeSelect } from "@/components/BasketScopeSelect";
import { GlobalPickerSwitch } from "@/components/GlobalTickerPicker";
import { basketOutsiders } from "@/lib/basketMembers";
import FundamentalsTable from "@/components/FundamentalsTable";
import { takeDataExplorerTicker, markHandoffApplied, recentHandoff, DATA_EXPLORER_TICKER_EVENT } from "@/lib/dataExplorerHandoff";
import FundamentalsTearSheet from "@/components/FundamentalsTearSheet";
import { fundamentalInfo, useShowTransforms, ttmEligible } from "@/lib/metricCatalog";
import { transformVariants, parseTransformName } from "@shared/fundamentalTransforms";
import { useFundamentalPeriods, periodLabelFor, type PeriodLabel } from "@/lib/fundamentalPeriods";
import PeriodChip from "@/components/PeriodChip";
import { Hinted } from "@/components/Hinted";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import DateInput from "@/components/DateInput";
import {
  ChevronsUpDown,
  Search,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  X,
  Download,
} from "lucide-react";
import { ArrowUpDown } from "lucide-react";
import { Pin } from "lucide-react";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";

const LayersIcon = createLucideIcon("Layers", [
  ["path", {
    d: "M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z",
    key: "layers1",
  }],
  ["path", { d: "M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12", key: "layers2" }],
  ["path", { d: "M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17", key: "layers3" }],
]);

const Columns2Icon = createLucideIcon("Columns2", [
  ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" }],
  ["path", { d: "M12 3v18", key: "108xh3" }],
]);

const PinOffIcon = createLucideIcon("PinOff", [
  ["path", { d: "M12 17v5", key: "bb1du9" }],
  ["path", {
    d: "M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89",
    key: "znwnzq",
  }],
  ["path", { d: "m2 2 20 20", key: "1ooewy" }],
  ["path", {
    d: "M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11",
    key: "c9qhm2",
  }],
]);

const SigmaIcon = createLucideIcon("Sigma", [
  ["path", {
    d: "M18 7V5a1 1 0 0 0-1-1H6.5a.5.5 0 0 0-.4.8l4.5 6a2 2 0 0 1 0 2.4l-4.5 6a.5.5 0 0 0 .4.8H17a1 1 0 0 0 1-1v-2",
    key: "sigma1",
  }],
]);

interface TickerEntry {
  ticker: string;
  name?: string;
  subindustry?: string;
}

// Lookback presets for the per-column summary statistics.
const LOOKBACK_PRESETS: { key: string; years: number | null }[] = [
  { key: "1Y", years: 1 },
  { key: "2Y", years: 2 },
  { key: "5Y", years: 5 },
  { key: "10Y", years: 10 },
  { key: "All", years: null },
];

// The full lookback selection, remembered per ticker (preset key or "Custom",
// plus the custom value/unit).
interface Lookback {
  key: string;
  value: number;
  unit: "Y" | "M";
}
const DEFAULT_LOOKBACK: Lookback = { key: "1Y", value: 3, unit: "Y" };

type StatKey = "mean" | "median" | "min" | "p25" | "p75" | "max" | "current" | "pct";
const STAT_ROWS: { key: StatKey; label: string; does: string }[] = [
  { key: "mean", label: "Mean", does: "Average value" },
  { key: "median", label: "Median", does: "Middle value" },
  { key: "min", label: "Min", does: "Lowest value" },
  { key: "p25", label: "25th pctile", does: "25th percentile: a quarter of the values are below it" },
  { key: "p75", label: "75th pctile", does: "75th percentile: three quarters of the values are below it" },
  { key: "max", label: "Max", does: "Highest value" },
];
// Where the latest value sits relative to the summary window above. Rendered as
// a separate group below STAT_ROWS with a divider; also offered in the preview picker.
const POSITION_ROWS: { key: StatKey; label: string; does: string }[] = [
  { key: "current", label: "Current", does: "Latest value" },
  { key: "pct", label: "Pctile now", does: "Percentile rank (0–100) of the latest value" },
];
const PREVIEW_STATS = [...STAT_ROWS, ...POSITION_ROWS];

const MS_PER_DAY = 86400000;

// Row date-range presets, anchored on the latest date in the data (not
// today), so "1Y" always means the trailing year of what's actually loaded.
// A preset is stored by key (not as fixed dates) so it keeps tracking the
// latest date across tickers / reloads; typing a date switches to "custom".
const RANGE_PRESETS: { key: string; label: string; months: number | null }[] = [
  { key: "1m", label: "1M", months: 1 },
  { key: "3m", label: "3M", months: 3 },
  { key: "6m", label: "6M", months: 6 },
  { key: "ytd", label: "YTD", months: null },
  { key: "1y", label: "1Y", months: 12 },
  { key: "5y", label: "5Y", months: 60 },
  { key: "all", label: "All", months: null },
];
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// YYYY-MM-DD minus N calendar months (UTC, day clamped to the target month).
function isoMinusMonths(iso: string, months: number): string {
  const d = new Date(iso + "T00:00:00Z");
  if (Number.isNaN(d.getTime())) return "";
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d.toISOString().slice(0, 10);
}

// A value counts as "set" when it's a finite number (null/NaN render blank).
const isSet = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);

// Linear-interpolated quantile (matches Distributions.tsx convention).
function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

// Diverging "temperature" tint for how the current value ranks in its window:
// hot (near the top of its range) → warm, cold (near the bottom) → cool, neutral
// in the middle. Shared by the Current and %ile rows so both read the same way.
// Returns "" for the neutral band so callers keep their base color.
// Endpoints for the percentile heat ramp (Tailwind rose-400 / blue-400) and a
// neutral slate mid-point that stays readable on the dark table.
const HEAT_WARM = [251, 113, 133]; // top of the range
const HEAT_COOL = [96, 165, 250]; // bottom of the range
const HEAT_MID = [148, 163, 184]; // ~50th percentile
// Light theme: the same hues one step darker for text on white (rose-700 / blue-700 / slate-600).
const HEAT_WARM_LIGHT = [190, 18, 60];
const HEAT_COOL_LIGHT = [29, 78, 216];
const HEAT_MID_LIGHT = [71, 85, 105];
const heatRamp = () =>
  currentTheme() === "dark"
    ? { warm: HEAT_WARM, cool: HEAT_COOL, mid: HEAT_MID }
    : { warm: HEAT_WARM_LIGHT, cool: HEAT_COOL_LIGHT, mid: HEAT_MID_LIGHT };
const rgbStr = (c: number[]) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
// Continuous cool→neutral→warm bar for the legend, matching the text ramp exactly.
const heatGradientCss = () => {
  const r = heatRamp();
  return `linear-gradient(to right, ${rgbStr(r.cool)}, ${rgbStr(r.mid)} 50%, ${rgbStr(r.warm)})`;
};

// --- Sticky-header cell backgrounds -----------------------------------------
// The stat/header rows live in a `position: sticky` <thead>. With
// `border-collapse`, a row-group's (and row's) background does NOT reliably
// paint behind sticky rows, so translucent row tints let the scrolling body
// bleed through ("transparent window"), and recompositing translucent sticky
// layers every scroll frame is expensive. Fix: give every header cell an OPAQUE
// bg-card base and layer each tint on top as a solid-color background-image, so
// tints blend over the opaque base instead of revealing the body. Colors use
// theme HSL vars so this stays correct if the palette changes.
const solidLayer = (c: string) => `linear-gradient(${c}, ${c})`;
function cellTint(...layers: (string | null | undefined | false)[]): string | undefined {
  const f = layers.filter(Boolean) as string[];
  return f.length ? f.map(solidLayer).join(", ") : undefined;
}
const mutedTint = (a: number) => `hsl(var(--muted) / ${a})`;
const primaryTint = (a: number) => `hsl(var(--primary) / ${a})`;

// Continuous text color for the percentile: a smooth ramp from the neutral mid
// at the median out to blue at the bottom and rose at the top — no visible steps
// between buckets. Returns undefined when there's no percentile.
function pctHeatColor(pct: number | null): string | undefined {
  if (pct === null) return undefined;
  const d = (pct - 50) / 50; // -1 (low) .. 0 (median) .. 1 (high)
  const ramp = heatRamp();
  const end = d >= 0 ? ramp.warm : ramp.cool;
  const t = Math.min(1, Math.abs(d));
  const c = ramp.mid.map((m, i) => Math.round(m + (end[i] - m) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

// Continuous background wash matching pctHeatColor: warm (rose) toward the top,
// cool (blue) toward the bottom, fading to nothing at the median. Alpha scales
// smoothly with distance from the 50th percentile. Returns undefined in the
// neutral band so the cell keeps its default (or pinned) background.
function pctHeatBg(pct: number | null): string | undefined {
  if (pct === null) return undefined;
  const dist = Math.abs(pct - 50) / 50; // 0 at median, 1 at either extreme
  if (dist < 0.02) return undefined;
  const alpha = (dist * 0.16).toFixed(3);
  const [r, g, b] = pct >= 50 ? HEAT_WARM : HEAT_COOL;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface ColumnStat {
  count: number;
  mean: number;
  median: number;
  min: number;
  max: number;
  p25: number;
  p75: number;
  // Latest value in the full series and where it ranks (0–100) within the
  // lookback window — recomputed whenever the ticker or window changes.
  current: number | null;
  /** Global date index of `current` (-1 when none) — fundamentals name its period. */
  currentIdx: number;
  percentile: number | null;
}

// Formats a raw metric value for display (scaling + %/decimal rules). Pure and
// module-level so the memoized row can call it without a component closure.
// Shared app-wide rules (dataService.formatMetricValue): fixed decimals per
// metric so every cell and stat in a column lines up.
function formatValue(val: number | null, metric: string): string {
  return formatMetricValue(val, metric);
}

// Column sizing (px). Widths are computed per column so header text and the
// widest formatted value both fit (see colWidths below). Values always fit in
// full; a header wider than MAX_HEADER_W wraps onto extra lines instead of
// widening (or truncating) the column. The virtualizer works off prefix-sum
// offsets rather than a uniform width.
const MIN_COL_W = 90;
const MAX_HEADER_W = 240;
const DATE_W = 128; // sticky Date / stat-label column
// Text is measured with a canvas in the page's real fonts (the virtualizer
// needs widths before render; per-character estimates under-sized headers on
// wider system fonts and cut them off).
const HEADER_EXTRA = 34; // pin icon + gap + px-2 cell padding
const VALUE_EXTRA = 22; // px-2 cell padding + slack

let measureCtx: CanvasRenderingContext2D | null = null;
let fontsResolved: { header: string; value: string } | null = null;
function textWidth(text: string, kind: "header" | "value"): number {
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
  if (!fontsResolved) {
    const probe = document.createElement("span");
    probe.className = "font-mono";
    document.body.appendChild(probe);
    const mono = getComputedStyle(probe).fontFamily;
    probe.remove();
    const sans = getComputedStyle(document.body).fontFamily;
    fontsResolved = { header: `500 10px ${sans}`, value: `11px ${mono}` };
  }
  if (!measureCtx) return text.length * (kind === "header" ? 6.5 : 7.5);
  measureCtx.font = fontsResolved[kind];
  return measureCtx.measureText(text).width;
}

// The set of metric columns currently within the horizontal viewport (plus
// overscan), and the spacer widths standing in for the off-screen columns on
// each side. `idx` is the column's index into displayMetrics/row.values.
interface ColWindow {
  cols: { m: string; idx: number; w: number }[];
  leftPad: number;
  rightPad: number;
}

// One body cell, memoized on its primitive inputs. When the horizontal window
// shifts by a column, the ~16 columns that stay visible keep identical props
// (value/metric/pinned), so React skips re-rendering them — only the single
// entering column actually renders. This is what makes horizontal scrolling
// cheap despite every row re-rendering when the window shifts.
const DataCell = memo(function DataCell({
  value,
  metric,
  pinned,
  w,
}: {
  value: number | null;
  metric: string;
  pinned: boolean;
  w: number;
}) {
  return (
    <td
      style={{ width: w, maxWidth: w }}
      className={`text-right px-2 py-0.5 font-mono tabular-nums border-b border-border/20 overflow-hidden ${pinned ? "bg-primary/5" : ""} ${value !== null && value < 0 ? "text-red-400" : ""}`}
    >
      {formatValue(value, metric)}
    </td>
  );
});

interface DataRowProps {
  row: { dateIdx: number; date: string; values: (number | null)[] };
  colWindow: ColWindow;
  pinnedMetrics: Set<string>;
  rowHeight: number;
}

// One body row, memoized and horizontally virtualized. Only the ~14 columns in
// view render (the rest collapse into two spacer cells), and during a vertical
// scroll only the few rows entering/leaving get new props — so instead of
// ~40 rows × 124 cols we paint ~40 × ~18 cells, the fix for the scroll lag.
const DataRow = memo(function DataRow({ row, colWindow, pinnedMetrics, rowHeight }: DataRowProps) {
  const { cols, leftPad, rightPad } = colWindow;
  return (
    <tr className="hover:bg-accent/20" style={{ height: rowHeight }}>
      <td
        className="sticky left-0 z-10 bg-card px-2 py-0.5 font-mono text-muted-foreground border-r border-b border-border/30 tabular-nums whitespace-nowrap overflow-hidden"
        style={{ width: DATE_W, maxWidth: DATE_W }}
      >
        {row.date}
      </td>
      {leftPad > 0 && <td aria-hidden className="p-0 border-0" style={{ width: leftPad }} />}
      {cols.map(({ m, idx, w }) => (
        <DataCell key={idx} value={row.values[idx]} metric={m} pinned={pinnedMetrics.has(m)} w={w} />
      ))}
      {rightPad > 0 && <td aria-hidden className="p-0 border-0" style={{ width: rightPad }} />}
    </tr>
  );
});

export default function DataExplorer() {
  // The percentile heat text ramp (pctHeatColor) is per theme — re-render on a switch.
  const theme = useResolvedTheme();
  const [tickers, setTickers] = useState<TickerEntry[]>([]);
  const basketScope = useBasketScope("reit-viz:basket-scope:data");
  const [activeTicker, setActiveTicker] = useState("ESS");
  const [tickerSearch, setTickerSearch] = useState("");
  const [dates, setDates] = useState<string[]>([]);
  const [rawData, setRawData] = useState<Record<string, [number, number][]>>({});
  const [loading, setLoading] = useState(false);
  const [pinnedMetrics, setPinnedMetrics] = useState<Set<string>>(new Set(["close"]));
  const [metricFilter, setMetricFilter] = useState("");
  // Group filter is remembered PER TICKER; a ticker you haven't touched inherits
  // the last-used selection (lastGroupFilter) rather than snapping to a default.
  const [groupFilterByTicker, setGroupFilterByTicker] = useState<Record<string, string | null>>({});
  const [lastGroupFilter, setLastGroupFilter] = useState<string | null>(null);
  const [tickerOpen, setTickerOpen] = useState(false);
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);
  const [columnPickerOpen, setColumnPickerOpen] = useState(false);
  const [sortAsc, setSortAsc] = useState(false);
  // Row sampling frequency: weekly/monthly keep one row per calendar period
  // (stamped on the period's last date; every column carries its latest value
  // within the period).
  const [rowFreq, setRowFreq] = useState<"daily" | "weekly" | "monthly">("daily");
  const [visibleMetrics, setVisibleMetrics] = useState<Set<string> | null>(null);
  const [columnSearch, setColumnSearch] = useState("");
  const [showStats, setShowStats] = useState(true);
  const [statsExpanded, setStatsExpanded] = useState(true);
  // Lookback (preset/custom + value/unit) is remembered PER TICKER; an untouched
  // ticker inherits the last-used window (lastLookback).
  const [lookbackByTicker, setLookbackByTicker] = useState<Record<string, Lookback>>({});
  const [lastLookback, setLastLookback] = useState<Lookback>(DEFAULT_LOOKBACK);
  const [customPickerOpen, setCustomPickerOpen] = useState(false);
  const [previewStat, setPreviewStat] = useState<StatKey>("median");
  const [previewPickerOpen, setPreviewPickerOpen] = useState(false);
  // Row/column filters for the wide table (applied before virtualization).
  // rangePreset: a RANGE_PRESETS key, or null = custom (dateFrom/dateTo, ""
  // meaning open-ended). requireCol: "" = any row.
  const [rangePreset, setRangePreset] = useState<string | null>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  // Both column-hiding toggles default ON (a saved explicit choice still wins
  // via restoreState): empty = no value in range; stale = last value trails
  // the ticker's own last close by more than maxStaleLag (same rule as Pick Series).
  const [hideEmptyCols, setHideEmptyCols] = useState(true);
  const [hideStaleCols, setHideStaleCols] = useState(true);
  const [requireCol, setRequireCol] = useState("");

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const ROW_HEIGHT = 20;
  const OVERSCAN = 8;
  const COL_OVERSCAN = 2;
  const [scrollTop, setScrollTop] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [containerHeight, setContainerHeight] = useState(600);
  const [containerWidth, setContainerWidth] = useState(1200);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const update = () => {
      setContainerHeight(el.clientHeight);
      setContainerWidth(el.clientWidth);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || rafRef.current != null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setScrollTop(el.scrollTop);
      setScrollLeft(el.scrollLeft);
    });
  }, []);

  const getState = useCallback(
    () => ({
      activeTicker,
      sortAsc,
      pinnedMetrics: [...pinnedMetrics],
      visibleMetrics: visibleMetrics ? [...visibleMetrics] : null,
      groupFilterByTicker,
      lastGroupFilter,
      showStats,
      statsExpanded,
      lookbackByTicker,
      lastLookback,
      previewStat,
      rangePreset,
      dateFrom,
      dateTo,
      hideEmptyCols,
      hideStaleCols,
      requireCol,
    }),
    [activeTicker, sortAsc, pinnedMetrics, visibleMetrics, groupFilterByTicker, lastGroupFilter, showStats, statsExpanded, lookbackByTicker, lastLookback, previewStat, rangePreset, dateFrom, dateTo, hideEmptyCols, hideStaleCols, requireCol]
  );

  const restoreState = useCallback((saved: any) => {
    // a tear-sheet hand-off applied moments ago (lib/dataExplorerHandoff) beats the workspace's saved ticker
    const handoff = recentHandoff();
    if (handoff) setActiveTicker(handoff);
    else if (saved.activeTicker) setActiveTicker(saved.activeTicker);
    if (typeof saved.sortAsc === "boolean") setSortAsc(saved.sortAsc);
    if (Array.isArray(saved.pinnedMetrics)) setPinnedMetrics(new Set(saved.pinnedMetrics));
    if (saved.visibleMetrics === null) {
      setVisibleMetrics(null);
    } else if (Array.isArray(saved.visibleMetrics)) {
      setVisibleMetrics(new Set(saved.visibleMetrics));
    }
    if (saved.groupFilterByTicker && typeof saved.groupFilterByTicker === "object") {
      setGroupFilterByTicker(saved.groupFilterByTicker);
    } else if (typeof saved.groupFilter === "string" && saved.activeTicker) {
      // Migrate the older single-value format onto its ticker.
      setGroupFilterByTicker({ [saved.activeTicker]: saved.groupFilter });
    }
    if (typeof saved.lastGroupFilter === "string" || saved.lastGroupFilter === null) {
      setLastGroupFilter(saved.lastGroupFilter);
    }
    if (typeof saved.showStats === "boolean") setShowStats(saved.showStats);
    if (typeof saved.statsExpanded === "boolean") setStatsExpanded(saved.statsExpanded);
    if (saved.lookbackByTicker && typeof saved.lookbackByTicker === "object") {
      setLookbackByTicker(saved.lookbackByTicker);
    } else if (saved.activeTicker && typeof saved.lookbackKey === "string") {
      // Migrate the older global lookback onto its ticker.
      setLookbackByTicker({
        [saved.activeTicker]: {
          key: saved.lookbackKey,
          value: typeof saved.customValue === "number" && saved.customValue > 0 ? saved.customValue : 3,
          unit: saved.customUnit === "M" ? "M" : "Y",
        },
      });
    }
    if (saved.lastLookback && typeof saved.lastLookback === "object" && typeof saved.lastLookback.key === "string") {
      setLastLookback({
        key: saved.lastLookback.key,
        value: typeof saved.lastLookback.value === "number" && saved.lastLookback.value > 0 ? saved.lastLookback.value : 3,
        unit: saved.lastLookback.unit === "M" ? "M" : "Y",
      });
    }
    if (PREVIEW_STATS.some((s) => s.key === saved.previewStat)) setPreviewStat(saved.previewStat);
    if (saved.rangePreset === null || RANGE_PRESETS.some((p) => p.key === saved.rangePreset)) {
      setRangePreset(saved.rangePreset);
    }
    if (typeof saved.dateFrom === "string" && (saved.dateFrom === "" || ISO_DATE_RE.test(saved.dateFrom))) setDateFrom(saved.dateFrom);
    if (typeof saved.dateTo === "string" && (saved.dateTo === "" || ISO_DATE_RE.test(saved.dateTo))) setDateTo(saved.dateTo);
    // Snapshots from before hideStaleCols existed saved hideEmptyCols=false as
    // the old DEFAULT, not a choice — only honor a false written alongside
    // hideStaleCols (i.e. by a build where ON is the default).
    const savedV2 = typeof saved.hideStaleCols === "boolean";
    if (typeof saved.hideEmptyCols === "boolean" && (savedV2 || saved.hideEmptyCols)) setHideEmptyCols(saved.hideEmptyCols);
    if (savedV2) setHideStaleCols(saved.hideStaleCols);
    if (typeof saved.requireCol === "string") setRequireCol(saved.requireCol);
  }, []);

  usePageState("data-explorer", getState, restoreState);

  // ── Named-workspace save/restore: the session snapshot above plus the row
  // frequency, metric filter text and basket scope. ──
  const serializeDataExplorer = useCallback(() => ({
    ...getState(),
    rowFreq,
    metricFilter,
    basketId: basketScope.basketId,
  }), [getState, rowFreq, metricFilter, basketScope.basketId]);
  const { setBasketId: setDataBasketId } = basketScope;
  const restoreDataExplorer = useCallback((saved: any) => {
    if (!saved) return;
    restoreState(saved);
    if (saved.rowFreq === "daily" || saved.rowFreq === "weekly" || saved.rowFreq === "monthly") setRowFreq(saved.rowFreq);
    if (typeof saved.metricFilter === "string") setMetricFilter(saved.metricFilter);
    if (typeof saved.basketId === "string") setDataBasketId(saved.basketId);
  }, [restoreState, setDataBasketId]);
  useWorkspaceTab("data-explorer", serializeDataExplorer, restoreDataExplorer);

  // Hand-off from other surfaces (the coverage panel's tear-sheet links): a
  // pending ticker on mount (after the workspace restore above), then live.
  useEffect(() => {
    const pending = takeDataExplorerTicker();
    if (pending) { markHandoffApplied(pending); setActiveTicker(pending); }
    const onTicker = (e: Event) => { const t = (e as CustomEvent<string>).detail; if (t) { markHandoffApplied(t); setActiveTicker(t); } };
    window.addEventListener(DATA_EXPLORER_TICKER_EVENT, onTicker);
    return () => window.removeEventListener(DATA_EXPLORER_TICKER_EVENT, onTicker);
  }, []);

  useEffect(() => {
    let cancelled = false;
    getTickers().then((t) => {
      if (!cancelled) setTickers(t as TickerEntry[]);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!activeTicker) return;
    setLoading(true);
    Promise.all([getDates(), getTickerRaw(activeTicker)])
      .then(([d, raw]) => {
        setDates(d as string[]);
        setRawData(raw as any);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [activeTicker]);

  // Basket scope applied upstream of the picker list and prev/next navigation
  // (no-op when no basket is selected).
  const scopedTickers = useMemo(
    () => (basketScope.members
      ? [...tickers.filter((t) => basketScope.inScope(t.ticker)), ...basketOutsiders(basketScope.members, tickers).map((t) => ({ ticker: t, name: "Price only" } as TickerEntry))]
      : tickers),
    [tickers, basketScope.members]
  );

  const tickerIndex = scopedTickers.findIndex((t) => t.ticker === activeTicker);

  // The active ticker's group filter: its own if it has one (checked with `in`
  // so an explicit "All groups"/null still wins), else the last-used selection.
  // Setting it records both the per-ticker slot and the new last-used value.
  const groupFilter = activeTicker in groupFilterByTicker
    ? groupFilterByTicker[activeTicker]
    : lastGroupFilter;
  const setGroupFilter = useCallback(
    (g: string | null) => {
      setGroupFilterByTicker((prev) => ({ ...prev, [activeTicker]: g }));
      setLastGroupFilter(g);
    },
    [activeTicker]
  );

  // The active ticker's lookback: its own if set, else the last-used window.
  // lookbackKey/customValue/customUnit keep the names the rest of the JSX uses.
  const lookback = lookbackByTicker[activeTicker] ?? lastLookback;
  const { key: lookbackKey, value: customValue, unit: customUnit } = lookback;
  const patchLookback = useCallback(
    (patch: Partial<Lookback>) => {
      // Functional updates so value+key patches in one tick compose correctly;
      // an untouched ticker starts from lastLookback rather than the default.
      setLookbackByTicker((prev) => ({
        ...prev,
        [activeTicker]: { ...(prev[activeTicker] ?? lastLookback), ...patch },
      }));
      setLastLookback((prev) => ({ ...prev, ...patch }));
    },
    [activeTicker, lastLookback]
  );
  const setLookbackKey = useCallback((key: string) => patchLookback({ key }), [patchLookback]);
  const setCustomValue = useCallback((value: number) => patchLookback({ value }), [patchLookback]);
  const setCustomUnit = useCallback((unit: "Y" | "M") => patchLookback({ unit }), [patchLookback]);

  const filteredTickers = useMemo(() => {
    if (!tickerSearch) return scopedTickers;
    const q = tickerSearch.toLowerCase();
    return scopedTickers.filter(
      (t) =>
        t.ticker.toLowerCase().includes(q) ||
        (t.name || "").toLowerCase().includes(q) ||
        (t.subindustry || "").toLowerCase().includes(q)
    );
  }, [scopedTickers, tickerSearch]);

  // Stored keys, plus — with "Show transforms" on — the QoQ / YoY / 2Y variants
  // of each parsed fundamental (resolved lazily on the record, so they are
  // not enumerable keys themselves).
  const showTransforms = useShowTransforms();
  const allMetrics = useMemo(() => {
    const keys = Object.keys(rawData);
    if (showTransforms) {
      // TTM variants only for flow rows (same rule as the shared pickers, lib/metricCatalog ttmEligible)
      for (const k of [...keys]) {
        if (fundamentalInfo(k)?.kind !== "fundamental") continue;
        const ttmOk = ttmEligible(k);
        keys.push(...transformVariants(k).filter((v) => ttmOk || !parseTransformName(v)?.ttm));
      }
    }
    return keys.sort((a, b) => a.localeCompare(b));
  }, [rawData, showTransforms]);

  // Metric categories present for this ticker, using the SAME rule-based
  // categorizer as the Charts tab so groups read identically across the app.
  const availableGroups = useMemo(() => groupMetricsByCategory(allMetrics), [allMetrics]);

  // The column picker defaults to the active group filter's category, so you
  // toggle within the group you're actually viewing (with "All groups" in the
  // picker to see everything).
  const groupedAll = useMemo<[string, string[]][]>(() => {
    const q = columnSearch.trim().toLowerCase();
    const matchQ = (m: string) => !q || m.toLowerCase().includes(q);
    const scoped = groupFilter
      ? availableGroups.filter((g) => g.category === groupFilter)
      : availableGroups;
    return scoped
      .map(({ category, metrics }) => [category, metrics.filter(matchQ)] as [string, string[]])
      .filter(([, ms]) => ms.length > 0);
  }, [availableGroups, columnSearch, groupFilter]);
  // All | Market | Fundamentals scope (the app-wide persisted one every metric
  // picker shares) on top of the group filter + search.
  const [colFamily, setColFamily] = useMetricFamilyScope();
  const colFamilyCounts = useMemo(() => countFamilies(groupedAll.map(([category, metrics]) => ({ category, metrics }))), [groupedAll]);
  const colFamilyTotals = useMemo(
    () => countFamilies((groupFilter ? availableGroups.filter((g) => g.category === groupFilter) : availableGroups)),
    [availableGroups, groupFilter],
  );
  const colFamilyTabs = useMemo(() => visibleFamilyTabs(colFamilyTotals, colFamily), [colFamilyTotals, colFamily]);
  const groupedMetrics = useMemo<[string, string[]][]>(
    () => (colFamily === "all" ? groupedAll : groupedAll.filter(([c]) => categoryFamily(c) === colFamily)),
    [groupedAll, colFamily],
  );

  // Latest date this ticker actually has data for — the anchor for the range
  // presets (a stale ticker's "1M" should mean its last month, not today's).
  const dataLastDate = useMemo(() => {
    let maxIdx = -1;
    for (const m in rawData) {
      const pairs = rawData[m];
      if (pairs) for (const [idx] of pairs) if (idx > maxIdx) maxIdx = idx;
    }
    return maxIdx >= 0 ? dates[maxIdx] ?? "" : dates[dates.length - 1] ?? "";
  }, [rawData, dates]);

  // Effective inclusive row range as YYYY-MM-DD strings ("" = open-ended).
  const { rangeFrom, rangeTo } = useMemo(() => {
    if (rangePreset === null) return { rangeFrom: dateFrom, rangeTo: dateTo };
    if (rangePreset === "all" || !dataLastDate) return { rangeFrom: "", rangeTo: "" };
    if (rangePreset === "ytd") return { rangeFrom: dataLastDate.slice(0, 4) + "-01-01", rangeTo: "" };
    const p = RANGE_PRESETS.find((r) => r.key === rangePreset);
    return { rangeFrom: p?.months ? isoMinusMonths(dataLastDate, p.months) : "", rangeTo: "" };
  }, [rangePreset, dateFrom, dateTo, dataLastDate]);
  const rangeActive = rangeFrom !== "" || rangeTo !== "";

  // Columns with at least one set value inside the date range. Computed over
  // ALL metrics so it only reruns when the data or range changes (not on
  // pin/search/group tweaks); null when the toggle is off (skip the scan).
  const nonEmptyCols = useMemo(() => {
    if (!hideEmptyCols) return null;
    const set = new Set<string>();
    for (const m of allMetrics) {
      const pairs = rawData[m];
      if (!pairs) continue;
      for (const [idx, val] of pairs) {
        if (!isSet(val)) continue;
        if (rangeActive) {
          const d = dates[idx];
          if (!d || (rangeFrom && d < rangeFrom) || (rangeTo && d > rangeTo)) continue;
        }
        set.add(m);
        break;
      }
    }
    return set;
  }, [hideEmptyCols, allMetrics, rawData, dates, rangeFrom, rangeTo, rangeActive]);

  // Metric columns after the picker / group / search filters but BEFORE the
  // hide-empty filter — the "L" in the status line.
  const baseMetrics = useMemo(() => {
    let cols = visibleMetrics ? allMetrics.filter((m) => visibleMetrics.has(m)) : allMetrics;
    if (groupFilter) cols = cols.filter((m) => categorizeMetric(m) === groupFilter);
    if (metricFilter) {
      const q = metricFilter.toLowerCase();
      cols = cols.filter((m) => m.toLowerCase().includes(q));
    }
    const pinned = cols.filter((m) => pinnedMetrics.has(m));
    const rest = cols.filter((m) => !pinnedMetrics.has(m));
    return [...pinned, ...rest];
  }, [allMetrics, visibleMetrics, groupFilter, metricFilter, pinnedMetrics]);

  // Stale columns for this ticker → their last data date. One pass per data
  // load (not per toggle/scroll): a metric is stale when its last set value
  // trails the ticker's OWN last close index by more than maxStaleLag (the
  // shared Pick Series rule). No close → nothing is judged stale.
  const staleCols = useMemo(() => {
    const out = new Map<string, string>();
    const lastIdxOf = (pairs: [number, number][] | undefined): number => {
      let last = -1;
      if (pairs) for (const [idx, val] of pairs) if (idx > last && isSet(val)) last = idx;
      return last;
    };
    const closeLast = lastIdxOf(rawData.close);
    if (closeLast < 0) return out;
    for (const m in rawData) {
      const last = lastIdxOf(rawData[m]);
      if (last >= 0 && !isFreshAt(m, last, closeLast)) out.set(m, dates[last] ?? `idx:${last}`);
    }
    return out;
  }, [rawData, dates]);

  // The columns the table (and virtualizer, stats, export) actually render.
  // Pinned columns are exempt from stale-hiding (shown dimmed instead).
  const { displayMetrics, staleHiddenCount } = useMemo(() => {
    let cols = nonEmptyCols ? baseMetrics.filter((m) => nonEmptyCols.has(m)) : baseMetrics;
    let hidden = 0;
    if (hideStaleCols && staleCols.size > 0) {
      const before = cols.length;
      cols = cols.filter((m) => !staleCols.has(m) || pinnedMetrics.has(m));
      hidden = before - cols.length;
    }
    return { displayMetrics: cols, staleHiddenCount: hidden };
  }, [baseMetrics, nonEmptyCols, hideStaleCols, staleCols, pinnedMetrics]);

  // "Only rows where [column] is set" — ignored when that column isn't shown.
  const requireIdx = requireCol ? displayMetrics.indexOf(requireCol) : -1;

  // Rows after the date-range + required-column filters, plus the unfiltered
  // row count (same sampling) for the status line.
  const { tableRows, unfilteredRowCount } = useMemo(() => {
    type Row = { dateIdx: number; date: string; values: (number | null)[] };
    const empty = { tableRows: [] as Row[], unfilteredRowCount: 0 };
    if (dates.length === 0 || displayMetrics.length === 0) return empty;
    // Per-metric lookups by date index as plain arrays (same `get` contract as
    // the Map they replace): ~144 metrics × ~4.4k dates made Map building and
    // a Set + sort of the date union the bulk of this page's load time.
    const metricMaps = displayMetrics.map((m) => {
      const arr: (number | undefined)[] = [];
      const pairs = rawData[m];
      if (pairs) for (const [idx, val] of pairs) arr[idx] = val;
      return { get: (i: number): number | undefined => arr[i] };
    });
    const seenIdx: number[] = [];
    let maxIdx = -1;
    for (const m of displayMetrics) {
      const pairs = rawData[m];
      if (pairs) for (const [idx] of pairs) { seenIdx[idx] = 1; if (idx > maxIdx) maxIdx = idx; }
    }
    const allDateIdxArr: number[] = [];
    for (let i = 0; i <= maxIdx; i++) if (seenIdx[i] === 1) allDateIdxArr.push(i); // ascending
    // Date-range filter on the raw (daily) rows, BEFORE sampling, so a
    // weekly/monthly row only aggregates values from inside the range.
    let dateIdxArr = rangeActive
      ? allDateIdxArr.filter((idx) => {
          const d = dates[idx];
          return !!d && (!rangeFrom || d >= rangeFrom) && (!rangeTo || d <= rangeTo);
        })
      : allDateIdxArr;

    if (rowFreq === "daily") {
      const reqMap = requireIdx >= 0 ? metricMaps[requireIdx] : null;
      if (reqMap) dateIdxArr = dateIdxArr.filter((idx) => isSet(reqMap.get(idx)));
      const ordered = sortAsc ? dateIdxArr : [...dateIdxArr].reverse();
      return {
        unfilteredRowCount: allDateIdxArr.length,
        tableRows: ordered.map((dateIdx) => ({
          dateIdx,
          date: dates[dateIdx] ?? `idx:${dateIdx}`,
          values: metricMaps.map((m) => m.get(dateIdx) ?? null),
        })),
      };
    }

    // Weekly/monthly sampling: bucket the (ascending) date rows by calendar
    // period; one row per period stamped on its LAST date. Each column takes
    // its latest value WITHIN the period (metrics are sparse — the month-end
    // row alone would show blanks for anything not updated that exact day).
    const bucketize = (arr: number[]): number[][] => {
      const buckets: number[][] = [];
      let cur: number[] = [];
      let prevKey: string | number | null = null;
      for (const idx of arr) {
        const d = dates[idx] ?? "";
        if (rowFreq === "monthly") {
          const key = d.slice(0, 7);
          if (prevKey !== null && key !== prevKey && cur.length) { buckets.push(cur); cur = []; }
          prevKey = key;
        } else {
          const dow = new Date(d + "T00:00:00Z").getUTCDay();
          if (prevKey !== null && dow <= (prevKey as number) && cur.length) { buckets.push(cur); cur = []; }
          prevKey = dow;
        }
        cur.push(idx);
      }
      if (cur.length) buckets.push(cur);
      return buckets;
    };
    const buckets = bucketize(dateIdxArr);

    let rows: Row[] = buckets.map((bucket) => {
      const last = bucket[bucket.length - 1];
      return {
        dateIdx: last,
        date: dates[last] ?? `idx:${last}`,
        values: metricMaps.map((m) => {
          for (let i = bucket.length - 1; i >= 0; i--) {
            const v = m.get(bucket[i]);
            if (v !== undefined) return v;
          }
          return null;
        }),
      };
    });
    if (requireIdx >= 0) rows = rows.filter((r) => isSet(r.values[requireIdx]));
    if (!sortAsc) rows.reverse();
    return {
      tableRows: rows,
      unfilteredRowCount: dateIdxArr === allDateIdxArr ? buckets.length : bucketize(allDateIdxArr).length,
    };
  }, [dates, displayMetrics, rawData, sortAsc, rowFreq, rangeFrom, rangeTo, rangeActive, requireIdx]);

  // Per-column summary statistics over the selected lookback window.
  // Values are the raw (unscaled) metric values; they're formatted for display
  // by formatValue() at render time, exactly like the cells below.
  const columnStats = useMemo<(ColumnStat | null)[]>(() => {
    if (displayMetrics.length === 0) return [];
    // Window length in days: from a preset (N years) or a custom value/unit.
    let days: number | null;
    if (lookbackKey === "Custom") {
      days = customValue > 0 ? customValue * (customUnit === "Y" ? 365 : 30.44) : null;
    } else {
      const years = LOOKBACK_PRESETS.find((p) => p.key === lookbackKey)?.years ?? null;
      days = years === null ? null : years * 365;
    }
    let cutoff = -Infinity;
    if (days !== null && dates.length > 0) {
      const last = new Date(dates[dates.length - 1]).getTime();
      if (!Number.isNaN(last)) cutoff = last - days * MS_PER_DAY;
    }
    return displayMetrics.map((m) => {
      const pairs = rawData[m];
      if (!pairs || pairs.length === 0) return null;
      const vals: number[] = [];
      // Latest finite value in the full series (independent of the window).
      let curIdx = -1;
      let current: number | null = null;
      for (const [idx, val] of pairs) {
        if (val === null || !Number.isFinite(val)) continue;
        if (idx > curIdx) {
          curIdx = idx;
          current = val;
        }
        if (cutoff !== -Infinity) {
          const ds = dates[idx];
          if (!ds) continue;
          const t = new Date(ds).getTime();
          if (Number.isNaN(t) || t < cutoff) continue;
        }
        vals.push(val);
      }
      if (vals.length === 0) return null;
      vals.sort((a, b) => a - b);
      const n = vals.length;
      let sum = 0;
      for (const v of vals) sum += v;
      // Mid-rank percentile of the current value within the window.
      let percentile: number | null = null;
      if (current !== null) {
        let below = 0;
        let equal = 0;
        for (const v of vals) {
          if (v < current) below++;
          else if (v === current) equal++;
        }
        percentile = ((below + equal / 2) / n) * 100;
      }
      return {
        count: n,
        mean: sum / n,
        median: quantile(vals, 0.5),
        min: vals[0],
        max: vals[n - 1],
        p25: quantile(vals, 0.25),
        p75: quantile(vals, 0.75),
        current,
        currentIdx: curIdx,
        percentile,
      };
    });
  }, [displayMetrics, rawData, dates, lookbackKey, customValue, customUnit]);

  // Parsed fundamentals: the fiscal period of each column's latest print
  // ("2Q26"), from the ticker's period table (lib/fundamentalPeriods) — shown
  // as a chip in the column header and after the Current value.
  const allPeriods = useFundamentalPeriods();
  const latestPeriodOf = useCallback((m: string, idx: number): PeriodLabel | null => {
    if (!allPeriods || idx < 0 || !dates[idx]) return null;
    return periodLabelFor(allPeriods, m, dates[idx], null, activeTicker);
  }, [allPeriods, dates, activeTicker]);

  // Short label for the active window, shown on the Stats row and in tooltips
  // (e.g. "1Y", "All", or a custom "18M" / "3Y").
  const lookbackLabel = lookbackKey === "Custom" ? `${customValue}${customUnit}` : lookbackKey;

  // Formats one stat cell. "current" reuses the value formatter; "pct" is the
  // percentile rank (0–100), shown as a plain integer independent of the metric.
  const formatStat = (s: ColumnStat, key: StatKey, metric: string): string => {
    if (key === "current") return s.current === null ? "" : formatValue(s.current, metric);
    if (key === "pct") return s.percentile === null ? "" : Math.round(s.percentile).toString();
    return formatValue(s[key], metric);
  };

  const handleExportCsv = () => {
    if (tableRows.length === 0) return;
    const header = ["Date", ...displayMetrics].join(",");
    const rows = tableRows.map((row) =>
      [
        row.date,
        ...row.values.map((v, i) => {
          if (v === null) return "";
          const multiplier = metricMultiplier(displayMetrics[i]);
          return (v * multiplier).toString();
        }),
      ].join(",")
    );
    const csv = [header, ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeTicker}_data.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Editing either date input switches to a custom range, carrying over the
  // other end as currently shown (so 1Y → edit "To" keeps the 1Y start).
  const setCustomRange = (from: string, to: string) => {
    setRangePreset(null);
    setDateFrom(from);
    setDateTo(to);
  };

  // The hide toggles default ON, so they only count as an active filter when
  // they actually removed a column.
  const filtersActive = rangeActive || requireCol !== "" || displayMetrics.length < baseMetrics.length;
  const clearRowColFilters = () => {
    setRangePreset("all");
    setDateFrom("");
    setDateTo("");
    setHideEmptyCols(false);
    setHideStaleCols(false);
    setRequireCol("");
  };

  const togglePin = (metric: string) => {
    setPinnedMetrics((prev) => {
      const next = new Set(prev);
      next.has(metric) ? next.delete(metric) : next.add(metric);
      return next;
    });
  };

  const toggleVisible = (metric: string) => {
    setVisibleMetrics((prev) => {
      if (!prev) {
        const next = new Set(allMetrics);
        next.delete(metric);
        return next;
      }
      const next = new Set(prev);
      next.has(metric) ? next.delete(metric) : next.add(metric);
      return next;
    });
  };

  const activeMeta = tickers.find((t) => t.ticker === activeTicker);

  // Per-column widths, auto-fit to content: the wider of the header label and
  // the longest formatted value in the column (estimated from the extreme raw
  // values — formatValue length grows monotonically with magnitude, and the
  // most-negative value carries the sign). Prefix-sum offsets feed the
  // horizontal virtualizer, which no longer assumes a uniform width.
  const { colWidths, colOffsets } = useMemo(() => {
    const widths: number[] = new Array(displayMetrics.length);
    for (let i = 0; i < displayMetrics.length; i++) {
      const m = displayMetrics[i];
      const headerW = Math.min(MAX_HEADER_W, textWidth(m, "header") + HEADER_EXTRA);
      let lo = 0;
      let hi = 0;
      const pairs = rawData[m];
      if (pairs) {
        for (const [, v] of pairs) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      const valueW = Math.max(textWidth(formatValue(lo, m), "value"), textWidth(formatValue(hi, m), "value")) + VALUE_EXTRA;
      widths[i] = Math.ceil(Math.max(MIN_COL_W, headerW, valueW));
    }
    const offsets: number[] = new Array(widths.length + 1);
    offsets[0] = 0;
    for (let i = 0; i < widths.length; i++) offsets[i + 1] = offsets[i] + widths[i];
    return { colWidths: widths, colOffsets: offsets };
  }, [displayMetrics, rawData]);

  // Horizontal virtualization: which metric columns are on screen right now.
  // colStart/colEnd are quantized (via a pixel block on scrollLeft), and
  // colWindow is memoized on them (NOT raw scrollLeft) so it keeps a STABLE
  // reference while you scroll within a block — the browser native-scrolls
  // those pixels and we only re-render when a block boundary is crossed. The
  // overscan covers the sticky Date column's width, so the window never drops
  // a genuinely-visible column.
  const nMetrics = displayMetrics.length;
  const totalColsW = colOffsets[nMetrics] ?? 0;
  const BLOCK_PX = 360; // re-window only every ~3 typical columns of h-scroll
  const qLeft = Math.floor(scrollLeft / BLOCK_PX) * BLOCK_PX;
  let firstVis = 0;
  while (firstVis < nMetrics && colOffsets[firstVis + 1] <= qLeft) firstVis++;
  const rightEdge = qLeft + BLOCK_PX + containerWidth;
  let lastVis = firstVis;
  while (lastVis < nMetrics && colOffsets[lastVis] < rightEdge) lastVis++;
  const colStart = Math.max(0, firstVis - COL_OVERSCAN);
  const colEnd = Math.min(nMetrics, lastVis + COL_OVERSCAN);
  const colWindow = useMemo<ColWindow>(() => {
    const cols: { m: string; idx: number; w: number }[] = [];
    for (let i = colStart; i < colEnd; i++) cols.push({ m: displayMetrics[i], idx: i, w: colWidths[i] });
    return { cols, leftPad: colOffsets[colStart], rightPad: totalColsW - colOffsets[colEnd] };
  }, [displayMetrics, colStart, colEnd, colWidths, colOffsets, totalColsW]);
  // Full scrollable content width (all columns), independent of what's rendered,
  // so the horizontal scrollbar stays put while columns virtualize in and out.
  const tableWidth = DATE_W + totalColsW;

  // Virtual scroll
  const totalRows = tableRows.length;
  const totalHeight = totalRows * ROW_HEIGHT;
  const startRow = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endRow = Math.min(totalRows, Math.ceil((scrollTop + containerHeight) / ROW_HEIGHT) + OVERSCAN);
  const visibleRows = tableRows.slice(startRow, endRow);
  const paddingTop = startRow * ROW_HEIGHT;
  const paddingBottom = Math.max(0, totalHeight - endRow * ROW_HEIGHT);

  // The header (column labels + stat rows) is independent of scroll position, so
  // memoize it — otherwise every scroll frame rebuilt ~7 rows × N columns of cells.
  const tableHeader = useMemo(
    () => (
      <thead className="sticky top-0 bg-card z-20">
        <tr>
          <th
            className="sticky left-0 z-30 bg-card text-left px-2 py-1.5 font-semibold text-muted-foreground border-b border-r border-border overflow-hidden"
            style={{ width: DATE_W, maxWidth: DATE_W }}
          >
            Date
          </th>
          {colWindow.leftPad > 0 && <td aria-hidden className="bg-card border-b border-border" style={{ width: colWindow.leftPad }} />}
          {colWindow.cols.map(({ m, idx, w }) => {
            const staleLast = staleCols.get(m);
            const period = latestPeriodOf(m, columnStats[idx]?.currentIdx ?? -1);
            return (
            <th
              key={m}
              title={staleLast ? `${m} — stale, last data ${staleLast}` : m}
              className="text-right align-bottom px-2 py-1.5 font-medium border-b border-border group cursor-default bg-card"
              style={{ width: w, maxWidth: w, backgroundImage: cellTint(pinnedMetrics.has(m) ? primaryTint(0.05) : null) }}
              data-stale={staleLast ? "1" : undefined}
            >
              <div className="flex items-end justify-end gap-1">
                <button
                  className="opacity-0 group-hover:opacity-70 hover:!opacity-100 transition-opacity flex-shrink-0"
                  onClick={() => togglePin(m)}
                  title={pinnedMetrics.has(m) ? "Unpin" : "Pin to left"}
                >
                  {pinnedMetrics.has(m) ? (
                    <PinOffIcon className="w-2.5 h-2.5" />
                  ) : (
                    <Pin className="w-2.5 h-2.5" />
                  )}
                </button>
                <span className={`text-[10px] leading-tight whitespace-normal break-words min-w-0 ${staleLast ? "opacity-50" : ""}`}>{m}</span>
                <PeriodChip period={period} className="flex-shrink-0" testId={`dx-col-period-${m}`} />
              </div>
            </th>
            );
          })}
          {colWindow.rightPad > 0 && <td aria-hidden className="bg-card border-b border-border" style={{ width: colWindow.rightPad }} />}
        </tr>
        {showStats && (
          <>
            {/* Collapsible header — click to expand/collapse the stat rows.
                When collapsed, previews one statistic per column so the single
                row still reads as data rather than a blank band. */}
            <tr
              className="group/sttoggle cursor-pointer select-none"
              onClick={() => setStatsExpanded((v) => !v)}
              data-testid="data-stats-toggle-row"
            >
              <th
                scope="row"
                className={`sticky left-0 z-30 bg-muted text-left px-2 py-0.5 font-semibold text-[10px] text-muted-foreground border-r border-border whitespace-nowrap overflow-hidden ${statsExpanded ? "border-b border-border/30" : "border-b-2 border-b-border"}`}
                style={{ width: DATE_W, maxWidth: DATE_W }}
                title={statsExpanded ? "Collapse statistics" : "Expand statistics"}
              >
                <div className="flex items-center gap-1">
                  {statsExpanded ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronRight className="w-3 h-3" />
                  )}
                  <span>Stats</span>
                  <span className="font-normal text-muted-foreground">{lookbackLabel}</span>
                  {!statsExpanded && (
                    <>
                      <span className="font-normal text-muted-foreground">·</span>
                      <Popover open={previewPickerOpen} onOpenChange={setPreviewPickerOpen}>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            onClick={(e) => e.stopPropagation()}
                            className="font-normal text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5"
                            title="Choose which statistic to preview"
                            data-testid="data-preview-stat-picker"
                          >
                            {PREVIEW_STATS.find((s) => s.key === previewStat)?.label ?? previewStat}
                            <ChevronsUpDown className="w-2.5 h-2.5 opacity-60" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent
                          align="start"
                          className="w-32 p-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {PREVIEW_STATS.map((sr) => (
                            <button
                              key={sr.key}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPreviewStat(sr.key);
                                setPreviewPickerOpen(false);
                              }}
                              className={`w-full text-left px-2 py-1 text-[11px] rounded hover:bg-accent/50 ${previewStat === sr.key ? "text-primary font-medium" : ""}`}
                              data-testid={`data-preview-stat-${sr.key}`}
                            >
                              {sr.label}
                            </button>
                          ))}
                        </PopoverContent>
                      </Popover>
                    </>
                  )}
                </div>
              </th>
              {colWindow.leftPad > 0 && <td aria-hidden className="bg-card" style={{ width: colWindow.leftPad }} />}
              {colWindow.cols.map(({ m, idx, w }) => {
                const s = columnStats[idx];
                return (
                  <td
                    key={idx}
                    style={{ width: w, maxWidth: w, backgroundImage: cellTint(pinnedMetrics.has(m) ? primaryTint(0.05) : null, mutedTint(0.6)) }}
                    className={`text-right px-2 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground dark:text-muted-foreground/90 whitespace-nowrap bg-card overflow-hidden transition-[filter] group-hover/sttoggle:brightness-125 ${statsExpanded ? "border-b border-border/20" : "border-b-2 border-b-border"}`}
                  >
                    {!statsExpanded && s ? formatStat(s, previewStat, m) : ""}
                  </td>
                );
              })}
              {colWindow.rightPad > 0 && <td aria-hidden className="bg-card" style={{ width: colWindow.rightPad }} />}
            </tr>
            {statsExpanded &&
              STAT_ROWS.map((sr, rowI) => {
                const isMedian = sr.key === "median";
                const isLast = rowI === STAT_ROWS.length - 1;
                return (
                  <tr
                    key={sr.key}
                    className={isMedian ? "bg-muted/80" : "bg-muted/40"}
                    data-testid={`data-stat-row-${sr.key}`}
                  >
                    <th
                      scope="row"
                      className={`sticky left-0 z-30 bg-muted text-left px-2 py-0.5 text-[10px] border-r border-border whitespace-nowrap overflow-hidden ${isMedian ? "font-semibold text-foreground" : "font-medium text-muted-foreground"} ${isLast ? "border-b border-b-border/60" : "border-b border-border/30"}`}
                      style={{ width: DATE_W, maxWidth: DATE_W }}
                    >
                      <Hinted id={`data-stat-row-${sr.key}-label`} hint={{ does: `${sr.does} over the last ${lookbackLabel} (the stats lookback).` }} span>
                        <span>{sr.label}</span>
                      </Hinted>
                    </th>
                    {colWindow.leftPad > 0 && <td aria-hidden className="bg-card" style={{ width: colWindow.leftPad }} />}
                    {colWindow.cols.map(({ m, idx, w }) => {
                      const s = columnStats[idx];
                      return (
                        <td
                          key={idx}
                          style={{ width: w, maxWidth: w, backgroundImage: cellTint(pinnedMetrics.has(m) ? primaryTint(0.05) : null, mutedTint(isMedian ? 0.8 : 0.4)) }}
                          className={`text-right px-2 py-0.5 font-mono text-[10px] tabular-nums whitespace-nowrap bg-card overflow-hidden ${isMedian ? "text-foreground font-medium" : "text-muted-foreground dark:text-muted-foreground/90"} ${isLast ? "border-b border-b-border/60" : "border-b border-border/20"}`}
                        >
                          {s ? formatStat(s, sr.key, m) : ""}
                        </td>
                      );
                    })}
                    {colWindow.rightPad > 0 && <td aria-hidden className="bg-card" style={{ width: colWindow.rightPad }} />}
                  </tr>
                );
              })}
            {/* Where the latest value sits vs. the window above. */}
            {statsExpanded &&
              POSITION_ROWS.map((sr, rowI) => {
                const isLast = rowI === POSITION_ROWS.length - 1;
                const isCurrent = sr.key === "current";
                return (
                  <tr
                    key={sr.key}
                    className={isCurrent ? "bg-primary/10" : "bg-primary/[0.04]"}
                    data-testid={`data-stat-row-${sr.key}`}
                  >
                    <th
                      scope="row"
                      className={`sticky left-0 z-30 bg-muted text-left px-2 py-0.5 text-[10px] border-r border-border whitespace-nowrap overflow-hidden ${isCurrent ? "font-bold text-foreground border-t border-t-border/60" : "font-semibold text-foreground/80"} ${isLast ? "border-b-2 border-b-border" : "border-b border-border/30"}`}
                      style={{ width: DATE_W, maxWidth: DATE_W }}
                    >
                      <Hinted id={`data-stat-row-${sr.key}-label`} hint={{ does: sr.key === "pct" ? `${sr.does} within the last ${lookbackLabel} (the stats lookback).` : `${sr.does} of each metric.` }} span>
                        <span>{sr.label}</span>
                      </Hinted>
                    </th>
                    {colWindow.leftPad > 0 && (
                      <td
                        aria-hidden
                        className={`bg-card ${isCurrent ? "border-t border-t-border/60" : ""} ${isLast ? "border-b-2 border-b-border" : "border-b border-border/20"}`}
                        style={{ width: colWindow.leftPad }}
                      />
                    )}
                    {colWindow.cols.map(({ m, idx, w }) => {
                      const s = columnStats[idx];
                      const pct = s?.percentile ?? null;
                      const heatColor = pctHeatColor(pct);
                      const heatBg = pctHeatBg(pct);
                      // Current values are the headline: bolder and full-strength;
                      // fall back to the theme text token only when there's no heat.
                      const weight = isCurrent ? "font-semibold" : "";
                      const base = heatColor
                        ? ""
                        : isCurrent
                          ? "text-foreground"
                          : "text-muted-foreground dark:text-muted-foreground/90";
                      return (
                        <td
                          key={idx}
                          className={`text-right px-2 py-0.5 font-mono text-[10px] tabular-nums whitespace-nowrap bg-card overflow-hidden ${isCurrent ? "border-t border-t-border/60" : ""} ${isLast ? "border-b-2 border-b-border" : "border-b border-border/20"} ${weight} ${base}`}
                          style={{
                            width: w,
                            maxWidth: w,
                            color: heatColor,
                            backgroundImage: cellTint(
                              heatBg,
                              pinnedMetrics.has(m) ? primaryTint(0.05) : null,
                              primaryTint(isCurrent ? 0.1 : 0.04)
                            ),
                          }}
                          title={
                            pct !== null
                              ? `${m}: ${Math.round(pct)}th percentile over last ${lookbackLabel}`
                              : undefined
                          }
                        >
                          {s ? formatStat(s, sr.key, m) : ""}
                          {isCurrent && s && (() => {
                            const period = latestPeriodOf(m, s.currentIdx);
                            return period ? <span className="font-normal text-muted-foreground dark:text-muted-foreground/85" title={`Latest print — ${period.full}`} data-testid={`dx-current-period-${m}`}> · {period.label}</span> : null;
                          })()}
                        </td>
                      );
                    })}
                    {colWindow.rightPad > 0 && (
                      <td
                        aria-hidden
                        className={`bg-card ${isCurrent ? "border-t border-t-border/60" : ""} ${isLast ? "border-b-2 border-b-border" : "border-b border-border/20"}`}
                        style={{ width: colWindow.rightPad }}
                      />
                    )}
                  </tr>
                );
              })}
          </>
        )}
      </thead>
    ),
    [colWindow, pinnedMetrics, staleCols, showStats, statsExpanded, lookbackLabel, previewStat, previewPickerOpen, columnStats, theme]
  );

  return (
    <div className="flex flex-col h-full">
      {/* Toolbar */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border flex-shrink-0 flex-wrap">
        {/* Ticker Popover */}
        <Popover open={tickerOpen} onOpenChange={setTickerOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs gap-1 min-w-[100px]"
              data-testid="data-ticker-picker"
            >
              <span className="font-bold">{activeTicker}</span>
              <ChevronsUpDown className="w-3 h-3 ml-1 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[440px] p-0" align="start">
            <GlobalPickerSwitch
              workbook={tickers as any[]}
              onPick={(sym) => { setActiveTicker(sym); setTickerOpen(false); }}
              testIdPrefix="data-ticker"
              height={300}
            >
            <div className="p-2 border-b border-border">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
                <Input
                  className="h-7 text-xs pl-7"
                  placeholder="Search tickers..."
                  value={tickerSearch}
                  onChange={(e) => setTickerSearch(e.target.value)}
                  data-testid="data-ticker-search"
                />
              </div>
            </div>
            <div className="max-h-[300px] overflow-y-auto py-1">
              {filteredTickers.map((t) => (
                <button
                  key={t.ticker}
                  className={`w-full flex items-center gap-2 px-3 py-1 text-xs hover:bg-accent/50 ${t.ticker === activeTicker ? "bg-accent text-accent-foreground" : ""}`}
                  onClick={() => {
                    setActiveTicker(t.ticker);
                    setTickerSearch("");
                  }}
                  data-testid={`data-ticker-${t.ticker}`}
                >
                  <span className="font-bold w-14 text-left whitespace-nowrap">{t.ticker}</span>
                  <span
                    className="text-muted-foreground flex-1 min-w-0 truncate text-left"
                    title={t.name}
                  >
                    {t.name}
                  </span>
                  {t.ticker === activeTicker && (
                    <Check className="w-3 h-3 ml-auto text-primary" />
                  )}
                </button>
              ))}
            </div>
            </GlobalPickerSwitch>
          </PopoverContent>
        </Popover>

        {/* Prev/Next */}
        <div className="flex gap-0.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0"
            disabled={tickerIndex <= 0}
            onClick={() => tickerIndex > 0 && setActiveTicker(scopedTickers[tickerIndex - 1].ticker)}
            data-testid="data-ticker-prev"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 w-7 p-0"
            disabled={tickerIndex < 0 || tickerIndex >= scopedTickers.length - 1}
            onClick={() =>
              tickerIndex >= 0 &&
              tickerIndex < scopedTickers.length - 1 &&
              setActiveTicker(scopedTickers[tickerIndex + 1].ticker)
            }
            data-testid="data-ticker-next"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>

        {/* Basket scope */}
        <BasketScopeSelect scope={basketScope} />

        {activeMeta && (
          <span className="text-[10px] text-muted-foreground">
            {activeMeta.name} · {activeMeta.subindustry}
          </span>
        )}

        <div className="flex-1" />

        {/* Row sampling frequency: D = every data date, W/M = one row per
            calendar period, every column carrying its latest in-period value */}
        <div className="inline-flex rounded border border-border overflow-hidden h-7"
          title="Row frequency: weekly/monthly keep one row per calendar period (stamped on its last date); each column shows its latest value within the period.">
          {(["daily", "weekly", "monthly"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setRowFreq(f)}
              data-testid={`data-freq-${f}`}
              className={`px-2 text-[10px] font-mono font-bold ${f !== "daily" ? "border-l border-border" : ""} ${rowFreq === f ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground"}`}
            >
              {f === "daily" ? "D" : f === "weekly" ? "W" : "M"}
            </button>
          ))}
        </div>

        {/* Group filter — show only one metric category (same categories as Charts) */}
        <Popover open={groupPickerOpen} onOpenChange={setGroupPickerOpen}>
          <PopoverTrigger asChild>
            <Button
              variant={groupFilter ? "secondary" : "ghost"}
              size="sm"
              className={`h-7 px-2 text-[10px] gap-1 ${groupFilter ? "text-primary" : ""}`}
              title="Filter columns to one metric category"
              data-testid="data-group-filter"
            >
              <LayersIcon className="w-3 h-3" />
              {groupFilter ?? "All groups"}
              <ChevronsUpDown className="w-2.5 h-2.5 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[220px] p-1" align="end">
            <button
              className={`w-full flex items-center justify-between px-2 py-1 text-xs rounded hover:bg-accent/50 ${!groupFilter ? "text-primary font-medium" : ""}`}
              onClick={() => {
                setGroupFilter(null);
                setGroupPickerOpen(false);
              }}
              data-testid="data-group-all"
            >
              <span>All groups</span>
              {!groupFilter && <Check className="w-3 h-3" />}
            </button>
            <div className="my-1 border-t border-border/40" />
            <div className="max-h-[320px] overflow-y-auto">
              {availableGroups.map(({ category, metrics }) => (
                <button
                  key={category}
                  className={`w-full flex items-center justify-between gap-2 px-2 py-1 text-xs rounded hover:bg-accent/50 ${groupFilter === category ? "text-primary font-medium" : ""}`}
                  onClick={() => {
                    setGroupFilter(category);
                    setGroupPickerOpen(false);
                  }}
                  data-testid={`data-group-${category}`}
                >
                  <span className="text-left min-w-0 [overflow-wrap:anywhere]">{category}</span>
                  <span className="flex items-center gap-1 flex-shrink-0">
                    <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-primary">
                      {metrics.length}
                    </span>
                    {groupFilter === category && <Check className="w-3 h-3" />}
                  </span>
                </button>
              ))}
            </div>
          </PopoverContent>
        </Popover>

        {/* Metric filter */}
        <div className="relative shrink-0">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
          <Input
            className="h-7 text-xs pl-7 pr-2 w-[160px]"
            placeholder="Filter metrics..."
            value={metricFilter}
            onChange={(e) => setMetricFilter(e.target.value)}
            data-testid="data-metric-filter"
          />
          {metricFilter && (
            <button
              className="absolute right-2 top-1/2 -translate-y-1/2"
              onClick={() => setMetricFilter("")}
            >
              <X className="w-3 h-3 text-muted-foreground hover:text-foreground" />
            </button>
          )}
        </div>

        {/* Column picker */}
        <Popover open={columnPickerOpen} onOpenChange={setColumnPickerOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[10px] gap-1"
              data-testid="data-column-picker"
            >
              <Columns2Icon className="w-3 h-3" />
              Columns ({visibleMetrics ? visibleMetrics.size : allMetrics.length}/{allMetrics.length})
            </Button>
          </PopoverTrigger>
          <PopoverContent className={`${METRIC_PANEL_WIDTH} p-0`} align="end">
            {groupFilter && (
              <div className="px-2 py-1.5 border-b border-border/40 flex items-center gap-1.5 text-[10px]">
                <LayersIcon className="w-3 h-3 text-primary flex-shrink-0" />
                <span className="text-muted-foreground">Group:</span>
                <span className="font-medium text-foreground truncate">{groupFilter}</span>
                <button
                  className="ml-auto text-primary hover:underline whitespace-nowrap"
                  onClick={() => setGroupFilter(null)}
                  data-testid="data-picker-all-groups"
                >
                  All groups
                </button>
              </div>
            )}
            <div className="p-2 border-b border-border/40 flex items-center gap-2">
              <Search className="w-3 h-3 text-muted-foreground flex-shrink-0" />
              <Input
                placeholder={groupFilter ? `Search ${groupFilter}...` : "Search columns..."}
                value={columnSearch}
                onChange={(e) => setColumnSearch(e.target.value)}
                data-testid="data-column-search"
                className="h-7 text-xs flex-1"
              />
              <button
                className="text-[10px] text-primary hover:underline whitespace-nowrap"
                onClick={() => setVisibleMetrics(null)}
              >
                Show all
              </button>
            </div>
            <MetricFamilyTabs scope={colFamily} onChange={setColFamily} counts={colFamilyCounts} tabs={colFamilyTabs} testIdPrefix="data-column-family" className="mx-2 mt-1.5" />
            <div className="max-h-[420px] overflow-y-auto py-1">
              {groupedMetrics.length === 0 && (
                <div className="px-3 py-2 text-xs text-muted-foreground" data-testid="data-column-empty">
                  No {colFamily === "all" ? "" : `${familyLabel(colFamily)} `}columns match.
                  {colFamily !== "all" && (
                    <>{" "}<button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => setColFamily("all")}>show all</button></>
                  )}
                </div>
              )}
              {groupedMetrics.map(([group, cols]) => (
                <div key={group}>
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground bg-muted/30">
                    {group}
                  </div>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))]">
                  {cols.map((m) => {
                    const isVisible = !visibleMetrics || visibleMetrics.has(m);
                    return (
                      <button
                        key={m}
                        className="w-full flex items-center gap-2 px-3 py-0.5 text-xs hover:bg-accent/50"
                        onClick={() => toggleVisible(m)}
                      >
                        <div
                          className={`w-3.5 h-3.5 rounded border flex items-center justify-center flex-shrink-0 ${isVisible ? "bg-primary border-primary" : "border-muted-foreground/30"}`}
                        >
                          {isVisible && <Check className="w-2.5 h-2.5 text-primary-foreground" />}
                        </div>
                        <span
                          className={`${pinnedMetrics.has(m) ? "font-semibold" : ""} truncate`}
                          title={m}
                        >
                          {m}
                        </span>
                      </button>
                    );
                  })}
                  </div>
                </div>
              ))}
            </div>
          </PopoverContent>
        </Popover>

        {/* Stats toggle */}
        <Button
          variant="ghost"
          size="sm"
          className={`h-7 px-2 text-[10px] gap-1 ${showStats ? "text-primary" : ""}`}
          onClick={() => setShowStats((v) => !v)}
          title="Show per-column summary statistics"
          data-testid="data-stats-toggle"
        >
          <SigmaIcon className="w-3 h-3" />
          Stats
        </Button>

        {/* Lookback presets (window for the summary statistics) */}
        {showStats && (
          <div
            className="flex items-center rounded-md border border-border overflow-hidden"
            title="Look-back window for the summary statistics"
            data-testid="data-lookback-presets"
          >
            {LOOKBACK_PRESETS.map((p) => (
              <button
                key={p.key}
                onClick={() => setLookbackKey(p.key)}
                className={`px-1.5 h-7 text-[10px] tabular-nums transition-colors ${
                  lookbackKey === p.key
                    ? "bg-primary text-primary-foreground"
                    : "hover:bg-accent/50 text-muted-foreground"
                }`}
                data-testid={`data-lookback-${p.key}`}
              >
                {p.key}
              </button>
            ))}
            {/* Custom look-back — pick any value + unit (years/months) */}
            <Popover open={customPickerOpen} onOpenChange={setCustomPickerOpen}>
              <PopoverTrigger asChild>
                <button
                  onClick={() => setLookbackKey("Custom")}
                  className={`px-1.5 h-7 text-[10px] tabular-nums border-l border-border transition-colors ${
                    lookbackKey === "Custom"
                      ? "bg-primary text-primary-foreground"
                      : "hover:bg-accent/50 text-muted-foreground"
                  }`}
                  title="Custom look-back window"
                  data-testid="data-lookback-custom"
                >
                  {lookbackKey === "Custom" ? lookbackLabel : "Custom"}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-auto p-2">
                <div className="flex flex-col gap-2">
                  <span className="text-[10px] text-muted-foreground">Look-back window</span>
                  <div className="flex items-center gap-1">
                    <span className="text-xs text-muted-foreground">Last</span>
                    <Input
                      type="number"
                      min={1}
                      value={customValue}
                      onChange={(e) => {
                        const v = Math.max(1, Math.floor(Number(e.target.value) || 0));
                        setCustomValue(v);
                        setLookbackKey("Custom");
                      }}
                      className="h-7 w-16 text-xs tabular-nums"
                      data-testid="data-custom-value"
                    />
                    <div className="flex items-center rounded-md border border-border overflow-hidden">
                      {(["Y", "M"] as const).map((u) => (
                        <button
                          key={u}
                          onClick={() => {
                            setCustomUnit(u);
                            setLookbackKey("Custom");
                          }}
                          className={`px-2 h-7 text-[10px] transition-colors ${
                            customUnit === u
                              ? "bg-primary text-primary-foreground"
                              : "hover:bg-accent/50 text-muted-foreground"
                          }`}
                          data-testid={`data-custom-unit-${u}`}
                        >
                          {u === "Y" ? "Years" : "Months"}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        )}

        {/* Heat legend — explains the percentile coloring on the Current/%ile rows */}
        {showStats && (
          <div
            className="flex items-center gap-1"
            title="Heat on the Current & %ile rows shows where the latest value sits within its look-back range: blue = low (near the bottom), rose = high (near the top), neutral in the middle."
            data-testid="data-heat-legend"
          >
            <span className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 leading-none">Low</span>
            <div
              className="h-2 w-14 rounded-sm border border-border/40"
              style={{ background: heatGradientCss() }}
            />
            <span className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 leading-none">High</span>
          </div>
        )}

        {/* Sort toggle */}
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-[10px] gap-1"
          onClick={() => setSortAsc((v) => !v)}
          data-testid="data-sort-toggle"
        >
          <ArrowUpDown className="w-3 h-3" />
          {sortAsc ? "Oldest" : "Newest"}
        </Button>

        {/* Export */}
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-[10px] gap-1"
          onClick={handleExportCsv}
          data-testid="data-export-csv"
        >
          <Download className="w-3 h-3" />
          CSV
        </Button>

        {!filtersActive && (
          <span className="text-[10px] text-muted-foreground tabular-nums">
            {tableRows.length} rows · {displayMetrics.length} cols
          </span>
        )}
      </div>

      {/* Row/column filters — a header-popover per column doesn't suit a
          table with hundreds of columns, so the filters live here: a date
          range for the rows, hide-empty-columns, and a required column. */}
      <div className="flex items-center gap-2 px-3 py-1 border-b border-border flex-shrink-0 flex-wrap text-[10px]">
        <span className="text-muted-foreground">Rows</span>
        <div
          className="flex items-center rounded-md border border-border overflow-hidden"
          title={`Date range presets, measured back from the latest data date${dataLastDate ? ` (${dataLastDate})` : ""}`}
        >
          {RANGE_PRESETS.map((p) => (
            <button
              key={p.key}
              onClick={() => setRangePreset(p.key)}
              className={`px-1.5 h-6 text-[10px] tabular-nums transition-colors ${
                rangePreset === p.key
                  ? "bg-primary text-primary-foreground"
                  : "hover:bg-accent/50 text-muted-foreground"
              }`}
              data-testid={`dx-range-${p.key}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <DateInput
          value={rangeFrom}
          onChange={(v) => setCustomRange(v, rangeTo)}
          className="h-6 w-[124px] text-[10px] px-1.5"
          data-testid="dx-date-from"
        />
        <span className="text-muted-foreground">to</span>
        <DateInput
          value={rangeTo}
          onChange={(v) => setCustomRange(rangeFrom, v)}
          className="h-6 w-[124px] text-[10px] px-1.5"
          data-testid="dx-date-to"
        />

        <label
          className="flex items-center gap-1 cursor-pointer select-none text-muted-foreground hover:text-foreground"
          title="Hide metric columns with no values inside the selected date range"
        >
          <input
            type="checkbox"
            checked={hideEmptyCols}
            onChange={(e) => setHideEmptyCols(e.target.checked)}
            className="h-3 w-3 accent-primary"
            data-testid="dx-hide-empty-cols"
          />
          Hide empty columns
        </label>

        <label
          className="flex items-center gap-1 cursor-pointer select-none text-muted-foreground hover:text-foreground"
          title="Hide metric columns whose last value trails this ticker's last close by more than ~3 months (daily series) or ~18 months (guidance). Pinned columns stay visible."
        >
          <input
            type="checkbox"
            checked={hideStaleCols}
            onChange={(e) => setHideStaleCols(e.target.checked)}
            className="h-3 w-3 accent-primary"
            data-testid="dx-hide-stale-cols"
          />
          Hide stale columns
          {staleHiddenCount > 0 && (
            <span className="tabular-nums text-[10px] text-muted-foreground dark:text-muted-foreground/85" data-testid="dx-stale-hidden-count">
              ({staleHiddenCount} stale hidden)
            </span>
          )}
        </label>

        <label className="flex items-center gap-1 text-muted-foreground" title="Keep only rows where this column has a value">
          Only rows where
          <MetricPicker
            value={requireCol}
            onChange={setRequireCol}
            metrics={displayMetrics}
            allowEmpty="(any)"
            placeholder="(any)"
            labelOf={(m) => (m === requireCol && requireIdx < 0 ? `${m} (not shown)` : m)}
            testId="dx-require-col"
            triggerClassName={`h-6 max-w-[220px] bg-card text-[10px] ${requireIdx >= 0 ? "text-primary" : ""}`}
          />
          is set
        </label>
        <ValuationAsOfChip metrics={displayMetrics} testId="dx-asof-chip" />

        {filtersActive && (
          <>
            <span className="text-muted-foreground tabular-nums" data-testid="dx-filter-status">
              Showing {tableRows.length.toLocaleString()} of {unfilteredRowCount.toLocaleString()} rows · {displayMetrics.length} of {baseMetrics.length} columns
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-[10px] gap-1"
              onClick={clearRowColFilters}
              data-testid="dx-filter-clear"
            >
              <X className="w-3 h-3" />
              Clear
            </Button>
          </>
        )}
      </div>

      {/* Parsed fundamentals of this ticker: the tear sheet (latest / QoQ / YoY / 2Y / history), then the period table as the workbook had it */}
      <FundamentalsTearSheet
        ticker={activeTicker}
        onPlot={(metric) => {
          // same hand-off Heatmap / Re-Rate use: the re-rate research view on Charts
          sendRerateToCharts(activeTicker, metric, 1260, "Data Explorer");
        }}
      />
      <FundamentalsTable ticker={activeTicker} />

      {/* Table */}
      {loading ? (
        <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm">
          Loading {activeTicker} data...
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-auto min-h-0"
        >
          <table
            className="text-[11px] border-separate border-spacing-0"
            style={{ tableLayout: "fixed", width: tableWidth }}
          >
            {tableHeader}
            <tbody>
              {paddingTop > 0 && (
                <tr style={{ height: paddingTop }}>
                  <td colSpan={displayMetrics.length + 1} />
                </tr>
              )}
              {visibleRows.map((row) => (
                <DataRow
                  key={row.dateIdx}
                  row={row}
                  colWindow={colWindow}
                  pinnedMetrics={pinnedMetrics}
                  rowHeight={ROW_HEIGHT}
                />
              ))}
              {paddingBottom > 0 && (
                <tr style={{ height: paddingBottom }}>
                  <td colSpan={displayMetrics.length + 1} />
                </tr>
              )}
              {tableRows.length === 0 && (
                <tr>
                  <td
                    colSpan={displayMetrics.length + 1}
                    className="text-center py-8 text-muted-foreground"
                  >
                    {filtersActive && unfilteredRowCount > 0
                      ? "No rows match the current row/column filters"
                      : `No data available for ${activeTicker}`}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
