import { visibleLevelsOf } from "@/lib/classTaxonomy";
import React, { useState, useMemo, useCallback, useDeferredValue, useRef } from "react";
import { sendRerateToCharts } from "@/lib/chartIndicatorHandoff";
import { isMetricUnavailable } from "@/lib/metricCategories";
import MetricPicker from "@/components/MetricPicker";
import { usePersistedState } from "@/lib/persistedState";
import { useFundamentalPeriods, periodLabelFor } from "@/lib/fundamentalPeriods";
import PeriodChip from "@/components/PeriodChip";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { useQuery } from "@tanstack/react-query";
import {
  getMultiMetricForAllTickers,
  getOhlcData,
  getDates,
  formatMetricDisplay,
  metricDecimals,
  type ClassifiedBase,
} from "@/lib/dataService";
import { navigateToPairs } from "@/lib/navigateToPairs";
import { marketOf } from "@/lib/tickerMarket";
import { apiRequest } from "@/lib/queryClient";
import { PagePresets } from "@/components/PagePresets";
import { useAlertApply } from "@/lib/alerts";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { useLiveCourses, liveCourseFor, type LiveCourse } from "@/lib/liveCourse";
import { CourseBadge, CourseRest, courseShare, COURSE_HEADER, REST_HEADER, COURSE_FILTER_LABEL, REST_FILTER_LABEL, courseHint, restHint } from "@/components/CourseBadge";
import { Hinted } from "@/components/Hinted";
import { DirectionBadge, DIRECTION_HEADER, directionHint, directionSort, directionCsv, directionFilterColumn } from "@/components/DirectionBadge";
import { useAbsDirection, type DirCell } from "@/lib/useAbsDirection";

/** Course column hover (text from components/CourseBadge, P1.8). Built-in column only:
 *  user-added heatmap columns keep their own saved label/short. */
const HEATMAP_COURSE_HINT = courseHint("The name's strongest live Seasonal Patterns window on the side the cheapness score favours (score ≥ 0 cheap → long → bullish window, below 0 rich → bearish)");
const HEATMAP_COURSE_HINT_ASOF = { ...HEATMAP_COURSE_HINT, note: "Blank on an as-of date: it reads today's live window." };
/** Conviction column (plain-English plan §C13). Key `conviction` unchanged. */
const CONV_HEADER = "Cheapness score (z)";
const CONV_HINT = {
  does: "Average cheap-side z across P/FFO FY2, P/AFFO FY2, P/E FY2, EV/EBITDA FY2, FFO yield and dividend yield (yields flipped so + = cheap), each measured vs peers or vs the name's own history per the Reference setting.",
  read: "Above 0 = cheap on average across those lenses; high = cheap on everything. Needs at least 2 of the metrics.",
};
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import ClassificationFilters, {
  emptyClassFilters,
  applyClassFilters,
  serializeClassFilters,
  deserializeClassFilters,
  type ClassFilters,
} from "@/components/ClassificationFilters";
import { useGeoFilter } from "@/lib/useGeoFilter";
import { useCollapsedGroups } from "@/lib/useCollapsedGroups";
import { useUniverse } from "@/lib/universeContext";
import { useGroupScope } from "@/lib/useGroupScope";
import { inSelection, scopeLabel, type ScopeRow } from "@/lib/groupScope";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { GroupRunButton } from "@/components/GroupRunButton";
import { CanvasMatrix, MatrixFind, matrixCellRgb, matrixEmptyRgb } from "@/components/CanvasMatrix";
import { useResolvedTheme } from "@/lib/theme";
import { VirtualRows } from "@/components/VirtualRows";
import { fetchRatioMatrix, type RatioMatrixData, type RatioProgress } from "@/lib/ratioMatrixRun";
import type { RatioSeries } from "@/lib/ratioMatrix";
import { useBasketScope, BasketScopeSelect, BasketLeftOutNote, BasketPriceOnlyNote } from "@/components/BasketScopeSelect";
import { useBasketOutsiders } from "@/lib/basketMembers";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Download,
  Grid3X3,
  ChevronLeft,
  ExternalLink,
  X,
} from "lucide-react";
import { PairDetailCharts } from "@/components/pairs/PairDetailCharts";
import type { ActiveIndicators } from "@/components/ChartPane";
import { fixedNoNegZero } from "@/lib/dataService";

import { colHeader, colHelp, colSection } from "@/lib/heatmapEngine";
import { ALL_COLUMNS, ALL_METRICS, CONVICTION_KEYS, COMPUTED_METRICS, TRAILING_METRICS, MATRIX_TABLE_NAMES, zScoresForColumn, peerPercentilesForColumn, zColor, pctColor, historicalPercentile, meanReversionHalfLife, historicalZScore, fmtVal, shortSubindustry, GROUP_LEVELS, groupByLevel, type ColDef, type ViewMode, type Reference, type DisplayMode, type HeatmapRow, type GroupLevel, fetchHeatmapTrailing, buildTrailingMap, buildHeatmapRows, enrichHeatmapRows } from "@/lib/heatmapEngine";
import { AlertMeButton } from "@/components/AlertMeButton";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { REPORTED_KPI_COLUMNS } from "@/lib/reportedTemplates";
import { useUniversePin } from "@/lib/universePin";
import { UniversePinBanner } from "@/components/UniversePinBanner";
import { EvHeldMark, ValuationAsOfChip, ValuationRowMark } from "@/components/ValuationAsOf";
import { asOfCsvCols, useValuationAsOf, valuationTitle } from "@/lib/valuationAsOf";

// Built-in template: the headline reported KPIs as columns (every covered
// company, period chip per cell), sorted by the first one so covered names
// float to the top. Columns are the cross-company `Reported ·` names, so a new
// upload joins without configuration (plan P7).
const REPORTED_KPI_TEMPLATE = {
  name: "Reported KPIs",
  title: "Same-store NOI growth, occupancy, cash leasing spread, FFO/share YoY, AFFO/share TTM YoY and net debt / EBITDA from the uploaded fundamentals",
  config: {
    viewMode: "metrics",
    extraCols: REPORTED_KPI_COLUMNS.map((c) => ({ key: `x:${c.metric}`, label: c.metric, metric: c.metric, short: c.short, lowerIsGreen: c.lowerIsGreen })),
    sortCol: `x:${REPORTED_KPI_COLUMNS[0].metric}`,
    sortDir: "desc",
  },
};

// ── Lookback presets ──
const LOOKBACK_PRESETS = [
  { label: "6M", days: 125 },
  { label: "1Y", days: 250 },
  { label: "3Y", days: 750 },
  { label: "5Y", days: 1260 },
];

