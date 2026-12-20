import { formatEventTime } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useGridSplits } from "@/lib/useGridSplits";
import { useClassTaxonomy } from "@/lib/classLevels";
import { CreateAlertButton } from "@/stock-alerts/viz/create-alert";
import { GlobalPickerSwitch } from "@/components/GlobalTickerPicker";
import { StockSymbolPicker } from "@/components/charts/StockSymbolPicker";
import { ComparedPaneChip } from "@/components/charts/ComparedPaneChip";
import { isComparedTicker } from "@/lib/comparedStocks";
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { useRef, useEffect, useState, useMemo, useCallback } from "react";
import { pairAnchor } from "@/lib/pairSymbol";
import { getMacroEventDates, MACRO_EVENT_TYPES, getDates } from "@/lib/dataService";
import { isMacroSeries, snapMacroOntoAxis } from "@/lib/macroOverlay";
import { ownDailyAxis } from "@/lib/chartBars";
import { reportedEarningsDates } from "@/lib/reportedEarnings";
import { reportedExDividendDates } from "@/lib/reportedExDividends";
import { getChartSignals, onChartSignals, clearChartSignals } from "@/lib/chartBridge";
import { fetchIntradayBars, intradayForming, type IntradayBar } from "@/lib/fetchIntradayBars";
import { useDataRev } from "@/lib/dataRefresh";
import {
  downsampleSeries,
  downsampleOhlc,
  intradayToOhlc,
  intradayToLine,
  fillDailyOntoHourlyAxis,
  alignIntradayToAxis,
  snapDatesToAxisDates,
  snapSeriesToAxisDates,
  datesToAxisTimestamps,
  type ChartFrequency,
} from "@/lib/chartFrequency";
import type { EventType } from "@/lib/dataService";
import type { PlottedSeries, ChartConfig, PaneInfo } from "@/pages/Dashboard";
import { parsePairTicker, getMetricSeriesResolved } from "@/pages/Dashboard";
import { useBaskets } from "@/lib/useBaskets";
import { listedBaskets, isAutoBasketId } from "@/lib/autoBaskets";
import { resolveRatioLeg, matchBasketsByName } from "@/lib/ratioLegSearch";
import type { TickerMeta } from "@shared/schema";
import type { ActiveIndicators, ChartPaneHandle, DrawingSpec } from "./ChartPane";
import { parseSubChartKey, getInstances, setInstances, effGroup, textOf } from "@/lib/indicatorInstances";
import type { IChartApi } from "lightweight-charts";
import ChartPane, { gridColorFor, withSubTransform, type SubTransformSetting } from "./ChartPane";
import { useResolvedTheme } from "@/lib/theme";
import IndicatorsPanel, { cloneIndicators } from "./IndicatorsPanel";
import AttributionPickerPanel from "./AttributionPickerPanel";
import QuickAnalyzePanel from "./QuickAnalyzePanel";
import { ResizableSidebar } from "@/components/ResizableSidebar";
import SignalEngineAnalyzer from "./SignalEngineAnalyzer";
import { cycleLabelsMode, labelsModeLabel, labelsModeTitle, priceLinesModeLabel, priceLinesModeTitle, chromeModeName } from "@/lib/gridPref";
import { SeededOverlaysManager } from "./SeededOverlaysManager";
import { ChartsSimilarSetupsPanel } from "./ChartsSimilarSetupsPanel";
import { ResponseLegsPanel } from "./ResponseLegsPanel";
import ChartsPdSubplots, { type PdSubplotsState } from "./ChartsPdSubplots";
import {
  PanelLeftOpen,
  Maximize2,
  Minimize2,
  ZoomIn,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Check,
  Loader2,
  Layers,
  CalendarDays,
  Globe,
  Megaphone,
  CircleDollarSign,
  Save,
  Trash2,
  X,
  LayoutTemplate,
  Palette,
  FolderOpen,
  FilePlus,
  Pencil,
  ArrowLeft,
  Eye,
  Sparkles,
  StickyNote,
  Search,
  Filter,
  Tag,
  EyeOff,
  MousePointer2,
  Minus,
  Repeat,
  Plus,
} from "lucide-react";
import { FilterDropdown, TagFilterDropdowns, emptyClassFilters, type ClassFilters } from "./ClassificationFilters";
import GridLayoutPicker, { gridContainerStyle, gridSlots, parseGrid } from "./GridLayoutPicker";
import type { GridLayout } from "./GridLayoutPicker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { DrawToolControls, RangeButtons } from "@/components/DrawToolbar";
import { consumeResearchOrigin, goBackToResearch } from "@/lib/researchReturn";
import { consumeIndicatorHandoff, writeIndicatorHandoff, handoffSeriesLabel } from "@/lib/chartIndicatorHandoff";
import { getMaLines, setMaLines, MA_KEYS, type MaKey } from "./ChartPane";
import { nextIid } from "@/lib/indicatorInstances";
import { ALERT_EXPR_ID, ALERT_EXPR_PRICE_ID } from "@/lib/indicatorRegistry";
import { closeRatioPair } from "@/lib/ratioCandles";
import { requestOverlaySource, withoutOverlay } from "@/lib/indicatorLines";
import { Input } from "@/components/ui/input";
import DateInput from "@/components/DateInput";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import type { CustomChartView, PairsPresetDef, RelativeValuePresetDef, SavedCustomChart } from "@/pages/Dashboard";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getTickers } from "@/lib/dataService";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { isMetricUnavailable } from "@/lib/metricCategories";
import MetricPicker from "@/components/MetricPicker";
import { ModeChip, OtherModeToggle, useModeItemFilter } from "@/components/ModeTag";
import { foreignModeLabel, DATA_MODE_LABEL } from "@/lib/dataMode";
import { BOOT_DATA_MODE } from "@/lib/dataModeBoot";
import { useRegimeBands, type RegimeBand } from "@/lib/regimeShading";
import { REGIME_PRESETS } from "@shared/macroRegimes";
import { ValuationAsOfChip } from "@/components/ValuationAsOf";

// Legacy LayoutMode replaced by GridLayout from GridLayoutPicker

/** Chart annotation record returned by /api/annotations */
interface Annotation {
  id: string | number;
  ticker: string;
  date: string;
  text: string;
  color: string;
}

interface ChartAreaProps {
  plottedSeries: PlottedSeries[];
  panes: PaneInfo[];
  /** Draw today's session so far apart on each pane (ChartPane `liveDay`): Charts only. */
  liveDay?: boolean;
  /** Temporary research view (a research "Plot on Charts") — shows a banner
   *  with "Restore my layout". null/undefined = normal Charts. */
  researchView?: { label: string; seriesLabel: string; ticker: string; activatedAt?: number; range?: string; source?: string; periods?: RegimeBand[] } | null;
  onExitResearchView?: () => void;
  /** Persist a pane's C/W/M display-frequency chip into pane state. */
  onPaneFreqChange?: (paneId: number, f: "chart" | "weekly" | "monthly") => void;
  /** Persist a pane's Raw / Z / % / SymLog header toggle into pane state. */
  onPaneTransformChange?: (paneId: number, s: SubTransformSetting) => void;
  /** Persist a pane's LOG price scale into pane state. */
  onPaneLogChange?: (paneId: number, on: boolean) => void;
  activeTicker: string | null;
  /** Display label for activeTicker (resolves BASKET:<id> to the basket name). */
  activeTickerLabel?: string | null;
  chartConfig: ChartConfig;
  /** Update chartConfig from toolbar controls (axis-labels toggle). */
  onChartConfigChange?: (c: ChartConfig) => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  tickerList: TickerMeta[];
  /** Classification-filtered subset of tickerList that feeds the carousel
   *  dropdown + prev/next navigation (full tickerList still drives the
   *  pairs/correlation pickers). */
  carouselTickerList: TickerMeta[];
  /** Active carousel classification filters (Economy → Subindustry). */
  carouselClassFilters: ClassFilters;
  onCarouselClassFiltersChange: (f: ClassFilters) => void;
  /** Unique values per classification level (full universe) for the chips. */
  carouselClassOptions: Record<string, string[]>;
  currentTickerIndex: number;
  onNavigateTicker: (dir: "next" | "prev") => void;
  onSelectTicker: (ticker: string) => void;
  activeView: string;
  presetViews: string[];
  /** Optional labeled view groups; when present, renders the preset-view
   *  menu as labeled groups, falling back to the presetViews/fundamentalViews/
   *  interviewViews trio when absent. */
  viewGroups?: { label: string; items: string[] }[];
  fundamentalViews?: string[];
  interviewViews?: string[];
  customChartViews: CustomChartView[];
  onChangeView: (view: string) => void;
  onSaveCustomView: (label: string, metrics: string[]) => void;
  onDeleteCustomView: (id: number) => void;
  isSavingView: boolean;
  currentMetrics: string[];
  isLoadingView: boolean;
  ohlcData: any;
  ohlcCache: Record<string, any>;
  /** Open the macro overlay section in the sidebar */
  onOpenMacroOverlay?: () => void;
  /** Called to add a computed series (e.g. rolling correlation) to the chart */
  onAddFormulaSeries?: (series: PlottedSeries, targetPaneId?: number) => number;
  /** Right-click pane menu handlers (Charts) — threaded to each ChartPane. */
  onDuplicateSeries?: (seriesId: string) => void;
  onRemovePane?: (paneId: number) => void;
  /** Compared stocks (docs/charts-compare-stocks-plan.md C3): add a stock's price pane below,
   *  swap a compared pane's stock, clear them all; `comparedStocks` = the symbols shown now. */
  onAddStock?: (symbol: string, opts?: { copyIndicators?: boolean; mode?: "below" | "overlay" }) => void | Promise<void>;
  /** `fromTicker` = swap only that overlaid stock in the pane (overlay chips). */
  onSwapPaneTicker?: (paneId: number, symbol: string, fromTicker?: string) => void | Promise<void>;
  /** Remove one overlaid stock from a pane (overlay chip). */
  onRemoveComparedFromPane?: (paneId: number, ticker: string) => void;
  /** Persist a pane's Compare % toggle (every series from 0% at the left edge, one axis). */
  onPaneCompareChange?: (paneId: number, on: boolean) => void;
  onClearComparedStocks?: () => void;
  comparedStocks?: string[];
  onReorderPanes?: (fromId: number, toId: number) => void;
  /** Inline metric swap: change a series' metric in place (refetches data). */
  onChangeSeriesMetric?: (seriesId: string, newMetric: string) => void;
  /** Optional slot rendered at the right side of the top toolbar */
  toolbarRight?: React.ReactNode;
  /** Workspace drawings: per-pane specs to re-create when `drawingsNonce`
   *  changes, and a callback with every pane's drawings after each change. */
  drawingsSnapshot?: Record<string, DrawingSpec[]>;
  drawingsNonce?: number;
  onDrawingsChange?: (byPane: Record<string, DrawingSpec[]>) => void;
  /** Fires when crosshair time changes (for syncing data table) */
  onCrosshairTimeChange?: (time: string | null) => void;
  /** Pairs preset definitions */
  pairsPresets?: PairsPresetDef[];
  /** Called to load a pairs preset — returns indicators map for auto-apply */
  onLoadPairsPreset?: (preset: PairsPresetDef, tickerB: string) => Promise<Record<number, ActiveIndicators> | undefined>;
  /** Relative-value preset definitions */
  relativeValuePresets?: RelativeValuePresetDef[];
  /** Called to load a relative-value preset — returns indicators map for auto-apply */
  onLoadRelativeValuePreset?: (preset: RelativeValuePresetDef, tickerB: string) => Promise<Record<number, ActiveIndicators> | undefined>;
  // ── Server-backed custom charts (persistent blank canvases) ──
  /** Create a new blank server-backed chart and make it active */
  onNewChart?: () => void;
  /** Save the current view as a brand-new server-backed chart (name optional) */
  onSaveCurrentAsNewChart?: (name?: string) => void;
  /** Force-save the active custom chart immediately (bypasses autosave debounce) */
  onManualSaveCustomChart?: () => void;
  /** True while a custom-chart save mutation is in flight */
  isSavingCustomChart?: boolean;
  /** Timestamp (ms) of the last successful manual save, or null */
  lastManualSaveAt?: number | null;
  /** Whether autosave is enabled */
  autoSaveEnabled?: boolean;
  /** Called when autosave enabled toggle changes */
  onAutoSaveEnabledChange?: (enabled: boolean) => void;
  /** List of saved server-backed custom charts */
  savedCustomCharts?: SavedCustomChart[];
  /** The active custom chart id, or null when in carousel mode */
  activeCustomChartId?: number | null;
  /** Load a saved custom chart by id */
  onLoadCustomChart?: (id: number) => void;
  /** Rename a saved custom chart */
  onRenameCustomChart?: (id: number, name: string) => void;
  /** Delete a saved custom chart */
  onDeleteCustomChart?: (id: number) => void;
  /** Exit custom-chart mode, returning to the carousel */
  onExitCustomChart?: () => void;
  /** Current grid layout mode (persisted by parent) */
  layoutMode?: GridLayout;
  /** Called when user changes grid layout */
  onLayoutModeChange?: (mode: GridLayout) => void;
  /** Per-pane indicator state (lifted to parent for persistence) */
  indicatorsMap?: Record<number, ActiveIndicators>;
  /** Called when indicators change on any pane */
  onIndicatorsMapChange?: (map: Record<number, ActiveIndicators>) => void;
  /** Per-pane color-by-metric state (lifted to parent for persistence) */
  colorByMap?: Record<number, string>;
  /** Called when color-by settings change on any pane */
  onColorByMapChange?: (map: Record<number, string>) => void;
}

// Stable identity for "no indicators" — an inline `|| {}` mints a new object
// every render, and that identity sits in the dep array of the ChartPane
// effect that tears down and recreates every sub-chart.
const EMPTY_INDICATORS: ActiveIndicators = {};
/** Raw / All — passing it to withSubTransform deletes a sub-pane's saved transform. */
const NO_TRANSFORM = { t: "raw" as const, w: 0 };
// Stable empty list for toggled-off vertical-line props (a literal `[]` is a
// new dep for ChartPane's series-sync effect on every render).
const NO_LINES: any = Object.freeze([]);

// Carousel classification filter chips (broad → narrow). Chips with only one
// unique value across the universe are auto-hidden to keep the popover tidy.
const CAROUSEL_CLASS_FIELDS = [
  { key: "economy", label: "Economy" },
  { key: "sector", label: "Sector" },
  { key: "subsector", label: "Subsector" },
  { key: "industryGroup", label: "Ind. Group" },
  { key: "industry", label: "Industry" },
  { key: "subindustry", label: "Subindustry" },
] as const;

