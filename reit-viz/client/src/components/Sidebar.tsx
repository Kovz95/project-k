import { usePersistedExpanded, useExpandedSync } from "@/lib/usePersistedExpanded";
import { useClassTaxonomy, useVisibleLevels } from "@/lib/classLevels";
import { GridLinesRows } from "@/components/GridLinesRows";
import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useResizableWidth } from "@/lib/useResizableWidth";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { TickerMeta } from "@shared/schema";
import type { PlottedSeries, ChartConfig, PaneInfo } from "@/pages/Dashboard";
import { getMetricSeriesResolved } from "@/pages/Dashboard";
import { indicatorPeriods, PANE_OVERLAY_TYPES, overlayPaneLabel, type ActiveIndicators } from "@/components/ChartPane";
import { ALL_REGISTRY_INDICATORS } from "@/lib/indicatorRegistry";
import { type BadgeDel } from "@/lib/indicatorInstances";
import { IndicatorChipsRow } from "@/components/IndicatorChips";
import { SeriesDisplayControls } from "@/components/SeriesDisplayControls";
import { StockSymbolPicker } from "@/components/charts/StockSymbolPicker";
import { TagFilterDropdowns } from "@/components/ClassificationFilters";
import { activeFilterKeys, isTagKey, matchesFilterKeys, tagColumnIdOf, tagFilterKey, tagSearchText, tagValueOf, useTagColumns, useTagVersion } from "@/lib/tickerTags";

