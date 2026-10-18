import { useClassTaxonomy, useVisibleLevels } from "@/lib/classLevels";
import { useState, useMemo, useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { TickerMeta } from "@shared/schema";
import type { PlottedSeries, ChartConfig, PaneInfo } from "@/pages/Dashboard";
import { getMetricSeriesResolved } from "@/pages/Dashboard";
import { indicatorPeriods, PANE_OVERLAY_TYPES, overlayPaneLabel, type ActiveIndicators } from "@/components/ChartPane";
import { ALL_REGISTRY_INDICATORS } from "@/lib/indicatorRegistry";
import { type BadgeDel } from "@/lib/indicatorInstances";
import { IndicatorChipsRow } from "@/components/IndicatorChips";
import { useTickerClassFilter, ClassFilterRow } from "@/components/ClassificationFilters";

import { getMetricSeries, computeFormula, getSeriesCoverage, getDates } from "@/lib/dataService";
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
import { useUpload } from "@/lib/uploadContext";
import { groupMetricsRecord, DERIVED_METRICS } from "@/lib/metricCategories";
import { getSeriesColor } from "@/lib/chartColors";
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
  FileSpreadsheet,
  GripVertical,
  Palette,
  Minus,
  Bookmark,
  Save,
  Loader2,
  MoreVertical,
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

type AddMode = "overlay" | "new-all" | "new-each";

interface MacroSeriesMeta {
  id: string;
  label: string;
  category: string;
  unit: string;
  freq: string;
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
  /** Move a series to a different existing pane (Current Layout up/down arrows). */
  onMoveSeriesToPane: (seriesId: string, targetPaneId: number) => void;
  /** Duplicate a series into a brand-new pane (Current Layout duplicate button). */
  onDuplicateSeries: (seriesId: string) => void;
  /** Reorder panes by dropping pane `fromId` into `toId`'s slot (drag-drop). */
  onReorderPanes: (fromId: number, toId: number) => void;
  onClearAll: () => void;
  onToggleVisibility: (id: string) => void;
  onUpdateSeries: (id: string, updates: Partial<Pick<PlottedSeries, "color" | "lineWidth" | "lineStyle" | "freq">>) => void;
  onClose: () => void;
  chartConfig: ChartConfig;
  onChartConfigChange: (c: ChartConfig) => void;
  onAddFormulaSeries: (series: PlottedSeries, targetPaneId?: number) => void;
  /** When set, force-open this section name (e.g. "macro"). Reset after handling. */
  forceOpenSection?: string | null;
  onForceOpenHandled?: () => void;
}

// Re-export from uploadContext for backward compatibility
export type { UploadedSheet } from "@/lib/uploadContext";

type ClassificationKey = "economy" | "sector" | "subsector" | "industryGroup" | "industry" | "subindustry";

const GROUPING_OPTIONS: { key: ClassificationKey; label: string }[] = [
  { key: "economy", label: "Economy" },
  { key: "sector", label: "Sector" },
  { key: "subsector", label: "Subsector" },
  { key: "industryGroup", label: "Ind. Group" },
  { key: "industry", label: "Industry" },
  { key: "subindustry", label: "Subindustry" },
];

function groupByClassification(tickers: TickerMeta[], field: ClassificationKey) {
  const groups: Record<string, TickerMeta[]> = {};
  for (const t of tickers) {
    const key = (t as any)[field] || "Other";
    if (!groups[key]) groups[key] = [];
    groups[key].push(t);
  }
  return Object.entries(groups).sort((a, b) => a[0].localeCompare(b[0]));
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
  const { fundamentalSheets, removeFundamentalWorkbook } = useUpload();
  const uploadedSheets = fundamentalSheets;
  const onRemoveWorkbook = removeFundamentalWorkbook;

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
  const [openAutoBasketGroups, setOpenAutoBasketGroups] = useState<Set<string>>(new Set());

  // Resizable sidebar width
  const MIN_W = 280;
  const MAX_W = 700;
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    Math.round(Math.min(Math.max(window.innerWidth * 0.22, 300), 500))
  );
  const dragging = useRef(false);
  const startX = useRef(0);
  const startW = useRef(340);

  const onResizeStart = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragging.current = true;
    startX.current = e.clientX;
    startW.current = sidebarWidth;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev: globalThis.PointerEvent) => {
      if (!dragging.current) return;
      const delta = ev.clientX - startX.current;
      setSidebarWidth(Math.max(MIN_W, Math.min(MAX_W, startW.current + delta)));
    };
    const onUp = () => {
      dragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, [sidebarWidth]);

  const [tickerSearch, setTickerSearch] = useState("");
  const [tickerGroupBy, setTickerGroupBy] = useState<ClassificationKey>("subindustry");
  // Group-by buttons for the levels the data distinguishes (4 for Bloomberg BICS).
  const classTax = useClassTaxonomy();
  const groupingOptions = useVisibleLevels(GROUPING_OPTIONS);
  const [metricSearch, setMetricSearch] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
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
  const [yahooResults, setYahooResults] = useState<{ symbol: string; name: string; exchange: string }[]>([]);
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
  // Classification chips for the Pick Series ticker popover (Charts-carousel style).
  const seriesClf = useTickerClassFilter(tickers);

  // Sync seriesTicker when activeTicker changes (so preset views keep working)
  useEffect(() => {
    if (activeTicker) setSeriesTicker(activeTicker);
  }, [activeTicker]);

  // Formula builder state
  const [formulaTickerA, setFormulaTickerA] = useState("");
  const [formulaMetricA, setFormulaMetricA] = useState("");
  const [formulaOperator, setFormulaOperator] = useState("+");
  const [formulaRightSide, setFormulaRightSide] = useState<"series" | "number">("series");
  const [formulaTickerB, setFormulaTickerB] = useState("");
  const [formulaMetricB, setFormulaMetricB] = useState("");
  const [formulaConstant, setFormulaConstant] = useState("");
  const [formulaLabel, setFormulaLabel] = useState("");
  const [formulaPaneTarget, setFormulaPaneTarget] = useState("new");
  const [formulaLoading, setFormulaLoading] = useState(false);
  const [formulaError, setFormulaError] = useState("");
  const [tickerAPopoverOpen, setTickerAPopoverOpen] = useState(false);
  const [tickerBPopoverOpen, setTickerBPopoverOpen] = useState(false);

  // Fundamental series state (data comes from upload context)
  const [fundTicker, setFundTicker] = useState<string>("");
  const [fundTickerOpen, setFundTickerOpen] = useState(false);
  const [fundMetricSearch, setFundMetricSearch] = useState("");

  // Available fundamental tickers (from uploaded sheets)
  const fundTickers = useMemo(() => uploadedSheets.map(s => s.sheetName).sort(), [uploadedSheets]);

  // Group sheets by workbook for the loaded-workbooks display
  const loadedWorkbooks = useMemo(() => {
    const map: Record<string, { name: string; sheetCount: number; metricCount: number }> = {};
    for (const s of uploadedSheets) {
      const wb = s.workbook || "unknown";
      if (!map[wb]) map[wb] = { name: wb, sheetCount: 0, metricCount: 0 };
      map[wb].sheetCount++;
      map[wb].metricCount += s.metrics.length;
    }
    return Object.values(map);
  }, [uploadedSheets]);

  // Auto-select first fundamental ticker when sheets are uploaded
  useEffect(() => {
    if (fundTickers.length > 0 && !fundTickers.includes(fundTicker)) {
      setFundTicker(fundTickers[0]);
    }
  }, [fundTickers]);

  // Metrics for the selected fundamental ticker
  const fundMetrics = useMemo(() => {
    if (!fundTicker) return [];
    const sheet = uploadedSheets.find(s => s.sheetName === fundTicker);
    return sheet?.metrics || [];
  }, [fundTicker, uploadedSheets]);

  // Filter fundamental metrics by search
  const filteredFundMetrics = useMemo(() => {
    if (!fundMetricSearch) return fundMetrics;
    const q = fundMetricSearch.toLowerCase();
    return fundMetrics.filter(m => m.name.toLowerCase().includes(q));
  }, [fundMetrics, fundMetricSearch]);

  // Macro overlay state
  const [macroOverlaySearch, setMacroOverlaySearch] = useState("");
  const [macroOverlayLoading, setMacroOverlayLoading] = useState(false);
  const [macroOverlayPane, setMacroOverlayPane] = useState("new");
  const [macroCollapsed, setMacroCollapsed] = useState<Set<string>>(new Set());

  const groups = useMemo(() => groupByClassification(tickers, tickerGroupBy), [tickers, tickerGroupBy]);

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
                t.name.toLowerCase().includes(q)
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

  // Union of every metric the loaded universe exposes, plus the client-derived
  // ones (Volume, SI Δ, HV…). This is the single source for all metric pickers.
  const availableMetrics = useMemo(() => {
    const s = new Set<string>(DERIVED_METRICS);
    for (const t of tickers) {
      for (const m of t.metrics || []) s.add(m);
    }
    return [...s];
  }, [tickers]);

  // Grouped by category for the categorized picker.
  const metricCategories = useMemo(() => groupMetricsRecord(availableMetrics), [availableMetrics]);

  // Per-ticker availability (docs/series-availability-plan.md): Pick Series
  // offers only metrics the selected ticker has data for. A series whose last
  // point trails the ticker's OWN last close by more than maxStaleLag (shared) is stale
  // and hidden behind a toggle (event series — guidance, quarterly
  // fundamentals — print rarely, so they get a longer window). Baskets keep
  // the universe list (their metrics aggregate across members).
  const [seriesCoverage, setSeriesCoverage] = useState<{ ticker: string; last: Map<string, number> } | null>(null);
  const [showStaleSeries, setShowStaleSeries] = useState(false);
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
  const isStaleSeries = useCallback((m: string): boolean => {
    const idx = coverage?.get(m);
    if (idx === undefined || closeLastIdx === undefined) return false;
    return !isFreshAt(m, idx, closeLastIdx);
  }, [coverage, closeLastIdx]);

  const { seriesMetricCategories, staleSeriesCount } = useMemo(() => {
    if (!coverage) return { seriesMetricCategories: metricCategories, staleSeriesCount: 0 };
    const out: Record<string, string[]> = {};
    let stale = 0;
    for (const [cat, ms] of Object.entries(metricCategories)) {
      const keep = ms.filter((m) => {
        if (!coverage.has(m)) return false;
        if (!isStaleSeries(m)) return true;
        stale++;
        return showStaleSeries;
      });
      if (keep.length) out[cat] = keep;
    }
    return { seriesMetricCategories: out, staleSeriesCount: stale };
  }, [metricCategories, coverage, isStaleSeries, showStaleSeries]);

  // Whole ticker stale (workbook rows stopped updating): flag, don't hide.
  const tickerDataEnds = closeLastIdx !== undefined && axisDates.length - 1 - closeLastIdx > 5
    ? axisDates[closeLastIdx] : null;

  const filteredMetrics = useMemo(() => {
    if (!metricSearch) {
      // Special-purpose period-end fundamentals twins stay out of the browse
      // list (they'd double the fundamentals rows) — searchable only.
      const { "Fundamentals (Period-End)": _pe, ...rest } = seriesMetricCategories;
      return rest;
    }
    const q = metricSearch.toLowerCase();
    const result: Record<string, string[]> = {};
    for (const [cat, metrics] of Object.entries(seriesMetricCategories)) {
      const filtered = metrics.filter((m) => m.toLowerCase().includes(q));
      if (filtered.length > 0) result[cat] = filtered;
    }
    return result;
  }, [metricSearch, seriesMetricCategories]);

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

  // Ticker list for formula pickers
  const tickerNames = useMemo(() => tickers.map(t => t.ticker).sort(), [tickers]);

  // Auto-generate formula label
  const autoFormulaLabel = useMemo(() => {
    const opSymbol = formulaOperator === "*" ? "×" : formulaOperator === "/" ? "÷" : formulaOperator;
    const left = formulaTickerA && formulaMetricA ? `${formulaTickerA}:${formulaMetricA}` : "?";
    const right = formulaRightSide === "number"
      ? (formulaConstant || "?")
      : (formulaTickerB && formulaMetricB ? `${formulaTickerB}:${formulaMetricB}` : "?");
    return `${left} ${opSymbol} ${right}`;
  }, [formulaTickerA, formulaMetricA, formulaOperator, formulaRightSide, formulaTickerB, formulaMetricB, formulaConstant]);

  const handleAddFormula = useCallback(async () => {
    setFormulaError("");
    if (!formulaTickerA || !formulaMetricA) {
      setFormulaError("Select Series A");
      return;
    }
    if (formulaRightSide === "series" && (!formulaTickerB || !formulaMetricB)) {
      setFormulaError("Select Series B");
      return;
    }
    if (formulaRightSide === "number" && formulaConstant === "") {
      setFormulaError("Enter a number");
      return;
    }

    setFormulaLoading(true);
    try {
      const body: Record<string, any> = {
        tickerA: formulaTickerA,
        metricA: formulaMetricA,
        operator: formulaOperator,
      };
      if (formulaRightSide === "number") {
        body.constant = parseFloat(formulaConstant);
      } else {
        body.tickerB = formulaTickerB;
        body.metricB = formulaMetricB;
      }

      const data = await computeFormula(
        body.tickerA,
        body.metricA,
        body.operator,
        body.tickerB,
        body.metricB,
        body.constant
      );

      const label = formulaLabel || autoFormulaLabel;
      const id = `formula:${label}:${Date.now()}`;
      const series: PlottedSeries = {
        id,
        ticker: formulaTickerA,
        metric: `formula:${label}`,
        color: getSeriesColor(plottedSeries.length),
        paneIndex: 0,
        data,
        visible: true,
        label,
      };

      const tgtPaneId = formulaPaneTarget !== "new" ? parseInt(formulaPaneTarget) : undefined;
      onAddFormulaSeries(series, tgtPaneId);
    } catch (e: any) {
      setFormulaError(e.message || "Failed to compute formula");
    }
    setFormulaLoading(false);
  }, [formulaTickerA, formulaMetricA, formulaOperator, formulaRightSide, formulaTickerB, formulaMetricB, formulaConstant, formulaLabel, autoFormulaLabel, formulaPaneTarget, plottedSeries.length, onAddFormulaSeries]);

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
      className="h-full flex flex-col bg-sidebar overflow-hidden relative"
      style={{ width: sidebarWidth, minWidth: sidebarWidth }}
      data-testid="sidebar"
    >
      {/* Resize handle */}
      <div
        className="absolute top-0 right-0 w-1.5 h-full cursor-col-resize z-20 group hover:bg-primary/20 active:bg-primary/30 transition-colors"
        onPointerDown={onResizeStart}
        data-testid="sidebar-resize-handle"
      >
        <div className="absolute right-0 top-0 h-full w-px bg-border group-hover:bg-primary/50 group-active:bg-primary" />
      </div>
      <div className="flex items-center justify-between px-3 py-2 border-b border-border">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-primary" />
          <span className="text-sm font-semibold tracking-tight">REIT Viz</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const all = [
                "charttype", "tickers", "series", "fundamental",
                "layout", "macro", "baskets", "compare", "pairs",
              ];
              setOpenSections(prev =>
                all.every(s => prev.has(s)) ? new Set() : new Set(all)
              );
            }}
            className="h-7 w-7 p-0"
            data-testid="toggle-all-sections"
            title={
              ["charttype", "tickers", "series", "fundamental", "layout",
               "macro", "baskets", "compare", "pairs"]
                .every(s => openSections.has(s))
                ? "Collapse all sections"
                : "Expand all sections"
            }
          >
            {["charttype", "tickers", "series", "fundamental", "layout",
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
                  onClick={() =>
                    onChartConfigChange({
                      ...chartConfig,
                      chartType: "candlestick",
                    })
                  }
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
                  onClick={() =>
                    onChartConfigChange({ ...chartConfig, chartType: "line" })
                  }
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
                  onClick={() =>
                    onChartConfigChange({ ...chartConfig, chartType: "line-scatter" })
                  }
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
                    ["hourly", "1H", "Hourly bars (Yahoo intraday, ~2 years of history)"],
                    ["daily", "D", "Daily bars (workbook data)"],
                    ["weekly", "W", "Weekly bars (downsampled)"],
                    ["monthly", "M", "Monthly bars (downsampled)"],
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
              </div>
              {/* Background grid line prominence */}
              <div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">
                  Grid lines
                </div>
                <div className="flex gap-1">
                  {(["off", "normal", "bold"] as const).map((g) => (
                    <Button
                      key={g}
                      variant={(chartConfig.gridProminence ?? "normal") === g ? "default" : "secondary"}
                      size="sm"
                      className="flex-1 h-7 text-xs capitalize"
                      onClick={() => onChartConfigChange({ ...chartConfig, gridProminence: g })}
                      data-testid={`btn-grid-${g}`}
                    >
                      {g}
                    </Button>
                  ))}
                </div>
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
                </div>
              </div>
              {/* Yahoo free-form ticker search + add */}
              <div className="flex items-center gap-1">
                <Popover open={yahooDropdownOpen && yahooQuery.trim().length > 0} onOpenChange={setYahooDropdownOpen}>
                  <PopoverTrigger asChild>
                    <div className="relative flex-1">
                      <Globe className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-sky-400 pointer-events-none" />
                      <Input
                        placeholder="Search Yahoo ticker (e.g. AAPL)…"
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
                  title="Add Yahoo ticker"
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
                        <span className="truncate">Yahoo</span>
                      </button>
                      <span className="flex-shrink-0 text-[10px] opacity-50 ml-1">
                        {yahooTickers.length}
                      </span>
                    </div>
                    {expandedGroups.has("__yahoo__") &&
                      yahooTickers.map((sym) => {
                        // Plot the BARE symbol — the data layer auto-detects an
                        // off-universe ticker and pulls daily OHLCV from Yahoo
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
                                Yahoo
                              </span>
                            </button>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                removeYahooTicker(sym);
                              }}
                              className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-red-500/20 text-muted-foreground hover:text-red-400 transition-opacity"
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
                        <span className="truncate">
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
                <PopoverContent className="w-auto min-w-[260px] max-w-[520px] p-0" align="start">
                  <ClassFilterRow
                    filters={seriesClf.classFilters}
                    onChange={seriesClf.setClassFilters}
                    options={seriesClf.classOptions}
                    testIdPrefix="series-ticker"
                  />
                  <Command>
                    <CommandInput placeholder="Search ticker..." className="h-8 text-xs" />
                    <CommandList className="max-h-[250px]">
                      <CommandEmpty>No ticker found.</CommandEmpty>
                      <CommandGroup>
                        {seriesClf.filtered.map(t => (
                          <CommandItem
                            key={t.ticker}
                            value={`${t.ticker} ${t.name} ${t.subindustry}`}
                            onSelect={() => {
                              setSeriesTicker(t.ticker);
                              setSeriesTickerOpen(false);
                            }}
                            className="text-xs"
                          >
                            <Check className={`w-3 h-3 mr-1.5 flex-shrink-0 ${seriesTicker === t.ticker ? "opacity-100" : "opacity-0"}`} />
                            <span className="font-mono font-semibold mr-2">{t.ticker}</span>
                            <span className="text-muted-foreground whitespace-nowrap">{t.name}</span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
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
                  <div className="text-[10px] text-muted-foreground">
                    Click to add/remove series for <span className="font-mono font-semibold text-primary">{tickerDisplayName(seriesTicker)}</span>
                  </div>
                  {tickerDataEnds && (
                    <div className="text-[10px] text-amber-500" data-testid="series-ticker-stale">
                      Data for {tickerDisplayName(seriesTicker)} ends {tickerDataEnds}
                    </div>
                  )}
                  {staleSeriesCount > 0 && (
                    <button
                      className="text-[10px] text-muted-foreground hover:text-foreground underline-offset-2 hover:underline"
                      onClick={() => setShowStaleSeries((v) => !v)}
                      data-testid="toggle-stale-series"
                    >
                      {showStaleSeries ? "Hide" : "Show"} {staleSeriesCount} stale series
                    </button>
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
                          <span className="truncate">{cat}</span>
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
                          return (
                            <button
                              key={m}
                              className={`flex items-center w-full text-left px-2 py-0.5 text-xs rounded ${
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
                              <span className="truncate">{m}</span>
                              {plottedCount > 1 && (
                                <span className="ml-auto text-[10px] font-mono bg-primary/20 text-primary px-1 rounded">
                                  ×{plottedCount}
                                </span>
                              )}
                            </button>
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

          {/* Fundamental Series — from uploaded Excel */}
          <SectionHeader
            title="Fundamental Series"
            icon={<FileSpreadsheet className="w-3.5 h-3.5" />}
            section="fundamental"
            isOpen={openSections.has("fundamental")}
            onToggle={() => toggleSection("fundamental")}
          />
          {openSections.has("fundamental") && (
            <div className="px-2 pb-2 space-y-2">
              {uploadedSheets.length > 0 && (
                <div className="text-[11px] text-muted-foreground">
                  {uploadedSheets.length} sheets, {uploadedSheets.reduce((s, sh) => s + sh.metrics.length, 0)} metrics loaded.
                </div>
              )}

              {/* Loaded workbooks list */}
              {loadedWorkbooks.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Loaded Workbooks</div>
                  {loadedWorkbooks.map(wb => (
                    <div key={wb.name} className="flex items-center gap-1.5 px-2 py-1 rounded bg-accent/30 border border-border/50 text-[11px]">
                      <FileSpreadsheet className="w-3 h-3 text-emerald-400 flex-shrink-0" />
                      <span className="truncate flex-1 text-muted-foreground" title={wb.name}>{wb.name}</span>
                      <span className="text-[9px] text-muted-foreground/60 flex-shrink-0">{wb.sheetCount}sh / {wb.metricCount}m</span>
                      {onRemoveWorkbook && (
                        <button
                          className="text-muted-foreground/50 hover:text-red-400 transition-colors flex-shrink-0"
                          onClick={() => onRemoveWorkbook(wb.name)}
                          title={`Remove ${wb.name}`}
                          data-testid={`remove-wb-${wb.name}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {fundTickers.length > 0 ? (
                <>
                  {/* Fundamental ticker picker */}
                  <Popover open={fundTickerOpen} onOpenChange={setFundTickerOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full h-7 justify-between px-2 text-[11px] font-mono"
                        data-testid="fund-ticker-picker"
                      >
                        {fundTicker || "Select ticker"}
                        <ChevronsUpDown className="w-3 h-3 ml-1 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[260px] p-0" align="start">
                      <Command>
                        <CommandInput placeholder="Search uploaded ticker..." className="h-8 text-xs" />
                        <CommandList className="max-h-[250px]">
                          <CommandEmpty>No ticker found.</CommandEmpty>
                          <CommandGroup>
                            {fundTickers.map(t => (
                              <CommandItem
                                key={t}
                                value={t}
                                onSelect={() => {
                                  setFundTicker(t);
                                  setFundTickerOpen(false);
                                }}
                                className="text-xs"
                              >
                                <Check className={`w-3 h-3 mr-1.5 flex-shrink-0 ${fundTicker === t ? "opacity-100" : "opacity-0"}`} />
                                <span className="font-mono font-semibold">{t}</span>
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>

                  {/* Add mode controls (shared with Pick Series) */}
                  <div className="space-y-1.5 p-2 rounded bg-accent/30 border border-border/50">
                    <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                      Add mode
                    </div>
                    <Select
                      value={addMode}
                      onValueChange={(v) => setAddMode(v as AddMode)}
                    >
                      <SelectTrigger className="h-6 text-[11px]" data-testid="fund-add-mode">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="new-each">New pane per series</SelectItem>
                        <SelectItem value="new-all">New pane (all together)</SelectItem>
                        <SelectItem value="overlay">Overlay on pane</SelectItem>
                      </SelectContent>
                    </Select>
                    {addMode === "overlay" && panes.length > 0 && (
                      <Select value={targetPane} onValueChange={setTargetPane}>
                        <SelectTrigger className="h-6 text-[11px]" data-testid="fund-target-pane">
                          <SelectValue placeholder="Target pane" />
                        </SelectTrigger>
                        <SelectContent>
                          {panes.map((p) => (
                            <SelectItem key={p.id} value={String(p.id)}>{p.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>

                  {/* Metric search */}
                  <div className="relative">
                    <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                    <Input
                      placeholder="Search metrics..."
                      value={fundMetricSearch}
                      onChange={(e) => setFundMetricSearch(e.target.value)}
                      className="h-7 text-xs pl-7 bg-background"
                      data-testid="fund-metric-search"
                    />
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    Click to add/remove series for <span className="font-mono font-semibold text-emerald-400">{fundTicker}</span>
                  </div>

                  {/* Metric list */}
                  <div className="space-y-0.5 max-h-[400px] overflow-y-auto">
                    {filteredFundMetrics.map((m) => {
                      const seriesId = `uploaded:${fundTicker}:${m.name}`;
                      const isPlotted = plottedSeries.some(s => s.id === seriesId);
                      const plottedItem = plottedSeries.find(s => s.id === seriesId);
                      return (
                        <button
                          key={m.name}
                          className={`flex items-center w-full text-left px-2 py-0.5 text-xs rounded ${
                            isPlotted ? "bg-emerald-500/10 text-emerald-400" : "hover:bg-accent"
                          }`}
                          onClick={() => {
                            if (isPlotted) {
                              onRemoveSeries(seriesId);
                            } else {
                              const colorIdx = plottedSeries.length;
                              const series: PlottedSeries = {
                                id: seriesId,
                                ticker: fundTicker,
                                metric: `xl:${m.name}`,
                                color: getSeriesColor(colorIdx),
                                paneIndex: 0,
                                data: m.data,
                                visible: true,
                                label: `${fundTicker} - ${m.name}`,
                              };
                              const tgtPaneId = targetPane !== "auto" ? parseInt(targetPane) : undefined;
                              onAddSeriesWithMode([series], addMode, tgtPaneId);
                            }
                          }}
                          data-testid={`fund-metric-${m.name}`}
                        >
                          {isPlotted ? (
                            <span
                              className="w-2 h-2 rounded-full mr-2 flex-shrink-0"
                              style={{ backgroundColor: plottedItem?.color }}
                            />
                          ) : (
                            <Plus className="w-3 h-3 mr-2 flex-shrink-0 opacity-30" />
                          )}
                          <span className="truncate">{m.name}</span>
                          <span className="ml-auto text-[9px] text-muted-foreground/50 pl-1">{m.data.length}pts</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="text-[10px] text-muted-foreground text-center py-2">
                  No fundamental data loaded.<br />
                  Upload via <span className="font-semibold">Data Management</span> panel.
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
                            className="cursor-grab active:cursor-grabbing text-muted-foreground/50 hover:text-muted-foreground flex-shrink-0"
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
                        <div
                          key={s.id}
                          className="flex items-center gap-1 px-1 py-0.5 rounded text-xs hover:bg-accent group"
                        >
                          {/* Color swatch — click to open style popover */}
                          <Popover>
                            <PopoverTrigger asChild>
                              <button
                                className="w-2.5 h-2.5 rounded-sm flex-shrink-0 ring-1 ring-white/10 hover:ring-white/30 transition-all cursor-pointer"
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
                                        s.color === c ? "ring-white scale-110" : "ring-white/20 hover:ring-white/50"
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
                              {/* Per-series display frequency */}
                              <div className="space-y-1">
                                <label className="text-[10px] text-muted-foreground" title="Downsample this series to weekly/monthly period-end points (overrides the pane's C/W/M chip; needs a finer chart frequency)">Frequency</label>
                                <div className="flex items-center gap-1">
                                  {([
                                    { value: undefined, label: "Chart" },
                                    { value: "weekly", label: "Weekly" },
                                    { value: "monthly", label: "Monthly" },
                                  ] as const).map((f) => (
                                    <button
                                      key={f.label}
                                      className={`flex-1 h-7 rounded text-[10px] font-mono transition-all ${
                                        (s.freq ?? undefined) === f.value
                                          ? "bg-primary text-primary-foreground"
                                          : "bg-accent hover:bg-accent/80 text-muted-foreground"
                                      }`}
                                      onClick={() => onUpdateSeries(s.id, { freq: f.value })}
                                      data-testid={`series-freq-${f.value ?? "chart"}-${s.id}`}
                                    >
                                      {f.label}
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
                            className="p-0.5 text-muted-foreground/60 hover:text-foreground disabled:opacity-20 disabled:hover:text-muted-foreground/60"
                            disabled={paneIdx === 0}
                            onClick={() => onMoveSeriesToPane(s.id, panes[paneIdx - 1].id)}
                            title="Move to pane above"
                            data-testid={`move-series-up-${s.id}`}
                          >
                            <ChevronUp className="w-3 h-3" />
                          </button>
                          <button
                            className="p-0.5 text-muted-foreground/60 hover:text-foreground disabled:opacity-20 disabled:hover:text-muted-foreground/60"
                            disabled={paneIdx === panes.length - 1}
                            onClick={() => onMoveSeriesToPane(s.id, panes[paneIdx + 1].id)}
                            title="Move to pane below"
                            data-testid={`move-series-down-${s.id}`}
                          >
                            <ChevronDown className="w-3 h-3" />
                          </button>
                          {/* Duplicate this series into a brand-new pane (copy, not move) */}
                          <button
                            className="opacity-0 group-hover:opacity-100 p-0.5 text-muted-foreground/60 hover:text-foreground"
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
                      ))}
                      {(seriesByPane[pane.id] || []).length === 0 && (
                        <div className="text-[10px] text-muted-foreground/40 px-1">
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
                                    <span className="font-mono text-muted-foreground/70">({groupList.length})</span>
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

          {/* (legacy) Formula / Series Builder — superseded by Pairs & Formula */}
          {false && (
            <div className="px-2 pb-2 space-y-2">
              {/* Series A */}
              <div className="space-y-1">
                <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                  Series A
                </div>
                <Popover open={tickerAPopoverOpen} onOpenChange={setTickerAPopoverOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full h-6 justify-between px-2 text-[11px] font-mono"
                      data-testid="formula-ticker-a"
                    >
                      {formulaTickerA || "Ticker"}
                      <ChevronsUpDown className="w-3 h-3 ml-1 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[220px] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Search ticker..." className="h-7 text-[11px]" />
                      <CommandList className="max-h-[200px]">
                        <CommandEmpty>No ticker found.</CommandEmpty>
                        <CommandGroup>
                          {tickers.map(t => (
                            <CommandItem
                              key={t.ticker}
                              value={`${t.ticker} ${t.name}`}
                              onSelect={() => {
                                setFormulaTickerA(t.ticker);
                                setTickerAPopoverOpen(false);
                              }}
                              className="text-[11px]"
                            >
                              <Check className={`w-3 h-3 mr-1 flex-shrink-0 ${formulaTickerA === t.ticker ? "opacity-100" : "opacity-0"}`} />
                              <span className="font-mono font-bold mr-1">{t.ticker}</span>
                              <span className="text-muted-foreground truncate text-[10px]">{t.name.slice(0, 20)}</span>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                <Select value={formulaMetricA} onValueChange={setFormulaMetricA}>
                  <SelectTrigger className="h-6 text-[11px]" data-testid="formula-metric-a">
                    <SelectValue placeholder="Metric" />
                  </SelectTrigger>
                  <SelectContent className="max-h-[200px]">
                    {allMetrics.map(m => (
                      <SelectItem key={m} value={m}>{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Operator */}
              <div className="space-y-1">
                <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                  Operator
                </div>
                <Select value={formulaOperator} onValueChange={setFormulaOperator}>
                  <SelectTrigger className="h-6 text-[11px]" data-testid="formula-operator">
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

              {/* Right side toggle */}
              <div className="space-y-1">
                <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                  Right side
                </div>
                <Select value={formulaRightSide} onValueChange={(v) => setFormulaRightSide(v as "series" | "number")}>
                  <SelectTrigger className="h-6 text-[11px]" data-testid="formula-right-side">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="series">Another series</SelectItem>
                    <SelectItem value="number">A number</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Series B or Number input */}
              {formulaRightSide === "series" ? (
                <div className="space-y-1">
                  <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                    Series B
                  </div>
                  <Popover open={tickerBPopoverOpen} onOpenChange={setTickerBPopoverOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full h-6 justify-between px-2 text-[11px] font-mono"
                        data-testid="formula-ticker-b"
                      >
                        {formulaTickerB || "Ticker"}
                        <ChevronsUpDown className="w-3 h-3 ml-1 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[220px] p-0" align="start">
                      <Command>
                        <CommandInput placeholder="Search ticker..." className="h-7 text-[11px]" />
                        <CommandList className="max-h-[200px]">
                          <CommandEmpty>No ticker found.</CommandEmpty>
                          <CommandGroup>
                            {tickers.map(t => (
                              <CommandItem
                                key={t.ticker}
                                value={`${t.ticker} ${t.name}`}
                                onSelect={() => {
                                  setFormulaTickerB(t.ticker);
                                  setTickerBPopoverOpen(false);
                                }}
                                className="text-[11px]"
                              >
                                <Check className={`w-3 h-3 mr-1 flex-shrink-0 ${formulaTickerB === t.ticker ? "opacity-100" : "opacity-0"}`} />
                                <span className="font-mono font-bold mr-1">{t.ticker}</span>
                                <span className="text-muted-foreground truncate text-[10px]">{t.name.slice(0, 20)}</span>
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                  <Select value={formulaMetricB} onValueChange={setFormulaMetricB}>
                    <SelectTrigger className="h-6 text-[11px]" data-testid="formula-metric-b">
                      <SelectValue placeholder="Metric" />
                    </SelectTrigger>
                    <SelectContent className="max-h-[200px]">
                      {allMetrics.map(m => (
                        <SelectItem key={m} value={m}>{m}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                    Number
                  </div>
                  <Input
                    type="number"
                    step="any"
                    placeholder="e.g. 100"
                    value={formulaConstant}
                    onChange={(e) => setFormulaConstant(e.target.value)}
                    className="h-6 text-[11px] bg-background"
                    data-testid="formula-constant"
                  />
                </div>
              )}

              {/* Label */}
              <div className="space-y-1">
                <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                  Label (optional)
                </div>
                <Input
                  placeholder={autoFormulaLabel}
                  value={formulaLabel}
                  onChange={(e) => setFormulaLabel(e.target.value)}
                  className="h-6 text-[11px] bg-background"
                  data-testid="formula-label"
                />
              </div>

              {/* Add to pane */}
              <div className="space-y-1">
                <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">
                  Add to pane
                </div>
                <Select value={formulaPaneTarget} onValueChange={setFormulaPaneTarget}>
                  <SelectTrigger className="h-6 text-[11px]" data-testid="formula-pane-target">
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

              {/* Error */}
              {formulaError && (
                <div className="text-[11px] text-destructive">{formulaError}</div>
              )}

              {/* Submit */}
              <Button
                size="sm"
                className="w-full h-7 text-xs"
                onClick={handleAddFormula}
                disabled={formulaLoading}
                data-testid="formula-add"
              >
                {formulaLoading ? "Computing..." : "Add formula series"}
              </Button>
            </div>
          )}


        </div>
      </ScrollArea>
    </div>
  );
}

// ── Macro Overlay Section ──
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
                <span className="text-[9px] text-muted-foreground/60 ml-auto">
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
                      isOverlaid ? "bg-amber-500/10 text-amber-400" : "hover:bg-accent"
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
                    <span className="text-[9px] text-muted-foreground/50 font-mono ml-1">{s.freq}</span>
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

  const corrKey = `${legA}|${metricA}|${legB}|${metricB}`;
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
      const aL = `${a}${tfMark(tfA, tfWinA)}`;
      const bL = `${b}${tfMark(tfB, tfWinB)}`;
      const lagS = lagBars !== 0 ? ` lag${lagBars > 0 ? "+" : ""}${lagBars}` : "";
      return `Corr(${aL}, ${bL}) ${zwin}d${lagS}`;
    }
    const suffix = needsZWin ? ` — ${outputDef?.label} (${zwin}d)` : ` — ${outputDef?.label}`;
    return `${a} / ${b}${suffix}`;
  }, [mode, operator, legA, legB, metricA, metricB, rightSide, constant, needsZWin, outputDef, zwin, output, tfA, tfB, tfWinA, tfWinB, lagBars]);

  // Fetch a {time,value} series for a leg (close → fetchCloseSeries, else getMetricSeries)
  const fetchLeg = useCallback(async (ticker: string, metric: string): Promise<TV[]> => {
    if (metric === "close") {
      const cs = await fetchCloseSeries(ticker);
      return cs.map((p) => ({ time: p.time, value: p.close }));
    }
    const ms = await getMetricSeries(ticker, metric);
    return ms.map((p: any) => ({ time: p.time, value: p.value }));
  }, []);

  const handleAdd = useCallback(async () => {
    setError("");
    if (!legA) { setError("Pick Leg A"); return; }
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
          ticker: legA,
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
            ticker: legA,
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
          ticker: legA,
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
  }, [mode, legA, legB, metricA, metricB, operator, rightSide, constant, label, autoLabel, output, zwin, betaLookback, olsResidWin, spreadZwin, bandMode, paneTarget, plottedSeries.length, onAddFormulaSeries, fetchLeg, tfA, tfB, tfWinA, tfWinB, lagBars]);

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
    });
    setShowSaveForm(false);
    setPresetName("");
    setPresetsTick((t) => t + 1);
  }, [presetName, legA, legB, metricA, metricB, tfA, tfB, tfWinA, tfWinB, lagBars, lagMax, zwin]);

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

  // Categorized grouping of the available metrics for the picker dropdown.
  const metricCategories = useMemo(() => groupMetricsRecord(metricOptions), [metricOptions]);

  const MetricPicker = ({
    value, onChange, testId,
  }: { value: string; onChange: (v: string) => void; testId: string }) => (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-6 text-[11px]" data-testid={testId}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-[420px]">
        {Object.entries(metricCategories).map(([cat, metrics]) => (
          <div key={cat}>
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              {cat}
            </div>
            {metrics.map((m) => (
              <SelectItem key={m} value={m} className="text-[11px]">
                <span className="whitespace-nowrap">{m}</span>
              </SelectItem>
            ))}
          </div>
        ))}
      </SelectContent>
    </Select>
  );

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
        <MetricPicker value={metricA} onChange={setMetricA} testId="pf-metric-a" />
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
          <MetricPicker value={metricB} onChange={setMetricB} testId="pf-metric-b" />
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
                            ? r > 0 ? "text-emerald-300/70" : "text-rose-300/70"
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
// so the classification-chip filter state survives parent re-renders.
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
  // Same six-level classification chips as the Charts-tab ticker carousel.
  const { classFilters, setClassFilters, classOptions, filtered } = useTickerClassFilter(sorted);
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
        <ClassFilterRow
          filters={classFilters}
          onChange={setClassFilters}
          options={classOptions}
          testIdPrefix={testId}
        />
        <Command>
          <CommandInput placeholder="Search ticker..." className="h-7 text-[11px]" />
          <CommandList className="max-h-[260px]">
            <CommandEmpty>No ticker found.</CommandEmpty>
            <CommandGroup>
              {filtered.map((t) => (
                <CommandItem
                  key={t.ticker}
                  value={`${t.ticker} ${t.name || ""}`}
                  onSelect={() => { onChange(t.ticker); setOpen(false); }}
                  className="text-[11px]"
                >
                  <Check className={`w-3 h-3 mr-1 flex-shrink-0 ${value === t.ticker ? "opacity-100" : "opacity-0"}`} />
                  <span className="font-mono font-bold mr-1 whitespace-nowrap">{t.ticker}</span>
                  <span className="text-muted-foreground text-[10px] flex-1 min-w-0 truncate" title={t.name}>
                    {t.name}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