export default function ChartArea({
  plottedSeries,
  panes,
  researchView,
  onExitResearchView,
  onPaneFreqChange,
  onPaneTransformChange,
  onPaneLogChange,
  liveDay = false,
  activeTicker,
  activeTickerLabel,
  chartConfig,
  onChartConfigChange,
  sidebarOpen,
  onToggleSidebar,
  tickerList,
  carouselTickerList,
  carouselClassFilters,
  onCarouselClassFiltersChange,
  carouselClassOptions,
  currentTickerIndex,
  onNavigateTicker,
  onSelectTicker,
  activeView,
  presetViews,
  viewGroups,
  fundamentalViews,
  interviewViews,
  customChartViews,
  onChangeView,
  onSaveCustomView,
  onDeleteCustomView,
  isSavingView,
  currentMetrics,
  isLoadingView,
  ohlcData,
  ohlcCache,
  onOpenMacroOverlay,
  onAddFormulaSeries,
  onDuplicateSeries,
  onRemovePane,
  onAddStock,
  onSwapPaneTicker,
  onRemoveComparedFromPane,
  onPaneCompareChange,
  onClearComparedStocks,
  comparedStocks = [],
  onReorderPanes,
  onChangeSeriesMetric,
  toolbarRight,
  drawingsSnapshot,
  drawingsNonce,
  onDrawingsChange,
  onCrosshairTimeChange,
  pairsPresets,
  onLoadPairsPreset,
  relativeValuePresets,
  onLoadRelativeValuePreset,
  onNewChart,
  onSaveCurrentAsNewChart,
  onManualSaveCustomChart,
  isSavingCustomChart,
  lastManualSaveAt,
  autoSaveEnabled = true,
  onAutoSaveEnabledChange,
  savedCustomCharts,
  activeCustomChartId,
  onLoadCustomChart,
  onRenameCustomChart,
  onDeleteCustomChart,
  onExitCustomChart,
  layoutMode: layoutModeProp,
  onLayoutModeChange,
  indicatorsMap: indicatorsMapProp,
  onIndicatorsMapChange,
  colorByMap: colorByMapProp,
  onColorByMapChange,
}: ChartAreaProps) {
  const tv = useTimeView();
  const [isMaximized, setIsMaximized] = useState(false);
  const [maximizedPaneId, setMaximizedPaneId] = useState<number | null>(null);
  const [showViewSaveInput, setShowViewSaveInput] = useState(false);
  const [newViewName, setNewViewName] = useState("");

  // ── Pairs preset picker state ──
  const [pairsPickerOpen, setPairsPickerOpen] = useState(false);
  const [pendingPairsPreset, setPendingPairsPreset] = useState<PairsPresetDef | null>(null);
  const [pendingRelValPreset, setPendingRelValPreset] = useState<RelativeValuePresetDef | null>(null);
  const [pairsTickerSearch, setPairsTickerSearch] = useState("");
  const [pairsTickerList, setPairsTickerList] = useState<TickerMeta[]>([]);

  // ── Custom-chart toolbar state ──
  const [saveAsNewChartOpen, setSaveAsNewChartOpen] = useState(false);
  const [saveAsNewChartName, setSaveAsNewChartName] = useState("");
  const [renameChartId, setRenameChartId] = useState<number | null>(null);
  const [renameChartName, setRenameChartName] = useState("");
  // My Charts: search + "current ticker only" filter, with charts grouped by ticker
  const [chartSearch, setChartSearch] = useState("");
  const [chartCurrentTickerOnly, setChartCurrentTickerOnly] = useState(false);
  // Saved views / charts from the other data mode: chip + app-wide show/hide toggle.
  const modeFilter = useModeItemFilter();

  // Each saved chart embeds its ticker inside the state JSON blob (activeTicker).
  // Derive it once so we can group/search saved charts by ticker on the client.
  const chartTickerById = useMemo(() => {
    const map = new Map<number, string | null>();
    (savedCustomCharts || []).forEach((c) => {
      let t: string | null = null;
      try {
        const s = typeof c.state === "string" ? JSON.parse(c.state) : (c.state as any);
        t = s?.activeTicker || null;
      } catch {}
      map.set(c.id, t);
    });
    return map;
  }, [savedCustomCharts]);

  // Filter by search text (name or ticker) + optional "current ticker only",
  // then group the results by ticker with the active ticker's group pinned first.
  const groupedSavedCharts = useMemo(() => {
    const q = chartSearch.trim().toLowerCase();
    const at = (activeTicker || "").toUpperCase();
    const filtered = (savedCustomCharts || []).filter((c) => {
      const t = chartTickerById.get(c.id) || "";
      if (chartCurrentTickerOnly && at && t.toUpperCase() !== at) return false;
      if (!modeFilter.keep(c.dataMode)) return false;
      if (q) {
        const hay = `${c.name} ${t}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const groups = new Map<string, SavedCustomChart[]>();
    filtered.forEach((c) => {
      const key = chartTickerById.get(c.id) || "";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(c);
    });
    const keys = Array.from(groups.keys()).sort((a, b) => {
      // Active ticker's group first, then alphabetical, "no ticker" last.
      const aActive = !!a && a.toUpperCase() === at;
      const bActive = !!b && b.toUpperCase() === at;
      if (aActive !== bActive) return aActive ? -1 : 1;
      if ((a === "") !== (b === "")) return a === "" ? 1 : -1;
      return a.localeCompare(b);
    });
    return keys.map((k) => ({ ticker: k, charts: groups.get(k)! }));
  }, [savedCustomCharts, chartTickerById, chartSearch, chartCurrentTickerOnly, activeTicker, modeFilter.showOther]);

  const totalFilteredCharts = useMemo(
    () => groupedSavedCharts.reduce((n, g) => n + g.charts.length, 0),
    [groupedSavedCharts],
  );

  // Fetch ticker list for pairs picker
  useEffect(() => {
    if (pairsPickerOpen && pairsTickerList.length === 0) {
      getTickers().then(setPairsTickerList).catch(() => {});
    }
  }, [pairsPickerOpen]);

  const handleSelectPairsPreset = useCallback((preset: PairsPresetDef) => {
    setPendingPairsPreset(preset);
    setPendingRelValPreset(null);
    setPairsPickerOpen(true);
    setPairsTickerSearch("");
  }, []);

  const handleSelectRelValPreset = useCallback((preset: RelativeValuePresetDef) => {
    setPendingRelValPreset(preset);
    setPendingPairsPreset(null);
    setPairsPickerOpen(true);
    setPairsTickerSearch("");
  }, []);

  const handlePairsTickerSelect = useCallback(async (tickerB: string) => {
    setPairsPickerOpen(false);
    if (pendingRelValPreset && onLoadRelativeValuePreset) {
      const newIndicators = await onLoadRelativeValuePreset(pendingRelValPreset, tickerB);
      if (newIndicators) {
        setIndicatorsMap(prev => ({ ...prev, ...newIndicators }));
      }
      setPendingRelValPreset(null);
      return;
    }
    if (!pendingPairsPreset || !onLoadPairsPreset) return;
    const newIndicators = await onLoadPairsPreset(pendingPairsPreset, tickerB);
    if (newIndicators) {
      setIndicatorsMap(prev => ({ ...prev, ...newIndicators }));
    }
    setPendingPairsPreset(null);
  }, [pendingPairsPreset, pendingRelValPreset, onLoadPairsPreset, onLoadRelativeValuePreset]);

  const handleSaveView = useCallback(() => {
    const name = newViewName.trim();
    if (!name || currentMetrics.length === 0) return;
    // Deduplicate metrics while preserving order
    const unique = [...new Set(currentMetrics)];
    onSaveCustomView(name, unique);
    setNewViewName("");
    setShowViewSaveInput(false);
  }, [newViewName, currentMetrics, onSaveCustomView]);

  const [crosshairData, setCrosshairData] = useState<{
    time: string;
    values: Record<string, number>;
  } | null>(null);

  // Aggregate crosshair values from ALL panes instead of letting each pane overwrite
  const crosshairValuesRef = useRef<Map<number, { time: string; values: Record<string, number> }>>(new Map());
  const crosshairFlushRef = useRef<ReturnType<typeof requestAnimationFrame> | null>(null);

  const handleCrosshairMove = useCallback((paneId: number, data: { time: string; values: Record<string, number> } | null) => {
    if (data) {
      crosshairValuesRef.current.set(paneId, data);
    } else {
      crosshairValuesRef.current.delete(paneId);
    }

    // Debounce aggregation to next animation frame
    if (crosshairFlushRef.current) cancelAnimationFrame(crosshairFlushRef.current);
    crosshairFlushRef.current = requestAnimationFrame(() => {
      const entries = Array.from(crosshairValuesRef.current.values());
      if (entries.length === 0) {
        setCrosshairData(null);
        return;
      }
      // Merge all values, preferring the most recent time
      const merged: Record<string, number> = {};
      let latestTime = entries[0].time;
      for (const entry of entries) {
        if (entry.time >= latestTime) latestTime = entry.time;
        for (const [k, v] of Object.entries(entry.values)) {
          merged[k] = v;
        }
      }
      setCrosshairData({ time: latestTime, values: merged });
    });
  }, []);

  // Notify parent of crosshair time changes (for data table sync)
  useEffect(() => {
    onCrosshairTimeChange?.(crosshairData?.time ?? null);
  }, [crosshairData?.time, onCrosshairTimeChange]);

  const [timeRange, setTimeRange] = useState("5Y");
  // A wall tile opened in Charts carries the wall's visible range.
  useEffect(() => {
    if (researchView?.range) setTimeRange(researchView.range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [researchView?.activatedAt]);
  const [showIndicators, setShowIndicators] = useState(false);
  const [showAttribution, setShowAttribution] = useState(false);
  // Per-pane indicator state: paneId → ActiveIndicators
  // Prefer prop from parent (persisted in workspace state), fall back to local.
  const [localIndicatorsMap, setLocalIndicatorsMap] = useState<Record<number, ActiveIndicators>>({});
  const indicatorsMap = indicatorsMapProp ?? localIndicatorsMap;
  // Latest map for functional updates. Calling the parent's setter from inside
  // a React updater function (the previous approach) runs it during render →
  // "Cannot update a component (Dashboard) while rendering ChartArea" (D10).
  // Resolve `next` synchronously against a ref instead, so several functional
  // updates in one tick still chain, and notify the parent outside any updater.
  const indicatorsMapRef = useRef<Record<number, ActiveIndicators>>(indicatorsMap);
  indicatorsMapRef.current = indicatorsMap;
  const setIndicatorsMap = useCallback((valOrFn: Record<number, ActiveIndicators> | ((prev: Record<number, ActiveIndicators>) => Record<number, ActiveIndicators>)) => {
    if (onIndicatorsMapChange) {
      const next = typeof valOrFn === "function" ? valOrFn(indicatorsMapRef.current) : valOrFn;
      indicatorsMapRef.current = next;
      onIndicatorsMapChange(next);
      setLocalIndicatorsMap(next);
    } else {
      setLocalIndicatorsMap(valOrFn as any);
    }
  }, [onIndicatorsMapChange]);
  const [indicatorPaneId, setIndicatorPaneId] = useState<number | null>(null);
  // Layout mode: prefer prop from parent (persisted in workspace state),
  // fall back to local state if parent doesn't provide it.
  const [localLayoutMode, setLocalLayoutMode] = useState<GridLayout>("1x1");
  const layoutMode = layoutModeProp ?? localLayoutMode;
  const setLayoutMode = useCallback((mode: GridLayout) => {
    if (onLayoutModeChange) onLayoutModeChange(mode);
    else setLocalLayoutMode(mode);
  }, [onLayoutModeChange]);
  const [panesVisible, setPanesVisible] = useState<number | "all">("all");
  // Per-track size fractions for the pane grid (drag dividers to resize).
  // Reset to equal on layout/pane-count change or via Auto-size.
  const gridRef = useRef<HTMLDivElement>(null);
  const [activeTool, setActiveTool] = useState("none");
  // Re-render on a theme switch so the themed grid colours handed to panes update.
  useResolvedTheme();
  const [drawColor, setDrawColor] = useState("#0ea5e9");
  // Measure tool: whether to fill the shaded rectangle (vs. line + box only)
  const [measureShade, setMeasureShade] = useState(true);
  // Measure tool: snap endpoints to nearest data point (magnet mode)
  const [measureMagnet, setMeasureMagnet] = useState(false);
  // "All panes" mode (applies to every drawing/measure tool): the active tool acts
  // on every pane at the same time/price spot at once, not just the pane you click.
  const [drawAll, setDrawAll] = useState(false);
  const drawAllRef = useRef(drawAll);
  drawAllRef.current = drawAll;
  // Fractal Anchor tool: period + timeframe applied when anchoring / editing fractal lines.
  const [fractalN, setFractalN] = useState(10);
  const [fractalTimeframe, setFractalTimeframe] = useState<"daily" | "weekly" | "monthly">("daily");

  // Changing the all-panes mode clears any current measurement (predictable reset).
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("reit-viz-measure-clear"));
  }, [drawAll]);
  const [tickerPopoverOpen, setTickerPopoverOpen] = useState(false);
  // "+ Add stock" popover (docs/charts-compare-stocks-plan.md C3); copying indicators is opt-in.
  const [addStockOpen, setAddStockOpen] = useState(false);
  const [addStockCopyInd, setAddStockCopyInd] = useState(false);
  // Below (own chart) or Overlay (on the main price chart, Compare %); remembered per browser.
  const [addStockMode, setAddStockModeState] = useState<"below" | "overlay">(() => {
    try { return localStorage.getItem("reit-viz:add-stock-mode") === "overlay" ? "overlay" : "below"; } catch { return "below"; }
  });
  const setAddStockMode = (m: "below" | "overlay") => { setAddStockModeState(m); try { localStorage.setItem("reit-viz:add-stock-mode", m); } catch { /* ignore */ } };
  // Ticker-search text — typing "AKR/BXP" (or "WELL/healthcare" with a basket
  // name) surfaces a "plot the ratio" entry that remaps the whole current
  // layout onto A ÷ B (see parsePairTicker).
  const [tickerQuery, setTickerQuery] = useState("");
  const { baskets: ratioBaskets } = useBaskets();
  // Baskets offered as dropdown options (twin-level auto baskets hidden; user
  // baskets first). Matching for typed legs still uses the full ratioBaskets.
  const pickerBaskets = useMemo(
    () =>
      listedBaskets(ratioBaskets).sort(
        (x, y) => Number(isAutoBasketId(x.id)) - Number(isAutoBasketId(y.id)) || x.name.localeCompare(y.name)
      ),
    [ratioBaskets]
  );
  // "Baskets" group in the ticker dropdown: plot a basket on its own. With a
  // search term it filters by name substring (cmdk's fuzzy match would light up
  // half the auto baskets) and renders ABOVE the ticker list; with no term it
  // lists every basket after the tickers. Hidden in A/B mode — the "Ratio with
  // a basket" group covers that.
  const basketsGroup = (() => {
    const q = tickerQuery.trim().toLowerCase();
    if (q.includes("/")) return null;
    const shown = q ? pickerBaskets.filter((b) => b.name.toLowerCase().includes(q)) : pickerBaskets;
    if (!shown.length) return null;
    return (
      <CommandGroup heading="Baskets" forceMount={!!q}>
        {shown.map((b) => (
          <CommandItem
            key={b.id}
            value={`basket ${b.id}`}
            forceMount={!!q}
            onSelect={() => {
              onSelectTicker(`BASKET:${b.id}`);
              setTickerPopoverOpen(false);
              setTickerQuery("");
            }}
            className="text-xs"
            data-testid="carousel-basket"
          >
            <Check
              className={`w-3 h-3 mr-1.5 flex-shrink-0 ${
                activeTicker === `BASKET:${b.id}` ? "opacity-100" : "opacity-0"
              }`}
            />
            <Layers className="w-3 h-3 mr-1.5 flex-shrink-0 text-primary" />
            <span className="font-semibold mr-2 whitespace-nowrap">{b.name}</span>
            <span className="text-muted-foreground whitespace-nowrap">{b.tickers?.length ?? 0} names</span>
          </CommandItem>
        ))}
      </CommandGroup>
    );
  })();
  const [paneOffset, setPaneOffset] = useState(0);
  const [showQuarterShading, setShowQuarterShading] = useState(false);
  // Macro regime shading (docs/macro-regimes-plan.md R5): a Regimes preset, remembered per browser.
  const [regimeShade, setRegimeShadeState] = useState<string>(() => { try { return localStorage.getItem("reit-viz:charts:regime-shading") ?? ""; } catch { return ""; } });
  const setRegimeShade = (v: string) => { setRegimeShadeState(v); try { localStorage.setItem("reit-viz:charts:regime-shading", v); } catch { /* storage blocked */ } };
  const regimeShading = useRegimeBands(regimeShade || null);
  const [showEarnings, setShowEarnings] = useState(false);
  // Fiscal-year boundary lines: first earnings report of each calendar year
  const [showFyBoundaries, setShowFyBoundaries] = useState(false);
  const [showExDiv, setShowExDiv] = useState(false);
  // ── Chart-feature toggles (local UI state; deeper wiring tracked in needsMore) ──
  const [showHoverReadout, setShowHoverReadout] = useState(false);
  const [showSignalAnalyzer, setShowSignalAnalyzer] = useState(false);
  const [showQuickAnalyze, setShowQuickAnalyze] = useState(false);
  const [showSimilarSetups, setShowSimilarSetups] = useState(false);
  const [showResponseLegs, setShowResponseLegs] = useState(false);
  const [showPDRatio, setShowPDRatio] = useState(false);
  const [showPremCorr, setShowPremCorr] = useState(false);
  // ── Annotations popover state (bundle yi/$i/ys/ru/nu/ni) ──
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [annDate, setAnnDate] = useState("");
  const [annText, setAnnText] = useState("");
  const [annColor, setAnnColor] = useState("#f59e0b");
  const [editingAnnId, setEditingAnnId] = useState<string | number | null>(null);
  const [annotationsVisible, setAnnotationsVisible] = useState(true);
  // ── Maximized side-panel enum for the in-Charts quant panels (bundle Ie) ──
  const [maximizedSidePanel, setMaximizedSidePanel] = useState<"similar" | "pd" | "legs" | null>(null);
  const [earningsDates, setEarningsDates] = useState<string[]>([]);
  const [exDivDates, setExDivDates] = useState<string[]>([]);
  // Macro event vertical line toggles
  const [activeMacroEvents, setActiveMacroEvents] = useState<Set<string>>(new Set());
  const [macroEventDates, setMacroEventDates] = useState<Record<string, string[]>>({});
  // Signals handed off via chartBridge (PriceAction "Show on chart")
  const [bridgeSignals, setBridgeSignals] = useState<{ date: string; direction?: string; label?: string }[]>([]);
  useEffect(() => {
    // Pair layouts (remap path) carry activeTicker "A/B"; signal writers key the
    // slot by leg A (the pane anchor), so look the anchor up too (P4).
    const anchor = activeTicker ? pairAnchor(activeTicker) : "";
    const load = () => {
      const payload = activeTicker ? (getChartSignals(activeTicker) ?? (anchor !== activeTicker ? getChartSignals(anchor) : null)) : null;
      setBridgeSignals(payload?.signals ?? []);
    };
    load();
    return onChartSignals((payload) => {
      if (activeTicker && (payload.ticker === activeTicker.toUpperCase() || payload.ticker === anchor.toUpperCase())) {
        setBridgeSignals(payload.signals ?? []);
      }
    });
  }, [activeTicker]);

  // ── Color-by-variable per pane ──
  // paneId → metric name
  // Prefer prop from parent (persisted in workspace state), fall back to local.
  const [localColorByMap, setLocalColorByMap] = useState<Record<number, string>>({});
  const colorByMap = colorByMapProp ?? localColorByMap;
  const setColorByMap = useCallback((valOrFn: Record<number, string> | ((prev: Record<number, string>) => Record<number, string>)) => {
    if (onColorByMapChange) {
      if (typeof valOrFn === "function") {
        setLocalColorByMap(prev => {
          const next = (valOrFn as (p: Record<number, string>) => Record<number, string>)(colorByMapProp ?? prev);
          onColorByMapChange(next);
          return next;
        });
      } else {
        onColorByMapChange(valOrFn);
        setLocalColorByMap(valOrFn);
      }
    } else {
      setLocalColorByMap(valOrFn as any);
    }
  }, [onColorByMapChange, colorByMapProp]);
  // paneId → { data: Map<time, normalisedValue>, range: {min, max} }
  const [colorByDataMap, setColorByDataMap] = useState<Record<number, { data: Map<string, number>; range: { min: number; max: number } }>>({});
  // Popover open state per pane

  // ── Annotations data (bundle gc/bs/hl + Ws/dl/Xu mutations) ──
  const queryClient = useQueryClient();
  const { data: allAnnotations = [] } = useQuery<Annotation[]>({
    queryKey: ["/api/annotations"],
  });
  const annotations = useMemo(
    () =>
      activeTicker
        ? allAnnotations.filter(
            (a) => a.ticker === activeTicker || a.ticker === "_global"
          )
        : [],
    [allAnnotations, activeTicker]
  );
  // hl: chart markers derived from visible annotations
  const annotationMarkers = useMemo(
    () =>
      annotationsVisible
        ? annotations.map((a) => ({
            time: a.date,
            color: a.color || "#f59e0b",
            label: a.text.length > 20 ? a.text.slice(0, 18) + "…" : a.text,
          }))
        : [],
    [annotations, annotationsVisible]
  );
  void annotationMarkers;
  const invalidateAnnotations = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["/api/annotations"] }),
    [queryClient]
  );
  const createAnnotation = useMutation({
    mutationFn: (body: { ticker: string; date: string; text: string; color: string }) =>
      apiRequest("POST", "/api/annotations", body),
    onSuccess: invalidateAnnotations,
  });
  const updateAnnotation = useMutation({
    mutationFn: ({ id, ...rest }: { id: string | number; text: string; date: string; color: string }) =>
      apiRequest("POST", `/api/annotations/${id}/update`, rest),
    onSuccess: invalidateAnnotations,
  });
  const deleteAnnotation = useMutation({
    mutationFn: (id: string | number) =>
      apiRequest("POST", `/api/annotations/${id}/delete`),
    onSuccess: invalidateAnnotations,
  });
  const saveAnnotation = useCallback(() => {
    if (!activeTicker || !annDate || !annText.trim()) return;
    if (editingAnnId !== null) {
      updateAnnotation.mutate({ id: editingAnnId, text: annText.trim(), date: annDate, color: annColor });
      setEditingAnnId(null);
    } else {
      createAnnotation.mutate({ ticker: activeTicker, date: annDate, text: annText.trim(), color: annColor });
    }
    setAnnDate("");
    setAnnText("");
    setAnnColor("#f59e0b");
  }, [activeTicker, annDate, annText, annColor, editingAnnId, createAnnotation, updateAnnotation]);
  const startEditAnnotation = useCallback((a: Annotation) => {
    setEditingAnnId(a.id);
    setAnnDate(a.date);
    setAnnText(a.text);
    setAnnColor(a.color);
    setAnnotationsOpen(true);
  }, []);

  // ── PD-subplots state (mirrors PremiumDiscount page state; consumed by ChartsPdSubplots) ──
  const [pdSubplotsState, setPdSubplotsState] = useState<PdSubplotsState>({
    showPDRatio: false,
    showCorrChart: false,
    valMetric: "P/FFO FY2",
    growthMetric: "FY1 FFO Growth",
    compareMode: "ticker",
    dimension: "",
    classValue: "",
    peerValueOverride: "",
    peerTicker: "",
    groupADim: "",
    groupAValue: "",
    groupBDim: "",
    groupBValue: "",
    basketId: "",
    basketAId: "",
    basketBId: "",
    rollWindow: 63,
    rollLag: 0,
    basketAggregation: "capWeighted",
  });
  const handlePdSubplotsStateChange = useCallback(
    (patch: Partial<PdSubplotsState>) =>
      setPdSubplotsState((prev) => ({ ...prev, ...patch })),
    []
  );

  // Chart sync state
  const chartsRef = useRef<Map<number, IChartApi>>(new Map());
  const syncingRef = useRef(false); // guard against recursive sync
  // Which pane the pointer is currently over. Only this "master" pane propagates
  // its crosshair to the others; without this, the synced (NaN-price) crosshair
  // we set on the other panes echoes its own crosshairMove back and overwrites
  // the master's NATIVE crosshair, dropping its horizontal line. (Sub-indicator
  // panes live inside their parent pane's wrapper, so hovering one still marks
  // the parent as master and cross-pane sync keeps working.)
  const hoveredPaneRef = useRef<number | null>(null);
  // Last crosshair time fanned out to sibling panes (dedupes LWC re-emissions).
  const lastSyncedCrosshairRef = useRef<{ paneId: number; time: unknown } | null>(null);
  // Store handler references so we can unsubscribe them (LWC v5 uses separate unsub methods)
  const syncHandlersRef = useRef<Map<number, { rangeHandler: (range: any) => void; crosshairHandler: (param: any) => void }>>(new Map());
  // Debounce timer for coordinated sync after data loads
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Track series references per pane for crosshair sync
  const paneSeriesRefsMap = useRef<Map<number, Map<string, any>>>(new Map());
  // Mirror one pane's crosshair time onto every other pane. Also called by
  // ChartPane when a hover on one of its indicator sub-charts is mirrored onto
  // its main chart: LWC 5.1 setCrosshairPosition does NOT fire crosshairMove,
  // so that programmatic set never reaches the subscription-based cascade.
  const fanOutCrosshair = useCallback((paneId: number, time: unknown) => {
    const t = time ?? null;
    // LWC re-emits crosshairMove for an unchanged position many times a
    // second while a crosshair is shown — only fan out when the time moves.
    const last = lastSyncedCrosshairRef.current;
    if (last && last.paneId === paneId && last.time === t) return;
    lastSyncedCrosshairRef.current = { paneId, time: t };
    syncingRef.current = true;
    chartsRef.current.forEach((otherChart, otherId) => {
      if (otherId === paneId) return;
      try {
        if (t != null) {
          const otherSeriesMap = paneSeriesRefsMap.current.get(otherId);
          const firstSeries = otherSeriesMap?.values().next().value;
          if (firstSeries) otherChart.setCrosshairPosition(NaN, t as any, firstSeries);
        } else {
          otherChart.clearCrosshairPosition();
        }
      } catch {}
    });
    syncingRef.current = false;
  }, []);

  // Track ChartPane imperative handles for clearDrawings etc.
  const paneRefs = useRef<Map<number, ChartPaneHandle>>(new Map());

  /**
   * After any pane loads/changes data, schedule a coordinated range sync.
   * Reads the visible logical range from the first chart that has data and
   * applies it to all others. This aligns the panes by date because every
   * ChartPane carries an invisible spacer series spanning the full global date
   * axis, so all panes share one identical time scale and logical indices map
   * to the same dates across panes (otherwise differing data lengths would
   * misalign them).
   */
  const scheduleCoordinatedSync = useCallback(() => {
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      if (syncingRef.current) return;
      const charts = chartsRef.current;
      if (charts.size < 2) return;

      // Use the first chart (lowest pane ID) as the reference
      const sortedEntries = [...charts.entries()].sort((a, b) => a[0] - b[0]);
      const [_refId, refChart] = sortedEntries[0];

      try {
        const range = refChart.timeScale().getVisibleLogicalRange();
        if (!range) return;
        syncingRef.current = true;
        for (let i = 1; i < sortedEntries.length; i++) {
          const [, otherChart] = sortedEntries[i];
          try { otherChart.timeScale().setVisibleLogicalRange(range); } catch {}
        }
      } catch {} finally {
        syncingRef.current = false;
      }
    }, 100); // 100ms debounce — enough for all panes to finish fitContent
  }, []);

  const setupSyncForChart = useCallback((paneId: number, chart: IChartApi) => {
    // Clean up old subscriptions for this pane
    const oldHandlers = syncHandlersRef.current.get(paneId);
    const oldChart = chartsRef.current.get(paneId);
    if (oldHandlers && oldChart) {
      try { oldChart.timeScale().unsubscribeVisibleLogicalRangeChange(oldHandlers.rangeHandler); } catch {}
      try { oldChart.unsubscribeCrosshairMove(oldHandlers.crosshairHandler); } catch {}
      syncHandlersRef.current.delete(paneId);
    }

    // Subscribe to visible logical range changes (scroll/zoom sync)
    const rangeHandler = (range: any) => {
      if (syncingRef.current || !range) return;
      syncingRef.current = true;
      chartsRef.current.forEach((otherChart, otherId) => {
        if (otherId !== paneId) {
          try { otherChart.timeScale().setVisibleLogicalRange(range); } catch {}
        }
      });
      syncingRef.current = false;
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(rangeHandler);

    // Subscribe to crosshair move sync
    const crosshairHandler = (param: any) => {
      if (syncingRef.current) return;
      // Only the pane under the pointer propagates. This stops the synced crosshair
      // we set on other panes from echoing back and clobbering the hovered pane's
      // native crosshair (which is what makes its horizontal line vanish).
      if (hoveredPaneRef.current !== null && hoveredPaneRef.current !== paneId) return;
      // Programmatic crosshair updates (param.sourceEvent absent) fire this
      // callback asynchronously, after syncingRef has been cleared — so the
      // ref alone can't stop the echo. Let them propagate ONLY when this pane
      // is genuinely under the pointer (hovering an indicator sub-chart mirrors
      // onto its parent programmatically and must still cascade to other panes).
      if (!param?.sourceEvent && hoveredPaneRef.current !== paneId) return;
      // LWC re-emits crosshairMove for an unchanged position many times a
      // second while a crosshair is shown — only fan out when the time moves.
      fanOutCrosshair(paneId, param?.time ?? null);
    };
    chart.subscribeCrosshairMove(crosshairHandler);

    syncHandlersRef.current.set(paneId, { rangeHandler, crosshairHandler });
  }, []);

  const handleSeriesMapUpdate = useCallback((paneId: number, seriesMap: Map<string, any>) => {
    paneSeriesRefsMap.current.set(paneId, new Map(seriesMap));
    // When series data is updated on any pane, schedule a coordinated sync
    scheduleCoordinatedSync();
  }, [scheduleCoordinatedSync]);

  const handleChartReady = useCallback((paneId: number, chart: IChartApi) => {
    chartsRef.current.set(paneId, chart);
    (window as any).__chartsPanes = chartsRef.current; // debug hook (e2e crosshair/range assertions, same as __corrCharts)
    setupSyncForChart(paneId, chart);
    // Schedule sync in case other panes are already loaded
    scheduleCoordinatedSync();
  }, [setupSyncForChart, scheduleCoordinatedSync]);

  const handleChartDestroyed = useCallback((paneId: number) => {
    // Unsubscribe handlers before chart is removed
    const handlers = syncHandlersRef.current.get(paneId);
    const chart = chartsRef.current.get(paneId);
    if (handlers && chart) {
      try { chart.timeScale().unsubscribeVisibleLogicalRangeChange(handlers.rangeHandler); } catch {}
      try { chart.unsubscribeCrosshairMove(handlers.crosshairHandler); } catch {}
    }
    syncHandlersRef.current.delete(paneId);
    chartsRef.current.delete(paneId);
    paneSeriesRefsMap.current.delete(paneId);
  }, []);

  // Resolve from the full list so the header name/tooltip stays correct even
  // when the active ticker is excluded by the carousel classification filter.
  const currentTicker = tickerList.find((t) => t.ticker === activeTicker) ?? tickerList[currentTickerIndex];
  const anyCarouselFilterActive = useMemo(
    () => Object.values(carouselClassFilters).some((s) => s.size > 0),
    [carouselClassFilters]
  );
  const classTax = useClassTaxonomy();

  // Fetch events when the active ticker changes
  useEffect(() => {
    if (!activeTicker) {
      setEarningsDates([]);
      setExDivDates([]);
      return;
    }
    let cancelled = false;
    // Ex-dividend markers: workbook dates checked against FMP's dividend
    // history (lib/reportedExDividends), never the raw list.
    reportedExDividendDates(activeTicker).then(dates => {
      if (!cancelled) setExDivDates(dates);
    }).catch(() => {
      if (!cancelled) setExDivDates([]);
    });
    // Earnings markers (+ FY boundary lines): only days the company reported —
    // workbook dates checked against FMP (lib/reportedEarnings), never the raw list.
    reportedEarningsDates(activeTicker).then(dates => {
      if (!cancelled) setEarningsDates(dates);
    }).catch(() => {
      if (!cancelled) setEarningsDates([]);
    });
    return () => { cancelled = true; };
  }, [activeTicker]);

  // Fetch macro event dates once on mount
  useEffect(() => {
    getMacroEventDates().then(setMacroEventDates).catch(() => {});
  }, []);

  // Build macro event line entries from active toggles
  const macroEventLines = useMemo(() => {
    const MACRO_COLORS: Record<string, string> = {
      CPI: "#f97316",  // orange
      NFP: "#3b82f6",  // blue
      FOMC: "#a855f7", // purple
      GDP: "#10b981",  // green
    };
    const entries: { time: string; color: string; label: string }[] = [];
    for (const et of activeMacroEvents) {
      const dates = macroEventDates[et] || [];
      const color = MACRO_COLORS[et] || "#94a3b8";
      for (const d of dates) {
        entries.push({ time: d, color, label: et.charAt(0) });
      }
    }
    // Signals handed off from other pages (PriceAction "Show on chart")
    for (const s of bridgeSignals) {
      if (!s?.date) continue;
      entries.push({
        time: s.date.slice(0, 10),
        color: s.direction === "down" ? "#ef4444" : "#22c55e",
        label: s.direction === "down" ? "▼" : "▲",
      });
    }
    return entries;
  }, [activeMacroEvents, macroEventDates, bridgeSignals]);

  // Fiscal-year boundary lines: the first (earliest) earnings report of each
  // calendar year — marks when the fiscal year switches (FY1 → FY0). Labeled
  // "FY{year}" with the report's own calendar year. earningsDates is sorted
  // ascending, so the first date seen per year is the earliest.
  const fyBoundaryLines = useMemo(() => {
    const seen = new Set<string>();
    const out: { time: string; color: string; label: string }[] = [];
    for (const d of earningsDates) {
      const year = d.slice(0, 4);
      if (!seen.has(year)) {
        seen.add(year);
        out.push({ time: d, color: "#22d3ee", label: `FY${year}` });
      }
    }
    return out;
  }, [earningsDates]);

  const resolveColorBasket = useCallback(
    (id: string) => ratioBaskets.find((b) => b.id === id) ?? ratioBaskets.find((b) => b.id.toLowerCase() === id.toLowerCase()),
    [ratioBaskets],
  );

  // ── Color-by: fetch metric data when colorByMap changes ──
  useEffect(() => {
    const entries = Object.entries(colorByMap);
    if (entries.length === 0) return;
    let cancelled = false;

    (async () => {
      const newDataMap: Record<number, { data: Map<string, number>; range: { min: number; max: number } }> = {};
      // Panes whose color metric yielded nothing: drop their old entry, or the
      // previous ticker's gradient + legend lingers (pane ids are reused).
      const emptied: number[] = [];
      for (const [paneIdStr, metric] of entries) {
        const paneId = Number(paneIdStr);
        // Determine ticker for this pane
        const pane = panes.find(p => p.id === paneId);
        const paneSeries = plottedSeries.filter(s => s.paneIndex === paneId && s.visible);
        // Client-built ratio panes (RELVAL) carry their legs in `pair`; their
        // pane ticker is only leg A.
        const ticker = paneSeries.find(s => s.pair)?.pair || pane?.ticker || paneSeries.find(s => s.metric === "close")?.ticker || activeTicker;
        if (!ticker || !metric) continue;

        try {
          // Same resolver the panes plot with: BASKET:<id> → the basket's
          // weighted metric; "A/B" → A÷B for multiples/levels, A−B for
          // growth/yields (pairCombineMode); legs may be baskets. Slim: one
          // metric, not the full record (a cached full record is still used).
          const seriesData = await getMetricSeriesResolved(ticker, metric, resolveColorBasket, undefined, true);
          if (cancelled) return;
          if (seriesData.length === 0) { emptied.push(paneId); continue; }

          // Derive the color scale (min/max) from data AFTER the first ~1 year.
          // Early history is often noisy/wonky (thin coverage, outliers) and, when
          // included, blows out the min/max and washes the gradient flat. We still
          // COLOR the first year — those points just clamp to the scale extremes
          // (gradientColorHex clamps to [0,1]) — but they don't define the scale.
          const firstDate = seriesData[0].time; // YYYY-MM-DD, chronological
          const [fy, fm, fd] = firstDate.split("-").map(Number);
          const cutoff = Number.isFinite(fy)
            ? `${String(fy + 1).padStart(4, "0")}-${String(fm).padStart(2, "0")}-${String(fd).padStart(2, "0")}`
            : firstDate;
          const scaleData = seriesData.filter(d => d.time >= cutoff);
          // Fall back to the full series if excluding the first year leaves too
          // little to build a stable scale from.
          const basis = scaleData.length >= 2 ? scaleData : seriesData;

          // Scale = 2nd–98th percentile of the basis (post-first-year), so one
          // base-effect blowout (e.g. FFO growth off a COVID-collapsed base,
          // HST FY2 FFO Growth 80,650% in 2021) doesn't flatten every other
          // point into one color. Outliers clamp to the scale ends.
          const sorted = basis.map(d => d.value).filter(Number.isFinite).sort((a, b) => a - b);
          const q = (f: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(f * (sorted.length - 1))))];
          const min = sorted.length >= 50 ? q(0.02) : sorted[0];
          const max = sorted.length >= 50 ? q(0.98) : sorted[sorted.length - 1];
          const range = max - min;
          const dataMap = new Map<string, number>();
          for (const d of seriesData) {
            dataMap.set(d.time, range === 0 ? 0.5 : Math.min(1, Math.max(0, (d.value - min) / range)));
          }
          newDataMap[paneId] = { data: dataMap, range: { min, max } };
        } catch {
          // ignore fetch errors
        }
      }
      if (!cancelled) {
        setColorByDataMap(prev => {
          const next = { ...prev, ...newDataMap };
          for (const id of emptied) delete next[id];
          return next;
        });
      }
    })();

    return () => { cancelled = true; };
  }, [colorByMap, activeTicker, panes, plottedSeries, resolveColorBasket]);

  // Clean up colorByDataMap when colorByMap entries are removed
  useEffect(() => {
    setColorByDataMap(prev => {
      const next: typeof prev = {};
      for (const key of Object.keys(prev)) {
        if (colorByMap[Number(key)]) next[Number(key)] = prev[Number(key)];
      }
      return next;
    });
  }, [colorByMap]);

  // Metric swap / color-by pickers offer the app-wide universe (shared
  // MetricPicker) plus whatever is currently plotted (formula / synthetic ids).
  const plottedMetricNames = useMemo(() => [...new Set(plottedSeries.map((s) => s.metric))], [plottedSeries]);

  // Reset pane offset when panes change or visibility changes
  useEffect(() => {
    setPaneOffset(0);
  }, [panes.length, panesVisible]);

  // Determine which panes to show (with pagination or single-pane maximize)
  const visiblePanes = useMemo(() => {
    if (maximizedPaneId !== null) {
      const found = panes.find(p => p.id === maximizedPaneId);
      return found ? [found] : panes;
    }
    if (panesVisible === "all") return panes;
    const count = typeof panesVisible === "number" ? panesVisible : panes.length;
    const start = Math.min(paneOffset, Math.max(0, panes.length - count));
    return panes.slice(start, start + count);
  }, [panes, panesVisible, paneOffset, maximizedPaneId]);

  // Clear maximized pane if it was removed
  useEffect(() => {
    if (maximizedPaneId !== null && !panes.find(p => p.id === maximizedPaneId)) {
      setMaximizedPaneId(null);
    }
  }, [panes, maximizedPaneId]);

  const canPagePrev = panesVisible !== "all" && paneOffset > 0;
  const canPageNext = panesVisible !== "all" && typeof panesVisible === "number" && paneOffset + panesVisible < panes.length;

  // Group series by pane
  const seriesByPane = useMemo(() => {
    const map: Record<number, PlottedSeries[]> = {};
    for (const p of panes) {
      map[p.id] = [];
    }
    for (const s of plottedSeries) {
      if (map[s.paneIndex] !== undefined) {
        map[s.paneIndex].push(s);
      } else if (panes.length > 0) {
        // Fallback to first pane
        map[panes[0].id]?.push(s);
      }
    }
    return map;
  }, [plottedSeries, panes]);

  // Daily view: macro overlays onto the shared trading-day axis (the same axis
  // ChartPane's spacer draws). FRED dates (1st-of-month weekends, history back
  // to 2010) would otherwise add bars to the macro pane alone, and the
  // index-based pane sync then shows it weeks or months out of step with the
  // others. Panes without a macro series keep their array, so they don't re-set.
  const [dailyAxis, setDailyAxis] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    getDates().then((d) => { if (alive && Array.isArray(d)) setDailyAxis(d); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const dailySeriesByPane = useMemo(() => {
    if (!dailyAxis.length) return seriesByPane;
    let changed = false;
    const out: Record<number, PlottedSeries[]> = {};
    for (const [pid, list] of Object.entries(seriesByPane)) {
      if (!(list as PlottedSeries[]).some(isMacroSeries)) { out[Number(pid)] = list as PlottedSeries[]; continue; }
      changed = true;
      out[Number(pid)] = (list as PlottedSeries[]).map((s) =>
        isMacroSeries(s) ? { ...s, data: snapMacroOntoAxis(s.data as any, dailyAxis) as any } : s,
      );
    }
    return changed ? out : seriesByPane;
  }, [seriesByPane, dailyAxis]);

  // ── Price-bar frequency (chartConfig.frequency): hourly / daily / weekly / monthly ──
  const frequency: ChartFrequency = (chartConfig.frequency as ChartFrequency) ?? "daily";
  const [intradayCache, setIntradayCache] = useState<Record<string, IntradayBar[]>>({});
  // The hour still forming, per name: the alert store answers it apart from the closed candles (one-price-source
  // plan step 7 part 3c). Drawn apart by the pane ("Hour forming"), never in `intradayCache`, so no indicator reads it.
  const [formingHours, setFormingHours] = useState<Record<string, IntradayBar | null>>({});
  // New data under the page (the hourly switch moving among it): the bars are fetched again.
  const dataRev = useDataRev();
  const dataRevSeen = useRef(dataRev);
  useEffect(() => {
    if (dataRevSeen.current === dataRev) return;
    dataRevSeen.current = dataRev;
    setIntradayCache({});
    setFormingHours({});
  }, [dataRev]);
  useEffect(() => {
    if (frequency !== "hourly") return;
    let alive = true;
    const wanted = new Set<string>();
    if (activeTicker && !activeTicker.includes("/")) wanted.add(activeTicker);
    for (const p of panes) {
      const pt = p.ticker || (seriesByPane[p.id] || []).find((s) => s.metric === "close")?.ticker;
      // A macro pane's ticker is "MACRO": there are no intraday bars to fetch for it.
      if (pt && pt !== "MACRO" && !pt.startsWith("BASKET:") && !pt.startsWith("__") && !pt.includes("/")) wanted.add(pt);
    }
    for (const t of wanted) {
      if (intradayCache[t]) continue;
      fetchIntradayBars(t).then((bars) => {
        if (!alive || !bars.length) return;
        setIntradayCache((prev) => (prev[t] ? prev : { ...prev, [t]: bars }));
        setFormingHours((prev) => ({ ...prev, [t]: intradayForming(t) }));
      });
    }
    return () => { alive = false; };
  }, [frequency, activeTicker, panes, seriesByPane, intradayCache]);

  // ── Research → Charts indicator hand-off (lib/chartIndicatorHandoff) ──
  // An optimizer/screener row stored its indicator config under the ticker;
  // apply it to the pane of the researched series (price / metric / ratio)
  // through the per-instance API so it renders exactly like a hand-added
  // indicator. Runs again when panes/series settle (the slot is written back
  // until the target pane exists).
  useEffect(() => {
    if (!activeTicker || activeTicker.includes("/")) return;
    const handoff = consumeIndicatorHandoff(activeTicker);
    if (!handoff || !handoff.indicators.length) return;
    const upper = activeTicker.toUpperCase();
    const closeTicker = (p: PaneInfo) => (p.ticker || (seriesByPane[p.id] || []).find((s) => s.metric === "close")?.ticker || "").toUpperCase();
    const hasClose = (p: PaneInfo) => (seriesByPane[p.id] || []).some((s) => s.metric === "close");
    // Only THIS ticker's pane for the researched series — never another
    // ticker's pane that happens to have loaded first. Price research targets
    // the close pane; a metric (P/FFO…) targets that metric's pane; a ratio
    // targets the A/B ratio pane. Wait (bounded) for it to appear.
    const hs = handoff.series;
    // Derived (RSI of price…) and price-variant (HL/2, Log…) panes are named series.
    const derivedName = hs?.kind === "derived" || (hs?.kind === "price" && hs.variant && hs.variant !== "close") ? handoffSeriesLabel(hs) : null;
    const target = hs?.kind === "metric" || derivedName
      ? panes.find((p) => (p.ticker || "").toUpperCase() === upper && (seriesByPane[p.id] || []).some((s) => s.metric === (derivedName ?? (hs as { metric: string }).metric)))
      : hs?.kind === "ratio"
      ? panes.find((p) => (seriesByPane[p.id] || []).some((s) => s.metric === "ratio"))
      : panes.find((p) => closeTicker(p) === upper && hasClose(p));
    if (!target) {
      const retries = Number((handoff as any)._retries ?? 0);
      if (retries < 40) writeIndicatorHandoff({ ...(handoff as any), _retries: retries + 1 });
      else console.warn(`[ChartArea] research indicator hand-off for ${upper} dropped: no close pane after ${retries} renders`);
      return;
    }
    let ind: ActiveIndicators = { ...(indicatorsMapRef.current[target.id] ?? {}) };
    let applied = 0;
    const labels: string[] = [];
    for (const d of handoff.indicators) {
      try {
        if (d.kind === "ma") {
          if (!(MA_KEYS as readonly string[]).includes(d.maType) || !(d.period > 0)) continue;
          const key = d.maType as MaKey;
          const f = d.freq === "weekly" || d.freq === "monthly" ? d.freq : "chart";
          const lines = getMaLines(ind, key);
          if (!lines.some((l) => l.p === d.period && (l.f ?? "chart") === f)) lines.push({ p: d.period, f });
          ind = setMaLines(ind, key, lines);
          labels.push(`${key.toUpperCase()} ${d.period}${f === "chart" ? "" : f === "weekly" ? "W" : "M"}`);
          applied++;
        } else if (d.kind === "fractalLines") {
          // Fractal Trendline Backtest row → the pane's Fractal Trendlines, optionally as of the row's cross date.
          const n = Number.isFinite(d.n) && d.n >= 2 && d.n <= 100 ? Math.round(d.n) : 10;
          const timeframe = d.timeframe === "weekly" || d.timeframe === "monthly" ? d.timeframe : "daily";
          ind = { ...ind, fractalLines: { n, timeframe, ...(d.anchorDate ? { anchorDate: d.anchorDate } : {}) } };
          labels.push(`Fractal TL n${n}${timeframe === "daily" ? "" : timeframe === "weekly" ? " W" : " M"}${d.anchorDate ? ` @ ${d.anchorDate}` : ""}`);
          applied++;
        } else if (d.kind === "autoTrendlines") {
          const cfg = { ...(ind.autoTrendlineCfg ?? {}) };
          if (d.pivotPeriod && d.pivotPeriod !== 20) cfg.pivotPeriod = d.pivotPeriod;
          if (d.pivotCount && d.pivotCount !== 3) cfg.pivotCount = d.pivotCount;
          if (d.anchorDate) cfg.anchorDate = d.anchorDate; else delete cfg.anchorDate;
          ind = { ...ind, autoTrendlines: true, autoTrendlineCfg: Object.keys(cfg).length ? cfg : undefined };
          labels.push(`Trendlines v2${d.anchorDate ? ` @ ${d.anchorDate}` : ""}`);
          applied++;
        } else if (d.kind === "flag") {
          // A switch at fixed settings (VWAP 20) draws on the pane's own bars: it has no weekly or monthly form.
          if (d.freq === "weekly" || d.freq === "monthly") continue;
          ind = { ...ind, [d.field]: true };
          labels.push(d.field.toUpperCase());
          applied++;
        } else {
          const key = d.kind === "builtin" ? d.key : d.id;
          const params: Record<string, number> = {};
          for (const [k, v] of Object.entries(d.params ?? {})) if (typeof v === "number" && Number.isFinite(v)) params[k] = v;
          const freq = d.freq === "weekly" || d.freq === "monthly" ? d.freq : undefined;
          // A registry def's text settings (the Alert indicator's expression) come as they are, like its numbers.
          const text = d.kind === "registry" ? textOf(d.text) : undefined;
          const list = getInstances(ind, key);
          const same = (i: { params: Record<string, number | number[]>; text?: Record<string, string>; freq?: string }) =>
            (i.freq ?? undefined) === freq && Object.entries(params).every(([k, v]) => { const pv = i.params[k]; return (Array.isArray(pv) ? pv[0] : pv) === v; })
            && Object.entries(text ?? {}).every(([k, v]) => i.text?.[k]?.trim() === v.trim());
          if (!list.some(same)) list.push({ iid: nextIid(list), params, ...(text ? { text } : {}), ...(freq ? { freq } : {}) });
          ind = setInstances(ind, key, list);
          const named = key === ALERT_EXPR_ID || key === ALERT_EXPR_PRICE_ID ? "Alert" : key;
          labels.push(`${named} ${[...Object.values(text ?? {}), ...Object.values(params)].join("/")}${freq ? ` ${freq[0].toUpperCase()}` : ""}`);
          applied++;
        }
      } catch (e) {
        console.warn("[ChartArea] research indicator hand-off skipped", d, e);
      }
    }
    if (!applied) return;
    setIndicatorsMap((prev) => ({ ...prev, [target.id]: ind }));
    console.log(`[ChartArea] Applied ${applied} research indicator(s) for ${upper} from ${handoff.source}: ${labels.join(", ")}`);
    try {
      const toast = document.createElement("div");
      toast.textContent = `${handoff.label || "Research config"} → ${labels.join(", ")} on ${upper}`;
      toast.setAttribute("data-testid", "research-indicators-toast");
      toast.className = "fixed top-4 right-4 z-50 px-3 py-2 rounded bg-amber-500/20 text-amber-200 text-xs font-mono border border-amber-500/40 shadow-lg";
      document.body.appendChild(toast);
      setTimeout(() => { toast.remove(); }, 3500);
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTicker, panes, seriesByPane]);

  // Per-frequency view of series/OHLC/vertical-line props. null = plain daily.
  // Pane sync is logical-range based, so all panes must share bar density:
  // weekly/monthly downsample everything; hourly puts every pane on the active
  // ticker's hourly timestamp axis (daily series forward-filled per day).
  // The daily view is rebuilt whenever any name's bars load. What it derives (the axis, another name's candles on it,
  // a series snapped onto it) is kept by identity, so a pane whose inputs didn't change gets the same arrays and
  // doesn't re-run its indicators.
  const dailyViewMemo = useRef({
    axis: null as null | { base: string[]; own: unknown; out: string[] },
    byAxis: new WeakMap<string[], WeakMap<object, unknown>>(),
  });
  const freqView = useMemo(() => {
    if (frequency === "daily") {
      // Each name on its own bars over its whole history (lib/chartBars.ts, one-price-source-plan.md step 8 part 4),
      // as weekly and monthly already are: the axis is the date axis plus the days the active name traded that it
      // lacks (its years before 2009-12-31, a foreign session on a day the axis skips). Every pane shares it, so a
      // logical index is one day in all of them: another name's candles and close line keep the days on it.
      if (!dailyAxis.length) return null;
      const own = activeTicker ? ohlcCache[activeTicker] : undefined;
      const memo = dailyViewMemo.current;
      if (!memo.axis || memo.axis.base !== dailyAxis || memo.axis.own !== own) {
        memo.axis = { base: dailyAxis, own, out: ownDailyAxis(dailyAxis, own) ?? dailyAxis };
      }
      const axisDates = memo.axis.out;
      let derived = memo.byAxis.get(axisDates);
      if (!derived) { derived = new WeakMap(); memo.byAxis.set(axisDates, derived); }
      const kept = derived;
      let onSet: Set<string> | null = null;
      const on = () => (onSet ??= new Set(axisDates));
      /** Another name's bars on the axis (the same array when all of them are on it). */
      const onAxisBars = (bars: any[]): any[] => {
        const hit = kept.get(bars) as any[] | undefined;
        if (hit) return hit;
        const out = bars.filter((b: any) => on().has(b.time));
        const res = out.length === bars.length ? bars : out;
        kept.set(bars, res);
        return res;
      };
      /** A series as drawn: a stock's close line from the bars its candles are (a basket's and a pair's are built
       *  elsewhere), a macro series snapped onto the axis, any other series' days snapped onto it. */
      const drawn = (s: PlottedSeries): PlottedSeries => {
        const tk = s.ticker;
        const bars = s.metric === "close" && tk && !tk.startsWith("BASKET:") && !tk.includes("/") ? ohlcCache[tk] : undefined;
        const src = Array.isArray(bars) && bars.length ? bars : null;
        const hit = kept.get(s) as { src: unknown; active: boolean; out: PlottedSeries } | undefined;
        const active = tk === activeTicker;
        if (hit && hit.src === src && hit.active === active) return hit.out;
        let out: PlottedSeries;
        if (src) out = { ...s, data: (active ? src : onAxisBars(src)).map((b: any) => ({ time: b.time, value: b.close })) };
        else if (isMacroSeries(s)) out = { ...s, data: snapMacroOntoAxis(s.data as any, axisDates) as any };
        else if (axisDates === dailyAxis) out = s;
        else {
          const data = snapSeriesToAxisDates(s.data as any, axisDates);
          out = data === s.data ? s : { ...s, data: data as any };
        }
        kept.set(s, { src, active, out });
        return out;
      };
      const sbp: Record<number, PlottedSeries[]> = {};
      for (const [pid, list] of Object.entries(seriesByPane)) sbp[Number(pid)] = (list as PlottedSeries[]).map(drawn);
      return {
        intraday: false as const,
        spacerTimes: axisDates as (string | number)[],
        seriesByPane: sbp,
        ohlcFor: (ohlc: any[], paneTicker?: string) => (paneTicker === activeTicker || !Array.isArray(ohlc) ? ohlc || [] : onAxisBars(ohlc)),
        earnings: (dates: string[]) => dates,
        lineEntries: (entries: { time: string; color: string; label: string }[]) => entries,
      };
    }

    if (frequency === "weekly" || frequency === "monthly") {
      const baseOhlc: any[] = (activeTicker ? ohlcCache[activeTicker] : ohlcData) || [];
      const axisDates = downsampleOhlc(baseOhlc, frequency).map((b: any) => b.time);
      const sbp: Record<number, PlottedSeries[]> = {};
      for (const [pid, list] of Object.entries(seriesByPane)) {
        sbp[Number(pid)] = (list as PlottedSeries[]).map((s) => ({
          ...s,
          // Downsample to period bars, then snap onto the shared axis — sparse
          // print-stamped series (guidance prints) keep mid-week dates that
          // would otherwise add off-axis time slots and skew pane sync.
          data: snapSeriesToAxisDates(downsampleSeries(s.data as any, frequency), axisDates) as any,
        }));
      }
      return {
        intraday: false as const,
        spacerTimes: axisDates as (string | number)[],
        seriesByPane: sbp,
        ohlcFor: (ohlc: any[], _paneTicker?: string) => downsampleOhlc(ohlc || [], frequency),
        earnings: (dates: string[]) => snapDatesToAxisDates(dates, axisDates),
        lineEntries: (entries: { time: string; color: string; label: string }[]) => {
          const out: { time: any; color: string; label: string }[] = [];
          for (const e of entries) {
            const snapped = snapDatesToAxisDates([e.time], axisDates);
            if (snapped.length) out.push({ ...e, time: snapped[0] });
          }
          return out;
        },
      };
    }

    // hourly
    const axis = activeTicker ? intradayCache[activeTicker] : undefined;
    if (!axis?.length) return null; // bars still loading (or unavailable) → stay daily
    const sbp: Record<number, PlottedSeries[]> = {};
    for (const [pid, list] of Object.entries(seriesByPane)) {
      sbp[Number(pid)] = (list as PlottedSeries[]).map((s) => {
        // Compare series are indexed to 100: swapping in raw hourly prices mixed $ prices with
        // index values in one pane. They stay their daily index, stepped onto the hourly axis.
        if (s.metric === "close" && !s.id.startsWith("compare-")) {
          const own = intradayCache[s.ticker];
          const data =
            s.ticker === activeTicker
              ? intradayToLine(axis)
              : own?.length
              ? alignIntradayToAxis(own, axis)
              : fillDailyOntoHourlyAxis(s.data as any, axis);
          return { ...s, data: data as any };
        }
        // The bars are timestamps: keep the last day the series itself has a value for.
        const lastDay = s.data.length ? String(s.data[s.data.length - 1].time).slice(0, 10) : undefined;
        return { ...s, data: fillDailyOntoHourlyAxis(s.data as any, axis) as any, lastDay };
      });
    }
    return {
      intraday: true as const,
      spacerTimes: axis.map((b) => b.time) as (string | number)[],
      seriesByPane: sbp,
      ohlcFor: (_ohlc: any[], paneTicker?: string) =>
        paneTicker === activeTicker ? intradayToOhlc(axis) : [],
      // The candles' hour in progress (the pane whose candles are the axis's).
      formingFor: (paneTicker?: string) => (paneTicker && paneTicker === activeTicker ? formingHours[activeTicker] ?? null : null),
      earnings: (dates: string[]) => datesToAxisTimestamps(dates, axis) as any,
      lineEntries: (entries: { time: string; color: string; label: string }[]) => {
        const out: { time: any; color: string; label: string }[] = [];
        for (const e of entries) {
          const ts = datesToAxisTimestamps([e.time], axis);
          if (ts.length) out.push({ ...e, time: ts[0] });
        }
        return out;
      },
    };
  }, [frequency, seriesByPane, ohlcCache, ohlcData, activeTicker, intradayCache, formingHours, dailyAxis]);

  // Vertical-line props + per-pane OHLC, derived ONCE per input change. These
  // are deps of ChartPane's series-sync effect, and ChartArea re-renders on
  // every crosshair move (readout aggregation) — computing them inline in JSX
  // handed every pane fresh arrays per move, so each pane re-set all its data
  // and cleared its crosshair (D12 guard) on every frame: the hover line and
  // time-axis label blinked, and W/M/1H re-ran every detector per move.
  const paneEarningsDates = useMemo(
    () => (showEarnings ? (freqView ? (freqView.earnings(earningsDates) as any) : earningsDates) : NO_LINES),
    [showEarnings, freqView, earningsDates],
  );
  const paneFyBoundaryLines = useMemo(
    () => (showFyBoundaries ? (freqView ? (freqView.lineEntries(fyBoundaryLines) as any) : fyBoundaryLines) : NO_LINES),
    [showFyBoundaries, freqView, fyBoundaryLines],
  );
  const paneExDivDates = useMemo(
    () => (showExDiv ? (freqView ? (freqView.earnings(exDivDates) as any) : exDivDates) : NO_LINES),
    [showExDiv, freqView, exDivDates],
  );
  const paneMacroEventLines = useMemo(
    () => (freqView ? (freqView.lineEntries(macroEventLines) as any) : macroEventLines),
    [freqView, macroEventLines],
  );
  // Frequency-transformed OHLC per (daily array, ticker), reset whenever the
  // view changes — keeps each pane's ohlcData referentially stable across renders.
  const paneOhlcCache = useMemo(() => new Map<any, Map<string, any[]>>(), [freqView]);
  const getPaneOhlc = (daily: any[] | null | undefined, ticker: string | null | undefined) => {
    if (!freqView) return daily;
    let byTicker = paneOhlcCache.get(daily ?? null);
    if (!byTicker) { byTicker = new Map(); paneOhlcCache.set(daily ?? null, byTicker); }
    const k = ticker ?? "";
    let out = byTicker.get(k);
    if (!out) { out = freqView.ohlcFor(daily as any[], ticker ?? undefined); byTicker.set(k, out); }
    return out;
  };

  // Whose candles a pane gets (an ohlcCache key): its ticker's, but a relative-value ratio pane (RELVAL, its ticker
  // only leg A) gets the pair's candles when it is the pair's price ratio (lib/ratioCandles: its indicators read the
  // alert engine's ratio candles) and none for any other ratio (a P/FFO ratio has no candles; A's would be another
  // line's). undefined: no ticker, the chart's own OHLC.
  const paneOhlcKey = (paneId: number, paneTicker: string | null | undefined): string | null | undefined => {
    const list = seriesByPane[paneId] || [];
    // A stock's price pane keeps its candles, whatever else is added to it.
    if (paneTicker && list.some((s) => s.metric === "close" && s.ticker === paneTicker)) return paneTicker;
    const rel = list.find((s) => s.ticker === "RELVAL" && s.pair);
    if (rel) return closeRatioPair(rel);
    return paneTicker || undefined;
  };

  // Similar Setups is research (choice A1): the panel reads the active name's bars on the date axis, as its page does
  // (getOhlcData), not Charts' whole history, so the two list the same analogs.
  const activeOwnBars = activeTicker ? ohlcCache[activeTicker] : undefined;
  const similarSetupsBars = useMemo(() => {
    if (!Array.isArray(activeOwnBars) || !activeOwnBars.length || !dailyAxis.length) return activeOwnBars;
    const on = new Set(dailyAxis);
    const out = activeOwnBars.filter((b: any) => on.has(b.time));
    return out.length === activeOwnBars.length ? activeOwnBars : out;
  }, [activeOwnBars, dailyAxis]);

  // After a frequency/axis switch, force a coordinated fit across all panes —
  // the logical-range sync can otherwise echo a stale range (saved from the
  // previous axis) over the per-pane refits, leaving the viewport in dead space.
  // Daily's own axis (the active name's bars, lib/chartBars.ts) changes with the name: cycling names keeps the zoom.
  const freqAxisKey = frequency === "daily" ? "daily" : `${frequency}|${freqView?.spacerTimes?.length ?? 0}`;
  useEffect(() => {
    const t = setTimeout(() => {
      syncingRef.current = true;
      for (const chart of chartsRef.current.values()) {
        try { chart.timeScale().fitContent(); } catch {}
      }
      syncingRef.current = false;
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freqAxisKey]);



  // Grid dimensions (mirrors gridContainerStyle): cols from layout, rows to fit.
  const gridDims = useMemo(() => {
    const { cols } = parseGrid(layoutMode);
    const actualRows = Math.max(1, Math.ceil(visiblePanes.length / cols));
    return { cols, rows: actualRows };
  }, [layoutMode, visiblePanes.length]);

  // Reset the drag-resize fractions to equal whenever the grid dimensions change.
  // Splits ride the workspace; saved ones come back when they fit the grid (lib/useGridSplits).
  const { colFracs, setColFracs, rowFracs, setRowFracs, save: saveGridSplits, reset: resetGridSplits } = useGridSplits("gridsplit:charts", gridDims);

  const resetPaneSizes = useCallback(() => resetGridSplits(), [resetGridSplits]);

  // Layout grid style (inline) — drives track sizes from the resize fractions.
  const computedGridStyle = useMemo((): React.CSSProperties => {
    if (maximizedPaneId !== null) {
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
  }, [colFracs, rowFracs, gridDims.cols, gridDims.rows, maximizedPaneId]);

  // Drag a grid divider to resize adjacent rows/columns (fraction-based).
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

    const onMove = (ev: MouseEvent) => {
      const cur = isRow ? ev.clientY : ev.clientX;
      const deltaFr = ((cur - startPos) / total) * sumFr;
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
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      saveGridSplits();
      // Nudge charts to re-fit their new box.
      paneRefs.current.forEach((r) => r?.fitContent?.());
    };
    document.body.style.cursor = isRow ? "row-resize" : "col-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [rowFracs, colFracs]);

  // Drawing tools

  // Click a candle (with the As-of Anchor tool active) to set the as-of date for
  // that pane's Fractal Trendlines (auto-enabled if off, using the period +
  // timeframe selected in the toolbar) and, when Trendlines v2 is on, its
  // as-of date too.
  const handleFractalAnchorPick = useCallback((paneId: number, date: string) => {
    // "All panes" mode: anchor every pane's lines at the same as-of date.
    const ids = drawAllRef.current ? Array.from(paneRefs.current.keys()) : [paneId];
    setIndicatorsMap((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        const cur = next[id] || {};
        const fl = cur.fractalLines ?? { n: fractalN, timeframe: fractalTimeframe };
        next[id] = { ...cur, fractalLines: { ...fl, anchorDate: date } };
        if (cur.autoTrendlines) next[id].autoTrendlineCfg = { ...(cur.autoTrendlineCfg ?? {}), anchorDate: date };
      }
      return next;
    });
    setActiveTool("none");
  }, [setIndicatorsMap, fractalN, fractalTimeframe]);

  // Right-click-delete a fractal line: fractals are a paired indicator overlay, so
  // "deleting" turns the indicator off for that pane (drops both R and S lines).
  // This pane only — the right-click menu's "Delete on all panes" handles the rest.
  const handleDeleteFractal = useCallback((paneId: number) => {
    setIndicatorsMap((prev) => {
      const cur = prev[paneId];
      if (!cur?.fractalLines) return prev;
      const { fractalLines, ...rest } = cur;
      return { ...prev, [paneId]: rest };
    });
  }, [setIndicatorsMap]);

  // ✕ on a sub-indicator chart: turn that indicator off for that pane only.
  // Built-in sub-chart types map to their own ActiveIndicators field; anything
  // else is a registry indicator id.
  // Closing a sub-pane also drops its saved header transform (subTransforms).
  const handleCloseSubIndicator = useCallback((paneId: number, type: string) => {
    setIndicatorsMap((prev) => {
      const cur = prev[paneId];
      if (!cur) return prev;
      const next = { ...cur };
      // Derived overlay panes ("ovl:<id>") map back to their overlay entry.
      if (type.startsWith("ovl:")) {
        const id = type.slice("ovl:".length);
        // Also drops overlays chained on this one (they'd have no source).
        next.indicatorOverlays = withoutOverlay(next.indicatorOverlays ?? [], id);
        if (!next.indicatorOverlays.length) delete next.indicatorOverlays;
        if (next.hiddenSubCharts?.includes(type)) {
          next.hiddenSubCharts = next.hiddenSubCharts.filter((t) => t !== type);
        }
        return { ...prev, [paneId]: withSubTransform(next, type, NO_TRANSFORM) };
      }
      // Instance panes ("rsi", "rsi#i2", registry ids…): drop just the
      // instances of that pane GROUP; setInstances keeps the legacy fields in
      // sync (closing the last RSI pane clears rsi + rsiFreq, closing the last
      // registry pane flips registry[id].enabled off). "ha" stays a singleton.
      const { baseId, group } = parseSubChartKey(type);
      if (baseId === "ha") {
        delete next.heikinAshi;
      } else {
        const remaining = getInstances(next, baseId).filter((i) => effGroup(i) !== group);
        const updated = setInstances(next, baseId, remaining);
        // Drop the closed pane's key from hiddenSubCharts so a later pane
        // with the same key doesn't come back pre-hidden.
        if (updated.hiddenSubCharts?.includes(type)) {
          updated.hiddenSubCharts = updated.hiddenSubCharts.filter((t) => t !== type);
          if (!updated.hiddenSubCharts.length) delete updated.hiddenSubCharts;
        }
        return { ...prev, [paneId]: withSubTransform(updated, type, NO_TRANSFORM) };
      }
      return { ...prev, [paneId]: withSubTransform(next, type, NO_TRANSFORM) };
    });
  }, [setIndicatorsMap]);

  // Eye on a sub-indicator chart / sidebar layout chip: toggle the subplot in
  // or out of hiddenSubCharts (unmounts the subplot, keeps indicator state).
  const handleToggleSubChartHidden = useCallback((paneId: number, type: string) => {
    setIndicatorsMap((prev) => {
      const cur = prev[paneId];
      if (!cur) return prev;
      const hidden = cur.hiddenSubCharts ?? [];
      const next = hidden.includes(type)
        ? hidden.filter((t) => t !== type)
        : [...hidden, type];
      return { ...prev, [paneId]: { ...cur, hiddenSubCharts: next.length ? next : undefined } };
    });
  }, [setIndicatorsMap]);

  // Right-click "delete on all panes" for fractals: always drop them everywhere,
  // regardless of the current single/all-panes toggle.
  const handleDeleteFractalAll = useCallback(() => {
    setIndicatorsMap((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const id of Array.from(paneRefs.current.keys())) {
        const cur = next[id];
        if (cur?.fractalLines) {
          const { fractalLines, ...rest } = cur;
          next[id] = rest;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [setIndicatorsMap]);

  // Toolbar period/timeframe: remember as the anchoring defaults AND live-apply to
  // every pane that already has fractal lines on, so the change is visible at once.
  // Build the next map from the current one (a plain object, not a function updater,
  // so setIndicatorsMap doesn't propagate to the parent inside a render-phase updater).
  const applyFractalParams = useCallback((patch: { n?: number; timeframe?: "daily" | "weekly" | "monthly" }) => {
    if (patch.n !== undefined) setFractalN(patch.n);
    if (patch.timeframe !== undefined) setFractalTimeframe(patch.timeframe);
    const next = { ...indicatorsMap };
    for (const [pid, ind] of Object.entries(indicatorsMap)) {
      if (ind?.fractalLines) {
        next[Number(pid)] = { ...ind, fractalLines: { ...ind.fractalLines, ...patch } };
      }
    }
    setIndicatorsMap(next);
  }, [indicatorsMap, setIndicatorsMap]);

  // Track drawing count across all panes so we can show "Clear All"
  const [drawingCount, setDrawingCount] = useState(0);
  // Arrived from the Research hub (screener/optimizer hand-off)? Offer the way back.
  // Read in an effect, not the state initializer: on a hash navigation this
  // component renders BEFORE the hub's unmount cleanup writes the marker.
  const [fromResearch, setFromResearch] = useState<boolean>(false);
  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const probe = () => {
      if (consumeResearchOrigin()) { setFromResearch(true); return; }
      if (++tries < 4) timer = setTimeout(probe, 300);
    };
    probe();
    return () => { if (timer) clearTimeout(timer); };
  }, []);
  const bumpDrawingCount = useCallback(() => setDrawingCount(c => c + 1), []);
  const decrementDrawingCount = useCallback(() => setDrawingCount(c => Math.max(0, c - 1)), []);

  // Report every pane's drawings after each add / delete / clear, for the
  // workspace. Silent until a drawing has existed this session: right after a
  // restore the panes haven't re-created theirs yet, and an early empty report
  // would overwrite the restored set.
  const onDrawingsChangeRef = useRef(onDrawingsChange);
  onDrawingsChangeRef.current = onDrawingsChange;
  const everDrewRef = useRef(false);
  useEffect(() => {
    if (drawingCount > 0) everDrewRef.current = true;
    if (!everDrewRef.current || !onDrawingsChangeRef.current) return;
    const byPane: Record<string, DrawingSpec[]> = {};
    for (const [id, h] of paneRefs.current) {
      const list = h.exportDrawings?.() ?? [];
      if (list.length) byPane[String(id)] = list;
    }
    onDrawingsChangeRef.current(byPane);
  }, [drawingCount]);

  return (
    <div className={`flex-1 flex flex-col overflow-hidden ${isMaximized ? "fixed inset-0 z-50 bg-background" : ""}`}>
      {/* Top Nav Bar */}
      <div className="flex items-center gap-2 px-2 py-1.5 border-b border-border bg-card flex-shrink-0 flex-wrap">
        {!sidebarOpen && (
          <Button variant="ghost" size="sm" onClick={onToggleSidebar} className="h-7 w-7 p-0" data-testid="open-sidebar">
            <PanelLeftOpen className="w-4 h-4" />
          </Button>
        )}
        {/* Carousel nav: arrows + searchable dropdown */}
        <div className="flex items-center gap-0" data-testid="single-ticker-cluster">
        <Button
          variant="ghost" size="sm" className="h-7 w-7 p-0"
          onClick={() => onNavigateTicker("prev")}
          disabled={carouselTickerList.length === 0}
          data-testid="prev-ticker"
        >
          <ChevronLeft className="w-4 h-4" />
        </Button>

        <Popover open={tickerPopoverOpen} onOpenChange={setTickerPopoverOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 gap-1.5 min-w-0 max-w-[340px]"
              data-testid="ticker-dropdown"
              title={currentTicker?.name}
            >
              {isLoadingView && <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground flex-shrink-0" />}
              <span className="font-mono font-bold text-sm text-primary" data-testid="current-ticker">
                {activeTickerLabel || activeTicker || "—"}
              </span>
              {currentTicker && (
                // Deliberately truncated: the full name is the trigger's tooltip and one click away in the list.
                <span className="text-xs text-muted-foreground truncate hidden sm:inline" data-fit-ignore>
                  {currentTicker.name}
                </span>
              )}
              {carouselTickerList.length > 0 && (
                <span className="text-[10px] text-muted-foreground dark:text-muted-foreground/85 flex-shrink-0">
                  {currentTickerIndex >= 0 ? `${currentTickerIndex + 1}/${carouselTickerList.length}` : `${carouselTickerList.length}`}
                </span>
              )}
              {anyCarouselFilterActive && (
                <Filter className="w-3 h-3 text-primary flex-shrink-0" data-testid="carousel-filter-active" />
              )}
              <ChevronsUpDown className="w-3 h-3 text-muted-foreground dark:text-muted-foreground/85 flex-shrink-0" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto min-w-[280px] max-w-[520px] p-0" align="start">
            <GlobalPickerSwitch
              workbook={tickerList as any[]}
              onPick={(sym) => { onSelectTicker(sym); setTickerPopoverOpen(false); }}
              testIdPrefix="carousel"
            >
            {/* Classification filters — narrow the carousel to selected sectors/industries */}
            {(() => {
              const shownFields = CAROUSEL_CLASS_FIELDS.filter(
                (f) => (carouselClassOptions[f.key]?.length ?? 0) > 0
                  && (classTax.isVisible(f.key) || (carouselClassFilters[f.key]?.size ?? 0) > 0)
              ).map((f) => ({ ...f, label: classTax.label(f.key) }));
              if (shownFields.length === 0 && tickerList.length === 0) return null;
              return (
                <div className="flex flex-wrap items-center gap-1 p-1.5 border-b border-border">
                  {shownFields.map((f) => (
                    <FilterDropdown
                      key={f.key}
                      label={f.label}
                      options={carouselClassOptions[f.key] || []}
                      selected={carouselClassFilters[f.key] || new Set()}
                      onChange={(next) =>
                        onCarouselClassFiltersChange({ ...carouselClassFilters, [f.key]: next })
                      }
                      testId={`carousel-filter-${f.key}`}
                    />
                  ))}
                  {/* Custom tag columns (docs/custom-tags-plan.md) */}
                  <TagFilterDropdowns
                    pool={tickerList}
                    filters={carouselClassFilters}
                    onChange={(k, next) => onCarouselClassFiltersChange({ ...carouselClassFilters, [k]: next })}
                    testIdPrefix="carousel"
                  />
                  {anyCarouselFilterActive && (
                    <button
                      onClick={() => onCarouselClassFiltersChange(emptyClassFilters())}
                      className="flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-muted-foreground hover:text-destructive"
                      data-testid="carousel-filter-clear"
                    >
                      <X className="w-2.5 h-2.5" />
                      Clear
                    </button>
                  )}
                </div>
              );
            })()}
            <Command>
              <CommandInput
                placeholder="Search ticker or basket… or A/B for a ratio"
                className="h-8 text-xs"
                value={tickerQuery}
                onValueChange={setTickerQuery}
              />
              <CommandList className="max-h-[300px]">
                {/* cmdk's empty state ignores forceMount rows (basket matches) */}
                {!(tickerQuery.trim() && basketsGroup) && (
                  <CommandEmpty>No ticker or basket found. Tip: type AKR/BXP or WELL/health to plot a ratio.</CommandEmpty>
                )}
                {(() => {
                  // "A/B" ratio entry: each leg resolves to a ticker symbol
                  // (exact) or a BASKET by name (substring match, prefix wins) —
                  // "WELL/health" → WELL ÷ Healthcare REITs basket.
                  const q = tickerQuery;
                  const slash = q.indexOf("/");
                  if (slash <= 0 || slash >= q.length - 1) return null;
                  const termA = q.slice(0, slash).trim();
                  const termB = q.slice(slash + 1).trim();
                  if (!termA || !termB) return null;
                  const isTk = (up: string) => tickerList.some((t) => t.ticker === up);
                  const resolveLeg = (term: string) => resolveRatioLeg(term, isTk, ratioBaskets);
                  const A = resolveLeg(termA);
                  const B = resolveLeg(termB);
                  const ok = !!A && !!B;
                  return (
                    <CommandGroup heading="Ratio">
                      <CommandItem
                        value={tickerQuery}
                        disabled={!ok}
                        onSelect={() => {
                          if (!ok) return;
                          onSelectTicker(`${A!.token}/${B!.token}`);
                          setTickerPopoverOpen(false);
                          setTickerQuery("");
                        }}
                        className="text-xs"
                        data-testid="carousel-pair-ratio"
                      >
                        <span className="font-mono font-semibold mr-2">
                          {(A?.name ?? termA)} ÷ {(B?.name ?? termB)}
                        </span>
                        <span className="text-muted-foreground">
                          {ok
                            ? "plot the ratio — keeps the current layout"
                            : `no ticker or basket matches "${!A ? termA : termB}"`}
                        </span>
                      </CommandItem>
                    </CommandGroup>
                  );
                })()}
                {(() => {
                  // Basket suggestions for a ratio leg: "WELL/" or "WELL/heal"
                  // lists matching baskets for the B leg (and, when B is already
                  // a ticker, for an A leg that isn't one) so baskets are
                  // discoverable instead of only resolvable by exact-ish name.
                  const q = tickerQuery;
                  const slash = q.indexOf("/");
                  if (slash <= 0 || !pickerBaskets.length) return null;
                  const termA = q.slice(0, slash).trim();
                  const termB = q.slice(slash + 1).trim();
                  if (!termA) return null;
                  const isTicker = (t: string) => tickerList.some((tk) => tk.ticker === t.toUpperCase());
                  const matchBaskets = (term: string) => matchBasketsByName(term, pickerBaskets, 40);
                  let fixedLeg: "A" | "B";
                  let fixed: string;
                  let options: typeof pickerBaskets;
                  if (isTicker(termA) && !isTicker(termB)) {
                    fixedLeg = "A"; fixed = termA.toUpperCase(); options = matchBaskets(termB);
                  } else if (termB && isTicker(termB) && !isTicker(termA)) {
                    fixedLeg = "B"; fixed = termB.toUpperCase(); options = matchBaskets(termA);
                  } else return null;
                  if (!options.length) return null;
                  return (
                    <CommandGroup heading="Ratio with a basket" forceMount>
                      {options.map((b) => (
                        <CommandItem
                          key={b.id}
                          value={`ratio-basket ${b.id}`}
                          forceMount
                          onSelect={() => {
                            const tok = `BASKET:${b.id}`;
                            onSelectTicker(fixedLeg === "A" ? `${fixed}/${tok}` : `${tok}/${fixed}`);
                            setTickerPopoverOpen(false);
                            setTickerQuery("");
                          }}
                          className="text-xs"
                          data-testid="carousel-ratio-basket"
                        >
                          <Layers className="w-3 h-3 mr-1.5 flex-shrink-0 text-primary" />
                          <span className="font-mono font-semibold">
                            {fixedLeg === "A" ? `${fixed} ÷ ${b.name}` : `${b.name} ÷ ${fixed}`}
                          </span>
                          <span className="text-muted-foreground ml-2 whitespace-nowrap">{b.tickers?.length ?? 0} names</span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  );
                })()}
                {tickerQuery.trim() && basketsGroup}
                {(() => {
                  // Off-universe symbol: anything typed that isn't a ratio and
                  // isn't already a curated workbook ticker can be plotted with
                  // live daily price data pulled from Yahoo (mapped onto the
                  // global date axis by the data layer). This is the Charts entry
                  // point for "add a symbol that isn't in the uploaded universe".
                  const q = tickerQuery.trim();
                  if (!q || q.includes("/")) return null; // ratios handled above
                  const up = q.toUpperCase();
                  if (tickerList.some((t) => t.ticker === up)) return null; // already in universe
                  return (
                    <CommandGroup heading="Off-universe" forceMount>
                      <CommandItem
                        value={up}
                        forceMount
                        onSelect={() => {
                          onSelectTicker(up);
                          setTickerPopoverOpen(false);
                          setTickerQuery("");
                        }}
                        className="text-xs"
                        data-testid="carousel-add-yahoo"
                      >
                        <Plus className="w-3 h-3 mr-1.5 flex-shrink-0 text-primary" />
                        <span className="font-mono font-semibold mr-2">{up}</span>
                        <span className="text-muted-foreground">
                          add daily price data from Yahoo (not in the workbook)
                        </span>
                      </CommandItem>
                    </CommandGroup>
                  );
                })()}
                <CommandGroup>
                  {carouselTickerList.map((t) => (
                    <CommandItem
                      key={t.ticker}
                      value={`${t.ticker} ${t.name} ${t.subindustry}`}
                      onSelect={() => {
                        onSelectTicker(t.ticker);
                        setTickerPopoverOpen(false);
                      }}
                      className="text-xs"
                    >
                      <Check
                        className={`w-3 h-3 mr-1.5 flex-shrink-0 ${
                          activeTicker === t.ticker ? "opacity-100" : "opacity-0"
                        }`}
                      />
                      <span className="font-mono font-semibold mr-2">{t.ticker}</span>
                      <span className="text-muted-foreground whitespace-nowrap">{t.name}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
                {!tickerQuery.trim() && basketsGroup}
              </CommandList>
            </Command>
            </GlobalPickerSwitch>
          </PopoverContent>
        </Popover>

        <Button
          variant="ghost" size="sm" className="h-7 w-7 p-0"
          onClick={() => onNavigateTicker("next")}
          disabled={carouselTickerList.length === 0}
          data-testid="next-ticker"
        >
          <ChevronRight className="w-4 h-4" />
        </Button>
        {/* Stock Alerts: Add Alert for this symbol (hidden for baskets). */}
        <CreateAlertButton
          prefill={(() => {
            const sym = researchView?.ticker?.includes("/") ? researchView.ticker : activeTicker;
            return sym ? { symbol: sym, from: "Charts" } : null;
          })()}
          className="h-7 w-7 justify-center rounded-md hover:bg-accent"
          iconClassName="w-4 h-4"
          testId="charts-create-alert"
        />
        </div>

        {onAddStock && (
          <Popover open={addStockOpen} onOpenChange={setAddStockOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline" size="sm" className="h-7 text-[11px] gap-1 px-2 ml-1"
                title="Add another stock's price chart below (any workbook name, Global Universe name or Yahoo symbol). It stays when you switch the main ticker."
                data-testid="add-stock-btn"
              >
                <Plus className="w-3 h-3" /> Add stock{comparedStocks.length ? ` (${comparedStocks.length})` : ""}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto min-w-[320px] max-w-[520px] p-0" align="start" onOpenAutoFocus={(e) => e.preventDefault()}>
              <div className="flex items-center gap-2 px-2.5 py-1.5 border-b border-border text-[11px] text-muted-foreground">
                <span className="inline-flex rounded border border-border overflow-hidden flex-shrink-0" data-testid="add-stock-mode">
                  {([["below", "Below"], ["overlay", "Overlay %"]] as const).map(([m, lbl]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setAddStockMode(m)}
                      aria-pressed={addStockMode === m}
                      className={`h-6 px-2 text-[10px] font-medium ${addStockMode === m ? "bg-primary text-primary-foreground" : "hover:bg-accent hover:text-foreground"}`}
                      data-testid={`add-stock-mode-${m}`}
                    >
                      {lbl}
                    </button>
                  ))}
                </span>
                <span>
                  {addStockMode === "below"
                    ? <>Its <b className="text-foreground">own price chart below</b>.</>
                    : <>On the <b className="text-foreground">main price chart</b>, every line as % change from the left edge of the view.</>}
                  {" "}Stays when you switch ticker or view.
                </span>
              </div>
              <StockSymbolPicker
                tickers={tickerList as any[]}
                onPick={(sym) => { setAddStockOpen(false); void onAddStock(sym, { copyIndicators: addStockMode === "below" && addStockCopyInd, mode: addStockMode }); }}
                testIdPrefix="add-stock"
              />
              <div className="flex items-center gap-2 px-2.5 py-1.5 border-t border-border text-[11px]">
                {addStockMode === "below" && <label className="flex items-center gap-1.5 cursor-pointer text-muted-foreground" title="Off: plain price chart. On: also copy the main price chart's indicators onto the new chart.">
                  <input type="checkbox" checked={addStockCopyInd} onChange={(e) => setAddStockCopyInd(e.target.checked)} data-testid="add-stock-copy-indicators" />
                  Copy the main chart's indicators
                </label>}
                {comparedStocks.length > 0 && onClearComparedStocks && (
                  <button
                    type="button"
                    className="ml-auto text-[10px] text-red-800 hover:underline dark:text-red-400"
                    onClick={() => { setAddStockOpen(false); onClearComparedStocks(); }}
                    title={`Remove ${comparedStocks.join(", ")}`}
                    data-testid="add-stock-clear"
                  >
                    Clear added stocks ({comparedStocks.length})
                  </button>
                )}
              </div>
            </PopoverContent>
          </Popover>
        )}

        <div className="mx-1 w-px h-4 bg-border" />

        {/* View selector dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1 px-2 max-w-[240px]" data-testid="view-selector">
              <LayoutTemplate className="w-3 h-3 flex-shrink-0" />
              <span className="truncate">{activeView}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-auto min-w-[18rem] max-w-[34rem] max-h-[420px] overflow-y-auto">
            {viewGroups && viewGroups.length > 0 ? (
              viewGroups.map((group, gi) => (
                <div key={`group-${group.label}`}>
                  {gi > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel className="text-[10px]">{group.label}</DropdownMenuLabel>
                  {gi === 0 && <DropdownMenuSeparator />}
                  {group.items.map((v) => (
                    <DropdownMenuItem
                      key={`g-${group.label}-${v}`}
                      className={`text-[11px] cursor-pointer ${v === activeView ? "bg-accent" : ""}`}
                      onClick={() => onChangeView(v)}
                      data-testid={`view-${v.replace(/[\s|/]+/g, "-").toLowerCase()}`}
                    >
                      {v === activeView && <Check className="w-3 h-3 mr-1 flex-shrink-0" />}
                      <span className="whitespace-nowrap" title={v}>{v}</span>
                    </DropdownMenuItem>
                  ))}
                </div>
              ))
            ) : (
              <>
                <DropdownMenuLabel className="text-[10px]">Preset Views</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {presetViews.map((v) => (
                  <DropdownMenuItem
                    key={v}
                    className={`text-[11px] cursor-pointer ${v === activeView ? "bg-accent" : ""}`}
                    onClick={() => onChangeView(v)}
                    data-testid={`view-${v.replace(/[\s|/]+/g, "-").toLowerCase()}`}
                  >
                    {v === activeView && <Check className="w-3 h-3 mr-1 flex-shrink-0" />}
                    <span className="whitespace-nowrap">{v}</span>
                  </DropdownMenuItem>
                ))}
                {fundamentalViews && fundamentalViews.length > 0 && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="text-[10px]">Fundamentals</DropdownMenuLabel>
                    {fundamentalViews.map((v) => (
                      <DropdownMenuItem
                        key={`fund-${v}`}
                        className={`text-[11px] cursor-pointer ${v === activeView ? "bg-accent" : ""}`}
                        onClick={() => onChangeView(v)}
                        data-testid={`view-fund-${v.replace(/[\s|/]+/g, "-").toLowerCase()}`}
                      >
                        {v === activeView && <Check className="w-3 h-3 mr-1 flex-shrink-0" />}
                        <span className="whitespace-nowrap">{v}</span>
                      </DropdownMenuItem>
                    ))}
                  </>
                )}
                {interviewViews && interviewViews.length > 0 && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="text-[10px]">Interview Prep</DropdownMenuLabel>
                    {interviewViews.map((v) => (
                      <DropdownMenuItem
                        key={`intv-${v}`}
                        className={`text-[11px] cursor-pointer ${v === activeView ? "bg-accent" : ""}`}
                        onClick={() => onChangeView(v)}
                        data-testid={`view-intv-${v.replace(/[\s|/]+/g, "-").toLowerCase()}`}
                      >
                        {v === activeView && <Check className="w-3 h-3 mr-1 flex-shrink-0" />}
                        <span className="whitespace-nowrap">{v}</span>
                      </DropdownMenuItem>
                    ))}
                  </>
                )}
              </>
            )}
            {customChartViews.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-[10px] flex items-center justify-between gap-2">
                  <span>Custom Views</span>
                  <span onClick={(e) => e.stopPropagation()}>
                    <OtherModeToggle count={customChartViews.filter((cv) => foreignModeLabel(cv.dataMode)).length} />
                  </span>
                </DropdownMenuLabel>
                {customChartViews.filter((cv) => modeFilter.keep(cv.dataMode)).map((cv) => (
                  <DropdownMenuItem
                    key={`custom-${cv.id}`}
                    className={`text-[11px] cursor-pointer flex items-center justify-between group/item ${cv.label === activeView ? "bg-accent" : ""}`}
                    onClick={() => onChangeView(cv.label)}
                    data-testid={`custom-view-${cv.id}`}
                  >
                    <span className="flex items-center gap-1">
                      {cv.label === activeView && <Check className="w-3 h-3 flex-shrink-0" />}
                      <span className="whitespace-nowrap">{cv.label}</span>
                      <ModeChip mode={cv.dataMode} testId={`custom-view-mode-${cv.id}`} />
                      {(() => {
                        // Metrics no ticker in this data mode carries — skipped when the view opens.
                        const list = Array.isArray(cv.metrics) ? cv.metrics : [];
                        const missing = list.filter(isMetricUnavailable);
                        if (!missing.length) return null;
                        return (
                          <span
                            className="text-[9px] text-amber-300 dark:text-amber-300/80 whitespace-nowrap"
                            title={`Not in ${DATA_MODE_LABEL[BOOT_DATA_MODE]} data: ${missing.join(", ")}`}
                            data-testid={`custom-view-missing-${cv.id}`}
                          >
                            {missing.length === list.length ? `nothing in ${DATA_MODE_LABEL[BOOT_DATA_MODE]}` : `${missing.length} of ${list.length} not in ${DATA_MODE_LABEL[BOOT_DATA_MODE]}`}
                          </span>
                        );
                      })()}
                    </span>
                    <button
                      className="opacity-0 group-hover/item:opacity-100 p-0.5 rounded hover:bg-destructive/20 hover:text-destructive transition-opacity flex-shrink-0"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCustomView(cv.id);
                      }}
                      data-testid={`delete-view-${cv.id}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </DropdownMenuItem>
                ))}
              </>
            )}
            {pairsPresets && pairsPresets.length > 0 && onLoadPairsPreset && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-[10px]">Pairs Presets</DropdownMenuLabel>
                {pairsPresets.map((p) => (
                  <DropdownMenuItem
                    key={`pairs-${p.label}`}
                    className={`text-[11px] cursor-pointer ${p.label === activeView ? "bg-accent" : ""}`}
                    onClick={() => handleSelectPairsPreset(p)}
                    data-testid={`pairs-preset-${p.label.replace(/[\s|/]+/g, "-").toLowerCase()}`}
                  >
                    {p.label === activeView && <Check className="w-3 h-3 mr-1 flex-shrink-0" />}
                    <span className="whitespace-nowrap">{p.label}</span>
                  </DropdownMenuItem>
                ))}
              </>
            )}
            {relativeValuePresets && relativeValuePresets.length > 0 && onLoadRelativeValuePreset && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-[10px]">Relative Value</DropdownMenuLabel>
                {relativeValuePresets.map((p) => (
                  <DropdownMenuItem
                    key={`relval-${p.label}`}
                    className={`text-[11px] cursor-pointer ${p.label === activeView ? "bg-accent" : ""}`}
                    onClick={() => handleSelectRelValPreset(p)}
                    data-testid={`relval-preset-${p.label.replace(/[\s|/]+/g, "-").toLowerCase()}`}
                  >
                    {p.label === activeView && <Check className="w-3 h-3 mr-1 flex-shrink-0" />}
                    <span className="whitespace-nowrap" title={p.label}>{p.label}</span>
                  </DropdownMenuItem>
                ))}
              </>
            )}
            <DropdownMenuSeparator />
            {showViewSaveInput ? (
              <div className="px-2 py-1.5 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                <Input
                  autoFocus
                  placeholder="View name..."
                  value={newViewName}
                  onChange={(e) => setNewViewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSaveView();
                    if (e.key === "Escape") { setShowViewSaveInput(false); setNewViewName(""); }
                  }}
                  className="h-6 text-[11px] flex-1 bg-background"
                  data-testid="view-name-input"
                />
                <Button
                  variant="default"
                  size="sm"
                  className="h-6 w-6 p-0"
                  disabled={!newViewName.trim() || isSavingView}
                  onClick={(e) => { e.stopPropagation(); handleSaveView(); }}
                  data-testid="save-view-confirm"
                >
                  <Save className="w-3 h-3" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0"
                  onClick={(e) => { e.stopPropagation(); setShowViewSaveInput(false); setNewViewName(""); }}
                >
                  <X className="w-3 h-3" />
                </Button>
              </div>
            ) : (
              <DropdownMenuItem
                className="text-[11px] cursor-pointer gap-1.5 text-primary"
                onClick={(e) => {
                  e.preventDefault();
                  setShowViewSaveInput(true);
                }}
                data-testid="save-current-view"
              >
                <Save className="w-3 h-3" />
                Save Current as View
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Custom charts (server-backed persistent canvases) */}
        {onNewChart && (
          <div className="flex items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant={activeCustomChartId ? "default" : "ghost"}
                  size="sm"
                  className="h-7 text-[11px] gap-1 px-2"
                  data-testid="saved-charts-btn"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {activeCustomChartId
                      ? savedCustomCharts?.find((c) => c.id === activeCustomChartId)?.name || "Custom Chart"
                      : "My Charts"}
                  </span>
                  <ChevronsUpDown className="w-3 h-3 opacity-50" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-auto min-w-[320px] max-w-[34rem]">
                {activeCustomChartId && (
                  <div className="px-2 py-1.5 text-[10px] text-muted-foreground border-b border-border/40 mb-1 space-y-1">
                    <div>
                      {isSavingCustomChart ? (
                        <span className="flex items-center gap-1.5">
                          <Loader2 className="w-3 h-3 animate-spin" /> Saving…
                        </span>
                      ) : lastManualSaveAt ? (
                        <span>
                          Last manual save:{" "}
                          {formatEventTime(lastManualSaveAt, tv)}
                        </span>
                      ) : (
                        <span>Not yet manually saved</span>
                      )}
                    </div>
                    {onAutoSaveEnabledChange && (
                      <label
                        className="flex items-center gap-2 cursor-pointer select-none py-0.5"
                        onClick={(e) => e.stopPropagation()}
                        data-testid="autosave-toggle"
                      >
                        <input
                          type="checkbox"
                          className="h-3 w-3 accent-primary cursor-pointer"
                          checked={autoSaveEnabled}
                          onChange={(e) => onAutoSaveEnabledChange(e.target.checked)}
                        />
                        <span>
                          Autosave {autoSaveEnabled ? "on" : "off"}
                          <span className="text-muted-foreground dark:text-muted-foreground/85">
                            {" · "}
                            {autoSaveEnabled ? "writes 2s after edits" : "manual save only"}
                          </span>
                        </span>
                      </label>
                    )}
                  </div>
                )}
                {activeCustomChartId && onExitCustomChart && (
                  <>
                    <DropdownMenuItem onClick={onExitCustomChart} data-testid="back-to-carousel">
                      <ArrowLeft className="w-3.5 h-3.5 mr-2" />
                      Back to Carousel
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuItem onClick={onNewChart} data-testid="new-chart-dropdown">
                  <FilePlus className="w-3.5 h-3.5 mr-2" />
                  New Blank Chart
                </DropdownMenuItem>
                {onSaveCurrentAsNewChart && (
                  <DropdownMenuItem
                    onClick={() => {
                      setSaveAsNewChartName(`Chart ${(savedCustomCharts?.length ?? 0) + 1}`);
                      setSaveAsNewChartOpen(true);
                    }}
                    data-testid="save-current-as-new-chart"
                  >
                    <Save className="w-3.5 h-3.5 mr-2" />
                    Save Current View as New Chart
                  </DropdownMenuItem>
                )}
                {savedCustomCharts && savedCustomCharts.length > 0 && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="text-[10px] font-medium text-muted-foreground flex items-center justify-between">
                      <span>Saved Charts</span>
                      <span className="font-normal text-muted-foreground dark:text-muted-foreground/85">
                        {totalFilteredCharts}
                        {totalFilteredCharts !== savedCustomCharts.length && ` / ${savedCustomCharts.length}`}
                      </span>
                    </DropdownMenuLabel>

                    {/* Search + current-ticker filter (not menu items, so keys don't
                        trigger the dropdown's built-in typeahead) */}
                    <div className="px-2 pb-1.5 space-y-1.5" onKeyDown={(e) => e.stopPropagation()}>
                      <div className="relative">
                        <Search className="w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                        <Input
                          value={chartSearch}
                          onChange={(e) => setChartSearch(e.target.value)}
                          placeholder="Search by name or ticker…"
                          className="h-7 text-[11px] pl-7 pr-6"
                          data-testid="saved-charts-search"
                        />
                        {chartSearch && (
                          <button
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-muted text-muted-foreground"
                            title="Clear search"
                            onClick={() => setChartSearch("")}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      {activeTicker && (
                        <label
                          className="flex items-center gap-2 cursor-pointer select-none text-[10px] text-muted-foreground py-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            className="h-3 w-3 accent-primary cursor-pointer"
                            checked={chartCurrentTickerOnly}
                            onChange={(e) => setChartCurrentTickerOnly(e.target.checked)}
                            data-testid="saved-charts-current-ticker-only"
                          />
                          <span>
                            {activeTicker} only
                            <span className="text-muted-foreground dark:text-muted-foreground/85"> · charts saved on this ticker</span>
                          </span>
                        </label>
                      )}
                      {savedCustomCharts.some((c) => foreignModeLabel(c.dataMode)) && (
                        <span onClick={(e) => e.stopPropagation()}>
                          <OtherModeToggle count={savedCustomCharts.filter((c) => foreignModeLabel(c.dataMode)).length} />
                        </span>
                      )}
                    </div>

                    {totalFilteredCharts === 0 ? (
                      <div className="px-2 py-2 text-[10px] text-muted-foreground italic">
                        No charts match.
                      </div>
                    ) : (
                      groupedSavedCharts.map((grp) => (
                        <div key={grp.ticker || "__none__"}>
                          <div className="px-2 pt-1 pb-0.5 text-[9px] font-semibold uppercase tracking-wide text-muted-foreground dark:text-muted-foreground/85 flex items-center gap-1.5">
                            <span className="truncate">{grp.ticker || "No ticker"}</span>
                            {!!grp.ticker && activeTicker && grp.ticker.toUpperCase() === activeTicker.toUpperCase() && (
                              <span className="text-[8px] font-normal normal-case text-primary dark:text-primary/80">current</span>
                            )}
                          </div>
                          {grp.charts.map((c) => (
                            <DropdownMenuItem
                              key={c.id}
                              className={`flex items-center justify-between group ${activeCustomChartId === c.id ? "bg-accent" : ""}`}
                              onClick={(e) => {
                                if (!(e.target as HTMLElement).closest("[data-action]")) {
                                  onLoadCustomChart?.(c.id);
                                }
                              }}
                              data-testid={`saved-chart-${c.id}`}
                            >
                              <span className="flex items-center gap-2 flex-1 min-w-0">
                                {activeCustomChartId === c.id && <Check className="w-3 h-3 shrink-0" />}
                                <span className="whitespace-nowrap" title={c.name}>{c.name}</span>
                                <ModeChip mode={c.dataMode} testId={`saved-chart-mode-${c.id}`} />
                              </span>
                              <span className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 shrink-0 ml-2">
                                <button
                                  data-action="rename"
                                  className="p-0.5 rounded hover:bg-muted"
                                  title="Rename"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setRenameChartId(c.id);
                                    setRenameChartName(c.name);
                                  }}
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  data-action="delete"
                                  className="p-0.5 rounded hover:bg-destructive/20 text-destructive"
                                  title="Delete"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteCustomChart?.(c.id);
                                  }}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </span>
                            </DropdownMenuItem>
                          ))}
                        </div>
                      ))
                    )}
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            {activeCustomChartId && onManualSaveCustomChart && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[11px] gap-1 px-2"
                onClick={() => onManualSaveCustomChart()}
                disabled={isSavingCustomChart}
                data-testid="manual-save-chart-btn"
                title="Force-save now (bypasses 2s autosave debounce)"
              >
                {isSavingCustomChart ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">Save</span>
              </Button>
            )}

            {/* Save current view as new chart dialog */}
            <Dialog open={saveAsNewChartOpen} onOpenChange={(o) => { if (!o) setSaveAsNewChartOpen(false); }}>
              <DialogContent className="sm:max-w-[380px]">
                <DialogHeader>
                  <DialogTitle className="text-sm">Save Current View as New Chart</DialogTitle>
                </DialogHeader>
                <div className="text-[11px] text-muted-foreground">
                  Captures the current panes, series, indicators, and active ticker. The new chart becomes active and autosaves your subsequent edits.
                </div>
                <div className="flex gap-2">
                  <Input
                    value={saveAsNewChartName}
                    onChange={(e) => setSaveAsNewChartName(e.target.value)}
                    placeholder="Chart name"
                    className="h-8 text-sm"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && saveAsNewChartName.trim()) {
                        onSaveCurrentAsNewChart?.(saveAsNewChartName.trim());
                        setSaveAsNewChartOpen(false);
                      }
                    }}
                    data-testid="save-as-new-chart-input"
                  />
                  <Button
                    size="sm"
                    className="h-8"
                    disabled={!saveAsNewChartName.trim()}
                    onClick={() => {
                      onSaveCurrentAsNewChart?.(saveAsNewChartName.trim());
                      setSaveAsNewChartOpen(false);
                    }}
                    data-testid="save-as-new-chart-confirm"
                  >
                    Save
                  </Button>
                </div>
              </DialogContent>
            </Dialog>

            {/* Rename chart dialog */}
            <Dialog open={renameChartId !== null} onOpenChange={(o) => { if (!o) setRenameChartId(null); }}>
              <DialogContent className="sm:max-w-[340px]">
                <DialogHeader>
                  <DialogTitle className="text-sm">Rename Chart</DialogTitle>
                </DialogHeader>
                <div className="flex gap-2">
                  <Input
                    value={renameChartName}
                    onChange={(e) => setRenameChartName(e.target.value)}
                    placeholder="Chart name"
                    className="h-8 text-sm"
                    autoFocus
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && renameChartName.trim() && renameChartId !== null) {
                        onRenameCustomChart?.(renameChartId, renameChartName.trim());
                        setRenameChartId(null);
                      }
                    }}
                    data-testid="rename-chart-input"
                  />
                  <Button
                    size="sm"
                    className="h-8"
                    disabled={!renameChartName.trim()}
                    onClick={() => {
                      if (renameChartName.trim() && renameChartId !== null) {
                        onRenameCustomChart?.(renameChartId, renameChartName.trim());
                        setRenameChartId(null);
                      }
                    }}
                    data-testid="rename-chart-confirm"
                  >
                    Rename
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        )}

        <div className="mx-1 w-px h-4 bg-border" />

        {/* Time ranges */}
        <RangeButtons value={timeRange} onChange={setTimeRange} />



        {toolbarRight && (
          <>
            <div className="mx-1 w-px h-4 bg-border" />
            {toolbarRight}
          </>
        )}

        <div className="flex-1" />

        {/* Crosshair values now render per-pane (top-left of each plot) instead of
            here in the toolbar. The aggregation still drives data-table time sync. */}

        <div className="flex-1" />

        {/* Layout controls */}
        {panes.length > 1 && (
          <>
            <Select
              value={String(panesVisible)}
              onValueChange={(v) => setPanesVisible(v === "all" ? "all" : parseInt(v))}
            >
              <SelectTrigger className="h-6 text-[10px] w-auto min-w-[110px]" data-testid="panes-visible">
                <Layers className="w-3 h-3 mr-1" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: Math.min(panes.length, 6) }, (_, i) => (
                  <SelectItem key={i + 1} value={String(i + 1)}>{i + 1} pane{i > 0 ? "s" : ""}</SelectItem>
                ))}
                <SelectItem value="all">All ({panes.length})</SelectItem>
              </SelectContent>
            </Select>

            {/* Pane pagination arrows */}
            {(canPagePrev || canPageNext) && (
              <div className="flex gap-0.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0"
                  disabled={!canPagePrev}
                  onClick={() => setPaneOffset(o => Math.max(0, o - 1))}
                  data-testid="pane-page-prev"
                  title="Previous panes"
                >
                  <ChevronLeft className="w-3 h-3" />
                </Button>
                <span className="text-[9px] text-muted-foreground flex items-center tabular-nums">
                  {paneOffset + 1}–{Math.min(paneOffset + (typeof panesVisible === "number" ? panesVisible : panes.length), panes.length)}/{panes.length}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0"
                  disabled={!canPageNext}
                  onClick={() => setPaneOffset(o => o + 1)}
                  data-testid="pane-page-next"
                  title="Next panes"
                >
                  <ChevronRight className="w-3 h-3" />
                </Button>
              </div>
            )}

            <GridLayoutPicker
              value={layoutMode}
              onChange={setLayoutMode}
              testId="chart-grid-picker"
            />
          </>
        )}

        {/* Hover readout toggle */}
        <Button
          variant={showHoverReadout ? "default" : "ghost"}
          size="sm"
          className="h-6 w-6 p-0"
          onClick={() => setShowHoverReadout(!showHoverReadout)}
          data-testid="toggle-hover-readout"
          title="Toggle hover values above plots"
        >
          <Eye className="w-3.5 h-3.5" />
        </Button>

        {/* Quarter shading toggle */}
        <Button
          variant={showQuarterShading ? "default" : "ghost"}
          size="sm"
          className="h-6 w-6 p-0"
          onClick={() => setShowQuarterShading(!showQuarterShading)}
          data-testid="toggle-quarter-shading"
          title="Toggle quarter shading"
        >
          <CalendarDays className="w-3.5 h-3.5" />
        </Button>

        {/* Macro regime shading */}
        <select
          value={regimeShade}
          onChange={(e) => setRegimeShade(e.target.value)}
          className={`h-6 max-w-[120px] rounded border px-1 text-[10px] ${regimeShade ? "border-primary bg-primary/15 text-foreground" : "border-border bg-background text-muted-foreground"}`}
          title={regimeShading ? `Regime shading: ${regimeShading.label} — amber = ${regimeShading.names[0]}, blue = ${regimeShading.names[1]} (state known at the time; Performance › Regimes)` : "Shade the chart by a macro regime (10Y up/down, CPI, Fed, curve, credit…)"}
          data-testid="charts-regime-shading"
        >
          <option value="">Regime: off</option>
          {REGIME_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
        </select>

        {/* What day the plotted multiples are from; each pane marks where their estimates stop */}
        <ValuationAsOfChip metrics={plottedMetricNames} tickers={plottedSeries.map((s) => s.ticker)} compact testId="charts-asof-chip" />

        {/* Earnings markers toggle */}
        <Button
          variant={showEarnings ? "default" : "ghost"}
          size="sm"
          className="h-6 w-6 p-0"
          onClick={() => setShowEarnings(!showEarnings)}
          data-testid="toggle-earnings"
          title="Toggle earnings date markers"
        >
          <Megaphone className="w-3.5 h-3.5" />
        </Button>

        {/* Fiscal-year boundary toggle (first earnings of each year) */}
        <Button
          variant={showFyBoundaries ? "default" : "ghost"}
          size="sm"
          className="h-6 px-1.5 text-[11px] font-semibold"
          onClick={() => setShowFyBoundaries(!showFyBoundaries)}
          data-testid="toggle-fy-boundaries"
          title="Toggle fiscal-year boundary lines — first earnings report of each year (FY1 → FY0)"
        >
          FY
        </Button>

        {/* Ex-div markers toggle */}
        <Button
          variant={showExDiv ? "default" : "ghost"}
          size="sm"
          className="h-6 w-6 p-0"
          onClick={() => setShowExDiv(!showExDiv)}
          data-testid="toggle-exdiv"
          title="Toggle ex-dividend date markers"
        >
          <CircleDollarSign className="w-3.5 h-3.5" />
        </Button>

        {/* Macro event vertical lines dropdown */}
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant={activeMacroEvents.size > 0 ? "default" : "ghost"}
              size="sm"
              className="h-6 px-1.5 text-[10px] gap-0.5"
              data-testid="macro-events-toggle"
              title="Toggle macro event date lines (CPI, NFP, FOMC, GDP)"
            >
              <Globe className="w-3 h-3" />
              {activeMacroEvents.size > 0 && (
                <span className="tabular-nums">{activeMacroEvents.size}</span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-44 p-1.5" align="start" sideOffset={6}>
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider px-1.5 pb-1">
              Macro event lines
            </div>
            {(["CPI", "NFP", "FOMC", "GDP"] as const).map(et => {
              const isOn = activeMacroEvents.has(et);
              const colors: Record<string, string> = {
                CPI: "#f97316", NFP: "#3b82f6", FOMC: "#a855f7", GDP: "#10b981",
              };
              const labels: Record<string, string> = {
                CPI: "CPI", NFP: "Non-Farm Payrolls", FOMC: "FOMC", GDP: "GDP",
              };
              return (
                <button
                  key={et}
                  className={`flex items-center w-full text-left px-2 py-1 rounded text-xs hover:bg-accent ${
                    isOn ? "bg-accent" : ""
                  }`}
                  data-testid={`macro-event-${et}`}
                  onClick={() => {
                    setActiveMacroEvents(prev => {
                      const next = new Set(prev);
                      if (next.has(et)) next.delete(et); else next.add(et);
                      return next;
                    });
                  }}
                >
                  <span
                    className="w-2 h-2 rounded-full mr-2 flex-shrink-0"
                    style={{ backgroundColor: isOn ? colors[et] : "transparent", border: `1.5px solid ${colors[et]}` }}
                  />
                  <span className="flex-1">{labels[et]}</span>
                  {isOn && <Check className="w-3 h-3 text-primary ml-1" />}
                </button>
              );
            })}
            <div className="border-t border-border/50 mt-1 pt-1">
              <button
                className="text-[10px] text-muted-foreground hover:text-foreground px-2 py-0.5 w-full text-left"
                onClick={onOpenMacroOverlay}
                data-testid="open-macro-overlay"
              >
                Macro series overlay...
              </button>
            </div>
          </PopoverContent>
        </Popover>

        {/* Annotations / notes popover */}
        <Popover
          open={annotationsOpen}
          onOpenChange={(o) => {
            setAnnotationsOpen(o);
            if (!o) {
              setEditingAnnId(null);
              setAnnDate("");
              setAnnText("");
              setAnnColor("#f59e0b");
            }
          }}
        >
          <PopoverTrigger asChild>
            <Button
              variant={annotationsVisible && annotations.length > 0 ? "default" : "ghost"}
              size="sm"
              className="h-6 px-1.5 text-[10px] gap-0.5"
              data-testid="annotations-toggle"
              title="Chart annotations / notes"
            >
              <StickyNote className="w-3 h-3" />
              {annotations.length > 0 && (
                <span className="tabular-nums">{annotations.length}</span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-2" align="start" sideOffset={6}>
            <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-2">
              {editingAnnId ? "Edit Annotation" : "Add Annotation"}
            </div>
            <div className="flex flex-col gap-1.5 mb-2">
              <DateInput
                value={annDate}
                onChange={setAnnDate}
                className="h-7 text-xs"
                buttonClassName="h-7 w-7"
                data-testid="annotation-date"
              />
              <Input
                value={annText}
                onChange={(e) => setAnnText(e.target.value)}
                placeholder="e.g. CEO change, dividend cut..."
                className="h-7 text-xs"
                data-testid="annotation-text"
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveAnnotation();
                }}
              />
              <div className="flex items-center gap-1.5">
                <label className="text-[10px] text-muted-foreground">Color:</label>
                {["#f59e0b", "#ef4444", "#22c55e", "#3b82f6", "#a855f7", "#ec4899"].map((c) => (
                  <button
                    key={c}
                    className={`w-4 h-4 rounded-full border-2 ${annColor === c ? "border-foreground" : "border-transparent"}`}
                    style={{ backgroundColor: c }}
                    onClick={() => setAnnColor(c)}
                  />
                ))}
                <Button
                  size="sm"
                  className="h-6 text-[10px] ml-auto gap-0.5"
                  onClick={saveAnnotation}
                  disabled={!annDate || !annText.trim() || !activeTicker}
                  data-testid="annotation-save"
                >
                  {editingAnnId ? "Update" : "Add"}
                </Button>
              </div>
            </div>
            <div className="flex items-center justify-between border-t border-border/50 pt-1.5 mb-1.5">
              <span className="text-[10px] text-muted-foreground">Show on chart</span>
              <button
                className={`text-[10px] px-1.5 py-0.5 rounded ${annotationsVisible ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"}`}
                onClick={() => setAnnotationsVisible(!annotationsVisible)}
                data-testid="annotation-visibility-toggle"
              >
                {annotationsVisible ? "On" : "Off"}
              </button>
            </div>
            {annotations.length > 0 && (
              <div className="border-t border-border/50 pt-1.5 max-h-[200px] overflow-auto">
                <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider mb-1">
                  {activeTicker} Notes ({annotations.length})
                </div>
                {annotations.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-start gap-1.5 py-1 border-b border-border/20 last:border-0 group"
                  >
                    <span
                      className="w-2 h-2 rounded-full mt-1 flex-shrink-0"
                      style={{ backgroundColor: a.color }}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-[10px] font-mono text-muted-foreground">{a.date}</div>
                      <div className="text-xs text-foreground leading-tight">{a.text}</div>
                    </div>
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        className="p-0.5 rounded hover:bg-accent"
                        onClick={() => startEditAnnotation(a)}
                        title="Edit"
                        data-testid={`annotation-edit-${a.id}`}
                      >
                        <Pencil className="w-3 h-3 text-muted-foreground" />
                      </button>
                      <button
                        className="p-0.5 rounded hover:bg-red-500/20"
                        onClick={() => deleteAnnotation.mutate(a.id)}
                        title="Delete"
                        data-testid={`annotation-delete-${a.id}`}
                      >
                        <Trash2 className="w-3 h-3 text-red-400" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </PopoverContent>
        </Popover>

        {/* Indicators */}
        <Button
          variant={showIndicators ? "default" : "ghost"}
          size="sm"
          className="h-6 px-2 text-[11px]"
          onClick={() => setShowIndicators(!showIndicators)}
          data-testid="toggle-indicators"
        >
          Indicators
        </Button>

        {/* Quick Analyze */}
        <Button
          variant={showQuickAnalyze ? "default" : "ghost"}
          size="sm"
          className="h-6 px-2 text-[11px]"
          onClick={() => { setShowQuickAnalyze(!showQuickAnalyze); setShowIndicators(false); setShowAttribution(false); }}
          data-testid="toggle-quick-analyze"
        >
          Quick Analyze
        </Button>

        {/* Attribution (rolling est-vs-multiple decomposition) */}
        <Button
          variant={showAttribution ? "default" : "ghost"}
          size="sm"
          className="h-6 px-2 text-[11px]"
          onClick={() => { setShowAttribution(!showAttribution); setShowIndicators(false); setShowQuickAnalyze(false); }}
          data-testid="toggle-attribution"
        >
          Attribution
        </Button>
        {/* Rolling correlation of any two series lives in the left Sidebar:
            Pairs & Formula › Pair Math › Output = Correlation (incl. the
            computed "Attr: …" legs). The old Correlation panel duplicated it. */}

        {/* Draw tools (shared with the scan view: DrawToolbar.tsx) */}
        <DrawToolControls
          activeTool={activeTool}
          onTool={setActiveTool}
          drawColor={drawColor}
          onDrawColor={setDrawColor}
          drawAll={drawAll}
          onDrawAll={setDrawAll}
          measureShade={measureShade}
          onMeasureShade={setMeasureShade}
          measureMagnet={measureMagnet}
          onMeasureMagnet={setMeasureMagnet}
        />

        {activeTool === "fractal-anchor" && (
          <div className="flex items-center gap-0.5" data-testid="fractal-toolbar">
            <span className="text-[10px] text-muted-foreground mr-1">click a candle · n</span>
            {[5, 10, 20].map((p) => (
              <Button
                key={p}
                variant="ghost"
                size="sm"
                className={`h-6 px-1.5 text-[11px] ${fractalN === p ? "border border-primary text-primary" : "text-muted-foreground"}`}
                onClick={() => applyFractalParams({ n: p })}
                title={`Fractal period ${p}`}
                data-testid={`fractal-period-${p}`}
              >
                {p}
              </Button>
            ))}
            <input
              type="number"
              min={2}
              max={100}
              value={fractalN}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                if (Number.isFinite(n) && n >= 2 && n <= 100) applyFractalParams({ n });
              }}
              className="h-6 w-11 text-[11px] px-1 bg-background border border-border rounded text-foreground focus:outline-none focus:border-primary"
              title="Custom fractal period"
              data-testid="fractal-period-custom"
            />
            {(["daily", "weekly", "monthly"] as const).map((tf) => (
              <Button
                key={tf}
                variant="ghost"
                size="sm"
                className={`h-6 px-2 text-[11px] ${tf === "daily" ? "ml-1 " : ""}${fractalTimeframe === tf ? "border border-primary text-primary" : "text-muted-foreground"}`}
                onClick={() => applyFractalParams({ timeframe: tf })}
                title={tf === "weekly" ? "Detect pivots on weekly bars" : tf === "monthly" ? "Detect pivots on monthly bars" : "Detect pivots on daily bars"}
                data-testid={`fractal-tf-${tf}`}
              >
                {tf === "daily" ? "Daily" : tf === "weekly" ? "Weekly" : "Monthly"}
              </Button>
            ))}
          </div>
        )}

        {drawingCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 text-[11px] text-destructive hover:text-destructive px-2"
            onClick={() => {
              paneRefs.current.forEach(r => r?.clearDrawings?.());
              setDrawingCount(0);
            }}
            title="Clear all drawings"
            data-testid="clear-all-drawings"
          >
            <Trash2 className="w-3 h-3 mr-1" />
            Clear
          </Button>
        )}

        {/* Chart-signal markers handed off from screeners/optimizers persist per ticker for
            the session (P2: clearChartSignals had no caller) — give them a dismiss. */}
        {bridgeSignals.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 text-[11px] text-muted-foreground hover:text-foreground px-2"
            onClick={() => {
              const tkr = activeTicker || "";
              try { clearChartSignals(tkr); const a = pairAnchor(tkr); if (a && a !== tkr) clearChartSignals(a); } catch {}
              setBridgeSignals([]);
            }}
            title={`Remove the ${bridgeSignals.length} signal marker${bridgeSignals.length === 1 ? "" : "s"} pinned on this chart`}
            data-testid="clear-chart-signals"
          >
            <Trash2 className="w-3 h-3 mr-1" />
            Signals ({bridgeSignals.length})
          </Button>
        )}
        {/* Clear seeded S/R levels & trendlines for the active ticker */}
        <Button
          variant="ghost"
          size="sm"
          className="h-6 text-[11px] text-muted-foreground hover:text-foreground px-2"
          onClick={() => {
            const tkr = (activeTicker || "").toUpperCase();
            if (tkr) {
              try {
                for (const key of [
                  "reit-viz-srlevel-seeds-v1",
                  "reit-viz-srlevel-persistent-v1",
                  "reit-viz-trendline-seeds-v1",
                  "reit-viz-trendline-persistent-v1",
                ]) {
                  const raw = localStorage.getItem(key);
                  if (!raw) continue;
                  const parsed = JSON.parse(raw);
                  if (parsed && parsed[tkr]) {
                    delete parsed[tkr];
                    localStorage.setItem(key, JSON.stringify(parsed));
                  }
                }
                paneRefs.current.forEach(r => r?.clearDrawings?.());
                setDrawingCount(0);
                const toast = document.createElement("div");
                toast.textContent = `Cleared seeded levels & trendlines for ${tkr}`;
                toast.className =
                  "fixed top-4 right-4 z-50 px-3 py-2 rounded bg-cyan-500/20 text-cyan-300 text-xs font-mono border border-cyan-500/40 shadow-lg";
                document.body.appendChild(toast);
                setTimeout(() => { toast.remove(); }, 2500);
              } catch {}
            }
          }}
          title={`Clear seeded S/R levels and trendlines for ${activeTicker ?? "current ticker"}`}
          data-testid="clear-seeded-overlays"
        >
          <Trash2 className="w-3 h-3 mr-1" />
          Clear Seeds
        </Button>

        {/* Seeded overlays manager (S/R levels & auto-trendlines) */}
        <SeededOverlaysManager activeTicker={activeTicker ?? ""} />

        {/* Temporary research view (research Plot): what is shown + way back to the user's layout */}
        {researchView && (
          <div
            className="flex items-center gap-1.5 h-7 pl-2 pr-1 rounded border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-200 max-w-[520px]"
            data-testid="research-view-banner"
            title="Temporary research view: only the researched series and this config's indicators. Your own layout is kept and is not overwritten."
          >
            <span className="font-semibold shrink-0">{researchView.source === "Chart Wall" ? "Wall tile" : "Research view"}</span>
            <span className="truncate" data-testid="research-view-label">{researchView.label} · {researchView.seriesLabel}</span>
            {onExitResearchView && (
              <Button
                variant="ghost"
                size="sm"
                className="h-5 px-1.5 text-[10px] text-amber-100 hover:bg-amber-500/20 shrink-0"
                onClick={onExitResearchView}
                data-testid="research-view-exit"
              >
                Restore my layout
              </Button>
            )}
          </div>
        )}

        {/* Round trip back to the Research hub after a screener/optimizer hand-off */}
        {fromResearch && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[11px] border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
            onClick={() => { setFromResearch(false); goBackToResearch(); }}
            title="Return to the Research hub (your screener/optimizer results are kept)"
            data-testid="back-to-research"
          >
            ← Back to Research
          </Button>
        )}

        {/* Predictive-signal analyzer toggle */}
        <Button
          variant={showSignalAnalyzer ? "default" : "ghost"}
          size="sm"
          className="h-7 px-2 text-[10px] font-semibold"
          onClick={() => setShowSignalAnalyzer(v => !v)}
          disabled={!activeTicker}
          title={activeTicker ? `Show predictive-signal analyzer for ${activeTicker}` : "Select a ticker first"}
          data-testid="toggle-signal-analyzer"
        >
          <Sparkles className="w-3 h-3 mr-1" />
          Signals
        </Button>

        {/* Quant subplot toggles: PD Ratio, Prem↔Growth Corr, Similar Setups */}
        <button
          onClick={() => setShowPDRatio(v => { const next = !v; handlePdSubplotsStateChange({ showPDRatio: next }); return next; })}
          className={`flex items-center gap-1 text-[10px] font-mono px-2 py-1 border rounded transition-colors ${showPDRatio ? "border-violet-500 bg-violet-500/15 text-violet-300" : "border-border hover:bg-accent text-muted-foreground hover:text-foreground"}`}
          data-testid="toggle-pd-ratio"
          title="Show/hide PD Ratio subplot"
        >
          PD Ratio
        </button>
        <button
          onClick={() => setShowPremCorr(v => { const next = !v; handlePdSubplotsStateChange({ showCorrChart: next }); return next; })}
          className={`flex items-center gap-1 text-[10px] font-mono px-2 py-1 border rounded transition-colors ${showPremCorr ? "border-teal-500 bg-teal-500/15 text-teal-300" : "border-border hover:bg-accent text-muted-foreground hover:text-foreground"}`}
          data-testid="toggle-prem-corr"
          title="Show/hide Prem↔Growth Corr subplot"
        >
          Prem↔Growth Corr
        </button>
        <button
          onClick={() => setShowSimilarSetups(v => !v)}
          className={`flex items-center gap-1 text-[10px] font-mono px-2 py-1 border rounded transition-colors ${showSimilarSetups ? "border-amber-500 bg-amber-500/15 text-amber-300" : "border-border hover:bg-accent text-muted-foreground hover:text-foreground"}`}
          data-testid="toggle-similar-setups"
          title="Show/hide Similar Setups panel"
        >
          Similar Setups
        </button>
        <button
          onClick={() => setShowResponseLegs(v => !v)}
          className={`flex items-center gap-1 text-[10px] font-mono px-2 py-1 border rounded transition-colors ${showResponseLegs ? "border-orange-500 bg-orange-500/15 text-orange-300" : "border-border hover:bg-accent text-muted-foreground hover:text-foreground"}`}
          data-testid="toggle-response-legs"
          title="Show/hide Response Legs panel (the past comparable indicator legs behind the Indicator Response value)"
        >
          Response Legs
        </button>

        {/* Axis labels: hide/show the right-axis series badges + price lines
            (long series titles crowd the scale; hover readout keeps the values). */}
        <Button
          variant="ghost"
          size="sm"
          className={`h-7 px-2 text-[10px] font-mono font-semibold ${chartConfig.axisLabels === false ? "text-muted-foreground dark:text-muted-foreground/85" : chartConfig.axisLabels === "hover" ? "text-primary" : ""}`}
          // on → hover (labels only while the pointer is over a pane) → off → on
          onClick={() => { const next = cycleLabelsMode(chartConfig.axisLabels); onChartConfigChange?.({ ...chartConfig, axisLabels: next === true ? undefined : next }); }}
          title={labelsModeTitle(chartConfig.axisLabels)}
          data-testid="toggle-axis-labels"
          data-mode={chartConfig.axisLabels === false ? "off" : chartConfig.axisLabels === "hover" ? "hover" : "on"}
        >
          {chartConfig.axisLabels === false ? <EyeOff className="w-3 h-3 mr-1" /> : chartConfig.axisLabels === "hover" ? <MousePointer2 className="w-3 h-3 mr-1" /> : <Tag className="w-3 h-3 mr-1" />}
          {labelsModeLabel(chartConfig.axisLabels)}
        </Button>

        {/* Current-value price lines: the dashed full-width line at each
            series' latest value — on/off independently of the labels. */}
        <Button
          variant="ghost"
          size="sm"
          className={`h-7 px-2 text-[10px] font-mono font-semibold ${chartConfig.priceLines === false ? "text-muted-foreground dark:text-muted-foreground/85" : chartConfig.priceLines === "hover" ? "text-primary" : ""}`}
          // on → hover (lines only while the pointer is over a pane) → off → on
          onClick={() => { const next = cycleLabelsMode(chartConfig.priceLines); onChartConfigChange?.({ ...chartConfig, priceLines: next === true ? undefined : next }); }}
          title={priceLinesModeTitle(chartConfig.priceLines)}
          data-testid="toggle-price-lines"
          data-mode={chromeModeName(chartConfig.priceLines)}
        >
          {chartConfig.priceLines === "hover" ? <MousePointer2 className="w-3 h-3 mr-1" /> : <Minus className="w-3 h-3 mr-1" />}
          {priceLinesModeLabel(chartConfig.priceLines)}
        </Button>

        {/* Auto-size: reset all pane sizes (fit content) to defaults */}
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-[10px] font-mono font-semibold"
          onClick={() => {
            resetPaneSizes();
            window.dispatchEvent(new CustomEvent("reit-viz-reset-subcharts"));
            paneRefs.current.forEach(r => r?.fitContent?.());
          }}
          title="Reset all pane sizes (grid panes + sub-indicators) to defaults"
          data-testid="autosize-all"
        >
          <Maximize2 className="w-3 h-3 mr-1" />
          Auto-size
        </Button>

        <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => setIsMaximized(!isMaximized)} data-testid="maximize">
          {isMaximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </Button>
      </div>

      {/* Chart panes + side panels */}
      <div className={`flex flex-1 overflow-hidden relative ${maximizedSidePanel ? "hidden" : ""}`}>
        <div
          ref={gridRef}
          className="flex-1 min-w-0 overflow-hidden relative"
          style={computedGridStyle}
          data-testid="chart-grid"
        >
          {/* Draggable dividers to resize grid rows / columns */}
          {maximizedPaneId === null && (() => {
            const rows = rowFracs.length === gridDims.rows ? rowFracs : Array(gridDims.rows).fill(1);
            const cols = colFracs.length === gridDims.cols ? colFracs : Array(gridDims.cols).fill(1);
            const rowSum = rows.reduce((s, f) => s + f, 0);
            const colSum = cols.reduce((s, f) => s + f, 0);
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
                  data-testid={`pane-divider-row-${i}`}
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
                  data-testid={`pane-divider-col-${i}`}
                >
                  <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[2px] bg-transparent group-hover:bg-primary/60 transition-colors" />
                </div>
              );
            }
            return handles;
          })()}
          {visiblePanes.length === 0 && (
            <div className="flex items-center justify-center h-full">
              <div className="text-center text-muted-foreground">
                <BarChart3 className="w-12 h-12 mx-auto mb-3 opacity-20" />
                <p className="text-sm font-medium">Loading...</p>
                <p className="text-xs mt-1 opacity-60">Use ← → arrows to cycle through tickers</p>
              </div>
            </div>
          )}
          {visiblePanes.map((pane) => {
            // Determine this pane's primary ticker for OHLC
            const paneTicker = pane.ticker || (seriesByPane[pane.id] || []).find(s => s.metric === "close")?.ticker || activeTicker;
            const ohlcKey = paneOhlcKey(pane.id, paneTicker);
            const paneOhlcDaily = ohlcKey === undefined ? ohlcData : ohlcKey ? ohlcCache[ohlcKey] : undefined;
            // Frequency view: transformed series/OHLC when not in daily mode
            const paneSeriesView = freqView ? (freqView.seriesByPane[pane.id] || []) : (dailySeriesByPane[pane.id] || []);
            const paneOhlc = getPaneOhlc(paneOhlcDaily, ohlcKey);
            const isIntraday = !!freqView?.intraday;
            const isPaneMaximized = maximizedPaneId === pane.id;
            return (
              <div
                key={pane.id}
                className="relative min-w-0 min-h-0 overflow-hidden"
                style={{ width: '100%', height: '100%' }}
                onMouseEnter={() => { hoveredPaneRef.current = pane.id; }}
                onMouseMove={() => { hoveredPaneRef.current = pane.id; }}
                onMouseLeave={() => { if (hoveredPaneRef.current === pane.id) hoveredPaneRef.current = null; }}
                onDoubleClick={() => setMaximizedPaneId(isPaneMaximized ? null : pane.id)}
                // While the Indicators panel is open, clicking a pane retargets
                // its "Apply to pane" selector — no dropdown hunting. MUST be
                // click, not mousedown: React flushes the state update between
                // the capture phase and the target's native listeners, and a
                // re-render that recreates a sub-chart mid-mousedown makes LWC's
                // own mousedown handler throw on the disposed pane ("Value is
                // null"). By click time LWC is done with the gesture.
                onClick={() => { if (showIndicators && indicatorPaneId !== pane.id) setIndicatorPaneId(pane.id); }}
              >
                <ChartPane
                  ref={(handle) => {
                    if (handle) paneRefs.current.set(pane.id, handle);
                    else paneRefs.current.delete(pane.id);
                  }}
                  paneId={pane.id}
                  paneLabel={pane.label}
                  paneBadge={(() => {
                    if (!onSwapPaneTicker) return undefined;
                    const ps = seriesByPane[pane.id] || [];
                    // A compared stock's own pane: one chip that swaps the pane's stock / removes the pane.
                    if (isComparedTicker(paneTicker, activeTicker) && ps.some((s) => s.ticker === paneTicker)) {
                      return (
                        <ComparedPaneChip
                          paneId={pane.id}
                          symbol={paneTicker!}
                          tickers={tickerList as any[]}
                          onSwap={(sym) => void onSwapPaneTicker(pane.id, sym)}
                          onRemove={onRemovePane ? () => onRemovePane(pane.id) : undefined}
                        />
                      );
                    }
                    // Stocks overlaid on this pane (overlay mode): a chip each — swap that stock / remove it.
                    const overlays = [...new Set(ps.filter((s) => s.ticker !== paneTicker && isComparedTicker(s.ticker, activeTicker)).map((s) => s.ticker))];
                    if (!overlays.length) return undefined;
                    return (
                      <>
                        {overlays.map((tk) => (
                          <ComparedPaneChip
                            key={tk}
                            paneId={pane.id}
                            chipKey={tk}
                            symbol={tk}
                            color={ps.find((s) => s.ticker === tk)?.color}
                            tickers={tickerList as any[]}
                            onSwap={(sym) => void onSwapPaneTicker(pane.id, sym, tk)}
                            onRemove={onRemoveComparedFromPane ? () => onRemoveComparedFromPane(pane.id, tk) : undefined}
                            removeLabel="Remove from this chart"
                          />
                        ))}
                      </>
                    );
                  })()}
                  paneFreqProp={pane.freq}
                  onPaneFreqChange={onPaneFreqChange ? (f: "chart" | "weekly" | "monthly") => onPaneFreqChange(pane.id, f) : undefined}
                  paneTransformProp={pane.transform}
                  onPaneTransformChange={onPaneTransformChange ? (s: SubTransformSetting) => onPaneTransformChange(pane.id, s) : undefined}
                  logScaleProp={pane.log}
                  onLogScaleChange={onPaneLogChange ? (on: boolean) => onPaneLogChange(pane.id, on) : undefined}
                  compareProp={pane.compare}
                  onCompareChange={onPaneCompareChange ? (on: boolean) => onPaneCompareChange(pane.id, on) : undefined}
                  series={paneSeriesView}
                  ohlcData={paneOhlc}
                  activeTicker={paneTicker}
                  chartConfig={chartConfig}
                  intraday={isIntraday}
                  liveDay={liveDay}
                  formingHour={freqView && "formingFor" in freqView && freqView.formingFor ? freqView.formingFor(paneTicker ?? undefined) : null}
                  spacerTimes={freqView ? freqView.spacerTimes : null}
                  activeIndicators={indicatorsMap[pane.id] || EMPTY_INDICATORS}
                  timeRange={timeRange}
                  activeTool={isIntraday ? "none" : activeTool}
                  drawColor={drawColor}
                  measureShade={measureShade}
                  measureMagnet={measureMagnet}
                  measureAll={drawAll}
                  drawAll={drawAll}
                  onCrosshairMove={(data) => handleCrosshairMove(pane.id, data)}
                  onSubCrosshairSync={fanOutCrosshair}
                  onDrawingAdded={bumpDrawingCount}
                  onDrawingDeleted={decrementDrawingCount}
                  drawingsSnapshot={drawingsSnapshot?.[String(pane.id)]}
                  drawingsNonce={drawingsNonce}
                  onFractalAnchorPick={(date) => handleFractalAnchorPick(pane.id, date)}
                  onDeleteFractal={() => handleDeleteFractal(pane.id)}
                  onDeleteFractalAll={handleDeleteFractalAll}
                  onCloseSubIndicator={(type) => handleCloseSubIndicator(pane.id, type)}
                  onToggleHideSubIndicator={(type) => handleToggleSubChartHidden(pane.id, type)}
                  onRequestOverlay={(source) => {
                    // "Apply indicator to this…": open the Indicators panel on
                    // this pane with the overlay form preset to that sub-pane.
                    requestOverlaySource(source);
                    setIndicatorPaneId(pane.id);
                    setShowIndicators(true);
                    setShowQuickAnalyze(false); setShowAttribution(false);
                  }}
                  onSubTransformChange={(type, s) =>
                    setIndicatorsMap((prev) => ({
                      ...prev,
                      [pane.id]: withSubTransform(prev[pane.id] ?? {}, type, s),
                    }))
                  }
                  onReorderSubChart={(order) =>
                    // Header up/down arrows — persist the pane's sub-pane order.
                    setIndicatorsMap((prev) => ({
                      ...prev,
                      [pane.id]: { ...(prev[pane.id] ?? {}), subPaneOrder: order },
                    }))
                  }
                  isActive={showIndicators && pane.id === (indicatorPaneId ?? (panes.length > 0 ? panes[0].id : null))}
                  onChartReady={handleChartReady}
                  onChartDestroyed={handleChartDestroyed}
                  onSeriesMapUpdate={handleSeriesMapUpdate}
                  showQuarterShading={showQuarterShading && !isIntraday}
                  regimeBands={isIntraday ? null : researchView?.periods?.length ? researchView.periods : regimeShading?.bands ?? null}
                  earningsDates={paneEarningsDates}
                  fyBoundaryLines={paneFyBoundaryLines}
                  exDivDates={paneExDivDates}
                  macroEventLines={paneMacroEventLines}
                  colorByData={colorByDataMap[pane.id]?.data ?? null}
                  colorByMetric={colorByMap[pane.id]}
                  colorByRange={colorByDataMap[pane.id]?.range ?? null}
                  onClearColorBy={() => {
                    setColorByMap(prev => {
                      const next = { ...prev };
                      delete next[pane.id];
                      return next;
                    });
                  }}
                  onDuplicateSeries={onDuplicateSeries}
                  onChangeSeriesMetric={onChangeSeriesMetric}
                  onRemovePane={onRemovePane}
                  onMovePaneUp={(() => {
                    const i = panes.findIndex((p) => p.id === pane.id);
                    return i > 0 && onReorderPanes ? () => onReorderPanes(pane.id, panes[i - 1].id) : undefined;
                  })()}
                  onMovePaneDown={(() => {
                    const i = panes.findIndex((p) => p.id === pane.id);
                    return i >= 0 && i < panes.length - 1 && onReorderPanes ? () => onReorderPanes(pane.id, panes[i + 1].id) : undefined;
                  })()}
                />
                {/* Per-pane metric-swap button (single-series panes): change the
                    metric in place without remove + re-add. */}
                {onChangeSeriesMetric && paneSeriesView.length === 1 && (
                  <MetricPicker
                    value={paneSeriesView[0].metric}
                    onChange={(m) => onChangeSeriesMetric(paneSeriesView[0].id, m)}
                    extraMetrics={plottedMetricNames}
                    symbols={metricCoverageSymbols(paneSeriesView[0].ticker)}
                    testId={`metric-swap-${pane.id}`}
                    align="end"
                    renderTrigger={() => (
                      <button
                        className={`absolute top-1 z-10 p-0.5 rounded bg-background/80 hover:bg-accent transition-colors text-muted-foreground hover:text-foreground ${panes.length > 1 ? "right-14" : "right-8"}`}
                        title="Change this pane's metric"
                        data-testid={`metric-swap-${pane.id}`}
                      >
                        <Repeat className="w-3 h-3" />
                      </button>
                    )}
                  />
                )}
                {/* Per-pane color-by picker button */}
                <MetricPicker
                  value={colorByMap[pane.id] ?? ""}
                  onChange={(m) => setColorByMap(prev => {
                    const next = { ...prev };
                    if (m) next[pane.id] = m; else delete next[pane.id];
                    return next;
                  })}
                  extraMetrics={plottedMetricNames}
                  allowEmpty={colorByMap[pane.id] ? "Clear color-by" : false}
                  symbols={metricCoverageSymbols(paneTicker)}
                  testId={`colorby-pane-${pane.id}`}
                  align="end"
                  renderTrigger={() => (
                    <button
                      className={`absolute top-1 z-10 p-0.5 rounded transition-colors ${
                        panes.length > 1 ? "right-8" : "right-2"
                      } ${
                        colorByMap[pane.id]
                          ? "bg-primary/20 text-primary hover:bg-primary/30 hover:text-sky-900 dark:hover:text-primary"
                          : "bg-background/80 hover:bg-accent text-muted-foreground hover:text-foreground"
                      }`}
                      title="Color line by metric"
                      data-testid={`colorby-pane-${pane.id}`}
                    >
                      <Palette className="w-3 h-3" />
                    </button>
                  )}
                />
                {/* Per-pane expand/collapse button (only show when >1 pane) */}
                {panes.length > 1 && (
                  <button
                    className="absolute top-1 right-2 z-10 p-0.5 rounded bg-background/80 hover:bg-accent transition-colors text-muted-foreground hover:text-foreground"
                    onClick={() => setMaximizedPaneId(isPaneMaximized ? null : pane.id)}
                    title={isPaneMaximized ? "Restore all panes" : "Expand this pane"}
                    data-testid={`expand-pane-${pane.id}`}
                  >
                    {isPaneMaximized
                      ? <Minimize2 className="w-3 h-3" />
                      : <Maximize2 className="w-3 h-3" />
                    }
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {showIndicators && (
          <IndicatorsPanel
            panes={panes}
            indicatorsMap={indicatorsMap}
            activePaneId={indicatorPaneId ?? (panes.length > 0 ? panes[0].id : null)}
            onSelectPane={(id) => setIndicatorPaneId(id)}
            onChangeIndicators={(paneId, indicators) =>
              setIndicatorsMap(prev => ({ ...prev, [paneId]: indicators }))
            }
            onApplyToAllPanes={(indicators) =>
              // Single atomic write across every pane. Looping the per-pane
              // setter would clobber (each call composes off the same stale map).
              setIndicatorsMap(prev => {
                const next = { ...prev };
                // Deep-clone per pane — a shallow spread would leave every
                // pane aliasing the same nested maLines/instances/registry.
                for (const p of panes) next[p.id] = cloneIndicators(indicators);
                return next;
              })
            }
            onCopyIndicatorToPane={(defId, srcPaneId, target) =>
              // Merge ONE indicator's state into the target pane(s) atomically.
              // Copies the full INSTANCE list (all panes/frequencies of that
              // indicator), replacing the target's — works for registry ids
              // and instance-enabled built-ins alike (setInstances keeps the
              // legacy single-slot fields in sync on the target).
              setIndicatorsMap(prev => {
                const src = getInstances(prev[srcPaneId] || {}, defId);
                if (!src.length) return prev;
                const ids = target === "all" ? panes.filter(p => p.id !== srcPaneId).map(p => p.id) : [target];
                const next = { ...prev };
                for (const id of ids) {
                  next[id] = setInstances(next[id] || {}, defId, JSON.parse(JSON.stringify(src)));
                }
                return next;
              })
            }
            onClose={() => setShowIndicators(false)}
            frequency={frequency}
          />
        )}

        {showAttribution && onAddFormulaSeries && (
          <AttributionPickerPanel
            tickerList={tickerList}
            panes={panes}
            activeTicker={activeTicker}
            onPlot={onAddFormulaSeries}
            onClose={() => setShowAttribution(false)}
          />
        )}

        {showQuickAnalyze && onAddFormulaSeries && (
          <QuickAnalyzePanel
            plottedSeries={plottedSeries}
            panes={panes}
            onPlot={onAddFormulaSeries}
            onClose={() => setShowQuickAnalyze(false)}
          />
        )}

        {showSignalAnalyzer && activeTicker && (
          // Docked like the other side panels (was a floating 760px window).
          <ResizableSidebar storageKey="charts-signal-analyzer-width" defaultWidth={620} minWidth={320} maxWidth={900}>
            <SignalEngineAnalyzer
              ticker={activeTicker}
              onClose={() => setShowSignalAnalyzer(false)}
            />
          </ResizableSidebar>
        )}

      </div>

      {/* Full-width bottom strip: PD/Correlation subplots + Similar Setups.
          These panels are authored as full-width strips (border-t, no width),
          so they live below the charts, not inside the horizontal panes row.
          When one is maximized, the charts row above is hidden and this fills. */}
      {((showPDRatio || showPremCorr || showSimilarSetups || showResponseLegs) && activeTicker) && (
        <div
          className={
            maximizedSidePanel
              ? "flex-1 min-h-0 flex flex-col overflow-hidden"
              : "flex-shrink-0 flex flex-col overflow-auto max-h-[52%]"
          }
          data-testid="charts-bottom-strip"
        >
          {(showPDRatio || showPremCorr) && maximizedSidePanel !== "similar" && maximizedSidePanel !== "legs" && (
            <ChartsPdSubplots
              mode="single"
              symbol={activeTicker ?? ""}
              allTickers={tickerList}
              state={pdSubplotsState}
              onStateChange={handlePdSubplotsStateChange}
              maximizedId={maximizedSidePanel === "pd" ? "pd" : null}
              onMaximizeChange={(id) => setMaximizedSidePanel(id ? "pd" : null)}
              fillContainer={maximizedSidePanel === "pd"}
              gridColor={gridColorFor(chartConfig.gridLines?.horz ?? chartConfig.gridProminence)}
            />
          )}
          {showSimilarSetups && maximizedSidePanel !== "pd" && maximizedSidePanel !== "legs" && (
            <ChartsSimilarSetupsPanel
              ticker={activeTicker}
              ohlcData={similarSetupsBars}
              chartFrequency={frequency}
              maximized={maximizedSidePanel === "similar"}
              onMaximizeChange={(m) => setMaximizedSidePanel(m ? "similar" : null)}
            />
          )}
          {showResponseLegs && maximizedSidePanel !== "pd" && maximizedSidePanel !== "similar" && (() => {
              // The panel must see exactly the bars the pane's Indicator
              // Response instance computes on: the pane's own OHLC (already
              // weekly/monthly in a frequency view) plus the instance's compute
              // frequency, which the panel resamples the way the overlay does.
              const paneId = indicatorPaneId ?? (panes.length > 0 ? panes[0].id : null);
              const pane = paneId != null ? panes.find((pp) => pp.id === paneId) : undefined;
              const paneTicker = pane?.ticker || (pane ? (seriesByPane[pane.id] || []).find((s) => s.metric === "close")?.ticker : undefined) || activeTicker;
              const ohlcKey = pane ? paneOhlcKey(pane.id, paneTicker) : paneTicker || undefined;
              const paneOhlcDaily = ohlcKey === undefined ? ohlcData : ohlcKey ? ohlcCache[ohlcKey] : undefined;
              const paneOhlc = getPaneOhlc(paneOhlcDaily, ohlcKey);
              const ind = paneId != null ? indicatorsMap[paneId] : undefined;
              const respInst = ind ? getInstances(ind, "indresp")[0] : undefined;
              const legsInst = ind ? getInstances(ind, "indresplegs")[0] : undefined;
              const driver = respInst ?? legsInst;
              const numOf = (inst: typeof driver, k: string): number | undefined => {
                const v = inst?.params[k];
                const n = Array.isArray(v) ? v[0] : v;
                return typeof n === "number" && Number.isFinite(n) ? n : undefined;
              };
              const instFreq = (inst: typeof driver): "weekly" | "monthly" | undefined =>
                inst?.freq === "weekly" || inst?.freq === "monthly" ? inst.freq : undefined;
              // Only keys the instance actually has — undefined must not override the panel defaults.
              const params = driver
                ? Object.fromEntries(
                    (["source", "period", "history", "reversal", "tol", "minAnalogs"] as const)
                      .map((k) => [k, numOf(driver, k)] as const)
                      .filter(([, v]) => v !== undefined),
                  )
                : null;
              return (
                <ResponseLegsPanel
                  ticker={paneTicker}
                  ohlcData={paneOhlc ?? undefined}
                  params={params}
                  freq={instFreq(driver)}
                  maximized={maximizedSidePanel === "legs"}
                  onMaximizeChange={(m) => setMaximizedSidePanel(m ? "legs" : null)}
                  onFocusRange={(from, to) => {
                    paneRefs.current.forEach((r) => {
                      try { r?.getChart?.()?.timeScale().setVisibleRange({ from: from as any, to: to as any }); } catch {}
                    });
                  }}
                  hoverTime={crosshairData?.time ?? null}
                  // The overlay's barsAgo is only comparable when it computes on
                  // the same bars (same compute frequency) as the panel.
                  overlayBarsAgo={legsInst && instFreq(legsInst) === instFreq(driver) ? numOf(legsInst, "barsAgo") ?? 0 : null}
                  onShowOnChart={(barsAgo) => {
                    // Point the legs overlay on the active pane at this bar, adding
                    // it if absent. Params (and compute frequency) always come from
                    // the pane indicator the panel is following, so markers and
                    // table rows are built from the same inputs.
                    if (paneId == null) return;
                    setIndicatorsMap((prev) => {
                      const cur = prev[paneId] ?? EMPTY_INDICATORS;
                      const list = getInstances(cur, "indresplegs");
                      const src = getInstances(cur, "indresp")[0] ?? list[0];
                      const nextParams: Record<string, number | number[]> = { ...(src?.params ?? {}) };
                      delete nextParams.show;
                      nextParams.barsAgo = barsAgo;
                      const freq = src?.freq;
                      const next = list.length
                        ? list.map((inst, i) => (i === 0 ? { ...inst, params: nextParams, ...(freq ? { freq } : {}) } : inst))
                        : [{ iid: nextIid([]), params: nextParams, ...(freq ? { freq } : {}) }];
                      return { ...prev, [paneId]: setInstances(cur, "indresplegs", next) };
                    });
                  }}
                />
              );
            })()}
        </div>
      )}

      {/* Pairs preset ticker picker dialog */}
      <Dialog open={pairsPickerOpen} onOpenChange={setPairsPickerOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle className="text-sm">
              {(pendingRelValPreset ?? pendingPairsPreset)?.label} — Pick Ticker B
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Active ticker ({activeTicker}) is Ticker A. Select the second ticker below.
          </p>
          {/* Pairs presets take any Global name (the ratio legs load Yahoo prices);
              Rel-Value presets need workbook multiples, so they keep the list. */}
          <div className="border border-border rounded-md">
          <GlobalPickerSwitch when={!pendingRelValPreset} workbook={(pairsTickerList.length > 0 ? pairsTickerList : tickerList) as any[]} onPick={(sym) => handlePairsTickerSelect(sym.toUpperCase())} testIdPrefix="pairs-ticker" height={240}>
          <Command>
            <CommandInput
              placeholder="Search ticker..."
              value={pairsTickerSearch}
              onValueChange={setPairsTickerSearch}
              className="h-8"
              data-testid="pairs-ticker-search"
            />
            <CommandList className="max-h-[240px]">
              <CommandEmpty>No tickers found.</CommandEmpty>
              <CommandGroup>
                {(pairsTickerList.length > 0 ? pairsTickerList : tickerList)
                  .filter(t => t.ticker !== activeTicker)
                  .map(t => (
                    <CommandItem
                      key={t.ticker}
                      value={t.ticker}
                      onSelect={() => handlePairsTickerSelect(t.ticker)}
                      className="text-xs cursor-pointer"
                      data-testid={`pairs-ticker-${t.ticker}`}
                    >
                      <span className="font-semibold mr-2">{t.ticker}</span>
                      <span className="text-muted-foreground truncate">{t.name}</span>
                    </CommandItem>
                  ))}
              </CommandGroup>
            </CommandList>
          </Command>
          </GlobalPickerSwitch>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