import { getMetricSeries, getSeriesCoverage, getDates } from "@/lib/dataService";
import { isFreshAt } from "@shared/derivedMetrics";
import { fetchCloseSeries } from "@/lib/fetchCloseSeries";
import {
  alignSeries,
  computeDerived,
  computeRollingCorrelation,
  DERIVED_DEFS,
  type DerivedType,
  type TV,
} from "@/lib/pairMath";
import { applyTransform, type DataTransform } from "@/lib/transforms";
import {
  shiftSeries,
  alignByTime,
  computeHorizonGrid,
  computeLagScan,
  listPairsCorrPresets,
  upsertPairsCorrPreset,
  deletePairsCorrPreset,
  TRANSFORM_WINDOWS,
  type LagRow,
  type PairsCorrPreset,
} from "@/lib/leadLag";
import LeadLagChart from "./LeadLagChart";
import { ATTR_GROUPS, DEFAULT_ATTR_OPTS, isAttrMetric, loadAttrLeg } from "@/lib/attrLegs";
import { BASIS_PERIODS, type BasisMode, type BasisPeriod } from "@/lib/attribution";
import { useBasisFamilies } from "@/lib/useBasisFamilies";
import { groupMetricsRecord } from "@/lib/metricCategories";
import { metricUniverseFrom } from "@/lib/metricUniverse";
import { useMetricFamilyScope, countFamilies, scopeGroups, visibleFamilyTabs, familyLabel } from "@/lib/useMetricFamilyScope";
import MetricFamilyTabs from "@/components/MetricFamilyTabs";
import MetricPicker from "@/components/MetricPicker";
import { fundamentalInfo, useShowTransforms, setShowTransforms, useMetricCatalogVersion } from "@/lib/metricCatalog";
import TransformPicker from "@/components/TransformPicker";
import { getSeriesColor } from "@/lib/chartColors";
import { HourlyTimeZone } from "@/components/TimeZonePicker";
import ChartsComparePanel from "./ChartsComparePanel";
import BasketMetricInspector, { type InspectableBasket } from "./BasketMetricInspector";
import { useBaskets } from "@/lib/useBaskets";
import { isAutoBasketId, groupAutoBaskets, AUTO_BASKET_GROUP_LABELS } from "@/lib/autoBaskets";
import { DEFAULT_PSEUDO_METRIC_NAMES, referencedMetricsFor } from "@/lib/defaultEarningsMetric";
import { extractBasketId } from "@/lib/basketUtils";
import {
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Copy,
  X,
  Eye,
  EyeOff,
  PanelLeftClose,
  Search,
  Trash2,
  Plus,
  TrendingUp,
  BarChart3,
  Activity,
  LineChart,
  CandlestickChart,
  Layers,
  Calculator,
  ChevronsUpDown,
  Check,
  ChevronsDownUp,
  Globe,
  Upload,
  GripVertical,
  Palette,
  Minus,
  Bookmark,
  Save,
  Loader2,
  MoreVertical,
  Tag as TagIcon,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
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

import { macroListDate } from "@/lib/macroOverlay";
import { searchSourceTag, type YahooHit } from "@/lib/useYahooSearch";

type AddMode = "overlay" | "new-all" | "new-each";

interface MacroSeriesMeta {
  id: string;
  label: string;
  category: string;
  unit: string;
  freq: string;
  /** Date of the latest reading (/api/macro/catalog). */
  lastObs?: string | null;
}

interface SidebarProps {
  tickers: TickerMeta[];
  plottedSeries: PlottedSeries[];
  /** Per-pane indicator state — shown as badges under each pane in Current Layout. */
  indicatorsMap?: Record<number, ActiveIndicators>;
  /** Toggle a subplot (RSI, ROC, …) in/out of hiddenSubCharts for a pane —
   *  the Current Layout chips become show/hide buttons when provided. */
  onToggleSubChart?: (paneId: number, type: string) => void;
  /** REMOVE the indicator a chip stands for (the hover ✕ on every Current
   *  Layout chip — see deleteIndicatorBadge in lib/indicatorInstances). */
  onDeleteIndicator?: (paneId: number, del: BadgeDel) => void;
  /** Replace a pane's hiddenSubCharts wholesale (chip menu Solo). */
  onSetHiddenSubCharts?: (paneId: number, hidden: string[] | undefined) => void;
  /** Toggle a chip's labels/px-line chrome (see setBadgeChrome). */
  onBadgeChrome?: (paneId: number, del: BadgeDel, patch: { labelsOff?: boolean; priceLineOff?: boolean }) => void;
  /** Remove EVERY indicator from a pane (Current Layout trash, confirmed). */
  onClearIndicators?: (paneId: number) => void;
  panes: PaneInfo[];
  activeTicker: string | null;
  onSetActiveTicker: (t: string | null) => void;
  onAddSeriesWithMode: (
    series: PlottedSeries[],
    mode: AddMode,
    targetPaneId?: number
  ) => void;
  onRemoveSeries: (id: string) => void;
  onRemovePane: (paneId: number) => void;
  /** Add a stock's price pane below the main chart (docs/charts-compare-stocks-plan.md C5). */
  onAddStock?: (symbol: string) => void;
  /** Move a series to a different existing pane (Current Layout up/down arrows). */
  onMoveSeriesToPane: (seriesId: string, targetPaneId: number) => void;
  /** Duplicate a series into a brand-new pane (Current Layout duplicate button). */
  onDuplicateSeries: (seriesId: string) => void;
  /** Reorder panes by dropping pane `fromId` into `toId`'s slot (drag-drop). */
  onReorderPanes: (fromId: number, toId: number) => void;
  onClearAll: () => void;
  onToggleVisibility: (id: string) => void;
  onUpdateSeries: (id: string, updates: Partial<Pick<PlottedSeries, "color" | "lineWidth" | "lineStyle" | "freq" | "chartStyle">>) => void;
  onClose: () => void;
  chartConfig: ChartConfig;
  onChartConfigChange: (c: ChartConfig) => void;
  onAddFormulaSeries: (series: PlottedSeries, targetPaneId?: number) => void;
  /** When set, force-open this section name (e.g. "macro"). Reset after handling. */
  forceOpenSection?: string | null;
  onForceOpenHandled?: () => void;
}

type ClassificationKey = "economy" | "sector" | "subsector" | "industryGroup" | "industry" | "subindustry";

const GROUPING_OPTIONS: { key: ClassificationKey; label: string }[] = [
  { key: "economy", label: "Economy" },
  { key: "sector", label: "Sector" },
  { key: "subsector", label: "Subsector" },
  { key: "industryGroup", label: "Ind. Group" },
  { key: "industry", label: "Industry" },
  { key: "subindustry", label: "Subindustry" },
];

/** A classification level, or a custom tag column (`tag:<id>`, docs/custom-tags-plan.md). */
type GroupByKey = ClassificationKey | `tag:${string}`;
const UNTAGGED = "Untagged";

function groupByClassification(tickers: TickerMeta[], field: GroupByKey) {
  const groups: Record<string, TickerMeta[]> = {};
  const tagId = isTagKey(field) ? tagColumnIdOf(field) : null;
  for (const t of tickers) {
    const key = tagId ? tagValueOf(t, tagId) || UNTAGGED : (t as any)[field] || "Other";
    if (!groups[key]) groups[key] = [];
    groups[key].push(t);
  }
  // Tag groups A→Z with the untagged names last.
  return Object.entries(groups).sort((a, b) =>
    tagId && (a[0] === UNTAGGED) !== (b[0] === UNTAGGED) ? (a[0] === UNTAGGED ? 1 : -1) : a[0].localeCompare(b[0]),
  );
}

// Metric categories are derived dynamically from whatever metrics the loaded
// data actually exposes (see buildMetricCategories below), using the shared
// rule-based categorizer in @/lib/metricCategories. This replaces the old
// hardcoded map so newly added workbook metrics (EPRA, NAV, bank/insurance, …)
// appear automatically, grouped by category.

export default function Sidebar({
  tickers,
  plottedSeries,
  indicatorsMap,
  onToggleSubChart,
  onDeleteIndicator,
  onSetHiddenSubCharts,
  onBadgeChrome,
  onClearIndicators,
  panes,
  activeTicker,
  onSetActiveTicker,
  onAddSeriesWithMode,
  onRemoveSeries,
  onRemovePane,
  onAddStock,
  onMoveSeriesToPane,
  onDuplicateSeries,
  onReorderPanes,
  onClearAll,
  onToggleVisibility,
  onUpdateSeries,
  onClose,
  chartConfig,
  onChartConfigChange,
  onAddFormulaSeries,
  forceOpenSection,
  onForceOpenHandled,
}: SidebarProps) {
  // Chart Type buttons set every series: they clear the per-series choices made
  // under each series in Current Layout (SeriesDisplayControls).
  const setChartTypeAll = (t: ChartConfig["chartType"]) => {
    onChartConfigChange({ ...chartConfig, chartType: t });
    for (const ps of plottedSeries) if (ps.chartStyle) onUpdateSeries(ps.id, { chartStyle: undefined });
  };

  // Current Layout: drag-drop pane reordering (native HTML5 DnD).
  const [dragPaneId, setDragPaneId] = useState<number | null>(null);
  const [dragOverPaneId, setDragOverPaneId] = useState<number | null>(null);

  // ── Saved baskets + metric inspector (basket-math-metric / basket-math-asof) ──
  const { baskets, getBasket } = useBaskets();
  // BASKET:<id> → basket name for series labels (raw token otherwise);
  // "A/B" pairs resolve each leg (basket ids never contain "/").
  const legDisplayName = (tk: string): string => {
    const id = extractBasketId(tk);
    return id ? getBasket(id)?.name ?? tk : tk;
  };
  const tickerDisplayName = (tk: string): string =>
    tk.includes("/") ? tk.split("/").map(legDisplayName).join("/") : legDisplayName(tk);
  const [inspectBasketId, setInspectBasketId] = useState<string | null>(null);
  const inspectBasket = useMemo<InspectableBasket | null>(
    () => (baskets.find((b) => b.id === inspectBasketId) as InspectableBasket | undefined) ?? null,
    [baskets, inspectBasketId]
  );
  // My baskets vs auto-generated (grouped by kind — same grouping as the
  // Baskets tab). Auto groups start collapsed to keep the sidebar scannable.
  const userBaskets = useMemo(() => baskets.filter((b) => !isAutoBasketId(b.id)), [baskets]);
  const autoBasketsList = useMemo(() => baskets.filter((b) => isAutoBasketId(b.id)), [baskets]);
  const autoBasketGroups = useMemo(() => groupAutoBaskets(autoBasketsList), [autoBasketsList]);
  const [autoBasketsOpen, setAutoBasketsOpen] = useState(false);
  useExpandedSync("sidebar-auto-baskets", autoBasketsOpen, setAutoBasketsOpen);
  const [openAutoBasketGroups, setOpenAutoBasketGroups] = useState<Set<string>>(new Set());
  useExpandedSync("sidebar-auto-basket-groups", openAutoBasketGroups, setOpenAutoBasketGroups);

  // Resizable width: same model as every docked panel (lib/useResizableWidth).
  // The dragged width persists, and the sidebar shrinks toward its min when the
  // window is too narrow for it plus the charts, then grows back.
  const { ref: sidebarRef, width: sidebarWidth, handleProps: sidebarHandleProps } = useResizableWidth({
    storageKey: "charts-left-sidebar-width",
    defaultWidth: Math.round(Math.min(Math.max(window.innerWidth * 0.22, 300), 500)),
    minWidth: 240,
    maxWidth: 700,
    side: "left",
    maxFraction: 0.4,
    reserve: 480,
  });

  const [tickerSearch, setTickerSearch] = useState("");
  const [tickerGroupBy, setTickerGroupBy] = useState<GroupByKey>("subindustry");
  const [tagGroupOpen, setTagGroupOpen] = useState(false);
  // Custom tag columns are group-by options too; a removed column falls back to Subindustry.
  const tagColumns = useTagColumns();
  useEffect(() => {
    if (isTagKey(tickerGroupBy) && !tagColumns.some((c) => tagFilterKey(c.id) === tickerGroupBy)) setTickerGroupBy("subindustry");
  }, [tagColumns, tickerGroupBy]);
  // Group-by buttons for the levels the data distinguishes (4 for Bloomberg BICS).
  const classTax = useClassTaxonomy();
  const groupingOptions = useVisibleLevels(GROUPING_OPTIONS);
  const [metricSearch, setMetricSearch] = useState("");
  const [expandedGroups, setExpandedGroups] = usePersistedExpanded<Set<string>>("sidebar-groups", new Set<string>());
  const [loading, setLoading] = useState(false);

  // ── Yahoo free-form ticker search/add ──
  const YAHOO_LS_KEY = "reit-viz.yahooTickers.v1";
  const [yahooTickers, setYahooTickers] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(YAHOO_LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((s) => typeof s === "string");
      }
    } catch {}
    return [];
  });
  const [yahooQuery, setYahooQuery] = useState("");
  const [yahooDropdownOpen, setYahooDropdownOpen] = useState(false);
  const [yahooResults, setYahooResults] = useState<YahooHit[]>([]);
  const [yahooSearching, setYahooSearching] = useState(false);
  const [yahooActiveIdx, setYahooActiveIdx] = useState(0);
  const yahooAbort = useRef<AbortController | null>(null);
  const yahooDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Persist Yahoo tickers
  useEffect(() => {
    try {
      localStorage.setItem(YAHOO_LS_KEY, JSON.stringify(yahooTickers));
    } catch {}
  }, [yahooTickers]);

  // Auto-expand the Yahoo group when there are Yahoo tickers
  useEffect(() => {
    if (yahooTickers.length > 0) {
      setExpandedGroups((prev) => {
        if (prev.has("__yahoo__")) return prev;
        const next = new Set(prev);
        next.add("__yahoo__");
        return next;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced Yahoo symbol search via /api/yahoo-search
  useEffect(() => {
    const q = yahooQuery.trim();
    if (yahooDebounce.current) {
      clearTimeout(yahooDebounce.current);
      yahooDebounce.current = null;
    }
    if (q.length < 1) {
      setYahooResults([]);
      setYahooSearching(false);
      return;
    }
    setYahooSearching(true);
    yahooDebounce.current = setTimeout(() => {
      yahooAbort.current?.abort();
      const ctrl = new AbortController();
      yahooAbort.current = ctrl;
      fetch(`/api/yahoo-search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((j) => {
          const list = Array.isArray(j?.results) ? j.results : [];
          setYahooResults(list);
          setYahooActiveIdx(0);
          setYahooSearching(false);
        })
        .catch((e) => {
          if (e?.name !== "AbortError") setYahooSearching(false);
        });
    }, 220);
    return () => {
      if (yahooDebounce.current) clearTimeout(yahooDebounce.current);
    };
  }, [yahooQuery]);

  const addYahooTicker = useCallback((raw: string) => {
    const sym = raw.trim().toUpperCase();
    if (!sym) return;
    setYahooTickers((prev) => (prev.includes(sym) ? prev : [...prev, sym]));
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      next.add("__yahoo__");
      return next;
    });
    setYahooQuery("");
    setYahooDropdownOpen(false);
    setYahooResults([]);
  }, []);

  const removeYahooTicker = useCallback((raw: string) => {
    const sym = raw.toUpperCase();
    setYahooTickers((prev) => prev.filter((t) => t !== sym));
  }, []);
  const [openSections, setOpenSections] = useState<Set<string>>(
    new Set(["tickers", "series", "layout"])
  );
  useExpandedSync("sidebar-sections", openSections, setOpenSections);

  // Handle forceOpenSection from parent
  useEffect(() => {
    if (forceOpenSection) {
      setOpenSections(prev => {
        const next = new Set(prev);
        next.add(forceOpenSection);
        return next;
      });
      onForceOpenHandled?.();
      // Scroll into view after a tick
      setTimeout(() => {
        const el = document.querySelector(`[data-section="${forceOpenSection}"]`);
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 100);
    }
  }, [forceOpenSection, onForceOpenHandled]);
  const [addMode, setAddMode] = useState<AddMode>("new-each");
  const [targetPane, setTargetPane] = useState<string>("auto");

  // Series ticker picker (independent of carousel activeTicker)
  const [seriesTicker, setSeriesTicker] = useState<string>("");
  const [seriesTickerOpen, setSeriesTickerOpen] = useState(false);

  // Sync seriesTicker when activeTicker changes (so preset views keep working)
  useEffect(() => {
    if (activeTicker) setSeriesTicker(activeTicker);
  }, [activeTicker]);


  // Macro overlay state
  const [macroOverlaySearch, setMacroOverlaySearch] = useState("");
  const [macroOverlayLoading, setMacroOverlayLoading] = useState(false);
  const [macroOverlayPane, setMacroOverlayPane] = useState("new");
  const [macroCollapsed, setMacroCollapsed] = useState<Set<string>>(new Set());
  useExpandedSync("sidebar-macro-collapsed", macroCollapsed, setMacroCollapsed);

  // Custom tag-column filters (docs/custom-tags-plan.md) narrow the list before grouping.
  const [tickerTagFilters, setTickerTagFilters] = useState<Record<string, Set<string>>>({});
  const tagVersion = useTagVersion();
  const tagFilteredTickers = useMemo(() => {
    const keys = activeFilterKeys(tickerTagFilters);
    return keys.length ? tickers.filter((t) => matchesFilterKeys(t, tickerTagFilters, keys)) : tickers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickers, tickerTagFilters, tagVersion]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const groups = useMemo(() => groupByClassification(tagFilteredTickers, tickerGroupBy), [tagFilteredTickers, tickerGroupBy, tagVersion]);

  const filteredGroups = useMemo(() => {
    if (!tickerSearch) return groups;
    const q = tickerSearch.toLowerCase();
    return groups
      .map(
        ([name, items]) =>
          [
            name,
            items.filter(
              (t) =>
                t.ticker.toLowerCase().includes(q) ||
                t.name.toLowerCase().includes(q) ||
                tagSearchText(t).includes(q)
            ),
          ] as [string, TickerMeta[]]
      )
      .filter(([, items]) => items.length > 0);
  }, [groups, tickerSearch]);

  const toggleGroup = (name: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleSection = (name: string) => {
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const selectTicker = (ticker: string) => {
    onSetActiveTicker(ticker);
  };

  const addMetricForTicker = async (ticker: string, metric: string) => {
    setLoading(true);
    try {
      // BASKET:<id> and "A/B" tickers aren't workbook tickers — plain
      // getMetricSeries returns nothing for them ("No data" pane); use the
      // same resolver the panes plot with (basket average, pair ratio/spread).
      const data = await getMetricSeriesResolved(ticker, metric, getBasket);

      const colorIdx = plottedSeries.length;
      const series: PlottedSeries = {
        id: `${ticker}:${metric}:${Date.now()}`,
        ticker,
        metric,
        color: getSeriesColor(colorIdx),
        paneIndex: 0, // Will be set by addSeriesWithMode
        data,
        visible: true,
        label: `${tickerDisplayName(ticker)} - ${metric}`,
      };

      const tgtPaneId =
        targetPane !== "auto" ? parseInt(targetPane) : undefined;
      onAddSeriesWithMode([series], addMode, tgtPaneId);
    } catch (e) {
      console.error("Failed to load metric", e);
    }
    setLoading(false);
  };

  const removeMetricForTicker = (ticker: string, metric: string, seriesId?: string) => {
    if (seriesId) {
      // Remove specific series by its unique ID
      onRemoveSeries(seriesId);
    } else {
      // Fallback: remove the first matching series for this ticker+metric
      const match = plottedSeries.find(s => s.ticker === ticker && s.metric === metric);
      if (match) onRemoveSeries(match.id);
    }
  };

  // The app-wide metric universe (lib/metricUniverse): every metric the loaded
  // universe exposes + the client-derived ones (Volume, SI Δ, HV…) + the
  // curated base — the same list every metric picker offers.
  const availableMetrics = useMemo(() => metricUniverseFrom(tickers), [tickers]);

  // Grouped by category for the categorized picker. Re-grouped when the
  // metric catalog or the "Show transforms" setting changes.
  const catalogVersion = useMetricCatalogVersion();
  const showTransforms = useShowTransforms();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const metricCategories = useMemo(() => groupMetricsRecord(availableMetrics), [availableMetrics, catalogVersion]);
  const hasFundamentals = useMemo(() => availableMetrics.some((m) => fundamentalInfo(m)?.kind === "fundamental"), [availableMetrics, catalogVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // Per-ticker availability (docs/series-availability-plan.md): Pick Series
  // offers only metrics the selected ticker has data for. A series whose last
  // point trails the ticker's OWN last close by more than maxStaleLag (shared) is stale
  // and hidden behind a toggle (event series — guidance — print rarely, so
  // they get a longer window). Baskets keep
  // the universe list (their metrics aggregate across members).
  const [seriesCoverage, setSeriesCoverage] = useState<{ ticker: string; last: Map<string, number> } | null>(null);
  const [showStaleSeries, setShowStaleSeries] = useState(false);
  // Pick Series: which fundamental's transform popover (ƒ) is open.
  const [transformFor, setTransformFor] = useState<string | null>(null);
  const [axisDates, setAxisDates] = useState<string[]>([]);
  useEffect(() => { getDates().then(setAxisDates).catch(() => {}); }, []);
  useEffect(() => {
    const tk = seriesTicker;
    if (!tk || tk.includes("BASKET:")) { setSeriesCoverage(null); return; }
    let cancelled = false;
    const legs = tk.split("/").map((s) => s.trim()).filter(Boolean);
    Promise.all(legs.map((l) => getSeriesCoverage(l, availableMetrics)))
      .then((maps) => {
        if (cancelled) return;
        // Pair "A/B": a metric needs both legs; its last point is the earlier one.
        const last = new Map<string, number>();
        for (const [m, idx] of maps[0]) {
          const others = maps.slice(1).map((mp) => mp.get(m));
          if (others.some((o) => o === undefined)) continue;
          last.set(m, Math.min(idx, ...(others as number[])));
        }
        setSeriesCoverage({ ticker: tk, last });
      })
      .catch(() => { if (!cancelled) setSeriesCoverage(null); });
    return () => { cancelled = true; };
  }, [seriesTicker, availableMetrics]);

  const coverage = seriesCoverage?.ticker === seriesTicker ? seriesCoverage.last : null;
  const closeLastIdx = coverage?.get("close");
  // A fundamental transform ("Revenue (Q) YoY %") is covered exactly when its
  // base series is (coverage is computed for the stored names only).
  const coverageKey = (m: string): string => { const f = fundamentalInfo(m); return f?.kind === "transform" ? f.base : m; };
  const isStaleSeries = useCallback((m: string): boolean => {
    const idx = coverage?.get(coverageKey(m));
    if (idx === undefined || closeLastIdx === undefined) return false;
    return !isFreshAt(m, idx, closeLastIdx);
  }, [coverage, closeLastIdx]);

  // A symbol outside the workbook (Yahoo / Global price-only) has price and volume only: until its
  // coverage arrives (a Yahoo fetch, slower than the workbook's), offer the price series rather
  // than the whole catalogue (docs/charts-compare-stocks-plan.md C2).
  const seriesIsOffUniverse = !!seriesTicker && !seriesTicker.includes("/") && !seriesTicker.includes("BASKET:") && !tickers.some((t) => t.ticker === seriesTicker);
  const { seriesMetricCategories, staleSeriesCount } = useMemo(() => {
    if (!coverage && seriesIsOffUniverse) {
      const PRICE = new Set(["close", "open", "high", "low"]);
      const out: Record<string, string[]> = {};
      for (const [cat, ms] of Object.entries(metricCategories)) { const keep = ms.filter((m) => PRICE.has(m)); if (keep.length) out[cat] = keep; }
      return { seriesMetricCategories: out, staleSeriesCount: 0 };
    }
    if (!coverage) return { seriesMetricCategories: metricCategories, staleSeriesCount: 0 };
    const out: Record<string, string[]> = {};
    let stale = 0;
    for (const [cat, ms] of Object.entries(metricCategories)) {
      const keep = ms.filter((m) => {
        if (!coverage.has(coverageKey(m))) return false;
        if (!isStaleSeries(m)) return true;
        stale++;
        return showStaleSeries;
      });
      if (keep.length) out[cat] = keep;
    }
    return { seriesMetricCategories: out, staleSeriesCount: stale };
  }, [metricCategories, coverage, isStaleSeries, showStaleSeries, seriesIsOffUniverse]);

  // Whole ticker stale (workbook rows stopped updating): flag, don't hide.
  const tickerDataEnds = closeLastIdx !== undefined && axisDates.length - 1 - closeLastIdx > 5
    ? axisDates[closeLastIdx] : null;

  // Search first (across every family), then scope to the chosen family. The
  // counts on the family tabs reflect the search so a query that only hits
  // fundamentals is still visible from the Market tab.
  const searchedMetrics = useMemo(() => {
    if (!metricSearch) return seriesMetricCategories;
    const q = metricSearch.toLowerCase();
    const result: Record<string, string[]> = {};
    for (const [cat, metrics] of Object.entries(seriesMetricCategories)) {
      const filtered = metrics.filter((m) => m.toLowerCase().includes(q));
      if (filtered.length > 0) result[cat] = filtered;
    }
    return result;
  }, [metricSearch, seriesMetricCategories]);

  // Pick Series family scope: All | Market | Fundamentals | Other — the
  // app-wide persisted scope every metric picker shares
  // (lib/useMetricFamilyScope). Splits the parsed-fundamental groups (one per
  // company × category × sub) from the price / multiple / estimate groups.
  const [metricFamilyScope, pickMetricFamily] = useMetricFamilyScope();
  const toGroups = (cats: Record<string, string[]>) => Object.entries(cats).map(([category, metrics]) => ({ category, metrics }));
  const familyCounts = useMemo(() => countFamilies(toGroups(searchedMetrics)), [searchedMetrics]);
  // Families with nothing for this ticker (no fundamentals uploaded, no
  // "Other") hide their tab — judged on the UNSEARCHED list so the row stays
  // put while typing; a persisted scope that is now empty still shows.
  const familyTotals = useMemo(() => countFamilies(toGroups(seriesMetricCategories)), [seriesMetricCategories]);
  const familyTabs = useMemo(() => visibleFamilyTabs(familyTotals, metricFamilyScope), [familyTotals, metricFamilyScope]);
  const filteredMetrics = useMemo(() => {
    if (metricFamilyScope === "all") return searchedMetrics;
    return Object.fromEntries(scopeGroups(toGroups(searchedMetrics), metricFamilyScope).map((g) => [g.category, g.metrics]));
  }, [metricFamilyScope, searchedMetrics]);

  // Collapsible category headers for the Pick Series list (persisted). While
  // a search is active every match shows regardless of collapse state.
  const METRIC_CATS_LS_KEY = "reit-viz.sidebarMetricCats.collapsed.v1";
  const [collapsedMetricCats, setCollapsedMetricCats] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(METRIC_CATS_LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return new Set(parsed.filter((s) => typeof s === "string"));
      }
    } catch {}
    return new Set();
  });
  useExpandedSync("sidebar-metric-cats", collapsedMetricCats, setCollapsedMetricCats);
  const toggleMetricCat = useCallback((cat: string) => {
    setCollapsedMetricCats((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      try { localStorage.setItem(METRIC_CATS_LS_KEY, JSON.stringify([...next])); } catch {}
      return next;
    });
  }, []);

  // Flat list of all metrics for formula pickers
  const allMetrics = useMemo(() => [...availableMetrics].sort((a, b) => a.localeCompare(b)), [availableMetrics]);

  // Group plotted series by pane for layout display
  const seriesByPane = useMemo(() => {
    const map: Record<number, PlottedSeries[]> = {};
    for (const p of panes) {
      map[p.id] = [];
    }
    for (const s of plottedSeries) {
      if (map[s.paneIndex]) {
        map[s.paneIndex].push(s);
      }
    }
    return map;
  }, [plottedSeries, panes]);

  return (
    <div
      ref={sidebarRef}
      className="h-full flex flex-col flex-shrink-0 min-w-0 bg-sidebar overflow-hidden relative [container-type:inline-size]"
      style={{ width: sidebarWidth }}
      data-testid="sidebar"
    >
      {/* Resize handle */}
      <div
        {...sidebarHandleProps}
        className="absolute top-0 right-0 w-1.5 h-full cursor-col-resize z-20 group outline-none hover:bg-primary/20 active:bg-primary/30 focus-visible:bg-primary/30 transition-colors"
        data-testid="sidebar-resize-handle"
      >
        <div className="absolute right-0 top-0 h-full w-px bg-border group-hover:bg-primary/50 group-active:bg-primary" />
      </div>
      <div className="flex items-center justify-between px-3 py-2 border-b border-border">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-primary" />
          <span className="text-sm font-semibold tracking-tight">Project K</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const all = [
                "charttype", "tickers", "series",
                "layout", "macro", "baskets", "compare", "pairs",
              ];
              setOpenSections(prev =>
                all.every(s => prev.has(s)) ? new Set() : new Set(all)
              );
            }}
            className="h-7 w-7 p-0"
            data-testid="toggle-all-sections"
            title={
              ["charttype", "tickers", "series", "layout",
               "macro", "baskets", "compare", "pairs"]
                .every(s => openSections.has(s))
                ? "Collapse all sections"
                : "Expand all sections"
            }
          >
            {["charttype", "tickers", "series", "layout",
              "macro", "baskets", "compare", "pairs"]
              .every(s => openSections.has(s))
              ? <ChevronsDownUp className="w-4 h-4" />
              : <ChevronsUpDown className="w-4 h-4" />}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="h-7 w-7 p-0"
            data-testid="close-sidebar"
          >
            <PanelLeftClose className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <ScrollArea className="flex-1">
        <div className="p-2 space-y-1">
          {/* Chart Type */}
          <SectionHeader
            title="Chart Type"
            icon={<CandlestickChart className="w-3.5 h-3.5" />}
            section="charttype"
            isOpen={openSections.has("charttype")}
            onToggle={() => toggleSection("charttype")}
          />
          {openSections.has("charttype") && (
            <div className="px-2 pb-2 space-y-2">
              <div className="flex gap-1">
                <Button
                  variant={
                    chartConfig.chartType === "candlestick"
                      ? "default"
                      : "secondary"
                  }
                  size="sm"
                  className="flex-1 h-7 text-xs"
                  onClick={() => setChartTypeAll("candlestick")}
                  title="Candles for the main price, every series (set one series under it in Current Layout)"
                  data-testid="btn-candlestick"
                >
                  <CandlestickChart className="w-3 h-3 mr-1" />
                  Candle
                </Button>
                <Button
                  variant={
                    chartConfig.chartType === "line" ? "default" : "secondary"
                  }
                  size="sm"
                  className="flex-1 h-7 text-xs"
                  onClick={() => setChartTypeAll("line")}
                  title="Lines, every series (set one series under it in Current Layout)"
                  data-testid="btn-line"
                >
                  <LineChart className="w-3 h-3 mr-1" />
                  Line
                </Button>
                <Button
                  variant={
                    chartConfig.chartType === "line-scatter" ? "default" : "secondary"
                  }
                  size="sm"
                  className="flex-1 h-7 text-xs"
                  onClick={() => setChartTypeAll("line-scatter")}
                  title="Lines with a dot on every point, every series (set one series under it in Current Layout)"
                  data-testid="btn-line-scatter"
                >
                  <Activity className="w-3 h-3 mr-1" />
                  L+Dot
                </Button>
              </div>
              {/* Price-bar frequency */}
              <div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">
                  Frequency
                </div>
                <div className="flex gap-1">
                  {([
                    ["hourly", "1H", "Hourly bars (about five years of FMP's hourly candles, from the alert price store). The hour in progress is drawn apart"],
                    ["daily", "D", "Daily bars: each name's own trading days over its whole history, from the alert price store (a workbook name held on the workbook's prices: the workbook's)"],
                    ["weekly", "W", "Weekly bars, built from the daily bars (Monday to Sunday). The week in progress is drawn apart"],
                    ["monthly", "M", "Monthly bars, built from the daily bars. The month in progress is drawn apart"],
                  ] as const).map(([key, label, title]) => (
                    <Button
                      key={key}
                      variant={(chartConfig.frequency ?? "daily") === key ? "default" : "secondary"}
                      size="sm"
                      className="flex-1 h-7 text-xs"
                      onClick={() => onChartConfigChange({ ...chartConfig, frequency: key })}
                      title={title}
                      data-testid={`btn-freq-${key}`}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                {chartConfig.frequency === "hourly" && <HourlyTimeZone />}
              </div>
              {/* Background grid line prominence */}
              <div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">
                  Grid lines
                </div>
                <GridLinesRows
                  value={chartConfig.gridLines}
                  fallback={chartConfig.gridProminence}
                  onChange={(gl) => onChartConfigChange({ ...chartConfig, gridLines: gl, gridProminence: gl.horz })}
                  testidPrefix="btn-grid"
                />
              </div>
            </div>
          )}

          {/* Tickers */}
          <SectionHeader
            title="Tickers"
            icon={<TrendingUp className="w-3.5 h-3.5" />}
            section="tickers"
            isOpen={openSections.has("tickers")}
            onToggle={() => toggleSection("tickers")}
          />
          {openSections.has("tickers") && (
            <div className="px-2 pb-2 space-y-2">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                <Input
                  placeholder="Search ticker or name..."
                  value={tickerSearch}
                  onChange={(e) => setTickerSearch(e.target.value)}
                  className="h-7 text-xs pl-7 bg-background"
                  data-testid="ticker-search"
                />
              </div>
              <div className="flex flex-wrap gap-1 empty:hidden">
                <TagFilterDropdowns
                  pool={tickers}
                  filters={tickerTagFilters}
                  onChange={(k, next) => setTickerTagFilters((f) => ({ ...f, [k]: next }))}
                  testIdPrefix="sidebar-tickers"
                />
              </div>
              {/* Group-by classification selector */}
              <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
                <span className="whitespace-nowrap">Group by:</span>
                <div className="flex flex-wrap gap-0.5">
                  {groupingOptions.map(({ key, label }) => (
                    <button
                      key={key}
                      onClick={() => { setTickerGroupBy(key); setExpandedGroups(new Set()); }}
                      className={`px-1.5 py-0.5 rounded text-[10px] transition-colors ${
                        tickerGroupBy === key
                          || (!classTax.isVisible(tickerGroupBy) && ({ economy: "sector", subsector: "industryGroup" } as Record<string, string>)[tickerGroupBy] === key)
                          ? "bg-primary/20 text-primary font-medium"
                          : "hover:bg-accent text-muted-foreground"
                      }`}
                      data-testid={`group-by-${key}`}
                    >
                      {label}
                    </button>
                  ))}
                  {/* Tag columns: ONE "Tag ▾" button listing them (docs/tags-filter-merge-plan.md D3). */}
                  {tagColumns.length > 0 && (() => {
                    const activeTag = isTagKey(tickerGroupBy) ? tagColumns.find((c) => tagFilterKey(c.id) === tickerGroupBy) : undefined;
                    return (
                      <Popover open={tagGroupOpen} onOpenChange={setTagGroupOpen}>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] transition-colors ${
                              activeTag ? "bg-primary/20 text-primary font-medium" : "hover:bg-accent text-muted-foreground"
                            }`}
                            title={activeTag ? `Grouped by your "${activeTag.name}" tag column (untagged names last). Click to pick another tag.` : "Group by one of your tag columns (untagged names last)"}
                            data-testid="group-by-tag-menu"
                          >
                            <TagIcon className="w-2.5 h-2.5" />
                            {activeTag ? activeTag.name : "Tag"}
                            <ChevronDown className="w-2.5 h-2.5" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent align="start" className="w-48 p-1" onCloseAutoFocus={(e) => e.preventDefault()}>
                          <div className="px-2 pt-0.5 pb-1 text-[10px] text-muted-foreground">Group by tag</div>
                          {tagColumns.map((c) => {
                            const key = tagFilterKey(c.id) as GroupByKey;
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => { setTickerGroupBy(key); setExpandedGroups(new Set()); setTagGroupOpen(false); }}
                                className="flex items-center gap-1.5 w-full px-2 py-1 rounded text-[11px] text-left hover:bg-accent"
                                data-testid={`group-by-tag-${c.id}`}
                              >
                                <Check className={`w-3 h-3 flex-shrink-0 ${tickerGroupBy === key ? "opacity-100 text-primary" : "opacity-0"}`} />
                                <span className="truncate" title={c.name}>{c.name}</span>
                              </button>
                            );
                          })}
                        </PopoverContent>
                      </Popover>
                    );
                  })()}
                </div>
              </div>
              {/* Yahoo free-form ticker search + add */}
              <div className="flex items-center gap-1">
                <Popover open={yahooDropdownOpen && yahooQuery.trim().length > 0} onOpenChange={setYahooDropdownOpen}>
                  <PopoverTrigger asChild>
                    <div className="relative flex-1">
                      <Globe className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-sky-400 pointer-events-none" />
                      <Input
                        placeholder="Any symbol (AAPL)…"
                        value={yahooQuery}
                        onChange={(e) => {
                          setYahooQuery(e.target.value.toUpperCase());
                          setYahooDropdownOpen(true);
                        }}
                        onFocus={() => {
                          if (yahooQuery.trim().length > 0) setYahooDropdownOpen(true);
                        }}
                        onKeyDown={(e) => {
                          const list = yahooResults;
                          if (e.key === "ArrowDown" && list.length > 0) {
                            e.preventDefault();
                            setYahooActiveIdx((i) => Math.min(i + 1, list.length - 1));
                            setYahooDropdownOpen(true);
                          } else if (e.key === "ArrowUp" && list.length > 0) {
                            e.preventDefault();
                            setYahooActiveIdx((i) => Math.max(i - 1, 0));
                          } else if (e.key === "Enter") {
                            e.preventDefault();
                            const hit = list[yahooActiveIdx];
                            if (hit) addYahooTicker(hit.symbol);
                            else if (yahooQuery.trim()) addYahooTicker(yahooQuery);
                          } else if (e.key === "Escape") {
                            setYahooDropdownOpen(false);
                          }
                        }}
                        className="h-7 text-xs pl-7 bg-background border-sky-500/30"
                        data-testid="yahoo-ticker-input"
                      />
                    </div>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    side="bottom"
                    sideOffset={4}
                    onOpenAutoFocus={(e) => e.preventDefault()}
                    className="p-0 w-[var(--radix-popover-trigger-width)] min-w-[260px] max-h-[280px] overflow-hidden"
                    data-testid="yahoo-ticker-dropdown"
                  >
                    {yahooSearching && yahooResults.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-muted-foreground">
                        Searching…
                      </div>
                    ) : yahooResults.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-muted-foreground">
                        No matches. Press Enter to add “{yahooQuery.trim()}” as-is.
                      </div>
                    ) : (
                      <div className="max-h-[280px] overflow-y-auto py-1">
                        {yahooResults.map((r, idx) => (
                          <button
                            key={`${r.symbol}-${idx}`}
                            type="button"
                            onMouseEnter={() => setYahooActiveIdx(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              addYahooTicker(r.symbol);
                            }}
                            className={`w-full text-left px-2 py-1 text-xs flex items-center gap-2 hover:bg-accent hover:text-accent-foreground ${idx === yahooActiveIdx ? "bg-accent text-accent-foreground" : ""}`}
                            data-testid={`yahoo-ticker-option-${r.symbol}`}
                          >
                            <span className="font-mono font-semibold text-sky-300 shrink-0 min-w-[64px]">
                              {r.symbol}
                            </span>
                            <span className="truncate flex-1">{r.name}</span>
                            {searchSourceTag(r.source) && (
                              <span className="px-1 rounded text-[9px] bg-amber-500/15 text-amber-800 dark:text-amber-300 shrink-0" title={searchSourceTag(r.source)!.title}>
                                {searchSourceTag(r.source)!.label}
                              </span>
                            )}
                            <span className="text-[10px] text-muted-foreground shrink-0">
                              {r.exchange}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </PopoverContent>
                </Popover>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2 text-xs"
                  disabled={!yahooQuery.trim()}
                  onClick={() => addYahooTicker(yahooQuery)}
                  data-testid="yahoo-ticker-add"
                  title="Add this symbol (price only)"
                >
                  <Plus className="w-3 h-3" />
                </Button>
              </div>
              <div className="space-y-0.5 max-h-[300px] overflow-y-auto">
                {yahooTickers.length > 0 && (
                  <div data-testid="yahoo-tickers-group">
                    <div className="flex items-center gap-1 w-full px-1 py-0.5 text-[11px] font-medium text-sky-400 uppercase tracking-wider">
                      <button
                        className="flex items-center gap-1 flex-1 text-left min-w-0"
                        onClick={() => toggleGroup("__yahoo__")}
                        data-testid="group-toggle-yahoo"
                      >
                        {expandedGroups.has("__yahoo__") ? (
                          <ChevronDown className="w-3 h-3 flex-shrink-0" />
                        ) : (
                          <ChevronRight className="w-3 h-3 flex-shrink-0" />
                        )}
                        <Globe className="w-3 h-3 flex-shrink-0" />
                        <span className="truncate">Price only</span>
                      </button>
                      <span className="flex-shrink-0 text-[10px] opacity-50 ml-1">
                        {yahooTickers.length}
                      </span>
                    </div>
                    {expandedGroups.has("__yahoo__") &&
                      yahooTickers.map((sym) => {
                        // Plot the BARE symbol — the data layer auto-detects an
                        // off-universe ticker and pulls daily OHLCV from the store
                        // (dataService/tickerData fallbacks). A "YAHOO:" prefix id
                        // would be treated as an unknown ticker everywhere
                        // downstream and never plot.
                        const id = `YAHOO:${sym}`;
                        return (
                          <div
                            key={id}
                            className={`group flex items-center gap-2 w-full text-left px-3 py-1 text-xs rounded ${activeTicker === sym ? "bg-primary/15 text-primary" : "hover:bg-accent"}`}
                          >
                            <button
                              className="flex items-center gap-2 flex-1 min-w-0 text-left"
                              onClick={() => selectTicker(sym)}
                              data-testid={`ticker-${id}`}
                            >
                              <span className="font-mono font-semibold w-12 text-sky-300">
                                {sym}
                              </span>
                              <span className="text-muted-foreground truncate text-[10px]">
                                Price only
                              </span>
                            </button>
                            {onAddStock && activeTicker !== sym && (
                              <button
                                onClick={(e) => { e.stopPropagation(); onAddStock(sym); }}
                                className="flex items-center gap-0.5 px-1 rounded text-[10px] text-muted-foreground hover:text-primary hover:bg-primary/10"
                                title={`Add ${sym}'s price chart below the current chart (keeps the main chart)`}
                                data-testid={`yahoo-ticker-add-below-${sym}`}
                              >
                                <Plus className="w-3 h-3" /> below
                              </button>
                            )}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                removeYahooTicker(sym);
                              }}
                              className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-red-500/20 text-muted-foreground hover:text-red-800 dark:hover:text-red-400 transition-opacity"
                              title={`Remove ${sym}`}
                              data-testid={`yahoo-ticker-remove-${sym}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                  </div>
                )}
                {filteredGroups.map(([groupName, items]) => (
                  <div key={groupName}>
                    <div
                      className="flex items-center gap-1 w-full px-1 py-0.5 text-[11px] font-medium text-muted-foreground uppercase tracking-wider hover:text-foreground"
                      data-testid={`group-${groupName}`}
                    >
                      <button
                        className="flex items-center gap-1 flex-1 text-left min-w-0"
                        onClick={() => toggleGroup(groupName)}
                        data-testid={`group-toggle-${groupName}`}
                      >
                        {expandedGroups.has(groupName) ? (
                          <ChevronDown className="w-3 h-3 flex-shrink-0" />
                        ) : (
                          <ChevronRight className="w-3 h-3 flex-shrink-0" />
                        )}
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {tickerGroupBy === "subindustry" ? groupName.replace(" Equity REITs", "") : groupName}
                        </span>
                      </button>
                      <span className="flex-shrink-0 text-[10px] opacity-50 ml-1">
                        {items.length}
                      </span>
                    </div>
                    {expandedGroups.has(groupName) &&
                      items.map((t) => (
                        <button
                          key={t.ticker}
                          className={`flex items-center gap-2 w-full text-left px-3 py-1 text-xs rounded ${
                            activeTicker === t.ticker
                              ? "bg-primary/15 text-primary"
                              : "hover:bg-accent"
                          }`}
                          onClick={() => selectTicker(t.ticker)}
                          data-testid={`ticker-${t.ticker}`}
                        >
                          <span className="font-mono font-semibold w-12">
                            {t.ticker}
                          </span>
                          <span className="text-muted-foreground truncate text-[11px]">
                            {t.name
                              .replace(", Inc.", "")
                              .replace(" Inc.", "")
                              .replace(" Inc", "")}
                          </span>
                        </button>
                      ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Series Selection with Add Mode */}
          <SectionHeader
            title="Pick Series"
            icon={<Activity className="w-3.5 h-3.5" />}
            section="series"
            isOpen={openSections.has("series")}
            onToggle={() => toggleSection("series")}
          />
          {openSections.has("series") && (
            <div className="px-2 pb-2 space-y-2">
              {/* Series ticker picker — independent of carousel */}
              <Popover open={seriesTickerOpen} onOpenChange={setSeriesTickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full h-7 justify-between px-2 text-[11px] font-mono"
                    data-testid="series-ticker-picker"
                  >
                    {seriesTicker ? tickerDisplayName(seriesTicker) : "Select ticker"}
                    <ChevronsUpDown className="w-3 h-3 ml-1 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto min-w-[300px] max-w-[520px] p-0" align="start">
                  {/* Workbook + Global + Yahoo (docs/charts-compare-stocks-plan.md C2): any stock can be
                      picked here, then its metrics added below. */}
                  <StockSymbolPicker
                    tickers={tickers as any[]}
                    selected={seriesTicker}
                    onPick={(sym) => { setSeriesTicker(sym); setSeriesTickerOpen(false); }}
                    testIdPrefix="series-ticker"
                  />
                </PopoverContent>
              </Popover>

              {seriesTicker ? (
                <>

                  {/* Add mode controls */}
                  <div className="space-y-1.5 p-2 rounded bg-accent/30 border border-border/50">
                    <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                      Add mode
                    </div>
                    <Select
                      value={addMode}
                      onValueChange={(v) => setAddMode(v as AddMode)}
                    >
                      <SelectTrigger
                        className="h-6 text-[11px]"
                        data-testid="add-mode"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="new-each">
                          New pane per series
                        </SelectItem>
                        <SelectItem value="new-all">
                          New pane (all together)
                        </SelectItem>
                        <SelectItem value="overlay">
                          Overlay on pane
                        </SelectItem>
                      </SelectContent>
                    </Select>
                    {addMode === "overlay" && panes.length > 0 && (
                      <Select
                        value={targetPane}
                        onValueChange={setTargetPane}
                      >
                        <SelectTrigger
                          className="h-6 text-[11px]"
                          data-testid="target-pane"
                        >
                          <SelectValue placeholder="Target pane" />
                        </SelectTrigger>
                        <SelectContent>
                          {panes.map((p) => (
                            <SelectItem key={p.id} value={String(p.id)}>
                              {p.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>

                  <div className="relative">
                    <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                    <Input
                      placeholder="Search metrics..."
                      value={metricSearch}
                      onChange={(e) => setMetricSearch(e.target.value)}
                      className="h-7 text-xs pl-7 bg-background"
                      data-testid="metric-search"
                    />
                  </div>
                  <MetricFamilyTabs scope={metricFamilyScope} onChange={pickMetricFamily} counts={familyCounts} tabs={familyTabs} />
                  {metricFamilyScope !== "all" && familyCounts[metricFamilyScope] === 0 && (
                    <div className="text-[10px] text-muted-foreground" data-testid="metric-family-empty">
                      No {familyLabel(metricFamilyScope)} series{metricSearch ? " match" : ` for ${tickerDisplayName(seriesTicker)}`} —{" "}
                      <button className="underline underline-offset-2 hover:text-foreground" onClick={() => pickMetricFamily("all")}>show all</button>
                    </div>
                  )}
                  <div className="text-[10px] text-muted-foreground">
                    Click to add/remove series for <span className="font-mono font-semibold text-primary">{tickerDisplayName(seriesTicker)}</span>
                  </div>
                  {tickerDataEnds && (
                    <div className="text-[10px] text-amber-700 dark:text-amber-500" data-testid="series-ticker-stale">
                      Data for {tickerDisplayName(seriesTicker)} ends {tickerDataEnds}
                    </div>
                  )}
                  {(staleSeriesCount > 0 || hasFundamentals) && (
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                      {staleSeriesCount > 0 && (
                        <button
                          className="text-[10px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                          onClick={() => setShowStaleSeries((v) => !v)}
                          data-testid="toggle-stale-series"
                        >
                          {showStaleSeries ? "Hide" : "Show"} {staleSeriesCount} stale series
                        </button>
                      )}
                      {hasFundamentals && (
                        <button
                          className="text-[10px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                          onClick={() => setShowTransforms(!showTransforms)}
                          title="List the QoQ / YoY / 2Y × % / Δpts / Δbps variants under every fundamental, here and in every other metric picker"
                          data-testid="toggle-transforms"
                        >
                          {showTransforms ? "Hide" : "Show"} fundamental transforms
                        </button>
                      )}
                    </div>
                  )}
                  <div className="space-y-1 max-h-[400px] overflow-y-auto">
                    {Object.entries(filteredMetrics).map(([cat, metrics]) => {
                      const catCollapsed = collapsedMetricCats.has(cat) && !metricSearch;
                      return (
                      <div key={cat}>
                        <button
                          className="flex items-center gap-1 w-full text-left text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-1 py-0.5 rounded hover:bg-accent hover:text-foreground"
                          onClick={() => toggleMetricCat(cat)}
                          data-testid={`metric-cat-${cat}`}
                        >
                          <ChevronDown className={`w-3 h-3 flex-shrink-0 transition-transform ${catCollapsed ? "-rotate-90" : ""}`} />
                          <span className="min-w-0 [overflow-wrap:anywhere]">{cat}</span>
                          <span className="ml-auto font-mono text-[9px] opacity-60">{metrics.length}</span>
                        </button>
                        {!catCollapsed && metrics.map((m) => {
                          const plottedCount = plottedSeries.filter(
                            (s) =>
                              s.ticker === seriesTicker && s.metric === m
                          ).length;
                          const plottedItem = plottedSeries.find(
                            (s) =>
                              s.ticker === seriesTicker && s.metric === m
                          );
                          const stale = isStaleSeries(m);
                          const lastIdx = coverage?.get(m);
                          // Parsed fundamentals get a ƒ trailer: QoQ / YoY / 2Y
                          // × % / Δpts / Δbps as a new series (docs/fundamentals-parser-plan.md).
                          const isFundamental = fundamentalInfo(m)?.kind === "fundamental";
                          return (
                            <div key={m} className="flex items-center gap-0.5">
                            <button
                              className={`flex items-center flex-1 min-w-0 text-left px-2 py-0.5 text-xs rounded ${
                                plottedCount > 0
                                  ? "bg-primary/10 text-primary"
                                  : "hover:bg-accent"
                              } ${stale ? "opacity-50" : ""}`}
                              disabled={loading}
                              onClick={() => {
                                addMetricForTicker(seriesTicker, m);
                              }}
                              data-testid={`metric-${m}`}
                              data-stale={stale ? "1" : undefined}
                              title={stale && lastIdx !== undefined ? `${m} — stale, last data ${axisDates[lastIdx] ?? "?"}` : m}
                            >
                              {plottedCount > 0 ? (
                                <span
                                  className="w-2 h-2 rounded-full mr-2 flex-shrink-0"
                                  style={{
                                    backgroundColor: plottedItem?.color,
                                  }}
                                />
                              ) : (
                                <Plus className="w-3 h-3 mr-2 flex-shrink-0 opacity-30" />
                              )}
                              <span className="min-w-0 [overflow-wrap:anywhere]">{m}</span>
                              {plottedCount > 1 && (
                                <span className="ml-auto text-[10px] font-mono bg-primary/20 text-primary px-1 rounded">
                                  ×{plottedCount}
                                </span>
                              )}
                            </button>
                            {isFundamental && (
                              <Popover open={transformFor === m} onOpenChange={(o) => setTransformFor(o ? m : null)}>
                                <PopoverTrigger asChild>
                                  <button
                                    className={`flex-shrink-0 w-5 h-5 rounded text-[11px] font-serif italic ${transformFor === m ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground hover:bg-accent"}`}
                                    title="Derive QoQ / YoY / 2Y change (%, Δpts, Δbps)"
                                    disabled={loading}
                                    data-testid={`metric-transform-${m}`}
                                  >
                                    ƒ
                                  </button>
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-0" align="end">
                                  <TransformPicker
                                    metric={m}
                                    onApply={(name) => { setTransformFor(null); addMetricForTicker(seriesTicker, name); }}
                                  />
                                </PopoverContent>
                              </Popover>
                            )}
                            </div>
                          );
                        })}
                      </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="text-xs text-muted-foreground py-4 text-center">
                  Select a ticker above to browse metrics
                </div>
              )}
            </div>
          )}

          {/* Current Layout — grouped by pane */}
          <SectionHeader
            title="Current Layout"
            icon={<Layers className="w-3.5 h-3.5" />}
            section="layout"
            isOpen={openSections.has("layout")}
            onToggle={() => toggleSection("layout")}
          />
          {openSections.has("layout") && (
            <div className="px-2 pb-2 space-y-2">
              {panes.length === 0 ? (
                <div className="text-xs text-muted-foreground py-2 text-center">
                  No panes
                </div>
              ) : (
                <>
                  <div className="flex justify-end mb-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 text-[11px] text-destructive hover:text-destructive"
                      onClick={onClearAll}
                      data-testid="clear-all"
                    >
                      <Trash2 className="w-3 h-3 mr-1" />
                      Clear All
                    </Button>
                  </div>
                  {panes.map((pane, paneIdx) => (
                    <div
                      key={pane.id}
                      onDragOver={(e) => {
                        if (dragPaneId === null) return;
                        e.preventDefault();
                        if (dragOverPaneId !== pane.id) setDragOverPaneId(pane.id);
                      }}
                      onDragLeave={() =>
                        setDragOverPaneId((cur) => (cur === pane.id ? null : cur))
                      }
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragPaneId !== null && dragPaneId !== pane.id) {
                          onReorderPanes(dragPaneId, pane.id);
                        }
                        setDragPaneId(null);
                        setDragOverPaneId(null);
                      }}
                      className={`border rounded p-1.5 space-y-0.5 transition-colors ${
                        dragOverPaneId === pane.id && dragPaneId !== null && dragPaneId !== pane.id
                          ? "border-primary bg-primary/5"
                          : "border-border/50"
                      } ${dragPaneId === pane.id ? "opacity-50" : ""}`}
                      data-testid={`layout-pane-${pane.id}`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1 min-w-0">
                          {/* Drag handle — reorder plots by dragging this */}
                          <span
                            draggable
                            onDragStart={(e) => {
                              setDragPaneId(pane.id);
                              e.dataTransfer.effectAllowed = "move";
                              // Firefox requires data to be set for a drag to begin.
                              try { e.dataTransfer.setData("text/plain", String(pane.id)); } catch {}
                            }}
                            onDragEnd={() => { setDragPaneId(null); setDragOverPaneId(null); }}
                            className="cursor-grab active:cursor-grabbing text-muted-foreground dark:text-muted-foreground/85 hover:text-muted-foreground flex-shrink-0"
                            title="Drag to reorder plots"
                            data-testid={`drag-pane-${pane.id}`}
                          >
                            <GripVertical className="w-3 h-3" />
                          </span>
                          <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider truncate">
                            {pane.label}
                          </span>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-5 w-5 p-0 text-destructive hover:text-destructive flex-shrink-0"
                          onClick={() => onRemovePane(pane.id)}
                          data-testid={`remove-pane-${pane.id}`}
                        >
                          <X className="w-3 h-3" />
                        </Button>
                      </div>
                      {/* Active indicators on this pane. Subplot chips (RSI, ROC,
                          registry sub-panes, …) toggle the subplot's visibility —
                          hidden ones dim + strike through, state is preserved. */}
                      {/* Active-indicator chips (shared with the Pairs panel) — show/hide,
                          hover X delete, menu (solo / labels / px-line / delete), clear-all. */}
                      <IndicatorChipsRow
                        ind={indicatorsMap?.[pane.id]}
                        idKey={pane.id}
                        onToggleSubChart={onToggleSubChart ? (t) => onToggleSubChart(pane.id, t) : undefined}
                        onDelete={onDeleteIndicator ? (del) => onDeleteIndicator(pane.id, del) : undefined}
                        onBadgeChrome={onBadgeChrome ? (del, patch) => onBadgeChrome(pane.id, del, patch) : undefined}
                        onSetHiddenSubCharts={onSetHiddenSubCharts ? (h) => onSetHiddenSubCharts(pane.id, h) : undefined}
                        onClearIndicators={onClearIndicators ? () => onClearIndicators(pane.id) : undefined}
                      />
                      {(seriesByPane[pane.id] || []).map((s) => (
                        <div key={s.id} className="rounded hover:bg-accent group" data-testid={`layout-series-${s.id}`}>
                          <div className="flex items-center gap-1 px-1 py-0.5 text-xs">
                            {/* Color swatch — click to open style popover */}
                            <Popover>
                              <PopoverTrigger asChild>
                                <button
                                  className="w-2.5 h-2.5 rounded-sm flex-shrink-0 ring-1 ring-ink/10 hover:ring-ink/30 transition-all cursor-pointer"
                                  style={{ backgroundColor: s.color }}
                                  title="Change color & style"
                                  data-testid={`series-style-${s.id}`}
                                />
                              </PopoverTrigger>
                              <PopoverContent side="right" align="start" className="w-52 p-2 space-y-2" sideOffset={8}>
                                <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">
                                  Series Style
                                </div>
                                {/* Color */}
                                <div className="space-y-1">
                                  <label className="text-[10px] text-muted-foreground">Color</label>
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="color"
                                      value={s.color}
                                      onChange={(e) => onUpdateSeries(s.id, { color: e.target.value })}
                                      className="w-6 h-6 rounded cursor-pointer border-0 p-0 bg-transparent"
                                      data-testid={`color-picker-${s.id}`}
                                    />
                                    {/* Quick color swatches */}
                                    {["#0ea5e9","#22c55e","#f59e0b","#a855f7","#ef4444","#06b6d4","#f97316","#ec4899","#ffffff","#6366f1"].map(c => (
                                      <button
                                        key={c}
                                        className={`w-4 h-4 rounded-sm ring-1 transition-all ${
                                          s.color === c ? "ring-ink scale-110" : "ring-ink/20 hover:ring-ink/50"
                                        }`}
                                        style={{ backgroundColor: c }}
                                        onClick={() => onUpdateSeries(s.id, { color: c })}
                                      />
                                    ))}
                                  </div>
                                </div>
                                {/* Line Width */}
                                <div className="space-y-1">
                                  <label className="text-[10px] text-muted-foreground">Line Width</label>
                                  <div className="flex items-center gap-1">
                                    {[1, 2, 3, 4].map(w => (
                                      <button
                                        key={w}
                                        className={`flex-1 h-7 rounded text-[10px] font-mono transition-all ${
                                          (s.lineWidth ?? 2) === w
                                            ? "bg-primary text-primary-foreground"
                                            : "bg-accent hover:bg-accent/80 text-muted-foreground"
                                        }`}
                                        onClick={() => onUpdateSeries(s.id, { lineWidth: w })}
                                        data-testid={`linewidth-${w}-${s.id}`}
                                      >
                                        {w}px
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                {/* Line Style */}
                                <div className="space-y-1">
                                  <label className="text-[10px] text-muted-foreground">Line Style</label>
                                  <div className="flex items-center gap-1">
                                    {[
                                      { value: 0, label: "Solid", preview: "─── " },
                                      { value: 1, label: "Dotted", preview: "····" },
                                      { value: 2, label: "Dashed", preview: "- - -" },
                                      { value: 3, label: "LgDash", preview: "— —" },
                                    ].map(st => (
                                      <button
                                        key={st.value}
                                        className={`flex-1 h-7 rounded text-[10px] font-mono transition-all ${
                                          (s.lineStyle ?? 0) === st.value
                                            ? "bg-primary text-primary-foreground"
                                            : "bg-accent hover:bg-accent/80 text-muted-foreground"
                                        }`}
                                        onClick={() => onUpdateSeries(s.id, { lineStyle: st.value })}
                                        title={st.label}
                                        data-testid={`linestyle-${st.value}-${s.id}`}
                                      >
                                        {st.preview}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </PopoverContent>
                            </Popover>
                            <span className="truncate flex-1 font-mono text-[11px]">
                              {s.label}
                            </span>
                            {/* Move this series to the pane above / below */}
                            <button
                              className="p-0.5 text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground disabled:opacity-20 disabled:hover:text-muted-foreground dark:disabled:hover:text-muted-foreground/85"
                              disabled={paneIdx === 0}
                              onClick={() => onMoveSeriesToPane(s.id, panes[paneIdx - 1].id)}
                              title="Move to pane above"
                              data-testid={`move-series-up-${s.id}`}
                            >
                              <ChevronUp className="w-3 h-3" />
                            </button>
                            <button
                              className="p-0.5 text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground disabled:opacity-20 disabled:hover:text-muted-foreground dark:disabled:hover:text-muted-foreground/85"
                              disabled={paneIdx === panes.length - 1}
                              onClick={() => onMoveSeriesToPane(s.id, panes[paneIdx + 1].id)}
                              title="Move to pane below"
                              data-testid={`move-series-down-${s.id}`}
                            >
                              <ChevronDown className="w-3 h-3" />
                            </button>
                            {/* Duplicate this series into a brand-new pane (copy, not move) */}
                            <button
                              className="opacity-0 group-hover:opacity-100 p-0.5 text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground"
                              onClick={() => onDuplicateSeries(s.id)}
                              title="Duplicate to new pane"
                              data-testid={`duplicate-series-${s.id}`}
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                            <button
                              className="opacity-0 group-hover:opacity-100 p-0.5"
                              onClick={() => onToggleVisibility(s.id)}
                              title={s.visible ? "Hide series" : "Show series"}
                              aria-label={s.visible ? "Hide series" : "Show series"}
                            >
                              {s.visible ? (
                                <Eye className="w-3 h-3" />
                              ) : (
                                <EyeOff className="w-3 h-3 text-muted-foreground" />
                              )}
                            </button>
                            <button
                              className="opacity-0 group-hover:opacity-100 p-0.5 text-destructive"
                              onClick={() => onRemoveSeries(s.id)}
                              title="Remove series"
                              aria-label="Remove series"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                          <SeriesDisplayControls
                            series={s}
                            chartConfig={chartConfig}
                            activeTicker={activeTicker}
                            paneFreq={pane.freq}
                            onUpdate={(patch) => onUpdateSeries(s.id, patch)}
                          />
                        </div>
                      ))}
                      {(seriesByPane[pane.id] || []).length === 0 && (
                        <div className="text-[10px] text-muted-foreground dark:text-muted-foreground/85 px-1">
                          Empty
                        </div>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}

          {/* Macro Overlay */}
          <SectionHeader
            title="Macro Overlay"
            icon={<Globe className="w-3.5 h-3.5" />}
            section="macro"
            isOpen={openSections.has("macro")}
            onToggle={() => toggleSection("macro")}
          />
          {openSections.has("macro") && (
            <MacroOverlaySection
              panes={panes}
              plottedSeries={plottedSeries}
              macroOverlaySearch={macroOverlaySearch}
              onMacroOverlaySearchChange={setMacroOverlaySearch}
              macroOverlayLoading={macroOverlayLoading}
              setMacroOverlayLoading={setMacroOverlayLoading}
              macroOverlayPane={macroOverlayPane}
              onMacroOverlayPaneChange={setMacroOverlayPane}
              macroCollapsed={macroCollapsed}
              onToggleMacroCollapsed={(cat: string) => {
                setMacroCollapsed(prev => {
                  const next = new Set(prev);
                  if (next.has(cat)) next.delete(cat); else next.add(cat);
                  return next;
                });
              }}
              onAddFormulaSeries={onAddFormulaSeries}
            />
          )}

          {/* Baskets */}
          <SectionHeader
            title="Baskets"
            icon={<Layers className="w-3.5 h-3.5" />}
            section="baskets"
            isOpen={openSections.has("baskets")}
            onToggle={() => toggleSection("baskets")}
          />
          {openSections.has("baskets") && (
            <div className="px-2 pb-2 space-y-2">
              {(() => {
                const basketRow = (b: (typeof baskets)[number]) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between gap-1.5 px-1.5 py-1 rounded border border-border/40 bg-muted/20"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-xs text-foreground truncate">{b.name}</div>
                      <div className="text-[9px] text-muted-foreground truncate">
                        {b.tickers.length} ticker{b.tickers.length === 1 ? "" : "s"}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 text-[10px] px-1.5 text-primary hover:text-primary"
                      onClick={() => selectTicker(`BASKET:${b.id}`)}
                      title="Plot this basket on the chart"
                    >
                      <LineChart className="w-3 h-3 mr-1" />
                      Plot
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 text-[10px] px-1.5"
                      onClick={() => setInspectBasketId(b.id)}
                      title="Inspect this basket: metric math and weights breakdown"
                      data-testid={`basket-inspect-${b.id}`}
                    >
                      Inspect
                    </Button>
                  </div>
                );
                return (
                  <>
                    {/* My baskets */}
                    <div className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground pt-0.5">
                      My baskets ({userBaskets.length})
                    </div>
                    {userBaskets.length === 0 ? (
                      <div className="text-[10px] text-muted-foreground text-center py-1.5">
                        Saved baskets appear here.
                      </div>
                    ) : (
                      <div className="space-y-1">{userBaskets.map(basketRow)}</div>
                    )}

                    {/* Auto baskets, grouped by kind (same grouping as Baskets tab) */}
                    {autoBasketsList.length > 0 && (
                      <div data-testid="sidebar-auto-baskets">
                        <button
                          type="button"
                          onClick={() => setAutoBasketsOpen((v) => !v)}
                          className="flex items-center gap-1 text-[9px] font-mono uppercase tracking-wider text-muted-foreground hover:text-foreground py-1"
                          data-testid="sidebar-auto-baskets-toggle"
                        >
                          {autoBasketsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                          Auto baskets ({autoBasketsList.length})
                        </button>
                        {autoBasketsOpen && (
                          <div className="space-y-1">
                            {autoBasketGroups.map(([groupKey, groupList]) => {
                              const open = openAutoBasketGroups.has(groupKey);
                              return (
                                <div key={groupKey}>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOpenAutoBasketGroups((prev) => {
                                        const next = new Set(prev);
                                        next.has(groupKey) ? next.delete(groupKey) : next.add(groupKey);
                                        return next;
                                      })
                                    }
                                    className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground py-0.5"
                                    data-testid={`sidebar-auto-group-${groupKey.replace(/\s+/g, "-")}`}
                                  >
                                    {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                                    {AUTO_BASKET_GROUP_LABELS[groupKey] ?? groupKey}
                                    <span className="font-mono text-muted-foreground dark:text-muted-foreground/85">({groupList.length})</span>
                                  </button>
                                  {open && <div className="space-y-1 pl-3">{groupList.map(basketRow)}</div>}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                );
              })()}
              <BasketMetricInspector
                basket={inspectBasket}
                open={inspectBasketId !== null}
                onClose={() => setInspectBasketId(null)}
              />
            </div>
          )}

          {/* Compare */}
          <SectionHeader
            title="Compare"
            icon={<BarChart3 className="w-3.5 h-3.5" />}
            section="compare"
            isOpen={openSections.has("compare")}
            onToggle={() => toggleSection("compare")}
          />
          {openSections.has("compare") && (
            <div className="px-2 pb-2 space-y-2">
              <ChartsComparePanel
                tickers={tickers}
                plottedSeries={plottedSeries}
                onAddSeriesWithMode={onAddSeriesWithMode}
                onRemoveSeries={onRemoveSeries}
                activeTicker={activeTicker}
              />
            </div>
          )}

          {/* Pairs & Formula / Series Builder (bundle section id: "pairs") */}
          <SectionHeader
            title="Pairs & Formula"
            icon={<Calculator className="w-3.5 h-3.5" />}
            section="pairs"
            isOpen={openSections.has("pairs")}
            onToggle={() => toggleSection("pairs")}
          />
          {openSections.has("pairs") && (
            <PairsFormulaSection
              tickers={tickers}
              allMetrics={allMetrics}
              plottedSeries={plottedSeries}
              panes={panes}
              onAddFormulaSeries={onAddFormulaSeries}
            />
          )}


        </div>
      </ScrollArea>
    </div>
  );
}

// ── Macro Overlay Section ──
const MACRO_FREQ_WORD: Record<string, string> = { D: "daily", W: "weekly", M: "monthly", Q: "quarterly" };
const MACRO_OVERLAY_COLORS = [
  "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4", "#ec4899",
  "#14b8a6", "#f97316", "#84cc16", "#e879f9", "#22c55e",
];

function MacroOverlaySection({
  panes,
  plottedSeries,
  macroOverlaySearch,
  onMacroOverlaySearchChange,
  macroOverlayLoading,
  setMacroOverlayLoading,
  macroOverlayPane,
  onMacroOverlayPaneChange,
  macroCollapsed,
  onToggleMacroCollapsed,
  onAddFormulaSeries,
}: {
  panes: PaneInfo[];
  plottedSeries: PlottedSeries[];
  macroOverlaySearch: string;
  onMacroOverlaySearchChange: (s: string) => void;
  macroOverlayLoading: boolean;
  setMacroOverlayLoading: (b: boolean) => void;
  macroOverlayPane: string;
  onMacroOverlayPaneChange: (s: string) => void;
  macroCollapsed: Set<string>;
  onToggleMacroCollapsed: (cat: string) => void;
  onAddFormulaSeries: (series: PlottedSeries, targetPaneId?: number) => void;
}) {
  // Fetch macro catalog from backend
  const { data: catalog } = useQuery<MacroSeriesMeta[]>({
    queryKey: ["/api/macro/catalog"],
  });

  const CATEGORY_ORDER = ["Rates", "Housing", "Labor", "Inflation", "Economy", "Commodities", "Markets"];

  const categorized = useMemo(() => {
    if (!catalog) return {};
    const map: Record<string, MacroSeriesMeta[]> = {};
    for (const s of catalog) {
      if (!map[s.category]) map[s.category] = [];
      map[s.category].push(s);
    }
    return map;
  }, [catalog]);

  const filteredCategorized = useMemo(() => {
    if (!macroOverlaySearch) return categorized;
    const q = macroOverlaySearch.toLowerCase();
    const result: Record<string, MacroSeriesMeta[]> = {};
    for (const [cat, items] of Object.entries(categorized)) {
      const filtered = items.filter(s =>
        s.label.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)
      );
      if (filtered.length > 0) result[cat] = filtered;
    }
    return result;
  }, [categorized, macroOverlaySearch]);

  // Already-overlaid macro series
  const overlaidMacroIds = useMemo(() => {
    return new Set(plottedSeries.filter(s => s.id.startsWith("macro:")).map(s => s.id.replace("macro:", "")));
  }, [plottedSeries]);

  const addMacroOverlay = useCallback(async (meta: MacroSeriesMeta) => {
    setMacroOverlayLoading(true);
    try {
      const resp = await apiRequest("GET", `/api/macro/series?ids=${meta.id}`);
      const result = await resp.json();
      const entry = result[meta.id];
      if (!entry || entry.data.length === 0) {
        setMacroOverlayLoading(false);
        return;
      }

      const colorIdx = plottedSeries.filter(s => s.id.startsWith("macro:")).length;
      const series: PlottedSeries = {
        id: `macro:${meta.id}`,
        ticker: "MACRO",
        metric: meta.id,
        color: MACRO_OVERLAY_COLORS[colorIdx % MACRO_OVERLAY_COLORS.length],
        paneIndex: 0,
        data: entry.data,
        visible: true,
        label: `\u{1F310} ${meta.label}`,
      };

      const tgtPaneId = macroOverlayPane !== "new" ? parseInt(macroOverlayPane) : undefined;
      onAddFormulaSeries(series, tgtPaneId);
    } catch (e) {
      console.error("Failed to load macro overlay", e);
    }
    setMacroOverlayLoading(false);
  }, [macroOverlayPane, plottedSeries, onAddFormulaSeries, setMacroOverlayLoading]);

  return (
    <div className="px-2 pb-2 space-y-2">
      {/* Target pane selector */}
      <div className="space-y-1 p-2 rounded bg-accent/30 border border-border/50">
        <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
          Overlay target
        </div>
        <Select value={macroOverlayPane} onValueChange={onMacroOverlayPaneChange}>
          <SelectTrigger className="h-6 text-[11px]" data-testid="macro-overlay-pane">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="new">New pane</SelectItem>
            {panes.map(p => (
              <SelectItem key={p.id} value={String(p.id)}>{p.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
        <Input
          placeholder="Search macro series..."
          value={macroOverlaySearch}
          onChange={(e) => onMacroOverlaySearchChange(e.target.value)}
          className="h-7 text-xs pl-7 bg-background"
          data-testid="macro-overlay-search"
        />
      </div>

      <div className="text-[10px] text-muted-foreground">
        Click to overlay FRED series on charts
      </div>

      {/* Series list grouped by category */}
      <div className="space-y-0.5 max-h-[300px] overflow-y-auto">
        {!catalog ? (
          <div className="text-xs text-muted-foreground text-center py-2">Loading catalog...</div>
        ) : (
          CATEGORY_ORDER.filter(cat => filteredCategorized[cat]).map(cat => (
            <div key={cat}>
              <button
                className="flex items-center gap-1.5 w-full text-left px-1 py-0.5 hover:bg-accent/50"
                onClick={() => onToggleMacroCollapsed(cat)}
              >
                {macroCollapsed.has(cat) ? (
                  <ChevronRight className="w-3 h-3 text-muted-foreground" />
                ) : (
                  <ChevronDown className="w-3 h-3 text-muted-foreground" />
                )}
                <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                  {cat}
                </span>
                <span className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 ml-auto">
                  {filteredCategorized[cat]?.filter(s => overlaidMacroIds.has(s.id)).length || 0}/
                  {filteredCategorized[cat]?.length || 0}
                </span>
              </button>
              {!macroCollapsed.has(cat) && filteredCategorized[cat]?.map(s => {
                const isOverlaid = overlaidMacroIds.has(s.id);
                return (
                  <button
                    key={s.id}
                    className={`flex items-center w-full text-left px-3 py-0.5 text-xs rounded ${
                      isOverlaid ? "bg-amber-500/10 text-amber-800 dark:text-amber-400" : "hover:bg-accent"
                    }`}
                    disabled={macroOverlayLoading}
                    onClick={() => addMacroOverlay(s)}
                    data-testid={`macro-overlay-${s.id}`}
                  >
                    {isOverlaid ? (
                      <span className="w-2 h-2 rounded-full mr-2 flex-shrink-0 bg-amber-400" />
                    ) : (
                      <Plus className="w-3 h-3 mr-2 flex-shrink-0 opacity-30" />
                    )}
                    <span className="truncate flex-1">{s.label}</span>
                    {s.lastObs && (
                      <span
                        className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 font-mono ml-1 whitespace-nowrap"
                        title={`Latest reading: ${s.lastObs}${s.freq ? ` (${MACRO_FREQ_WORD[s.freq] ?? s.freq})` : ""}`}
                        data-testid={`macro-overlay-lastobs-${s.id}`}
                      >
                        {macroListDate(s.lastObs, s.freq ?? "")}
                      </span>
                    )}
                    <span className="text-[9px] text-muted-foreground dark:text-muted-foreground/85 font-mono ml-1">{s.freq}</span>
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ── Pairs & Formula builder (arithmetic + pair-math) ──
const PF_DERIVED_NEEDS_WIN: Record<string, boolean> = {
  zscore: true, correlation: true, beta: true, r2: true,
};

function PairsFormulaSection({
  tickers,
  allMetrics,
  plottedSeries,
  panes,
  onAddFormulaSeries,
}: {
  tickers: TickerMeta[];
  allMetrics: string[];
  plottedSeries: PlottedSeries[];
  panes: PaneInfo[];
  onAddFormulaSeries: (series: PlottedSeries, targetPaneId?: number) => void;
}) {
  const [mode, setMode] = useState<"arithmetic" | "pair">("arithmetic");
  const [legA, setLegA] = useState("");
  const [legB, setLegB] = useState("");
  const [metricA, setMetricA] = useState("close");
  const [metricB, setMetricB] = useState("close");
  const [operator, setOperator] = useState("+");
  const [rightSide, setRightSide] = useState<"series" | "number">("series");
  const [constant, setConstant] = useState("");
  const [label, setLabel] = useState("");
  const [output, setOutput] = useState<DerivedType>("olsResidZ");
  const [zwin, setZwin] = useState(60);
  const [betaLookback, setBetaLookback] = useState(52);
  const [spreadZwin, setSpreadZwin] = useState(8);
  const [olsResidWin, setOlsResidWin] = useState(52);
  const [bandMode, setBandMode] = useState<"static" | "expanding">("static");
  const [paneTarget, setPaneTarget] = useState("new");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [legAOpen, setLegAOpen] = useState(false);
  const [legBOpen, setLegBOpen] = useState(false);

  // ── Correlation lead-lag tools (shown when Pair Math output = Correlation) ──
  const isCorr = mode === "pair" && output === "correlation";
  const [tfA, setTfA] = useState<DataTransform>("raw");
  const [tfB, setTfB] = useState<DataTransform>("raw");
  const [tfWinA, setTfWinA] = useState(252);
  const [tfWinB, setTfWinB] = useState(252);
  const [lagBars, setLagBars] = useState(0);
  const [lagMax, setLagMax] = useState(60);
  const [scanning, setScanning] = useState(false);
  const [scanData, setScanData] = useState<LagRow[]>([]);
  // Raw fetched legs, cached by leg/metric key so transform/lag tweaks don't refetch.
  const [rawA, setRawA] = useState<TV[] | null>(null);
  const [rawB, setRawB] = useState<TV[] | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  // Presets
  const [presetsTick, setPresetsTick] = useState(0);
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [presetName, setPresetName] = useState("");
  // Computed "Attr: …" legs (correlation only) — settings shared by both legs.
  const basisFamilies = useBasisFamilies();
  const [attrWin, setAttrWin] = useState(DEFAULT_ATTR_OPTS.win);
  const [attrBasis, setAttrBasis] = useState<BasisMode>(DEFAULT_ATTR_OPTS.basis);
  const [attrPeriod, setAttrPeriod] = useState<BasisPeriod>(DEFAULT_ATTR_OPTS.period);
  const anyAttr = isAttrMetric(metricA) || isAttrMetric(metricB);

  // Attr settings join the key only when a leg uses them, so the cached legs
  // reload after a window/basis/period change.
  const corrKey = `${legA}|${metricA}|${legB}|${metricB}${anyAttr ? `|${attrWin}|${attrBasis}|${attrPeriod}` : ""}`;
  const corrLoaded = !!rawA && !!rawB && loadedKey === corrKey;

  const transformedA = useMemo(
    () => (rawA ? applyTransform(rawA as any, tfA, tfWinA) : []),
    [rawA, tfA, tfWinA],
  );
  const transformedB = useMemo(
    () => (rawB ? applyTransform(rawB as any, tfB, tfWinB) : []),
    [rawB, tfB, tfWinB],
  );
  const horizonGrid = useMemo<LagRow[]>(
    () =>
      corrLoaded ? computeHorizonGrid(transformedA as any, transformedB as any) : [],
    [corrLoaded, transformedA, transformedB],
  );
  // Re-run the lag sweep locally whenever loaded data / transforms / range change.
  useEffect(() => {
    if (!corrLoaded || !transformedA.length || !transformedB.length) {
      setScanData([]);
      return;
    }
    const { rows } = computeLagScan(transformedA as any, transformedB as any, lagMax);
    setScanData(rows);
  }, [corrLoaded, transformedA, transformedB, lagMax]);

  const presets = useMemo(
    // eslint-disable-next-line react-hooks/exhaustive-deps
    () => listPairsCorrPresets(),
    [presetsTick],
  );

  const outputDef = useMemo(() => DERIVED_DEFS.find((d) => d.type === output), [output]);
  const needsZWin = !!outputDef && PF_DERIVED_NEEDS_WIN[output];

  const wantsB = mode === "pair" || rightSide === "series";

  const autoLabel = useMemo(() => {
    if (mode === "arithmetic") {
      const op = operator === "*" ? "×" : operator === "/" ? "÷" : operator;
      const left = legA ? `${legA}${metricA !== "close" ? ":" + metricA : ""}` : "?";
      const right = rightSide === "number"
        ? (constant || "?")
        : legB ? `${legB}${metricB !== "close" ? ":" + metricB : ""}` : "?";
      return `${left} ${op} ${right}`;
    }
    if (!legA || !legB) return "?";
    const a = `${legA}${metricA !== "close" ? ":" + metricA : ""}`;
    const b = `${legB}${metricB !== "close" ? ":" + metricB : ""}`;
    if (output === "correlation") {
      const tfMark = (tf: DataTransform, w: number) =>
        tf === "raw" ? "" : `[${tf === "zscore" ? "Z" : "%"}${w === 0 ? "exp" : w}]`;
      // An Attr leg's own decomposition window is part of what it measures.
      const attrMark = (m: string) => (isAttrMetric(m) ? ` ${attrWin}d` : "");
      const aL = `${a}${attrMark(metricA)}${tfMark(tfA, tfWinA)}`;
      const bL = `${b}${attrMark(metricB)}${tfMark(tfB, tfWinB)}`;
      const lagS = lagBars !== 0 ? ` lag${lagBars > 0 ? "+" : ""}${lagBars}` : "";
      return `Corr(${aL}, ${bL}) ${zwin}d${lagS}`;
    }
    const suffix = needsZWin ? ` — ${outputDef?.label} (${zwin}d)` : ` — ${outputDef?.label}`;
    return `${a} / ${b}${suffix}`;
  }, [mode, operator, legA, legB, metricA, metricB, rightSide, constant, needsZWin, outputDef, zwin, output, tfA, tfB, tfWinA, tfWinB, lagBars, attrWin]);

  // Fetch a {time,value} series for a leg (close → fetchCloseSeries, Attr →
  // computed attribution path, else getMetricSeries)
  const fetchLeg = useCallback(async (ticker: string, metric: string): Promise<TV[]> => {
    if (metric === "close") {
      const cs = await fetchCloseSeries(ticker);
      return cs.map((p) => ({ time: p.time, value: p.close }));
    }
    if (isAttrMetric(metric)) {
      return loadAttrLeg(ticker, metric, { win: attrWin, basis: attrBasis, period: attrPeriod });
    }
    const ms = await getMetricSeries(ticker, metric);
    return ms.map((p: any) => ({ time: p.time, value: p.value }));
  }, [attrWin, attrBasis, attrPeriod]);

  const handleAdd = useCallback(async () => {
    setError("");
    if (!legA) { setError("Pick Leg A"); return; }
    // Attr legs are signed log-% deltas / shares — only correlation reads them
    // meaningfully (ratios, logs and spreads of them are noise).
    if (anyAttr && !(mode === "pair" && output === "correlation")) {
      setError("Attr legs work only with Pair Math › Correlation");
      return;
    }
    if (mode === "arithmetic") {
      if (rightSide === "series" && !legB) { setError("Pick Leg B"); return; }
      if (rightSide === "number" && constant === "") { setError("Enter a number"); return; }
    } else {
      if (!legB) { setError("Pick Leg B"); return; }
      if (legA === legB && metricA === metricB) { setError("Legs must differ"); return; }
    }

    setLoading(true);
    try {
      if (mode === "arithmetic") {
        const a = await fetchLeg(legA, metricA);
        if (a.length === 0) { setError("No data for Leg A"); setLoading(false); return; }
        let out: TV[] = [];
        if (rightSide === "number") {
          const k = parseFloat(constant);
          for (const p of a) {
            let v: number;
            switch (operator) {
              case "+": v = p.value + k; break;
              case "-": v = p.value - k; break;
              case "*": v = p.value * k; break;
              case "/": if (k === 0) continue; v = p.value / k; break;
              default: continue;
            }
            if (isFinite(v)) out.push({ time: p.time, value: v });
          }
        } else {
          const b = await fetchLeg(legB, metricB);
          if (b.length === 0) { setError("No data for Leg B"); setLoading(false); return; }
          const mapB = new Map(b.map((p) => [p.time, p.value]));
          for (const p of a) {
            const bv = mapB.get(p.time);
            if (bv === undefined) continue;
            let v: number;
            switch (operator) {
              case "+": v = p.value + bv; break;
              case "-": v = p.value - bv; break;
              case "*": v = p.value * bv; break;
              case "/": if (bv === 0) continue; v = p.value / bv; break;
              default: continue;
            }
            if (isFinite(v)) out.push({ time: p.time, value: v });
          }
        }
        if (out.length === 0) { setError("No overlapping data"); setLoading(false); return; }
        const lbl = label || autoLabel;
        const series: PlottedSeries = {
          id: `formula:${lbl}:${Date.now()}`,
          // Synthetic ticker: the data exists only here (no server source), so
          // workspace restores / ticker switches must keep it, not refetch it.
          ticker: "FORMULA",
          metric: `formula:${lbl}`,
          color: getSeriesColor(plottedSeries.length),
          paneIndex: 0,
          data: out as any,
          visible: true,
          label: lbl,
        };
        const tgt = paneTarget !== "new" ? parseInt(paneTarget) : undefined;
        onAddFormulaSeries(series, tgt);
      } else {
        // Pair math
        const a = await fetchLeg(legA, metricA);
        const b = await fetchLeg(legB, metricB);
        if (a.length === 0) { setError("No data for Leg A"); setLoading(false); return; }
        if (b.length === 0) { setError("No data for Leg B"); setLoading(false); return; }
        if (output === "correlation") {
          // Apply per-leg transform, shift A by lag, inner-join by time, roll Pearson r.
          const ta = applyTransform(a as any, tfA, tfWinA);
          const tb = applyTransform(b as any, tfB, tfWinB);
          const alC = alignByTime(shiftSeries(ta as any, lagBars), tb as any);
          const win = Math.max(2, zwin);
          if (alC.length < win + 5) {
            setError(`Need ≥${win + 5} overlapping bars; have ${alC.length}.`);
            setLoading(false);
            return;
          }
          const corr = computeRollingCorrelation(alC, win);
          if (!corr || corr.length === 0) { setError("Not enough overlapping data"); setLoading(false); return; }
          const lbl = label || autoLabel;
          const series: PlottedSeries = {
            id: `pairs:correlation:${legA}:${legB}:${Date.now()}`,
            ticker: "PAIRS", // synthetic — see the arithmetic series above
            metric: `pairs:correlation`,
            color: getSeriesColor(plottedSeries.length),
            paneIndex: 0,
            data: corr as any,
            visible: true,
            label: lbl,
          };
          const tgt = paneTarget !== "new" ? parseInt(paneTarget) : undefined;
          onAddFormulaSeries(series, tgt);
          setLoading(false);
          return;
        }
        const aligned = alignSeries(a as any, b as any, { keepNonPositive: output === "spread" });
        const win =
          output === "spreadZ" ? betaLookback :
          output === "olsResidZ" ? olsResidWin :
          zwin;
        const out = computeDerived(output, aligned, win);
        if (!out || out.length === 0) { setError("No data for this selection"); setLoading(false); return; }
        const lbl = autoLabel;
        const isZ = output === "zscore" || output === "spreadZ" || output === "olsResidZ";
        const series: PlottedSeries = {
          id: `pairs:${output}:${legA}:${legB}:${Date.now()}`,
          ticker: "PAIRS", // synthetic — see the arithmetic series above
          metric: `pairs:${output}`,
          color: getSeriesColor(plottedSeries.length),
          paneIndex: 0,
          data: out as any,
          visible: true,
          label: lbl,
          ...(isZ ? { pairsBandMode: bandMode } as any : {}),
        };
        const tgt = paneTarget !== "new" ? parseInt(paneTarget) : undefined;
        onAddFormulaSeries(series, tgt);
      }
    } catch (e: any) {
      setError(e?.message || "Failed to compute series");
    }
    setLoading(false);
  }, [mode, legA, legB, metricA, metricB, operator, rightSide, constant, label, autoLabel, output, zwin, betaLookback, olsResidWin, spreadZwin, bandMode, paneTarget, plottedSeries.length, onAddFormulaSeries, fetchLeg, tfA, tfB, tfWinA, tfWinB, lagBars, anyAttr]);

  // Fetch both legs (cache by key), apply transforms, sweep lags, pin best |r|.
  const handleScan = useCallback(async () => {
    setError("");
    if (!legA || !legB) { setError("Pick both legs"); return; }
    setScanning(true);
    try {
      let a = rawA;
      let b = rawB;
      if (!corrLoaded) {
        a = await fetchLeg(legA, metricA);
        b = await fetchLeg(legB, metricB);
        if (!a.length) { setError("No data for Leg A"); setScanning(false); return; }
        if (!b.length) { setError("No data for Leg B"); setScanning(false); return; }
        setRawA(a);
        setRawB(b);
        setLoadedKey(corrKey);
      }
      const ta = applyTransform(a as any, tfA, tfWinA);
      const tb = applyTransform(b as any, tfB, tfWinB);
      const { rows, bestK } = computeLagScan(ta as any, tb as any, lagMax);
      setScanData(rows);
      setLagBars(bestK);
    } catch (e: any) {
      setError(e?.message || "Failed to scan");
    } finally {
      setScanning(false);
    }
  }, [legA, legB, metricA, metricB, rawA, rawB, corrLoaded, corrKey, tfA, tfB, tfWinA, tfWinB, lagMax, fetchLeg]);

  const applyPreset = useCallback((p: PairsCorrPreset) => {
    setMode("pair");
    setOutput("correlation");
    setLegA(p.legA);
    setMetricA(p.metricA);
    setLegB(p.legB);
    setMetricB(p.metricB);
    setTfA(p.tfA);
    setTfB(p.tfB);
    setTfWinA(p.tfWinA);
    setTfWinB(p.tfWinB);
    setLagBars(p.lagBars);
    setLagMax(p.lagMax);
    setZwin(p.corrWindow);
    // Attr settings exist only on presets saved with an Attr leg.
    if (p.attrWin !== undefined) setAttrWin(p.attrWin);
    if (p.attrBasis !== undefined) setAttrBasis(p.attrBasis);
    if (p.attrPeriod !== undefined) setAttrPeriod(p.attrPeriod);
    // Legs may have changed — force a reload before the next scan.
    setRawA(null);
    setRawB(null);
    setLoadedKey("");
  }, []);

  const handleSavePreset = useCallback(() => {
    const name = presetName.trim();
    if (!name || !legA || !legB) return;
    upsertPairsCorrPreset({
      name,
      legA,
      metricA,
      legB,
      metricB,
      tfA,
      tfB,
      tfWinA,
      tfWinB,
      lagBars,
      lagMax,
      corrWindow: zwin,
      ...(anyAttr ? { attrWin, attrBasis, attrPeriod } : {}),
    });
    setShowSaveForm(false);
    setPresetName("");
    setPresetsTick((t) => t + 1);
  }, [presetName, legA, legB, metricA, metricB, tfA, tfB, tfWinA, tfWinB, lagBars, lagMax, zwin, anyAttr, attrWin, attrBasis, attrPeriod]);

  const handleDeletePreset = useCallback((id: string) => {
    deletePairsCorrPreset(id);
    setPresetsTick((t) => t + 1);
  }, []);

  const metricOptions = useMemo(() => {
    // Default pseudo-metrics included: getTickerRaw aliases them per leg, so
    // pair ratios can be built on e.g. "EPS (Default)" ÷ "EPS (Default)".
    // Offered only when some metric the default can resolve to exists in the
    // workbook (otherwise selecting it would run silently empty).
    const usableDefaults = DEFAULT_PSEUDO_METRIC_NAMES.filter((pseudo) =>
      referencedMetricsFor(pseudo).some((m) => allMetrics.includes(m)),
    );
    const opts = new Set<string>(["close", ...usableDefaults, ...allMetrics]);
    return Array.from(opts);
  }, [allMetrics]);

  return (
    <div className="px-2 pb-2 pt-1 space-y-2">
      {/* Mode toggle */}
      <div className="flex items-center gap-0.5">
        <Button
          variant={mode === "arithmetic" ? "default" : "outline"}
          size="sm"
          className="h-6 px-2 text-[10px] flex-1"
          onClick={() => setMode("arithmetic")}
          data-testid="pf-mode-arithmetic"
          title="Add, subtract, multiply, divide two series (or a series and a number)"
        >
          Arithmetic
        </Button>
        <Button
          variant={mode === "pair" ? "default" : "outline"}
          size="sm"
          className="h-6 px-2 text-[10px] flex-1"
          onClick={() => setMode("pair")}
          data-testid="pf-mode-pair"
          title="Derived pair outputs: ratio, log ratio, Z, spread Z, OLS resid Z, correlation, beta, R², percentile"
        >
          Pair Math
        </Button>
      </div>

      {/* Leg A */}
      <div className="space-y-1">
        <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
          {mode === "arithmetic" ? "Series A" : "Leg A"}
        </div>
        <div className="flex items-stretch gap-1">
          <LegPicker value={legA} onChange={setLegA} testId="pf-leg-a" open={legAOpen} setOpen={setLegAOpen} tickers={tickers} />
        </div>
        {/* Correlation output pins the computed "Attr: …" legs on top. */}
        <MetricPicker value={metricA} onChange={setMetricA} testId="pf-metric-a" metrics={metricOptions} symbols={legA ? [legA] : undefined} frontGroups={isCorr ? ATTR_GROUPS : undefined} triggerClassName="h-6 text-[11px] w-full" />
      </div>

      {/* Arithmetic operator + right side */}
      {mode === "arithmetic" && (
        <>
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Operator
            </div>
            <Select value={operator} onValueChange={setOperator}>
              <SelectTrigger className="h-6 text-[11px]" data-testid="pf-operator">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="+">+ Add</SelectItem>
                <SelectItem value="-">− Subtract</SelectItem>
                <SelectItem value="*">× Multiply</SelectItem>
                <SelectItem value="/">÷ Divide</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Right side
            </div>
            <Select value={rightSide} onValueChange={(v) => setRightSide(v as "series" | "number")}>
              <SelectTrigger className="h-6 text-[11px]" data-testid="pf-right-side">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="series">Another series</SelectItem>
                <SelectItem value="number">A number</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </>
      )}

      {/* Leg B */}
      {wantsB && (
        <div className="space-y-1">
          <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
            {mode === "arithmetic" ? "Series B" : "Leg B"}
          </div>
          <div className="flex items-stretch gap-1">
            <LegPicker value={legB} onChange={setLegB} testId="pf-leg-b" open={legBOpen} setOpen={setLegBOpen} tickers={tickers} />
          </div>
          <MetricPicker value={metricB} onChange={setMetricB} testId="pf-metric-b" metrics={metricOptions} symbols={legB ? [legB] : undefined} frontGroups={isCorr ? ATTR_GROUPS : undefined} triggerClassName="h-6 text-[11px] w-full" />
        </div>
      )}

      {/* Number input */}
      {mode === "arithmetic" && rightSide === "number" && (
        <div className="space-y-1">
          <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
            Number
          </div>
          <Input
            type="number"
            step="any"
            placeholder="e.g. 100"
            value={constant}
            onChange={(e) => setConstant(e.target.value)}
            className="h-6 text-[11px] bg-background"
            data-testid="pf-constant"
          />
        </div>
      )}

      {/* Label */}
      {mode === "arithmetic" && (
        <div className="space-y-1">
          <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
            Label (optional)
          </div>
          <Input
            placeholder={autoLabel}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="h-6 text-[11px] bg-background"
            data-testid="pf-label"
          />
        </div>
      )}

      {/* Pair math: output + windows + bands */}
      {mode === "pair" && (
        <>
          <div className="space-y-1">
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
              Output
            </div>
            <Select value={output} onValueChange={(v) => setOutput(v as DerivedType)}>
              <SelectTrigger className="h-6 text-[11px]" data-testid="pf-output">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DERIVED_DEFS.map((d) => (
                  <SelectItem key={d.type} value={d.type}>{d.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {needsZWin && (
            <div className="flex items-center gap-2">
              <label className="text-[10px] text-muted-foreground w-[80px] flex-shrink-0">Window</label>
              <Input
                type="number"
                min={2}
                max={500}
                step={1}
                value={zwin}
                onChange={(e) => setZwin(Math.max(2, parseInt(e.target.value) || 60))}
                className="h-6 text-[10px] w-[80px] font-mono"
                data-testid="pf-zwin"
              />
              <span className="text-[9px] text-muted-foreground">days</span>
            </div>
          )}

          {/* Computed attribution-leg settings (shared by both legs) */}
          {isCorr && anyAttr && (
            <div className="space-y-1 rounded border border-border/60 bg-background/40 p-1.5" data-testid="pf-attr-settings">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                Attribution legs
              </div>
              <div className="flex gap-1 items-center flex-wrap">
                <span className="text-[10px] text-muted-foreground">Window</span>
                <Input
                  type="number"
                  min={5}
                  max={756}
                  step={1}
                  value={attrWin}
                  onChange={(e) => setAttrWin(Math.max(5, parseInt(e.target.value) || DEFAULT_ATTR_OPTS.win))}
                  className="h-6 text-[10px] w-[60px] px-1.5 font-mono bg-background"
                  data-testid="pf-attr-win"
                />
                <Select value={attrBasis} onValueChange={(v) => setAttrBasis(v as BasisMode)}>
                  <SelectTrigger className="h-6 text-[10px] flex-1 min-w-[64px] px-2" data-testid="pf-attr-basis">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto" className="text-[10px]">Auto</SelectItem>
                    {basisFamilies.map((f) => (
                      <SelectItem key={f} value={f} className="text-[10px]">{f}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={attrPeriod} onValueChange={(v) => setAttrPeriod(v as BasisPeriod)}>
                  <SelectTrigger className="h-6 text-[10px] w-[68px] px-2" data-testid="pf-attr-period">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BASIS_PERIODS.map((p) => (
                      <SelectItem key={p} value={p} className="text-[10px]">{p}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="text-[9px] text-muted-foreground leading-tight">
                "Attr" legs are computed: the trailing-window split of the price move into multiple Δ and
                estimate Δ (signed log-%), or each one's share of the move. "Total Δ" is the price rate over
                the same window.
              </div>
            </div>
          )}

          {/* ── Correlation lead-lag tools (transforms · lead-lag · horizon · presets) ── */}
          {isCorr && (
            <div className="space-y-2 border-t border-border pt-2">
              {/* Presets */}
              <div className="border border-border rounded p-1.5 bg-background">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                    <Bookmark className="h-3 w-3" /> Presets
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-5 px-1.5 text-[9px]"
                    onClick={() => setShowSaveForm((v) => !v)}
                    disabled={!legA || !legB}
                    title={!legA || !legB ? "Pick both legs first" : "Save current config as preset"}
                    data-testid="pf-corr-preset-save-toggle"
                  >
                    <Save className="h-3 w-3 mr-0.5" /> Save
                  </Button>
                </div>
                {showSaveForm && (
                  <div className="flex items-center gap-1 mb-1">
                    <Input
                      type="text"
                      placeholder="Preset name…"
                      value={presetName}
                      onChange={(e) => setPresetName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") handleSavePreset(); }}
                      className="h-6 text-[10px] flex-1 bg-background"
                      autoFocus
                      data-testid="pf-corr-preset-name"
                    />
                    <Button
                      size="sm"
                      className="h-6 px-2 text-[10px]"
                      onClick={handleSavePreset}
                      disabled={!presetName.trim()}
                      data-testid="pf-corr-preset-save-confirm"
                    >
                      OK
                    </Button>
                  </div>
                )}
                {presets.length === 0 ? (
                  <div className="text-[9px] text-muted-foreground italic">No saved presets.</div>
                ) : (
                  <div className="flex flex-wrap gap-1" data-testid="pf-corr-preset-list">
                    {presets.map((p) => (
                      <div
                        key={p.id}
                        className="inline-flex items-center gap-0.5 border border-border rounded bg-card pl-1.5 pr-0.5 py-0.5"
                      >
                        <button
                          className="text-[10px] hover:text-primary truncate max-w-[140px]"
                          onClick={() => applyPreset(p)}
                          title={`${p.name} · ${p.legA}/${p.legB} · lag ${p.lagBars >= 0 ? "+" : ""}${p.lagBars}`}
                          data-testid={`pf-corr-preset-apply-${p.id}`}
                        >
                          {p.name}
                        </button>
                        <button
                          className="text-muted-foreground hover:text-rose-400 p-0.5"
                          onClick={() => handleDeletePreset(p.id)}
                          title="Delete preset"
                          data-testid={`pf-corr-preset-delete-${p.id}`}
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Per-leg transforms (Raw / Z / Percentile) */}
              {([
                { label: "Leg A transform", tf: tfA, setTf: setTfA, win: tfWinA, setWin: setTfWinA, key: "a" },
                { label: "Leg B transform", tf: tfB, setTf: setTfB, win: tfWinB, setWin: setTfWinB, key: "b" },
              ] as const).map((row) => (
                <div key={row.key}>
                  <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">
                    {row.label}
                  </div>
                  <div className="flex items-center gap-1">
                    {(["raw", "zscore", "percentile"] as DataTransform[]).map((tf) => (
                      <Button
                        key={tf}
                        size="sm"
                        variant={row.tf === tf ? "default" : "outline"}
                        className="h-5 px-1.5 text-[9px] flex-1"
                        onClick={() => row.setTf(tf)}
                        title={tf === "raw" ? "Raw values" : tf === "zscore" ? "Rolling Z-score" : "Rolling percentile"}
                        data-testid={`pf-corr-tf${row.key}-${tf}`}
                      >
                        {tf === "raw" ? "Raw" : tf === "zscore" ? "Z" : "%"}
                      </Button>
                    ))}
                    {row.tf !== "raw" && (
                      <Select value={String(row.win)} onValueChange={(v) => row.setWin(Number(v))}>
                        <SelectTrigger className="h-5 w-[58px] text-[9px] px-1.5" data-testid={`pf-corr-tf${row.key}-win`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TRANSFORM_WINDOWS.map((w) => (
                            <SelectItem key={w} value={String(w)} className="text-[10px]">
                              {w === 0 ? "Exp." : `${w}d`}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </div>
              ))}

              {/* Correlation-window quick presets (sets the Window above) */}
              <div className="flex gap-1">
                {[21, 63, 126, 252].map((w) => (
                  <Button
                    key={w}
                    variant={zwin === w ? "default" : "outline"}
                    size="sm"
                    className="h-5 px-1.5 text-[10px] flex-1"
                    onClick={() => setZwin(w)}
                  >
                    {w}d
                  </Button>
                ))}
              </div>

              {/* Lead-lag */}
              <div className="border-t border-border pt-2">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Lead-lag: A shifted {lagBars >= 0 ? "+" : ""}{lagBars} bars
                  </span>
                  <span className="text-[9px] text-muted-foreground">
                    {lagBars > 0 ? "A leads B" : lagBars < 0 ? "B leads A" : "contemporaneous"}
                  </span>
                </div>
                <input
                  type="range"
                  min={-lagMax}
                  max={lagMax}
                  step={1}
                  value={lagBars}
                  onChange={(e) => setLagBars(Number(e.target.value))}
                  className="w-full accent-primary"
                  data-testid="pf-corr-lag-slider"
                />
                <div className="flex items-center gap-1 mt-1.5">
                  <span className="text-[9px] text-muted-foreground">Scan ±</span>
                  {[20, 60, 120, 252].map((m) => (
                    <Button
                      key={m}
                      variant={lagMax === m ? "default" : "outline"}
                      size="sm"
                      className="h-5 px-1.5 text-[9px] flex-1"
                      onClick={() => setLagMax(m)}
                    >
                      {m}
                    </Button>
                  ))}
                  <Button
                    size="sm"
                    className="h-5 px-2 text-[9px]"
                    disabled={scanning || !legA || !legB}
                    onClick={handleScan}
                    data-testid="pf-corr-scan"
                    title="Fetch legs, sweep lags, and pin the bar with max |r|"
                  >
                    {scanning ? <Loader2 className="h-3 w-3 animate-spin" /> : (<><Search className="h-3 w-3 mr-0.5" />Find</>)}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-5 px-1.5 text-[9px]"
                    onClick={() => setLagBars(0)}
                    title="Reset to contemporaneous"
                  >
                    0
                  </Button>
                </div>
                {scanData.length > 0 && (
                  <LeadLagChart
                    data={scanData}
                    lagBars={lagBars}
                    lagMax={lagMax}
                    onLagChange={setLagBars}
                    height={200}
                    width={480}
                  />
                )}
                {!corrLoaded && (
                  <div className="text-[9px] text-muted-foreground mt-1 italic">
                    Press <span className="font-semibold">Find</span> to load both legs and scan lead-lag.
                  </div>
                )}
              </div>

              {/* Horizon r grid (full-sample) */}
              {horizonGrid.length > 0 && (
                <div className="border border-border rounded p-1.5 bg-background">
                  <div className="text-[9px] uppercase tracking-wider text-muted-foreground mb-1">
                    Horizon r (full-sample, A shifted)
                  </div>
                  <div
                    className="grid gap-0.5 text-[9px] font-mono"
                    style={{ gridTemplateColumns: "repeat(13, minmax(0, 1fr))" }}
                  >
                    {horizonGrid.map((rowH) => {
                      const r = rowH.r;
                      const colorClass = Number.isFinite(r)
                        ? Math.abs(r) > 0.5
                          ? r > 0 ? "text-emerald-400" : "text-rose-400"
                          : Math.abs(r) > 0.2
                            ? r > 0 ? "text-emerald-300 dark:text-emerald-300/70" : "text-rose-300 dark:text-rose-300/70"
                            : "text-muted-foreground"
                        : "text-muted-foreground";
                      return (
                        <div key={rowH.k} className="flex flex-col items-center">
                          <span className="text-muted-foreground text-[8px]">
                            {rowH.k >= 0 ? "+" : ""}{rowH.k}
                          </span>
                          <span className={colorClass}>
                            {Number.isFinite(r) ? r.toFixed(2) : "—"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="text-[9px] text-muted-foreground mt-1 leading-tight">
                    r &gt; 0 at +k ⇒ A leads B by k bars; r &gt; 0 at -k ⇒ B leads A.
                  </div>
                </div>
              )}
            </div>
          )}

          {output === "spreadZ" && (
            <>
              <div className="flex items-center gap-2">
                <label className="text-[10px] text-muted-foreground w-[80px] flex-shrink-0">β lookback</label>
                <Input
                  type="number"
                  min={5}
                  max={500}
                  step={1}
                  value={betaLookback}
                  onChange={(e) => setBetaLookback(Math.max(5, parseInt(e.target.value) || 52))}
                  className="h-6 text-[10px] w-[80px] font-mono"
                  data-testid="pf-beta-lookback"
                />
                <span className="text-[9px] text-muted-foreground">days</span>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[10px] text-muted-foreground w-[80px] flex-shrink-0">Z window</label>
                <Input
                  type="number"
                  min={2}
                  max={200}
                  step={1}
                  value={spreadZwin}
                  onChange={(e) => setSpreadZwin(Math.max(2, parseInt(e.target.value) || 8))}
                  className="h-6 text-[10px] w-[80px] font-mono"
                  data-testid="pf-spreadzwin"
                />
                <span className="text-[9px] text-muted-foreground">days</span>
              </div>
            </>
          )}
          {output === "olsResidZ" && (
            <div className="flex items-center gap-2">
              <label className="text-[10px] text-muted-foreground w-[80px] flex-shrink-0">OLS window</label>
              <Input
                type="number"
                min={5}
                max={500}
                step={1}
                value={olsResidWin}
                onChange={(e) => setOlsResidWin(Math.max(5, parseInt(e.target.value) || 52))}
                className="h-6 text-[10px] w-[80px] font-mono"
                data-testid="pf-olsresidwin"
              />
              <span className="text-[9px] text-muted-foreground">days</span>
            </div>
          )}
          {(output === "zscore" || output === "spreadZ" || output === "olsResidZ") && (
            <div className="space-y-1">
              <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                ±σ Bands
              </div>
              <div className="flex items-center gap-0.5">
                <Button
                  variant={bandMode === "static" ? "default" : "outline"}
                  size="sm"
                  className="h-6 px-2 text-[10px] flex-1"
                  onClick={() => setBandMode("static")}
                  data-testid="pf-bands-static"
                >
                  Static
                </Button>
                <Button
                  variant={bandMode === "expanding" ? "default" : "outline"}
                  size="sm"
                  className="h-6 px-2 text-[10px] flex-1"
                  onClick={() => setBandMode("expanding")}
                  data-testid="pf-bands-expanding"
                >
                  Expanding
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Add to pane */}
      <div className="space-y-1">
        <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
          Add to pane
        </div>
        <Select value={paneTarget} onValueChange={setPaneTarget}>
          <SelectTrigger className="h-6 text-[11px]" data-testid="pf-pane-target">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="new">New pane</SelectItem>
            {panes.map((p) => (
              <SelectItem key={p.id} value={String(p.id)}>{p.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {error && <div className="text-[11px] text-destructive">{error}</div>}

      <Button
        size="sm"
        className="w-full h-7 text-xs"
        onClick={handleAdd}
        disabled={loading || !legA || (wantsB && !legB)}
        data-testid="pf-add"
      >
        {loading ? "Computing..." : mode === "arithmetic" ? "Add formula series" : "Add pairs series"}
      </Button>

      <div className="text-[10px] text-muted-foreground leading-relaxed">
        Arithmetic supports +, −, ×, ÷ between two series or a series and a number. Pair Math provides derived outputs (ratio, log ratio, spread, Z-scores, correlation, beta, R², percentile) on close prices.
      </div>
    </div>
  );
}

function SectionHeader({
  title,
  icon,
  section,
  isOpen,
  onToggle,
}: {
  title: string;
  icon: React.ReactNode;
  section: string;
  isOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      className="flex items-center gap-2 w-full px-2 py-1.5 text-xs font-semibold hover:bg-accent rounded"
      onClick={onToggle}
      data-testid={`section-${section}`}
      data-section={section}
    >
      {icon}
      <span>{title}</span>
      <ChevronDown
        className={`w-3 h-3 ml-auto transition-transform ${
          isOpen ? "" : "-rotate-90"
        }`}
      />
    </button>
  );
}

// Pairs & Formula leg picker — module-level (not inline in the section render)
// so its state survives parent re-renders. The shared any-stock picker: the
// workbook list with the classification chips, the Global Universe switch and
// Yahoo search (fetchLeg's loaders fall back to Yahoo prices for non-workbook
// names; the leg's metric picker then offers only what that name has).
function LegPicker({
  value, onChange, testId, open, setOpen, tickers,
}: {
  value: string; onChange: (v: string) => void; testId: string;
  open: boolean; setOpen: (b: boolean) => void;
  tickers: TickerMeta[];
}) {
  const sorted = useMemo(
    () => [...tickers].sort((a, b) => a.ticker.localeCompare(b.ticker)),
    [tickers],
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-6 flex-1 justify-between px-2 text-[11px] font-mono w-full"
          data-testid={testId}
        >
          <span className={value ? "" : "text-muted-foreground font-sans"}>
            {value || "Pick ticker"}
          </span>
          <ChevronsUpDown className="w-3 h-3 ml-1 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto min-w-[420px] max-w-[560px] p-0" align="start">
        <StockSymbolPicker
          tickers={sorted}
          selected={value}
          onPick={(sym) => { onChange(sym); setOpen(false); }}
          testIdPrefix={testId}
          height={260}
        />
      </PopoverContent>
    </Popover>
  );
}