export default function Heatmap() {
  const { universeTickers } = useUniverse();
  const theme = useResolvedTheme();
  // Columns whose metric no loaded ticker backs are dropped — shadows the
  // module list for the page body.
  // User-added columns ("Add column…"): any picker metric — parsed fundamentals
  // and their transforms included — appended after the built-ins. Persisted
  // per browser and in the workspace; orientation flips from the header.
  const [extraCols, setExtraCols] = usePersistedState<ColDef[]>("reit-viz:heatmap:extra-cols-v1", []);
  const COLUMNS = useMemo(
    () => [...ALL_COLUMNS.filter((c) => !isMetricUnavailable(c.metric)), ...extraCols],
    [universeTickers, extraCols],
  );
  const extraMetrics = useMemo(() => extraCols.map((c) => c.metric), [extraCols]);
  // Consecutive runs of one metric family → section-row spans (user columns: "Added columns").
  const sectionSpans = useMemo(() => {
    const out: { title: string; span: number }[] = [];
    for (const c of COLUMNS) {
      const t = colSection(c);
      const last = out[out.length - 1];
      if (last && last.title === t) last.span++;
      else out.push({ title: t, span: 1 });
    }
    return out;
  }, [COLUMNS]);
  const addExtraCol = useCallback((metric: string) => {
    if (!metric || ALL_METRICS.includes(metric)) return;
    setExtraCols((prev) => prev.some((c) => c.metric === metric) ? prev : [...prev, {
      key: `x:${metric}`, label: metric, metric,
      // "DLR · NOI margin (Q)" → "NOI margin (Q)" keeps the header short
      short: metric.includes(" · ") ? metric.slice(metric.indexOf(" · ") + 3) : metric,
      lowerIsGreen: false,
    }]);
  }, [setExtraCols]);
  const removeExtraCol = useCallback((key: string) => setExtraCols((prev) => prev.filter((c) => c.key !== key)), [setExtraCols]);
  const flipExtraCol = useCallback((key: string) => setExtraCols((prev) => prev.map((c) => (c.key === key ? { ...c, lowerIsGreen: !c.lowerIsGreen } : c))), [setExtraCols]);
  // "Add column…" offers the app-wide metric universe (fundamentals under
  // "TICKER › Category › Sub"; transforms too when that setting is on) minus
  // the built-in columns.
  const builtinMetricKeys = useMemo(() => COLUMNS.map((c) => c.metric), [COLUMNS]);
  const asOfData = useValuationAsOf();
  // Parsed fundamentals: "2Q26" chip after the raw value (as-of aware).
  const fundPeriods = useFundamentalPeriods();
  const { data: axisDates } = useQuery({ queryKey: ["heatmap-dates"], queryFn: getDates, staleTime: Infinity });
  const basketScope = useBasketScope("reit-viz:basket-scope:heatmap");
  const universePin = useUniversePin();
  const [viewMode, setViewMode] = useState<ViewMode>("metrics");
  const [search, setSearch] = useState("");
  const [sortCol, setSortCol] = useState("pffo_fy2");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [reference, setReference] = useState<Reference>("peers");
  const [displayMode, setDisplayMode] = useState<DisplayMode>("raw");
  const [groupBy, setGroupBy] = useState<GroupLevel>("subindustry");
  const grpCollapse = useCollapsedGroups("reit-viz:heatmap:collapsed-v1");
  // Peer z scope: vs the classification group (default) or the whole universe.
  const [peerScope, setPeerScope] = useState<"group" | "universe">("group");
  // Dislocation filter: hide rows whose strongest |z| is below this (0 = off).
  const [minZ, setMinZ] = useState(0);
  // As-of scrubber: replay the grid N trading days back (0 = today).
  const [asOfOffset, setAsOfOffset] = useState(0);
  // The pair-matrix memos below join every pair's full history: feed them a
  // deferred copy so dragging the As-of slider doesn't recompute per input event.
  const matrixAsOf = useDeferredValue(asOfOffset);
  /** The day the table shows when it is set back; null = the latest. */
  const asOfIdx = asOfOffset > 0 ? Math.max(0, (axisDates?.length ?? 0) - 1 - asOfOffset) : null;
  const asOfDate = asOfIdx != null ? axisDates?.[asOfIdx] ?? null : null;
  const matrixAsOfDate = matrixAsOf > 0 && axisDates?.length ? axisDates[Math.max(0, axisDates.length - 1 - matrixAsOf)] : undefined;
  // Hide cross-calendar (mixed-market) pairs from the dislocations panel.
  const [hideXcal, setHideXcal] = useState(false);
  const [classFilters, setClassFilters] = useState<ClassFilters>(emptyClassFilters);
  const [manualTickers, setManualTickers] = useState<Set<string>>(new Set());
  const [trailingDays, setTrailingDays] = useState(250);
  const [customDaysInput, setCustomDaysInput] = useState("");
  // Pair Matrix legs: their own source and groups, on top of the table's filters.
  const { data: allTickers = [] } = useQuery<ScopeRow[]>({ queryKey: ["tickers-list"], queryFn: async () => (await import("@/lib/dataService")).getTickers() as Promise<any> });
  const matrixScope = useGroupScope(allTickers, "heatmap-matrix");
  const matrixScopeSerialize = matrixScope.serialize;
  const matrixScopeHydrate = matrixScope.hydrate;
  // Pair Matrix in-page detail: selected pair (transient) + its indicator
  // selections (persisted; keys pr-ratio / pr-z, same as Pair Ratios).
  const [matrixPair, setMatrixPair] = useState<{ a: string; b: string } | null>(null);
  const [matrixIndicators, setMatrixIndicators] = useState<Record<string, ActiveIndicators>>({});

  // Per-column filters (metrics table). Keys = sort keys; `get` mirrors the sort
  // comparator's value, so metric filters follow displayMode (raw / z / pctile) + as-of.
  // Course: each name's strongest live seasonal window on the side conviction favours
  // (Conv ≥ 0 cheap → long → bullish window, < 0 rich → bearish) — lib/liveCourse.
  // Blank on an as-of replay: the reading is about TODAY's live window.
  const { index: courseIdx } = useLiveCourses(true);
  const courseOf = useCallback((r: HeatmapRow): LiveCourse | null =>
    (asOfOffset > 0 || r.conviction == null ? null : liveCourseFor(courseIdx, r.ticker, r.conviction >= 0)), [courseIdx, asOfOffset]);
  // Chart says (lib/useAbsDirection) is read below, once the table's rows exist; the
  // filter getter reads it through this ref (filtered re-applies when it changes).
  // Today's reading on an as-of replay too (its hover says "as of <date>").
  const dirRef = useRef<(t: string) => DirCell | null>(() => null);
  // Metric headers + filters say what the cells show in z / percentile mode (§4a:
  // they used to read "P/FFO" whatever the mode; only the CSV said so).
  const modeRef = reference === "peers" ? "peers" : `${trailingDays}d history`;
  const modeSuffix = displayMode === "zscore" ? ` (z vs ${modeRef})` : displayMode === "percentile" ? ` (%ile vs ${modeRef})` : "";
  const modeNote = displayMode === "zscore" ? `Cells show the z-score vs ${modeRef}, not the raw value (Display setting).`
    : displayMode === "percentile" ? `Cells show the percentile (0–100) vs ${modeRef}, not the raw value (Display setting).` : "";
  const filterColumns = useMemo((): FilterColumn<HeatmapRow>[] => [
    { key: "ticker", type: "text", label: "Ticker", get: r => r.ticker },
    { key: "name", type: "text", label: "Name", get: r => r.name ?? "" },
    {
      key: "group", type: "cat",
      label: groupBy !== "none" ? visibleLevelsOf(GROUP_LEVELS, "value", () => true).find(g => g.value === groupBy)?.label || "Group" : "Subindustry",
      get: r => (groupBy === "none" ? r.subindustry : (r as any)[groupBy]) ?? "",
    },
    { key: "conviction", type: "num", label: CONV_HEADER, get: r => r.conviction },
    { key: "course", type: "num", label: COURSE_FILTER_LABEL, get: r => courseShare(courseOf(r)?.c) },
    { key: "rest", type: "num", label: REST_FILTER_LABEL, get: r => courseOf(r)?.c.restMean ?? null },
    directionFilterColumn<HeatmapRow>(r => dirRef.current(r.ticker), "chart"),
    ...COLUMNS.map((col): FilterColumn<HeatmapRow> => ({
      key: col.key, type: "num", label: colHeader(col) + modeSuffix,
      get: r => displayMode === "zscore" ? r.zScores[col.key]
        : displayMode === "percentile" ? r.percentiles[col.key]
        : (asOfOffset > 0 ? r.effValues[col.key] : r.values[col.metric]),
    })),
  ], [COLUMNS, groupBy, displayMode, asOfOffset, courseOf, modeSuffix]);
  const cf = useColumnFilters(filterColumns, { persistKey: "heatmap" });

  const serializeHeatmap = useCallback(() => ({
    viewMode,
    sortCol,
    sortDir,
    reference,
    displayMode,
    groupBy,
    classFilters: serializeClassFilters(classFilters),
    manualTickers: [...manualTickers],
    trailingDays, peerScope, minZ, asOfOffset,
    matrixIndicators,
    matrixScope: matrixScopeSerialize(),
    colFilters: cf.filters,
    extraCols,
    basketId: basketScope.basketId,
    universePin: universePin.serialize(),
  }), [viewMode, sortCol, sortDir, reference, displayMode, groupBy, classFilters, manualTickers, trailingDays, peerScope, minZ, asOfOffset, matrixIndicators, cf.filters, extraCols, matrixScopeSerialize, basketScope.basketId, universePin.serialize]);

  const restoreHeatmap = useCallback((state: any) => {
    // Whitelist: the render branches are "matrix" and "metrics", so an unknown value
    // would show neither panel — a blank page with only the toolbar.
    if (state.viewMode === "matrix" || state.viewMode === "metrics") setViewMode(state.viewMode);
    if (state.sortCol !== undefined) setSortCol(state.sortCol);
    if (state.sortDir !== undefined) setSortDir(state.sortDir);
    // Migrate old colorMode → reference
    if (state.reference !== undefined) {
      setReference(state.reference as Reference);
    } else if (state.colorMode !== undefined) {
      setReference(state.colorMode === "zscore_hist" ? "history" : "peers");
    }
    if (state.displayMode !== undefined) setDisplayMode(state.displayMode as DisplayMode);
    if (state.groupBy !== undefined) setGroupBy(state.groupBy as GroupLevel);
    if (state.classFilters !== undefined) setClassFilters(deserializeClassFilters(state.classFilters));
    if (state.manualTickers !== undefined) setManualTickers(new Set(state.manualTickers));
    if (state.trailingDays !== undefined) setTrailingDays(state.trailingDays);
    if (state.peerScope === "group" || state.peerScope === "universe") setPeerScope(state.peerScope);
    if (typeof state.minZ === "number") setMinZ(state.minZ);
    if (typeof state.asOfOffset === "number") setAsOfOffset(state.asOfOffset);
    if (state.matrixIndicators !== undefined) setMatrixIndicators(state.matrixIndicators);
    matrixScopeHydrate(state.matrixScope);
    if (state.colFilters !== undefined) cf.setAll(state.colFilters);
    if (Array.isArray(state.extraCols)) setExtraCols(state.extraCols.filter((c: any) => c && typeof c.metric === "string" && typeof c.key === "string"));
    // Older saves have no basketId: leave the current basket scope alone.
    if (typeof state.basketId === "string") basketScope.setBasketId(state.basketId);
    if ("universePin" in state) universePin.hydrate(state.universePin);
  }, [cf.setAll, setExtraCols, basketScope.setBasketId, universePin.hydrate]);

  useWorkspaceTab("heatmap", serializeHeatmap, restoreHeatmap);
  useAlertApply("page:heatmap", restoreHeatmap);

  // Fetch current snapshot (raw latest values for all metrics). It used to ask
  // for 5-day AVERAGES (avgDays 5) with no label, so every Heatmap value
  // disagreed with the rest of the app (PLD 1M chg −6.90% vs −6.19%).
  const snapshotMetrics = useMemo(() => [...ALL_METRICS, ...extraMetrics], [extraMetrics]);
  const { data: snapshot, isLoading: loadingSnapshot } = useQuery({
    queryKey: ["heatmap-snapshot-latest", snapshotMetrics],
    queryFn: () => getMultiMetricForAllTickers(snapshotMetrics),
    staleTime: 5 * 60_000,
  });

  // Fetch trailing data for ALL metrics via the multi-metric batch endpoint
  // (only needed for "history" reference, but fetch proactively so switching is instant)
  const trailingMetrics = useMemo(() => [...TRAILING_METRICS, ...extraMetrics.filter((m) => !COMPUTED_METRICS.has(m))], [extraMetrics]);
  const { data: trailingMulti, isLoading: loadingTrailing } = useQuery({
    queryKey: ["heatmap-trailing-multi", trailingMetrics, trailingDays],
    queryFn: () => fetchHeatmapTrailing(trailingDays, trailingMetrics),
    staleTime: 5 * 60_000,
  });

  // Build the trailing lookup: metric → ticker → values[]
  const trailingMap = useMemo(() => buildTrailingMap(trailingMulti), [trailingMulti]);

  // Build rows
  const rows = useMemo((): HeatmapRow[] => (snapshot ? buildHeatmapRows(snapshot) : []), [snapshot]);

  // Compute z-scores and percentiles based on chosen reference
  const enrichedRows = useMemo(() => enrichHeatmapRows(rows, { columns: COLUMNS, reference, trailingMap, groupBy, peerScope, asOfIdx }), [rows, reference, trailingMap, groupBy, peerScope, asOfIdx, COLUMNS]);

  const geo = useGeoFilter(enrichedRows, "heatmap-geo");

  // Filter — page-level filters (baseRows), then per-column filters on top (filtered).
  // The universe under the live definition (app universe, basket, class/geo filters, typed names).
  const liveScopeRows = useMemo(() => {
    let base = enrichedRows;
    if (universeTickers) base = base.filter(r => universeTickers.has(r.ticker));
    if (basketScope.members) base = base.filter(r => basketScope.inScope(r.ticker));
    return geo.filterByGeo(applyClassFilters(base, classFilters, search, manualTickers));
  }, [enrichedRows, classFilters, search, manualTickers, universeTickers, basketScope.members, geo.filterByGeo]);
  // A template's exact saved list replaces the live definition (lib/universePin).
  const scopeRows = useMemo(
    () => (universePin.exact ? universePin.pick(enrichedRows, (r) => r.ticker) : liveScopeRows),
    [universePin.exact, universePin.pick, enrichedRows, liveScopeRows],
  );
  const liveScopeTickers = useMemo(() => liveScopeRows.map((r) => r.ticker), [liveScopeRows]);
  const poolTickers = useMemo(() => enrichedRows.map((r) => r.ticker), [enrichedRows]);
  const baseRows = useMemo(() => {
    // Dislocation filter: keep only names with a strong enough single-metric signal.
    return minZ > 0 ? scopeRows.filter(r => r.maxAbsZ >= minZ) : scopeRows;
  }, [scopeRows, minZ]);
  // Chart says: each name's own-chart up / down (absolute; the heatmap is relative).
  const dirSymbols = useMemo(() => baseRows.map(r => r.ticker), [baseRows]);
  const { get: dirOf } = useAbsDirection(dirSymbols);
  dirRef.current = dirOf;
  // dirOf feeds the "chart" filter getter via dirRef.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const filtered = useMemo(() => cf.apply(baseRows), [cf.apply, baseRows, dirOf]);

  // Sort
  const sorted = useMemo(() => {
    if (sortCol === "ticker" || sortCol === "name" || sortCol === "group") {
      const str = (r: HeatmapRow) =>
        sortCol === "ticker" ? r.ticker
          : sortCol === "name" ? (r.name ?? "")
          : String((groupBy === "none" ? r.subindustry : (r as any)[groupBy]) ?? "");
      return [...filtered].sort((a, b) =>
        sortDir === "asc" ? str(a).localeCompare(str(b)) : str(b).localeCompare(str(a)));
    }
    if (sortCol === "conviction" || sortCol === "course" || sortCol === "rest" || sortCol === "chart") {
      const miss = sortDir === "asc" ? Infinity : -Infinity;
      const val = (r: HeatmapRow) => sortCol === "conviction" ? r.conviction : sortCol === "course" ? courseShare(courseOf(r)?.c) : sortCol === "chart" ? directionSort(dirOf(r.ticker)) : courseOf(r)?.c.restMean ?? null;
      return [...filtered].sort((a, b) => {
        const va = val(a) ?? miss, vb = val(b) ?? miss;
        return sortDir === "asc" ? va - vb : vb - va;
      });
    }
    const colDef = COLUMNS.find(c => c.key === sortCol);
    if (!colDef) return filtered;
    return [...filtered].sort((a, b) => {
      let va: number, vb: number;
      if (displayMode === "zscore") {
        va = a.zScores[colDef.key] ?? (sortDir === "asc" ? Infinity : -Infinity);
        vb = b.zScores[colDef.key] ?? (sortDir === "asc" ? Infinity : -Infinity);
      } else if (displayMode === "percentile") {
        va = a.percentiles[colDef.key] ?? (sortDir === "asc" ? Infinity : -Infinity);
        vb = b.percentiles[colDef.key] ?? (sortDir === "asc" ? Infinity : -Infinity);
      } else {
        const miss = sortDir === "asc" ? Infinity : -Infinity;
        va = (asOfOffset > 0 ? a.effValues[colDef.key] : a.values[colDef.metric]) ?? miss;
        vb = (asOfOffset > 0 ? b.effValues[colDef.key] : b.values[colDef.metric]) ?? miss;
      }
      return sortDir === "asc" ? va - vb : vb - va;
    });
  }, [filtered, sortCol, sortDir, displayMode, asOfOffset, courseOf, dirOf]);

  // Grouped
  const grouped = useMemo(() => {
    return groupByLevel(sorted, groupBy);
  }, [sorted, groupBy]);

  // Per-column breadth across the visible rows: share cheap (+z) vs rich (-z),
  // orientation-adjusted. Shown as a footer strip so you see which metrics/sectors
  // are stretched at a glance.
  const columnBreadth = useMemo(() => {
    const out: Record<string, { cheap: number; rich: number; n: number }> = {};
    for (const col of COLUMNS) {
      let cheap = 0, rich = 0, n = 0;
      for (const r of sorted) {
        const z = r.zScores[col.key];
        if (z === null || z === undefined) continue;
        const a = col.lowerIsGreen !== false ? -z : z; // + = cheap
        n++;
        if (a > 1) cheap++; else if (a < -1) rich++;
      }
      out[col.key] = { cheap, rich, n };
    }
    return out;
  }, [sorted]);

  // ── Pair Matrix: scoped tickers reuse the same scope pipeline as the table ──
  // Takes them in the order the table RENDERS (group by group when grouping is on). Sorts
  // on raw values so the leg set is independent of displayMode: that only changes how
  // values are shown, and routing it through `sorted` silently swapped the legs and
  // refetched their series when the user merely switched Z-Scores ↔ Percentiles.
  const tableTickers = useMemo(() => {
    const colDef = COLUMNS.find(c => c.key === sortCol);
    const base = colDef
      ? [...baseRows].sort((a, b) => {
          const miss = sortDir === "asc" ? Infinity : -Infinity;
          const va = a.values[colDef.metric] ?? miss;
          const vb = b.values[colDef.metric] ?? miss;
          return sortDir === "asc" ? va - vb : vb - va;
        })
      : baseRows;
    const g = groupByLevel(base, groupBy);
    const rows = g ? [...g.values()].flat() : base;
    return rows.map(r => r.ticker);
  }, [baseRows, sortCol, sortDir, groupBy]);

  // Every leg of the matrix. Workbook source keeps the table's order; Global takes
  // the group. Price-only names go by their listing, never a row id.
  const basketOutside = useBasketOutsiders(basketScope.members, allTickers, matrixScope.pool);
  // Basket members the workbook doesn't hold still join, narrowed like the table.
  const basketExtras = useMemo(() => {
    const kept = inSelection(basketOutside, matrixScope.selection);
    return matrixScope.source === "workbook" ? geo.filterByGeo(applyClassFilters(kept as any[], classFilters, search, new Set())) : kept;
  }, [basketOutside, matrixScope.selection, matrixScope.source, geo.filterByGeo, classFilters, search]);
  const matrixLegs = useMemo(() => {
    const keep = (m: ScopeRow) =>
      basketScope.inScope(m.ticker) || (!!m.fdsTicker && basketScope.inScope(m.fdsTicker))
      || matrixScope.manual.has(String(m.ticker).toUpperCase()) || (!!m.fdsTicker && matrixScope.manual.has(String(m.fdsTicker).toUpperCase()));
    const kept = matrixScope.rowsWithBasket(!!basketScope.members).filter(keep);
    const inScope = new Set(kept.filter((m) => m.inWorkbook).map((m) => m.ticker));
    const priced = [...kept.filter((m) => !m.inWorkbook), ...basketExtras].map((m) => ({ label: scopeLabel(m), inWorkbook: false }));
    if (matrixScope.source === "workbook") return [...tableTickers.filter((t) => inScope.has(t)).map((label) => ({ label, inWorkbook: true })), ...priced];
    return [...[...inScope].map((label) => ({ label, inWorkbook: true })), ...priced];
  }, [matrixScope.members, matrixScope.rowsWithBasket, matrixScope.manual, matrixScope.source, tableTickers, basketExtras, basketScope.members, basketScope.inScope]);
  // Small workbook sets keep the table and its old path, so their numbers can't move.
  const matrixGroupRun = matrixLegs.length > MATRIX_TABLE_NAMES || matrixLegs.some((l) => !l.inWorkbook) || matrixScope.source === "global";
  const matrixTickers = useMemo(() => (matrixGroupRun ? [] : matrixLegs.map((l) => l.label)), [matrixGroupRun, matrixLegs]);
  const matrixTickerKey = matrixTickers.join(",");

  // A group run waits for Run, and any change of legs or window asks for a new one.
  const matrixRunKey = JSON.stringify([matrixLegs.map((l) => l.label), trailingDays, matrixAsOf]);
  const [matrixRanKey, setMatrixRanKey] = useState("");
  const [matrixProgress, setMatrixProgress] = useState<RatioProgress | null>(null);
  const matrixRun = useQuery<RatioMatrixData>({
    queryKey: ["heatmap-group-matrix", matrixRanKey],
    enabled: viewMode === "matrix" && matrixGroupRun && matrixRanKey !== "" && matrixRanKey === matrixRunKey,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    structuralSharing: false,
    // Reading the signal lets React Query abort the run when Cancel clears the key.
    queryFn: async ({ signal }) => {
      setMatrixProgress(null);
      const given: RatioSeries[] = [];
      const book = matrixLegs.filter((l) => l.inWorkbook).map((l) => l.label);
      let next = 0;
      await Promise.all(Array.from({ length: 8 }, async () => {
        while (next < book.length && !signal.aborted) {
          const t = book[next++];
          try {
            const ohlc = await getOhlcData(t, { slim: true });
            const pts = ohlc.filter((p) => Number.isFinite(p.close));
            given.push({ label: t, times: pts.map((p) => p.time), closes: pts.map((p) => p.close), market: marketOf(t) });
          } catch { /* reported as missing below */ }
        }
      }));
      const ids = matrixLegs.filter((l) => !l.inWorkbook).map((l) => ({ id: l.label, label: l.label, market: marketOf(l.label) }));
      const out = await fetchRatioMatrix(ids, given, { trailingDays, asOf: matrixAsOf, end: matrixAsOfDate, onProgress: setMatrixProgress, signal });
      const got = new Set(given.map((g) => g.label));
      return { ...out, missing: [...out.missing, ...book.filter((t) => !got.has(t))] };
    },
  });
  const matrixGroupData = matrixGroupRun && matrixRanKey === matrixRunKey ? matrixRun.data : undefined;

  // Fetch per-ticker close series (bounded concurrency); only in matrix mode
  const { data: closeSeriesMap, isLoading: loadingMatrix } = useQuery({
    queryKey: ["heatmap-matrix-series", matrixTickerKey, trailingDays],
    enabled: viewMode === "matrix" && matrixTickers.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const map = new Map<string, { times: string[]; closes: number[] }>();
      const batchSize = 8;
      for (let i = 0; i < matrixTickers.length; i += batchSize) {
        const batch = matrixTickers.slice(i, i + batchSize);
        await Promise.all(batch.map(async (t) => {
          try {
            const ohlc = await getOhlcData(t, { slim: true }); // close only, per name
            const times: string[] = [];
            const closes: number[] = [];
            for (const p of ohlc) {
              if (Number.isFinite(p.close)) {
                times.push(p.time);
                closes.push(p.close);
              }
            }
            map.set(t, { times, closes });
          } catch {
            map.set(t, { times: [], closes: [] });
          }
        }));
      }
      return map;
    },
  });

  // Build the N×N ratio-dislocation matrix.
  // Cell (A,B) = z-score (or percentile) of the CURRENT price ratio closeA/closeB
  // vs that ratio's own trailing history within the trailingDays window.
  const matrixData = useMemo(() => {
    const usePct = displayMode === "percentile";
    // "Raw Values" shows the ratio itself (still tinted by z, as in metrics mode);
    // "No Color" drops the tint. Previously both silently fell through to the z branch.
    const useRaw = displayMode === "raw";
    const noColor = displayMode === "none";
    // A small group run reads as the same table.
    if (matrixGroupData && matrixGroupData.labels.length <= MATRIX_TABLE_NAMES) {
      const g = matrixGroupData;
      const N = g.labels.length;
      const rows = g.labels.map((a, i) => ({
        ticker: a,
        cells: g.labels.map((b, j) => {
          const key = `${a}-${b}`, k = i * N + j;
          if (i === j) return { key, a, b, diag: true, text: "", bg: "transparent", title: "" };
          const z = g.z[k], pct = g.pct[k], cur = g.ratio[k];
          if (cur !== cur) return { key, a, b, diag: false, text: "—", bg: "transparent", title: `${a}/${b}  insufficient overlap (n ${g.n[k]})` };
          const hasZ = z === z;
          let text = "—", bg = "transparent";
          if (usePct) { text = pct.toFixed(0) + "%"; bg = pctColor(pct, false); }
          else if (useRaw) { text = cur.toFixed(3); if (hasZ) bg = zColor(z, false); }
          else if (hasZ) { const zr = z.toFixed(1); text = Number(zr) === 0 ? "0.0" : (z >= 0 ? "+" : "") + zr; bg = zColor(z, false); }
          if (noColor) bg = "transparent";
          return { key, a, b, diag: false, text, bg, title: `${a}/${b}  ratio ${cur.toFixed(3)}  z ${hasZ ? z.toFixed(2) : "n/a"}  pctile ${pct.toFixed(0)}%  n ${g.n[k]}` };
        }),
      }));
      return { tickers: g.labels, rows, top: g.top.slice(0, 40).map((e) => ({ ...e, a: g.labels[e.a], b: g.labels[e.b] })) };
    }
    if (!closeSeriesMap || matrixGroupRun) return null;
    const tickers = matrixTickers;
    // date → close lookup per ticker (for inner-join by date)
    const dmap = new Map<string, Map<string, number>>();
    for (const t of tickers) {
      const s = closeSeriesMap.get(t);
      const m = new Map<string, number>();
      if (s) for (let i = 0; i < s.times.length; i++) m.set(s.times[i], s.closes[i]);
      dmap.set(t, m);
    }
    const flat: { a: string; b: string; z: number; pct: number | null; hl: number | null; cross: boolean }[] = [];
    const rows = tickers.map(a => {
      const sa = closeSeriesMap.get(a);
      const cells = tickers.map(b => {
        const key = `${a}-${b}`;
        if (a === b) {
          return { key, a, b, diag: true, text: "", bg: "transparent", title: "" };
        }
        const mb = dmap.get(b)!;
        const ratios: number[] = [];
        // Leg vintages differ across the universe, so a cell's "current" is the last
        // date BOTH legs trade on — surfaced in the tooltip so stale cells are visible.
        let lastJoined: string | undefined;
        if (sa) {
          for (let i = 0; i < sa.times.length; i++) {
            if (matrixAsOfDate && sa.times[i] > matrixAsOfDate) break;
            const ca = sa.closes[i];
            const cb = mb.get(sa.times[i]);
            if (cb !== undefined && cb !== 0 && Number.isFinite(ca) && Number.isFinite(cb)) {
              const r = ca / cb;
              if (Number.isFinite(r)) { ratios.push(r); lastJoined = sa.times[i]; }
            }
          }
        }
        const windowed = trailingDays > 0 ? ratios.slice(-trailingDays) : ratios;
        if (windowed.length < 20) {
          return {
            key, a, b, diag: false, text: "—", bg: "transparent",
            title: `${a}/${b}  insufficient overlap (n ${windowed.length})`,
          };
        }
        const current = windowed[windowed.length - 1];
        const z = historicalZScore(current, windowed);
        const pct = historicalPercentile(current, windowed);
        const cross = marketOf(a) !== marketOf(b);
        // Skip the half-life for cross-calendar pairs — a non-synchronous ratio makes
        // the AR(1) estimate meaningless (better to show "cal?" than a fake number).
        if (z !== null) flat.push({ a, b, z, pct, hl: cross ? null : meanReversionHalfLife(windowed), cross });
        let text = "—";
        let bg = "transparent";
        if (usePct) {
          if (pct !== null) { text = pct.toFixed(0) + "%"; bg = pctColor(pct, false); }
        } else if (useRaw) {
          text = current.toFixed(3);
          if (z !== null) bg = zColor(z, false);
        } else if (z !== null) {
          // -0.0 / +0.0 reads as a rendering artifact; show a plain 0.0 near zero.
          const zr = z.toFixed(1);
          text = Number(zr) === 0 ? "0.0" : (z >= 0 ? "+" : "") + zr;
          bg = zColor(z, false);
        }
        if (noColor) bg = "transparent";
        const asOf = lastJoined;
        const title =
          `${a}/${b}  ratio ${current.toFixed(3)}  z ${z !== null ? z.toFixed(2) : "n/a"}` +
          `  pctile ${pct !== null ? pct.toFixed(0) + "%" : "n/a"}  n ${windowed.length}` +
          (asOf ? `  as of ${asOf}` : "");
        return { key, a, b, diag: false, text, bg, title };
      });
      return { ticker: a, cells };
    });
    // Most-dislocated pairs (one row per unordered pair, highest |z| kept).
    const seen = new Set<string>();
    const top = flat
      .sort((x, y) => Math.abs(y.z) - Math.abs(x.z))
      .filter(e => { const k = [e.a, e.b].sort().join("/"); if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 40);
    return { tickers, rows, top };
  }, [closeSeriesMap, matrixTickers, trailingDays, displayMode, matrixAsOfDate, matrixGroupData, matrixGroupRun]);

  // Past table size the matrix is pixels. Colour follows the view's display mode.
  // Neutral middle = the theme background (matrixCellRgb; dark = the original scale).
  const matrixColorAt = useCallback((i: number, j: number): [number, number, number] => {
    const g = matrixGroupData;
    if (!g) return matrixEmptyRgb(theme);
    const k = i * g.labels.length + j;
    if (i === j || displayMode === "none") return matrixEmptyRgb(theme);
    const v = displayMode === "percentile" ? ((g.pct[k] - 50) / 50) * 3 : g.z[k];
    if (v !== v) return matrixEmptyRgb(theme);
    return matrixCellRgb(v / 3, theme);
  }, [matrixGroupData, displayMode, theme]);
  const matrixCellText = useCallback((i: number, j: number) => {
    const g = matrixGroupData;
    if (!g) return "";
    const k = i * g.labels.length + j;
    const a = g.labels[i], b = g.labels[j];
    if (i === j) return a;
    if (g.ratio[k] !== g.ratio[k]) return `${a}/${b}: too little overlap (${g.n[k]} bars)`;
    return `${a}/${b}: ratio ${g.ratio[k].toFixed(3)}, z ${g.z[k] === g.z[k] ? g.z[k].toFixed(2) : "n/a"}, pctile ${g.pct[k].toFixed(0)}%, ${g.n[k]} bars`;
  }, [matrixGroupData]);
  const [matrixFind, setMatrixFind] = useState("");
  const matrixFocus = useMemo(() => {
    const q = matrixFind.trim().toUpperCase();
    if (!matrixGroupData || !q) return null;
    const i = matrixGroupData.labels.findIndex((l) => l.toUpperCase().startsWith(q));
    return i >= 0 ? i : null;
  }, [matrixGroupData, matrixFind]);

  // A group run keeps no series on this thread, so a clicked pair fetches its two.
  const { data: matrixPairSeries } = useQuery({
    queryKey: ["heatmap-matrix-pair", matrixPair?.a, matrixPair?.b],
    enabled: !!matrixPair && matrixGroupRun,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const map = new Map<string, { times: string[]; closes: number[] }>();
      await Promise.all([matrixPair!.a, matrixPair!.b].map(async (t) => {
        const pts = (await getOhlcData(t, { slim: true })).filter((p) => Number.isFinite(p.close));
        map.set(t, { times: pts.map((p) => p.time), closes: pts.map((p) => p.close) });
      }));
      return map;
    },
  });

  // ── Pair Matrix detail: full joined ratio series + rolling z matching the
  // cell methodology EXACTLY (raw ratio, window = trailingDays INCLUDING the
  // current bar, population σ, min 20 obs — see historicalZScore) so the z
  // chart's last value equals the clicked cell. As-of replay truncates first.
  const matrixDetail = useMemo(() => {
    const seriesMap = matrixGroupRun ? matrixPairSeries : closeSeriesMap;
    if (!matrixPair || !seriesMap) return null;
    const { a, b } = matrixPair;
    const sa = seriesMap.get(a);
    const sb = seriesMap.get(b);
    if (!sa || !sb) return null;
    const mb = new Map<string, number>();
    for (let i = 0; i < sb.times.length; i++) mb.set(sb.times[i], sb.closes[i]);
    const times: string[] = [];
    const ratios: number[] = [];
    for (let i = 0; i < sa.times.length; i++) {
      if (matrixAsOfDate && sa.times[i] > matrixAsOfDate) break;
      const ca = sa.closes[i];
      const cb = mb.get(sa.times[i]);
      if (cb !== undefined && cb !== 0 && Number.isFinite(ca) && Number.isFinite(cb)) {
        const r = ca / cb;
        if (Number.isFinite(r)) { times.push(sa.times[i]); ratios.push(r); }
      }
    }
    const t = times, r = ratios;
    if (r.length < 20) return { a, b, ratioSeries: [], zSeries: [], lastZ: null as number | null, current: null as number | null };
    const ratioSeries = t.map((time, i) => ({ time, value: r[i] }));
    const win = trailingDays > 0 ? trailingDays : r.length;
    const pre = new Float64Array(r.length + 1);
    const pre2 = new Float64Array(r.length + 1);
    for (let i = 0; i < r.length; i++) {
      pre[i + 1] = pre[i] + r[i];
      pre2[i + 1] = pre2[i] + r[i] * r[i];
    }
    const zSeries = t.map((time, i) => {
      const s = Math.max(0, i - win + 1);
      const cnt = i - s + 1;
      if (cnt < 20) return { time, value: null as number | null };
      const mean = (pre[i + 1] - pre[s]) / cnt;
      const std = Math.sqrt(Math.max(0, (pre2[i + 1] - pre2[s]) / cnt - mean * mean));
      if (std < 1e-9) return { time, value: null as number | null };
      return { time, value: (r[i] - mean) / std };
    });
    let lastZ: number | null = null;
    for (let i = zSeries.length - 1; i >= 0; i--) {
      if (zSeries[i].value != null) { lastZ = zSeries[i].value; break; }
    }
    return { a, b, ratioSeries, zSeries, lastZ, current: r[r.length - 1] };
  }, [matrixPair, closeSeriesMap, matrixPairSeries, matrixGroupRun, trailingDays, matrixAsOfDate]);

  const toggleSort = useCallback((key: string) => {
    if (sortCol === key) {
      setSortDir(d => d === "asc" ? "desc" : "asc");
    } else {
      setSortCol(key);
      // Chart says opens Up-first (highest score); every other column low-first.
      setSortDir(key === "chart" ? "desc" : "asc");
    }
  }, [sortCol]);

  // Apply custom days from text input
  const applyCustomDays = useCallback(() => {
    const parsed = parseInt(customDaysInput);
    if (!isNaN(parsed) && parsed >= 5 && parsed <= 5000) {
      setTrailingDays(parsed);
      setCustomDaysInput("");
    }
  }, [customDaysInput]);

  // Drill-through to the Charts tab for a name+metric (same hand-off Re-Rate/SI use).
  const openInCharts = useCallback((ticker: string, metric: string) => {
    sendRerateToCharts(ticker, metric, trailingDays, "Heatmap");
  }, [trailingDays]);

  // CSV export — the metrics table, or the pair-matrix grid when in matrix mode.
  const exportCSV = useCallback(() => {
    const dl = (csv: string, name: string) => {
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      const a = document.createElement("a");
      a.href = url; a.download = name; a.click();
      URL.revokeObjectURL(url);
    };
    const today = new Date().toISOString().slice(0, 10);
    if (viewMode === "matrix" && matrixGroupRun) {
      const g = matrixGroupData;
      if (!g) return;
      const N = g.labels.length;
      const pick = displayMode === "percentile" ? g.pct : displayMode === "raw" ? g.ratio : g.z;
      const lines = g.labels.map((a, i) => [a, ...g.labels.map((_, j) => { const v = pick[i * N + j]; return i === j || v !== v ? "" : v.toFixed(3); })].join(","));
      dl([["A\\B", ...g.labels].join(","), ...lines].join("\n"), `relval_matrix_${displayMode}_${today}.csv`);
      return;
    }
    if (viewMode === "matrix" && matrixData) {
      const header = ["A\\B", ...matrixData.tickers].join(",");
      const lines = matrixData.rows.map(row =>
        [row.ticker, ...row.cells.map(c => (c.diag ? "" : (c.text ?? "").replace(/,/g, "")))].join(","));
      dl([header, ...lines].join("\n"), `relval_matrix_${displayMode}_${today}.csv`);
      return;
    }
    const groupLabel = groupBy !== "none" ? visibleLevelsOf(GROUP_LEVELS, "value", () => true).find(g => g.value === groupBy)?.label || "Group" : "Subindustry";
    const refLabel = reference === "peers" ? "Peers" : `${trailingDays}d Hist`;
    const modeLabel = displayMode === "zscore" ? ` (Z vs ${refLabel})` : displayMode === "percentile" ? ` (Pctile vs ${refLabel})` : "";
    const asOfCols = asOfCsvCols(asOfData, COLUMNS.map((c) => c.metric), asOfDate);
    const header = ["Ticker", "Name", groupLabel, "Conviction", "Course window", "Course side", "Course against", "Course finished", "Course of", "Course rest %", "chart_says", ...COLUMNS.map(c => c.label + modeLabel), ...asOfCols.headers].join(",");
    const lines = sorted.map(r => {
      const groupVal = groupBy !== "none" ? ((r as any)[groupBy] || "Other") : r.subindustry;
      const vals = COLUMNS.map(c => {
        if (displayMode === "zscore") {
          const z = r.zScores[c.key];
          return z !== null && z !== undefined ? z.toFixed(2) : "";
        } else if (displayMode === "percentile") {
          const p = r.percentiles[c.key];
          return p !== null && p !== undefined ? p.toFixed(1) : "";
        }
        const v = asOfOffset > 0 ? r.effValues[c.key] : r.values[c.metric];
        // Plain fixed-decimals (no separators / "%") so the CSV stays numeric.
        return v !== null && v !== undefined ? v.toFixed(metricDecimals(c.metric)) : "";
      });
      return [r.ticker, `"${r.name}"`, `"${groupVal}"`, r.conviction != null ? r.conviction.toFixed(2) : "", ...(() => { const lc = courseOf(r); return lc ? [`"${lc.label}"`, lc.bull ? "bull" : "bear", lc.c.against ? 1 : 0, lc.c.against ? lc.c.recovered : lc.c.held, lc.c.against ? lc.c.nAgainst : lc.c.nOnTrack, lc.c.restMean == null ? "" : lc.c.restMean.toFixed(4)] : ["", "", "", "", "", ""]; })(), `"${directionCsv(dirOf(r.ticker))}"`, ...vals, ...asOfCols.row(r.ticker)].join(",");
    });
    dl([header, ...lines].join("\n"), `relval_${displayMode}_${reference}${asOfOffset > 0 ? `_asof-${asOfOffset}d` : ""}_${today}.csv`);
  }, [sorted, displayMode, reference, groupBy, trailingDays, viewMode, matrixData, matrixGroupData, matrixGroupRun, asOfOffset, asOfDate, asOfData, dirOf]);

  // ── Render helpers ──
  const SortIcon = ({ colKey }: { colKey: string }) => {
    if (sortCol !== colKey) return <ArrowUpDown className="w-2.5 h-2.5 opacity-30" />;
    return sortDir === "asc"
      ? <ArrowUp className="w-2.5 h-2.5 text-primary" />
      : <ArrowDown className="w-2.5 h-2.5 text-primary" />;
  };

  // Determine cell background color based on display mode
  const getCellBg = (r: HeatmapRow, col: ColDef): string => {
    if (displayMode === "none") return "transparent";
    const lowerGreen = col.lowerIsGreen !== false;
    if (displayMode === "percentile") {
      return pctColor(r.percentiles[col.key], lowerGreen);
    }
    // For "raw" and "zscore": color by z-score
    return zColor(r.zScores[col.key], lowerGreen);
  };

  const renderRow = (r: HeatmapRow) => (
    <tr key={r.ticker} className="hover:bg-accent/30 transition-colors" data-testid={`heatmap-row-${r.ticker}`} data-conv={r.conviction ?? ""}>
      <td className={`px-2 py-1 font-mono font-bold text-[11px] whitespace-nowrap sticky left-0 bg-background z-10 ${manualTickers.has(r.ticker) ? "text-amber-300 border-l-2 border-amber-400/70" : "text-primary"}`}>
        {manualTickers.has(r.ticker) ? "★ " : ""}{r.ticker}
        {asOfOffset === 0 && <ValuationRowMark ticker={r.ticker} metrics={builtinMetricKeys} />}
        <OpenInChartsButton ticker={r.ticker} source="Heatmap" className="ml-1" testId={`heatmap-open-charts-${r.ticker}`} />
      </td>
      <td className="px-2 py-1 text-[10px] text-muted-foreground truncate max-w-[140px] sticky left-[60px] bg-background z-10">
        {r.name}
      </td>
      <td className="px-2 py-1 text-[10px] text-muted-foreground whitespace-nowrap sticky left-[200px] bg-background z-10">
        {groupBy === "subindustry" || groupBy === "none" ? shortSubindustry(r.subindustry) : (r as any)[groupBy] || "Other"}
      </td>
      <td
        className="px-2 py-1 text-right font-mono text-[11px] tabular-nums whitespace-nowrap sticky left-[300px] z-10 border-r border-border/40"
        style={{ backgroundColor: r.conviction != null ? zColor(r.conviction, false) : "transparent" }}
        title={`Conviction: mean cheap-z across valuation metrics (+ = cheap on everything, ${reference === "peers" ? (peerScope === "universe" ? "vs universe" : "vs group") : "vs history"})`}
      >
        {r.conviction != null ? (r.conviction >= 0 ? "+" : "") + fixedNoNegZero(r.conviction, 2) : "—"}
      </td>
      {(() => {
        const lc = courseOf(r);
        return (<>
          <td className="px-2 py-1 text-right text-[11px] whitespace-nowrap" data-testid={`heatmap-course-${r.ticker}`}
            title={lc ? `Live ${lc.bull ? "bullish" : "bearish"} window ${lc.label} (t ${lc.t.toFixed(2)})` : asOfOffset > 0 ? "Blank on an as-of date — “Seasonal: on track?” reads today's live window" : "No live seasonal window with a reading on the side conviction favours"}>
            {lc ? <CourseBadge course={lc.c} bull={lc.bull} compact /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}
          </td>
          <td className="px-2 py-1 text-right text-[11px] whitespace-nowrap border-r border-border/40" data-testid={`heatmap-rest-${r.ticker}`}>
            {lc ? <CourseRest course={lc.c} bull={lc.bull} /> : <span className="text-muted-foreground dark:text-muted-foreground/85">—</span>}
          </td>
        </>);
      })()}
      <td className="px-2 py-1 text-left text-[11px] whitespace-nowrap border-r border-border/40">
        <DirectionBadge cell={dirOf(r.ticker)} testId={`heatmap-chart-says-${r.ticker}`} />
      </td>
      {COLUMNS.map(col => {
        const v = asOfOffset > 0 ? r.effValues[col.key] : r.values[col.metric];
        const bg = getCellBg(r, col);
        let cellText: string;
        if (displayMode === "zscore") {
          const zVal = r.zScores[col.key];
          cellText = zVal !== null && zVal !== undefined ? zVal.toFixed(2) : "—";
        } else if (displayMode === "percentile") {
          const pct = r.percentiles[col.key];
          cellText = pct !== null && pct !== undefined ? pct.toFixed(0) + "%" : "—";
        } else {
          cellText = fmtVal(v, col);
        }
        // Tooltip: show all three representations
        const rawStr = fmtVal(v, col);
        const zVal = r.zScores[col.key];
        const pVal = r.percentiles[col.key];
        const parts: string[] = [];
        if (displayMode !== "raw") parts.push(`Raw: ${rawStr}`);
        if (displayMode !== "zscore" && zVal !== null && zVal !== undefined) parts.push(`Z: ${zVal.toFixed(2)}`);
        if (displayMode !== "percentile" && pVal !== null && pVal !== undefined) parts.push(`Pctile: ${pVal.toFixed(0)}%`);
        const tooltip = parts.join(" | ");
        return (
          <td
            key={col.key}
            className="px-2 py-1 text-right font-mono text-[11px] tabular-nums whitespace-nowrap cursor-pointer"
            style={{ backgroundColor: bg }}
            title={[`${tooltip}${tooltip ? " · " : ""}click → Charts`, asOfOffset === 0 && valuationTitle(asOfData, r.ticker, col.metric)].filter(Boolean).join("\n")}
            onClick={() => openInCharts(r.ticker, col.metric)}
          >
            {cellText}
            {displayMode === "raw" && v != null && (
              <PeriodChip
                period={periodLabelFor(fundPeriods, col.metric, null, asOfDate, r.ticker)}
                className="ml-1"
                testId={`heatmap-period-${r.ticker}-${col.key}`}
              />
            )}
          </td>
        );
      })}
    </tr>
  );

  // Footer breadth strip: per column, a mini cheap(green)/rich(red) bar over the
  // visible rows, so you can read which metrics are stretched at a glance.
  const renderBreadthFooter = () => (
    <tr className="bg-card/70">
      <td colSpan={3} className="px-2 py-1 text-[9px] uppercase tracking-wider text-muted-foreground sticky left-0 bg-card z-10">
        Breadth (cheap / rich)
      </td>
      <td className="sticky left-[300px] bg-card z-10 border-r border-border/40" />
      <td colSpan={2} className="border-r border-border/40" />
      <td className="border-r border-border/40" />
      {COLUMNS.map(col => {
        const b = columnBreadth[col.key];
        const cheapPct = b && b.n ? (b.cheap / b.n) * 100 : 0;
        const richPct = b && b.n ? (b.rich / b.n) * 100 : 0;
        return (
          <td key={col.key} className="px-1 py-1 align-middle" title={`${col.label}: ${b?.cheap ?? 0} cheap / ${b?.rich ?? 0} rich of ${b?.n ?? 0}`}>
            <div className="flex h-2 w-full min-w-[36px] rounded-sm overflow-hidden bg-muted/20">
              <div style={{ width: `${cheapPct}%` }} className="bg-emerald-500/70" />
              <div className="flex-1" />
              <div style={{ width: `${richPct}%` }} className="bg-red-500/70" />
            </div>
          </td>
        );
      })}
    </tr>
  );

  const renderGroupHeader = (label: string, count: number) => (
    <tr key={`header-${label}`} className="bg-card/50 cursor-pointer select-none hover:bg-card/80"
      onClick={() => grpCollapse.toggle(label)} data-testid={`heatmap-grouprow-${label}`}>
      <td colSpan={7 + COLUMNS.length} className="px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        <span className="inline-block w-3">{grpCollapse.isCollapsed(label) ? "▸" : "▾"}</span>
        {label} <span className="font-normal ml-1 opacity-60">({count})</span>
      </td>
    </tr>
  );

  // Is the current trailing days one of the presets?
  const isPreset = LOOKBACK_PRESETS.some(p => p.days === trailingDays);

  // Build legend text
  const refLabel = reference === "peers"
    ? (groupBy !== "none" ? visibleLevelsOf(GROUP_LEVELS, "value", () => true).find(g => g.value === groupBy)?.label : "Subindustry") + " Peers"
    : `Own ${trailingDays}d History`;
  const displayLabel = displayMode === "zscore" ? "Z-Score" : displayMode === "percentile" ? "Percentile" : displayMode === "raw" ? "Raw (colored by Z-Score)" : "";

  return (
    <div className="flex flex-col h-full" data-testid="heatmap-page">
      {/* Toolbar */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border bg-card flex-shrink-0 flex-wrap">
        <Grid3X3 className="w-3.5 h-3.5 text-muted-foreground" />
        <span className="text-xs font-bold text-foreground mr-2">Relative Value</span>
        <PagePresets
          storageKey="reit-viz:heatmap:presets"
          label="Templates"
          testIdPrefix="heatmap-presets"
          capture={serializeHeatmap}
          // a template / preset column whose metric no loaded name backs is dropped (a new universe or no fundamentals yet)
          apply={(cfg) => { if (cfg) restoreHeatmap({ ...cfg, extraCols: Array.isArray(cfg.extraCols) ? cfg.extraCols.filter((c: any) => c && !isMetricUnavailable(c.metric)) : cfg.extraCols }); }}
          builtins={[REPORTED_KPI_TEMPLATE]}
          universe={() => scopeRows.map((r) => r.ticker)}
          pin={universePin}
        />

        {/* View mode: metrics table vs pairwise ratio-dislocation matrix */}
        <Select value={viewMode} onValueChange={v => setViewMode(v as ViewMode)}>
          <SelectTrigger className="h-6 text-[11px] w-[120px]" data-testid="heatmap-view-mode">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="metrics">Metrics</SelectItem>
            <SelectItem value="matrix">Pair Matrix</SelectItem>
          </SelectContent>
        </Select>

        {/* A Global matrix takes its legs from the group control, so the table's own filters would do nothing here. */}
        {!(viewMode === "matrix" && matrixScope.source === "global") && (<>
        <div className="mx-1 w-px h-4 bg-border" />

        <ClassificationFilters
          filters={classFilters}
          onFiltersChange={setClassFilters}
          search={search}
          onSearchChange={setSearch}
          manualTickers={manualTickers}
          onManualTickersChange={setManualTickers}
          filteredCount={sorted.length}
          totalCount={enrichedRows.length}
          testIdPrefix="heatmap"
          extraFilters={geo.geoFilterUI}
        />

        <BasketScopeSelect scope={basketScope} className="h-6 text-[11px] w-auto min-w-[130px]" />
        </>)}
        {viewMode === "matrix" ? <BasketPriceOnlyNote scope={basketScope} count={basketExtras.length} /> : <BasketLeftOutNote scope={basketScope} />}

        <div className="mx-1 w-px h-4 bg-border" />

        {/* Reference: what to compare against */}
        <Select value={reference} onValueChange={v => setReference(v as Reference)}>
          <SelectTrigger className="h-6 text-[11px] w-[120px]" data-testid="heatmap-reference">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="peers">vs Peers</SelectItem>
            <SelectItem value="history">vs History</SelectItem>
          </SelectContent>
        </Select>

        {/* Peer scope: within the classification group, or vs the whole universe */}
        {reference === "peers" && (
          <div className="flex rounded border border-border overflow-hidden">
            {([["group", "Group"], ["universe", "Universe"]] as const).map(([s, label]) => (
              <button
                key={s}
                onClick={() => setPeerScope(s)}
                className={`h-6 px-2 text-[11px] ${peerScope === s ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
                data-testid={`heatmap-peerscope-${s}`}
                title={s === "universe" ? "z vs the whole universe" : "z vs each name's classification group"}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Dislocation filter: only show names with a strong single-metric signal */}
        <div className="flex items-center gap-1" title="Hide names whose strongest |z| is below this">
          <span className="text-[10px] text-muted-foreground">|z|≥</span>
          <div className="flex rounded border border-border overflow-hidden">
            {[0, 1, 1.5, 2].map(v => (
              <button
                key={v}
                onClick={() => setMinZ(v)}
                className={`h-6 px-1.5 text-[11px] ${minZ === v ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground"}`}
                data-testid={`heatmap-minz-${v}`}
              >
                {v === 0 ? "off" : v}
              </button>
            ))}
          </div>
        </div>

        {/* As-of scrubber: replay the grid N trading days back */}
        <div className="flex items-center gap-1" title="Replay the grid as of N trading days ago (0 = today). Bounded by the lookback window's history.">
          <span className="text-[10px] text-muted-foreground">As-of</span>
          <input
            type="range" min={0} max={Math.max(0, trailingDays)} step={5}
            value={Math.min(asOfOffset, Math.max(0, trailingDays))}
            onChange={e => setAsOfOffset(Number(e.target.value))}
            className="w-24" data-testid="heatmap-asof"
          />
          <span className={`text-[10px] tabular-nums w-12 ${asOfOffset > 0 ? "text-amber-300" : "text-muted-foreground"}`}>
            {asOfOffset === 0 ? "today" : `−${asOfOffset}d`}
          </span>
          {asOfOffset > 0 && (
            <button onClick={() => setAsOfOffset(0)} className="text-[11px] text-muted-foreground hover:text-foreground" title="Back to today">×</button>
          )}
        </div>

        {/* Display: what to show and how to color */}
        <Select value={displayMode} onValueChange={v => setDisplayMode(v as DisplayMode)}>
          <SelectTrigger className="h-6 text-[11px] w-[120px]" data-testid="heatmap-display-mode">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="raw">Raw Values</SelectItem>
            <SelectItem value="zscore">Z-Scores</SelectItem>
            <SelectItem value="percentile">Percentiles</SelectItem>
            <SelectItem value="none">No Color</SelectItem>
          </SelectContent>
        </Select>

        <div className="mx-1 w-px h-4 bg-border" />

        {/* Lookback presets + custom input — the window only feeds the "vs History"
            reference and the pair matrix; with "vs Peers" on the metrics view it does
            nothing, so it's greyed out (clickable buttons that changed nothing). */}
        <div
          className={`flex items-center gap-0.5 ${reference === "peers" && viewMode === "metrics" ? "opacity-40" : ""}`}
          title={reference === "peers" && viewMode === "metrics" ? "Lookback applies to the \"vs History\" reference and the pair matrix — not to vs Peers" : undefined}
        >
          {LOOKBACK_PRESETS.map(p => (
            <Button
              key={p.days}
              variant={trailingDays === p.days ? "default" : "outline"}
              size="sm"
              className="h-6 px-2 text-[10px]"
              disabled={reference === "peers" && viewMode === "metrics"}
              onClick={() => setTrailingDays(p.days)}
            >
              {p.label}
            </Button>
          ))}
          <div className="flex items-center gap-0.5 ml-1">
            <Input
              type="number"
              placeholder="Days"
              value={customDaysInput}
              onChange={e => setCustomDaysInput(e.target.value)}
              onKeyDown={e => e.key === "Enter" && applyCustomDays()}
              className="h-6 w-[60px] text-[10px] px-1.5"
              min={5}
              max={5000}
              disabled={reference === "peers" && viewMode === "metrics"}
            />
            {customDaysInput && (
              <Button variant="outline" size="sm" className="h-6 px-1.5 text-[10px]" onClick={applyCustomDays}>
                Go
              </Button>
            )}
          </div>
          {!isPreset && (
            <span className="text-[10px] text-muted-foreground ml-1">{trailingDays}d</span>
          )}
        </div>

        <div className="mx-1 w-px h-4 bg-border" />

        {/* Group by */}
        <Select value={groupBy} onValueChange={v => setGroupBy(v as GroupLevel)}>
          <SelectTrigger className="h-6 text-[11px] w-auto min-w-[155px]" data-testid="heatmap-group-select">
            <SelectValue placeholder="Group by" />
          </SelectTrigger>
          <SelectContent>
            {visibleLevelsOf(GROUP_LEVELS, "value").map(g => (
              <SelectItem key={g.value} value={g.value}>{g.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        {viewMode === "metrics" && grouped && grouped.size > 0 && (
          <Button variant="outline" size="sm" className="h-6 text-[11px]"
            onClick={() => grpCollapse.toggleAll([...grouped.keys()])} data-testid="heatmap-collapse-all">
            {grpCollapse.allCollapsed([...grouped.keys()]) ? "Expand all" : "Collapse all"}
          </Button>
        )}

        {viewMode === "metrics" && (
          <MetricPicker
            mode="add"
            onAdd={addExtraCol}
            exclude={builtinMetricKeys}
            testId="heatmap-add-col"
            placeholder="Add column…"
            title="Add any metric as a column — parsed fundamentals included"
            triggerClassName="h-6 text-[11px] w-[150px]"
          />
        )}
        {viewMode === "metrics" && <ValuationAsOfChip metrics={builtinMetricKeys} tickers={scopeRows.map((r) => r.ticker)} asOf={asOfDate} testId="heatmap-asof-chip" />}

        <div className="flex-1" />

        <Button variant="outline" size="sm" className="h-6 gap-1 text-[11px]" onClick={exportCSV} data-testid="heatmap-export">
          <Download className="w-3 h-3" />
          CSV
        </Button>
      </div>

      {universePin.state && viewMode === "metrics" && (
        <div className="px-3 pt-1.5 flex-shrink-0">
          <UniversePinBanner pin={universePin} liveTickers={liveScopeTickers} available={poolTickers} testIdPrefix="heatmap-pin" />
        </div>
      )}

      {/* As-of replay banner */}
      {asOfOffset > 0 && (
        <div className="px-3 py-1 text-[10px] text-amber-300 bg-amber-500/10 border-b border-amber-500/20 flex-shrink-0" data-testid="heatmap-asof-banner">
          Replaying {asOfDate ? <>the close of <b>{asOfDate}</b> ({asOfOffset} trading days ago)</> : `${asOfOffset} trading days ago`} — values, z-scores{viewMode === "matrix" ? " and ratios" : ""} reflect that point in time.
          <button onClick={() => setAsOfOffset(0)} className="underline ml-1">back to today</button>
        </div>
      )}

      {/* Matrix legend + convention */}
      {viewMode === "matrix" && (
        <div className="flex items-center gap-3 px-3 py-1 border-b border-border/30 bg-card/30 flex-shrink-0 flex-wrap">
          <span className="text-[9px] text-muted-foreground uppercase tracking-wider">
            Pair ratio A/B{" "}
            {displayMode === "percentile" ? "percentile" : displayMode === "raw" ? "value" : "z-score"} vs own{" "}
            {trailingDays}d history
          </span>
          <div className="flex items-center gap-0.5">
            <div className="w-5 h-3 rounded-sm" style={{ backgroundColor: "rgba(239, 68, 68, 0.4)" }} />
            <div className="w-5 h-3 rounded-sm" style={{ backgroundColor: "rgba(239, 68, 68, 0.2)" }} />
            <div className="w-5 h-3 rounded-sm border border-border/30" style={{ backgroundColor: "transparent" }} />
            <div className="w-5 h-3 rounded-sm" style={{ backgroundColor: "rgba(34, 197, 94, 0.2)" }} />
            <div className="w-5 h-3 rounded-sm" style={{ backgroundColor: "rgba(34, 197, 94, 0.4)" }} />
          </div>
          <span className="text-[9px] text-red-400">Ratio low (A cheap / B rich)</span>
          <span className="text-[9px] text-muted-foreground">→</span>
          <span className="text-[9px] text-green-400">Ratio high (A rich / B cheap)</span>
          {loadingMatrix && <span className="text-[9px] text-yellow-400 ml-2">Loading price series…</span>}
        </div>
      )}

      {/* Pair Matrix legs: source, classification levels, geography, typed names */}
      {viewMode === "matrix" && (
        <div className="flex items-start gap-3 px-3 py-1.5 border-b border-border/30 bg-card/20 flex-shrink-0" data-testid="heatmap-matrix-scope">
          <div className="flex-1 min-w-0"><GroupScopeControl scope={matrixScope} pairs dailySessions={false} /></div>
          {matrixGroupRun && (
            <GroupRunButton
              count={matrixLegs.length}
              running={matrixRun.isFetching}
              ran={!!matrixGroupData}
              onRun={() => setMatrixRanKey(matrixRunKey)}
              onCancel={() => setMatrixRanKey("")}
              testId="heatmap-matrix-run"
            />
          )}
        </div>
      )}

      {/* Color legend */}
      {viewMode === "metrics" && displayMode !== "none" && (
        <div className="flex items-center gap-3 px-3 py-1 border-b border-border/30 bg-card/30 flex-shrink-0">
          <span className="text-[9px] text-muted-foreground uppercase tracking-wider">
            {displayLabel} vs {refLabel}
          </span>
          <div className="flex items-center gap-0.5">
            <div className="w-5 h-3 rounded-sm" style={{ backgroundColor: "rgba(239, 68, 68, 0.4)" }} />
            <div className="w-5 h-3 rounded-sm" style={{ backgroundColor: "rgba(239, 68, 68, 0.2)" }} />
            <div className="w-5 h-3 rounded-sm border border-border/30" style={{ backgroundColor: "transparent" }} />
            <div className="w-5 h-3 rounded-sm" style={{ backgroundColor: "rgba(34, 197, 94, 0.2)" }} />
            <div className="w-5 h-3 rounded-sm" style={{ backgroundColor: "rgba(34, 197, 94, 0.4)" }} />
          </div>
          <span className="text-[9px] text-red-400">Expensive</span>
          <span className="text-[9px] text-muted-foreground">→</span>
          <span className="text-[9px] text-green-400">Cheap</span>
          {loadingTrailing && reference === "history" && (
            <span className="text-[9px] text-yellow-400 ml-2">Loading trailing data...</span>
          )}
        </div>
      )}

      {/* Pair Matrix */}
      {viewMode === "matrix" && (
        <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 overflow-auto" data-testid="heatmap-matrix">
          {matrixGroupRun && (matrixRun.isFetching || !matrixGroupData || matrixRun.error) ? (
            <div className="flex items-center justify-center h-full text-muted-foreground text-sm gap-2 p-6 text-center" data-testid="heatmap-matrix-idle">
              {matrixRun.error ? (
                <span className="text-rose-400">This run couldn't finish: {(matrixRun.error as Error).message}. Narrow the group or set a Top N.</span>
              ) : matrixRun.isFetching ? (
                <>
                  <div className="w-4 h-4 border-2 border-muted-foreground border-t-transparent rounded-full animate-spin" />
                  {matrixProgress?.phase === "compute" ? "Building ratios" : "Loading prices"} for {matrixLegs.length.toLocaleString()} names…{matrixProgress?.total ? ` ${Math.round((matrixProgress.done / matrixProgress.total) * 100)}%` : ""}
                </>
              ) : matrixLegs.length < 2 ? "Need at least 2 names in scope." : `Press Run for these ${matrixLegs.length.toLocaleString()} names.`}
            </div>
          ) : matrixGroupRun && matrixGroupData && matrixGroupData.labels.length > MATRIX_TABLE_NAMES ? (
            <div className="p-3 max-w-[720px] space-y-1" data-testid="heatmap-matrix-canvas-wrap">
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span className="font-semibold text-foreground" data-testid="heatmap-matrix-size">{matrixGroupData.labels.length.toLocaleString()}×{matrixGroupData.labels.length.toLocaleString()} ratios</span>
                <MatrixFind value={matrixFind} onChange={setMatrixFind} testId="heatmap-matrix-find" />
                {matrixFind && matrixFocus == null && <span className="text-[10px]">Not in this run</span>}
              </div>
              <CanvasMatrix
                size={matrixGroupData.labels.length}
                colorAt={matrixColorAt}
                textAt={matrixCellText}
                onCell={(i, j) => setMatrixPair({ a: matrixGroupData.labels[i], b: matrixGroupData.labels[j] })}
                focus={matrixFocus}
                testId="heatmap-matrix-canvas"
              />
            </div>
          ) : !matrixGroupRun && matrixTickers.length === 0 ? (
            <div className="flex items-center justify-center h-full text-muted-foreground text-sm gap-2">
              {loadingSnapshot ? (
                <>
                  {/* Restoring straight into matrix mode: the scope isn't empty yet, it's unloaded. */}
                  <div className="w-4 h-4 border-2 border-muted-foreground border-t-transparent rounded-full animate-spin" />
                  Loading…
                </>
              ) : (
                "No tickers in scope."
              )}
            </div>
          ) : (!matrixGroupRun && loadingMatrix) || !matrixData ? (
            <div className="flex items-center justify-center h-full text-muted-foreground text-sm gap-2">
              <div className="w-4 h-4 border-2 border-muted-foreground border-t-transparent rounded-full animate-spin" />
              Loading price series…
            </div>
          ) : (
            <table className="border-collapse text-[10px]">
              <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                <tr>
                  <th className="px-1.5 py-1 text-[10px] font-semibold text-muted-foreground sticky left-0 top-0 z-30 bg-card">
                    <Hinted id="heatmap-matrix-corner" hint={{ does: "Each cell = row ticker ÷ column ticker (the price ratio), shown as the ratio's z-score, percentile or raw value per the Display setting.", read: "Click a cell to open that pair's detail." }} span><span>Row ÷ column</span></Hinted>
                  </th>
                  {matrixData.tickers.map(b => (
                    <th key={b} className="px-1 py-1 font-mono font-bold text-primary text-[10px] bg-card text-center">
                      {b}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrixData.rows.map(row => (
                  <tr key={row.ticker} className="hover:bg-accent/20" data-testid={`heatmap-matrix-row-${row.ticker}`}>
                    <td className="px-1.5 py-1 font-mono font-bold text-primary text-[10px] whitespace-nowrap sticky left-0 z-10 bg-background">
                      {row.ticker}
                      <OpenInChartsButton ticker={row.ticker} source="Heatmap · Pair matrix" className="ml-1" testId={`heatmap-matrix-open-charts-${row.ticker}`} />
                    </td>
                    {row.cells.map(cell => (
                      <td
                        key={cell.key}
                        data-testid={`heatmap-matrix-cell-${cell.a}-${cell.b}`}
                        className={`px-1 py-1 text-right font-mono tabular-nums whitespace-nowrap ${cell.diag ? "bg-muted/20" : "cursor-pointer hover:ring-1 hover:ring-inset hover:ring-primary/60"}`}
                        style={{ backgroundColor: cell.bg }}
                        title={cell.title ? `${cell.title}\nClick: in-page ratio + z detail (indicators); "Open in Pairs" from there for the deep-dive` : cell.title}
                        onClick={cell.diag ? undefined : () => setMatrixPair({ a: cell.a, b: cell.b })}
                      >
                        {cell.text}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {matrixGroupData && (
          <div className="w-[280px] border-l border-border/40 bg-card/20 flex-shrink-0 flex flex-col p-1 min-h-0" data-testid="heatmap-matrix-top">
            <div className="px-1 py-0.5 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Most dislocated pairs · z / half-life</span>
              <button
                onClick={() => setHideXcal(v => !v)}
                className={`text-[9px] px-1 py-0.5 rounded ${hideXcal ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                data-testid="heatmap-hide-xcal"
                title="Hide cross-calendar (mixed US/UK/… market) pairs, whose half-life is unreliable"
              >
                {hideXcal ? "x-cal hidden" : "hide x-cal"}
              </button>
            </div>
            <VirtualRows
              items={matrixGroupData.top.filter(e => !hideXcal || !e.cross)}
              rowHeight={20}
              height={560}
              testId="heatmap-matrix-top-list"
              renderRow={(e) => (
                <div
                  onClick={() => setMatrixPair({ a: matrixGroupData.labels[e.a], b: matrixGroupData.labels[e.b] })}
                  className="flex items-center gap-1.5 px-1 h-full rounded cursor-pointer hover:bg-accent/30 text-[11px] font-mono"
                  title={`Open detail · ratio z ${e.z.toFixed(2)}${e.cross ? " · cross-calendar pair, half-life unreliable" : ""}`}
                >
                  <span className={`truncate flex-1 ${e.cross ? "text-amber-300 dark:text-amber-300/80" : "text-foreground/85"}`}>{matrixGroupData.labels[e.a]}/{matrixGroupData.labels[e.b]}{e.cross ? "†" : ""}</span>
                  <span className={`tabular-nums w-9 text-right ${e.z >= 0 ? "text-emerald-400" : "text-red-400"}`}>{e.z >= 0 ? "+" : ""}{e.z.toFixed(1)}</span>
                  <span className="tabular-nums w-10 text-right text-[10px] text-foreground dark:text-foreground/60">{e.cross ? "cal?" : e.hl != null ? `${Math.round(e.hl)}d` : "∞"}</span>
                </div>
              )}
            />
            <div className="px-1 pt-1 text-[9px] text-muted-foreground space-y-0.5" data-testid="heatmap-matrix-report">
              <div>† cross-calendar. Top {matrixGroupData.top.length} pairs. Local-currency closes.</div>
              {matrixGroupData.missing.length > 0 && <div className="text-yellow-400">No prices for {matrixGroupData.missing.length}: {matrixGroupData.missing.slice(0, 8).join(", ")}{matrixGroupData.missing.length > 8 ? "…" : ""}</div>}
              {matrixGroupData.noOverlap.length > 0 && <div className="text-yellow-400">Too little overlap for {matrixGroupData.noOverlap.length}: {matrixGroupData.noOverlap.slice(0, 8).join(", ")}{matrixGroupData.noOverlap.length > 8 ? "…" : ""}</div>}
              {matrixGroupData.stale.length > 0 && <div className="text-yellow-400">Stale for {matrixGroupData.stale.length}: {matrixGroupData.stale.slice(0, 8).join(", ")}{matrixGroupData.stale.length > 8 ? "…" : ""}</div>}
            </div>
          </div>
        )}
        {!matrixGroupData && matrixData && matrixData.top.length > 0 && (
          <div className="w-[260px] border-l border-border/40 bg-card/20 overflow-y-auto p-1 flex-shrink-0" data-testid="heatmap-matrix-top">
            <div className="px-1 py-0.5 flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wide text-muted-foreground">Most dislocated pairs · z / half-life</span>
              <button
                onClick={() => setHideXcal(v => !v)}
                className={`text-[9px] px-1 py-0.5 rounded ${hideXcal ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                data-testid="heatmap-hide-xcal"
                title="Hide cross-calendar (mixed US/UK/… market) pairs, whose half-life is unreliable"
              >
                {hideXcal ? "x-cal hidden" : "hide x-cal"}
              </button>
            </div>
            {matrixData.top.filter(e => !hideXcal || !e.cross).slice(0, 20).map(e => (
              <div
                key={`${e.a}-${e.b}`}
                onClick={() => setMatrixPair({ a: e.a, b: e.b })}
                className="flex items-center gap-1.5 px-1 py-0.5 rounded cursor-pointer hover:bg-accent/30 text-[11px] font-mono"
                title={`Open ${e.a}/${e.b} detail · ratio z ${e.z.toFixed(2)}${e.pct != null ? ` · pctile ${e.pct.toFixed(0)}%` : ""} · ${e.cross ? "cross-calendar pair (mixed markets) — half-life unreliable" : e.hl != null ? `mean-reversion half-life ≈ ${Math.round(e.hl)} days` : "no mean reversion (trending / structurally broken — don't fade)"}`}
              >
                <span className={`truncate flex-1 ${e.cross ? "text-amber-300 dark:text-amber-300/80" : "text-foreground/85"}`}>{e.a}/{e.b}{e.cross ? "†" : ""}</span>
                <span className={`tabular-nums w-9 text-right ${e.z >= 0 ? "text-emerald-400" : "text-red-400"}`}>{e.z >= 0 ? "+" : ""}{e.z.toFixed(1)}</span>
                <span
                  className={`tabular-nums w-10 text-right text-[10px] ${e.cross ? "text-amber-400 dark:text-amber-400/65" : e.hl == null ? "text-amber-400 dark:text-amber-400/80" : e.hl <= trailingDays / 3 ? "text-foreground/70" : "text-foreground dark:text-foreground/55"}`}
                >
                  {e.cross ? "cal?" : e.hl != null ? `${Math.round(e.hl)}d` : "∞"}
                </span>
              </div>
            ))}
            <div className="px-1 pt-1 text-[9px] text-muted-foreground">† cross-calendar — half-life unreliable</div>
          </div>
        )}
        </div>
      )}

      {/* Pair Matrix in-page detail — same ratio+z chart stack (full indicator
          suite) as the Pair Ratios page; "Open in Pairs" keeps the deep-dive. */}
      {viewMode === "matrix" && matrixPair && (
        <div className="fixed inset-0 z-50 bg-background flex flex-col" data-testid="heatmap-pair-detail">
          <div className="flex items-center gap-3 px-3 py-2 border-b border-border flex-shrink-0 flex-wrap">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-[11px] gap-1"
              onClick={() => setMatrixPair(null)}
              data-testid="heatmap-pair-detail-back"
            >
              <ChevronLeft className="w-3 h-3" /> Back
            </Button>
            <div className="text-sm font-bold font-mono">{matrixPair.a} / {matrixPair.b}</div>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px] gap-1"
              onClick={() => navigateToPairs(matrixPair.a, matrixPair.b)}
              title={`Open ${matrixPair.a} / ${matrixPair.b} in the Pairs deep-dive`}
              data-testid="heatmap-pair-detail-open-pairs"
            >
              <ExternalLink className="w-3 h-3" /> Open in Pairs
            </Button>
            <div className="flex items-center gap-2 ml-auto">
              {matrixDetail?.current != null && (
                <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                  <span className="text-muted-foreground">Ratio: </span>
                  <span className="font-mono font-bold">{matrixDetail.current.toFixed(4)}</span>
                </div>
              )}
              {matrixDetail?.lastZ != null && (
                <div className="border border-border/30 rounded px-2 py-1 text-[10px]">
                  <span className="text-muted-foreground">Z ({trailingDays}d): </span>
                  {/* Same convention as the dislocations list: positive z = emerald (A rich / B cheap) */}
                  <span className={`font-mono font-bold ${matrixDetail.lastZ >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                    {matrixDetail.lastZ.toFixed(2)}
                  </span>
                </div>
              )}
              {asOfOffset > 0 && (
                <div className="border border-amber-500/40 rounded px-2 py-1 text-[10px] text-amber-400">
                  as of {asOfDate ?? `${asOfOffset}d ago`}
                </div>
              )}
            </div>
          </div>
          {matrixDetail && matrixDetail.ratioSeries.length > 0 ? (
            <PairDetailCharts
              legs={{ a: matrixPair.a, b: matrixPair.b }}
              ratioSeries={matrixDetail.ratioSeries}
              zScoreSeries={matrixDetail.zSeries}
              ratioTitle={`Ratio: ${matrixPair.a} / ${matrixPair.b} — Price (${matrixDetail.ratioSeries.length} pts)`}
              zScoreTitle={`Z-Score (rolling ${trailingDays}d raw-ratio z — matches matrix cell)`}
              indicatorsMap={matrixIndicators}
              onChangeIndicatorsMap={setMatrixIndicators}
            />
          ) : (
            <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm">
              {matrixDetail ? "Insufficient overlapping history for this pair." : "Loading…"}
            </div>
          )}
        </div>
      )}

      {/* Table */}
      {viewMode === "metrics" && (
        <div className="flex-shrink-0 flex items-center gap-2 px-3 py-1 border-b border-border bg-card/60">
          <ColumnFilterBar cf={cf} shown={filtered.length} total={baseRows.length} className="flex-1 min-w-0" />
          <AlertMeButton
            screenId="heatmap-conviction"
            route="/heatmap"
            presetKey="page:heatmap"
            getConfig={() => serializeHeatmap()}
            defaultName={`Heatmap conviction · vs ${reference === "history" ? "history" : peerScope === "universe" ? "universe" : groupBy}`}
            getSpec={() => {
              if (baseRows.length < 3) return { error: "Need at least 3 names in scope." };
              const topN = Math.min(10, Math.floor(baseRows.length / 3));
              return {
                spec: { tickers: baseRows.map((r) => r.ticker), reference, groupBy, peerScope, trailingDays, topN },
                summary: `Every night: recompute Conviction for ${baseRows.length} names (vs ${reference === "history" ? "their own history" : peerScope === "universe" ? "the universe" : `${groupBy} peers`}) and report names entering the ${topN} cheapest or ${topN} richest.`,
              };
            }}
            testIdPrefix="heatmap-alert"
          />
        </div>
      )}
      {viewMode === "metrics" && (
      <div className="flex-1 overflow-auto">
        {loadingSnapshot ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
            Loading heatmap data...
          </div>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
              {/* Metric-family section row (plain-English plan §1.4 / §C13). */}
              <tr className="border-b border-border/40" data-testid="heatmap-section-row">
                <th colSpan={4} className="sticky left-0 bg-card z-30 border-r border-border/40" />
                <th colSpan={2} className="px-2 pt-1 text-center text-[9px] font-medium uppercase tracking-wider text-muted-foreground dark:text-muted-foreground/85 border-r border-border/40">Seasonal</th>
                <th className="px-2 pt-1 text-center text-[9px] font-medium uppercase tracking-wider text-muted-foreground dark:text-muted-foreground/85 border-r border-border/40 whitespace-nowrap" data-testid="heatmap-section-own">Own chart</th>
                {sectionSpans.map((s, i) => (
                  <th key={`${s.title}-${i}`} colSpan={s.span} className="px-2 pt-1 text-center text-[9px] font-medium uppercase tracking-wider text-muted-foreground dark:text-muted-foreground/85 border-l border-border/40 whitespace-nowrap" data-testid={`heatmap-section-${i}`}>{s.title}</th>
                ))}
              </tr>
              <tr>
                <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground sticky left-0 bg-card z-30 w-[60px] cursor-pointer hover:text-foreground select-none"
                  onClick={() => toggleSort("ticker")} data-testid="heatmap-sort-ticker">
                  <span className="inline-flex items-center gap-1">Ticker<SortIcon colKey="ticker" /><ColumnFilterButton cf={cf} columnKey="ticker" rows={baseRows} /></span>
                </th>
                <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground sticky left-[60px] bg-card z-30 w-[140px] cursor-pointer hover:text-foreground select-none"
                  onClick={() => toggleSort("name")} data-testid="heatmap-sort-name">
                  <span className="inline-flex items-center gap-1">Name<SortIcon colKey="name" /><ColumnFilterButton cf={cf} columnKey="name" rows={baseRows} /></span>
                </th>
                <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground sticky left-[200px] bg-card z-30 w-[100px] cursor-pointer hover:text-foreground select-none"
                  onClick={() => toggleSort("group")} data-testid="heatmap-sort-group">
                  <span className="inline-flex items-center gap-1">{groupBy !== "none" ? visibleLevelsOf(GROUP_LEVELS, "value", () => true).find(g => g.value === groupBy)?.label || "Group" : "Subindustry"}<SortIcon colKey="group" /><ColumnFilterButton cf={cf} columnKey="group" rows={baseRows} /></span>
                </th>
                <th
                  className="px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer hover:text-foreground select-none whitespace-nowrap sticky left-[300px] bg-card z-30 border-r border-border/40"
                  onClick={() => toggleSort("conviction")}
                  data-testid="heatmap-sort-conviction"
                >
                  <div className="flex items-center justify-end gap-1"><Hinted id="heatmap-col-conviction" hint={CONV_HINT} span><span className="whitespace-normal">{CONV_HEADER}</span></Hinted><SortIcon colKey="conviction" /><ColumnFilterButton cf={cf} columnKey="conviction" rows={baseRows} /></div>
                </th>
                <th
                  className="px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer hover:text-foreground select-none whitespace-nowrap"
                  onClick={() => toggleSort("course")}
                  data-testid="heatmap-sort-course"
                >
                  <div className="flex items-center justify-end gap-1"><Hinted id="heatmap-col-course" hint={asOfOffset > 0 ? HEATMAP_COURSE_HINT_ASOF : HEATMAP_COURSE_HINT} span><span className="whitespace-normal">{COURSE_HEADER}</span></Hinted><SortIcon colKey="course" /><ColumnFilterButton cf={cf} columnKey="course" rows={baseRows} /></div>
                </th>
                <th
                  className="px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer hover:text-foreground select-none whitespace-nowrap border-r border-border/40"
                  onClick={() => toggleSort("rest")}
                  data-testid="heatmap-sort-rest"
                >
                  <div className="flex items-center justify-end gap-1"><Hinted id="heatmap-col-rest" hint={restHint()} span><span className="whitespace-normal">{REST_HEADER}</span></Hinted><SortIcon colKey="rest" /><ColumnFilterButton cf={cf} columnKey="rest" rows={baseRows} /></div>
                </th>
                <th
                  className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer hover:text-foreground select-none whitespace-nowrap border-r border-border/40"
                  onClick={() => toggleSort("chart")}
                  data-testid="heatmap-sort-chart"
                >
                  <div className="flex items-center gap-1"><Hinted id="heatmap-col-chart" hint={directionHint()} span><span className="whitespace-normal">{DIRECTION_HEADER}</span></Hinted><SortIcon colKey="chart" /><ColumnFilterButton cf={cf} columnKey="chart" rows={baseRows} /></div>
                </th>
                {COLUMNS.map(col => (
                  <th
                    key={col.key}
                    className="px-2 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground cursor-pointer hover:text-foreground select-none"
                    onClick={() => toggleSort(col.key)}
                    data-testid={`heatmap-sort-${col.key}`}
                  >
                    <div className="flex items-center justify-end gap-1">
                      {/* header/help fall back to short/label: saved user columns carry only those (§4 item 1). */}
                      <Hinted id={`heatmap-col-${col.key}`} hint={modeNote ? { ...colHelp(col), note: modeNote } : colHelp(col)} span>
                        <span className="whitespace-normal inline-block max-w-[7rem] text-right">{colHeader(col)}{modeSuffix && <span className="block normal-case font-normal tracking-normal text-muted-foreground dark:text-muted-foreground/85">{modeSuffix.trim()}</span>}</span>
                      </Hinted>
                      <EvHeldMark metric={col.metric} className="normal-case tracking-normal" />
                      <SortIcon colKey={col.key} />
                      <ColumnFilterButton cf={cf} columnKey={col.key} rows={baseRows} />
                      {col.key.startsWith("x:") && (
                        <>
                          <button
                            type="button"
                            className="text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground font-mono normal-case"
                            onClick={(e) => { e.stopPropagation(); flipExtraCol(col.key); }}
                            title={col.lowerIsGreen ? "Lower = green (cheap). Click: higher = green" : "Higher = green. Click: lower = green (cheap)"}
                            data-testid={`heatmap-flip-${col.key}`}
                          >{col.lowerIsGreen ? "low = green" : "high = green"}</button>
                          <button
                            type="button"
                            className="text-muted-foreground dark:text-muted-foreground/85 hover:text-destructive"
                            onClick={(e) => { e.stopPropagation(); removeExtraCol(col.key); }}
                            title={`Remove column ${col.label}`}
                            data-testid={`heatmap-remove-${col.key}`}
                          ><X className="w-3 h-3" /></button>
                        </>
                      )}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grouped ? (
                Array.from(grouped.entries()).map(([label, groupRows]) => (
                  <React.Fragment key={label}>{renderGroupHeader(label, groupRows.length)}{!grpCollapse.isCollapsed(label) && groupRows.map(renderRow)}</React.Fragment>
                ))
              ) : (
                sorted.map(renderRow)
              )}
            </tbody>
            {sorted.length > 0 && <tfoot className="sticky bottom-0 z-10">{renderBreadthFooter()}</tfoot>}
          </table>
        )}
      </div>
      )}
    </div>
  );
}
